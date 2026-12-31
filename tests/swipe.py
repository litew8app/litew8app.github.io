"""Swipe your own workout to see the last one like it (real touch input). Run: python3 tests/swipe.py [folder for screenshots]"""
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
# Pretend account: sharing on, one friend; the feed is this phone's own workouts plus one of the friend's.
FAKE = """(() => { const sh={}; window.__sh=sh; const none = async () => [];
 const real = { watchAuth: async cb => cb({uid:'u1',email:'a@b.c'}), getProfile: async () => ({name:'Pat',username:'pat'}), sharedIds: none, shareWrite: async (u,ops) => ops.forEach(o => { o.del ? delete sh[o.k] : sh[o.k] = o.v; }),
  friendWorkouts: async u => u==='u1' ? Object.entries(sh).map(([id,v])=>({id,...v})) : [{id:'fr1',date:day(0),created:5,name:'Chest/Tri',units:'lb',items:[{ex:'bench',name:'Bench',sets:[{w:100,r:5}]}]}] };
 window.day = n => { const d=new Date(Date.now()-n*864e5); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0') };
 window.__setrepSocialApi = new Proxy(real, { get: (t,k) => k in t ? t[k] : async () => (/^(get|report|unnote|note|avatar|config)/.test(String(k)) ? null : []) });
 localStorage.setItem('setrep.socialUsed','1'); localStorage.setItem('setrep.welcomeSeen',String(Date.now())); localStorage.setItem('setrep.shon:u1','true');
})()"""
SEED = """async () => { const pick=(m,n)=>LIB.filter(e=>!e.cardio&&!isAssist(e.id)&&(e.p||[]).length===1&&e.p[0]===m).slice(0,n).map(e=>e.id);
 const C=pick('chest',3),T=pick('triceps',2),B=pick('lats',3),I=pick('biceps',2);
 const mk=(date,name,exs,w,x={})=>({name,date,created:Date.parse(date),...x,items:exs.map((ex,i)=>({ex,sets:[1,2,3].map(()=>({w:w+i*5,r:8}))}))});
 const put=(id,w)=>S.wcol.doc(id).set(w);
 await put('ct1',mk(day(14),'Chest/Tri',[...C,...T],100)); await put('bb1',mk(day(10),'Back/Bi',[...B,...I],90));
 await put('ct2',mk(day(7),'chest & tri',[...C,...T],105)); await put('odd',mk(day(5),'Workout',[...C.slice(0,2),...T],70));
 await put('bb2',mk(day(3),'Back/Bi',[...B,...I],95)); await put('ct3',mk(day(0),'Chest/Tri',[...C,...T],110));
 await put('leg',mk(day(1),'Legs',pick('quads',3),200));
 await put('r1',{name:'Morning Run',date:day(6),created:1,items:[{ex:'cd_run',sets:[{w:null,r:null,d:3,t:27}]}]});
 await put('r2',{name:'Evening Run',date:day(2),created:1,items:[{ex:'cd_run',sets:[{w:null,r:null,d:3.1,t:26}]}]}); }"""
