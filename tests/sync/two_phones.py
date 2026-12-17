"""Two phones (separate browser storage) signed in to one account, against a pretend cloud. Run: python3 tests/sync/two_phones.py
Serves the repo folder itself; nothing here touches Firebase."""
import json, threading, http.server, functools, time, sys, os
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=ROOT)); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/index.html"
FAKE = """(() => { const uid = localStorage.getItem('t.uid') || 'u1';
 const real = { watchAuth: async cb => { window.__cb = cb; cb({uid, email:'a@b.c'}); }, getProfile: async () => ({name:'Pat', username:'pat'}),
  backupRead: async (u, since) => JSON.parse(await window.pyRead(u, since||0)), backupWrite: async (u, ops) => { await window.pyWrite(u, JSON.stringify(ops)); },
  shareWrite: async (u, ops) => { await window.pyShare(u, JSON.stringify(ops)); }, sharedIds: async u => JSON.parse(await window.pyShared(u)), reportInputSet: async (u,j) => { await window.pyReport(j); } };
 window.__setrepSocialApi = new Proxy(real, { get: (t,k) => k in t ? t[k] : async () => (/^(get|report|unnote|note|avatar|config)/.test(String(k)) ? null : []) });
 localStorage.setItem('setrep.socialUsed','1'); localStorage.setItem('setrep.welcomeSeen', String(Date.now())); localStorage.setItem('setrep.theme','dark');
})()"""
cloud, shared, reports, stats = {}, {}, [], {"reads": 0, "fail": False}
def read(u, since):
    if stats["fail"]: raise Exception("offline")
    out = [{"k": k, **v} for k, v in cloud.get(u, {}).items() if v["at"] > since]; stats["reads"] += max(1, len(out)); return json.dumps(out)
def write(u, ops):
    if stats["fail"]: raise Exception("offline")
    for o in json.loads(ops): cloud.setdefault(u, {})[o["k"]] = {"del": True, "at": time.time()*1000} if o.get("del") else {"j": o["j"], "del": False, "at": time.time()*1000}
def share(u, ops):
    for o in json.loads(ops): shared.setdefault(u, {}).pop(o["k"], None) if o.get("del") else shared.setdefault(u, {}).__setitem__(o["k"], o["v"])
fails = []
def check(name, ok, extra=""):
    print(("ok   " if ok else "FAIL ") + name, "" if ok else extra)
    if not ok: fails.append(name)
