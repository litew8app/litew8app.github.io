/* LITEW8 notifications, sent right away. A small free Cloudflare Worker (deployed by .github/workflows/notify.yml).
   When someone comments, reacts, etc., their app saves a note in the other person's bell and then asks this service to
   look at that person's new notes ({to, channel} + the caller's sign-in token). It reads the notes from the database itself,
   so a caller can't make up what a notification says. Same rules and wording as tools/send-push.mjs, which stays as the slow backup:
   both move pushsubs/{id}.last forward BEFORE sending, so nobody gets the same one twice.
   Phones: {sub:{endpoint,keys}} = browser push (iPhone and web), {sub:{fcm}} = the Android app.
   Secrets: FIREBASE_SA_LIVE / FIREBASE_SA_BETA (the same keys the GitHub jobs use). */
const ORIGINS = ["https://litew8app.github.io", "https://localhost"];
const enc = new TextEncoder(), mem = {}; // mem: kept while this copy of the service stays awake
const b64u = b => { let s = ""; new Uint8Array(b).forEach(x => s += String.fromCharCode(x)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; a.forEach(x => { o.set(x, i); i += x.length; }); return o; };
const jpart = o => b64u(enc.encode(JSON.stringify(o)));

export function line(n) {
  const who = n.name || "@" + n.username, tx = n.text ? ": " + n.text : "", wk = n.wname ? ` (${n.wname})` : "", q = n.text ? `: "${n.text}"` : "";
  switch (n.type) {
    case "freq": return `${who} sent you a friend request`;
    case "friend": return `${who} accepted your friend request`;
    case "ch": return `${who} challenged you${tx}`;
    case "chacc": return `${who} accepted your challenge${tx}`;
    case "chdec": return `${who} declined your challenge${tx}`;
    case "chdone": return `${who} beat your challenge${tx}`;
    case "chmiss": return `${who} missed your challenge${tx}`;
    case "react": return `${who} reacted ${n.emoji || ""} to your workout${wk}`;
    case "cmt": return `${who} commented on your workout${wk}${q}`;
    case "reply": return `${who} replied on their workout${wk}${q}`;
    default: return `${who} sent you something`;
  }
}

/* ---------- who's asking ---------- */
async function caller(token, project) {
  const [h, p, s] = String(token || "").split("."); if (!s) return null;
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), c = JSON.parse(new TextDecoder().decode(unb64u(p))), now = Date.now() / 1000;
  if (head.alg !== "RS256" || c.aud !== project || c.iss !== "https://securetoken.google.com/" + project || !c.sub || c.exp < now || c.iat > now + 300) return null;
  if (!mem.jwk || !mem.jwk[head.kid] || mem.jwkAt < Date.now() - 36e5) {
    const r = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
    mem.jwk = Object.fromEntries((await r.json()).keys.map(k => [k.kid, k])); mem.jwkAt = Date.now();
  }
  if (!mem.jwk[head.kid]) return null;
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, key = await crypto.subtle.importKey("jwk", mem.jwk[head.kid], alg, false, ["verify"]);
  return await crypto.subtle.verify(alg, key, unb64u(s), enc.encode(h + "." + p)) ? c.sub : null;
}

/* ---------- Google: database + Android messages ---------- */
async function google(sa) {
  const m = mem[sa.project_id]; if (m && m.exp > Date.now() + 60000) return m.token;
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, now = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0)), alg, false, ["sign"]);
  const body = jpart({ alg: "RS256", typ: "JWT" }) + "." + jpart({ iss: sa.client_email, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
    scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging" });
  const jwt = body + "." + b64u(await crypto.subtle.sign(alg, key, enc.encode(body)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + jwt });
  const j = await r.json(); if (!j.access_token) throw new Error("google sign-in failed");
  mem[sa.project_id] = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}
const val = v => "stringValue" in v ? v.stringValue : "timestampValue" in v ? v.timestampValue : "mapValue" in v ? obj(v.mapValue.fields || {}) : "integerValue" in v ? +v.integerValue : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : null;
const obj = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, val(v)]));
function store(sa, token) {
  const root = `projects/${sa.project_id}/databases/(default)/documents`, api = "https://firestore.googleapis.com/v1/", hd = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
  return {
    async query(parent, q) {
      const r = await fetch(`${api}${root}${parent}:runQuery`, { method: "POST", headers: hd, body: JSON.stringify({ structuredQuery: q }) });
      if (!r.ok) throw new Error("database " + r.status);
      return (await r.json()).filter(x => x.document).map(x => ({ name: x.document.name, updated: x.document.updateTime, ...obj(x.document.fields || {}) }));
    },
    async get(path) { const r = await fetch(`${api}${root}/${path}`, { headers: hd }); return r.ok ? obj((await r.json()).fields || {}) : null; },
    // Moves "last" only if nobody else changed the phone's record since we read it.
    async claim(d, at) { return (await fetch(`${api}${d.name}?updateMask.fieldPaths=last&currentDocument.updateTime=${encodeURIComponent(d.updated)}`, { method: "PATCH", headers: hd, body: JSON.stringify({ fields: { last: { timestampValue: at } } }) })).ok; },
    remove: d => fetch(`${api}${d.name}`, { method: "DELETE", headers: hd })
  };
}

