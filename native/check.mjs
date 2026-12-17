// Runs on GitHub's Android emulator and uses the app like a person would. Any failure stops the release.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, cpSync } from "node:fs";
const P = "com.shanedwyer.workoutlog", WEB = "/tmp/srv";
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 5e7, timeout: 90000 }), sh = c => { try { return adb("shell", c); } catch (e) { return String(e.stdout || ""); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync("shots", { recursive: true });
const shot = n => writeFileSync(`shots/${n}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 5e7, timeout: 30000 }));
async function js(expr, ms = 20000) { // run something in the app's page
  const pid = sh(`pidof ${P}`).trim(); adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
  const t = (await (await fetch("http://127.0.0.1:9333/json")).json()).find(x => x.type === "page");
  return new Promise((ok, no) => { const ws = new WebSocket(t.webSocketDebuggerUrl); const tm = setTimeout(() => { ws.close(); no(new Error("no answer: " + expr)); }, ms);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } }));
    ws.onerror = () => no(new Error("debug socket failed"));
    ws.onmessage = m => { clearTimeout(tm); const r = JSON.parse(m.data).result; ws.close(); r.exceptionDetails ? no(new Error(JSON.stringify(r.exceptionDetails).slice(0, 600))) : ok(r.result.value); }; });
}
async function until(what, expr, secs = 40) { let last; for (let i = 0; i < secs; i++) { try { last = await js(expr); if (last) { console.log("ok   " + what); return last; } } catch (e) { last = e.message; } await sleep(1000); } throw new Error(`${what} (last: ${JSON.stringify(last)})`); }
const start = async () => { sh(`am force-stop ${P}`); await sleep(500); sh(`am start -W -n ${P}/.MainActivity`); await sleep(4000); };
const READY = "typeof S!=='undefined'&&S.loaded&&!!window.Native&&Native._n.build>0";
const front = () => sh("dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity'").includes(P);
const back = async () => { sh("input keyevent 4"); await sleep(1200); };
setTimeout(() => { console.log("::error::took too long"); process.exit(1); }, 14 * 60000).unref();
const srv = spawn("python3", ["-m", "http.server", "8123", "--directory", WEB], { stdio: "ignore" });
try {
  adb("wait-for-device"); await sleep(5000); adb("install", "-r", "check.apk"); console.log("ok   installed");
  for (const x of ["READ_EXERCISE", "READ_DISTANCE", "WRITE_EXERCISE", "WRITE_DISTANCE"]) adb("shell", "pm", "grant", P, "android.permission.health." + x);
  sh(`pm grant ${P} android.permission.POST_NOTIFICATIONS`);
  sh(`am start -W -n ${P}/.SeedActivity`); await sleep(12000);
  if (!/SEED.*added/.test(adb("logcat", "-d", "-s", "SEED"))) throw new Error("couldn't add the pretend run");
  await start(); await until("app starts", READY, 60);
  await until("first-open welcome, no Home Screen card", "!!document.getElementById('lw8hi')&&!document.getElementById('welcome')"); shot("1-welcome");
  await back(); await until("Back closes the welcome", "!document.getElementById('lw8hi')");
  await js("S.wcol.doc('keepme').set({name:'Push',date:ymd(new Date()),created:1,items:[{ex:'bench',sets:[{w:100,r:8}]}]})");
  // runs
  console.log("     Health Connect says " + await js("Capacitor.Plugins.Runs.list().then(JSON.stringify)"));
  await js(`window.__lw8RunSource='${P}';openSettings()`); await until("Settings has the Strava card", "!!document.querySelector('#lw8runs [data-nv=connect]')");
  await js("document.getElementById('lw8runs').scrollIntoView();document.querySelector('[data-nv=connect]').click()");
  const run = await until("run added to the log", "(()=>{const w=S.workouts.find(x=>x.id.startsWith('hc'));return w&&JSON.stringify(w)})()"); console.log("     " + run);
  const w = JSON.parse(run); if (w.items[0].ex !== "cd_run" || w.items[0].sets[0].d !== 3.11 || w.items[0].sets[0].t !== 25 || !w.np) throw new Error("run has the wrong numbers");
  await sleep(1500); shot("2-settings");
  await js("Native.pullRuns()"); await js("Native.pullRuns()"); if (await js("S.workouts.length") !== 2) throw new Error("run added twice"); console.log("ok   run isn't added twice");
  // Back button
  await back(); await until("Back closes Settings", "!S.edit"); await js("openWorkout(S.workouts.find(x=>x.id.startsWith('hc')).id)"); await sleep(1200); shot("3-run"); await back(); await until("Back closes a workout", "!S.edit");
  await js("S.tab='feed';render()"); await back(); await until("Back goes to Week", "S.tab==='week'"); if (!front()) throw new Error("app left too early");
  await back(); if (front()) throw new Error("Back didn't leave the app"); console.log("ok   Back leaves the app when nothing is open");
  sh(`am start -n ${P}/.MainActivity`); await sleep(2500);
  // files
  await js("Native.saveFile(new Blob([new Uint8Array(4e6)],{type:'application/json'}),'litew8-check.json')"); const size = sh("stat -c %s /sdcard/Download/litew8-check.json").trim(); if (size !== "4000000") throw new Error("saved file is wrong: " + size); console.log("ok   saves to Downloads");
  await js("(async()=>{S.expPhotos=false;openSettings();document.querySelector('[data-act=export]').click()})()"); await sleep(4000); if (!/litew8-backup/.test(sh("ls /sdcard/Download"))) throw new Error("backup export missing"); console.log("ok   backup export");
  await js("S.edit=null;renderSheet();shareFile(new Blob(['x'],{type:'text/plain'}),'a.txt','t')"); await sleep(3000); if (!/[Cc]hooser|[Rr]esolver/.test(sh("dumpsys activity activities | grep -E 'ResumedActivity'"))) throw new Error("share menu didn't open"); console.log("ok   share menu"); await back();
  if (!front()) { sh(`am start -n ${P}/.MainActivity`); await sleep(2000); }
  // photo tools and Firebase files load from inside the app
  const load = await js("Promise.all(['vendor/mediapipe-pose/pose_solution_simd_wasm_bin.wasm','vendor/firebase-13.4.0/firebase.js','exercises/bench/0.jpg','emoji-data.js'].map(async f=>{const r=await fetch(f);return r.status+' '+(await r.arrayBuffer()).byteLength}))"); if (!load.every(x => x.startsWith("200 ") && !x.endsWith(" 0"))) throw new Error("files missing: " + load); console.log("ok   bundled files: " + load);
  console.log("     notification sign-up: " + await js("Native.push.on(false).then(t=>t?'got an address ('+t.length+' characters)':'none').catch(e=>'failed: '+(e.message||e))", 40000)); // needs Google's servers, so only reported
  // notification: shown, and tapping it opens the bell
  await js("Capacitor.Plugins.Push.test({body:'Sam commented on your workout'})"); await sleep(1500); if (!/Sam commented/.test(sh("dumpsys notification --noredact"))) throw new Error("notification not shown"); sh("cmd statusbar expand-notifications"); await sleep(2000); shot("4-notification"); sh("cmd statusbar collapse"); console.log("ok   notification shows");
  // updates
  const want = JSON.parse(readFileSync(WEB + "/app-files.json")).v;
  await js("Capacitor.Plugins.Updates.check().then(r=>r.waiting)", 60000); await start(); await until("updated by itself to " + want, `${READY}&&APP_VERSION==='9-check'`, 60);
  if (await js("S.workouts.length") !== 2) throw new Error("workouts lost in the update"); console.log("ok   workouts still there after the update");
  // broken update
  const list = JSON.parse(readFileSync(WEB + "/app-files.json")); writeFileSync(WEB + "/index.html", "oops"); const { createHash } = await import("node:crypto");
  list.v = "broken"; list.t++; list.files["index.html"] = createHash("sha256").update("oops").digest("hex"); writeFileSync(WEB + "/app-files.json", JSON.stringify(list));
  const r = await js("Capacitor.Plugins.Updates.check().then(r=>r.waiting)", 60000); if (r !== "broken") throw new Error("broken one wasn't picked up: " + r);
  await start(); if (await js("document.body.innerText.trim()") !== "oops") throw new Error("broken one wasn't tried"); await start(); await start();
  await until("recovers from a broken update", `${READY}&&APP_VERSION==='9-check'&&S.workouts.length===2`, 60);
  // installing the app again over itself keeps everything
  adb("install", "-r", "check.apk"); await start(); await until("installing over the top keeps the data", `${READY}&&S.workouts.length===2&&APP_VERSION!=='9-check'`, 60); await sleep(1500); shot("5-week");
  console.log("ALL PASSED");
} catch (e) {
  console.log("FAILED: " + e.message); try { shot("fail"); } catch (x) {} let lc = ""; try { lc = adb("logcat", "-d"); } catch (x) {} console.log(lc.split("\n").filter(l => /Capacitor|AndroidRuntime|FATAL|SEED/.test(l) && !/hidden/.test(l)).slice(-60).join("\n"));
  console.log("::error::" + e.message); process.exitCode = 1;
} finally { srv.kill(); const { readdirSync } = await import("node:fs"); for (const f of readdirSync("shots")) console.log("IMG " + f + "\n" + readFileSync("shots/" + f).toString("base64")); }
process.exit(process.exitCode || 0);
