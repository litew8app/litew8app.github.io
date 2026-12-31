"""Press and hold an exercise to move it (real touch input). Run: python3 tests/reorder.py [folder for screenshots]"""
import threading, http.server, functools, sys, os
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = sys.argv[1] if len(sys.argv) > 1 else None
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []
def check(name, ok, extra=""):
    print(("ok   " if ok else "FAIL ") + name, "" if ok else extra)
    if not ok: fails.append(name)
EX = ["bench", "squat", "deadlift", "ohp", "cd_run", "curl"]
with sync_playwright() as p:
    br = p.chromium.launch(); c = br.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, service_workers="block")
    c.add_init_script("localStorage.setItem('setrep.welcomeSeen',String(Date.now()))")
    pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_port}/index.html"); pg.wait_for_function("()=>S.loaded")
    ids = pg.evaluate("ex=>{const l=LIB.filter(e=>!e.cardio).slice(0,5).map(e=>e.id);l.splice(3,0,'cd_run');return l}", EX)
    def workout(): 
        pg.evaluate("ids=>{S.edit={kind:'workout',id:'t1',w:{name:'Push',date:'2026-12-28',created:1,items:ids.map((ex,i)=>({ex,sets:ex==='cd_run'?[{d:'',t:''}]:[{w:100+i,r:8},{w:'',r:''},{w:'',r:''}]}))}};renderSheet()}", ids); pg.wait_for_timeout(100)
    order = lambda: pg.evaluate("()=>(S.edit.w||S.edit.r).items.map(i=>i.ex)")
    cdp = c.new_cdp_session(pg)
    def touch(t, x=None, y=None): cdp.send("Input.dispatchTouchEvent", {"type": t, "touchPoints": [] if x is None else [{"x": x, "y": y}]})
    def at(i, sel=".ex-name"): b = pg.locator(f'#sheet .ex[data-mv="{i}"] {sel}').first.bounding_box(); return b["x"] + 20, b["y"] + b["height"] / 2
    def slide(x, y0, y1, n=12):
        for k in range(1, n + 1): touch("touchMove", x, y0 + (y1 - y0) * k / n); pg.wait_for_timeout(16)
    def moved(a, b): l = list(ids); l.insert(b, l.pop(a)); return l
    workout(); check("no arrows left, hint shown", pg.locator('[aria-label="Move up"]').count() == 0 and pg.get_by_text("Press and hold an exercise").count() == 1)
    if OUT: pg.screenshot(path=OUT + "/1.png")
    x, y = at(0); touch("touchStart", x, y); pg.wait_for_timeout(500); h = pg.locator('#sheet .ex[data-mv="0"]').bounding_box()
    check("held card sits under the finger", h["y"] <= y <= h["y"] + h["height"], str(h)); slide(x, y, y + h["height"] * 2.1); pg.wait_for_timeout(250)
    if OUT: pg.screenshot(path=OUT + "/2.png")
    touch("touchEnd"); pg.wait_for_timeout(150); check("drag first down two", order() == moved(0, 2), str(order()))
    check("history sheet did not open", pg.evaluate("()=>!S.layer")); check("numbers moved along", pg.evaluate("()=>S.edit.w.items[2].sets[0].w") == 100)
    check("hint gone after first move", pg.get_by_text("Press and hold an exercise").count() == 0)
    if OUT: pg.screenshot(path=OUT + "/3.png")
    pg.wait_for_timeout(1300); check("saved", pg.evaluate("()=>(S.workouts.find(w=>w.id===S.edit.id)||{items:[]}).items.map(i=>i.ex)") == order())
    workout(); pg.evaluate("()=>{document.querySelector('#sheet .sh-b').scrollTop=99999}"); pg.wait_for_timeout(100)
    x, y = at(5); touch("touchStart", x, y); pg.wait_for_timeout(500); h = pg.locator('#sheet .ex[data-mv="5"]').bounding_box(); check("last card under the finger", h["y"] <= y <= h["y"] + h["height"], f"{h} {y}")
    slide(x, y, 75); pg.wait_for_timeout(1500); touch("touchEnd"); pg.wait_for_timeout(150); check("drag last to the top", order() == moved(5, 0), str(order()))
    workout(); x, y = at(1); touch("touchStart", x, y); pg.wait_for_timeout(600); touch("touchEnd"); pg.wait_for_timeout(100); check("hold and let go changes nothing", order() == ids and pg.evaluate("()=>!S.layer&&!document.querySelector('.mving')"))
    x, y = at(1); touch("touchStart", x, y); slide(x, y, y - 200); pg.wait_for_timeout(500); touch("touchEnd"); pg.wait_for_timeout(200)
    check("a normal swipe scrolls", order() == ids and pg.evaluate("()=>document.querySelector('#sheet .sh-b').scrollTop") > 80)
    workout(); x, y = at(0, "input"); touch("touchStart", x, y); pg.wait_for_timeout(500); check("holding a number box doesn't lift", pg.locator(".mving").count() == 0); touch("touchEnd")
    workout(); x, y = at(1); touch("touchStart", x, y); pg.wait_for_timeout(500); slide(x, y, y + 150); touch("touchCancel"); check("interrupted: nothing changes", order() == ids and pg.locator(".mving").count() == 0)
    pg.locator('#sheet .ex[data-mv="0"] .ex-name').tap(); check("a tap still opens history", pg.evaluate("()=>!!S.layer")); pg.evaluate("()=>{S.layer=null;renderLayer()}")
    pg.evaluate("ids=>{S.edit={kind:'routine',r:{id:'r1',name:'Push',items:ids.map(ex=>({ex,sets:3}))}};renderSheet()}", ids); pg.wait_for_timeout(100)
    x, y = at(2, "strong"); touch("touchStart", x, y); pg.wait_for_timeout(500); slide(x, y, y - 60)
    pg.wait_for_timeout(250)
    if OUT: pg.screenshot(path=OUT + "/4.png")
    touch("touchEnd"); pg.wait_for_timeout(100); check("routine: drag up one", order() == moved(2, 1), str(order()))
    d = br.new_context(viewport={"width": 1100, "height": 800}, service_workers="block"); d.add_init_script("localStorage.setItem('setrep.welcomeSeen',String(Date.now()))")
    pg = d.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.goto(f"http://127.0.0.1:{srv.server_port}/index.html"); pg.wait_for_function("()=>S.loaded"); workout()
    x, y = at(0); pg.mouse.move(x, y); pg.mouse.down(); pg.wait_for_timeout(500); pg.mouse.move(x, y + 90, steps=8); pg.wait_for_timeout(100); pg.mouse.up(); pg.wait_for_timeout(100)
    check("mouse drag on a computer", order() == moved(0, 1) and pg.evaluate("()=>!S.layer"), str(order()))
    check("no page errors", not errs, str(errs)); br.close()
print("\nFAILED: " + ", ".join(fails) if fails else "\nall good"); sys.exit(bool(fails))
