// The browser-push encryption must open with a standard library, and the sign-in check must refuse junk.
import crypto from "node:crypto"; import { createRequire } from "node:module"; import assert from "node:assert";
import worker, { seal, vapid, line } from "./worker.js";
const ece = createRequire(import.meta.url)("http_ece");
const phone = crypto.createECDH("prime256v1"); const p256dh = phone.generateKeys("base64url"), auth = crypto.randomBytes(16).toString("base64url");
const msg = JSON.stringify({ body: "Sam commented 💪" });
assert.equal(ece.decrypt(Buffer.from(await seal(msg, { p256dh, auth })), { version: "aes128gcm", privateKey: phone, authSecret: auth }).toString(), msg);
const k = crypto.createECDH("prime256v1"); k.generateKeys(); const v = await vapid("https://web.push.apple.com/abc", { pub: k.getPublicKey("base64url"), priv: k.getPrivateKey("base64url") });
const [h, p, s] = v.match(/t=([^,]+)/)[1].split("."), pub = k.getPublicKey();
assert(crypto.verify("sha256", Buffer.from(h + "." + p), { key: crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" }), dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
assert.equal(JSON.parse(Buffer.from(p, "base64url")).aud, "https://web.push.apple.com");
const env = { FIREBASE_SA_LIVE: JSON.stringify({ project_id: "x" }) }, ask = (t, to) => worker.fetch(new Request("https://n/", { method: "POST", headers: { Authorization: "Bearer " + t }, body: JSON.stringify({ to, channel: "live" }) }), env).then(r => r.status);
assert.equal(await ask("junk", "a".repeat(28)), 401); assert.equal(await ask("a.b.c", "a".repeat(28)), 401); assert.equal(await ask("", "../../x"), 400);
assert.equal(line({ name: "Sam", type: "cmt", wname: "Push", text: "nice" }), 'Sam commented on your workout (Push): "nice"');
console.log("ok");