def wk(pg, id, w, date="2026-12-10"): pg.evaluate("([id,w,date])=>S.wcol.doc(id).set({name:'Push',date,created:1,items:[{ex:'bench',sets:[{w,r:8}]}]})", [id, w, date])
def sync(pg): pg.wait_for_timeout(450); pg.evaluate("()=>window.__sync()"); pg.wait_for_timeout(250)
def ids(pg): return pg.evaluate("()=>Object.fromEntries(S.workouts.map(w=>[w.id,w.items[0].sets[0].w]))")
with sync_playwright() as p:
    br = p.chromium.launch()
    def phone(uid="u1", ctx=None):
        c = ctx or br.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        if not ctx:
            c.expose_function("pyRead", read); c.expose_function("pyWrite", write); c.expose_function("pyShare", share)
            c.expose_function("pyShared", lambda u: json.dumps(list(shared.get(u, {})))); c.expose_function("pyReport", lambda j: reports.append(j))
            c.add_init_script(f"if(!localStorage.getItem('t.uid'))localStorage.setItem('t.uid','{uid}')"); c.add_init_script(FAKE)
        pg = c.new_page(); pg.errs = []; pg.on("pageerror", lambda e: pg.errs.append(str(e)))
        pg.goto(URL); 
        try: pg.wait_for_function("()=>window.Social&&S.loaded&&Social._state.profile", timeout=8000)
        except Exception: print("stuck:", pg.errs, pg.evaluate("()=>({soc:!!window.Social,loaded:S.loaded,status:S.status,view:window.Social&&Social._state.view,u:window.Social&&Social._state.user})")); raise
        # run a sync now and wait for it
        pg.evaluate("""()=>{window.__sync=async()=>{window.dispatchEvent(new Event('online'));await new Promise(r=>setTimeout(r,1700));}}""")
        pg.wait_for_timeout(1900); return pg
    a = phone(); wk(a, "w1", 100); wk(a, "w2", 110)
    a.evaluate("()=>{S.profile.routines=[{id:'r1',name:'Push',items:[]},{id:'r2',name:'Pull',items:[]}];S.profile.units='kg';return saveProfile()}"); sync(a)
    check("A uploads", {"w_w1", "w_w2", "p"} <= set(cloud["u1"]), str(list(cloud.get("u1", {}))))
    b = phone(); check("new phone B gets everything", ids(b) == {"w1": 100, "w2": 110} and b.evaluate("()=>S.profile.routines.length===2&&S.profile.units==='kg'"), str(ids(b)))
    wk(b, "w3", 120); wk(b, "w1", 105); sync(b); sync(a)
    check("B's new workout and edit reach A", ids(a) == {"w1": 105, "w2": 110, "w3": 120}, str(ids(a)))
    a.evaluate("()=>S.wcol.doc('w2').delete()"); sync(a); sync(b)
    check("A's delete reaches B", ids(b) == {"w1": 105, "w3": 120}, str(ids(b)))
    sync(b); sync(a); check("deleted stays deleted", "w2" not in ids(a) and "w2" not in ids(b))
    wk(a, "w1", 111); a.wait_for_timeout(500); wk(b, "w1", 222); sync(b); sync(a); sync(b)
    check("both edited: later edit wins on both", ids(a)["w1"] == 222 and ids(b)["w1"] == 222, f"{ids(a)} {ids(b)}")
    a.evaluate("()=>{S.profile.routines.find(r=>r.id==='r1').name='Push A';S.profile.routines.push({id:'r3',name:'Legs',items:[]});return saveProfile()}")
    b.evaluate("()=>{S.profile.routines=S.profile.routines.filter(r=>r.id!=='r2');S.profile.exSettings={bench:{min:5}};return saveProfile()}"); sync(a); sync(b); sync(a)
    want = ["Legs", "Push A"]; got = [sorted(x.evaluate("()=>S.profile.routines.map(r=>r.name)")) for x in (a, b)]
    check("routine edits, adds and deletes from both merge", got == [want, want] and a.evaluate("()=>(S.profile.exSettings.bench||{}).min===5"), str(got))
    a.evaluate("()=>S.scol.doc('2026-12-11').set({date:'2026-12-11',weight:180})"); sync(a); sync(b)
    check("body stats sync", b.evaluate("()=>S.stats.length===1&&S.stats[0].weight===180"))
    # workout open on screen isn't swapped out from under someone
    b.evaluate("()=>openWorkout('w3')"); wk(a, "w3", 333); sync(a); sync(b)
    check("open workout left alone", ids(b)["w3"] == 120); b.evaluate("()=>{S.edit=null;renderSheet()}"); sync(b)
    check("...and updated after closing", ids(b)["w3"] == 333, str(ids(b)))
    # app storage cleared while the bookkeeping survived: must refill, never wipe the cloud
    n = {k for k, v in cloud["u1"].items() if not v["del"]}
    b.evaluate("async()=>{for(const st of ['workouts','stats','meta']){const d=await Local.open();await new Promise(r=>{const t=d.transaction(st,'readwrite');t.objectStore(st).clear();t.oncomplete=r})}}")
    ctx = b.context; b.close(); b = phone(ctx=ctx); sync(b)
    check("cleared storage refills, cloud untouched", {k for k, v in cloud["u1"].items() if not v["del"]} == n and len(ids(b)) == 2 and len(b.evaluate("()=>S.profile.routines")) == 2, f"{ids(b)} {n}")
    # importing an old backup file
    b.evaluate("""async()=>{S.pendingImport={json:{data:{meta:[['profile',{routines:[{id:'r9',name:'Old',items:[]}],custom:[],units:'kg'}]],workouts:[['wOld',{name:'Old',date:'2026-01-01',created:1,items:[{ex:'bench',sets:[{w:60,r:5}]}]}]],stats:[]}},noPhotos:true};const x=document.createElement('button');await doImport(x)}"""); sync(b); sync(a)
    check("old backup import adds, doesn't delete elsewhere", set(ids(a)) == {"w1", "w3", "wOld"} and len(a.evaluate("()=>S.profile.routines")) == 3, f"{ids(a)} {a.evaluate('()=>S.profile.routines')}")
    # sharing switch follows the account, off removes everything
    a.evaluate("()=>{localStorage.setItem('setrep.shon:u1','true')}"); wk(a, "w5", 50, time.strftime("%Y-%m-%d")); sync(a); a.wait_for_timeout(4500)
    check("sharing works", "w5" in shared.get("u1", {}), str(shared)); sync(b)
    check("share switch reaches B", b.evaluate("()=>localStorage.getItem('setrep.shon:u1')") == "true")
    # no signal
    stats["fail"] = True; wk(a, "w6", 66); sync(a); check("offline keeps the workout", ids(a).get("w6") == 66); stats["fail"] = False; sync(a); sync(b)
    check("...and sends it later", ids(b).get("w6") == 66)
    r0 = stats["reads"]; b.wait_for_timeout(500); sync(b); check("quiet sync is cheap", stats["reads"] - r0 < 15, str(stats["reads"] - r0))
    # old-version leftovers: bookkeeping from before this change, unchanged phone, cloud edited elsewhere
    b.evaluate("()=>{for(const k of ['bkcur:u1','bkprof:u1','bkset:u1','bkdirty:u1'])localStorage.removeItem('setrep.'+k)}"); wk(a, "w1", 77); sync(a); ctx = b.context; b.close(); b = phone(ctx=ctx)
    check("phone upgrading from the old version catches up", ids(b)["w1"] == 77, str(ids(b)))
    # different person signs in on this phone
    b.evaluate("()=>localStorage.setItem('t.uid','u2')"); ctx = b.context; b.close(); b = phone(ctx=ctx); sync(b)
    check("another account doesn't get this person's workouts", not cloud.get("u2"), str(list(cloud.get("u2", {}))))
    b.evaluate("()=>openSettings?openSettings():0"); b.wait_for_timeout(400); b.screenshot(path="/tmp/settings.png"); check("Settings says why it's paused", "another account" in b.inner_text("body"))
    a.evaluate("()=>openSettings()"); a.wait_for_timeout(400); a.screenshot(path="/tmp/settingsA.png", full_page=False)
    check("no page errors", not a.errs and not b.errs, str(a.errs + b.errs))
print("\n%d failed" % len(fails)); sys.exit(bool(fails))
