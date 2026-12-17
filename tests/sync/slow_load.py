"""A phone that takes 9 seconds to read its saved workouts must not tell the cloud they were deleted.
python3 tests/sync/slow_load.py [folder to test]"""
import json, threading, http.server, functools, sys, os
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", ".."))
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
sent = []
JS = """(()=>{const real={watchAuth:async cb=>cb({uid:'u1'}),getProfile:async()=>({name:'P',username:'p'}),backupWrite:async(u,o)=>window.pyW(JSON.stringify(o.map(x=>[x.k,!!x.del])))};
window.__setrepSocialApi=new Proxy(real,{get:(t,k)=>k in t?t[k]:async()=>/^(get|report)/.test(String(k))?null:[]});localStorage.setItem('setrep.socialUsed','1');localStorage.setItem('setrep.welcomeSeen',String(Date.now()));})()"""
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(service_workers="block"); c.expose_function("pyW", lambda o: sent.append(json.loads(o))); c.add_init_script(JS)
    SLOW = "async function all(st){if(st==='workouts'&&localStorage.getItem('slow'))await new Promise(r=>setTimeout(r,9000));"
    def page(route):
        html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read(); assert html.count("async function all(st){") == 1
        route.fulfill(body=html.replace("async function all(st){", SLOW), content_type="text/html; charset=utf-8")
    c.route("**/index.html", page)
    pg = c.new_page(); pg.goto(f"http://127.0.0.1:{srv.server_port}/index.html"); pg.wait_for_timeout(2500)
    pg.evaluate("()=>Promise.all(['w1','w2'].map(i=>S.wcol.doc(i).set({name:'x',date:'2026-12-01',created:1,items:[{ex:'bench',sets:[{w:1,r:1}]}]})))"); pg.wait_for_timeout(6500)
    first = [k for o in sent for k, d in o if not d]; sent.clear(); pg.evaluate("()=>localStorage.setItem('slow','1')"); pg.reload(); pg.wait_for_timeout(16000)
    gone = sorted({k for o in sent for k, d in o if d})
    n = pg.evaluate("()=>S.workouts.length"); print("uploaded first:", first, "| deletes sent while loading slowly:", gone, "| workouts on screen:", n); sys.exit(bool(gone) or n != 2)
