/* LITEW8 social: accounts, friends, cloud backup, feed, challenges.
   Kept out of index.html on purpose: if anything in here breaks or fails to load, the workout logger,
   history, coach and everything else keep working exactly as before.

   Firebase itself (vendor/firebase-<version>/firebase.js, ~180 KB zipped) is only downloaded the first time
   the Friends screen is opened.

   Two Firebase projects: "live" for the real app, "beta" for the test copy at .../workout-log/beta/.
   CHANNEL comes from index.html. These config values are public by design (they only say which project
   to talk to); what people can read or write is enforced by firestore.rules on Google's side. */
(function () {
  "use strict";

  const FB_VER = "13.4.0";
  const CONFIGS = {
    live: {
      apiKey: "AIzaSyDI5ijkMNolgErcj8c4M1Hv7aSr2EBqM3o",
      authDomain: "setrep-a6760.firebaseapp.com",
      projectId: "setrep-a6760",
      storageBucket: "setrep-a6760.firebasestorage.app",
      messagingSenderId: "246082776552",
      appId: "1:246082776552:web:7a6a2535aafdc813b9885d"
    },
    beta: {
      apiKey: "AIzaSyBpBNKVANvkNhSBRYvsSEYvv8khu801PmE",
      authDomain: "setrep-beta.firebaseapp.com",
      projectId: "setrep-beta",
      storageBucket: "setrep-beta.firebasestorage.app",
      messagingSenderId: "292883266569",
      appId: "1:292883266569:web:acc6e2e6ea5135eec4ccd8"
    }
  };
  // Shane's account ID in each project (must match isOwner() in firestore.rules). Not secret.
  const OWNERS = { live: "0YYYLK62BkbaBDSX8Qa5i1gWELb2", beta: "1jm6E3UdhycB0qXo4fhb61azy9F3" };

  const channel = (typeof CHANNEL !== "undefined" && CHANNEL === "beta") ? "beta" : "live";
  const config = CONFIGS[channel];
  /* Public ids of the Android app in Firebase (Project settings → Your apps), needed for its notifications. null = not set up yet. */
  const ANDROID = { live: { appId: "1:246082776552:android:6552b77647eea7e5b9885d", apiKey: "AIzaSyDepXNRIg5tSmd0qyEUcEM0IPWr1_V6ypw", projectId: "setrep-a6760", senderId: "246082776552" }, beta: null }[channel];
  const native = () => typeof NATIVE !== "undefined" && NATIVE;
  // The small Cloudflare service that sends phone notifications right away (tools/notify). "" = only the slower GitHub job.
  const NOTIFY_URL = "https://litew8-notify.litew8.workers.dev";
  let loading = null;

  /* Loads Firebase and connects to this channel's project. Resolves to {fb, app, auth, db}. */
  function ready() {
    if (!config) return Promise.reject(new Error("social: no Firebase project set up for " + channel));
    if (!loading) {
      const url = new URL("vendor/firebase-" + FB_VER + "/firebase.js", document.baseURI).href;
      loading = import(url).then(fb => {
        const app = fb.initializeApp(config);
        // Keep the sign-in in IndexedDB so iPhone Home Screen apps stay signed in.
        const auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
        const db = fb.getFirestore(app);
        return { fb, app, auth, db };
      }).catch(e => { loading = null; throw e; });
    }
    return loading;
  }

  /* ---------- talking to Firebase ----------
     Everything that touches the network goes through here (tests swap in a fake via window.__setrepSocialApi). */
  // Usernames: 3-20 of a-z, 0-9, _ and . (same check as firestore.rules). Stored lowercase, without the @.
  const cleanUser = s => String(s || "").trim().replace(/^@/, "").toLowerCase();
  const USER_OK = /^[a-z0-9_.]{3,20}$/;

  const realApi = {
    async watchAuth(cb) { const { fb, auth } = await ready(); return fb.onAuthStateChanged(auth, cb); },
    async signUp(email, pw, name) {
      const { fb, auth } = await ready();
      const cred = await fb.createUserWithEmailAndPassword(auth, email, pw);
      try { await fb.updateProfile(cred.user, { displayName: name }); } catch (e) { /* name is also saved in the profile */ }
      return cred.user;
    },
    async signIn(email, pw) { const { fb, auth } = await ready(); return (await fb.signInWithEmailAndPassword(auth, email, pw)).user; },
    async signOut() { const { fb, auth } = await ready(); await fb.signOut(auth); },
    async resetPassword(email) { const { fb, auth } = await ready(); await fb.sendPasswordResetEmail(auth, email); },
    async getProfile(uid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "users", uid));
      return snap.exists() ? snap.data() : null;
    },
    // Profile photo: avatars/{uid} = {b64: small square JPEG as base64, at}. Any member can see it (like a name).
    async getAvatar(uid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "avatars", uid));
      return snap.exists() ? snap.data() : null;
    },
    // b64 = the small round-crop version; full = the whole photo (up to 1280px), only downloaded when someone taps it.
    // Both written together, so the two never get out of step. full === undefined keeps the existing full photo.
    async setAvatar(uid, b64, full) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db), ref = fb.doc(db, "avatars", uid), fref = fb.doc(db, "avatarfull", uid);
      if (b64) b.set(ref, { b64, at: fb.serverTimestamp() }); else b.delete(ref);
      if (!b64 || full === null) b.delete(fref); else if (full) b.set(fref, { b64: full, at: fb.serverTimestamp() });
      await b.commit();
    },
    async getAvatarFull(uid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "avatarfull", uid));
      return snap.exists() ? snap.data() : null;
    },
    async usernameTaken(username) {
      const { fb, db } = await ready();
      return (await fb.getDoc(fb.doc(db, "usernames", username))).exists();
    },
    // Profile + username in one step, so it either fully happens or not at all.
    async createProfile(uid, name, username) {
      const { fb, db } = await ready();
      if (await this.usernameTaken(username)) throw Object.assign(new Error("taken"), { code: "username-taken" });
      const b = fb.writeBatch(db);
      b.set(fb.doc(db, "users", uid), { name, username, createdAt: fb.serverTimestamp() });
      b.set(fb.doc(db, "usernames", username), { uid });
      try { await b.commit(); return { name, username }; }
      catch (e) {
        if (e && e.code === "permission-denied" && await this.usernameTaken(username).catch(() => false))
          throw Object.assign(new Error("taken"), { code: "username-taken" });
        throw e;
      }
    },
    // Private cloud backup: one doc per item under users/{uid}/backup ("w_<id>" workouts, "s_<date>" body stats,
    // "p" routines/settings). Each holds the item as JSON text, so any shape the app saves fits.
    async backupWrite(uid, ops) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      ops.forEach(o => {
        const ref = fb.doc(db, "users", uid, "backup", o.k);
        // A delete leaves a small marker, so the person's other phones know to remove it too.
        if (o.del) b.set(ref, { del: true, at: fb.serverTimestamp() }); else b.set(ref, { j: o.j, at: fb.serverTimestamp() });
      });
      await b.commit();
    },
    // ----- sharing + feed -----
    async shareWrite(uid, ops) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      ops.forEach(o => { const ref = fb.doc(db, "users", uid, "workouts", o.k); if (o.del) b.delete(ref); else b.set(ref, o.v); });
      await b.commit();
    },
    async friendWorkouts(fuid, since) {
      const { fb, db } = await ready();
      const q = fb.query(fb.collection(db, "users", fuid, "workouts"), fb.where("date", ">=", since), fb.orderBy("date", "desc"), fb.limit(40));
      return (await fb.getDocs(q)).docs.map(d => ({ id: d.id, ...d.data() }));
    },
    // Profile summary (milestones + routines), one doc per person: users/{uid}/shared/summary
    async summaryWrite(uid, v) {
      const { fb, db } = await ready();
      const ref = fb.doc(db, "users", uid, "shared", "summary");
      if (v) await fb.setDoc(ref, { ...v, at: fb.serverTimestamp() }); else await fb.deleteDoc(ref);
    },
    async getSummary(fuid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "users", fuid, "shared", "summary"));
      return snap.exists() ? snap.data() : null;
    },
    async reactions(ouid, wid) {
      const { fb, db } = await ready();
      return (await fb.getDocs(fb.collection(db, "users", ouid, "workouts", wid, "reactions"))).docs.map(d => ({ uid: d.id, ...d.data() }));
    },
    async react(ouid, wid, me, emoji) {
      const { fb, db } = await ready();
      const ref = fb.doc(db, "users", ouid, "workouts", wid, "reactions", me.uid);
      if (emoji) await fb.setDoc(ref, { emoji, name: me.name, at: fb.serverTimestamp() }); else await fb.deleteDoc(ref);
    },
    async comments(ouid, wid) {
      const { fb, db } = await ready();
      return (await fb.getDocs(fb.collection(db, "users", ouid, "workouts", wid, "comments"))).docs.map(d => ({ id: d.id, ...d.data() }));
    },
    // A GIF/sticker (data: URL) goes in its own doc media/{same id}, written first, so the comments list stays small
    // and the picture is only downloaded when it's shown.
    async addComment(ouid, wid, me, text, media) {
      const { fb, db } = await ready();
      const ref = fb.doc(fb.collection(db, "users", ouid, "workouts", wid, "comments"));
      const mref = media ? fb.doc(db, "users", ouid, "workouts", wid, "media", ref.id) : null;
      if (mref) { const m = /^data:(image\/(?:gif|webp|png));base64,(.+)$/.exec(media); if (!m) throw new Error("bad media"); await fb.setDoc(mref, { by: me.uid, type: m[1], b64: m[2] }); }
      try { await fb.setDoc(ref, { by: me.uid, name: me.name, username: me.username, text, ...(media ? { media: true } : {}), at: fb.serverTimestamp() }); }
      catch (e) { if (mref) fb.deleteDoc(mref).catch(() => {}); throw e; }
      return ref.id;
    },
    async media(ouid, wid, cid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "users", ouid, "workouts", wid, "media", cid));
      const d = snap.exists() ? snap.data() : null;
      return d && d.type && d.b64 ? `data:${d.type};base64,${d.b64}` : null;
    },
    async delComment(ouid, wid, cid, hasMedia) {
      const { fb, db } = await ready();
      await fb.deleteDoc(fb.doc(db, "users", ouid, "workouts", wid, "comments", cid));
      if (hasMedia) await fb.deleteDoc(fb.doc(db, "users", ouid, "workouts", wid, "media", cid)).catch(() => {});
    },
    // ----- challenges -----
    async sendChallenge(c) {
      const { fb, db } = await ready();
      const ref = fb.doc(fb.collection(db, "challenges"));
      await fb.setDoc(ref, { ...c, createdAt: fb.serverTimestamp() });
      return ref.id;
    },
    // ----- notifications (the bell): users/{uid}/notes/{id} -----
    async putNote(to, id, v) { const { fb, db } = await ready(); await fb.setDoc(fb.doc(db, "users", to, "notes", id), { ...v, at: fb.serverTimestamp() }); },
    async delNote(to, id) { const { fb, db } = await ready(); await fb.deleteDoc(fb.doc(db, "users", to, "notes", id)); },
    // Live list of my newest notes while the app is open. Returns a function that stops listening.
    async watchNotes(uid, cb) {
      const { fb, db } = await ready();
      const q = fb.query(fb.collection(db, "users", uid, "notes"), fb.orderBy("at", "desc"), fb.limit(60));
      return fb.onSnapshot(q, snap => cb(snap.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }))), () => {});
    },
    // ----- phone notifications: pushsubs/{uid}_{phone}; config/pushkey = public key made by the GitHub job -----
    async idToken() { const { auth } = await ready(); return auth.currentUser ? auth.currentUser.getIdToken() : ""; },
    async pushKey() { const { fb, db } = await ready(); const snap = await fb.getDoc(fb.doc(db, "config", "pushkey")); return snap.exists() ? snap.data().pub : null; },
    async savePushSub(id, uid, sub) {
      const { fb, db } = await ready();
      await fb.setDoc(fb.doc(db, "pushsubs", id), { uid, sub, at: fb.serverTimestamp(), ua: String(navigator.userAgent || "").slice(0, 120) }, { merge: true });
    },
    async delPushSub(id) { const { fb, db } = await ready(); await fb.deleteDoc(fb.doc(db, "pushsubs", id)); },
    async clearNotes(uid, ids) {
      const { fb, db } = await ready();
      for (let i = 0; i < ids.length; i += 400) {
        const b = fb.writeBatch(db); ids.slice(i, i + 400).forEach(id => b.delete(fb.doc(db, "users", uid, "notes", id))); await b.commit();
      }
    },
    async listChallenges(uid) {
      const { fb, db } = await ready();
      const col = fb.collection(db, "challenges");
      const [inc, out] = await Promise.all([fb.getDocs(fb.query(col, fb.where("to", "==", uid))), fb.getDocs(fb.query(col, fb.where("from", "==", uid)))]);
      const m = d => ({ id: d.id, ...d.data() });
      return { incoming: inc.docs.map(m), outgoing: out.docs.map(m) };
    },
    async updateChallenge(id, fields) { const { fb, db } = await ready(); await fb.updateDoc(fb.doc(db, "challenges", id), { ...fields, updatedAt: fb.serverTimestamp() }); },
    async deleteChallenge(id) { const { fb, db } = await ready(); await fb.deleteDoc(fb.doc(db, "challenges", id)); },
    async postedChallenges(fuid) {
      const { fb, db } = await ready();
      const q = fb.query(fb.collection(db, "challenges"), fb.where("to", "==", fuid), fb.where("posted", "==", true));
      return (await fb.getDocs(q)).docs.map(d => ({ id: d.id, ...d.data() }));
    },
    // ----- exercise review -----
    async suggestWrite(ops) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      ops.forEach(o => { const ref = fb.doc(db, "suggestions", o.k); if (o.del) b.delete(ref); else b.set(ref, o.v, { merge: true }); });
      await b.commit();
    },
    async listSuggestions() {
      const { fb, db } = await ready();
      return (await fb.getDocs(fb.collection(db, "suggestions"))).docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async decide(ids, decision, into) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      ids.forEach(id => b.update(fb.doc(db, "suggestions", id), decision ? { decision, into: into || null } : { decision: fb.deleteField(), into: fb.deleteField() }));
      await b.commit();
    },
    // ----- friends -----
    async lookupUser(username) {
      const { fb, db } = await ready();
      const u = await fb.getDoc(fb.doc(db, "usernames", username));
      if (!u.exists()) return null;
      const uid = u.data().uid, p = await fb.getDoc(fb.doc(db, "users", uid));
      return p.exists() ? { uid, name: p.data().name, username } : null;
    },
    async listRequests(uid) {
      const { fb, db } = await ready();
      const col = fb.collection(db, "requests");
      const [inc, out] = await Promise.all([
        fb.getDocs(fb.query(col, fb.where("to", "==", uid))),
        fb.getDocs(fb.query(col, fb.where("from", "==", uid)))
      ]);
      return { incoming: inc.docs.map(d => ({ id: d.id, ...d.data() })), outgoing: out.docs.map(d => ({ id: d.id, ...d.data() })) };
    },
    async sendRequest(me, them) {
      const { fb, db } = await ready();
      await fb.setDoc(fb.doc(db, "requests", me.uid + "_" + them.uid),
        { from: me.uid, to: them.uid, fromName: me.name, fromUser: me.username, toUser: them.username, createdAt: fb.serverTimestamp() });
    },
    // Accept: both friend links + remove the request, in one step.
    async acceptRequest(me, req) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      b.set(fb.doc(db, "users", me.uid, "friends", req.from), { since: fb.serverTimestamp(), name: req.fromName, username: req.fromUser || "" });
      b.set(fb.doc(db, "users", req.from, "friends", me.uid), { since: fb.serverTimestamp(), name: me.name, username: me.username });
      b.delete(fb.doc(db, "requests", req.id));
      await b.commit();
    },
    async deleteRequest(id) { const { fb, db } = await ready(); await fb.deleteDoc(fb.doc(db, "requests", id)); },
    async listFriends(uid) {
      const { fb, db } = await ready();
      return (await fb.getDocs(fb.collection(db, "users", uid, "friends"))).docs.map(d => ({ uid: d.id, ...d.data() }));
    },
    async removeFriend(meUid, themUid) {
      const { fb, db } = await ready();
      const b = fb.writeBatch(db);
      b.delete(fb.doc(db, "users", meUid, "friends", themUid));
      b.delete(fb.doc(db, "users", themUid, "friends", meUid));
      await b.commit();
    },
    // AI weekly report: "input" holds this week's numbers (only while the switch is on), "latest" the report.
    async reportInputSet(uid, j) { const { fb, db } = await ready(); await fb.setDoc(fb.doc(db, "users", uid, "report", "input"), { j, at: fb.serverTimestamp() }); },
    async reportInputDelete(uid) { const { fb, db } = await ready(); await fb.deleteDoc(fb.doc(db, "users", uid, "report", "input")); },
    async reportLatest(uid) {
      const { fb, db } = await ready();
      const snap = await fb.getDoc(fb.doc(db, "users", uid, "report", "latest"));
      return snap.exists() ? snap.data() : null;
    },
    // Everything written to the cloud copy after `since` (server time, ms; 0 = all of it).
    async backupRead(uid, since) {
      const { fb, db } = await ready();
      const c = fb.collection(db, "users", uid, "backup");
      const snap = await fb.getDocs(since ? fb.query(c, fb.where("at", ">", fb.Timestamp.fromMillis(since))) : c);
      if (snap.metadata.fromCache) throw Object.assign(new Error("offline"), { code: "unavailable" }); // no real answer from the server
      return snap.docs.map(d => { const v = d.data(); return { k: d.id, j: v.j, del: !!v.del, at: v.at && v.at.toMillis ? v.at.toMillis() : 0 }; });
    },
    async sharedIds(uid) {
      const { fb, db } = await ready();
      return (await fb.getDocs(fb.collection(db, "users", uid, "workouts"))).docs.map(d => d.id);
    }
  };
  const api = window.__setrepSocialApi || realApi;

  /* ---------- screen state ---------- */
  const st = { open: false, view: "loading", tab: "signin", user: null, profile: null, busy: false, err: "", note: "", watching: false, friends: null, incoming: [], outgoing: [], confirmRemove: null, ptab: "people", feed: null, feedBusy: false, chIn: [], chOut: [], chForm: null };
  // (owner tools — the exercise review list — arrive in phase 7)
  const isOwner = () => !!(st.user && OWNERS[channel] && st.user.uid === OWNERS[channel]);
  const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- profile photos (2026-12-10) ----------
     One small square JPEG per person in avatars/{uid} (~15-30 KB). Shown on profiles, friends lists and feed posts.
     Cached per phone in localStorage (<prefix>av:<uid>) so they show offline; each person's photo is checked once
     per app session (1 read). No photo = initials on a purple circle. */
  const AV_PX = 320, AV_MAX = 120000; // rules allow up to 120,000 base64 characters (~90 KB)
  const avMem = {}, avAsked = new Set();
  let avTimer = null;
  const avKey = uid => (typeof LS_PREFIX !== "undefined" ? LS_PREFIX : "setrep.") + "av:" + uid;
  function avatarURL(uid) {
    if (!uid) return null;
    if (!(uid in avMem)) { try { const c = JSON.parse(localStorage.getItem(avKey(uid)) || "null"); avMem[uid] = c && c.u ? c.u : null; } catch (e) { avMem[uid] = null; } }
    if (!avAsked.has(uid) && st.user && st.profile && api.getAvatar) {
      avAsked.add(uid); // once per session, even if it fails (no retry loop with no signal)
      api.getAvatar(uid).then(d => {
        const u = d && typeof d.b64 === "string" && d.b64 ? "data:image/jpeg;base64," + d.b64 : null;
        if (u === avMem[uid]) return;
        avMem[uid] = u;
        try { if (u) localStorage.setItem(avKey(uid), JSON.stringify({ u })); else localStorage.removeItem(avKey(uid)); } catch (e) {}
        clearTimeout(avTimer); avTimer = setTimeout(paint, 60); // many photos arriving at once = one redraw
      }).catch(() => {});
    }
    return avMem[uid];
  }
  function setAvatarLocal(uid, u) {
    avMem[uid] = u; avAsked.add(uid);
    try { if (u) localStorage.setItem(avKey(uid), JSON.stringify({ u })); else localStorage.removeItem(avKey(uid)); } catch (e) {}
  }
  const initials = n => { const w = String(n || "").trim().split(/\s+/).filter(Boolean); return (w.length ? w.slice(0, 2).map(x => Array.from(x)[0]).join("") : "?").toUpperCase(); };
  function avatar(uid, name, size = 36, src) {
    const u = src || avatarURL(uid);
    return `<span class="soc-av" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px" aria-hidden="true">${u ? `<img src="${h(u)}" alt="">` : h(initials(name))}</span>`;
  }
  // Photo loading: an <img> applies the phone's rotation (EXIF) both on screen and when drawn onto a canvas.
  function loadImg(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("decode")); i.src = src; });
  }
  function jpegFit(draw, sizes, max) { // try each [px, quality] until the base64 fits
    for (const [w, ht, q] of sizes) {
      const c = document.createElement("canvas"); c.width = w; c.height = ht;
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; draw(g, w, ht);
      const url = c.toDataURL("image/jpeg", q);
      if (url.length - 23 <= max) return url;
    }
    throw new Error("big");
  }
  // Small round-crop version from the square the person framed (source pixels sx, sy, size).
  const cropSmall = (img, sx, sy, sz) => jpegFit((g, w) => g.drawImage(img, sx, sy, sz, sz, 0, 0, w, w), [[AV_PX, AV_PX, 0.85], [AV_PX, AV_PX, 0.72], [256, 256, 0.7], [200, 200, 0.6]], AV_MAX);
  // Full version: the whole photo, longest side up to 1280px (sharp on a phone screen, ~150-400 KB).
  const AVF_MAX = 900000; // base64 characters; Firestore docs top out at 1 MB
  function makeFull(img) {
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const sizes = [[1280, 0.85], [1280, 0.75], [1080, 0.75], [900, 0.7]].map(([L, q]) => { const k = Math.min(1, L / Math.max(W, H)); return [Math.round(W * k), Math.round(H * k), q]; });
    return jpegFit((g, w, ht) => g.drawImage(img, 0, 0, w, ht), sizes, AVF_MAX);
  }

  /* Framing screen: drag to move, pinch (or the slider) to zoom. The circle is what shows on small photos
     (feed, comments, lists); tapping a profile photo shows the whole picture. */
  let crop = null;
  function openCropper(img, srcUrl, keepFull) {
    closeCropper();
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    const el = document.createElement("div"); el.id = "soc-crop";
    el.innerHTML = `<div class="cr-top"><button class="txt" data-cr="cancel">Cancel</button><b>Move and zoom</b><button class="txt" data-cr="save">Use photo</button></div>
      <div class="cr-mid"><div class="cr-box"><img alt="" draggable="false"><div class="cr-ring"></div></div></div>
      <div class="cr-bot"><span aria-hidden="true">−</span><input type="range" min="1" max="4" step="0.01" value="1" aria-label="Zoom"><span aria-hidden="true">+</span></div>
      <div class="cr-hint muted">Drag to move · pinch to zoom. The circle is how it looks on the feed and in comments. Tapping your photo on your profile shows the whole picture.</div>`;
    document.body.appendChild(el);
    const box = el.querySelector(".cr-box"), im = el.querySelector("img"), range = el.querySelector("input");
    im.src = srcUrl;
    const V = () => box.clientWidth;
    crop = { el, img, W, H, z: 1, ox: 0, oy: 0, keepFull, ptrs: new Map() };
    const base = () => V() / Math.min(W, H);
    const clamp = () => { const v = V(), sc = base() * crop.z;
      crop.ox = Math.min(0, Math.max(v - W * sc, crop.ox)); crop.oy = Math.min(0, Math.max(v - H * sc, crop.oy)); };
    const draw = () => { clamp(); const sc = base() * crop.z; im.style.width = W * sc + "px"; im.style.height = H * sc + "px"; im.style.transform = `translate(${crop.ox}px,${crop.oy}px)`; range.value = crop.z; };
    const zoomAt = (z, cx, cy) => { const sc0 = base() * crop.z; z = Math.max(1, Math.min(4, z)); const sc1 = base() * z;
      crop.ox = cx - (cx - crop.ox) * sc1 / sc0; crop.oy = cy - (cy - crop.oy) * sc1 / sc0; crop.z = z; draw(); };
    // start: centred, tall photos framed a little above centre (faces sit high)
    { const v = V(), sc = base(); crop.ox = (v - W * sc) / 2; crop.oy = H > W ? -(H * sc - v) * 0.3 : (v - H * sc) / 2; draw(); }
    crop.draw = draw; crop.base = base; crop.V = V;
    range.addEventListener("input", () => zoomAt(+range.value, V() / 2, V() / 2));
    box.addEventListener("wheel", ev => { ev.preventDefault(); const r = box.getBoundingClientRect(); zoomAt(crop.z * (ev.deltaY < 0 ? 1.1 : 1 / 1.1), ev.clientX - r.left, ev.clientY - r.top); }, { passive: false });
    let last = null;
    const state = () => { const r = box.getBoundingClientRect(), ps = [...crop.ptrs.values()];
      const mx = ps.reduce((a, p) => a + p.x, 0) / ps.length - r.left, my = ps.reduce((a, p) => a + p.y, 0) / ps.length - r.top;
      const d = ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0; return { mx, my, d, n: ps.length }; };
    box.addEventListener("pointerdown", ev => { try { box.setPointerCapture(ev.pointerId); } catch (e) {} crop.ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); last = state(); });
    box.addEventListener("pointermove", ev => {
      if (!crop.ptrs.has(ev.pointerId)) return;
      crop.ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const now = state();
      if (last && now.n === last.n) {
        crop.ox += now.mx - last.mx; crop.oy += now.my - last.my;
        if (now.n > 1 && last.d) { zoomAt(crop.z * now.d / last.d, now.mx, now.my); } else draw();
      }
      last = now;
    });
    const up = ev => { crop && crop.ptrs.delete(ev.pointerId); last = crop && crop.ptrs.size ? state() : null; };
    box.addEventListener("pointerup", up); box.addEventListener("pointercancel", up);
    el.addEventListener("click", ev => { const b = ev.target.closest("[data-cr]"); if (!b) return; if (b.dataset.cr === "cancel") closeCropper(); else saveCrop(); });
  }
  function closeCropper() { if (crop) { crop.el.remove(); crop = null; } }
  async function saveCrop() {
    if (!crop || st.avBusy) return;
    const c = crop, sc = c.base() * c.z, sz = c.V() / sc;
    const btn = c.el.querySelector('[data-cr="save"]');
    st.avBusy = true; btn.disabled = true; btn.textContent = "Saving…";
    try {
      const small = cropSmall(c.img, -c.ox / sc, -c.oy / sc, sz);
      const full = c.keepFull ? undefined : makeFull(c.img);
      await api.setAvatar(st.user.uid, small.split(",")[1], full && full.split(",")[1]);
      setAvatarLocal(st.user.uid, small); avFull[st.user.uid] = full || avFull[st.user.uid];
      closeCropper(); say("Profile photo saved");
    } catch (e) {
      say(e && e.message === "big" ? "That photo is too detailed. Try another." : "Couldn't save the photo. Check your signal and try again.");
      btn.disabled = false; btn.textContent = "Use photo";
    }
    st.avBusy = false; paint();
  }
  // Full-screen viewer: tap a profile photo. Shows the small one right away, then the full one when it arrives.
  const avFull = {};
  async function openPhoto(uid, name) {
    const small = avatarURL(uid); if (!small) return;
    const el = document.createElement("div"); el.id = "soc-photo"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", (name || "") + " photo");
    el.innerHTML = `<button class="ph-x" aria-label="Close">✕</button><img alt="${h(name || "")}" src="${h(avFull[uid] || small)}"><div class="ph-n">${h(name || "")}</div>`;
    document.body.appendChild(el);
    el.addEventListener("click", () => el.remove());
    if (avFull[uid] === undefined && api.getAvatarFull) {
      avFull[uid] = null;
      try { const d = await api.getAvatarFull(uid); avFull[uid] = d && d.b64 ? "data:image/jpeg;base64," + d.b64 : false; }
      catch (e) { delete avFull[uid]; }
    }
    const img = el.querySelector("img"); if (img && avFull[uid]) img.src = avFull[uid];
  }
  // "Adjust": re-frame the circle from the full photo already saved (no new upload of the full one).
  async function adjustPhoto() {
    let u = avFull[st.user.uid];
    if (!u) { try { const d = await api.getAvatarFull(st.user.uid); u = avFull[st.user.uid] = d && d.b64 ? "data:image/jpeg;base64," + d.b64 : false; } catch (e) { say("Couldn't load your photo. Check your signal."); return; } }
    if (!u) { say("Pick the photo again to adjust it."); return; }
    openCropper(await loadImg(u), u, true);
  }
  function photoButtons() {
    const has = !!avatarURL(st.user.uid);
    return `<span class="row" style="gap:8px;flex-wrap:nowrap"><label class="btn quiet sm soc-avpick">${has ? "Change photo" : "Add photo"}<input type="file" accept="image/*" hidden></label>${has ? `<button class="txt" style="font-size:13px" data-s="avadj">Adjust</button><button class="txt muted" style="font-size:13px" data-s="avdel">${st.avDelAsk ? "Remove?" : "Remove"}</button>` : ""}</span>`;
  }


  function friendly(e) {
    const c = (e && e.code) || "";
    const m = {
      "auth/invalid-credential": "Email or password doesn't match.",
      "auth/wrong-password": "Email or password doesn't match.",
      "auth/user-not-found": "Email or password doesn't match.",
      "auth/invalid-email": "That email doesn't look right.",
      "auth/email-already-in-use": "There's already an account with that email. Try signing in.",
      "auth/weak-password": "Password needs at least 8 characters.",
      "auth/missing-password": "Enter a password.",
      "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
      "auth/network-request-failed": "No connection. Check your signal and try again.",
      "unavailable": "No connection. Check your signal and try again.",
      "username-taken": "That username is taken. Try another.",
      "bad-username": "Usernames are 3–20 letters, numbers, _ or . (no spaces).",
      "permission-denied": "The server said no. Try again, and tell Shane if it keeps happening."
    };
    return m[c] || "Something went wrong. Try again.";
  }

  async function start() {
    st.view = "loading"; st.err = ""; paint();
    try {
      if (!st.watching) {
        await api.watchAuth(async user => {
          st.authKnown = true;
          if (st.signingUp) { st.user = user; return; } // the sign-up form finishes setup itself
          st.user = user; st.profile = null; st.friends = null; st.incoming = []; st.outgoing = []; stopNotes(); badge();
          if (!user) { st.view = "signin"; st.tab = "signin"; paint(); return; }
          st.view = "loading"; paint();
          await loadProfile();
        });
        st.watching = true;
      }
    } catch (e) {
      st.view = "offline"; paint();
    }
  }
  async function loadProfile() {
    try { localStorage.setItem(LS + "socialUsed", "1"); } catch (e) {}
    try {
      st.profile = await api.getProfile(st.user.uid);
      st.view = st.profile ? "account" : "finish";
      if (st.profile) { watchNotes(); if (pushState() === "on") pushSubscribe(true).catch(() => {}); if (st.wantNotes) { st.wantNotes = false; openNotes(); } scheduleBackup(1500); scheduleShare(2500); scheduleSuggest(8000); pullReport(); loadFriends().then(() => { loadChallenges(); if (st.open || (typeof S !== "undefined" && S.tab === "feed")) loadFeed(); else setTimeout(() => checkComments().catch(() => {}), 4000); }); setTimeout(() => syncReportInput().catch(() => {}), 6000); }
    } catch (e) { st.view = "offline"; }
    paint();
  }
  /* ---------- private cloud backup + sync ----------
     One account can be used on several phones (or the web app and the Android app). Each run first PULLS what
     changed in the cloud since this phone last looked, then PUSHES what changed here.
     "Base" = the fingerprint of each item as this phone and the cloud last agreed on it (localStorage bk:). It tells who changed:
       only the cloud changed -> take it; only this phone changed -> send it; both -> the later edit wins.
     Nothing is ever deleted because it's merely missing. A delete is sent only when someone tapped Delete on this phone
     (journal in bkdel), and arrives on other phones as a marker {del:true}. So a wiped, half-loaded or freshly
     installed app can't erase the cloud copy; it gets its data back instead. Photos are never backed up. */
  const LS = (typeof LS_PREFIX !== "undefined") ? LS_PREFIX : "setrep.";
  const bkKey = uid => LS + "bk:" + uid, bkInitKey = uid => LS + "bkinit:" + uid, bkOnKey = uid => LS + "bkon:" + uid, bkLastKey = uid => LS + "bklast:" + uid;
  const bkCurKey = uid => LS + "bkcur:" + uid, bkProfKey = uid => LS + "bkprof:" + uid, bkDirtyKey = uid => LS + "bkdirty:" + uid;
  const bkSetKey = uid => LS + "bkset:" + uid, bkDelKey = () => LS + "bkdel", bkWhoKey = () => LS + "bkwho";
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const backupOn = () => !!(st.user && lsGet(bkOnKey(st.user.uid), true));
  // cyrb53: a quick fingerprint of a piece of text
  function fp(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  // S.loaded = the phone's saved data has really been read (status "ok" alone can just mean "stopped waiting").
  const appReady = () => typeof S !== "undefined" && S && S.status === "ok" && S.loaded === true;
  // Same text whatever order the keys were added in.
  const canon = v => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x);
  const same = (a, b) => canon(a === undefined ? null : a) === canon(b === undefined ? null : b);
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  function localItems() {
    const out = {};
    (S.workouts || []).forEach(w => { const { id, ...rest } = w; if (id) out["w_" + id] = JSON.stringify(rest); });
    (S.stats || []).forEach(x => { if (x && x.date) out["s_" + x.date] = JSON.stringify(x); });
    return out;
  }
  // Switches that belong to the person, not the phone. Only ones they've actually set.
  const acctSettings = uid => { const o = {}, sh = lsGet(shOnKey(uid), null), ai = lsGet(aiOnKey(uid), null); if (sh != null) o.share = sh; if (ai != null) o.ai = ai; return o; };
  /* Routines, custom exercises and settings live in one item, so it's merged piece by piece: b = what both last agreed
     on (null = never synced), l = this phone, c = cloud. A change or delete on one side wins over no change on the other;
     if both changed the same piece, `cloudWins` decides. */
  function merge3(b, l, c, cloudWins) {
    if (same(l, c)) return l;
    if (b !== undefined) { if (same(l, b)) return c; if (same(c, b)) return l; }
    if (l === undefined) return c; if (c === undefined) return l; // changed beats deleted
    return cloudWins ? c : l;
  }
  function mergeList(b, l, c, cw) {
    const m = a => new Map((a || []).map(x => [x.id, x])), B = m(b), L = m(l), C = m(c), out = [];
    const order = cw || (b && same(l, b)) ? [...C.keys(), ...L.keys()] : [...L.keys(), ...C.keys()];
    [...new Set(order)].forEach(id => { const v = merge3(B.get(id), L.get(id), C.get(id), cw); if (v !== undefined) out.push(v); });
    return out;
  }
  function mergeProfile(b, l, c, cw) {
    const B = b || {}, out = { routines: mergeList(B.routines, l.routines, c.routines, cw), custom: mergeList(B.custom, l.custom, c.custom, cw), exSettings: {} };
    const eb = B.exSettings || {}, el = l.exSettings || {}, ec = c.exSettings || {};
    new Set([...Object.keys(el), ...Object.keys(ec)]).forEach(k => { const v = merge3(eb[k], el[k], ec[k], cw); if (v !== undefined) out.exSettings[k] = v; });
    ["units", "sex", "goals"].forEach(k => { const v = merge3(B[k], l[k], c[k], cw); if (v !== undefined) out[k] = v; });
    out.units = out.units || "lb";
    return out;
  }
  // When was each not-yet-sent change made? Needed only if another phone changed the same item.
  function stampDirty(uid, local) {
    const base = lsGet(bkKey(uid), {}), old = lsGet(bkDirtyKey(uid), {}), now = {};
    Object.keys(local).forEach(k => { const f = fp(local[k]); if (base[k] !== f) now[k] = old[k] && old[k].f === f ? old[k] : { f, t: Date.now() }; });
    const pf = S.profile ? fp(canon(S.profile)) : null, pb = lsGet(bkProfKey(uid), null);
    if (pf && !(pb && fp(canon(pb)) === pf)) now.p = old.p && old.p.f === pf ? old.p : { f: pf, t: Date.now() };
    lsSet(bkDirtyKey(uid), now);
    return now;
  }
  // index.html reports every tap on Delete here, signed in or not.
  window.addEventListener("setrep:deleted", e => {
    const d = e.detail || {}, pre = { workouts: "w_", stats: "s_" }[d.store];
    if (!pre || bk.applying) return;
    const j = lsGet(bkDelKey(), {}); j[pre + d.id] = Date.now(); lsSet(bkDelKey(), j);
  });
  // A backup file was imported: compare everything with the cloud again, and don't read "not in the file" as "deleted".
  window.addEventListener("setrep:imported", () => {
    try { Object.keys(localStorage).forEach(k => { if (k.startsWith(LS + "bkcur:") || k.startsWith(LS + "bkprof:")) localStorage.removeItem(k);
      if (k.startsWith(LS + "bk:")) { const b = lsGet(k, {}); delete b.p; lsSet(k, b); } }); } catch (e) {}
    scheduleBackup(1500);
  });
  const editingKey = () => S.edit && S.edit.kind === "workout" ? "w_" + S.edit.id : "";

  const bk = { running: false, again: false, timer: null, state: "", applying: false, synced: "", lastRun: 0, changed: 0, held: false };
  function scheduleBackup(delay = 4000) { clearTimeout(bk.timer); bk.timer = setTimeout(() => { bk.timer = null; runBackup(); }, delay); }

  /* Takes in what changed in the cloud. Returns how many workouts / stats were added, changed or removed here.
     all = read the whole cloud copy again (Restore button). */
  async function pull(uid, all) {
    const first = !lsGet(bkCurKey(uid), 0);
    // Something this phone had synced is gone without anyone deleting it (storage cleared, older backup file imported):
    // read the whole cloud copy to get it back.
    const base = lsGet(bkKey(uid), {}), dels0 = lsGet(bkDelKey(), {}), have = localItems();
    const item = k => k.startsWith("w_") || k.startsWith("s_");
    const lost = Object.keys(base).some(k => item(k) && !(k in have) && !dels0[k]);
    const noProfile = (await Local.get("meta", "profile")) == null;
    if (noProfile) { lsSet(bkProfKey(uid), null); delete base.p; }
    const full = all || first || lost || (noProfile && !first), since = full ? 0 : lsGet(bkCurKey(uid), 0);
    const docs = await api.backupRead(uid, since ? since - 120000 : 0); // two minutes of overlap, so a slow upload isn't missed
    const n = { nw: 0, ns: 0, up: 0, rm: 0 };
    if (!docs.length) { if (first) lsSet(bkCurKey(uid), 1); if (full) lsSet(bkKey(uid), {}); return n; }
    const local = localItems(), dirty = stampDirty(uid, local), dels = lsGet(bkDelKey(), {});
    if (full) { const inCloud = new Set(docs.map(d => d.k)); Object.keys(base).forEach(k => { if (item(k) && !inCloud.has(k)) delete base[k]; }); } // not in the cloud after all: send ours again
    const fresh = !(S.workouts || []).length, put = { workouts: [], stats: [] }, drop = { workouts: [], stats: [] };
    let cur = lsGet(bkCurKey(uid), 0), skipped = false;
    for (const d of docs) {
      const { k } = d, kind = k.startsWith("w_") ? "workouts" : k.startsWith("s_") ? "stats" : null;
      let v = null; if (!d.del) { try { v = JSON.parse(d.j); } catch (e) { continue; } }
      if (kind) {
        const id = k.slice(2), L = local[k], lf = L === undefined ? null : fp(L), cf = d.del ? null : fp(d.j), had = base[k];
        if (cf !== null && cf === lf) { base[k] = cf; continue; }          // already the same
        if (cf !== null ? cf === had && (L !== undefined || dels[k]) : had === undefined && L === undefined) continue; // nothing new in the cloud: push decides
        if (L !== undefined && lf !== had) {                               // changed here too (or never synced): later edit wins
          const mine = dirty[k] ? dirty[k].t : 0;
          if (d.del || had === undefined || mine >= d.at) { if (d.del) delete base[k]; else base[k] = cf; continue; } // push sends ours
        }
        if (dels[k] && !d.del && dels[k] >= d.at) { base[k] = cf; continue; } // deleted here after that change: push sends the delete
        if (editingKey() === k) { skipped = true; continue; }              // open on screen right now: next time
        if (d.del) { if (L !== undefined) { drop[kind].push(id); n.rm++; } delete base[k]; }
        else { put[kind].push([id, v]); base[k] = cf; delete dels[k]; if (L !== undefined) n.up++; else n[kind === "workouts" ? "nw" : "ns"]++; }
      } else if (k === "p" && v) {
        let pb = lsGet(bkProfKey(uid), null);
        const l = S.profile || {};
        if (!pb && base.p && base.p === fp(JSON.stringify(l))) pb = clone(l); // from before syncing existed, unchanged since
        const m = mergeProfile(pb, l, v, fresh && !pb ? true : !!(dirty.p && dirty.p.t < d.at));
        lsSet(bkProfKey(uid), v); base.p = d.j ? fp(d.j) : base.p;
        if (!same(m, l)) {
          S.profile = m; n.up++;
          if (typeof applyBody === "function") applyBody();
          if (typeof saveProfile === "function") await saveProfile();
        }
      } else if (k === "set" && v) {
        const b = lsGet(bkSetKey(uid), {}), l = acctSettings(uid);
        [["share", shOnKey], ["ai", aiOnKey]].forEach(([x, key]) => { const m = merge3(b[x], l[x], v[x], true); if (m !== undefined && m !== l[x]) { lsSet(key(uid), m); n.up++; } });
        lsSet(bkSetKey(uid), v); scheduleShare(3000);
      }
      if (d.at > cur) cur = d.at;
    }
    bk.applying = true;
    try {
      for (const t of ["workouts", "stats"]) {
        if (put[t].length) await Local.putMany(t, put[t]);
        for (const id of drop[t]) await (t === "workouts" ? S.wcol : S.scol).doc(id).delete();
      }
      // Local hands the screen its new list as part of saving; make sure it has arrived before comparing for the push.
      if (put.workouts.length || drop.workouts.length || put.stats.length || drop.stats.length) await reloadLocal();
    } finally { bk.applying = false; }
    lsSet(bkKey(uid), base); lsSet(bkDelKey(), dels);
    lsSet(bkCurKey(uid), skipped ? Math.max(1, since) : Math.max(1, cur)); // something was left for later: look at the same stretch again
    if (n.nw + n.ns + n.up + n.rm) { bk.changed++; if (typeof render === "function" && !S.edit) render(); }
    return n;
  }
  async function reloadLocal() {
    S.workouts = (await Local.all("workouts")).map(([id, v]) => ({ id, ...v })).sort((a, b) => a.date === b.date ? (b.created || 0) - (a.created || 0) : (a.date < b.date ? 1 : -1));
    S.stats = (await Local.all("stats")).map(([, v]) => v);
  }
  async function push(uid) {
    const base = lsGet(bkKey(uid), {}), local = localItems(), dels = lsGet(bkDelKey(), {}), ops = [];
    Object.keys(local).forEach(k => { const f = fp(local[k]); if (base[k] !== f) ops.push({ k, j: local[k], f }); });
    Object.keys(dels).forEach(k => { if (k in local) delete dels[k]; else if (base[k]) ops.push({ k, del: true }); else delete dels[k]; });
    const prof = clone(S.profile), pb = lsGet(bkProfKey(uid), null);
    if (prof && !(pb && same(pb, prof))) ops.push({ k: "p", j: JSON.stringify(prof), prof });
    const set = acctSettings(uid);
    if (!same(set, lsGet(bkSetKey(uid), {}))) ops.push({ k: "set", j: JSON.stringify(set), set });
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      await api.backupWrite(uid, chunk);
      chunk.forEach(o => {
        if (o.prof) lsSet(bkProfKey(uid), o.prof); else if (o.set) lsSet(bkSetKey(uid), o.set);
        else if (o.del) { delete base[o.k]; delete dels[o.k]; } else base[o.k] = o.f;
      });
      lsSet(bkKey(uid), base);
      const now = lsGet(bkDelKey(), {}); chunk.forEach(o => { if (o.del) delete now[o.k]; }); lsSet(bkDelKey(), now);
    }
    stampDirty(uid, localItems());
  }
  // Someone else's history is on this phone: don't mix two people's workouts without asking.
  const otherPerson = uid => { const who = lsGet(bkWhoKey(), null); return !!(who && who !== uid && (S.workouts || []).length); };
  async function runBackup() {
    if (!st.user || !st.profile || !backupOn()) return;
    if (!appReady()) { scheduleBackup(3000); return; }
    if (!navigator.onLine) { bk.state = "Waiting for a signal"; paint(); return; }
    if (bk.running) { bk.again = true; return; }
    const uid = st.user.uid;
    bk.held = otherPerson(uid);
    if (bk.held) { bk.state = "Paused: this phone has another account's workouts on it"; paint(); return; }
    bk.running = true; bk.state = "Syncing…"; if (st.view === "account") paint();
    try {
      const first = !lsGet(bkInitKey(uid), false);
      const n = await pull(uid);
      if (!st.user || st.user.uid !== uid) throw new Error("signed out"); // signed out or switched while it was loading
      lsSet(bkInitKey(uid), true); lsSet(bkWhoKey(), uid);
      if (n.nw || n.ns) say(first ? `Restored ${n.nw} workout${n.nw === 1 ? "" : "s"} from your cloud backup` : n.nw ? `${n.nw} workout${n.nw === 1 ? "" : "s"} added from your other device` : "Body stats updated from your other device");
      bk.synced = uid; // from here on it's safe to share and report: this phone has the full picture
      await push(uid);
      lsSet(bkLastKey(uid), Date.now()); bk.lastRun = Date.now();
      bk.state = "";
      try { await syncReportInput(); } catch (e) {}
    } catch (e) {
      bk.state = "Backup will retry when there's a signal";
    }
    bk.running = false;
    if (st.open && st.view === "account") paint();
    if (bk.again) { bk.again = false; scheduleBackup(1000); }
  }
  // With backup on, wait for the first sync after opening before sharing or reporting, so a phone that's behind doesn't publish old numbers.
  const caughtUp = () => !backupOn() || bk.synced === st.user.uid;
  let aiTimer = null, dirtyTimer = null;
  window.addEventListener("setrep:changed", e => {
    if (!e.detail || e.detail.store === "photos" || e.detail.store === "blobs") return;
    if (st.user && appReady() && !bk.applying) { clearTimeout(dirtyTimer); dirtyTimer = setTimeout(() => { if (st.user && appReady() && !bk.running) stampDirty(st.user.uid, localItems()); }, 300); }
    scheduleBackup(); scheduleShare(); scheduleSuggest(); scheduleChallengeCheck();
    if (!backupOn()) { clearTimeout(aiTimer); aiTimer = setTimeout(() => syncReportInput().catch(() => {}), 5000); }
  });
  window.addEventListener("online", () => scheduleBackup(1500));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { if (bk.timer) { clearTimeout(bk.timer); bk.timer = null; runBackup(); } }
    else if (Date.now() - bk.lastRun > 60000) scheduleBackup(800); // back on screen: pick up anything from another device
  });

  // Restore button: reads the whole cloud copy again and brings in anything missing or newer.
  async function restore() {
    if (!appReady() || otherPerson(st.user.uid)) throw new Error("not ready");
    while (bk.running) await new Promise(r => setTimeout(r, 200));
    bk.running = true; let n; try { n = await pull(st.user.uid, true); } finally { bk.running = false; }
    if (typeof render === "function") render();
    return n;
  }

  /* ---------- friends ---------- */
  const me = () => ({ uid: st.user.uid, name: st.profile.name, username: st.profile.username });
  async function loadFriends() {
    if (!st.user || !st.profile) return;
    try {
      const [fr, rq] = await Promise.all([api.listFriends(st.user.uid), api.listRequests(st.user.uid)]);
      st.friends = fr.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      st.incoming = rq.incoming; st.outgoing = rq.outgoing;
    } catch (e) { if (st.friends == null) st.friends = []; }
    badge(); paint();
  }
  // a small dot on the Friends button when someone has sent you a request
  function badge() {
    const b = document.querySelector('[data-s="open"]'); if (!b) return;
    b.classList.toggle("soc-dot", (st.incoming || []).length > 0);
    const ft = document.querySelector('.tabs [data-t="feed"]');
    if (ft) ft.classList.toggle("soc-dot", feedDot());
    const nb = document.querySelector('[data-s="notes"]');
    try { pushBanner(); } catch (e) {}
    if (nb) { nb.hidden = !(st.user && st.profile); const n = ntCount(); if (n) nb.dataset.n = n > 9 ? "9+" : n; else delete nb.dataset.n; }
  }
  async function addFriend(raw) {
    const username = cleanUser(raw);
    if (!USER_OK.test(username)) { st.ferr = "Type their username, like shane.lifts"; paint(); return; }
    if (username === st.profile.username) { st.ferr = "That's you."; paint(); return; }
    if ((st.friends || []).some(f => f.username === username)) { st.ferr = `You're already friends with @${username}.`; paint(); return; }
    st.fbusy = true; st.ferr = ""; paint();
    try {
      const them = await api.lookupUser(username);
      if (!them) st.ferr = `No one has the username @${username}.`;
      else {
        const theirs = (st.incoming || []).find(r => r.from === them.uid);
        if (theirs) { await api.acceptRequest(me(), theirs); note(them.uid, "friend_" + st.user.uid, "friend"); say(`You and ${them.name} are now friends`); }
        else if ((st.outgoing || []).some(r => r.to === them.uid)) st.ferr = `Already waiting on @${username}.`;
        else { await api.sendRequest(me(), them); note(them.uid, "freq_" + st.user.uid, "freq"); say(`Request sent to @${username}`); st.addOk = true; }
        await loadFriends();
      }
    } catch (e) { st.ferr = friendly(e); }
    st.fbusy = false; paint();
  }

  /* ---------- sharing (off by default) ----------
     While on, the last ~60 days of workouts are copied to users/{uid}/workouts/{id} in a feed-friendly shape
     (exercise names, sets, PR flags, units). Same "only send what changed" fingerprints as backup.
     Turning it off removes everything this phone shared. */
  const shOnKey = uid => LS + "shon:" + uid, shKey = uid => LS + "sh:" + uid;
  const shareOn = () => !!(st.user && lsGet(shOnKey(st.user.uid), false));
  const SHARE_DAYS = 60, FEED_DAYS = 30;
  const dayStr = n => { const d = new Date(Date.now() - n * 864e5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  function feedShape(w) {
    const units = (S.profile && S.profile.units) || "lb";
    const n = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
    const e1 = (wt, r) => (wt && r) ? (r === 1 ? wt : wt * (1 + r / 30)) : 0;
    const items = (w.items || []).map(it => {
      let cardio = false; try { cardio = isCardio(it.ex); } catch (e) {}
      if (cardio) {
        const cs = (it.sets || []).map(x => ({ d: n(x.d) || 0, t: (typeof parseMin === "function" ? parseMin(x.t) : n(x.t)) || 0 })).filter(x => x.d > 0 || x.t > 0);
        if (!cs.length) return null;
        let cname = it.ex; try { cname = exName(it.ex); } catch (e) {}
        return { ex: it.ex, name: cname, cardio: true, du: units === "kg" ? "km" : "mi", sets: cs, pr: false };
      }
      const sets = (it.sets || []).map(x => ({ w: n(x.w) || 0, r: parseInt(x.r) || 0 })).filter(x => x.r > 0);
      if (!sets.length) return null;
      // PR = this workout's best estimated max beats every earlier workout of the same exercise
      let before = 0;
      (S.workouts || []).forEach(o => {
        if (o.id === w.id || o.date > w.date || (o.date === w.date && (o.created || 0) >= (w.created || 0))) return;
        (o.items || []).forEach(x => { if (x.ex === it.ex) (x.sets || []).forEach(y => { before = Math.max(before, e1(n(y.w), parseInt(y.r) || 0)); }); });
      });
      const best = Math.max(...sets.map(x => e1(x.w, x.r)));
      let name = it.ex, mus = {}; try { if (typeof exName === "function") name = exName(it.ex); mus = exMap()[it.ex] || {}; } catch (e) {}
      const asst = typeof isAssist === "function" && isAssist(it.ex); // assisted machine: a higher number isn't a PR
      return { ex: it.ex, name, p: mus.p || [], s: mus.s || [], sets, pr: !asst && before > 0 && best > before };
    }).filter(Boolean);
    const sum = postSum(w);
    return { date: w.date, created: w.created || 0, name: w.name || "", units, items, ...(sum ? { sum } : {}) };
  }
  /* The "Workout done" numbers (index.html summarize()) for a feed post, worked out on the POSTER's phone, which has
     their whole history. Friends draw them as a card (sumPost()), so the feed looks like the share card without
     sending a picture: a few hundred bytes instead of a few hundred KB per post. Weights are in the poster's units. */
  const sumCache = new Map();
  function postSum(w) {
    if (typeof summarize !== "function") return null;
    // depends on this workout and the ones before it; key on both so edits to either redo it
    const key = w.id + "|" + JSON.stringify(w.items) + "|" + (S.workouts || []).filter(o => o.date <= w.date).length + "|" + JSON.stringify(S.profile && S.profile.exSettings || {}).length;
    if (sumCache.has(key)) return sumCache.get(key);
    let out = null; const keep = S.edit;
    try {
      S.edit = { id: w.id }; // summarize()/coachFor() leave out the workout in S.edit, so "last time" isn't this one
      const r = summarize({ id: w.id, w });
      const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
      if (r && r.sets) out = { v: 1, sets: r.sets, vol: Math.round(r.vol), vd: r1(r.volDelta), up: r.up, same: r.same, dn: r.down,
        prs: r.prs, reps: r.reps.filter(e => !r.prs.includes(e)),
        ex: r.ex.map(x => ({ ex: x.ex, d: r1(x.delta), j: x.jump || 0, ...(x.ast ? { a: 1 } : {}) })) };
    } catch (e) { out = null; } finally { S.edit = keep; }
    if (sumCache.size > 300) sumCache.clear();
    sumCache.set(key, out); return out;
  }
  /* Profile summary: worked out here on the phone from ALL of this person's history (friends only get the last
     60 days of workouts, so they couldn't work out totals or all-time bests themselves). Shared with the workouts
     while "Share my workouts" is on, as users/{uid}/shared/summary. Numbers only. */
  const SUM_BESTS = 80;
  const isoWeek = d => { const [y, m, dd] = d.split("-").map(Number); const x = new Date(y, m - 1, dd); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  function buildSummary() {
    const units = myUnits(), du = units === "kg" ? "km" : "mi";
    const cdOf = id => { try { return isCardio(id); } catch (e) { return false; } };
    const nameOf = id => { try { return exName(id); } catch (e) { return id; } };
    const ws = (S.workouts || []).filter(w => w.date && (w.items || []).some(it => (it.sets || []).some(x => parseInt(x.r) > 0 || nn(x.d) > 0 || nn(x.t) > 0)))
      .slice().sort((a, b) => a.date === b.date ? (a.created || 0) - (b.created || 0) : (a.date < b.date ? -1 : 1));
    // weekly streak (Monday weeks with at least one workout): current one still counts if last week was trained
    const weeks = new Set(ws.map(w => isoWeek(w.date).getTime()));
    const wk = 7 * 864e5, thisWk = isoWeek(dayStr(0)).getTime();
    let cur = 0, t = weeks.has(thisWk) ? thisWk : thisWk - wk;
    while (weeks.has(t)) { cur++; t -= wk; }
    let best = 0, run = 0, prev = null;
    [...weeks].sort((a, b) => a - b).forEach(x => { run = (prev != null && Math.abs(x - prev - wk) < 2 * 36e5) ? run + 1 : 1; best = Math.max(best, run); prev = x; });
    // best set per exercise, how often it's done, and PRs in the last 30 days
    const bests = {}, cardio = {}, cut30 = dayStr(30);
    let prs30 = 0;
    ws.forEach(w => (w.items || []).forEach(it => {
      if (cdOf(it.ex)) {
        (it.sets || []).forEach(x => { const d = nn(x.d); if (d > 0 && (!cardio[it.ex] || d > cardio[it.ex].d)) cardio[it.ex] = { ex: it.ex, name: nameOf(it.ex), d: Math.round(d * 100) / 100, du, date: w.date }; });
        return;
      }
      const sets = (it.sets || []).map(x => ({ w: nn(x.w), r: parseInt(x.r) || 0 })).filter(x => x.r > 0);
      if (!sets.length) return;
      const b = bests[it.ex] || (bests[it.ex] = { ex: it.ex, name: nameOf(it.ex), n: 0, w: 0, r: 0, e: -1, date: "" });
      const before = b.e;
      b.n++;
      let top = null; sets.forEach(x => { if (!top || e1(x.w, x.r) > e1(top.w, top.r) || (!x.w && !top.w && x.r > top.r)) top = x; });
      const te = e1(top.w, top.r);
      if (w.date >= cut30 && before > 0 && te > before) prs30++;
      if (b.e < 0 || te > b.e || (!top.w && !b.w && top.r > b.r)) { b.w = top.w; b.r = top.r; b.e = te; b.date = w.date; }
    }));
    const bestList = Object.values(bests).sort((a, b) => b.n - a.n).slice(0, SUM_BESTS).map(({ e, ...rest }) => rest);
    const mus = id => { try { const e = exMap()[id] || {}; return { p: e.p || [], s: e.s || [] }; } catch (e) { return { p: [], s: [] }; } };
    const routines = (S.profile.routines || []).slice(0, 30).map(r => ({ name: String(r.name || "Routine").slice(0, 60), ...(r.from && r.from.name ? { from: r.from } : {}),
      items: (r.items || []).map(i => ({ ex: i.ex, name: nameOf(i.ex), ...mus(i.ex), sets: Math.max(1, parseInt(i.sets) || 3), ...(cdOf(i.ex) ? { cardio: true } : {}) })) }));
    return { v: 1, units, routines, bests: bestList, cardio: Object.values(cardio),
      stats: { total: ws.length, first: ws.length ? ws[0].date : "", streak: cur, bestStreak: best, prs30,
        challenges: (st.chIn || []).filter(c => c.status === "done").length } };
  }
  const shsKey = uid => LS + "shs:" + uid;
  async function runSummary() {
    const uid = st.user.uid, sent = lsGet(shsKey(uid), null);
    if (shareOn()) {
      const v = buildSummary(), f = fp(JSON.stringify(v));
      if (sent === f) return;
      await api.summaryWrite(uid, v); lsSet(shsKey(uid), f);
    } else if (sent) { await api.summaryWrite(uid, null); lsSet(shsKey(uid), null); }
  }
  let shTimer = null, shRunning = false;
  function scheduleShare(delay = 4000) { clearTimeout(shTimer); shTimer = setTimeout(() => runShare().catch(() => {}), delay); }
  async function runShare() {
    if (!st.user || !st.profile || !appReady() || !navigator.onLine || shRunning || otherPerson(st.user.uid)) return;
    if (!caughtUp()) { scheduleShare(8000); return; }
    const uid = st.user.uid, sent = lsGet(shKey(uid), {}), ops = [];
    if (shareOn()) {
      const cutoff = dayStr(SHARE_DAYS), local = {};
      (S.workouts || []).forEach(w => { if (w.id && w.date >= cutoff && !w.np) { const v = feedShape(w); if (v.items.length) local[w.id] = v; } });
      Object.keys(local).forEach(k => { const f = fp(JSON.stringify(local[k])); if (sent[k] !== f) ops.push({ k, v: local[k], f }); });
      Object.keys(sent).forEach(k => { if (!(k in local)) ops.push({ k, del: true }); });
    } else Object.keys(sent).forEach(k => ops.push({ k, del: true }));
    shRunning = true;
    try {
      for (let i = 0; i < ops.length; i += 400) {
        const chunk = ops.slice(i, i + 400);
        await api.shareWrite(uid, chunk);
        chunk.forEach(o => { if (o.del) delete sent[o.k]; else sent[o.k] = o.f; });
        lsSet(shKey(uid), sent);
      }
      await runSummary();
    } finally { shRunning = false; }
  }

  /* ---------- exercise review ----------
     Every account's custom exercises are listed in suggestions/<uid>_<id> (name, muscles, sets logged) so the
     owner can pick which ones join the shared library. Kept up to date like backup; removed when the custom
     exercise goes away (deleted, or merged into the library after Claude adds it). */
  const sgKey = uid => LS + "sg:" + uid;
  let sgTimer = null;
  function scheduleSuggest(delay = 6000) { clearTimeout(sgTimer); sgTimer = setTimeout(() => syncSuggestions().catch(() => {}), delay); }
  async function syncSuggestions() {
    if (!st.user || !st.profile || !appReady() || !navigator.onLine || otherPerson(st.user.uid)) return;
    const uid = st.user.uid, sent = lsGet(sgKey(uid), {}), local = {}, ops = [];
    (S.profile.custom || []).forEach(c => {
      let sets = 0;
      (S.workouts || []).forEach(w => (w.items || []).forEach(it => { if (it.ex === c.id) sets += (it.sets || []).filter(x => parseInt(x.r) > 0).length; }));
      local[uid + "_" + c.id] = { uid, cid: c.id, name: c.name, p: c.p || [], s: c.s || [], sets, by: st.profile.name, username: st.profile.username };
    });
    Object.keys(local).forEach(k => { const f = fp(JSON.stringify(local[k])); if (sent[k] !== f) ops.push({ k, v: local[k], f }); });
    Object.keys(sent).forEach(k => { if (!(k in local)) ops.push({ k, del: true }); });
    if (!ops.length) return;
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      await api.suggestWrite(chunk);
      chunk.forEach(o => { if (o.del) delete sent[o.k]; else sent[o.k] = o.f; });
      lsSet(sgKey(uid), sent);
    }
  }
  const normName = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  async function loadReview() {
    try {
      const all = await api.listSuggestions(), groups = {};
      all.forEach(x => { const g = groups[normName(x.name)] = groups[normName(x.name)] || { key: normName(x.name), items: [] }; g.items.push(x); });
      st.review = Object.values(groups).map(g => {
        const names = {}; g.items.forEach(x => { names[x.name] = (names[x.name] || 0) + 1; });
        const top = Object.keys(names).sort((a, b) => names[b] - names[a])[0];
        return { ...g, name: top, names: Object.keys(names), people: new Set(g.items.map(x => x.uid)).size,
          sets: g.items.reduce((a, x) => a + (x.sets || 0), 0), p: g.items[0].p || [], s: g.items[0].s || [],
          decision: g.items[0].decision || null, into: g.items[0].into || null };
      }).sort((a, b) => b.people - a.people || b.sets - a.sets);
    } catch (e) { st.review = []; }
    paint();
  }
  const mName = m => (typeof MUSCLES !== "undefined" && MUSCLES[m]) || m;
  const libName = id => { try { return (LIB.find(e => e.id === id) || {}).name || id; } catch (e) { return id; } };
  function reviewText() {
    const done = (st.review || []).filter(g => g.decision === "add" || g.decision === "merge");
    return "Please update the LITEW8 exercise library (LIB + LIB_ALIASES in index.html) from my review list:\n" + done.map(g =>
      g.decision === "add"
        ? `- ADD "${g.name}" (main: ${g.p.map(mName).join(", ") || "?"}${g.s.length ? `; also: ${g.s.map(mName).join(", ")}` : ""}). Names people used: ${g.names.map(n => `"${n}"`).join(", ")}`
        : `- MERGE ${g.names.map(n => `"${n}"`).join(", ")} into ${libName(g.into)} (id ${g.into}): add these as aliases`).join("\n");
  }
  function reviewCard() {
    const r = st.review;
    if (r == null) return `<div class="card stack"><div class="eyebrow">Exercise review (only you see this)</div><div class="muted">Loading…</div></div>`;
    const open = r.filter(g => !g.decision), done = r.filter(g => g.decision === "add" || g.decision === "merge");
    let libOpts = "";
    try { libOpts = [...LIB].sort((a, b) => a.name.localeCompare(b.name)).map(e => `<option value="${h(e.id)}">${h(e.name)}</option>`).join(""); } catch (e) {}
    return `<div class="card stack" style="gap:12px"><div class="row soc-between"><div class="eyebrow">Exercise review (only you see this)</div>
        <button class="txt" style="font-size:13px" data-s="refreshreview">Refresh</button></div>
      <div class="muted" style="font-size:13px">Custom exercises people made. Add the good ones to everyone's library, merge ones that are really an existing exercise, or ignore.</div>
      ${open.length ? open.map(g => `<div class="stack soc-rv" style="gap:6px">
        <div><b>${h(g.name)}</b>${g.names.length > 1 ? ` <span class="muted" style="font-size:12px">(also ${h(g.names.filter(n => n !== g.name).join(", "))})</span>` : ""}</div>
        <div class="muted" style="font-size:12px">${h(g.p.map(mName).join(", "))}${g.s.length ? " · also " + h(g.s.map(mName).join(", ")) : ""} · ${g.people} ${g.people === 1 ? "person" : "people"} · ${g.sets} sets</div>
        ${st.merging === g.key
          ? `<div class="row" style="gap:6px;flex-wrap:nowrap"><select id="soc-into">${libOpts}</select><button class="btn sm" data-s="domerge" data-k="${h(g.key)}">Merge</button><button class="btn quiet sm" data-s="nomerge">Cancel</button></div>`
          : `<div class="row" style="gap:6px"><button class="btn sm" data-s="rvadd" data-k="${h(g.key)}">Add</button><button class="btn quiet sm" data-s="rvmerge" data-k="${h(g.key)}">Merge…</button><button class="btn quiet sm" data-s="rvignore" data-k="${h(g.key)}">Ignore</button></div>`}
      </div>`).join("") : `<div class="muted" style="font-size:14px">Nothing new to review.</div>`}
      ${done.length ? `<div class="stack" style="gap:8px;border-top:1px solid var(--line);padding-top:10px">
        <div class="eyebrow">Approved, waiting for Claude (${done.length})</div>
        ${done.map(g => `<div class="row soc-between"><span style="font-size:14px">${g.decision === "add" ? "Add" : "Merge"} <b>${h(g.name)}</b>${g.decision === "merge" ? ` → ${h(libName(g.into))}` : ""}</span>
          <button class="txt muted" style="font-size:13px" data-s="rvundo" data-k="${h(g.key)}">Undo</button></div>`).join("")}
        <button class="btn" data-s="rvcopy">Copy list for Claude</button>
        <div class="muted" style="font-size:12px">Paste it into a chat with Claude. Once the update is out, everyone's history on these exercises moves over automatically.</div>
      </div>` : ""}
    </div>`;
  }

  /* ---------- challenges ----------
     Private between the two people. The receiver's phone checks their logged sets and marks a challenge done
     (or missed after the deadline). Only the receiver can post a finished one to the feed. Types (to refine later):
       best  = beat your own best on an exercise (target set when you accept)
       reps  = a set of R reps with W on an exercise (AMRAP-style)
       count = log N workouts before the deadline
       mine  = beat the sender's best on an exercise */
  const CH_TYPES = { best: "Beat your best", reps: "Reps at a weight", count: "Log workouts", mine: "Beat my best", dist: "Cardio distance" };
  const KM_PER_MI = 1.609344;
  const distConv = (d, from, to) => (!d || from === to) ? d : (to === "km" ? d * KM_PER_MI : d / KM_PER_MI);
  const nn = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const e1 = (w, r) => w ? (r === 1 ? w : w * (1 + r / 30)) : 0;
  const myUnits = () => (S.profile && S.profile.units) || "lb";
  const conv = (w, from, to) => (!w || from === to) ? w : Math.round((to === "kg" ? w * 0.453592 : w / 0.453592) * 10) / 10;
  function bestSet(ex, beforeDate) {
    let best = null;
    (S.workouts || []).forEach(w => { if (beforeDate && w.date >= beforeDate) return; (w.items || []).forEach(it => { if (it.ex !== ex) return;
      (it.sets || []).forEach(x => { const s2 = { w: nn(x.w), r: parseInt(x.r) || 0 }; if (s2.r > 0 && (!best || e1(s2.w, s2.r) > e1(best.w, best.r) || (!s2.w && !best.w && s2.r > best.r))) best = s2; }); }); });
    return best;
  }
  const fmtSet = (x, u) => x.w ? `${+(+x.w).toFixed(1)} ${u || ""}×${x.r}`.replace(" ×", "×") : `BW×${x.r}`;
  function chDesc(c) {
    const u = (c.target && c.target.units) || myUnits();
    if (c.type === "count") return `Log ${c.target.n} workouts`;
    if (c.type === "dist") return `Cover ${+c.target.d} ${c.target.du} ${c.exName ? "of " + c.exName.toLowerCase() : "of cardio"}`;
    if (c.type === "reps") return `${c.target.r} reps with ${+c.target.w} ${u} on ${c.exName}`;
    if (c.type === "mine") return `Beat ${c.fromName}'s best on ${c.exName}: ${fmtSet(c.target, u)}`;
    return `Beat your best on ${c.exName}${c.target && c.target.e1 ? ` (${fmtSet(c.target, u)})` : ""}`;
  }
  // The challenge as the SENDER reads it ("Beat their best…", "Beat your best…" for a beat-mine challenge).
  const chText = c => { const t = chDesc(c); return c.type === "best" ? t.replace(/^Beat your best/, "Beat their best") : c.type === "mine" ? t.replace("Beat " + c.fromName + "'s best", "Beat your best") : t; };
  const resStr = c => { const r = c.result || {}; return r.d ? `${r.d} ${r.du}` : r.n ? `${r.n} workouts` : r.r ? fmtSet(r, r.units) : ""; };
  const dayLabel = d => { const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }); };
  async function loadChallenges() {
    if (!st.user || !st.profile) return;
    try { const r = await api.listChallenges(st.user.uid); st.chIn = r.incoming; st.chOut = r.outgoing; } catch (e) {}
    await checkChallenges();
    if (shareOn()) scheduleShare(3000); // challenge count is part of the profile summary
    badge(); paint();
  }
  // Receiver's phone: has a logged set met an active challenge? Or has the deadline passed?
  async function checkChallenges() {
    if (!appReady()) return;
    const today = dayStr(0);
    for (const c of (st.chIn || []).filter(c => c.status === "active")) {
      const from = c.startDate || "0000", ws = (S.workouts || []).filter(w => w.date >= from && w.date <= c.deadline);
      let result = null;
      if (c.type === "dist") {
        const du = myUnits() === "kg" ? "km" : "mi"; let tot = 0;
        ws.forEach(w => (w.items || []).forEach(it => {
          let cd = false; try { cd = isCardio(it.ex); } catch (e) {}
          if (cd && (!c.ex || it.ex === c.ex)) (it.sets || []).forEach(x => { tot += nn(x.d); });
        }));
        if (distConv(tot, du, c.target.du) >= c.target.d - 0.001) result = { d: Math.round(tot * 100) / 100, du, date: today };
      } else if (c.type === "count") {
        const n = ws.filter(w => (w.items || []).some(it => (it.sets || []).some(x => parseInt(x.r) > 0 || nn(x.d) > 0 || nn(x.t) > 0))).length;
        if (n >= c.target.n) result = { n, date: today };
      } else {
        const tu = c.target.units || myUnits();
        ws.forEach(w => (w.items || []).forEach(it => { if (it.ex !== c.ex || result) return;
          (it.sets || []).forEach(x => { if (result) return; const sw = nn(x.w), r = parseInt(x.r) || 0; if (!r) return;
            if (c.type === "reps") { if (sw >= conv(nn(c.target.w), tu, myUnits()) - 0.01 && r >= c.target.r) result = { w: sw, r, date: w.date, units: myUnits() }; }
            else { const tgt = conv(c.target.e1 || 0, tu, myUnits()); const ok = c.target.e1 ? (sw ? e1(sw, r) > tgt + 0.01 : (!c.target.w && r > c.target.r)) : r > 0;
              if (ok) result = { w: sw, r, date: w.date, units: myUnits() }; } }); }));
      }
      try {
        if (result) { await api.updateChallenge(c.id, { status: "done", result }); c.status = "done"; c.result = result; say(`Challenge done: ${chDesc(c)}`);
          note(c.from, `ch_${c.id}_done`, "chdone", { cid: c.id, text: chText(c) + (resStr(c) ? " · " + resStr(c) : "") }); }
        else if (today > c.deadline) { await api.updateChallenge(c.id, { status: "missed" }); c.status = "missed"; note(c.from, `ch_${c.id}_missed`, "chmiss", { cid: c.id, text: chText(c) }); }
      } catch (e) {}
    }
  }
  let chTimer = null;
  function scheduleChallengeCheck() { clearTimeout(chTimer); chTimer = setTimeout(() => checkChallenges().then(paint).catch(() => {}), 3000); }
  function chCard(c, mine) {
    const who = mine ? `You → <b>${h(c.toName)}</b>` : `<b>${h(c.fromName)}</b> challenged you`;
    const stat = { sent: mine ? "Waiting for them to accept" : "", active: `Until ${dayLabel(c.deadline)}`, done: "Done ✓", missed: "Missed", declined: "Declined", cancelled: "Cancelled" }[c.status] || "";
    const res = c.status === "done" && c.result ? (c.result.d ? `${c.result.d} ${c.result.du}` : c.result.n ? `${c.result.n} workouts` : `${fmtSet(c.result, c.result.units)} on ${dayLabel(c.result.date)}`) : "";
    const actions = !mine && c.status === "sent"
      ? `<button class="btn sm" data-s="chacc" data-id="${h(c.id)}">Accept</button><button class="btn quiet sm" data-s="chdec" data-id="${h(c.id)}">Decline</button>`
      : !mine && c.status === "done"
        ? (c.posted ? `<span class="muted" style="font-size:13px">Posted to feed</span><button class="txt muted" style="font-size:13px" data-s="chpost" data-id="${h(c.id)}" data-v="0">Remove</button>`
                    : `<button class="btn sm" data-s="chpost" data-id="${h(c.id)}" data-v="1">Post to feed</button>`)
        : mine && c.status === "sent" ? `<button class="txt muted" style="font-size:13px" data-s="chcancel" data-id="${h(c.id)}">Cancel</button>`
        : ["done", "missed", "declined", "cancelled"].includes(c.status) ? `<button class="txt muted" style="font-size:13px" data-s="chdel" data-id="${h(c.id)}">Clear</button>` : "";
    return `<div class="card stack" style="gap:8px"><div class="row soc-between"><div>${who}</div><span class="muted" style="font-size:12px">${h(stat)}</span></div>
      <div style="font-size:15px;font-weight:600">${h(chDesc(c))}</div>
      ${c.note ? `<div class="muted" style="font-size:13px">"${h(c.note)}"</div>` : ""}
      ${res ? `<div class="soc-you" style="font-size:13px">${mine ? h(c.toName) + ": " : ""}${h(res)}</div>` : ""}
      ${c.status === "sent" || c.status === "active" ? `<div class="muted" style="font-size:12px">Deadline ${h(dayLabel(c.deadline))}</div>` : ""}
      ${actions ? `<div class="row" style="gap:8px">${actions}</div>` : ""}</div>`;
  }
  function chForm() {
    const f = st.chForm, fr = st.friends || [];
    if (!fr.length) return `<div class="card muted" style="font-size:14px">Add a friend first, then you can challenge them.</div>`;
    let opts = "";
    try { opts = Object.values(exMap()).filter(e => !e.cardio).sort((a, b) => a.name.localeCompare(b.name)).map(e => `<option value="${h(e.id)}" ${f.ex === e.id ? "selected" : ""}>${h(e.name)}</option>`).join(""); } catch (e) {}
    return `<form class="card stack" id="soc-chf" style="gap:10px"><div class="eyebrow">New challenge</div>
      <label>Friend<select id="chf-to">${fr.map(x => `<option value="${h(x.uid)}" ${f.to === x.uid ? "selected" : ""}>${h(x.name)} @${h(x.username)}</option>`).join("")}</select></label>
      <label>Type<select id="chf-type" data-s="chtype">${Object.entries(CH_TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      ${f.type !== "count" && f.type !== "dist" ? `<label>Exercise<select id="chf-ex">${opts}</select></label>` : ""}
      ${f.type === "dist" ? `<div class="grid2"><label>Activity<select id="chf-ex"><option value="">Any cardio</option>${(() => { try { return Object.values(exMap()).filter(e => e.cardio).map(e => `<option value="${h(e.id)}">${h(e.name)}</option>`).join(""); } catch (e) { return ""; } })()}</select></label>
        <label>Distance (${myUnits() === "kg" ? "km" : "mi"})<input id="chf-d" inputmode="decimal" value="${h(f.d || "")}"></label></div>` : ""}
      ${f.type === "reps" ? `<div class="grid2"><label>Weight (${myUnits()})<input id="chf-w" inputmode="decimal" value="${h(f.w || "")}"></label><label>Reps<input id="chf-r" inputmode="numeric" value="${h(f.r || "")}"></label></div>` : ""}
      ${f.type === "count" ? `<label>Workouts<input id="chf-n" inputmode="numeric" value="${h(f.n || "4")}"></label>` : ""}
      <label>Time to do it<select id="chf-days">${[3, 7, 14, 30].map(d => `<option value="${d}" ${(+f.days || 7) === d ? "selected" : ""}>${d} days</option>`).join("")}</select></label>
      <label>Note (optional)<input id="chf-note" maxlength="80" placeholder="bet you can't"></label>
      ${f.err ? `<div class="soc-err">${h(f.err)}</div>` : ""}
      <div class="row" style="gap:8px"><button class="btn" type="submit">Send challenge</button><button class="btn quiet" type="button" data-s="chcancelform">Cancel</button></div>
    </form>`;
  }
  function challengesBlock() {
    const inc = st.chIn || [], out = st.chOut || [];
    const order = c => ({ sent: 0, active: 1, done: 2, missed: 3, declined: 4, cancelled: 5 }[c.status] ?? 9);
    const list = [...inc.map(c => [c, false]), ...out.map(c => [c, true])].sort((a, b) => order(a[0]) - order(b[0]) || String(b[0].deadline).localeCompare(String(a[0].deadline)));
    return `${st.chForm ? chForm() : `<button class="btn wide" data-s="chnew">New challenge</button>`}
      ${list.length ? list.map(([c, mine]) => chCard(c, mine)).join("") : `<div class="card muted" style="font-size:14px">No challenges yet. Challenge a friend to beat their best, hit a rep target, or log workouts.</div>`}`;
  }

  /* ---------- feed ---------- */
  async function loadFeed() {
    if (!st.user || !st.profile || st.feedBusy) return;
    st.feedBusy = true; paint();
    try {
      const since = dayStr(FEED_DAYS);
      const people = [...(st.friends || []).map(f => ({ uid: f.uid, name: f.name, username: f.username }))];
      if (shareOn()) people.push({ uid: st.user.uid, name: st.profile.name, username: st.profile.username, self: true });
      const lists = await Promise.all(people.map(p => api.friendWorkouts(p.uid, since).then(ws => ws.map(w => ({ ...w, who: p }))).catch(() => [])));
      // finished challenges people chose to post (friends' and your own)
      const chUids = [...(st.friends || []).map(f => f.uid), st.user.uid];
      const chs = (await Promise.all(chUids.map(u => api.postedChallenges(u).catch(() => [])))).flat()
        .filter(c => c.result && (c.result.date || "") >= since)
        .map(c => ({ kind: "ch", id: "ch_" + c.id, c, date: c.result.date, created: 0, who: { uid: c.to, self: c.to === st.user.uid } }));
      const all = lists.flat().concat(chs).sort((a, b) => a.date === b.date ? (b.created || 0) - (a.created || 0) : (a.date < b.date ? 1 : -1)).slice(0, 40);
      await Promise.all(all.filter(w => w.kind !== "ch").flatMap(w => [
        api.reactions(w.who.uid, w.id).then(r => { w.reacts = r; }).catch(() => { w.reacts = []; }),
        api.comments(w.who.uid, w.id).then(c => { w.cmts = c.sort((a, b) => tms(a.at) - tms(b.at)); }).catch(() => { w.cmts = []; })]));
      st.feed = all;
      // comments you haven't seen yet get a highlight this time; opening the feed counts as seeing them
      st.cmtSeenPrev = lsGet(cmtSeenKey(), 0); lsSet(cmtSeenKey(), Date.now()); st.newCmts = 0; badge();
    } catch (e) { if (!st.feed) st.feed = []; }
    st.feedBusy = false; paint(); focusPost();
  }

  /* ---------- AI weekly report ----------
     On by default. While on, this phone keeps users/{uid}/report/input up to date with the same numbers Shane's
     own report uses (syncPayload() in index.html, last ~4 months). Every Sunday a GitHub job in the private
     workout-data repo copies everyone's input there, Shane's scheduled Claude task writes a report per person,
     and the job posts each report back to users/{uid}/report/latest, which shows on the Week tab. */
  const aiOnKey = uid => LS + "aion:" + uid, aiFpKey = uid => LS + "aifp:" + uid;
  const aiOn = () => !!(st.user && lsGet(aiOnKey(st.user.uid), true));
  const usesOldSync = () => typeof S !== "undefined" && S && S.sync; // Shane's original repo connection: its report wins
  async function syncReportInput() {
    if (!st.user || !st.profile || !appReady() || typeof syncPayload !== "function" || !navigator.onLine || !caughtUp() || otherPerson(st.user.uid)) return;
    const uid = st.user.uid;
    if (!aiOn()) {
      if (lsGet(aiFpKey(uid), null) !== "off") { await api.reportInputDelete(uid); lsSet(aiFpKey(uid), "off"); }
      return;
    }
    const p = syncPayload();
    const cutoff = new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
    p.workouts = (p.workouts || []).filter(w => w.date >= cutoff);
    p.bodyStats = (p.bodyStats || []).filter(x => x.date >= cutoff);
    delete p.photos;
    p.person = { name: st.profile.name, username: st.profile.username, isOwner: isOwner() };
    const { updated, ...rest } = p;
    const f = fp(JSON.stringify(rest));
    if (lsGet(aiFpKey(uid), null) === f) return;
    await api.reportInputSet(uid, JSON.stringify(p));
    lsSet(aiFpKey(uid), f);
  }
  async function pullReport() {
    if (!st.user || !aiOn() || usesOldSync() || typeof S === "undefined") return;
    let r; try { r = await api.reportLatest(st.user.uid); } catch (e) { return; }
    if (!r || !r.md || (S.report && S.report.text === r.md)) return;
    const m = r.md.match(/^<!--\s*date:\s*([0-9-]+)\s*-->/);
    S.report = { text: r.md, date: m ? m[1] : new Date().toISOString().slice(0, 10), seen: false };
    try { if (typeof Local !== "undefined") await Local.put("meta", "report", S.report); } catch (e) {}
    if (S.status === "ok" && !S.edit && typeof renderView === "function") renderView();
  }

  /* ---------- drawing ---------- */
  const field = (id, label, type, extra = "") =>
    `<label>${label}<input id="${id}" type="${type}" ${extra}></label>`;

  function body() {
    const err = st.err ? `<div class="soc-err" role="alert">${h(st.err)}</div>` : "";
    const note = st.note ? `<div class="notice">${h(st.note)}</div>` : "";
    switch (st.view) {
      case "loading":
        return `<div class="card muted">Connecting…</div>`;
      case "offline":
        return `<div class="card stack"><div><b>Can't connect right now.</b></div>
          <div class="muted" style="font-size:14px">Friends needs a signal. Your workouts are safe on this phone and logging works as normal.</div>
          <button class="btn" data-s="retry">Try again</button></div>`;
      case "signin":
        return `${note}<div class="seg soc-seg" role="group" aria-label="Sign in or create account">
            <button data-s="tab" data-t="signin" class="${st.tab === "signin" ? "on" : ""}">Sign in</button>
            <button data-s="tab" data-t="signup" class="${st.tab === "signup" ? "on" : ""}">Create account</button></div>
          ${st.tab === "signin" ? `
          <form class="card stack" id="soc-signin">
            ${field("soc-email", "Email", "email", 'autocomplete="email" inputmode="email" required')}
            ${field("soc-pw", "Password", "password", 'autocomplete="current-password" required')}
            ${err}
            <button class="btn wide" type="submit" ${st.busy ? "disabled" : ""}>${st.busy ? "Signing in…" : "Sign in"}</button>
            <button class="txt" type="button" data-s="forgot">Forgot password?</button>
          </form>` : `
          <form class="card stack" id="soc-signup">
            <div class="muted" style="font-size:14px">Nothing is shared until you turn sharing on.</div>
            ${field("soc-name", "Your name", "text", 'autocomplete="name" maxlength="40" required')}
            ${field("soc-user", "Username (friends add you with this)", "text", 'autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" maxlength="21" placeholder="e.g. shane.lifts" required')}
            ${field("soc-email", "Email", "email", 'autocomplete="email" inputmode="email" required')}
            ${field("soc-pw", "Password (8+ characters)", "password", 'autocomplete="new-password" minlength="8" required')}
            ${err}
            <button class="btn wide" type="submit" ${st.busy ? "disabled" : ""}>${st.busy ? "Creating…" : "Create account"}</button>
          </form>`}
          <div class="muted" style="font-size:12px;text-align:center">Friends only ever see your name, profile photo (if you add one) and the workout numbers you choose to share. Progress photos never leave this phone.</div>`;
      case "finish":
        return `<form class="card stack" id="soc-finish">
            <div><b>Almost done.</b></div>
            <div class="muted" style="font-size:14px">Pick the name and username friends will see.</div>
            ${field("soc-name", "Your name", "text", `maxlength="40" required value="${h(st.user.displayName || "")}"`)}
            ${field("soc-user", "Username (friends add you with this)", "text", 'autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="21" placeholder="e.g. shane.lifts" required')}
            ${err}
            <button class="btn wide" type="submit" ${st.busy ? "disabled" : ""}>${st.busy ? "Saving…" : "Finish"}</button>
          </form>
          <div class="card stack" style="gap:6px"><div class="eyebrow">Account ID</div>
            <div class="num soc-id">${h(st.user.uid)}</div>
            <button class="btn quiet sm" data-s="copy" data-v="${h(st.user.uid)}">Copy ID</button></div>
          <button class="btn quiet" data-s="signout">Sign out</button>`;
      case "account": {
        const p = st.profile, tabs = "";
        return `${note}${tabs}<div class="card soc-me"><button class="soc-name soc-who" style="width:auto;flex:none" data-s="prof" data-u="${h(st.user.uid)}" aria-label="My profile">${avatar(st.user.uid, p.name, 48)}</button><div style="flex:1;min-width:0"><div style="font-size:18px;font-weight:700">${h(p.name)}</div>
            <div class="soc-user" style="font-size:15px">@${h(p.username)}</div></div>
            <span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn quiet sm" data-s="prof" data-u="${h(st.user.uid)}">My profile</button><button class="btn quiet sm" data-s="copy" data-v="@${h(p.username)}">Copy</button></span></div>${friendsBlock()}`;

      }
    }
    return "";
  }
  // Reactions: any emoji. These three always show as one-tap buttons; any other emoji someone used shows next to
  // them, and "+" opens the full picker (emoji-data.js, loaded the first time it's opened).
  const EMOJI = ["🔥", "💪", "👏"];
  const EMOJI_MAX = 32; // rules allow up to 32 characters (the longest emoji, e.g. some flags, is 14)
  const emRecentKey = () => LS + "emrecent";
  function loadEmojiData() {
    if (window.EMOJI_DATA) return Promise.resolve(window.EMOJI_DATA);
    if (loadEmojiData.p) return loadEmojiData.p;
    return loadEmojiData.p = new Promise((ok, no) => {
      const sc = document.createElement("script"); sc.src = "emoji-data.js";
      sc.onload = () => ok(window.EMOJI_DATA || []); sc.onerror = () => { loadEmojiData.p = null; no(new Error("emoji list")); };
      document.head.appendChild(sc);
    });
  }
  // Full-screen emoji picker. Its own element (#soc-pick) so feed redraws don't touch it.
  function openEmojiPicker(onPick, current) {
    let root = document.getElementById("soc-pick");
    if (!root) { root = document.createElement("div"); root.id = "soc-pick"; document.body.appendChild(root); }
    const close = () => { root.innerHTML = ""; document.removeEventListener("keydown", esc); };
    const esc = ev => { if (ev.key === "Escape") close(); };
    document.addEventListener("keydown", esc);
    const recent = lsGet(emRecentKey(), []).filter(x => typeof x === "string").slice(0, 16);
    const btn = e => `<button class="em${e === current ? " on" : ""}" data-em="${h(e)}" aria-label="${h(e)}">${h(e)}</button>`;
    root.innerHTML = `<div class="sheet top2 em-sheet" role="dialog" aria-label="Pick a reaction">
      <header class="sh-h"><button class="txt" data-emx>Cancel</button><h2>React</h2><span style="width:48px"></span></header>
      <div class="em-top"><input class="em-q" type="search" placeholder="Search emoji" autocomplete="off" aria-label="Search emoji">
        <div class="em-tabs"></div></div>
      <div class="sh-b em-body"><div class="inner"><div class="muted">Loading…</div></div></div></div>`;
    const body = root.querySelector(".em-body .inner"), q = root.querySelector(".em-q"), tabs = root.querySelector(".em-tabs");
    let groups = [];
    const pickRow = () => `<div class="em-h">Quick</div><div class="em-grid">${[...new Set([...EMOJI, ...recent])].map(btn).join("")}</div>`;
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      if (term) {
        const words = term.split(/\s+/), hits = [];
        groups.forEach(g => g.list.forEach(([e, k]) => { if (words.every(w => (" " + k).includes(" " + w))) hits.push(e); }));
        body.innerHTML = hits.length ? `<div class="em-grid">${hits.slice(0, 300).map(btn).join("")}</div>` : `<div class="muted">No emoji found for “${h(term)}”.</div>`;
        return;
      }
      body.innerHTML = pickRow() + groups.map((g, i) => `<div class="em-h" id="em-g${i}">${h(g.name)}</div><div class="em-grid">${g.list.map(x => btn(x[0])).join("")}</div>`).join("");
    };
    root.onclick = ev => {
      if (ev.target.closest("[data-emx]")) { close(); return; }
      const tb = ev.target.closest("[data-emg]");
      if (tb) { q.value = ""; draw(); const el = document.getElementById("em-g" + tb.dataset.emg); if (el) el.scrollIntoView({ block: "start" }); return; }
      const b = ev.target.closest("[data-em]"); if (!b) return;
      const e = b.dataset.em; lsSet(emRecentKey(), [e, ...recent.filter(x => x !== e)].slice(0, 16));
      close(); onPick(e);
    };
    q.oninput = draw;
    body.innerHTML = pickRow() + `<div class="muted" style="margin-top:12px">Loading all emoji…</div>`;
    loadEmojiData().then(data => {
      groups = data.map(([name, icon, lines]) => ({ name, icon, list: lines.split("\n").map(l => l.split("\t")) }));
      tabs.innerHTML = groups.map((g, i) => `<button class="em-tab" data-emg="${i}" aria-label="${h(g.name)}">${h(g.icon)}</button>`).join("");
      if (root.firstChild) draw();
    }).catch(() => { body.insertAdjacentHTML("beforeend", `<div class="muted" style="margin-top:12px">Couldn't load the full list (no signal?). The quick ones above still work.</div>`); });
  }
  function relDay(d) {
    if (d === dayStr(0)) return "Today";
    if (d === dayStr(1)) return "Yesterday";
    const [y, m, dd] = d.split("-").map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }
  function wFmt(x, from) {
    const to = (S.profile && S.profile.units) || "lb";
    if (!x.w) return `BW×${x.r}`;
    let w = x.w;
    if (from !== to) w = Math.round((to === "kg" ? w * 0.453592 : w / 0.453592) * 2) / 2;
    return `${+w.toFixed(1)}×${x.r}`;
  }
  // "You:" line under a friend's exercise: your best and your last time on the same exercise (your own units).
  function myLine(ex) {
    let best = null, bestE = -1, last = null, lastD = "";
    const n = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
    (S.workouts || []).forEach(w => (w.items || []).forEach(it => {
      if (it.ex !== ex) return;
      const sets = (it.sets || []).map(x => ({ w: n(x.w), r: parseInt(x.r) || 0 })).filter(x => x.r > 0);
      if (!sets.length) return;
      sets.forEach(x => { const e = x.w ? x.w * (1 + x.r / 30) : x.r; if (e > bestE) { bestE = e; best = x; } });
      if (w.date > lastD) { lastD = w.date; last = sets.reduce((a, x) => (x.w > a.w || (x.w === a.w && x.r > a.r)) ? x : a, sets[0]); }
    }));
    if (!best) return "";
    const f = x => x.w ? `${+x.w.toFixed(1)}×${x.r}` : `BW×${x.r}`;
    return `<div class="muted soc-you">You: best ${f(best)}${last && (last.w !== best.w || last.r !== best.r) ? ` · last ${f(last)}` : ""}</div>`;
  }
  // Saves a friend's exercises as one of my routines. Exercises not in the library are matched to my own custom
  // exercises by name, or created from the name + muscles they shared. items: [{ex, name, p, s, sets: count}]
  async function importRoutine(src, base, from) {
    const norm = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const lib = new Set((typeof LIB !== "undefined" ? LIB : []).map(e => e.id));
    S.profile.custom = S.profile.custom || [];
    const items = (src || []).map((it, i) => {
      let id = it.ex;
      if (!lib.has(id)) {
        const mine = S.profile.custom.find(c => norm(c.name) === norm(it.name));
        if (mine) id = mine.id;
        else { id = "c" + Date.now().toString(36) + i; S.profile.custom.push({ id, name: it.name, p: it.p && it.p.length ? it.p : ["chest"], s: it.s || [] }); }
      }
      return { ex: id, sets: Math.max(1, parseInt(it.sets) || 3) };
    });
    // don't silently make two routines with the same name
    const taken = new Set((S.profile.routines || []).map(r => r.name));
    let name = base, k = 2; while (taken.has(name)) name = `${base} (${k++})`;
    const r = { id: "r" + Date.now().toString(36), name, items };
    if (from && from.name) r.from = { name: String(from.name).slice(0, 40), username: String(from.username || "").slice(0, 21) };
    S.profile.routines = (S.profile.routines || []).concat([r]);
    if (typeof saveProfile === "function") await saveProfile();
    if (typeof render === "function") render();
    return name;
  }
  async function copyRoutine(w) {
    return importRoutine((w.items || []).map(it => ({ ...it, sets: it.sets.length || 3 })), `${w.who.name}'s ${w.name || "workout"}`, w.who);
  }
  // "3.1 mi · 28:30 (9:12/mi)" in the viewer's distance unit
  function cardioFmt(x, from) {
    const to = myUnits() === "kg" ? "km" : "mi";
    let d = x.d || 0;
    if (d && from && from !== to) d = Math.round((to === "km" ? d * 1.609344 : d / 1.609344) * 100) / 100;
    const mm = v => { const t = Math.round(v * 60), hh = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), ss = t % 60; return (hh ? hh + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0"); };
    return [d ? `${+d.toFixed(2)} ${to}` : "", x.t ? mm(x.t) : "", d && x.t ? `(${mm(x.t / d)}/${to})` : ""].filter(Boolean).join(" · ");
  }
  /* ---------- comments ----------
     users/{owner}/workouts/{wid}/comments/{id} {by, name, username, text (1-280), at}. Friends of the workout's owner
     (and the owner) can read and post; no editing; delete your own, or any on your own workout. */
  const CMT_MAX = 280;
  const tms = a => !a ? Date.now() : typeof a === "number" ? a : a.toMillis ? a.toMillis() : a.seconds ? a.seconds * 1000 : Date.now();
  const cmtSeenKey = () => LS + "cmtseen:" + (st.user ? st.user.uid : "");
  const cKey = w => w.who.uid + "/" + w.id;
  st.cdraft = st.cdraft || {}; st.cexp = st.cexp || {};
  function ago(t) {
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return "now"; if (m < 60) return m + "m"; const hr = Math.round(m / 60); if (hr < 24) return hr + "h";
    const d = Math.round(hr / 24); return d < 7 ? d + "d" : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  // GIFs/stickers in comments come from the phone's keyboard (iPhone: copy + paste; Android Chrome: straight from
  // Gboard once Chrome's "IME media insertion" is on) or a paste. Kept as a data: URL in media/{commentId}.
  // GIF / WebP / PNG only (no JPEG, so it doesn't turn into photo sharing), max MEDIA_MAX bytes.
  const MEDIA_MAX = 700 * 1024, MEDIA_TYPES = ["image/gif", "image/webp", "image/png"];
  st.cimg = st.cimg || {}; st.media = st.media || {};
  function mediaFor(w, c) {
    const key = w.who.uid + "/" + w.id + "/" + c.id;
    if (c.localMedia) return c.localMedia;
    const m = st.media[key];
    if (m === undefined && !String(c.id).startsWith("tmp")) {
      st.media[key] = null;
      api.media(w.who.uid, w.id, c.id).then(d => { st.media[key] = /^data:image\/(gif|webp|png);base64,/.test(d || "") ? d : false; paint(); }).catch(() => { delete st.media[key]; });
    }
    return m;
  }
  function commentsBlock(w) {
    const list = w.cmts || [], k = cKey(w), uid = st.user.uid;
    const friendIds = new Set((st.friends || []).map(f => f.uid));
    const shown = list.length > 3 && !st.cexp[k] ? list.slice(-2) : list;
    const row = c => {
      const self = c.by === uid, t = tms(c.at), fresh = !self && st.cmtSeenPrev && t > st.cmtSeenPrev;
      const nm = self ? "You" : c.name || "@" + c.username;
      const name = `<button class="soc-name" data-s="prof" data-u="${h(c.by)}" data-n="${h(c.name || "")}" data-un="${h(c.username || "")}"><b>${h(nm)}</b></button>`;
      const face = `<button class="soc-name soc-cav" data-s="prof" data-u="${h(c.by)}" data-n="${h(c.name || "")}" data-un="${h(c.username || "")}" aria-label="${h(nm)}">${avatar(c.by, c.name || c.username, 26)}</button>`;
      const can = self || w.who.self;
      let pic = "";
      if (c.media) { const m = mediaFor(w, c); pic = m ? `<img class="soc-cimg" src="${h(m)}" alt="GIF" loading="lazy">` : m === false ? "" : `<div class="soc-cimg ph">GIF…</div>`; }
      return `<div class="soc-cmt${fresh ? " new" : ""}">${face}<div class="soc-ctext">${name} ${h(c.text)}${pic}</div>
        <div class="soc-cmeta"><span>${h(ago(t))}</span>${can ? `<button class="txt" data-s="cdel" data-o="${h(w.who.uid)}" data-w="${h(w.id)}" data-c="${h(c.id)}">${st.cdelAsk === c.id ? "Delete?" : "Delete"}</button>` : ""}</div></div>`;
    };
    const att = st.cimg[k];
    return `<div class="soc-cmts">
      ${list.length > shown.length ? `<button class="txt" style="font-size:13px" data-s="call" data-k="${h(k)}">Show all ${list.length} comments</button>` : ""}
      ${shown.map(row).join("")}
      ${att ? `<div class="soc-catt"><img src="${h(att)}" alt="GIF to post"><button class="txt" data-s="cimgx" data-k="${h(k)}" aria-label="Remove GIF">✕</button></div>` : ""}
      <div class="soc-cform"><div class="soc-cin" contenteditable="true" role="textbox" data-k="${h(k)}" enterkeyhint="send" autocapitalize="sentences" data-ph="${w.who.self ? "Reply…" : "Add a comment…"}" aria-label="Comment">${h(st.cdraft[k] || "")}</div>
        <label class="soc-cgif" aria-label="Add a GIF from your phone">GIF<input type="file" accept="image/gif,image/webp" data-k="${h(k)}" hidden></label>
        <button class="txt" data-s="cpost" data-o="${h(w.who.uid)}" data-w="${h(w.id)}">Post</button></div>
    </div>`;
  }
  // A picture arrived in a comment box (keyboard insert, paste or drop): check it and attach it.
  function takeImage(box, file, fromPaste) {
    const k = box.dataset.k;
    if (!MEDIA_TYPES.includes(file.type)) { say(file.type === "image/jpeg" ? "Photos can't go in comments. GIFs and stickers can." : "That kind of picture isn't supported. Try a GIF."); return; }
    if (file.size > MEDIA_MAX) { say(`That GIF is too big (${Math.round(file.size / 1024)} KB, max ${MEDIA_MAX / 1024} KB). Try a smaller one.`); return; }
    const r = new FileReader();
    r.onload = () => { st.cimg[k] = String(r.result); paint();
      // Android Chrome (and some keyboards) flatten a copied GIF to a still PNG on the clipboard. Say so.
      if (fromPaste && file.type === "image/png") say("Pasted as a still picture. To keep a GIF moving, save it to your phone and tap GIF.");
    };
    r.readAsDataURL(file);
  }
  async function postComment(ouid, wid) {
    const w = (st.feed || []).find(x => x.id === wid && x.who.uid === ouid); if (!w) return;
    const k = cKey(w), text = String(st.cdraft[k] || "").trim().slice(0, CMT_MAX), media = st.cimg[k] || null;
    if ((!text && !media) || st.cbusy) return;
    st.cbusy = true;
    const tmp = { id: "tmp" + Date.now(), by: st.user.uid, name: st.profile.name, username: st.profile.username, text, at: Date.now(), media: !!media, localMedia: media };
    w.cmts = (w.cmts || []).concat([tmp]); st.cdraft[k] = ""; delete st.cimg[k]; paint();
    try { tmp.id = await api.addComment(ouid, wid, me(), text, media);
      if (media) st.media[ouid + "/" + wid + "/" + tmp.id] = media;
      const q = media ? (text ? text.slice(0, 140) + " 🎞️" : "🎞️ GIF") : text;
      const nv = { wid, wname: w.name, text: q.length > 150 ? q.slice(0, 149) + "…" : q }, nid = `c_${wid}_${tmp.id}`;
      if (ouid !== st.user.uid) note(ouid, nid, "cmt", nv);
      else [...new Set((w.cmts || []).map(c => c.by))].filter(u => u && u !== st.user.uid).slice(0, 10).forEach(u => note(u, nid, "reply", nv)); // you replied on your own workout
    }
    catch (e) { w.cmts = w.cmts.filter(c => c !== tmp); st.cdraft[k] = text; if (media) st.cimg[k] = media; say("Couldn't post. Check your signal."); }
    st.cbusy = false; paint();
  }
  // Dot on the Feed tab for new comments on your own shared workouts from the last week (checked on app start).
  async function checkComments() {
    if (!st.user || !shareOn() || typeof S === "undefined" || !S.workouts) return;
    const since = dayStr(7), seen = lsGet(cmtSeenKey(), 0), uid = st.user.uid;
    if (!seen) { lsSet(cmtSeenKey(), Date.now()); return; }
    const mine = S.workouts.filter(w => w.date >= since).slice(0, 8);
    const lists = await Promise.all(mine.map(w => api.comments(uid, w.id).catch(() => [])));
    st.newCmts = lists.flat().filter(c => c.by !== uid && tms(c.at) > seen).length; badge();
  }
  const feedDot = () => (st.chIn || []).some(c => c.status === "sent") || (st.newCmts || 0) > 0;

  /* ---------- notifications (the bell) ----------
     When someone does something to you (friend request, challenge, reaction, comment…), their phone drops a small
     note in users/{you}/notes. Your phone listens live while the app is open: the bell shows a count, a toast pops
     up for new ones, and the bell sheet lists them (tap one to jump there). "Seen" is kept per phone in
     localStorage. Notes older than 30 days are cleared. A web app can't push to a closed phone, so this is in-app only. */
  const NOTE_DAYS = 30;
  const ntSeenKey = () => LS + "ntseen:" + (st.user ? st.user.uid : "");
  function note(to, id, type, extra) {
    if (!api.putNote || !st.user || !st.profile || !to || to === st.user.uid) return;
    const v = { from: st.user.uid, name: String(st.profile.name || "").slice(0, 40), username: st.profile.username, type };
    const max = { text: 160, wname: 60, emoji: 32 };
    Object.entries(extra || {}).forEach(([k, x]) => { if (x != null && x !== "") v[k] = String(x).slice(0, max[k] || 80); });
    api.putNote(to, id, v).then(() => nudge(to)).catch(() => {});
  }
  // Ask the notification service to look at this person's new notes now. It reads the notes itself, so nothing sent here is trusted.
  async function nudge(to) {
    if (!NOTIFY_URL || !api.idToken) return;
    try { const token = await api.idToken(); await fetch(NOTIFY_URL, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ to, channel }), keepalive: true }); } catch (e) {}
  }
  function unnote(to, id) { if (api.delNote && st.user && to && to !== st.user.uid) api.delNote(to, id).catch(() => {}); }
  const noteAt = n => n.at ? tms(n.at) : 0;
  const ntCount = () => { const seen = lsGet(ntSeenKey(), 0); return (st.notes || []).filter(n => noteAt(n) > seen).length; };
  let ntStop = null, ntUid = null;
  function stopNotes() { if (ntStop) { try { ntStop(); } catch (e) {} } ntStop = null; ntUid = null; st.notes = []; }
  async function watchNotes() {
    if (!api.watchNotes || !st.user || !st.profile || ntUid === st.user.uid) return;
    stopNotes(); const uid = ntUid = st.user.uid; let first = true;
    try {
      const stop = await api.watchNotes(uid, list => {
        if (ntUid !== uid) return;
        const before = new Map((st.notes || []).map(n => [n.id, noteAt(n)]));
        const old = Date.now() - NOTE_DAYS * 864e5;
        st.notes = list.filter(n => noteAt(n) && noteAt(n) > old);
        if (first) { first = false; const stale = list.filter(n => noteAt(n) && noteAt(n) <= old).map(n => n.id); if (stale.length && api.clearNotes) api.clearNotes(uid, stale).catch(() => {}); }
        else {
          const fresh = st.notes.filter(n => before.get(n.id) !== noteAt(n) && noteAt(n) > lsGet(ntSeenKey(), 0));
          if (fresh.length) {
            if (!(st.open && st.panel === "notes")) say(noteLine(fresh[0], true));
            if (fresh.some(n => /^ch/.test(n.type))) loadChallenges().catch(() => {});
            if (fresh.some(n => n.type === "freq" || n.type === "friend")) loadFriends().catch(() => {});
          }
        }
        if (st.open && st.panel === "notes") markSeen();
        badge(); paint();
      });
      if (ntUid === uid) ntStop = stop; else try { stop(); } catch (e) {}
    } catch (e) { if (ntUid === uid) ntUid = null; }
  }
  /* ---------- phone notifications (push) ----------
     The phone signs up with the browser's push service and saves that address in pushsubs/{uid}_{phone}. Every few
     minutes a GitHub job (tools/send-push.mjs) sends one notification per phone for new notes. iPhone only allows this
     from the Home Screen app (iOS 16.4+), and only after the person taps Allow. */
  const pushOnKey = () => LS + "pushon:" + (st.user ? st.user.uid : ""), pushIdKey = () => LS + "pushid:" + (st.user ? st.user.uid : ""), pushAtKey = () => LS + "pushat:" + (st.user ? st.user.uid : "");
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  function pushState() {
    if (native()) { const s = window.Native ? Native.push.state : "unsupported"; return s === "allowed" ? (lsGet(pushOnKey(), false) ? "on" : "off") : s; }
    if (!("serviceWorker" in navigator)) return "unsupported";
    if (isIOS() && !standalone()) return "install";
    if (!("PushManager" in window) || !("Notification" in window)) return isIOS() ? "update" : "unsupported";
    if (Notification.permission === "denied") return "denied";
    return Notification.permission === "granted" && lsGet(pushOnKey(), false) ? "on" : "off";
  }
  const b64u = x => { const r = atob((x + "=".repeat((4 - x.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, c => c.charCodeAt(0)); };
  const pushSubId = sub => st.user.uid + "_" + fp(sub.endpoint);
  // quiet = the app-start refresh: only re-save when the address changed or once a day.
  async function pushSubscribe(quiet) {
    if (native()) { // Android app: Google's messaging instead of browser push
      const token = await Native.push.on(!quiet); if (!token) throw Object.assign(new Error("denied"), { code: "denied" });
      const id = st.user.uid + "_a" + fp(token), was = lsGet(pushIdKey(), "");
      if (was && was !== id) await api.delPushSub(was).catch(() => {});
      if (!quiet || was !== id || Date.now() - lsGet(pushAtKey(), 0) > 864e5) { await api.savePushSub(id, st.user.uid, { fcm: token }); lsSet(pushAtKey(), Date.now()); }
      lsSet(pushIdKey(), id); lsSet(pushOnKey(), true); return;
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const pub = await api.pushKey(); if (!pub) throw Object.assign(new Error("nokey"), { code: "nokey" });
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(pub) });
    }
    const id = pushSubId(sub), j = sub.toJSON();
    if (!quiet || lsGet(pushIdKey(), "") !== id || Date.now() - lsGet(pushAtKey(), 0) > 864e5) {
      await api.savePushSub(id, st.user.uid, { endpoint: j.endpoint, keys: j.keys || {} }); lsSet(pushAtKey(), Date.now());
    }
    lsSet(pushIdKey(), id); lsSet(pushOnKey(), true);
  }
  async function pushOff() {
    if (native()) { const id = lsGet(pushIdKey(), ""); if (id) await api.delPushSub(id).catch(() => {}); lsSet(pushOnKey(), false); lsSet(pushIdKey(), ""); return; }
    try {
      const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
      if (sub) { await api.delPushSub(pushSubId(sub)).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
      else if (lsGet(pushIdKey(), "")) await api.delPushSub(lsGet(pushIdKey(), "")).catch(() => {});
    } catch (e) {}
    lsSet(pushOnKey(), false); lsSet(pushIdKey(), "");
  }
  function pushCard(compact) {
    if (!st.user || !st.profile) return "";
    const ps = pushState(), busy = st.pushBusy;
    if (ps === "unsupported") return "";
    if (ps === "on") return `<div class="card row soc-between" style="gap:10px"><div><div style="font-weight:600">Phone notifications</div><div class="muted" style="font-size:13px">On for this phone</div></div>
      <button class="btn quiet sm" data-s="pushoff" ${busy ? "disabled" : ""}>Turn off</button></div>`;
    const msg = {
      off: "Get a notification on this phone when friends send requests, challenge you, react or comment, even when LITEW8 is closed.",
      install: "On iPhone, notifications only work from the Home Screen app. Add LITEW8 to your Home Screen, open it from there, then turn them on here.",
      update: "Your iPhone needs iOS 16.4 or newer for notifications (Settings → General → Software Update).",
      denied: "Notifications are blocked for LITEW8 on this phone. To allow them: iPhone: Settings → Notifications → LITEW8. Android: long-press the LITEW8 icon → App info → Notifications."
    }[ps];
    if (compact && ps !== "off" && ps !== "install") return "";
    return `<div class="card stack" style="gap:8px"><div style="font-weight:600">Phone notifications</div><div class="muted" style="font-size:13px">${h(msg)}</div>
      ${ps === "off" ? `<button class="btn sm" data-s="pushon" ${busy ? "disabled" : ""}>${busy ? "Turning on…" : "Turn on"}</button>` : ps === "install" && typeof openWelcome === "function" ? `<button class="btn quiet sm" data-s="pushhow">How to add it</button>` : ""}</div>`;
  }
  // Banner under the top bar asking people to turn notifications on. Gone for good once they do. Each ✕ snoozes it
  // (3 days, then 7); after the 3rd ✕ it never comes back for that person on that phone.
  const pbXKey = () => LS + "pushbanx2:" + (st.user ? st.user.uid : ""), PB_SNOOZE = [3, 7];
  const pbHidden = () => { const x = lsGet(pbXKey(), null); return !!x && (x.n > PB_SNOOZE.length || Date.now() < x.until); };
  function pushBanner() {
    let el = document.getElementById("soc-pushban");
    const ps = st.user && st.profile ? pushState() : "";
    const show = (ps === "off" || ps === "install") && !pbHidden();
    if (!show) { if (el) el.remove(); return; }
    if (!el) { const top = document.querySelector("header.top"); if (!top) return; el = document.createElement("div"); el.id = "soc-pushban"; top.after(el); }
    const html = ps === "off"
      ? `<span class="pb-t">🔔 Get a heads-up when friends react, comment or challenge you.</span><button class="btn sm" data-s="pushon">Turn on</button><button class="txt pb-x" data-s="pushbanx" aria-label="Hide">✕</button>`
      : `<span class="pb-t">🔔 Want notifications? On iPhone, add LITEW8 to your Home Screen and open it from there.</span>${typeof openWelcome === "function" ? `<button class="btn quiet sm" data-s="pushhow">How</button>` : ""}<button class="txt pb-x" data-s="pushbanx" aria-label="Hide">✕</button>`;
    if (el.dataset.k !== ps + st.pushBusy) { el.innerHTML = html; el.dataset.k = ps + st.pushBusy; }
  }
  // Opened from a notification: ?open=notes on start, or a message from the service worker if the app was already open.
  try {
    const q = new URLSearchParams(location.search);
    if (q.get("open") === "notes") { st.wantNotes = true; q.delete("open"); history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); }
  } catch (e) {}
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", ev => {
    if (ev.data && ev.data.open === "notes") { if (st.user && st.profile) openNotes(); else st.wantNotes = true; }
  });
  const clearBadge = () => { try { if (document.visibilityState === "visible" && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); } catch (e) {} };
  clearBadge(); document.addEventListener("visibilitychange", clearBadge);

  function markSeen() { const top = Math.max(lsGet(ntSeenKey(), 0), ...(st.notes || []).map(noteAt)); lsSet(ntSeenKey(), top); }
  const NT_ICON = { freq: "👋", friend: "🤝", ch: "🎯", chacc: "✅", chdec: "🙅", chdone: "🏆", chmiss: "⌛", cmt: "💬", reply: "💬" };
  // One line of text for a note. plain=true for toasts (no HTML).
  function noteLine(n, plain) {
    const e = plain ? (x => String(x || "")) : h, who = plain ? (n.name || "@" + n.username) : `<b>${h(n.name || "@" + n.username)}</b>`;
    const tx = n.text ? ": " + e(n.text) : "", wk = n.wname ? ` (${e(n.wname)})` : "";
    const q = n.text ? (plain ? `: "${n.text}"` : `: <span class="soc-q">“${h(n.text)}”</span>`) : "";
    switch (n.type) {
      case "freq": return `${who} sent you a friend request`;
      case "friend": return `${who} accepted your friend request`;
      case "ch": return `${who} challenged you${tx}`;
      case "chacc": return `${who} accepted your challenge${tx}`;
      case "chdec": return `${who} declined your challenge${tx}`;
      case "chdone": return `${who} beat your challenge${tx}`;
      case "chmiss": return `${who} missed your challenge${tx}`;
      case "react": return `${who} reacted ${e(n.emoji || "")} to your workout${wk}`;
      case "cmt": return `${who} commented on your workout${wk}${q}`;
      case "reply": return `${who} replied on their workout${wk}${q}`;
      default: return `${who} did something`;
    }
  }
  function notesBody() {
    const list = st.notes || [], prev = st.ntPrev || 0;
    if (!list.length) return `${pushCard(true)}<div class="card muted" style="font-size:14px">Nothing yet. Friend requests, challenges, reactions and comments will show up here.</div>`;
    const pending = new Set((st.incoming || []).map(r => r.from));
    return `${pushCard(true)}<div class="row soc-between"><span class="muted" style="font-size:12px">Last ${NOTE_DAYS} days</span>
        <button class="txt" style="font-size:13px" data-s="ntclear">${st.ntClearAsk ? "Clear all?" : "Clear all"}</button></div>
      <div class="soc-nts">${list.map(n => {
        const req = n.type === "freq" && pending.has(n.from) ? (st.incoming || []).find(r => r.from === n.from) : null;
        return `<div class="soc-nt${noteAt(n) > prev ? " new" : ""}">
          <button class="soc-ntb" data-s="ntgo" data-id="${h(n.id)}"><span class="soc-nti" aria-hidden="true">${h(n.type === "react" ? n.emoji || "🔥" : NT_ICON[n.type] || "•")}</span>
            <span class="soc-ntt">${noteLine(n)}<span class="soc-ntm">${h(ago(noteAt(n)))}</span></span></button>
          ${req ? `<div class="row" style="gap:8px;padding:0 0 10px 46px"><button class="btn sm" data-s="accept" data-id="${h(req.id)}">Accept</button><button class="btn quiet sm" data-s="decline" data-id="${h(req.id)}">Decline</button></div>` : ""}
        </div>`; }).join("")}</div>
      ${pushState() === "on" ? "" : `<div class="muted" style="font-size:12px;text-align:center;padding:6px 0">These show while LITEW8 is open.</div>`}`;
  }
  function openNotes() {
    st.open = true; st.panel = "notes"; st.prof = null; st.ntClearAsk = false;
    st.ntPrev = lsGet(ntSeenKey(), 0); markSeen(); badge(); paint();
    if (st.user && st.profile) { watchNotes(); loadFriends().catch(() => {}); }
    else if (!st.watching || st.view === "offline") start();
  }
  // Switch to the Feed tab (and its Feed or Challenges switch).
  function goFeed(ftab) {
    st.open = false; st.panel = null; st.prof = null; st.ftab = ftab;
    if (typeof S !== "undefined" && S.tab !== "feed") { S.tab = "feed"; try { localStorage.setItem(LS_PREFIX + "tab", "feed"); } catch (e) {} if (typeof render === "function") render(); }
    paint(); window.scrollTo(0, 0);
  }
  function noteGo(n) {
    if (!n) return;
    if (n.type === "freq") { st.panel = null; paint(); loadFriends().catch(() => {}); return; }
    if (n.type === "friend") { st.panel = null; openProfile(n.from); return; }
    if (/^ch/.test(n.type)) { goFeed("ch"); loadChallenges().catch(() => {}); return; }
    if (n.wid) { st.focusPost = (n.type === "reply" ? n.from : st.user.uid) + "/" + n.wid; goFeed("feed"); st.feedBusy = false; loadFeed(); }
  }
  // After the feed loads, scroll to the post a notification pointed at.
  function focusPost() {
    const k = st.focusPost; if (!k) return; st.focusPost = null;
    const el = [...document.querySelectorAll(".soc-feed [data-post]")].find(x => x.dataset.post === k);
    if (!el) { say(k.startsWith(st.user.uid + "/") ? "That workout isn't in your feed (sharing off, or older than 30 days)." : "That workout isn't in your feed anymore."); return; }
    el.scrollIntoView({ block: "center" }); el.classList.add("soc-flash"); setTimeout(() => el.classList.remove("soc-flash"), 1800);
  }

  // One reaction per person per workout: picking another emoji replaces yours, picking yours again (quick row) removes it.
  async function setReact(w, next) {
    if (next != null && (typeof next !== "string" || !next || next.length > EMOJI_MAX)) return;
    const prev = (w.reacts || []).find(r => r.uid === st.user.uid);
    w.reacts = (w.reacts || []).filter(r => r.uid !== st.user.uid);
    if (next) w.reacts.push({ uid: st.user.uid, emoji: next, name: st.profile.name });
    paint();
    try { await api.react(w.who.uid, w.id, me(), next);
      const nid = `r_${w.id}_${st.user.uid}`;
      if (next) note(w.who.uid, nid, "react", { wid: w.id, wname: w.name, emoji: next }); else unnote(w.who.uid, nid);
    } catch (e2) {
      w.reacts = (w.reacts || []).filter(r => r.uid !== st.user.uid); if (prev) w.reacts.push(prev);
      paint(); say("Couldn't react. Check your signal.");
    }
  }
  // A shared workout that carries "Workout done" numbers, drawn to look like the share card (index.html makeCard()).
  function sumPost(w) {
    const sm = w.sum, to = (S.profile && S.profile.units) || "lb", from = w.units || to;
    const cv = v => from === to ? v : (to === "kg" ? v * 0.453592 : v / 0.453592);
    const vol = Math.round(cv(sm.vol)), jmp = v => +(Math.round(cv(v) * 2) / 2).toFixed(1);
    const nrec = (sm.prs || []).length + (sm.reps || []).length;
    const head = nrec ? `${nrec} record${nrec > 1 ? "s" : ""} today` : sm.up > sm.dn ? "More than last time" : "Workout logged";
    const vd = sm.vd == null ? "–" : `${sm.vd > 0 ? "+" : ""}${Math.round(sm.vd)}%`;
    let date = w.date; try { date = fmtD(w.date); } catch (e) {}
    const used = new Set();
    const rows = (sm.ex || []).map(x => {
      const i = (w.items || []).findIndex((it, k) => !used.has(k) && it.ex === x.ex); if (i < 0) return "";
      used.add(i); const it = w.items[i];
      const txt = it.cardio ? it.sets.map(y => cardioFmt(y, it.du)).join(", ") : it.sets.map(y => wFmt(y, from)).join(", ");
      const right = it.cardio ? "" : x.j ? `${x.a ? "−" : "+"}${jmp(x.j)} ${x.a ? "assist" : to} ↑` : x.d == null ? "new" : `${x.d > 0 ? "+" : ""}${x.d.toFixed(1)}%`;
      const rc = x.j ? "g" : x.d == null ? "m" : x.d > 0.5 ? "g" : x.d < -0.5 ? "w" : "m";
      return `<div class="lwc-ex"><div class="lwc-er"><b>${h(it.name)}</b><span class="lwc-d ${rc}">${h(right)}</span></div>
        <div class="lwc-st">${h(txt)}</div>${w.who.self || it.cardio ? "" : myLine(it.ex)}</div>`;
    }).join("");
    const nameOf = e => { const it = (w.items || []).find(x => x.ex === e); return it ? it.name : e; };
    const recs = (sm.prs || []).map(e => ["PR", e]).concat((sm.reps || []).map(e => ["REP", e]));
    return `<div class="lwc">
      <div class="lwc-top"><span class="lwc-brand">LITE<b>W8</b></span><span class="lwc-date">${h(date)}</span></div>
      <div class="lwc-title">${h((w.name || "Workout").toUpperCase())}</div>
      <div class="lwc-head${nrec ? " on" : ""}">${h(head)}</div>
      <div class="lwc-tiles"><div><span>SETS</span><b>${sm.sets}</b></div><div><span>VOLUME ${to.toUpperCase()}</span><b>${vol >= 10000 ? Math.round(vol / 1000) + "k" : vol.toLocaleString()}</b></div><div><span>VS LAST TIME</span><b class="${sm.vd == null ? "m" : sm.vd >= 0 ? "g" : "w"}">${vd}</b></div></div>
      ${recs.length ? `<div class="lwc-recs">${recs.map(([k, e]) => `<div><span class="lwc-pill">${k}</span>${h(nameOf(e))}</div>`).join("")}</div>` : ""}
      <div class="lwc-exs">${rows}</div>
      <div class="lwc-foot"><span class="g">▲ ${sm.up} beat</span><span class="m">= ${sm.same} matched</span><span class="w">▼ ${sm.dn} below</span></div>
    </div>`;
  }
  // What a post shows: the "Workout done" card, or a plain list (cardio only, and posts from before the cards).
  function postBody(w) {
    if (w.sum && w.sum.v === 1) return sumPost(w);
    const unit = (S.profile && S.profile.units) || "lb";
    const sets = (w.items || []).reduce((a, it) => a + (it.cardio ? 0 : it.sets.length), 0);
    const prs = (w.items || []).filter(it => it.pr).length;
    return `<div class="muted" style="font-size:14px">${w.name ? h(w.name) + " · " : ""}${w.items.length} exercise${w.items.length === 1 ? "" : "s"}${sets ? ` · ${sets} sets` : ""}${prs ? ` · <span class="chip pr">${prs} PR${prs === 1 ? "" : "s"}</span>` : ""}</div>
        <div class="xp-exs">${(w.items || []).map(it => `<div class="soc-ex"><div><b>${h(it.name)}</b>${it.pr ? ` <span class="chip pr">PR</span>` : ""}</div>
          <div class="num muted" style="font-size:13px">${it.cardio ? it.sets.map(x => cardioFmt(x, it.du)).join(", ") : it.sets.map(x => wFmt(x, w.units || unit)).join(" · ")}</div>${w.who.self || it.cardio ? "" : myLine(it.ex)}</div>`).join("")}</div>`;
  }
  // One of this phone's own workouts drawn like a post (any age, no network). Used by "swipe to last time" in index.html.
  function cardFor(w) {
    const p = { ...feedShape(w), id: w.id, who: { self: true } };
    return (p.sum ? "" : `<div style="font-weight:600;margin-bottom:4px">${h(shortDay(w.date))}</div>`) + postBody(p); // the plain list has no date of its own
  }
  // Your own posts can be swiped to the last workout like it (index.html swpNav()); friends' posts can't.
  function mineSwipe(w) {
    const nav = w.who.self && typeof swpNav === "function" ? swpNav(w.id) : null;
    if (!nav) return postBody(w);
    const o = nav.at === nav.home ? null : nav.list[nav.at];
    return `${swpBar(nav, w.id)}<div data-swp="${h(w.id)}"><div class="swp-in">${o ? cardFor(o) : postBody(w)}</div></div>`;
  }
  function feedBlock() {
    const share = shareOn() ? "" : `<div class="notice" style="font-size:13px">Your workouts aren't being shared. <button class="txt" data-s="opensettings">Turn on sharing</button> so friends can see them.</div>`;
    if (!(st.friends || []).length && !shareOn()) return `${share}<div class="card stack" style="gap:10px"><div class="muted" style="font-size:14px">Add friends and their workouts show up here.</div><button class="btn quiet" data-s="open">Add friends</button></div>`;
    if (st.feed == null) return `${share}<div class="card muted">Loading…</div>`;
    const cards = st.feed.map(w => {
      if (w.kind === "ch") {
        const c = w.c, r = c.result || {};
        const pa = `data-s="prof" data-u="${h(c.to)}" data-n="${h(c.toName || "")}" data-un="${h(c.toUser || "")}"`;
        return `<div class="card soc-post xp">
          <button class="soc-name xp-av" ${pa} aria-label="${h(c.toName || "")}">${avatar(c.to, c.toName, 40)}</button>
          <div class="xp-b">
            <div class="xp-h"><span>🏆 <button class="soc-name" ${pa}><b>${h(w.who.self ? "You" : c.toName)}</b></button> beat ${h(c.from === st.user.uid ? "your" : c.fromName + "'s")} challenge</span><span class="muted xp-t">· ${h(relDay(w.date))}</span></div>
            <div style="font-size:15px;font-weight:600">${h(chDesc(c).replace(/^Beat your best/, w.who.self ? "Beat your best" : "Beat their best"))}</div>
            <div class="soc-you" style="font-size:14px">${h(r.d ? r.d + " " + r.du : r.n ? r.n + " workouts" : fmtSet(r, r.units))}</div></div></div>`;
      }
      const mine = (w.reacts || []).find(r => r.uid === st.user.uid);
      const tally = {}; (w.reacts || []).forEach(r => { if (r.emoji) tally[r.emoji] = (tally[r.emoji] || 0) + 1; });
      const extra = Object.keys(tally).filter(e => !EMOJI.includes(e)).sort((a, b) => tally[b] - tally[a]);
      const counts = [...EMOJI, ...extra].map(e => [e, tally[e] || 0]);
      const who = (w.reacts || []).map(r => r.name).filter(Boolean);
      const wide = !!(w.sum && w.sum.v === 1) || (w.who.self && typeof S.fswp === "object" && !!S.fswp[w.id]);
      return `<div class="card soc-post xp${wide ? " xw" : ""}" data-post="${h(w.who.uid + "/" + w.id)}">
        <button class="soc-name xp-av" data-s="prof" data-u="${h(w.who.uid)}" aria-label="${h(w.who.name || "")}">${avatar(w.who.uid, w.who.name, 40)}</button>
        <div class="xp-h"><button class="soc-name" data-s="prof" data-u="${h(w.who.uid)}"><b>${h(w.who.self ? "You" : w.who.name)}</b></button><span class="muted xp-t">@${h(w.who.username)} · ${h(relDay(w.date))}</span></div>
        <div class="xp-b">
        ${mineSwipe(w)}
        <div class="row xp-acts">${counts.map(([e, c]) => `<button class="soc-react${mine && mine.emoji === e ? " on" : ""}" data-s="react" data-o="${h(w.who.uid)}" data-w="${h(w.id)}" data-e="${h(e)}" ${w.who.self ? "disabled" : ""}>${h(e)}${c ? ` <span class="num">${c}</span>` : ""}</button>`).join("")}${w.who.self ? "" : `<button class="soc-react more" data-s="reactpick" data-o="${h(w.who.uid)}" data-w="${h(w.id)}" aria-label="More reactions"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="13" r="8"/><path d="M8 15.5c1.6 1.6 4.4 1.6 6 0M8.5 11h.01M13.5 11h.01M19 2v6M16 5h6"/></svg></button>`}
          ${who.length ? `<span class="muted" style="font-size:12px">${h(who.slice(0, 3).join(", "))}${who.length > 3 ? " +" + (who.length - 3) : ""}</span>` : ""}
          ${w.who.self ? "" : `<button class="txt xp-copy" data-s="copyr" data-o="${h(w.who.uid)}" data-w="${h(w.id)}">Copy as routine</button>`}</div>
        ${commentsBlock(w)}
      </div></div>`;
    }).join("");
    return `${share}${cards || `<div class="card muted" style="font-size:14px">No shared workouts in the last ${FEED_DAYS} days yet.</div>`}
      ${cards ? `<div class="muted xp-end">That's everything from the last ${FEED_DAYS} days.</div>` : ""}`;
  }
  // The bottom "Feed" tab (index.html viewFeed()) asks for this.
  function feedView() {
    let inner;
    if (!config) inner = `<div class="card muted">Feed isn't set up.</div>`;
    else if (!st.user || !st.profile) inner = (usedBefore && !st.authKnown) || (st.user && !st.profile && st.view === "loading") || (st.watching && st.view === "loading")
      ? `<div class="card muted">Connecting…</div>`
      : `<div class="card stack" style="gap:10px"><div style="font-size:18px;font-weight:700">See your friends' workouts</div>
          <div class="muted" style="font-size:14px">Make a free account to follow friends, react to their lifts and send challenges. Your workouts stay on this phone unless you choose to share.</div>
          <button class="btn" data-s="open">Sign in or create an account</button></div>`;
    else {
      const n = (st.chIn || []).filter(c => c.status === "sent").length;
      inner = `<div class="xtabs" role="tablist">
          <button data-s="ftab" data-t="feed" role="tab" class="${st.ftab !== "ch" ? "on" : ""}"><span>Feed</span></button>
          <button data-s="ftab" data-t="ch" role="tab" class="${st.ftab === "ch" ? "on" : ""}"><span>Challenges${n ? ` <span class="soc-n">${n}</span>` : ""}</span></button>
          ${st.ftab === "ch" ? "" : `<button class="xtabs-r${st.feedBusy ? " spin" : ""}" data-s="refreshfeed" aria-label="Refresh feed"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>`}</div>
        ${st.ftab === "ch" ? challengesBlock() : feedBlock()}`;
    }
    return `<div class="stack soc-feed" style="gap:14px">${inner}</div>`;
  }
  /* ---------- profiles ----------
     Tap a friend (Friends list or a Feed post) to see their milestones, routines (Import copies one into your
     Routines), lifts you both do, and recent workouts. Your own profile shows what friends see, worked out here. */
  const sinceStr = s => { const d = s && (s.toDate ? s.toDate() : s.seconds ? new Date(s.seconds * 1000) : typeof s === "number" ? new Date(s) : null);
    return d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: "short", year: "numeric" }) : ""; };
  const monthStr = d => { if (!d) return ""; const [y, m] = d.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" }); };
  const shortDay = d => { if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); const x = new Date(y, m - 1, dd);
    return x.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}) }); };
  function localShared() { // my own workouts in the same shape friends get
    const cutoff = dayStr(SHARE_DAYS);
    return (S.workouts || []).filter(w => w.id && w.date >= cutoff).map(w => ({ id: w.id, ...feedShape(w) })).filter(w => w.items.length)
      .sort((a, b) => a.date === b.date ? (b.created || 0) - (a.created || 0) : (a.date < b.date ? 1 : -1));
  }
  // hint = {name, username} when the caller already knows them (e.g. from a friend's friends list).
  // Not friends yet -> a "stranger" profile: photo, name, username and an Add friend button. No numbers
  // (the rules block their workouts, summary and friends list anyway).
  async function openProfile(uid, hint) {
    const from = st.prof ? st.prof.from : st.open ? "friends" : "feed";
    st.open = true; st.ferr = "";
    if (uid === st.user.uid) {
      st.prof = { uid, self: true, from, name: st.profile.name, username: st.profile.username, sum: buildSummary(), ws: localShared().slice(0, 10), fr: st.friends || [] };
      paint(); return;
    }
    const friend = (st.friends || []).find(x => x.uid === uid);
    const f = friend || hint || ((st.feed || []).find(w => w.who && w.who.uid === uid) || {}).who || { uid };
    if (!friend) {
      st.prof = { uid, from, stranger: true, name: f.name || "", username: f.username || "", loading: !f.name || !f.username };
      paint();
      if (st.prof.loading) {
        const p = st.prof, pr = await api.getProfile(uid).catch(() => null);
        if (st.prof !== p) return;
        Object.assign(p, { name: pr ? pr.name : p.name, username: pr ? pr.username : p.username, loading: false, gone: !pr }); paint();
      }
      return;
    }
    st.prof = { uid, from, name: f.name || "", username: f.username || "", since: f.since, loading: true };
    paint();
    const p = st.prof;
    const [sum, ws, fr] = await Promise.all([
      api.getSummary(uid).catch(e => { p.err = true; return null; }),
      api.friendWorkouts(uid, dayStr(SHARE_DAYS)).catch(e => { p.err = true; return []; }),
      api.listFriends(uid).catch(e => null)
    ]);
    if (st.prof !== p) return; // closed or switched meanwhile
    Object.assign(p, { sum, ws: ws.slice(0, 10), fr, loading: false });
    paint();
  }
  // Their friends: tap one to open their profile (full if they're your friend too, otherwise name + Add friend).
  function profFriends(p) {
    const list = p.fr;
    if (list == null) return p.self ? "" : `<div class="card muted" style="font-size:14px">Couldn't load ${h(p.name)}'s friends. Check your signal and reopen.</div>`;
    const mine = new Set((st.friends || []).map(f => f.uid));
    const rows = [...list].sort((a, b) => (b.uid === st.user.uid) - (a.uid === st.user.uid) || (mine.has(b.uid) - mine.has(a.uid)) || String(a.name || a.username || "").localeCompare(String(b.name || b.username || "")));
    return `<div class="card stack" style="gap:10px"><div class="eyebrow">Friends (${list.length})</div>
      ${p.self ? `<div class="muted" style="font-size:13px">Your friends can see this list.</div>` : ""}
      ${rows.length ? rows.slice(0, p.frAll ? rows.length : 6).map(f => { const you = f.uid === st.user.uid;
        return `<button class="soc-name soc-who" data-s="prof" data-u="${h(f.uid)}" data-n="${h(f.name || "")}" data-un="${h(f.username || "")}">${avatar(f.uid, f.name || f.username, 36)}
          <span class="soc-whot"><b>${h(you ? "You" : f.name || "@" + (f.username || "?"))}</b> <span class="muted">@${h(f.username || "")}</span></span>
          ${you || p.self ? "" : mine.has(f.uid) ? `<span class="soc-tag">Friend</span>` : ""}</button>`; }).join("")
        : `<div class="muted" style="font-size:14px">No friends yet.</div>`}
      ${rows.length > 6 && !p.frAll ? `<button class="txt" style="font-size:13px;align-self:flex-start" data-s="frall">Show all ${rows.length}</button>` : ""}</div>`;
  }
  function strangerBody(p) {
    const inc = (st.incoming || []).find(r => r.from === p.uid), out = (st.outgoing || []).find(r => r.to === p.uid);
    const act = inc ? `<div class="row" style="gap:8px"><button class="btn sm" data-s="accept" data-id="${h(inc.id)}">Accept friend request</button><button class="btn quiet sm" data-s="decline" data-id="${h(inc.id)}">Decline</button></div>`
      : out ? `<div class="row" style="gap:10px"><span class="muted" style="font-size:14px">Friend request sent</span><button class="txt muted" style="font-size:13px" data-s="cancelreq" data-id="${h(out.id)}">Cancel</button></div>`
      : `<button class="btn" data-s="addu" data-un="${h(p.username)}" ${st.fbusy || !p.username ? "disabled" : ""}>${st.fbusy ? "Sending…" : "Add friend"}</button>`;
    return `<div class="card stack" style="gap:10px">
      <div class="muted" style="font-size:14px">${inc ? `${h(p.name || "They")} wants to be friends.` : `You're not friends with ${h(p.name || "them")} yet.`} Once you are, you'll see their workouts, lifts, routines and friends.</div>
      ${act}${st.ferr ? `<div class="soc-err">${h(st.ferr)}</div>` : ""}</div>`;
  }
  function profileBody() {
    const p = st.prof, s = p.sum, you = myUnits();
    const head = `<div class="card soc-phead">${avatarURL(p.uid) ? `<button class="soc-name soc-avbtn" data-s="avview" data-u="${h(p.uid)}" data-n="${h(p.name || "")}" aria-label="See photo">${avatar(p.uid, p.name || p.username, 72)}</button>` : avatar(p.uid, p.name || p.username, 72)}
        <div class="soc-pht"><div style="font-size:20px;font-weight:700">${h(p.name || (p.stranger ? "" : "Friend"))}</div>
        <div class="muted" style="font-size:14px">${p.username ? "@" + h(p.username) : ""}${!p.self && !p.stranger && sinceStr(p.since) ? ` · friends since ${h(sinceStr(p.since))}` : ""}</div>
        ${p.self ? photoButtons() : ""}</div>
        ${p.self || p.stranger ? "" : `<button class="btn sm" data-s="chnew" data-u="${h(p.uid)}">Challenge</button>`}</div>`;
    if (p.loading) return `${head}<div class="card muted">Loading…</div>`;
    if (p.stranger) return p.gone ? `${head}<div class="card muted" style="font-size:14px">This account no longer exists.</div>` : `${head}${strangerBody(p)}`;
    const frCard = profFriends(p);
    const selfNote = p.self ? `<div class="notice" style="font-size:13px">${shareOn()
      ? "This is what your friends see."
      : `Sharing is off, so friends don't see any of this. <button class="txt" data-s="opensettings">Turn on sharing</button>`}</div>` : "";
    const errNote = p.err ? `<div class="notice" style="font-size:13px">Couldn't load everything. Check your signal and reopen.</div>` : "";
    if (!s && !(p.ws || []).length) return `${head}${selfNote}${errNote}<div class="card muted" style="font-size:14px">${p.self ? "Nothing shared yet." : h(p.name) + " isn't sharing workouts yet, or hasn't updated LITEW8."}</div>${frCard}`;
    const t = (s && s.stats) || {};
    const tile = (n, label, sub) => `<div class="soc-tile"><div class="soc-big num">${h(n)}</div><div style="font-size:13px;font-weight:600">${h(label)}</div>${sub ? `<div class="muted" style="font-size:12px">${h(sub)}</div>` : ""}</div>`;
    const miles = s ? `<div class="card stack" style="gap:10px"><div class="eyebrow">Milestones</div><div class="soc-tiles">
        ${tile(t.total || 0, (t.total === 1 ? "Workout" : "Workouts"), t.first ? "since " + monthStr(t.first) : "")}
        ${tile(t.streak || 0, (t.streak === 1 ? "Week" : "Weeks") + " in a row", t.bestStreak ? "best " + t.bestStreak : "")}
        ${tile(t.prs30 || 0, "PRs", "last 30 days")}
        ${tile(t.challenges || 0, (t.challenges === 1 ? "Challenge" : "Challenges") + " won", "")}</div></div>` : "";
    const sets = x => wFmt(x, s.units || you);
    const top = s && (s.bests || []).length ? `<div class="card stack" style="gap:8px"><div class="eyebrow">Top lifts <span class="muted" style="text-transform:none;letter-spacing:0">(${h(you)}, most-done exercises)</span></div>
        ${s.bests.slice(0, 5).map(b => `<div class="row soc-between"><div>${h(b.name)}</div><div class="num" style="text-align:right"><b>${h(sets(b))}</b> <span class="muted" style="font-size:12px">${h(shortDay(b.date))}</span></div></div>`).join("")}</div>` : "";
    const cdu = you === "kg" ? "km" : "mi";
    const cardio = s && (s.cardio || []).length ? `<div class="card stack" style="gap:8px"><div class="eyebrow">Longest cardio</div>
        ${s.cardio.map(c => `<div class="row soc-between"><div>${h(c.name)}</div><div class="num"><b>${+(distConv(c.d, c.du, cdu)).toFixed(2)} ${cdu}</b> <span class="muted" style="font-size:12px">${h(shortDay(c.date))}</span></div></div>`).join("")}</div>` : "";
    const routines = s && (s.routines || []).length ? `<div class="card stack" style="gap:12px"><div class="eyebrow">Routines</div>
        ${s.routines.map((r, i) => `<div class="stack soc-rt" style="gap:4px"><div class="row soc-between"><div><b>${h(r.name)}</b>${r.from && r.from.name ? ` <span class="muted" style="font-size:12px">from ${h(r.from.name)}</span>` : ""}</div>
            ${p.self ? "" : `<button class="btn quiet sm" data-s="primp" data-i="${i}">Import</button>`}</div>
          <div class="muted" style="font-size:13px">${h((r.items || []).map(x => x.name + (x.cardio ? "" : " ×" + x.sets)).join(" · "))}</div></div>`).join("")}</div>`
      : s ? `<div class="card muted" style="font-size:14px">${p.self ? "You have" : h(p.name) + " has"} no saved routines.</div>` : "";
    let both = "";
    if (!p.self && s && (s.bests || []).length) {
      const rows = s.bests.map(b => [b, bestSet(b.ex)]).filter(([, m]) => m).slice(0, 8);
      if (rows.length) both = `<div class="card stack" style="gap:8px"><div class="eyebrow">Lifts you both do</div>
        <div class="row soc-between muted" style="font-size:12px"><span></span><span>${h(p.name)} · You</span></div>
        ${rows.map(([b, m]) => { const te = e1(conv(b.w, s.units || you, you), b.r), me2 = e1(m.w, m.r);
          const ahead = te && me2 ? (me2 > te + 0.01 ? "me" : te > me2 + 0.01 ? "them" : "")
            : (!b.w && !m.w) ? (m.r > b.r ? "me" : b.r > m.r ? "them" : "") : te ? "them" : me2 ? "me" : "";
          return `<div class="row soc-between"><div>${h(b.name)}</div><div class="num"><span class="${ahead === "them" ? "soc-win" : ""}">${h(sets(b))}</span> · <span class="${ahead === "me" ? "soc-win" : ""}">${h(wFmt(m, you))}</span></div></div>`; }).join("")}</div>`;
    }
    const recent = (p.ws || []).length ? `<div class="card stack" style="gap:12px"><div class="eyebrow">Recent workouts</div>
        ${p.ws.map(w => `<div class="stack soc-rt" style="gap:4px"><div class="row soc-between"><b>${h(w.name || "Workout")}</b><span class="muted num" style="font-size:12px">${h(relDay(w.date))}</span></div>
          ${(w.items || []).map(it => `<div style="font-size:13px"><span>${h(it.name)}</span>${it.pr ? ` <span class="chip pr">PR</span>` : ""}
            <span class="muted num">${it.cardio ? it.sets.map(x => cardioFmt(x, it.du)).join(", ") : it.sets.map(x => wFmt(x, w.units || you)).join(" · ")}</span></div>`).join("")}</div>`).join("")}</div>`
      : `<div class="card muted" style="font-size:14px">No shared workouts in the last ${SHARE_DAYS} days.</div>`;
    return `${head}${selfNote}${errNote}${miles}${frCard}${top}${cardio}${routines}${both}${recent}`;
  }
  /* Settings (2026-12-04): account + sharing switches live in the app's Settings sheet (gear in the top bar,
     index.html sheetBackup()), not in the Friends sheet. index.html calls Social.settingsHTML() to draw them. */
  function settingsHTML() {
    if (!config) return "";
    if (!st.user || !st.profile) return `<div class="card stack" style="gap:8px"><div class="eyebrow">Account</div>
        <div class="muted" style="font-size:14px">Sign in to back up to the cloud, share workouts with friends, and get the AI weekly report.</div>
        <button class="btn" data-s="open">Sign in or create an account</button></div>`;
    const p = st.profile;
    return `${isOwner() ? reviewCard() : ""}${shareCard()}${pushCard()}${aiCard()}${typeof goalsCardHTML === "function" ? goalsCardHTML() : ""}${backupCard()}
          <div class="card stack" style="gap:6px"><div class="eyebrow">Account</div>
            <div class="soc-who">${avatar(st.user.uid, p.name, 48)}<span class="soc-whot"><b>${h(p.name)}</b> <span class="muted">@${h(p.username)}</span></span></div>
            <div>${photoButtons()}</div>
            <div class="muted" style="font-size:12px">Your profile photo shows on your profile and feed posts. Anyone on LITEW8 can see it, like your name.</div>
            <div class="muted" style="font-size:13px">${h(st.user.email || "")}</div>
            <div class="num soc-id">ID ${h(st.user.uid)}</div>
            <button class="btn quiet sm" data-s="signout">Sign out</button></div>`;
  }
  function shareCard() {
    const on = shareOn();
    return `<div class="card stack" style="gap:10px">
      <div class="row soc-between"><div class="eyebrow">Share my workouts</div>
        <div class="seg" role="group" aria-label="Share my workouts"><button data-s="share" data-on="1" class="${on ? "on" : ""}">On</button><button data-s="share" data-on="0" class="${on ? "" : "on"}">Off</button></div></div>
      <div class="muted" style="font-size:13px">${on
        ? "Friends see your recent workouts (exercises, sets, weights, PRs), your routines, and your profile milestones: total workouts, week streak, best lifts. Never photos or body stats."
        : "Off: friends don't see your workouts, routines or milestones. Turning it off later removes what you've shared."}</div>
    </div>`;
  }
  function friendsBlock() {
    const fr = st.friends, inc = st.incoming || [], out = st.outgoing || [];
    const reqs = inc.length ? `<div class="card stack" style="gap:10px"><div class="eyebrow">Friend requests</div>
      ${inc.map(r => `<div class="row soc-between"><button class="soc-name soc-who" data-s="prof" data-u="${h(r.from)}" data-n="${h(r.fromName || "")}" data-un="${h(r.fromUser || "")}">${avatar(r.from, r.fromName, 36)}<span class="soc-whot"><b>${h(r.fromName)}</b> <span class="muted">@${h(r.fromUser || "")}</span></span></button>
        <span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn sm" data-s="accept" data-id="${h(r.id)}">Accept</button>
        <button class="btn quiet sm" data-s="decline" data-id="${h(r.id)}">Decline</button></span></div>`).join("")}</div>` : "";
    const list = fr == null ? `<div class="muted">Loading…</div>`
      : (fr.length || out.length) ? [
        ...fr.map(f => `<div class="row soc-between"><button class="soc-name soc-who" data-s="prof" data-u="${h(f.uid)}">${avatar(f.uid, f.name, 36)}<span class="soc-whot"><b>${h(f.name)}</b> <span class="muted">@${h(f.username)}</span></span></button>
          ${st.confirmRemove === f.uid
            ? `<span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn danger sm" data-s="unfriend" data-u="${h(f.uid)}">Remove</button><button class="btn quiet sm" data-s="keep">Keep</button></span>`
            : `<span class="row" style="gap:10px;flex-wrap:nowrap"><button class="txt" style="font-size:13px" data-s="chnew" data-u="${h(f.uid)}">Challenge</button><button class="txt muted" style="font-size:13px" data-s="askunfriend" data-u="${h(f.uid)}">Remove</button></span>`}</div>`),
        ...out.map(r => `<div class="row soc-between"><div><span class="muted">Waiting on</span> @${h(r.toUser || "")}</div>
          <button class="txt muted" style="font-size:13px" data-s="cancelreq" data-id="${h(r.id)}">Cancel</button></div>`)
      ].join("")
      : `<div class="muted" style="font-size:14px">No friends yet. Add someone by their username.</div>`;
    return `${reqs}
      <form class="card stack" id="soc-add" style="gap:10px"><div class="eyebrow">Add a friend</div>
        <div class="row" style="flex-wrap:nowrap;gap:8px"><input id="soc-addu" type="text" placeholder="@username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="21">
        <button class="btn" type="submit" ${st.fbusy ? "disabled" : ""}>Add</button></div>
        ${st.ferr ? `<div class="soc-err">${h(st.ferr)}</div>` : ""}
      </form>
      <div class="card stack" style="gap:12px"><div class="row soc-between"><div class="eyebrow">Friends${fr && fr.length ? ` (${fr.length})` : ""}</div>
        <button class="txt muted" style="font-size:13px" data-s="refreshf">Refresh</button></div>${list}</div>`;
  }
  function aiCard() {
    const on = aiOn();
    return `<div class="card stack" style="gap:10px">
      <div class="row soc-between"><div class="eyebrow">AI weekly report</div>
        <div class="seg" role="group" aria-label="AI weekly report"><button data-s="ai" data-on="1" class="${on ? "on" : ""}">On</button><button data-s="ai" data-on="0" class="${on ? "" : "on"}">Off</button></div></div>
      <div class="muted" style="font-size:13px">${on
        ? "Every Sunday evening Claude looks at your week and writes a short report: wins, stalls, sets per muscle and targets for next week. It shows up on the Week tab."
        : "Off: no weekly report."}</div>
    </div>`;
  }
  function backupCard() {
    const on = backupOn(), last = lsGet(bkLastKey(st.user.uid), 0);
    const when = last ? new Date(last).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
    return `<div class="card stack" style="gap:10px">
      <div class="row soc-between"><div class="eyebrow">Cloud backup</div>
        <div class="seg" role="group" aria-label="Cloud backup"><button data-s="bk" data-on="1" class="${on ? "on" : ""}">On</button><button data-s="bk" data-on="0" class="${on ? "" : "on"}">Off</button></div></div>
      <div class="muted" style="font-size:13px">${on
        ? "Your workouts, body stats and routines are kept in your account and stay the same on every device you sign in on. A new or wiped phone gets them back. Only you can see them. Photos stay on this phone (use Backup file → Export for those)."
        : "Off: nothing is copied to your account. Your data is only on this phone."}</div>
      ${on ? `<div class="num" style="font-size:13px">${h(bk.state || (when ? "Last synced " + when : "Not backed up yet"))}</div>` : ""}
      <div class="row" style="gap:8px">
        ${on && bk.held ? `<button class="btn sm" data-s="bkadopt">Use them with this account</button>` : on ? `<button class="btn quiet sm" data-s="bknow">Sync now</button>` : ""}
        ${st.confirmRestore
          ? `<button class="btn sm" data-s="restore">Yes, restore</button><button class="btn quiet sm" data-s="norestore">Cancel</button>`
          : bk.held ? "" : `<button class="btn quiet sm" data-s="askrestore">Restore from cloud</button>`}
      </div>
      ${st.confirmRestore ? `<div class="muted" style="font-size:13px">This brings in anything from your account that's missing or newer than what's on this phone.</div>` : ""}
    </div>`;
  }

  function paint() {
    if (typeof swp !== "undefined" && swp && swp.on) { clearTimeout(paint._t); paint._t = setTimeout(paint, 250); return; } // a card is under someone's finger: a redraw would drop it
    try { pushBanner(); } catch (e) {}
    if (typeof S !== "undefined" && S && S.tab === "feed" && S.status === "ok" && typeof renderView === "function") {
      const y = window.scrollY, keepF = {};
      document.querySelectorAll("#soc-chf input, #soc-chf select").forEach(i => { if (i.id && i.id !== "chf-type") keepF[i.id] = i.value; });
      const ae = document.activeElement, fk = ae && ae.classList && ae.classList.contains("soc-cin") ? ae.dataset.k : null;
      renderView(); window.scrollTo(0, y);
      if (fk) { const ni = [...document.querySelectorAll(".soc-cin")].find(x => x.dataset.k === fk); if (ni) { ni.focus({ preventScroll: true }); caretEnd(ni); } }
      Object.entries(keepF).forEach(([id, v]) => { const i = document.getElementById(id); if (i && v !== "" && [...(i.options || [{ value: v }])].some(o => o.value === v)) i.value = v; });
    }
    if (typeof S !== "undefined" && S && S.edit && S.edit.kind === "backup" && typeof renderSheet === "function") {
      const sb = document.querySelector("#sheet .sh-b"), top = sb ? sb.scrollTop : 0;
      renderSheet(); const sb2 = document.querySelector("#sheet .sh-b"); if (sb2) sb2.scrollTop = top;
    }
    let root = document.getElementById("social-sheet");
    if (!root) { root = document.createElement("div"); root.id = "social-sheet"; document.body.appendChild(root); }
    if (!st.open) { root.innerHTML = ""; return; }
    // keep what's been typed if we redraw mid-form (passwords included, so a typo doesn't wipe them)
    const keep = {};
    root.querySelectorAll("input").forEach(i => { if (i.id) keep[i.id] = i.value; });
    const nt = st.panel === "notes" && !st.prof && st.user && st.profile;
    root.innerHTML = `<div class="sheet top2" role="dialog" aria-label="${nt ? "Notifications" : "Friends"}">
      <header class="sh-h"><button class="txt" data-s="${st.prof ? "profback" : "close"}">${st.prof && ((st.profStack || []).length || st.prof.from === "friends") ? "Back" : "Done"}</button><h2>${st.prof ? "Profile" : nt ? "Notifications" : "Friends"}</h2><span style="width:48px"></span></header>
      <div class="sh-b"><div class="inner">${st.prof && st.user && st.profile ? profileBody() : nt ? notesBody() : body()}</div></div></div>`;
    Object.keys(keep).forEach(id => { const i = document.getElementById(id); if (i && !i.value) i.value = keep[id]; });
  }

  function say(msg) { if (typeof toast === "function") toast(msg); }
  const val = id => (document.getElementById(id) || {}).value || "";

  /* ---------- actions ---------- */
  // comment boxes: keep what's typed (the feed redraws), Enter posts
  // The box is a contenteditable (not an <input>) because that's the only kind of field Chrome on Android lets a
  // keyboard drop a GIF into. Everything typed or pasted is kept as plain text.
  function caretEnd(el) { try { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); } catch (e) {} }
  const boxText = el => String(el.innerText || el.textContent || "").replace(/\u00a0/g, " ").replace(/\n+$/, "");
  function imgFrom(dt) {
    if (!dt) return null;
    const files = [...(dt.files || [])];
    [...(dt.items || [])].forEach(it => { if (it.kind === "file" && !files.length) { const f = it.getAsFile(); if (f) files.push(f); } });
    return files.find(f => f.type === "image/gif") || files.find(f => /^image\//.test(f.type)) || null;
  }
  document.addEventListener("input", ev => {
    const i = ev.target.closest && ev.target.closest(".soc-cin"); if (!i) return;
    if (i.querySelector("img,div,br:not(:last-child)")) { const t = boxText(i); i.textContent = t; caretEnd(i); } // anything rich that slipped in → plain text
    let t = boxText(i); if (t.length > CMT_MAX) { t = t.slice(0, CMT_MAX); i.textContent = t; caretEnd(i); }
    st.cdraft[i.dataset.k] = t;
  });
  document.addEventListener("paste", ev => {
    const i = ev.target.closest && ev.target.closest(".soc-cin"); if (!i) return;
    ev.preventDefault();
    const f = imgFrom(ev.clipboardData);
    if (f) { takeImage(i, f, true); return; }
    const t = (ev.clipboardData && ev.clipboardData.getData("text/plain")) || "";
    if (t) document.execCommand("insertText", false, t.replace(/\s*\n\s*/g, " "));
  });
  document.addEventListener("drop", ev => {
    const i = ev.target.closest && ev.target.closest(".soc-cin"); if (!i) return;
    ev.preventDefault(); const f = imgFrom(ev.dataTransfer); if (f) takeImage(i, f);
  });
  // Profile photo picked: make the small square version and show it as a preview (Use photo / Cancel).
  document.addEventListener("change", async ev => {
    const inp = ev.target.closest && ev.target.closest(".soc-avpick input"); if (!inp) return;
    const f = inp.files && inp.files[0]; inp.value = ""; if (!f) return;
    if (!/^image\//.test(f.type || "image/")) { say("Pick a photo."); return; }
    st.avDelAsk = false;
    const url = URL.createObjectURL(f);
    try { openCropper(await loadImg(url), url, false); }
    catch (e) { URL.revokeObjectURL(url); say("Couldn't read that photo. Try a JPEG or PNG."); }
  });
  // GIF button: pick a saved GIF from the phone. The file keeps its animation (a clipboard copy often doesn't).
  document.addEventListener("change", ev => {
    const inp = ev.target.closest && ev.target.closest(".soc-cgif input"); if (!inp) return;
    const f = inp.files && inp.files[0]; inp.value = "";
    const box = document.querySelector(`.soc-cin[data-k="${CSS.escape(inp.dataset.k)}"]`);
    if (f && box) takeImage(box, f);
  });
  // Some keyboards deliver the GIF as an input event instead of a paste.
  document.addEventListener("beforeinput", ev => {
    const i = ev.target.closest && ev.target.closest(".soc-cin"); if (!i) return;
    if (ev.inputType === "insertParagraph" || ev.inputType === "insertLineBreak") { ev.preventDefault(); const b = i.parentNode.querySelector('[data-s="cpost"]'); if (b) postComment(b.dataset.o, b.dataset.w); return; }
    if (/^insertFrom/.test(ev.inputType)) { const f = imgFrom(ev.dataTransfer); if (f) { ev.preventDefault(); takeImage(i, f); } }
  });
  document.addEventListener("keydown", ev => {
    const i = ev.target.closest && ev.target.closest(".soc-cin"); if (!i || ev.key !== "Enter" || ev.isComposing) return;
    ev.preventDefault(); const b = i.parentNode.querySelector('[data-s="cpost"]'); if (b) postComment(b.dataset.o, b.dataset.w);
  });
  document.addEventListener("click", ev => {
    const tb = ev.target.closest('[data-act="tab"][data-t="feed"]');
    if (tb) setTimeout(() => { if (!st.watching && config) start(); else if (st.profile) loadFeed(); }, 0);
  });
  document.addEventListener("click", async ev => {
    const t = ev.target.closest("[data-s]"); if (!t) return;
    const a = t.dataset.s;
    if (a === "notes") { openNotes(); return; }
    if (a === "pushon") {
      if (pushState() !== "off" || st.pushBusy) { paint(); return; }
      if (native()) {
        st.pushBusy = true; paint();
        try { await pushSubscribe(false); say("Notifications on for this phone"); }
        catch (e) { say(e && e.code === "denied" ? "Notifications not turned on. You can allow them in your phone's settings." : "Couldn't turn on notifications. Check your signal and try again."); }
        st.pushBusy = false; paint(); return;
      }
      // Ask right away, inside the tap (iPhone only shows the prompt for a tap).
      Notification.requestPermission().then(async perm => {
        if (perm !== "granted") { say(perm === "denied" ? "Notifications blocked. You can allow them in your phone's settings." : "Notifications not turned on."); paint(); return; }
        st.pushBusy = true; paint();
        try { await pushSubscribe(false); say("Notifications on for this phone"); }
        catch (e) { say(e && e.code === "nokey" ? "Notifications are still being set up. Try again in 10 minutes." : "Couldn't turn on notifications. Check your signal and try again."); }
        st.pushBusy = false; paint();
      });
      return;
    }
    if (a === "pushbanx") {
      const x = lsGet(pbXKey(), null) || { n: 0 }, n = x.n + 1;
      lsSet(pbXKey(), { n, until: n <= PB_SNOOZE.length ? Date.now() + PB_SNOOZE[n - 1] * 864e5 : 0 });
      say(n <= PB_SNOOZE.length ? "OK. You can turn notifications on any time from the bell." : "Got it, we won't ask again. You can turn them on from the bell."); pushBanner(); return;
    }
    if (a === "pushoff") { st.pushBusy = true; paint(); await pushOff(); st.pushBusy = false; say("Notifications off for this phone"); paint(); return; }
    if (a === "pushhow") { st.open = false; st.panel = null; paint(); if (typeof S !== "undefined" && S.edit && S.edit.kind === "backup" && typeof renderSheet === "function") { S.edit = null; renderSheet(); } openWelcome(); return; }
    if (a === "ntgo") { noteGo((st.notes || []).find(n => n.id === t.dataset.id)); return; }
    if (a === "ntclear") {
      if (!st.ntClearAsk) { st.ntClearAsk = true; paint(); return; }
      st.ntClearAsk = false; const ids = (st.notes || []).map(n => n.id); st.notes = []; badge(); paint();
      try { await api.clearNotes(st.user.uid, ids); } catch (e) { say("Couldn't clear. Check your signal."); }
      return;
    }
    if (a === "open") { st.panel = null; st.open = true; st.err = ""; st.note = ""; st.ferr = ""; if (!st.watching || st.view === "offline") start(); else { paint(); loadFriends().then(loadChallenges); } return; }
    if (a === "opensettings") { st.open = false; st.prof = null; st.profStack = []; st.panel = null; paint(); if (typeof openSettings === "function") openSettings(); return; }
    if (a === "close") { st.open = false; st.prof = null; st.profStack = []; st.panel = null; paint(); return; }
    if (a === "prof") {
      if (!st.user || !st.profile || !t.dataset.u) return;
      if (st.prof) { if (st.prof.uid === t.dataset.u) return; (st.profStack = st.profStack || []).push(st.prof); } else st.profStack = [];
      const sc = document.querySelector("#social-sheet .sh-b"); if (st.prof && sc) st.prof.scroll = sc.scrollTop;
      openProfile(t.dataset.u, t.dataset.n || t.dataset.un ? { name: t.dataset.n, username: t.dataset.un } : null);
      const sc2 = document.querySelector("#social-sheet .sh-b"); if (sc2) sc2.scrollTop = 0;
      return;
    }
    if (a === "profback") {
      st.ferr = "";
      if ((st.profStack || []).length) { st.prof = st.profStack.pop(); paint(); const sc = document.querySelector("#social-sheet .sh-b"); if (sc) sc.scrollTop = st.prof.scroll || 0; return; }
      const back = st.prof && st.prof.from === "friends"; st.prof = null; if (!back) { st.open = false; st.panel = null; } paint(); return;
    }
    if (a === "frall") { if (st.prof) { st.prof.frAll = true; paint(); } return; }
    if (a === "addu") {
      const p = st.prof; await addFriend(t.dataset.un || "");
      if (st.prof === p && p && (st.friends || []).some(f => f.uid === p.uid)) openProfile(p.uid); // they'd already asked you -> now friends
      return;
    }
    if (a === "avview") { openPhoto(t.dataset.u, t.dataset.n); return; }
    if (a === "avadj") { adjustPhoto(); return; }
    if (a === "avdel") {
      if (!st.avDelAsk) { st.avDelAsk = true; paint(); return; }
      st.avDelAsk = false;
      try { await api.setAvatar(st.user.uid, null); setAvatarLocal(st.user.uid, null); avFull[st.user.uid] = false; say("Profile photo removed"); }
      catch (e) { say("Couldn't remove it. Check your signal."); }
      paint(); return;
    }
    if (a === "primp") {
      const p = st.prof, r = p && p.sum && (p.sum.routines || [])[+t.dataset.i]; if (!r) return;
      try { const by = r.from && r.from.name ? r.from : { name: p.name, username: p.username };
        const base = String(r.name).startsWith(by.name + "'s ") ? r.name : `${by.name}'s ${r.name}`;
        const n = await importRoutine(r.items, base, by); say(`Saved to Routines as "${n}"`); } catch (e) { say("Couldn't import. Try again."); }
      return;
    }
    if (a === "retry") { if (st.user) { st.view = "loading"; paint(); loadProfile(); } else start(); return; }
    if (a === "tab") { st.tab = t.dataset.t; st.err = ""; paint(); return; }
    if (a === "copy") {
      try { await navigator.clipboard.writeText(t.dataset.v); say("Copied"); } catch (e) { say(t.dataset.v); }
      return;
    }
    if (a === "forgot") {
      const email = val("soc-email").trim();
      if (!email) { st.err = "Type your email above, then tap Forgot password."; paint(); return; }
      try { await api.resetPassword(email); st.err = ""; st.note = "Check your email for a link to set a new password. Then come back here and sign in."; }
      catch (e) { st.err = friendly(e); }
      paint(); return;
    }
    if (a === "bkadopt") { lsSet(bkWhoKey(), st.user.uid); bk.state = ""; bk.held = false; paint(); scheduleBackup(300); return; }
    if (a === "bk") { lsSet(bkOnKey(st.user.uid), t.dataset.on === "1"); paint(); if (t.dataset.on === "1") scheduleBackup(500); return; }
    if (a === "bknow") { runBackup(); return; }
    if (a === "refreshf") { loadFriends(); return; }
    if (a === "ptab") { st.ptab = t.dataset.t; paint(); return; }
    if (a === "refreshreview") { st.review = null; paint(); loadReview(); return; }
    if (a === "rvmerge") { st.merging = t.dataset.k; paint(); return; }
    if (a === "nomerge") { st.merging = null; paint(); return; }
    if (["rvadd", "rvignore", "domerge", "rvundo"].includes(a)) {
      const g = (st.review || []).find(x => x.key === t.dataset.k); if (!g) return;
      const dec = a === "rvadd" ? "add" : a === "rvignore" ? "ignore" : a === "domerge" ? "merge" : null;
      const into = a === "domerge" ? val("soc-into") : null;
      st.merging = null;
      try { await api.decide(g.items.map(x => x.id), dec, into); } catch (e) { say("Couldn't save. Try again."); }
      loadReview(); return;
    }
    if (a === "rvcopy") { try { await navigator.clipboard.writeText(reviewText()); say("Copied. Paste it to Claude."); } catch (e) { say("Couldn't copy"); } return; }
    if (a === "refreshfeed") { loadFeed(); return; }
    if (a === "share") {
      const on = t.dataset.on === "1"; lsSet(shOnKey(st.user.uid), on); paint();
      scheduleBackup(1500); // the switch follows the account to other devices
      try {
        if (!on) { const ids = await api.sharedIds(st.user.uid); for (let i = 0; i < ids.length; i += 400) await api.shareWrite(st.user.uid, ids.slice(i, i + 400).map(k => ({ k, del: true }))); await api.summaryWrite(st.user.uid, null); lsSet(shKey(st.user.uid), {}); lsSet(shsKey(st.user.uid), null); } // including anything shared from another device
        await runShare(); say(on ? "Sharing on" : "Sharing off. Shared workouts removed."); } catch (e) { say("Couldn't update. It'll retry when there's a signal."); }
      loadFeed(); return;
    }
    if (a === "chnew") {
      st.prof = null; st.profStack = []; st.open = false; st.panel = null; st.ftab = "ch";
      st.chForm = { to: t.dataset.u || ((st.friends || [])[0] || {}).uid, type: "best", days: 7 };
      if (typeof S !== "undefined" && S.tab !== "feed") { S.tab = "feed"; try { localStorage.setItem(LS_PREFIX + "tab", "feed"); } catch (e) {} if (typeof render === "function") render(); }
      paint(); window.scrollTo(0, 0); return;
    }
    if (a === "ftab") { st.ftab = t.dataset.t; paint(); window.scrollTo(0, 0); if (st.ftab === "ch" && st.user && st.profile) loadChallenges().catch(() => {}); return; }
    if (a === "chcancelform") { st.chForm = null; paint(); return; }
    if (["chacc", "chdec", "chcancel", "chdel", "chpost"].includes(a)) {
      const id = t.dataset.id, c = [...(st.chIn || []), ...(st.chOut || [])].find(x => x.id === id); if (!c) return;
      try {
        if (a === "chacc") {
          const b = c.type === "best" ? bestSet(c.ex) : null;
          await api.updateChallenge(id, { status: "active", startDate: dayStr(0), ...(b ? { target: { ...c.target, w: b.w, r: b.r, e1: b.w ? e1(b.w, b.r) : 0, units: myUnits() } } : {}) });
          say("Challenge accepted"); note(c.from, `ch_${id}_acc`, "chacc", { cid: id, text: chText(c) });
        } else if (a === "chdec") { await api.updateChallenge(id, { status: "declined" }); note(c.from, `ch_${id}_dec`, "chdec", { cid: id, text: chText(c) }); }
        else if (a === "chcancel") { await api.updateChallenge(id, { status: "cancelled" }); unnote(c.to, "ch_" + id); }
        else if (a === "chdel") await api.deleteChallenge(id);
        else if (a === "chpost") { await api.updateChallenge(id, { posted: t.dataset.v === "1" }); say(t.dataset.v === "1" ? "Posted to your friends' feed" : "Removed from the feed"); }
      } catch (e) { say("Couldn't update. Check your signal."); }
      loadChallenges(); return;
    }
    if (a === "copyr") {
      const w = (st.feed || []).find(x => x.id === t.dataset.w && x.who.uid === t.dataset.o); if (!w) return;
      try { const n = await copyRoutine(w); say(`Saved to Routines as "${n}"`); } catch (e) { say("Couldn't copy. Try again."); }
      return;
    }
    if (a === "cpost") { postComment(t.dataset.o, t.dataset.w); return; }
    if (a === "cimgx") { delete st.cimg[t.dataset.k]; paint(); return; }
    if (a === "call") { st.cexp[t.dataset.k] = true; paint(); return; }
    if (a === "cdel") {
      const cid = t.dataset.c; if (st.cdelAsk !== cid) { st.cdelAsk = cid; paint(); return; }
      st.cdelAsk = null;
      const w = (st.feed || []).find(x => x.id === t.dataset.w && x.who.uid === t.dataset.o); if (!w) return;
      const old = w.cmts, gone = (w.cmts || []).find(c => c.id === cid); w.cmts = (w.cmts || []).filter(c => c.id !== cid); paint();
      try { await api.delComment(t.dataset.o, t.dataset.w, cid, !!(gone && gone.media)); if (t.dataset.o !== st.user.uid) unnote(t.dataset.o, `c_${t.dataset.w}_${cid}`); } catch (e) { w.cmts = old; paint(); say("Couldn't delete. Check your signal."); }
      return;
    }
    if (a === "react" || a === "reactpick") {
      const w = (st.feed || []).find(x => x.id === t.dataset.w && x.who.uid === t.dataset.o); if (!w || w.who.self) return;
      const mine = (w.reacts || []).find(r => r.uid === st.user.uid);
      if (a === "reactpick") { openEmojiPicker(e => setReact(w, e), mine && mine.emoji); return; }
      setReact(w, mine && mine.emoji === t.dataset.e ? null : t.dataset.e);
      return;
    }
    if (a === "accept" || a === "decline" || a === "cancelreq") {
      const id = t.dataset.id, req = (st.incoming || []).find(r => r.id === id);
      try {
        if (a === "accept" && req) { await api.acceptRequest(me(), req); note(req.from, "friend_" + st.user.uid, "friend"); say(`You and ${req.fromName} are now friends`); }
        else { await api.deleteRequest(id); const out = (st.outgoing || []).find(r => r.id === id); if (a === "cancelreq" && out) unnote(out.to, "freq_" + st.user.uid); }
      } catch (e) { say(friendly(e)); }
      const p = st.prof; await loadFriends();
      if (p && st.prof === p && p.stranger && (st.friends || []).some(f => f.uid === p.uid)) openProfile(p.uid); // accepted from their profile
      return;
    }
    if (a === "askunfriend") { st.confirmRemove = t.dataset.u; paint(); return; }
    if (a === "keep") { st.confirmRemove = null; paint(); return; }
    if (a === "unfriend") {
      st.confirmRemove = null;
      try { await api.removeFriend(st.user.uid, t.dataset.u); } catch (e) { say(friendly(e)); }
      loadFriends(); return;
    }
    if (a === "ai") {
      lsSet(aiOnKey(st.user.uid), t.dataset.on === "1"); lsSet(aiFpKey(st.user.uid), null); paint(); scheduleBackup(1500);
      syncReportInput().catch(() => say("Couldn't update. It'll try again later.")); return;
    }
    if (a === "askrestore") { st.confirmRestore = true; paint(); return; }
    if (a === "norestore") { st.confirmRestore = false; paint(); return; }
    if (a === "restore") {
      st.confirmRestore = false; bk.state = "Restoring…"; paint();
      try { const r = await restore(); bk.state = ""; say(`Restored ${r.nw} workout${r.nw === 1 ? "" : "s"} and ${r.ns} body stat entr${r.ns === 1 ? "y" : "ies"}`); }
      catch (e) { bk.state = ""; say("Couldn't restore. Check your signal and try again."); }
      paint(); scheduleBackup(2000); return;
    }
    if (a === "signout") { if (lsGet(pushOnKey(), false)) await pushOff(); try { await api.signOut(); } catch (e) { say("Couldn't sign out. Try again."); } return; }
  });

  document.addEventListener("change", ev => {
    if (ev.target.id === "chf-type" && st.chForm) {
      st.chForm = { ...st.chForm, type: ev.target.value, to: val("chf-to"), ex: "", days: val("chf-days") }; paint();
    }
  });
  document.addEventListener("submit", async ev => {
    const f = ev.target; if (!f.id || !f.id.startsWith("soc-")) return;
    ev.preventDefault();
    if (st.busy) return;
    st.err = ""; st.note = "";
    if (f.id === "soc-chf") {
      const fm = st.chForm, to = (st.friends || []).find(x => x.uid === val("chf-to")); if (!to) return;
      const type = val("chf-type"), days = parseInt(val("chf-days")) || 7, exId = val("chf-ex");
      let exNm = ""; try { exNm = exId ? exName(exId) : ""; } catch (e) {}
      const deadline = (() => { const d = new Date(Date.now() + days * 864e5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })();
      let target = {};
      if (type === "reps") { const w = parseFloat(val("chf-w")), r = parseInt(val("chf-r")); if (!(w >= 0) || !(r > 0)) { st.chForm = { ...fm, type, err: "Enter a weight and a rep count." }; paint(); return; } target = { w, r, units: myUnits() }; }
      if (type === "dist") { const d = parseFloat(val("chf-d")); if (!(d > 0)) { st.chForm = { ...fm, type, err: "How far?" }; paint(); return; } target = { d, du: myUnits() === "kg" ? "km" : "mi" }; }
      if (type === "count") { const n = parseInt(val("chf-n")); if (!(n > 0)) { st.chForm = { ...fm, type, err: "How many workouts?" }; paint(); return; } target = { n }; }
      if (type === "mine") { const b = bestSet(exId); if (!b) { st.chForm = { ...fm, type, ex: exId, err: "You haven't logged that exercise yet, so there's no best to beat." }; paint(); return; } target = { w: b.w, r: b.r, e1: b.w ? e1(b.w, b.r) : 0, units: myUnits() }; }
      try {
        const chv = { from: st.user.uid, to: to.uid, fromName: st.profile.name, fromUser: st.profile.username, toName: to.name, toUser: to.username,
          type, ex: type === "count" ? "" : exId, exName: type === "count" || !exId ? "" : exNm, target, note: val("chf-note").trim().slice(0, 80), deadline, status: "sent", posted: false };
        const cid = (await api.sendChallenge(chv)) || String(Date.now());
        note(to.uid, "ch_" + cid, "ch", { cid, text: chDesc(chv) + (chv.note ? ` — "${chv.note}"` : "") });
        st.chForm = null; say(`Challenge sent to ${to.name}`); loadChallenges();
      } catch (e) { st.chForm = { ...fm, type, err: friendly(e) }; paint(); }
      return;
    }
    if (f.id === "soc-add") { const v = val("soc-addu"); await addFriend(v); if (st.addOk) { st.addOk = false; const i = document.getElementById("soc-addu"); if (i) i.value = ""; } return; }
    if (f.id === "soc-signin") {
      st.busy = true; paint();
      try { await api.signIn(val("soc-email").trim(), val("soc-pw")); } // the sign-in watcher takes it from here
      catch (e) { st.err = friendly(e); }
      st.busy = false; paint(); return;
    }
    if (f.id === "soc-signup") {
      const name = val("soc-name").trim(), username = cleanUser(val("soc-user"));
      if (!name) { st.err = "Enter your name."; paint(); return; }
      if (!USER_OK.test(username)) { st.err = friendly({ code: "bad-username" }); paint(); return; }
      if (val("soc-pw").length < 8) { st.err = "Password needs at least 8 characters."; paint(); return; }
      st.busy = true; st.signingUp = true; paint();
      try {
        // The sign-in watcher will see the new account; finish setup here so the profile is made right away.
        const user = await api.signUp(val("soc-email").trim(), val("soc-pw"), name);
        st.user = user;
        try { st.profile = await api.createProfile(user.uid, name, username); st.view = "account"; st.friends = []; scheduleBackup(1500); watchNotes(); }
        catch (e) { st.view = "finish"; st.err = friendly(e); }
      } catch (e) { st.err = friendly(e); }
      st.busy = false; st.signingUp = false; paint(); return;
    }
    if (f.id === "soc-finish") {
      const name = val("soc-name").trim(), username = cleanUser(val("soc-user"));
      if (!name) { st.err = "Enter your name."; paint(); return; }
      if (!USER_OK.test(username)) { st.err = friendly({ code: "bad-username" }); paint(); return; }
      st.busy = true; paint();
      try { st.profile = await api.createProfile(st.user.uid, name, username); st.view = "account"; st.friends = []; scheduleBackup(1500); watchNotes(); }
      catch (e) { st.err = friendly(e); }
      st.busy = false; paint(); return;
    }
  }, true);

  /* ---------- the Friends button in the top bar ---------- */
  function addButton() {
    if (!config) return;
    const top = document.querySelector("header.top");
    const backup = top && top.querySelector('[data-act="backup"]');
    if (!top || !backup || top.querySelector('[data-s="open"]')) return;
    const wrap = document.createElement("div");
    wrap.className = "row"; wrap.style.gap = "8px"; wrap.style.flexWrap = "nowrap";
    const btn = document.createElement("button");
    btn.className = "icon-btn"; btn.dataset.s = "open"; btn.title = "Friends"; btn.setAttribute("aria-label", "Friends and account");
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M15.5 4.8a3.3 3.3 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.4 3.5 5.2"/></svg>';
    const bell = document.createElement("button");
    bell.className = "icon-btn"; bell.dataset.s = "notes"; bell.title = "Notifications"; bell.setAttribute("aria-label", "Notifications"); bell.hidden = true;
    bell.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/></svg>';
    backup.replaceWith(wrap); wrap.append(bell, btn, backup);
    const css = document.createElement("style");
    css.textContent = `#soc-pushban{display:flex;align-items:center;gap:10px;margin:0 0 14px;padding:10px 12px;border-radius:14px;background:var(--tint,rgba(124,92,255,.14));border:1px solid var(--tint-line,var(--accent));font-size:14px;line-height:1.35}
      #soc-pushban .pb-t{flex:1;min-width:0}
      #soc-pushban .pb-x{font-size:16px;color:var(--muted);padding:4px 2px}
      [data-s="notes"]{position:relative}
      [data-s="notes"][hidden]{display:none}
      [data-s="notes"][data-n]::after{content:attr(data-n);position:absolute;top:-4px;right:-5px;min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:var(--warn);color:#fff;font-size:11px;font-weight:700;line-height:18px;text-align:center;box-shadow:0 0 0 2px var(--bg)}
      #social-sheet .soc-nts{display:flex;flex-direction:column}
      #social-sheet .soc-nt{border-bottom:1px solid var(--line)}
      #social-sheet .soc-nt.new{background:var(--tint,rgba(124,92,255,.12));border-radius:12px}
      #social-sheet .soc-ntb{display:flex;gap:12px;align-items:flex-start;width:100%;text-align:left;background:none;border:0;padding:12px 8px;color:var(--fg);font:inherit;font-size:15px;line-height:1.4;cursor:pointer}
      #social-sheet .soc-nti{flex:0 0 34px;height:34px;border-radius:50%;background:var(--raise);display:flex;align-items:center;justify-content:center;font-size:17px}
      #social-sheet .soc-ntt{flex:1;min-width:0;overflow-wrap:anywhere}
      #social-sheet .soc-ntm{display:block;font-size:12px;color:var(--muted);margin-top:2px}
      #social-sheet .soc-q{color:var(--muted)}
      .soc-feed .soc-flash{box-shadow:0 0 0 2px var(--accent);transition:box-shadow .3s}
      #social-sheet input{text-align:left;font-family:inherit;padding:11px 12px;font-size:16px}
      #social-sheet .soc-err{color:var(--warn);font-size:14px;font-weight:600}
      #social-sheet .soc-code{font-size:28px;font-weight:700;letter-spacing:.12em}
      #social-sheet .soc-user{font-size:24px;font-weight:700;color:var(--accent)}
      #social-sheet .soc-id{font-size:12px;word-break:break-all;color:var(--muted)}
      #social-sheet .soc-seg{display:grid;grid-template-columns:1fr 1fr}
      #social-sheet .soc-seg button{padding:10px 12px;font-size:14px;color:var(--fg)}
      #social-sheet .soc-seg button.on{color:var(--accent-fg)}
      .soc-feed .soc-between,#social-sheet .soc-between{justify-content:space-between;flex-wrap:nowrap}
      #social-sheet .soc-me{display:flex;align-items:center;justify-content:space-between;gap:10px}
      #social-sheet .soc-rv{border-top:1px solid var(--line);padding-top:10px}
      #social-sheet select{text-align:left}
      #social-sheet .soc-tabs{display:grid;grid-template-columns:1fr 1.2fr 1fr}
      #social-sheet .soc-tabs button{padding:10px 4px;font-size:13px}
      #social-sheet .soc-n{display:inline-block;min-width:18px;padding:0 5px;border-radius:9px;background:var(--warn);color:#fff;font-size:11px;line-height:18px}
      .soc-feed .soc-ex,#social-sheet .soc-ex{display:flex;flex-direction:column;gap:2px}
      .soc-feed .soc-you,#social-sheet .soc-you{font-size:12px;color:var(--accent)}
      .soc-feed .soc-react{background:var(--raise);border:1px solid var(--line);border-radius:999px;padding:5px 11px;font-size:15px;color:var(--fg);transition:background .15s,border-color .15s}
      .soc-feed .xp{display:grid;grid-template-columns:40px minmax(0,1fr);column-gap:10px;align-items:start}
      .soc-feed .xp-av{line-height:0;border-radius:50%}
      .soc-feed .xp-b{display:flex;flex-direction:column;gap:6px;min-width:0}
      .soc-feed .xp-h{display:flex;align-items:baseline;gap:5px;min-width:0;font-size:15px;line-height:1.3}
      .soc-feed .xp-h>.soc-name{flex:none}
      .soc-feed .xp-t{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
      .soc-feed .xp-exs{display:flex;flex-direction:column}
      .soc-feed .xp-acts{gap:4px;flex-wrap:wrap;margin-left:-6px}
      .soc-feed .xp-acts .soc-react{background:none;border-color:transparent;padding:4px 8px;font-size:16px}
      .soc-feed .xp-acts .soc-react .num{color:var(--muted);font-size:13px}
      .soc-feed .xp-copy{font-size:13px;margin-left:auto;color:var(--muted);font-weight:600}
      .soc-feed .xp .soc-cmts{border-top:0;padding-top:0}
      .soc-feed .xp-end{text-align:center;font-size:13px;padding:22px 0 8px}
      .soc-feed .xp>.xp-h{grid-column:2;grid-row:1}.soc-feed .xp>.xp-av{grid-row:1/3}.soc-feed .xp>.xp-b{grid-column:2}
      .soc-feed .xp{row-gap:6px}.soc-feed .xp.xw{row-gap:10px}
      .soc-feed .xp.xw>.xp-av{grid-row:1}.soc-feed .xp.xw>.xp-h{align-self:center}.soc-feed .xp.xw>.xp-b{grid-column:1/-1}
      .lwc{--c-bg:#0d0f12;--c-sur:#161a1f;--c-line:#262c34;--c-fg:#e8ebef;--c-mut:#8b95a1;--c-acc:#8a63ff;--c-good:#4fd08f;--c-warn:#f0925e;
        background:radial-gradient(120% 70% at 88% -8%,rgba(138,99,255,.42),rgba(138,99,255,0) 70%),var(--c-bg);color:var(--c-fg);
        border-radius:16px;padding:18px 18px 16px;font-family:Figtree,system-ui,sans-serif;display:flex;flex-direction:column;gap:12px;overflow:hidden}
      .lwc .g{color:var(--c-good)}.lwc .w{color:var(--c-warn)}.lwc .m{color:var(--c-mut)}
      .lwc-top{display:flex;justify-content:space-between;align-items:baseline}
      .lwc-brand{font:800 22px/1 "Saira Condensed",sans-serif;letter-spacing:.3px}.lwc-brand b{color:var(--c-acc);font-weight:800}
      .lwc-date{font-size:13px;font-weight:600;color:var(--c-mut)}
      .lwc-title{font:800 40px/0.95 "Saira Condensed",sans-serif;margin-top:6px;overflow-wrap:anywhere}
      .lwc-head{font-size:16px;font-weight:600;color:var(--c-mut);margin-top:-4px}.lwc-head.on{color:var(--c-acc)}
      .lwc-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
      .lwc-tiles>div{background:var(--c-sur);border:1px solid var(--c-line);border-radius:10px;padding:9px 10px;display:flex;flex-direction:column;gap:4px;min-width:0}
      .lwc-tiles span{font-size:10px;font-weight:700;color:var(--c-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lwc-tiles b{font:600 22px/1.1 "IBM Plex Mono",monospace;white-space:nowrap}
      .lwc-recs{display:flex;flex-direction:column;gap:7px;font-size:15px;font-weight:600}
      .lwc-recs>div{display:flex;align-items:center;gap:10px;min-width:0}
      .lwc-pill{flex:none;background:var(--c-acc);color:#0f0a20;font-size:12px;font-weight:700;border-radius:99px;padding:3px 0;width:44px;text-align:center}
      .lwc-exs{display:flex;flex-direction:column}
      .lwc-ex{padding:9px 0;border-bottom:1px solid var(--c-line);display:flex;flex-direction:column;gap:2px}
      .lwc-er{display:flex;justify-content:space-between;gap:10px;align-items:baseline}.lwc-er b{font-size:15px;font-weight:700;min-width:0}
      .lwc-d{font:600 14px "IBM Plex Mono",monospace;white-space:nowrap}
      .lwc-st{font:500 12.5px/1.4 "IBM Plex Mono",monospace;color:var(--c-mut)}
      .lwc .soc-you{color:#b49bff}
      .lwc-foot{display:flex;gap:18px;flex-wrap:wrap;font:600 13px "IBM Plex Mono",monospace;margin-top:2px}
      .soc-feed .xtabs{display:flex;align-items:stretch;border-bottom:1px solid var(--line);margin-inline:calc(-1 * max(16px,env(safe-area-inset-left,0px)));margin-top:0!important}
      .soc-feed .xtabs>[data-s="ftab"]{flex:1;background:none;border:0;padding:0;color:var(--muted);font:inherit;font-size:15px;font-weight:600;display:flex;justify-content:center}
      .soc-feed .xtabs>[data-s="ftab"]>span{padding:13px 2px 11px;border-bottom:3px solid transparent;display:inline-flex;align-items:center;gap:6px}
      .soc-feed .xtabs>[data-s="ftab"].on{color:var(--fg);font-weight:700}
      .soc-feed .xtabs>[data-s="ftab"].on>span{border-bottom-color:var(--accent)}
      .soc-feed .xtabs-r{flex:none;width:48px;background:none;border:0;color:var(--muted);display:flex;align-items:center;justify-content:center}
      .soc-feed .xtabs-r.spin svg{animation:socspin 1s linear infinite}
      @keyframes socspin{to{transform:rotate(360deg)}}
      section.view>.soc-feed{margin-top:0!important}
      .soc-feed>.xtabs+*{border-top-width:0!important}
      .soc-feed .soc-n{display:inline-block;min-width:18px;padding:0 5px;border-radius:9px;background:var(--warn);color:#fff;font-size:11px;line-height:18px;text-align:center}
      .soc-feed .soc-react.on{border-color:var(--accent);background:var(--tint,var(--accent-soft));box-shadow:0 0 0 1px var(--accent) inset}
      .soc-feed .soc-react.on .num{color:var(--accent);font-weight:700}
      .soc-feed .soc-post .soc-ex{gap:1px;padding-top:8px}
      .soc-feed .soc-post .soc-ex+.soc-ex{border-top:1px solid var(--line)}
      .soc-feed .soc-post .soc-ex:first-child{padding-top:0}
      .soc-feed .soc-react:disabled{opacity:.6}
      .soc-feed .soc-cmts{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line);padding-top:10px}
      .soc-feed .soc-cmts>[data-s="call"]{align-self:flex-start;padding:0}
      .soc-feed .soc-cmt{display:flex;gap:8px;align-items:baseline;justify-content:space-between;font-size:14px;line-height:1.4}
      .soc-feed .soc-cmt.new{border-left:2px solid var(--accent);padding-left:8px}
      .soc-feed .soc-ctext{min-width:0;overflow-wrap:anywhere;flex:1}
      .soc-feed .soc-cmt{align-items:flex-start}
      .soc-feed .soc-cmeta{padding-top:3px}
      .soc-feed .soc-cav{flex:none;line-height:0}
      .soc-avbtn{flex:none;line-height:0;border-radius:50%}
      #soc-crop{position:fixed;inset:0;z-index:2000;background:#000;color:#fff;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
      #soc-crop .cr-top{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;font-size:16px}
      #soc-crop .cr-top .txt{font-size:16px;color:#fff}
      #soc-crop .cr-top [data-cr="save"]{color:var(--accent,#8a63ff);font-weight:700}
      #soc-crop .cr-mid{flex:1;display:flex;align-items:center;justify-content:center;padding:16px}
      #soc-crop .cr-box{position:relative;width:min(88vw,420px,60vh);aspect-ratio:1;overflow:hidden;touch-action:none;cursor:grab;background:#111}
      #soc-crop .cr-box img{position:absolute;left:0;top:0;transform-origin:0 0;max-width:none;user-select:none;-webkit-user-select:none;pointer-events:none}
      #soc-crop .cr-ring{position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 9999px rgba(0,0,0,.6);outline:2px solid rgba(255,255,255,.85);outline-offset:-2px;pointer-events:none}
      #soc-crop .cr-bot{display:flex;align-items:center;gap:12px;padding:4px 32px;font-size:20px}
      #soc-crop .cr-bot input{flex:1;accent-color:var(--accent,#8a63ff)}
      #soc-crop .cr-hint{font-size:13px;text-align:center;padding:10px 24px 18px;color:#aaa;line-height:1.4}
      #soc-photo{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:env(safe-area-inset-top) 12px env(safe-area-inset-bottom)}
      #soc-photo img{max-width:100%;max-height:82vh;object-fit:contain;border-radius:6px}
      #soc-photo .ph-n{color:#fff;font-weight:700;font-size:16px}
      #soc-photo .ph-x{position:absolute;top:calc(env(safe-area-inset-top) + 12px);right:14px;width:40px;height:40px;border-radius:50%;border:0;background:rgba(255,255,255,.15);color:#fff;font-size:18px}
      .soc-feed .soc-ctext .soc-name{padding:0;font-size:14px}
      .soc-feed .soc-cmeta{display:flex;gap:8px;align-items:baseline;flex:none;font-size:12px;color:var(--muted)}
      .soc-feed .soc-cmeta .txt{font-size:12px;padding:0;color:var(--muted)}
      .soc-feed .soc-cform{display:flex;gap:8px;align-items:center}
      .soc-feed .soc-cin{flex:1;min-width:0;border-radius:20px;padding:8px 14px;font-size:16px;line-height:1.4;color:var(--fg);background:var(--raise);border:1px solid var(--line);max-height:8.5em;overflow-y:auto;white-space:pre-wrap;overflow-wrap:anywhere;outline:none;-webkit-user-modify:read-write}
      .soc-feed .soc-cin:focus{border-color:var(--accent)}
      .soc-feed .soc-cgif{flex:none;font-size:12px;font-weight:700;letter-spacing:.04em;color:var(--muted);border:1px solid var(--line);border-radius:8px;padding:5px 7px;cursor:pointer;line-height:1}
      .soc-feed .soc-cgif:active{color:var(--accent);border-color:var(--accent)}
      .soc-feed .soc-cin:empty::before{content:attr(data-ph);color:var(--muted);pointer-events:none}
      .soc-feed .soc-cimg{display:block;margin-top:6px;max-width:min(240px,100%);max-height:240px;border-radius:10px}
      .soc-feed .soc-cimg.ph{width:160px;height:100px;background:var(--raise);color:var(--muted);font-size:12px;display:flex;align-items:center;justify-content:center}
      .soc-feed .soc-catt{position:relative;align-self:flex-start}
      .soc-feed .soc-catt img{display:block;max-width:160px;max-height:160px;border-radius:10px}
      .soc-feed .soc-catt .txt{position:absolute;top:4px;right:4px;width:28px;height:28px;padding:0;border-radius:50%;background:rgba(0,0,0,.65);color:#fff;font-size:14px}
      .soc-feed .soc-react.more{display:inline-flex;align-items:center;padding:5px 9px;color:var(--muted)}
      #soc-pick .em-top{padding:8px 16px 0;display:flex;flex-direction:column;gap:8px}
      #soc-pick .em-tabs{display:flex;gap:2px;overflow-x:auto;scrollbar-width:none}
      #soc-pick .em-tab{flex:none;background:none;border:0;font-size:22px;padding:6px 8px;border-radius:10px}
      #soc-pick .em-tab:active{background:var(--raise)}
      #soc-pick .em-h{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;margin:14px 0 6px}
      #soc-pick .em-h:first-child{margin-top:4px}
      #soc-pick .em-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:2px}
      #soc-pick .em{background:none;border:0;font-size:28px;line-height:1;height:46px;border-radius:10px;padding:0;cursor:pointer}
      #soc-pick .em:active,#soc-pick .em.on{background:var(--tint,var(--raise));box-shadow:0 0 0 1px var(--accent) inset}
      .soc-name{background:none;border:0;padding:0;margin:0;color:var(--fg);font:inherit;text-align:left;cursor:pointer;min-width:0}
      .soc-av{flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;overflow:hidden;background:var(--tint,rgba(124,92,255,.18));color:var(--accent);font-weight:700;letter-spacing:.02em;line-height:1;box-shadow:0 0 0 1px var(--line) inset}
      .soc-av img{width:100%;height:100%;object-fit:cover;display:block}
      .soc-who{display:flex;align-items:center;gap:10px;min-width:0}
      .soc-whot{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
      button.soc-who{width:auto}
      #social-sheet .card>.soc-who{width:100%}
      #social-sheet .soc-tag{margin-left:auto;flex:none;font-size:11px;font-weight:700;color:var(--accent);border:1px solid var(--tint-line,var(--accent));border-radius:999px;padding:2px 8px}
      #social-sheet .soc-phead{display:flex;align-items:center;gap:14px}
      #social-sheet .soc-pht{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
      #social-sheet .soc-pht>.row{margin-top:2px}
      .soc-avpick{cursor:pointer}
      #social-sheet .soc-tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      #social-sheet .soc-tile{background:var(--raise);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
      #social-sheet .soc-big{font-size:26px;font-weight:700;line-height:1.1;color:var(--accent)}
      #social-sheet .soc-rt+.soc-rt{border-top:1px solid var(--line);padding-top:10px}
      #social-sheet .soc-win{color:var(--accent);font-weight:700}
      [data-s="open"].soc-dot{position:relative}
      .tabs button.soc-dot{position:relative}
      .tabs button.soc-dot::after{content:"";position:absolute;top:4px;left:calc(50% + 10px);width:9px;height:9px;border-radius:50%;background:var(--warn)}
      [data-s="open"].soc-dot::after{content:"";position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:50%;background:var(--warn);box-shadow:0 0 0 2px var(--bg)}`;
    document.head.appendChild(css);
  }
  addButton();
  // If this phone has signed in before, reconnect quietly in the background so backup keeps running
  // without opening the Friends screen. A fresh phone downloads nothing until Friends is opened.
  const usedBefore = (() => { try { return !!localStorage.getItem(LS + "socialUsed"); } catch (e) { return false; } })();
  if (config && usedBefore) setTimeout(() => { if (!st.watching) start(); }, (typeof S !== "undefined" && S.tab === "feed") ? 0 : 1500);

  window.Social = { settingsHTML, syncing: backupOn, sharing: shareOn, androidPush: ANDROID,
    open: () => { const b = document.querySelector('header.top [data-s="open"]'); if (b) b.click(); }, repaint: () => { if (st.user && st.profile) paint(); }, resubscribe: () => { if (st.user && st.profile && pushState() === "on") pushSubscribe(true).catch(() => {}); }, openNotes: () => { if (st.user && st.profile) openNotes(); else st.wantNotes = true; }, onSettings: () => { if (st.user && st.profile && isOwner()) loadReview().catch(() => {}); }, feedDot, channel, version: FB_VER, configured: !!config, ready, feedView, cardFor, _state: st };
})();
