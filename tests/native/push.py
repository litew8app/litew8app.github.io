"""Android app page with a pretend phone and account: turning notifications on must stick. python3 tests/native/push.py"""
import functools, http.server, threading, sys, os
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(type("H", (http.server.SimpleHTTPRequestHandler,), {"log_message": lambda *a: None}), directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
FAKE = """(()=>{const L=k=>localStorage.getItem(k);window.Capacitor={isNativePlatform:()=>true,Plugins:{Runs:{status:async()=>({health:'ready',granted:false})},Files:{},SystemBars:{setStyle(){}},
Updates:{ready:async()=>({build:9}),check:async()=>({waiting:'',shell:false})},
Push:{status:async()=>({allowed:L('t.allow')==='1',denied:L('t.allow')==='no'}),clear:async()=>{},ask:async()=>{if(L('t.allow')!=='no')localStorage.setItem('t.allow','1');return{allowed:L('t.allow')==='1'}},token:async()=>({token:'tok'+(L('t.tok')||1)})}}};
const real={watchAuth:async cb=>setTimeout(()=>cb({uid:'u1',email:'a@b.c'}),+(L('t.slow')||0)),getProfile:async()=>({name:'Pat',username:'pat'}),savePushSub:async(id,u,s)=>{window.saves=(window.saves||[]).concat(s.fcm)},delPushSub:async id=>{window.dels=(window.dels||[]).concat(id)}};
window.__setrepSocialApi=new Proxy(real,{get:(t,k)=>k in t?t[k]:async()=>/^(get|report|config)/.test(String(k))?null:[]});localStorage.setItem('setrep.socialUsed','1');localStorage.setItem('setrep.hello','true');localStorage.setItem('setrep.apkcheck',String(Date.now()))})()"""
bad = []
def check(n, ok, x=""):
    print(("ok   " if ok else "FAIL ") + n, "" if ok else x); ok or bad.append(n)
with sync_playwright() as p:
    pg = p.chromium.launch().new_page(viewport={"width": 390, "height": 800}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.add_init_script(FAKE)
    def load(): pg.goto(f"http://127.0.0.1:{srv.server_port}/index.html"); pg.wait_for_function("S.loaded&&Social._state.profile"); pg.wait_for_timeout(2300)
    ban = lambda: pg.locator("#soc-pushban").count(); card = lambda: (pg.evaluate("openSettings()"), pg.wait_for_timeout(200), pg.locator('[data-s="pushoff"]').count(), pg.evaluate("S.edit=null;renderSheet()"))[2]
    load(); check("banner offers it first", ban() == 1)
    pg.click('#soc-pushban [data-s="pushon"]'); pg.wait_for_timeout(600)
    check("banner goes away once it's on", ban() == 0); check("Settings shows Turn off", card() == 1); check("address saved", pg.evaluate("window.saves") == ["tok1"])
    load(); check("still on after reopening", ban() == 0 and card() == 1)
    pg.evaluate("localStorage.setItem('t.slow','2500')"); load(); check("still on when sign-in is slow", ban() == 0 and card() == 1)
    pg.evaluate("localStorage.setItem('t.tok','2');localStorage.setItem('t.slow','0')"); load(); check("a new address is picked up, the old one removed", pg.evaluate("window.saves") == ["tok2"] and len(pg.evaluate("window.dels||[]")) == 1, str(pg.evaluate("[window.saves,window.dels]")))
    pg.evaluate("openSettings()"); pg.wait_for_timeout(200); pg.click('[data-s="pushoff"]'); pg.wait_for_timeout(500); check("Turn off works", card() == 0)
    pg.evaluate("localStorage.setItem('t.allow','no')"); load(); check("blocked in phone settings: no banner", ban() == 0); check("no page errors", not errs, str(errs))
print(len(bad), "failed"); sys.exit(bool(bad))
