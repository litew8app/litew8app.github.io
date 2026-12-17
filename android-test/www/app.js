"use strict";
const VERSION = "2026-12-17.1";
const $ = id => document.getElementById(id);
const C = window.Capacitor;
const plug = name => C && C.Plugins && C.Plugins[name] || (C && C.registerPlugin ? C.registerPlugin(name) : null);
const Runs = plug("Runs"), Updates = plug("Updates");
$("ver").textContent = VERSION;

const APPS = { "com.strava": "Strava", "com.garmin.android.apps.connectmobile": "Garmin", "com.sec.android.app.shealth": "Samsung Health",
  "com.google.android.apps.fitness": "Google Fit", "com.fitbit.FitbitMobile": "Google Health" };
const clock = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, "0");
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + x : m + ":" + x; };

function row(r) {
  const el = document.createElement("div"); el.className = "row";
  const a = document.createElement("strong"), b = document.createElement("span");
  const type = (r.type || "workout").replace(/_/g, " ");
  a.textContent = r.title || type[0].toUpperCase() + type.slice(1);
  const mi = r.meters / 1609.344, sec = r.activeSec || r.elapsedSec, parts = [];
  parts.push(new Date(r.start).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }));
  parts.push(mi > 0 ? mi.toFixed(2) + " mi" : "no distance");
  parts.push(clock(sec));
  if (mi > 0.05) parts.push(clock(sec / mi) + " /mi");
  parts.push("from " + (APPS[r.app] || r.app));
  b.textContent = parts.join(" · ");
  el.append(a, b); return el;
}

async function loadRuns() {
  for (const id of ["connect", "install", "reload"]) $(id).hidden = true;
  const msg = (t, c) => { $("hmsg").textContent = t; $("hmsg").className = c || ""; };
  try {
    const s = await Runs.status();
    if (s.health === "unsupported") return msg("This phone doesn't support Health Connect.", "bad");
    if (s.health === "install") { $("install").hidden = $("reload").hidden = false; return msg("Health Connect needs to be installed or updated first.", "bad"); }
    if (!s.granted) { $("connect").hidden = false; return msg("Allow LITEW8 Test to read your exercise and distance."); }
    const items = (await Runs.list()).items || [];
    const n = items.filter(r => r.app === "com.strava").length;
    $("list").replaceChildren(...items.map(row));
    $("reload").hidden = false;
    if (n) msg("It works. Found " + n + " Strava " + (n === 1 ? "activity" : "activities") + " from the last 30 days.", "ok");
    else msg((items.length ? "Found workouts, but none from Strava. " : "No workouts found yet. ") +
      "In Strava, open Settings → Manage Apps and Devices → Health Connect and turn it on. Then record a short GPS walk or run.", "bad");
  } catch (e) { $("reload").hidden = false; msg("Couldn't read workouts: " + (e.message || e), "bad"); }
}

async function checkUpdate() {
  $("ucheck").disabled = true;
  try {
    const w = (await Updates.check({ current: VERSION })).waiting;
    $("umsg").textContent = w ? "Version " + w + " is downloaded. It loads next time you open the app, or restart now." : "You have the latest version.";
    $("umsg").className = w ? "ok" : "";
    $("restart").hidden = !w;
  } catch (e) { $("umsg").textContent = "Couldn't check for updates: " + (e.message || e); $("umsg").className = "bad"; }
  $("ucheck").disabled = false;
}

$("connect").onclick = async () => { try { const r = await Runs.connect(); await loadRuns();
  if (!r.granted) $("hmsg").textContent = "Access wasn't allowed. If nothing opened, go to phone Settings → Health Connect → App permissions → LITEW8 Test."; }
  catch (e) { $("hmsg").textContent = "Couldn't ask for access: " + (e.message || e); } };
$("install").onclick = () => Runs.installHealthConnect().catch(() => {});
$("reload").onclick = loadRuns;
$("ucheck").onclick = checkUpdate;
$("restart").onclick = () => Updates.restart();
document.addEventListener("visibilitychange", () => { if (!document.hidden && Runs) loadRuns(); });

(async () => {
  if (!Runs || !Updates) { $("hmsg").textContent = $("umsg").textContent = "This page only works inside the LITEW8 Test app."; return; }
  const r = await Updates.ready(); // tells the app this version works
  $("shell").textContent = " · app " + r.shell;
  loadRuns();
  await checkUpdate();
  if (r.rolledBack) $("umsg").textContent += " (A newer version didn't load, so this is the last one that worked.)";
})();
