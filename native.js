/* LITEW8 inside the Android app (native/). Loaded by index.html only there; the website never uses it.
   - Strava runs: Strava writes them to Android's Health Connect, this reads them and adds them to the log
   - updates: web files update by themselves (Updates.kt); a new app build is offered from the Releases page
   - files and sharing, Back button, notifications, first-open welcome */
(() => {
  const P = window.Capacitor.Plugins, Runs = P.Runs, Updates = P.Updates, Files = P.Files, Push = P.Push, Bars = P.SystemBars;
  const get = (k, d) => { try { const v = localStorage.getItem(LS_PREFIX + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(LS_PREFIX + k, JSON.stringify(v)); } catch (e) {} };
  const redraw = () => { if (S.edit && S.edit.kind === "backup") rerenderSheetKeepScroll(); };
  const n = { build: 0, waiting: "", newBuild: null, health: "", granted: false, msg: "", older: [], push: { allowed: false, denied: false }, busy: false };

  /* ---------- files ---------- */
  async function hand(blob, name) {
    const size = 1.5 * 1024 * 1024 | 0;
    for (let at = 0, first = true; first || at < blob.size; at += size, first = false) {
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(blob.slice(at, at + size)); });
      await Files.piece({ name, data, first });
    }
  }
  async function saveFile(blob, name) {
    try { await hand(blob, name); const r = await Files.save({ name, type: blob.type }); if (!r.shared) toast("Saved to Downloads"); return true; }
    catch (e) { toast("Couldn't save the file. Try again."); return false; }
  }
  async function share(blob, name, title) {
    try { await hand(blob, name); await Files.share({ name, type: blob.type, title }); } catch (e) { toast("Couldn't open the share menu."); }
  }

  /* ---------- Back button: closes the top thing on screen; false = nothing open, leave the app ---------- */
  window.lw8Back = () => {
    const tap = s => { const b = document.querySelector(s); if (b) b.click(); return !!b; };
    if (tap('#ghost-cam [data-gc="close"]') || tap('#soc-crop [data-cr="cancel"]') || tap("#soc-photo .ph-x")) return true;
    const pick = document.getElementById("soc-pick"); if (pick && pick.childElementCount) { const b = pick.querySelector("button"); if (b) { b.click(); return true; } }
    if (document.getElementById("lw8hi")) { closeHi(); return true; }
    if (tap('#welcome [data-wl="later"]') || tap("#social-sheet .sh-h button") || tap('#sheet2 [data-act="closel"]')) return true;
    if (S.edit) { if (tap('#sheet .sh-h [data-act^="close"]')) return true; S.edit = null; renderSheet(); return true; }
    if (S.tab !== "week") { S.tab = "week"; render(); return true; }
    return false;
  };

  /* ---------- Strava runs through Health Connect ----------
     Only activities written by Strava. Adds each one once (`runseen` on this phone; the workout id comes from the start
     time, so two phones on one account make the same workout, not two). Skips one that's already logged by hand. */
  const STRAVA = "com.strava";
  const KIND = { running: "cd_run", running_treadmill: "cd_treadmill", walking: "cd_walk", hiking: "cd_hike", biking: "cd_bike", biking_stationary: "cd_sbike",
    rowing_machine: "cd_rower", elliptical: "cd_ellip", stair_climbing: "cd_stairs", stair_climbing_machine: "cd_stairs", swimming_pool: "cd_swim", swimming_open_water: "cd_swim" };
  const LIFTING = /strength|weightlifting|calisthenics|yoga|pilates|stretching|guided_breathing/;
  const runsOn = () => get("runs", false), idOf = r => "hc" + Math.round(r.start / 1000).toString(36);
  function toWorkout(r) {
    const at = new Date(r.start), ex = KIND[r.type] || "cd_other", h = at.getHours(), part = h < 5 ? "Night" : h < 12 ? "Morning" : h < 17 ? "Afternoon" : h < 21 ? "Evening" : "Night";
    const d = r.meters / (U() === "kg" ? 1000 : 1609.344), word = { cd_run: "Run", cd_treadmill: "Treadmill Run", cd_walk: "Walk", cd_hike: "Hike", cd_bike: "Ride" }[ex] || exName(ex);
    const sec = r.activeSec > 0 ? r.activeSec : r.elapsedSec;
    return { name: (r.title || part + " " + word).slice(0, 80), date: ymd(at), created: r.start, ...(get("runpost", false) ? {} : { np: true }),
      items: [{ ex, at: r.start, sets: [{ w: null, r: null, d: d > 0 ? Math.round(d * 100) / 100 : null, t: Math.round(sec / 60 * 100) / 100 }] }] };
  }
  const byHand = (w, r) => S.workouts.some(o => o.date === w.date && !String(o.id).startsWith("hc") && (o.items || []).some(it => it.ex === w.items[0].ex &&
    (it.sets || []).some(x => { const a = num(x.d) || 0, b = w.items[0].sets[0].d || 0; return a && b ? Math.abs(a - b) <= b * 0.1 : Math.abs((parseMin(x.t) || 0) - w.items[0].sets[0].t) <= 2; })));
  async function add(list) {
    const seen = new Set(get("runseen", [])), rows = [];
    for (const r of list) {
      const id = idOf(r); if (seen.has(id)) continue;
      const w = toWorkout(r); seen.add(id);
      if (!S.workouts.some(o => o.id === id) && !byHand(w, r)) rows.push([id, w]);
    }
    if (rows.length) await Local.putMany("workouts", rows);
    set("runseen", [...seen].slice(-500));
    return rows;
  }
  let pulling = false;
  async function pullRuns(say) {
    if (pulling || !S.loaded) return; pulling = true;
    try {
      const s = await Runs.status(); n.health = s.health; n.granted = s.granted;
      if (!runsOn() || !s.granted) return;
      const all = (await Runs.list()).items || [], src = window.__lw8RunSource || STRAVA;
      // Distance can arrive a little after the activity itself: give a run, walk or ride without one 30 minutes before adding it.
      const early = r => !(r.meters > 0) && /^(running|walking|hiking|biking)$/.test(r.type) && Date.now() - (r.start + r.elapsedSec * 1000) < 30 * 60000;
      const mine = all.filter(r => r.app === src && !LIFTING.test(r.type) && !early(r) && (r.meters > 0 || r.elapsedSec >= 60));
      const since = get("runsince", 0), seen = new Set(get("runseen", []));
      n.older = mine.filter(r => r.start < since && !seen.has(idOf(r)));
      n.found = mine.length; n.others = [...new Set(all.map(r => r.app))].filter(a => a !== src);
      const rows = await add(mine.filter(r => r.start >= since));
      if (rows.length === 1) { const [id, w] = rows[0]; toast(`Added from Strava: ${w.name}`); if (!S.edit && w.np && shareOn()) runCard(id, w); }
      else if (rows.length) toast(`Added ${rows.length} activities from Strava`);
      else if (say) toast("No new Strava activities");
    } catch (e) { if (say) toast("Couldn't read Health Connect. Try again."); }
    finally { pulling = false; redraw(); }
  }
  const shareOn = () => !!(window.Social && Social.sharing && Social.sharing());
  function runCard(id, w) {
    const old = document.getElementById("lw8run"); if (old) old.remove();
    const x = w.items[0].sets[0], el = document.createElement("div"); el.id = "lw8run"; el.className = "notice row between";
    el.innerHTML = `<div><strong>${esc(w.name)}</strong><div class="muted" style="font-size:13px">${x.d ? `${x.d} ${DU()} · ` : ""}${fmtMin(x.t)} from Strava</div></div><button class="btn sm">Post to feed</button><button class="txt" aria-label="Close">✕</button>`;
    const [post, no] = el.querySelectorAll("button");
    post.onclick = async () => { el.remove(); await postRun(id); }; no.onclick = () => el.remove();
    const top = document.querySelector("header.top"); if (top) top.after(el);
  }
  async function connect() {
    n.busy = true; n.msg = ""; redraw();
    try {
      const s = await Runs.status(); n.health = s.health;
      if (s.health === "install") { await Runs.installHealthConnect(); n.msg = "Install or update Health Connect, then come back and tap Connect again."; }
      else if (s.health !== "ready") n.msg = "This phone doesn't support Health Connect.";
      else {
        const ok = s.granted || (await Runs.connect()).granted; n.granted = ok;
        if (ok) { if (!get("runsince", 0)) set("runsince", new Date(new Date().setHours(0, 0, 0, 0)).getTime()); set("runs", true); n.busy = false; await pullRuns(true); }
        else n.msg = "Access wasn't allowed. If no screen opened, go to phone Settings → Health Connect → App permissions → LITEW8 and allow Exercise and Distance.";
      }
    } catch (e) { n.msg = "Couldn't open Health Connect. Try again."; }
    n.busy = false; redraw();
  }

  /* ---------- updates ---------- */
  async function checkUpdates(say) {
    let r = {}, failed = false; try { r = await Updates.check(); n.waiting = r.waiting || ""; } catch (e) { failed = true; }
    try { // a newer build of the app itself
      if (r.shell || say || Date.now() - get("apkcheck", 0) > 12 * 36e5) {
        const rel = await (await fetch("https://api.github.com/repos/litew8app/litew8app.github.io/releases/latest", { cache: "no-store" })).json();
        const no = +String(rel.tag_name || "").replace(/^android-/, ""), a = (rel.assets || []).find(x => x.name === "LITEW8.apk");
        n.newBuild = no > n.build && a ? { no, url: a.browser_download_url } : null; set("apkcheck", Date.now());
        if (n.newBuild && !say && get("apkasked", 0) !== no) { set("apkasked", no); askUpdate(); }
      }
    } catch (e) {}
    if (say) toast(n.newBuild || n.waiting ? "Update ready" : failed ? "Couldn't check. Try again in a few minutes." : "You have the latest version");
    redraw();
  }
  async function install() {
    if (!n.newBuild) return; toast("Downloading the update…");
    try { const r = await Updates.install({ url: n.newBuild.url }); if (r.allow) toast("Allow LITEW8 to install updates, then come back and tap Update again."); }
    catch (e) { toast("Couldn't download the update. Try again."); }
  }
  const panel = (title, text, buttons) => {
    closeHi(); const el = document.createElement("div"); el.id = "lw8hi"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.style.cssText = "position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.7);display:flex;align-items:flex-end;justify-content:center;padding:12px;padding-bottom:calc(12px + env(safe-area-inset-bottom))";
    el.innerHTML = `<div class="card stack" style="width:100%;max-width:440px;border:1px solid var(--line);border-radius:20px;padding:22px 20px;gap:12px"><h2 style="margin:0;font-size:24px">${title}</h2>${text}${buttons}</div>`;
    document.body.appendChild(el); return el;
  };
  function closeHi() { const el = document.getElementById("lw8hi"); if (el) el.remove(); }
  function askUpdate() {
    const el = panel("Update available", `<p class="muted" style="margin:0">There's a new version of the LITEW8 app. Your workouts and photos stay on this phone.</p>`, `<button class="btn" data-y>Update</button><button class="txt" data-n>Later</button>`);
    el.querySelector("[data-y]").onclick = () => { closeHi(); install(); }; el.querySelector("[data-n]").onclick = closeHi;
  }
  function hello() {
    if (get("hello", false) || S.workouts.length || (window.Social && Social._state.user)) return; set("hello", true);
    const el = panel("Welcome to LITEW8", `<p class="muted" style="margin:0">Already using LITEW8 on the web? Sign in with the same account and your workouts, routines and body stats come over by themselves.</p><p class="muted" style="margin:0">Progress photos aren't in your account. To move them, open the web version → Settings → Export with photos set to Include, then Import that file here.</p>`,
      `<button class="btn" data-y>Sign in or create account</button><button class="txt" data-n>Not now</button>`);
    el.querySelector("[data-y]").onclick = () => { closeHi(); if (window.Social && Social.open) Social.open(); }; el.querySelector("[data-n]").onclick = closeHi;
  }

  /* ---------- Settings ---------- */
  const seg = (act, on, label) => `<div class="seg" role="group" aria-label="${label}"><button data-nv="${act}" data-v="1" class="${on ? "on" : ""}">On</button><button data-nv="${act}" data-v="0" class="${on ? "" : "on"}">Off</button></div>`;
  function settingsHTML() {
    const on = runsOn() && n.granted;
    const runs = !on ? `<div class="muted" style="font-size:13px">Runs you record in Strava get added to your log when you open LITEW8. First, in Strava: Settings → Manage Apps and Devices → Health Connect, and turn it on.</div>
        ${n.msg ? `<div class="notice" style="font-size:13px">${esc(n.msg)}</div>` : ""}<button class="btn sm" data-nv="connect" ${n.busy ? "disabled" : ""}>Connect</button>`
      : `<div class="muted" style="font-size:13px">${n.found ? "Connected. New activities are added when you open LITEW8." : "Connected, but nothing from Strava has arrived yet. Check that Health Connect is on inside Strava, then record a short GPS activity."}</div>
        <div class="row between"><div style="font-size:14px">Post them to my feed automatically</div>${seg("runpost", get("runpost", false), "Post runs automatically")}</div>
        ${get("runpost", false) && !shareOn() ? `<div class="muted" style="font-size:13px">This also needs "Share my workouts" turned on above.</div>` : ""}
        <div class="row" style="gap:8px"><button class="btn quiet sm" data-nv="pull">Check now</button>${n.older.length ? `<button class="btn quiet sm" data-nv="older">Add ${n.older.length} earlier</button>` : ""}<button class="txt" data-nv="disconnect">Turn off</button></div>`;
    return `<div class="card stack" style="gap:10px" id="lw8runs"><div class="eyebrow">Strava runs</div>${runs}</div>
      <div class="card stack" style="gap:10px"><div class="eyebrow">App updates</div><div class="muted" style="font-size:13px">${n.newBuild ? "A new version of the app is ready to install. Your data stays on this phone." : n.waiting ? "An update is downloaded. It loads next time you open LITEW8." : "LITEW8 keeps itself up to date."}</div>
      <div class="row" style="gap:8px">${n.newBuild ? `<button class="btn sm" data-nv="install">Update</button>` : n.waiting ? `<button class="btn sm" data-nv="apply">Load it now</button>` : `<button class="btn quiet sm" data-nv="check">Check for updates</button>`}</div></div>`;
  }
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-nv]"); if (!b) return; const a = b.dataset.nv;
    if (a === "connect") connect(); else if (a === "pull") pullRuns(true);
    else if (a === "runpost") { set("runpost", b.dataset.v === "1"); redraw(); }
    else if (a === "older") { b.disabled = true; const rows = await add(n.older); n.older = []; toast(`Added ${rows.length}`); redraw(); }
    else if (a === "disconnect") { set("runs", false); redraw(); }
    else if (a === "check") checkUpdates(true); else if (a === "install") install(); else if (a === "apply") Updates.apply();
  });

  /* ---------- notifications (social.js calls these) ---------- */
  const push = {
    // What the phone allows. Whether this account turned it on is social.js's to know (pushOnKey).
    get state() { return !Social.androidPush || !n.push.known ? "unsupported" : n.push.denied ? "denied" : n.push.allowed ? "allowed" : "off"; },
    async refresh() { try { const s = await Push.status(); n.push = { ...s, known: true }; if (window.Social && Social.repaint) Social.repaint(); if (s.openNotes) notes(); } catch (e) {} },
    async on(ask) { if (ask) { const r = await Push.ask(); await push.refresh(); if (!r.allowed) return null; } return (await Push.token(Social.androidPush)).token; }
  };
  function notes() { const go = k => { if (window.Social && Social.openNotes) Social.openNotes(); else if (k < 40) setTimeout(() => go(k + 1), 250); }; go(0); }
  window.addEventListener("lw8notes", () => { push.refresh(); });

  const theme = light => { try { Bars.setStyle({ style: light ? "LIGHT" : "DARK" }); } catch (e) {} };
  window.Native = { saveFile, share, settingsHTML, push, theme, pullRuns, _n: n };

  /* ---------- start, and coming back to the app ---------- */
  let away = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { away = Date.now(); return; }
    push.refresh(); Push.clear().catch(() => {});
    if (n.waiting && Date.now() - away > 5 * 60000 && !S.edit && !S.layer && !(window.Social && Social._state.open)) { Updates.apply(); return; } // never mid-workout
    pullRuns(); checkUpdates();
  });
  (async () => {
    while (!S.loaded) await new Promise(r => setTimeout(r, 100));
    const r = await Updates.ready(); n.build = r.build; n.rolledBack = r.rolledBack; // this version works
    setTheme(document.documentElement.getAttribute("data-theme") || "auto");
    await push.refresh(); await pullRuns(); checkUpdates(); setTimeout(() => { hello(); if (window.Social && Social.resubscribe) Social.resubscribe(); }, 1500);
  })();
})();
