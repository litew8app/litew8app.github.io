/* LITEW8 offline support.
   Keeps a copy of the app on the phone. When online, it always fetches the newest version
   (so updates show up right away) and refreshes the saved copy; when offline, it uses the saved copy.
   Your workout data is NOT stored here — that lives in the app's on-device database. */
// The beta copy (served at .../beta/) shares phone storage with the live app, so its caches get their
// own "setrep-beta-" names and each copy only ever cleans up its own caches.
const BETA = /\/beta\//.test(self.location.pathname);
const P = BETA ? "setrep-beta-" : "setrep-";
const CACHE = P + "v13";
// Photo line-up files (vendor/, ~16 MB) live in their own cache that app updates don't wipe.
// They're only downloaded the first time you compare photos. Bump this name only if vendor/ files change.
const VENDOR_CACHE = P + "vendor-v1";
// Exercise demo photos (exercises/, ~10 MB) also live in their own cache.
// Downloaded the first time you open an exercise's detail view. Bump only if photos change.
const EX_CACHE = P + "exercises-v1";
const FILES = [
  "./",
  "index.html",
  "social.js",
  "emoji-data.js",
  "manifest.webmanifest",
  "icons/icon-192-v3.png",
  "icons/icon-512-v3.png",
  "icons/icon-maskable-512-v3.png",
  "icons/badge-96-v1.png",
  "fonts/saira-condensed-latin-600-normal.woff2",
  "fonts/saira-condensed-latin-700-normal.woff2",
  "fonts/saira-condensed-latin-800-normal.woff2",
  "fonts/figtree-latin-400-normal.woff2",
  "fonts/figtree-latin-500-normal.woff2",
  "fonts/figtree-latin-600-normal.woff2",
  "fonts/figtree-latin-700-normal.woff2",
  "fonts/ibm-plex-mono-latin-500-normal.woff2",
  "fonts/ibm-plex-mono-latin-600-normal.woff2",
  "fonts/inter-latin-400-normal.woff2",
  "fonts/inter-latin-500-normal.woff2",
  "fonts/inter-latin-600-normal.woff2",
  "fonts/inter-latin-700-normal.woff2",
  "fonts/inter-latin-800-normal.woff2"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(k => k.startsWith(P) && (BETA || !k.startsWith("setrep-beta-")))
        .filter(k => k !== CACHE && k !== VENDOR_CACHE && k !== EX_CACHE)
        .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/vendor/")) {
    // Big files that never change: use the saved copy if there is one, otherwise download once and keep it.
    e.respondWith(caches.open(VENDOR_CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  if (url.pathname.includes("/exercises/")) {
    // Exercise demo photos: download once and keep them, same as vendor files.
    e.respondWith(caches.open(EX_CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  // "no-cache" = always ask GitHub whether there's a newer copy (cheap if nothing changed),
  // instead of trusting the browser's 10-minute copy. Offline falls back to the saved copy.
  // Weak gym signal: if GitHub hasn't answered in 2.5 s and there's a saved copy, use the saved copy now;
  // the download keeps going in the background and the newer copy shows up next time.
  // (Only this site's own files come through here. Firebase requests go to Google's servers and are never cached.)
  const saved = () => caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === "navigate" ? c.match("index.html") : undefined)));
  const net = fetch(req, { cache: "no-cache" }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  });
  e.waitUntil(net.catch(() => {}));
  e.respondWith(new Promise(resolve => {
    let done = false;
    const finish = r => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => saved().then(finish), 2500);
    net.then(r => { clearTimeout(timer); finish(r); })
      .catch(() => { clearTimeout(timer); saved().then(hit => hit ? finish(hit) : finish(Response.error())); });
  }));
});

// ---------- phone notifications ----------
// The GitHub job (tools/send-push.mjs) sends {title, body, url, tag}. Show it; tapping opens the app on the bell.
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : "" }; }
  const base = self.registration.scope;
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || "LITEW8", {
      body: d.body || "You have new notifications", tag: d.tag || "litew8-notes", renotify: true,
      icon: base + "icons/icon-192-v3.png", badge: base + "icons/badge-96-v1.png", data: { url: d.url || base + "?open=notes" }
    }),
    self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge(d.n || 1).catch(() => {}) : null
  ]));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope) && (BETA || !c.url.includes("/beta/")));
    if (open) { open.postMessage({ open: "notes" }); return open.focus(); }
    return self.clients.openWindow(url);
  }));
});
