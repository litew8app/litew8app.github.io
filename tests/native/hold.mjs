// Presses and holds exercises on a real Android system (adb touch, not simulated in the page) and reports what the page saw.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const P = "com.shanedwyer.workoutlog", VARIANTS = process.env.VARIANTS ? JSON.parse(process.env.VARIANTS) : { "as shipped": "" };
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 5e7, timeout: 90000 }), sh = c => { try { return adb("shell", c); } catch (e) { return String(e.stdout || ""); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)); mkdirSync("shots", { recursive: true });
const shot = n => writeFileSync(`shots/${n}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 5e7, timeout: 30000 }));
async function js(expr, ms = 20000) {
  const pid = sh(`pidof ${P}`).trim(); adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${pid}`);
  const t = (await (await fetch("http://127.0.0.1:9333/json")).json()).find(x => x.type === "page");
  return new Promise((ok, no) => { const ws = new WebSocket(t.webSocketDebuggerUrl); const tm = setTimeout(() => { ws.close(); no(new Error("no answer: " + expr)); }, ms);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } }));
    ws.onerror = () => no(new Error("socket")); ws.onmessage = m => { clearTimeout(tm); const r = JSON.parse(m.data).result; ws.close(); r.exceptionDetails ? no(new Error(JSON.stringify(r.exceptionDetails).slice(0, 600))) : ok(r.result.value); }; });
}
let bad = 0;
try {
  adb("wait-for-device"); await sleep(5000); sh("wm size 1080x2340"); sh("wm density 420"); await sleep(3000); adb("install", "-r", "check.apk"); sh(`am start -W -n ${P}/.MainActivity`);
  for (let i = 0; i < 60; i++) { try { if (await js("typeof S!=='undefined'&&S.loaded&&!!window.Native&&Native._n.build>0")) break; } catch (e) {} await sleep(1000); }
  await sleep(4000); sh("input keyevent 4"); await sleep(1500); sh(`am start -n ${P}/.MainActivity`); await sleep(1500);
  console.log(await js("navigator.userAgent+' dpr '+devicePixelRatio+' '+innerWidth+'x'+innerHeight+' '+APP_VERSION"));
  await js(`(()=>{window.__l=[];const t0=()=>Math.round(performance.now()-window.__t);
    for(const t of ['touchstart','touchmove','touchend','touchcancel','pointercancel','contextmenu','selectstart','selectionchange','dragstart','scroll','blur','resize'])window.addEventListener(t,e=>{if(t==='touchstart'){window.__t=performance.now();const p=e.touches[0];window.__p=[p.clientX,p.clientY]}const s=t+(e.target&&e.target.className&&typeof e.target.className==='string'?'.'+e.target.className.split(' ')[0]:'');const last=__l[__l.length-1];if(last&&last[1]===s)last[2]=(last[2]||1)+1;else __l.push([t0(),s])},{capture:true,passive:true});
    new MutationObserver(()=>{const on=!!document.querySelector('.mving');if(on!==window.__on){window.__on=on;if(on)window.__lifted=1;__l.push([t0(),on?'LIFT':'UNLIFT'])}}).observe(document.getElementById('sheet'),{subtree:true,childList:true,attributes:true,attributeFilter:['class']})})()`);
  await js("document.getElementById('lw8hi')?.remove()"); 
  // where the page sits on the screen
  await js("window.__t=performance.now()"); const d = await js("devicePixelRatio"); sh("input tap 300 700"); await sleep(500); const p0 = await js("__p"); const ox = 300 - p0[0] * d, oy = 700 - p0[1] * d; console.log("page offset", ox, oy); await js("S.edit=null;S.layer=null;renderLayer();renderSheet()");
  const go = (a, x, y) => sh(`input motionevent ${a} ${Math.round(x)} ${Math.round(y)}`);
  let n = 0;
  for (const [name, css] of Object.entries(VARIANTS)) for (const c of [["name", ".ex-name"], ["thumb", ".xt"], ["last", ".last"], ["coach", ".coach"], ["set header", ".sets .hd"], ["typing", ".ex-name"], ["shaky", ".coach"]]) {
    await js(`(()=>{document.getElementById('vv')?.remove();const s=document.createElement('style');s.id='vv';s.textContent=${JSON.stringify(css)};document.head.append(s);
      const l=LIB.filter(e=>!e.cardio).slice(0,5).map(e=>e.id);S.edit={kind:'workout',id:'t1',w:{name:'P',date:'2026-12-28',created:1,items:l.map(ex=>({ex,sets:[{w:100,r:8},{w:'',r:''}]}))},stage:null};renderSheet();window.__want=[l[1],l[0]].join();window.__lifted=0;window.__on=false})()`);
    await sleep(400);
    if (c[0] === "typing") { const b = await js("(()=>{const r=document.querySelector('#s-0-1-w').getBoundingClientRect();return [r.left+20,r.top+r.height/2]})()"); sh(`input tap ${Math.round(b[0] * d + ox)} ${Math.round(b[1] * d + oy)}`); await sleep(1500); sh("input text 95"); await sleep(500); }
    const b = await js(`(()=>{const r=document.querySelector('#sheet .ex[data-mv="0"] ${c[1]}').getBoundingClientRect();return [r.left+15,r.top+r.height/2]})()`);
    const x = b[0] * d + ox, y = b[1] * d + oy; await js("window.__l.length=0;1");
    go("DOWN", x, y); if (c[0] === "shaky") for (let i = 0; i < 4; i++) go("MOVE", x + (i % 2 ? 4 : -4), y + (i % 2 ? 3 : -3)); await sleep(1100); if (n < 40) shot(`${++n}`);
    for (let i = 1; i <= 8; i++) go("MOVE", x, y + i * 11 * d); await sleep(200); go("UP", x, y + 88 * d); await sleep(400);
    const r = await js("JSON.stringify({ok:!!window.__lifted&&S.edit.w.items.slice(0,2).map(i=>i.ex).join()===__want,lay:!!S.layer,sel:String(getSelection()),l:__l})"); const o = JSON.parse(r); if (!o.ok) bad++;
    console.log(`${o.ok ? "ok  " : "FAIL"} ${name} / ${c[0]} ${JSON.stringify(o)}`); await js("S.layer=null;renderLayer();getSelection().removeAllRanges();1");
  }
} catch (e) { console.log("FAILED: " + e.stack); bad++; }
console.log("bad: " + bad); process.exit(process.env.STRICT && bad ? 1 : 0);