/* ---------- browser push (RFC 8291 + 8292) ---------- */
const hmac = async (k, d) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d));
export async function seal(text, keys) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth), ec = { name: "ECDH", namedCurve: "P-256" };
  const pair = await crypto.subtle.generateKey(ec, true, ["deriveBits"]), mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", ua, ec, false, []) }, pair.privateKey, 256));
  const ikm = await hmac(await hmac(auth, shared), join(enc.encode("WebPush: info\0"), ua, mine, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16)), prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, enc.encode("Content-Encoding: aes128gcm\0\x01"))).slice(0, 16), iv = (await hmac(prk, enc.encode("Content-Encoding: nonce\0\x01"))).slice(0, 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]), join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), mine, body);
}
export async function vapid(endpoint, k) {
  const pub = unb64u(k.pub), key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: k.priv }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const body = jpart({ typ: "JWT", alg: "ES256" }) + "." + jpart({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "https://litew8app.github.io" });
  return `vapid t=${body}.${b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body)))}, k=${k.pub}`;
}

async function notify(sa, to, beta) {
  const token = await google(sa), db = store(sa, token), out = { phones: 0, sent: 0, gone: 0, failed: 0 };
  const eq = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: "EQUAL", value: { stringValue: v } } });
  const phones = await db.query("", { from: [{ collectionId: "pushsubs" }], where: eq("uid", to), limit: 10 });
  out.phones = phones.length;
  await Promise.all(phones.map(async d => {
    const since = d.last || d.at; if (!d.sub || !since) return;
    const raw = await db.query("/users/" + to, { from: [{ collectionId: "notes" }], where: { fieldFilter: { field: { fieldPath: "at" }, op: "GREATER_THAN", value: { timestampValue: since } } }, orderBy: [{ field: { fieldPath: "at" } }], limit: 30 });
    if (!raw.length || !await db.claim(d, raw[raw.length - 1].at)) return;
    const notes = raw.filter(n => n.from !== to); if (!notes.length) return;
    const text = line(notes[notes.length - 1]) + (notes.length > 1 ? ` (+${notes.length - 1} more)` : "");
    let r;
    if (d.sub.fcm) r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token: d.sub.fcm, data: { title: "LITEW8", body: text }, android: { priority: "HIGH", ttl: "86400s" } } }) });
    else {
      mem["k" + beta] = mem["k" + beta] || await db.get("config/push"); const k = mem["k" + beta]; if (!k) return;
      const url = "https://litew8app.github.io/" + (beta ? "beta/" : "") + "?open=notes";
      r = await fetch(d.sub.endpoint, { method: "POST", headers: { Authorization: await vapid(d.sub.endpoint, k), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
        body: await seal(JSON.stringify({ title: "LITEW8", body: text, url, tag: "litew8-notes", n: notes.length }), d.sub.keys) });
    }
    if (r.ok) out.sent++; else if (r.status === 404 || r.status === 410) { await db.remove(d); out.gone++; } else { out.failed++; console.log("push failed", r.status, (await r.text()).slice(0, 200)); }
  }));
  return out;
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin"), cors = { "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0], "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "POST", "Access-Control-Max-Age": "86400", Vary: "Origin" };
    const say = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", ...cors } });
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST") return say({ ok: true, service: "LITEW8 notifications" });
    try {
      const { to, channel } = await req.json(), beta = channel === "beta", raw = beta ? env.FIREBASE_SA_BETA : env.FIREBASE_SA_LIVE;
      if (!raw || typeof to !== "string" || !/^[A-Za-z0-9]{10,64}$/.test(to)) return say({ error: "bad request" }, 400);
      const sa = JSON.parse(raw), me = await caller((req.headers.get("Authorization") || "").replace(/^Bearer /, ""), sa.project_id).catch(() => null);
      if (!me) return say({ error: "sign in first" }, 401);
      return say(await notify(sa, to, beta));
    } catch (e) { console.log("error", e && e.message); return say({ error: "failed" }, 500); }
  }
};
