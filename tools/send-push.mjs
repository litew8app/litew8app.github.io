// Sends phone notifications for new bell notes. Run every few minutes by .github/workflows/push.yml
// (never on Shane's PC), once per Firebase project (live and beta), with that project's admin key at
// $GOOGLE_APPLICATION_CREDENTIALS.
//
// How it works:
// - Each phone that turned notifications on has a doc in pushsubs/{uid}_{phone} with its browser push address.
// - For each one, read that person's notes newer than "last" (or than when they turned it on), send one
//   notification, then move "last" forward. Phones whose address is gone (404/410) are removed.
// - The push key pair is made here the first time: private half in config/push (no app can read it),
//   public half in config/pushkey (the app reads it to sign up).
import { readFileSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import webpush from "web-push";

const key = JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, "utf8"));
initializeApp({ credential: cert(key), projectId: key.project_id });
const db = getFirestore();
const beta = /beta/.test(key.project_id);
const APP_URL = beta ? "https://litew8app.github.io/beta/" : "https://litew8app.github.io/";

// Same wording as noteLine() in social.js.
function line(n) {
  const who = n.name || "@" + n.username, tx = n.text ? ": " + n.text : "", wk = n.wname ? ` (${n.wname})` : "";
  const q = n.text ? `: "${n.text}"` : "";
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

async function keys() {
  const ref = db.doc("config/push"), snap = await ref.get();
  if (snap.exists) return snap.data();
  const k = webpush.generateVAPIDKeys();
  await ref.set({ pub: k.publicKey, priv: k.privateKey, at: Timestamp.now() });
  await db.doc("config/pushkey").set({ pub: k.publicKey });
  console.log("Made a new push key pair for " + key.project_id);
  return { pub: k.publicKey, priv: k.privateKey };
}

const k = await keys();
webpush.setVapidDetails("https://litew8app.github.io", k.pub, k.priv);
const subs = await db.collection("pushsubs").get();
let sent = 0, gone = 0;
for (const s of subs.docs) {
  const d = s.data();
  if (!d.uid || !d.sub || !(d.sub.endpoint || d.sub.fcm)) continue; // fcm = the Android app
  const since = d.last || d.at || Timestamp.now();
  const raw = (await db.collection("users").doc(d.uid).collection("notes").where("at", ">", since).orderBy("at").limit(30).get()).docs.map(x => x.data());
  if (!raw.length) continue;
  const lastAt = raw[raw.length - 1].at, notes = raw.filter(n => n.from !== d.uid);
  if (!notes.length) { await s.ref.update({ last: lastAt }); continue; }
  const newest = notes[notes.length - 1];
  const body = line(newest) + (notes.length > 1 ? ` (+${notes.length - 1} more)` : "");
  const payload = JSON.stringify({ title: "LITEW8", body, url: APP_URL + "?open=notes", tag: "litew8-notes", n: notes.length });
  // Claim these notes first, so this job and the instant service (tools/notify) never send the same one twice.
  try { await s.ref.update({ last: lastAt }, { lastUpdateTime: s.updateTime }); } catch (e) { continue; }
  try {
    if (d.sub.fcm) await getMessaging().send({ token: d.sub.fcm, data: { title: "LITEW8", body }, android: { priority: "high", ttl: 86400000 } });
    else await webpush.sendNotification(d.sub, payload, { TTL: 86400, urgency: "high" });
    sent++;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410 || e.code === "messaging/registration-token-not-registered") { await s.ref.delete(); gone++; continue; }
    console.log(`::warning::Push failed for one phone (${e.statusCode || e.code || ""} ${String(e.body || e.message).slice(0, 120)})`);
  }
}
console.log(`${key.project_id}: ${subs.size} phone(s), ${sent} notification(s) sent, ${gone} removed`);
process.exit(0);