with sync_playwright() as p:
    br = p.chromium.launch(); c = br.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, service_workers="block")
    c.add_init_script(FAKE); pg = c.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(f"http://127.0.0.1:{srv.server_port}/index.html"); pg.wait_for_function("()=>S.loaded"); pg.evaluate(SEED); pg.wait_for_function("()=>S.workouts.length===9")
    chain = lambda id: pg.evaluate("id=>eqChain(S.workouts.find(w=>w.id===id)).list.map(w=>w.id)", id)
    check("same split matches, even with another name or none", chain("ct3") == ["ct1", "ct2", "odd", "ct3"], str(chain("ct3")))
    check("other splits don't", chain("bb2") == ["bb1", "bb2"] and chain("leg") == ["leg"], str((chain("bb2"), chain("leg"))))
    check("runs match runs", chain("r2") == ["r1", "r2"], str(chain("r2")))
    check("two different saved routines stay apart", pg.evaluate("""()=>{const old=S.profile.routines;S.profile.routines=[{id:'a',name:'Push A',items:[]},{id:'b',name:'Push B',items:[]}];
      const w=S.workouts.find(x=>x.id==='ct3'),m=exMap(),i=(n,r)=>eqInfo({...w,name:n,rid:r},m);const o=[eqSame(i('Push A','a'),i('Push B','b')),eqSame(i('Push A','a'),i('Renamed','a'))];S.profile.routines=old;return o}""") == [False, True])
    check("a workout just started (no reps yet) still finds last time", pg.evaluate("()=>{const w=JSON.parse(JSON.stringify(S.workouts.find(x=>x.id==='ct3')));w.id='new';w.created=Date.now()+1e9;w.items.forEach(i=>i.sets.forEach(s=>{s.w='';s.r=''}));const c=eqChain(w);return c.list[c.i-1].id}") == "ct3")
    cdp = c.new_cdp_session(pg)
    def touch(t, x=None, y=None): cdp.send("Input.dispatchTouchEvent", {"type": t, "touchPoints": [] if x is None else [{"x": x, "y": y}]})
    def swipe(x0, y0, x1, y1=None, shot=None):
        y1 = y0 if y1 is None else y1; touch("touchStart", x0, y0)
        for k in range(1, 11): touch("touchMove", x0 + (x1 - x0) * k / 10, y0 + (y1 - y0) * k / 10); pg.wait_for_timeout(16)
        if shot and OUT: pg.screenshot(path=f"{OUT}/{shot}.png")
        touch("touchEnd"); pg.wait_for_timeout(550)
    def shot(n):
        if OUT: pg.screenshot(path=f"{OUT}/{n}.png")
    # ---- feed
    pg.wait_for_function("()=>Object.keys(window.__sh).length===9", timeout=20000)  # what this phone really shares
    pg.evaluate("()=>{Social._state.friends=[{uid:'u2',name:'Bea',username:'bea'}]}"); pg.locator('#tabs [data-t="feed"]').tap(); pg.wait_for_timeout(600)
    pg.evaluate("()=>{Social._state.friends=[{uid:'u2',name:'Bea',username:'bea'}]}"); pg.locator('[data-s="refreshfeed"]').tap(); pg.wait_for_timeout(600)
    post = pg.locator('[data-post="u1/ct3"]'); post.scroll_into_view_if_needed(); post.evaluate("e=>window.scrollBy(0,e.getBoundingClientRect().top-80)"); pg.wait_for_timeout(150); shot("feed-1")
    seen = lambda: pg.evaluate("()=>S.fswp.ct3||'home'")
    def mid(): b = pg.locator('[data-swp="ct3"]').bounding_box(); return max(b["y"], 90) + 60
    swipe(110, mid(), 310, shot="feed-drag"); check("feed: swipe right = last chest/tri day", seen() == "odd", seen()); shot("feed-2")
    check("feed: it's drawn as the card", post.locator(".lwc").count() == 1)
    swipe(110, mid(), 310); check("feed: again = the one before", seen() == "ct2", seen()); swipe(110, mid(), 310); swipe(110, mid(), 310); check("feed: stops at the first", seen() == "ct1", seen())
    for _ in range(3): swipe(310, mid(), 110)
    check("feed: swipe left comes back to today", seen() == "home", seen())
    y0 = pg.evaluate("()=>scrollY"); swipe(200, 600, 215, 300); check("feed: up/down still scrolls", seen() == "home" and pg.evaluate("()=>scrollY") > y0 + 80)
    check("feed: friends' posts don't swipe", pg.locator('[data-post="u2/fr1"]').count() == 1 and pg.locator('[data-post="u2/fr1"] [data-swp]').count() == 0)
    pg.locator('[data-post="u1/r2"] .swpbar button').first.tap(); pg.wait_for_timeout(500); check("feed: tapping the date works too (run)", pg.evaluate("()=>S.fswp.r2") == "r1"); pg.locator('[data-post="u1/r2"]').scroll_into_view_if_needed(); shot("feed-run")
    # ---- log
    before = pg.evaluate("()=>JSON.stringify(S.workouts)")
    pg.locator('#tabs [data-t="log"]').tap(); pg.locator('[data-act="openw"][data-id="ct3"]').tap(); pg.wait_for_timeout(200); shot("log-1")
    peek = lambda: pg.evaluate("()=>S.edit&&S.edit.peek||'home'")
    pg.evaluate("()=>{document.querySelector('#sheet .sh-b').scrollTop=150}"); swipe(110, 400, 310); check("log: swipe right shows last time's card", peek() == "odd" and pg.locator("#sheet .lwc").count() == 1, peek()); shot("log-2")
    check("log: nothing to edit on the card", pg.locator("#sheet input").count() == 0)
    swipe(310, 400, 110); check("log: swipe left goes back, same spot", peek() == "home" and pg.evaluate("()=>document.querySelector('#sheet .sh-b').scrollTop") == 150, peek())
    b = pg.locator("#s-0-0-r").evaluate("e=>{e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return[r.x+5,r.y+r.height/2]}"); swipe(110, b[1], 310); check("log: works starting on the number boxes", peek() == "odd", peek())
    pg.locator('#sheet [data-act="closepeek"]').tap(); check("log: Back returns to the workout", peek() == "home" and pg.locator("#s-0-0-r").count() == 1)
    pg.locator('[data-act="showsum"]').tap(); pg.wait_for_timeout(900); swipe(110, 500, 310); check("Workout done: swipes too", peek() == "odd" and pg.locator("#sheet .lwc").count() == 1, peek())
    swipe(310, 400, 110); check("Workout done: back, share card still there", peek() == "home" and pg.locator("#cardprev img").count() == 1); shot("sum")
    pg.locator('[data-act="closesum"]').tap(); check("no workout changed by any of this", pg.evaluate("()=>JSON.stringify(S.workouts)") == before)
    pg.locator('[data-act="openw"][data-id="leg"]').tap(); swipe(110, 400, 310); check("no match: says so", "No earlier workout" in pg.locator("#toast").inner_text() and peek() == "home")
    check("no page errors", not errs, str(errs)); br.close()
print("\nFAILED: " + ", ".join(fails) if fails else "\nall good"); sys.exit(bool(fails))
