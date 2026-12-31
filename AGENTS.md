# AGENTS.md — LITEW8 (public repo litew8app.github.io)

Shared instructions for any AI agent working in this repo (Claude, Gemini/Antigravity, etc.).
CLAUDE.md only points here. This file is the single source of truth for the project.

Last updated: 2026-12-31

## Overview
This repo (litew8app/litew8app.github.io, in the free GitHub organization litew8app; moved 2026-12-04 from
Shanedwyer312/workout-log) holds LITEW8, a workout tracker Shane built as a
rebuild of the old BodySpace app he misses. It started as his personal tracker; since 2026-12-03 his friends use it too, with accounts,
a feed and challenges. Shane is on Android; most of his friends are on iPhone.
The app is called **LITEW8** (all caps, said "lightweight", the Ronnie Coleman "light weight, baby!" line). Renamed
2026-12-04 from SetRep, because SetRep is an existing workout app; before that it was Iron Log. Shane knows "Lightweight"
is also taken by other trackers (people may search the spoken name) and chose LITEW8 anyway.
Shane's training goals live in the private repo Shanedwyer312/workout-data (`goals.md`), not here.

### Name vs. app ID
- Visible app name: **LITEW8** (header shows Lite<b>W8</b>; `<title>`, manifest name/short_name, share-card footer,
  share titles, file names, version line). This can be changed any time without affecting data.
- Internal names stay "setrep" ON PURPOSE: IndexedDB `setrep` / `setrep-beta`, localStorage prefixes, service-worker cache
  names, the `setrep:changed` event, backup file format `app:"setrep"` (old backups keep importing), Firebase projects.
  Renaming any of those would orphan everyone's data. Never rename them.
- Home Screen icons already installed keep their old label until re-added (iPhone never updates it).
- Welcome / install card (2026-12-04, index.html `openWelcome()`): shown when the app is opened in a normal browser tab
  (not standalone), at most every 3 days (localStorage `<prefix>welcomeSeen`) until installed. Steps per platform
  (`wlPlatform()`: ios / ios-other / ios-inapp / android / android-inapp / desktop). Android gets a one-tap Install button
  via `beforeinstallprompt`. iPhone steps say to create the account AFTER adding to Home Screen (separate storage).
  Backup & look → "Add LITEW8 to your Home Screen" reopens it. On Android the card leads with the app download (`APK_URL`), web version second (2026-12-17). People already using the web version on Android get a one-time banner (`apkBanner()`) and a Settings card (`androidCardHTML()`).
- Android app ID: **`com.shanedwyer.workoutlog`**. This is permanent. Never change it: a different ID makes
  Android treat it as a new app, so updates won't install over the old one and data is lost.
- The repo is named `litew8app.github.io` so the app sits at the root address. Renaming the repo or organization
  changes the web address, which leaves every phone's data behind at the old one. Don't.

## Working rules
- **Beta first.** Make changes on the `beta` branch (served at https://litew8app.github.io/beta/),
  test there, then merge `beta` into `main` to go live. Small safe fixes can go straight to `main`.
  Keep `beta` up to date with `main` (merge main into beta) so the two don't drift.
- **Version backups & rollbacks.** Before large changes, tag the known-good `main` commit (e.g. `v2026-12-29.1`).
  If `main` ever needs to be rolled back to a tag, restore its files as a **new commit** (`git restore --source=<tag> . && git commit`)
  rather than force-pushing an older commit: Android's `Updates.kt` ignores manifests whose commit timestamp `t` is not newer than what's already installed.
- Keep explanations plain.
- Push changes straight to this repo. Don't hand over files to copy and paste.
- Test changes in a real browser before pushing (pushes go live on his phone right away).
- Bump `APP_VERSION` in `index.html` on every push (shown at the bottom of the Backup screen) so Shane can
  confirm his phone has the latest version.
- This repo is public: never commit personal data, backups, photos, or training numbers.
- Shane isn't an app developer and works on a Windows PC. Prefer setups where he doesn't install or run build tools himself.

## Current state
### What it does today
Six bottom tabs: Week, Log, Feed, Routines, Stats, Photos. Friends, the notifications bell and Settings are icons in the top bar.
Everything except the social features works offline and without an account.
- **Logging:** sets of weight × reps, bodyweight sets, assisted and timed exercises, cardio (distance + time), machine swap
  mid-workout. 173 built-in lifts plus 12 cardio types, and custom exercises.
- **Coach:** a target for each exercise from its own rep range and progression style, PR / REP marks, stall check.
- **Routines:** saved routines, shareable routine image, import from a friend, Hevy / Strong CSV import of past workouts.
- **Week:** muscle map (male or female figure) colored by effective sets, weekly summary image, past summaries and
  compare, AI weekly report.
- **Body:** body stats, progress photos with pose filters, ghost-overlay camera, side-by-side compare and auto line-up.
- **Sharing:** "Workout done" summary card through the phone's share menu.
- **Social (needs an account):** friends by username, profiles with photos and milestones, feed with emoji reactions, comments and
  GIFs, challenges, notifications bell, phone push notifications, cloud backup, personal goals for the AI report.
- **Backup:** export / import of one JSON file, progress photos optional. Cloud backup never includes progress photos.

### Current stage: web app plus an Android app
- The repo is public and served by GitHub Pages (built by `.github/workflows/pages.yml`) at
  https://litew8app.github.io/ — every push updates it within a minute or two. (Until 2026-12-04 it was
  shanedwyer312.github.io/workout-log/; GitHub does not redirect Pages after a repo transfer, and phone data is tied
  to the address, so users moved over with Export → Import / cloud backup.)
- iPhone friends use the web version, added to the Home Screen from Safari. Android users can use the web version or the Android app.
- The Android app (`native/`) was built and released 2026-12-17; Shane has it on his own phone. It downloads new web code by itself, so a push to
  `main` reaches both versions. See "Android app". There is no iOS app.
- Live version: 2026-12-31.1 (`APP_VERSION` in `index.html` is always the real answer). Previous known-good release: commit `73d3447` (2026-12-30.1, not tagged; roll back with `git restore --source=73d3447 .`). Last backup tag: `v2026-12-29.1`.
- `beta` (as of 2026-12-30) is synced with `main` and still holds the two unpublished commits for the weekly report that works without AI (2026-12-24.1 and .2, described in beta's AGENTS.md); Shane chose to leave that on `beta` for now.

## How it's built
- Files: `index.html` (the app), `social.js` (social features, see Social), `sw.js` (offline copy; bump `CACHE` name when adding files to it),
  `manifest.webmanifest` (home-screen install), `icons/` (`icon-source.png` is the 1254px master: Shane's ChatGPT fist-and-dumbbell, traced by `tools/retrace-icon.py` onto ultraviolet #4f2bd0 with the wrist slit filled and the art shrunk to fit Android's circle crop; resize it for the PNGs. Chrome 144+ only picks up a new home-screen icon when the icon FILE NAME changes, so bump the -vN suffix in the names (manifest, sw.js, index.html) whenever the icon changes), `fonts/` (bundled so it works offline).
- Data lives in the browser's IndexedDB database `setrep` (stores: meta, workouts, stats, photos, blobs).
  A small `Local` layer in `index.html` stands in for the old Claude storage API.
- Backup button (top right) exports one JSON file and imports it back (import replaces all data). This is how data
  moves from the web version into the Android app later.
  Progress photos (2026-12-11, Shane's pick): the Export card has a "Progress photos: Leave out | Include" switch,
  `S.expPhotos`, reset to Leave out every time Settings opens. Left out = `photos`/`blobs` emptied and the file is marked
  `photos:false`. Import of a file with no photos (`p.noPhotos`) keeps the phone's own `photos`/`blobs` instead of
  wiping them. Don't make Include the default: a file with photos in it can end up anywhere it's saved or sent.
- The repo is public: never commit personal data, backups or photos.
- Coach (in `index.html`): double progression per exercise. `exSet()` = rep range + weight jump + style, editable per
  exercise from the exercise history sheet (your settings win). Defaults (2026-12-10) come from `PROG` (id → [min, max,
  style, jump lb, jump kg]), built from Shane's reviewed research table (Claude Sheet "LITEW8 coach: progression by
  exercise": 66 fine groups, RP Strength guides, Jeff Nippard, Built With Science, PeerJ 2022 reps-vs-load study). Custom
  exercises: `progGuess()` from the name. Styles: w = add weight at top of range; r = wide range, build reps; b = bodyweight
  reps then add load (kind "load"); a = assisted machine, LOWER assist is progress (`isAssist()`: setMark flips, no PR/REP,
  no feed PR, intensity 0.7, summary shows "−X assist", stall check uses reps − assist); t = timed, seconds in the reps box,
  +5 s steps, then add load. Jump check on every weighted lift: at the top of the range, Epley from last time's best working
  set predicts reps at the next weight; below the range minimum → kind "build" (keep the weight, build to `need` reps).
  Change a default by editing `PROG` (and the Sheet, so they stay in step). `coachFor()` = target,
  `setMark()` = PR / REP / ▲ = ▼ per set, `summarize()` = the "Workout done" screen.
- Exercise order (2026-12-02): `orderCtx()` marks an exercise "after" when something logged earlier in the same workout
  shares a primary muscle (flat after incline). Earlier = `item.at` (time the first set was logged, set by `stampAt()`),
  else list order for older workouts. `coachFor(ex,w,idx)` compares like with like (fresh vs fresh, after vs after); with no
  matching history it falls back to the latest and sets `adj`, which hides ▼ marks. Stall check only uses same-order sessions.
  Sync payload has `afterSameMuscle` per exercise.
- Logging boxes show LAST TIME's numbers (same-order session) as faint placeholders, not the target. The target lives
  only in the target coach line ("Fill target" copies it in). Shane found targets inside the boxes confusing.
- Sync: Backup screen → "Sync for weekly report". The upload key is stored only in IndexedDB meta `sync` (never in
  backups/exports). After workouts/stats/routine changes the app PUTs `data/setrep-data.json` (numbers only, no
  photos) to the PRIVATE repo Shanedwyer312/workout-data and reads `reports/latest.md` back to show on the Week tab.
  The weekly report itself is written by a scheduled Claude task following workout-data's AGENTS.md.
- My goals (2026-12-13): Settings → My goals (`goalsCardHTML()`, drawn by social.js right under the AI weekly report switch, so signed-in only), stored as `S.profile.goals` {main, focus[≤3], days,
  avoid ≤200 chars}, saved/backed up with the profile, never shown to friends. `syncPayload()` sends it as `goals`
  {main, focus, daysPerWeek, avoid} for the AI weekly report (rules for using it: workout-data's AGENTS.md).
- Cardio (2026-12-03): `CARDIO_LIB` entries (`cd_run`, `cd_walk`, `cd_bike`… `cd_other`) in LIB with `cardio:true` and
  no muscles. Their "sets" are entries {d: distance, t: minutes} (distance in mi when units are lb, km when kg;
  time typed as mm:ss or h:mm:ss, stored as minutes). `cardioItemHTML()` logs them (distance, time, live pace);
  they never touch the coach, PR marks or muscle map. Shown in the log list, summary/share card, a cardio history
  sheet (longest, best pace), the feed, and the AI report payload (`cardio:true, distance, distanceUnit, minutes`).
  Picker has a "Cardio" chip. Lifting challenges skip cardio; the "dist" challenge type (Cardio distance) adds up
  distance for one activity or any cardio between accepting and the deadline.
- Bodyweight: a set with no weight entered is a bodyweight set (stored as null, shown as "BW" via `fmtW()`/`isBW()`).
- Muscle map scoring (`setIntensity()` / `muscleLoad()`): each set = role (primary 1, secondary 0.5) × intensity.
  Intensity compares the set to Shane's top weight on that exercise over the 8 weeks up to that day:
  90%+ = 1.0, 70–90% = 0.8, lighter = 0.5; bodyweight = 0.7; ×0.8 for 1–3 reps. Deliberately NOT raw pounds
  (hard sets build muscle similarly across loads; raw pounds would make legs always outscore arms).
  The sync payload (version 2) sends `bodyweight` and `intensity` per set so the weekly report matches.
- Exercise library: `LIB` in `index.html` (primary vs. secondary muscles feed the scoring above).
  To promote one of Shane's custom exercises into `LIB`, add the entry plus its name(s) to `LIB_ALIASES`;
  `mergeCustomIntoLib()` moves his matching custom exercise (workouts, routines, settings) over on next app start
  and on import, so history stays attached and nothing double counts.
  The library has 173 lifts (heavy on machines/cables, lats and legs) plus 12 cardio types. Picker search uses `exMatch()`:
  every word must match and gym shorthand works (`EX_SYN`: db, bb, hs, rdl, ohp, lpd…).
  Bodyweight lifts (no weight) are tracked by reps: the coach's stall check uses total reps for them.
- Swipe to last time (2026-12-31, Shane's ask): on your OWN workout (feed post, workout sheet from the Log, "Workout done"), swipe right = the card from the
  last workout like it, again = older, left = back. "swipe to last time" block in `index.html`; a date line (`swpBar()`) does the same by tap.
  Like it (`eqSame()`) = same routine or same name; else main-muscle sets at least `EQ_MIN` alike (so renamed/unnamed days still match), but two different saved
  routines never match. Cardio-only = same activity. Old days are a read-only card (`Social.cardFor()`, worked out on the phone, any age, no network), so a
  swipe can't change old numbers. `S.edit.peek` / `S.fswp` hold what's shown. Friends' posts don't swipe. The card's "vs last time" % still goes by exact name.
  Any swipeable area needs `data-swp` with a `.swp-in` inside. Feed `paint()` waits while a swipe is under way. Test: `python3 tests/swipe.py`.
- Machine swap (⇄ on an exercise): `swapCandidates()` ranks stand-ins by shared main muscles, same movement
  (`MOVES` word groups: press/row/curl…), and whether Shane has logged it (`lastDone()`). Sets already finished
  stay on the original exercise and the rest move to the new one, so each machine's history stays accurate.
- Hold to move (2026-12-28, Shane's ask; replaced the ↑ buttons): press and hold an exercise (~0.4 s) in the workout or routine editor and
  drag it. "hold to move" block in `index.html` (`mvStart/mvLift/mvTick/mvEnd`): cards shrink to their titles while held, the list scrolls
  near the edges, nothing is redrawn until the drop. Holding a number box or a button doesn't start it. A one-line hint shows until the
  first move (localStorage `<prefix>mvseen`). Tests: `python3 tests/reorder.py` (quick, but
  desktop Chrome has no Android long-press, so it can't catch the 2026-12-29 snap-back bug) and `tests/native/hold.mjs`, real holds in the
  Android app: push the change to the `hold-test` branch and `hold-test.yml` runs it. Run that one after touching this code.
- Update routine from a workout (2026-12-17, Shane's ask): the "Workout done" screen has a Routine card (`routineCardHTML()`). A workout
  started from a routine remembers it as `rid` (kept by `cleanW()`); older ones match a routine by name. `routineFromWorkout()` turns
  today into routine items (exercise + number of set rows, in order); a swap made after some sets were done (new item has `sw` = old
  exercise id) counts as a replacement with the combined set count. `routineDiff()` lists what changed; no changes = no card.
  "Make this my … routine" overwrites the routine's items (Undo on the card). No matching routine = "Save as a routine".
- Summary card: `makeCard()` draws the "Workout done" numbers on a 1080×1350 PNG; `shareFile()` uses Android's
  share menu (`navigator.share` with files), falling back to a download. Also reachable from a saved workout
  ("Summary & share card"). In the Capacitor app this will need the Share plugin.
- Weekly summary document: Week tab → "Weekly summary" button (any week you're viewing) draws a tall paper-style PNG
  (`weekDocData()` numbers → `makeWeekDoc()` canvas; body maps drawn from `BODY_VIEWS` via `bodyDocSVG()`), shown in a sheet
  with Share (`shareFile()`) and Save image. Built fully on the phone, no network. `maybeSundayDoc()` opens it once
  automatically the first time the app is opened on a Sunday (meta key `wkdocAuto` remembers the week). A web app can't run
  in the background, so "Sunday" means "first open on Sunday". It is separate from Claude's written weekly report (Week tab card).
  `summarize()`/`coachFor()` skip the workout in `S.edit?.id`, so `weekDocData()` sets `S.edit={id}` per workout while computing.
- Routine view (2026-12-04): Routines → View (next to Edit / Start) draws the routine as a paper-style image in the weekly
  summary's style (`makeRoutineDoc()`, shown with `openRoutineDoc()` in the same sheet as the weekly summary, `e.rt` flag):
  name, "From …" credit, totals, a muscle map of where its sets land (primary 1, secondary 0.5 per set), then each exercise
  with its demo photo (`exercises/<id>/0.jpg`, or a lit-up body figure when there's no photo; "CARDIO" tile for cardio),
  sets × rep range from `exSet()`, muscles, and "Last: …" from `lastDone()`. Share / Save image like the weekly summary.
  `lvl()` treats a missing/undefined load as 0 (since 2026-12-10; before that it returned the top level, so saved weekly
  summaries from before a new muscle was added would have lit it up).
- Saved weekly summaries: every generated summary's NUMBERS (not the picture, ~1-2 KB/week) are saved in IndexedDB meta as
  `wkdoc:<monday ymd>` (`saveWkdoc()`, `loadWkdocs()`, `S.wkdocs`). The image is redrawn from the saved numbers, so old weeks
  stay as they were even if workouts are edited later. They ride along with Backup/Export/Import (meta). `backfillWkdocs()`
  runs after app start and fills in every completed past week that has none (and finalizes ones saved while "in progress").
  Week tab → "Past summaries" lists them; tap one to open it, pick two → Compare (`sheetWkCmp()`: totals, both body maps,
  per-muscle bars). Not saved: anything for weeks with no sets.
- Import from Hevy / Strong (2026-12-04): Settings → "Import from Hevy or Strong" reads their CSV export (`readHevy()` →
  `S.hevy` preview → `doHevyImport()`). Adds only, never replaces; workout id = "hv" + hash(start time + title), so the same
  file imported twice updates instead of doubling. Exercise matching: `IMP_MAP` (Hevy names by hand) → `IMP_CARDIO` words
  (only when no weight/reps) → `impMatchLift()` token match against LIB (every LIB word must be in the Hevy name; leftover
  words may only be equipment/`IMP_SOFT`) → an existing custom with the same name → "New exercise" with `impGuess()` main
  muscle. Every match is shown with a dropdown before importing; a new exercise must have a main muscle. Warm-up sets
  skipped; weights/distances converted to the person's units (Strong files don't say lb/kg, so they pick); timed holds
  (plank) come in with seconds as reps. `Local.putMany()` writes all workouts in one transaction.
- Photo quality: `shrink()` keeps photos ≤2560px (JPEG/PNG/WebP) byte-for-byte; bigger ones are scaled to 2560px
  once at 92% JPEG. Never re-save stored photos.
- Photo line-up: `vendor/mediapipe-pose/` (MediaPipe Pose, Apache-2.0, ~22 MB in repo, ~16 MB actually loaded)
  is loaded only when two photos are compared. `detectPose()` saves nose/shoulder/hip positions on the photo record
  as `align`; `alignMath()` moves/scales/tilts the newer photo ON SCREEN (CSS, `cqw` units) to match the older one,
  by shoulder-mid→hip-mid, or nose→shoulder-mid when hips aren't reliable. Shoulder width is never used (it grows).
  Tilt correction is capped at 12°. Nothing in the photo files changes. "Share side-by-side" draws a new JPEG.
  `sw.js` keeps vendor/ in its own cache (`VENDOR_CACHE`) so app updates don't force a re-download.
- Photo ghost overlay & pose filters (2026-12-30): Photos tab has a horizontal `.chiprail` pose filter (`S.phPose`:
  All / Front / Side / Back / Flex with counts) and a "Ghost overlay" camera (`openGhostCam()` / `closeGhostCam()` /
  `ghostRefFor()`, `#ghost-cam`) that opens `getUserMedia` behind a translucent copy of the latest photo in the selected
  pose (with opacity slider 0–75%, Front/Back flip, and Off/3s/5s self-timer). Saves a new full-quality JPEG via `shrink()`
  without modifying the guide photo. Android Back button closes it cleanly (`native.js` `lw8Back()`).
- Muscle map: the body shapes come from `tools/muscle-map/source.png`, a color-coded chart (one flat color per
  muscle group, made with ChatGPT). `tools/muscle-map/trace.py source.png out.js` traces it into the
  `BODY_VIEWS` block in `index.html` (front/back: outline, skin areas, muscle regions, detail lines).
  To change the body, make a new chart with the same colors and re-run the tracer.
  Female figure (2026-12-04): `tools/muscle-map/source-female.png` (Shane's ChatGPT chart, second version: leaner, smooth
  core; same colours; its front view shows no triceps slivers, so triceps only light on the back view) traced into
  `BODY_VIEWS_F`; the male one is `BODY_VIEWS_M`. `BODY_VIEWS` is a `let` pointing at one of them, set by `applyBody()`
  from `S.profile.sex` ("f" | "m", default male) when the profile loads or Settings → Body changes. The profile (with sex)
  is saved/backed up like routines. Thumbnail cache keys include the figure. `syncPayload()` sends `sex`
  ("female" / "male" / "not set") so the AI weekly report can factor it in.
  Open: Shane hasn't decided on coaching weight jumps (proposal: ~5% of working weight rounded to real increments for
  everyone, vs. sex-based defaults). Research says hypertrophy response is similar by sex; women gain relatively more
  upper-body strength and recover faster between sets (Roberts 2020; PeerJ 2025). The dark "sculpted"
  look (shading, glow, heat colors) is all CSS/SVG styling in `index.html`, separate from the shapes.
- Look, history (2026-11-29 and 2026-12-04; dark colors and fonts replaced by the Apple Music look, next bullet): dark theme has a purple glow + faint grain on the page, lit-edge cards, glowing buttons, frosted tab/top bars.
  All driven by CSS variables (`--page-bg`, `--card-bg`, `--card-hi`, `--btn-bg`, `--btn-glow`, `--inset`, `--grain`, `--frost`)
  set in the two dark blocks; the light theme leaves them plain. Keep effects faint (gym lighting, battery, offline size).
  Dark mode = X "Lights out" style (2026-12-04, Shane reads X's dark mode most easily): pure black page and cards
  (`--bg`/`--card-bg` #000, flat, no gradient, no lit edge), `--surface` #16181c, `--raise` #202327, `--line` #2f3336,
  `--fg` #e7e9ea, `--muted` #8b9299 (a little lighter than X's #71767b), no purple page glow, no grain (`--grain:0`),
  frosted black bars. Buttons are flat purple pills (`.btn` radius 999px, 15px, no-wrap). This replaces the 2026-11-29
  glow look above. Body text 16px / line-height 1.5; dark mode body weight 500 (`--body-w`; light stays 400).
- Apple Music look (2026-12-15, Shane picked option "C"): replaces the X "Lights out" dark palette above. Dark = pure black page, cards and sheets (Apple Music has no gray panels; gray #1c1c1e only on buttons, inputs and pills),
  `--surface`/`--raise` #1c1c1e, `--line` #2c2c2e, white text, `--muted` #98989f, purple kept (`--accent` #a283ff, buttons #7f58f5; red was rejected because it
  collides with the muscle-map heat colors and reads as an error). Type everywhere (all themes): system font first (San Francisco on iPhone/Mac),
  then bundled Inter (`fonts/inter-var-opsz-latin.woff2`, one variable file with weight + optical-size axes, OFL, in `sw.js` precache, CACHE v14). Inter is tuned to look like SF ONLY off Apple devices: a head script adds class `x-inter` to <html> unless the UA is iPhone/iPad/Mac, and the `html.x-inter` rules set `opsz` (body 21, small labels 15, titles 32) and tiny tracking, from nanxstats/inter-optical-sizing + Apple's HIG tracking table. On Apple devices the real SF is used untouched (never set opsz or manual tracking on it, SF tracks itself). Do NOT bundle SF Pro: Apple's license forbids embedding/redistributing it and this repo is public; headings sentence-case bold, no uppercase labels, numbers in the
  same font (no mono). Colors only apply to Dark / Match-phone-when-dark. (Consolidated directly into the base `<style>` on 2026-12-30.)
- Polish pass (2026-12-04, beta first): primary `.btn` = deeper purple gradient (#6d45f0→#5631d8)
  with WHITE text and a 1px top highlight, no outer glow (white on the lighter #8a63ff accent is too low-contrast; the
  light accent stays for links/tabs/chips). Theme (2026-12-04): Dark is the default (`data-theme="dark"` on <html>); Backup & look
  screen → Look = Dark / Light / Match phone, saved per phone in localStorage `<prefix>theme`, applied by a tiny script in
  <head> before anything draws (no flash) plus `setTheme()`. Light mode keeps the dark stage behind the body map.
  New vars: `--pr-bg/--pr-line/--pr-fg` (translucent mint PR/REP chips), `--tint/--tint-line` (purple tints), `--strong`
  (logged set numbers; placeholders are muted). Top bar = icon buttons: people (Friends, social.js `addButton()`, red dot
  still works) and a gear = **Settings** (2026-12-04: Shane asked for Settings as its own button; the old cloud "Backup & look"
  button became it). Settings sheet (`sheetBackup()` / `openSettings()`, kind "backup") = account + sharing switches from
  social.js (`Social.settingsHTML()`: owner exercise review, Share my workouts, AI weekly report, Cloud backup, Account /
  sign out, or a Sign in card), Add to Home Screen, Backup file export/import, version. Look and Body are the
  first two cards (Shane asked for the theme switch near the top). The Friends sheet is
  friends only (no tabs). social.js `paint()` redraws the Settings sheet when it's open, keeping its scroll position. Active bottom tab gets a tinted pill.
  Coach line: SVG target icon (`TGT_ICON`), small TARGET label + "Fill" pill on top, numbers on their own full-width line
  (4-set targets fit at 375px). Workout sheet: name is a borderless title, date is a pill with an invisible native
  date input on top (so iOS/Android pickers open). Muscle map sits on the card (no inner box), legend = pills.
  Routine items don't wrap mid-item (`.nw`). Feed: hairline between exercises, stronger reaction "on" state.
  History list shows PR / "N PRs" chips (`workoutPRs()`, one oldest→newest pass, cached per S.workouts).
- Roomy layout (2026-12-10, Shane: "feels cramped", modelled on X's feed): a "Roomy layout" CSS block at the end of the
  main <style> in index.html, phones only (max-width 640px). Direct-child boxes of `section.view`, `.sh-b>.inner`,
  `.soc-feed` and `.list` (`.card`, `.notice`, `.ex`, `.wk`, `.statline`, `.empty`) run edge to edge with one hairline
  between them (no side borders, rounding or gaps; containers get `gap:0`, plain children get 10px margins, a row under
  plain content gets a top hairline). Slimmer top bar (borderless 36px icons), sheet header and bottom tabs (labels kept,
  10px). Wider screens keep the boxed look. Feed (social.js): no "Feed" heading; X-style underline tabs
  Feed | Challenges with a refresh icon (`.xtabs`); posts are `.xp` = 40px photo column + body (`.xp-b`: name, @user · day,
  then the workout, borderless reaction buttons, comments); "That's everything from the last 30 days" at the end.
  New boxes inside a view get this automatically; nested boxes (inside a card) keep their normal look.
- Polish & UX pass (2026-12-30, Gemini/Antigravity, previewed on `beta` then cherry-picked to `main` as `2026-12-30.1`):
  - **Visual & CSS fixes:** folded stacked legacy themes into one clean base/dark `<style>` and removed the dead `body::after` grain layer; set dark `theme-color` to `#000000` (was `#0d0f12`); switched `.seg button.on` and `.chip.on` to `--btn-bg` (`#7f58f5`) for readable white-on-purple contrast in dark mode; added `.btn:disabled` dimmed styling; fixed mobile Log row right-edge hairline gap (`width: auto` in roomy layout); centered `.sets .hd` headers over centered inputs; replaced raw `<input type="file">` controls (Backup import, Hevy/Strong CSV, Photos) with styled `.filebtn` pills; moved `Close` to top-left on `sheetSummary()` for consistency; added subtle pencil icon in `.wname-row` and trimmed duplicate "First time" / "after <Exercise>" copy on workout cards.
  - **Week tab:** split muscle bars into trained muscles + collapsible `Untrained (N)` toggle (`S.showUntrained`, `data-act="untog"`).
  - **Log tab:** added live `#log-q` search (`logMatch()`, `logListHTML()`) matching workout name, date, or exercises, plus `"Show more"` pagination past 60 workouts (`S.logLim`).
  - **Exercise Picker:** switched muscle filter chips to a single-row horizontal `.chiprail`, added a **Recent** section (`recentExercises(6)`) above All exercises, and updated `#pk-body` in place on search input.
  - **Exercise History:** added **Best reps by weight** chips (`sheetHistory()`) and made past session rows tappable (`data-act="openwhist"`) to jump straight to that workout.
  - **Body Stats:** smart delta colors (`statDeltaColor()`: arms/chest/thighs up = green, bf/waist down = green, weight follows `S.profile.goals.main` or neutral), deduplicated `lineChart()` Y-axis ticks on tight ranges, and hid unused empty columns in the history table.
- Neck (2026-12-10, Shane added neck curls): two muscle keys after traps in `MUSCLES`: `neck_front` "Neck (front)"
  (sternocleidomastoid, flexion) and `neck_back` "Neck (back)" (extensors). LIB: `neckcurl` Neck Curl (front),
  `neckext` Neck Extension (back, traps 2nd), `neckside` Side Neck Raise (front; back + traps 2nd), `neckharness` Neck Harness
  Extension (back, traps 2nd), `neckmachine` 4-Way Neck Machine (front + back, traps 2nd). `LIB_ALIASES` cover common custom
  names ("neck curls", "neck flexion", "reverse neck curl"…) so existing custom neck exercises merge in. `PROG`: 12–25 reps,
  style r, +2.5 lb / 1 kg (plate work), +5 lb / 2.5 kg for harness and machine; `progGuess()` gives any custom name
  containing "neck" the same. Body map: the ChatGPT chart has no neck colour, so the neck regions were drawn by hand and
  appended to `regions` in all four views (front: two SCM straps = neck_front; back: a band at the top of the traps =
  neck_back). Re-tracing the chart drops them, so re-add. For a few minutes it was one key `neck`; `fixNeckKey()` turns
  any custom exercise still using it into neck_front (on start and on import).
  Shrugs deliberately do NOT count toward neck_back (Shane asked; Conley 1997 found shrugs/deadlifts didn't grow the neck,
  only direct extensions did). The upper traps already light up for shrugs. Shane can still choose to add it.
  The exercise picker shows ONE "Neck" chip (`PICK_CHIPS`; filter value "neck" matches both keys, Shane's call).
  The weekly summary's "Needs attention" list skips both neck keys unless trained the week before (most people never train neck).
- Exercise review batch 2026-12-17 (Shane approved, Claude researched): `wgrow` Wide-Grip Row (upper back + rear delts main;
  wide grip = elbows flared = horizontal extension, Stronger by Science rowing article), `lbfacepull` Leaned-Back Seated Face Pull (renamed from Leaned-Back Face Pull at Shane's ask; rear delts +
  upper back; the face pull's traps work is mid/lower, which is `upper_back` here, so `traps` is only secondary), `zpress` Z Press (front delts;
  side delts, triceps, traps, abs), `cableabduct` Standing Cable Hip Abduction (glutes = glute medius), `copenhagen` Copenhagen Plank (ADDUCTORS
  main, obliques + abs secondary; the submitter had abs main, but Serner 2014 BJSM measured it as an adductor exercise; timed, style t 15–45 s).
  "Dumbbell Incline Row" was approved as Add but is the same exercise as `csdbrow`; Shane agreed to merge it, so it is a `csdbrow` alias.
  `MOVES` got an ["abduct"] group so the cable and machine abduction swap for each other.
- Kelso Shrug (2026-12-28, Shane's ask): `kelso`, upper back + traps both main, no secondary (Shane: less forearm work than regular shrugs, so none counted). Shoulder-blade retraction (mid traps +
  rhomboids = `upper_back` here). First added with traps secondary; Shane's call the same day: they hit the upper traps almost as hard as
  regular shrugs, so traps count fully. 10–20 reps, style r. No photo.
- Exercise thumbnails: `exThumb(id)` crops the muscle map (`THUMB_VIEW` picks front/back + crop per main muscle) with primary
  muscle lit red, secondary orange. Used in the picker, swap list, logging card and the History/detail sheet.
- Exercise demo photos: `EX_PHOTOS` (exercise id → photo count) + files `exercises/<id>/0.jpg`, `1.jpg` (start/end position).
  151 of the 173 lifts have photos, sourced from free-exercise-db (licensed). 500px wide, JPEG quality 80, ~10 MB total (19 unused folders removed 2026-12-30).
  `exPhotoHTML(id)` renders a tap-to-flip photo in the detail/history sheet. `sw.js` caches them in `EX_CACHE` (cache-first,
  download-once, separate from app updates). 22 lifts have no photo: Captain's Chair, the Hammer
  Strength machines, Low-to-High Cable Fly, Nordic, Pendlay Row, Pendulum Squat, Side Plank, Chest-Supported DB Row, the 5 neck exercises,
  and the 5 added 2026-12-17 (free-exercise-db's `hipabduct` photo is the seated machine, so it was NOT used for the cable version).

## Live vs. beta (added 2026-12-03)
- `.github/workflows/pages.yml` publishes the site: `main` → site root, `beta` branch → `/beta/`.
  (Repo Settings → Pages → Source must be "GitHub Actions". On 2026-12-28 GitHub was also publishing the raw repo on every push; when
  that finished last, `app-files.json` and `/beta/` vanished and Android apps stopped seeing updates. The deploy job now waits and goes last,
  and Shane switched Source to "GitHub Actions" on 2026-12-29. Don't switch it back.)
- The app picks its channel from the URL (`CHANNEL` near the top of the script in `index.html`). Every page on
  litew8app.github.io shares the same phone storage, so beta uses its own IndexedDB name (`setrep-beta`),
  its own localStorage prefix, its own service-worker caches (`setrep-beta-*`) and its own Firebase project.
  Beta shows an orange BETA badge and "(beta)" next to the version. Beta never touches live data.
- `sw.js`: each channel only deletes its own caches. Page loads ask GitHub for a newer copy but fall back to the
  saved copy after 2.5 s (weak gym signal). Only same-site files go through the service worker; Firebase never does.

## Social (live since 2026-12-03)
Friends share workout numbers (never progress photos) inside LITEW8. Most friends are on iPhone and use the web app from
their Home Screen, so everything social must work in iOS Safari. Build phases: 1 prep (beta channel, social.js,
rules, auto-publish) → 2 accounts (email + password, open sign-up) → 3 private cloud backup + restore →
4 friends (add by username, requests) → 5 sharing (off by default; `needsSync` flag + pending-deletes list,
idempotent writes keyed by workout id) → 6 feed + reactions (last 30 days on connect, viewer's units, silent edits)
→ 7 owner-only exercise review (Add / Merge / Ignore; approved ones go into `LIB` + `LIB_ALIASES` in code)
→ 8 compare-to-me, copy as routine → 9 challenges (private by default; only the receiver can post a completed
one to the feed, showing real numbers and names). All nine phases are built and live as of 2026-12-03.
- `social.js`: all social code, loaded by `index.html` with `defer`. Must never break logging: everything in it
  is optional, and `Social.ready()` only loads Firebase when asked. `CONFIGS.live` / `CONFIGS.beta` hold the
  public Firebase web configs.
- Firebase SDK: bundled copy in `vendor/firebase-<version>/firebase.js` (pinned, works offline). Rebuild
  instructions in `tools/firebase-bundle/README.md`. New version = new folder name.
- Database rules: `firestore.rules`. `.github/workflows/firestore-rules.yml` runs `tests/rules` against the
  Firestore emulator and only then publishes (main → live project via secret `FIREBASE_SA_LIVE`, beta → beta
  project via `FIREBASE_SA_BETA`). Add a test for every rule change. Data layout: `users/{uid}` profile,
  `users/{uid}/friends/{fid}`, `users/{uid}/workouts/{wid}` (shared), `users/{uid}/shared/summary` (profile summary), `users/{uid}/backup/**` (private),
  `usernames/{username}`, `requests/{from_to}`, `suggestions/{id}`, `users/{uid}/notes/{id}` (bell), `pushsubs/{id}` + `config/pushkey` (phone notifications). Security rules can't filter
  queries, so the feed reads each friend's workouts separately. Owner = Shane's account IDs (one per Firebase project) in `isOwner()` in firestore.rules AND `OWNERS` in social.js; keep them in sync.
- Phase 2 (accounts) UI lives in social.js: a Friends button added to the top bar opens its own sheet (`#social-sheet`):
  sign in / create account (name, username, email, password), finish setup, account card with username.
  Profile + username happen in one batch.
  Network calls go through `realApi`; tests can swap in a fake with `window.__setrepSocialApi`.
- Phase 3 (cloud backup) in social.js: on by default per account (Settings → Cloud backup On/Off). Never photos. Rewritten 2026-12-17
  as a two-way SYNC, so one account works on several devices (web app + the coming Android app). `users/{uid}/backup/{key}` docs:
  `w_<id>` workouts, `s_<date>` body stats, `p` profile (routines, custom exercises, settings), `set` {share, ai} switches; each is
  {j: JSON text, at: server time}. A delete is a marker {del:true, at}, never a removed doc.
  `runBackup()` = `pull()` then `push()`: on start, ~4 s after a change, when back on screen (over 60 s since the last one).
  Pull reads only docs with `at` later than this device's cursor (`bkcur:`, 2 min overlap); the first run, Restore from cloud, or
  missing items read everything. `bk:` = fingerprint both sides last agreed on, which says who changed: only the cloud → take it,
  only here → send it, both → later edit wins (`stampDirty()` times, `bkdirty:`), edit beats delete. `p` is merged piece by piece
  (`mergeProfile()`, base copy in `bkprof:`). The workout open on screen is left alone until it's closed.
  **Never treat "missing here" as "deleted".** Deletes are sent only from the journal (`bkdel`, filled by index.html's `setrep:deleted`
  event). The old code did, and since `S.status` became "ok" after 6 s even with nothing loaded, a slow start could wipe the cloud copy.
  Now `S.loaded` (profile, workouts and stats all read) gates backup, sharing and reports. Importing a file fires `setrep:imported`
  (full compare; cloud items not in the file come back). `bkwho` = whose data this is: signing in with another account pauses sync
  until they tap "Use them with this account". Sharing and the AI report wait for the first sync (`caughtUp()`).
  Tests: `python3 tests/sync/two_phones.py` and `tests/sync/slow_load.py` (pretend cloud, no Firebase). Run both after touching this.
- AI weekly report for everyone (Shane's call 2026-12-03; on by default, switch in Friends). While on, social.js
  keeps `users/{uid}/report/input` = `syncPayload()` (last ~120 days, no photos) + `person` {name, username,
  isOwner}. The private workout-data repo's GitHub jobs copy every input to `people/<username>/data.json`, Shane's
  scheduled Claude task writes `people/<username>/reports/latest.md`, and a job posts it to
  `users/{uid}/report/latest` (admin key; rules block clients from writing it). The app shows it as S.report on
  the Week tab. Turning the switch off deletes the input doc.
- Weekly report without AI (2026-12-24, on beta, not live yet): `phoneReportText()` in index.html writes a report with the same headings from
  `weekDocData(-1)`, `coachFor()` and `muscleLoad()`, fully on the phone. `curReport()` picks what the Week tab shows: Claude's report if it covers
  the last finished week, else the phone's own from Tuesday on (straight away for people who never had one). So reports keep coming if the
  Claude task, the GitHub jobs or Firebase stop. It can't read the free-text "avoid" goal, so it repeats it under the targets instead.
- The old "Sync for weekly report" repo connection (Backup screen) is hidden unless already connected (Shane's
  phone). Remove it once Shane's report has come through the new path.
- Phase 4 (friends) in social.js: Friends sheet = your @username, friend requests (Accept/Decline), Add a friend
  (by username; if they already asked you, it accepts), Friends list (Remove with confirm) + "Waiting on" sent
  requests (Cancel). Account settings moved to the Settings gear (see Look/Polish above). Request doc `requests/<from>_<to>` holds
  both names/usernames; accepting writes `users/{me}/friends/{them}` and `users/{them}/friends/{me}` (each with
  the other's name + username) and deletes the request in one batch. A dot on the Friends button = pending request.
- Phases 5–6 (sharing + feed + reactions) in social.js.
  The feed is its own bottom tab ("Feed", `viewFeed()` in index.html → `Social.feedView()`); the Friends sheet
  is friends only (challenges live in the Feed tab, switches in Settings). Sharing is OFF by default (Settings → Share my workouts). While on, workouts from the last 60 days go to
  `users/{uid}/workouts/{workoutId}` as {date, created, name, units, items:[{ex, name, sets:[{w,r}], pr}]}
  (`feedShape()`; PR = best estimated max beats every earlier workout of that exercise). Same fingerprint
  approach as backup (localStorage `<prefix>sh:<uid>`); turning sharing off deletes everything shared.
  Feed = each friend's workouts from the last 30 days (+ your own if sharing), newest first, max 40, weights
  converted to the viewer's units. Reactions: ANY emoji (2026-12-09), one per person per workout in
  `users/{owner}/workouts/{id}/reactions/{reactorUid}` (rules: emoji string 1–32 chars; notes' `emoji` also 32).
  🔥 💪 👏 always show as one-tap buttons, other emoji people used show after them, and the smiley-plus button opens
  `openEmojiPicker()` (own element `#soc-pick`, search + category tabs + Quick/recent row in localStorage `<prefix>emrecent`).
  The list is `emoji-data.js` (made by `tools/emoji/build.js` from the emojibase-data npm package; Unicode ≤ 15.0 so
  iOS 16.4+ shows them all; no skin tones), loaded the first time the picker opens and cached by sw.js. `setReact()` does the write.
- Summary-card posts (2026-12-17, Shane's ask): the poster's phone adds `sum` to each shared workout (`postSum()` in social.js =
  index.html `summarize()` with `S.edit` set to that workout, cached): sets, vol, vd (vs last time %), up/same/dn, prs, reps, and per
  exercise d (% change) / j (weight jump) / a (assisted), in the poster's units. Friends draw it with `sumPost()` as HTML that copies
  `makeCard()`'s look (`.lwc`, fixed card colors in every theme, Saira Condensed / Figtree / IBM Plex Mono), converted to the viewer's
  units. Not a picture on purpose: a PNG per post would be a few hundred KB and burn the free Firestore download allowance. Posts with
  `sum` use the `.xw` layout: avatar + name on one row, card full width underneath. Posts without `sum` keep the old list.
- Comments (2026-12-04): under each feed workout. `users/{owner}/workouts/{wid}/comments/{id}` {by, name, username, text
  1–280, at}. Owner + owner's friends read/post (as themselves, workout must exist), no editing, delete your own or any on
  your own workout (rules + test). Shows the last 2 when there are more than 3 ("Show all N"). Drafts survive feed
  redraws (`st.cdraft`), Enter posts. Comments newer than your last feed visit get an accent bar; `checkComments()` on app
  start looks at your own workouts from the last 7 days and puts a dot on the Feed tab (`<prefix>cmtseen:<uid>`).
  Unsharing doesn't delete comments (Firestore doesn't cascade); they're just never shown.
  GIFs in comments (2026-12-09, Shane's call: from the phone's keyboard, NOT a built-in GIF search). The comment box is a
  contenteditable div (`.soc-cin`), because Chrome on Android only offers keyboard GIFs/stickers to rich editors, and only
  while its "IME media insertion" feature is on (off by default on phones as of Chrome 153; chrome://flags). iPhone keyboard
  GIFs copy to the clipboard and get pasted. A "GIF" button (`.soc-cgif`, a label around a hidden file input, accept gif/webp only) picks a saved GIF from the phone (added 2026-12-10): Android Chrome flattens any COPIED image to a still PNG on the clipboard, so paste never keeps animation there; a picked file does. A pasted PNG shows a toast pointing to the button. `imgFrom()` prefers image/gif when the clipboard offers several types. Paste / drop / beforeinput handlers turn text into plain text and pictures into
  an attachment (`takeImage()`, preview with ✕). GIF / WebP / PNG only, ≤ 700 KB (`MEDIA_MAX`); JPEG refused so it doesn't
  become photo sharing. Stored in `users/{owner}/workouts/{wid}/media/{commentId}` {by, type, b64} (written first), the
  comment gets `media: true` (text may then be empty). Rules + tests cover it. Feed loads each picture once (`mediaFor()`,
  `st.media`). Deleting a comment deletes its media. Notes say "🎞️ GIF". Free-tier cost: Firestore storage (1 GiB) and
  download (10 GiB/month); each GIF view = 1 read. If it ever matters, a built-in KLIPY GIF search (free API, stores only a
  link) is the alternative; Tenor's API shut down 2026-06-30, GIPHY's free key is 100 calls/hour.
- Phase 7 (exercise review) in social.js: every account's custom exercises are kept in `suggestions/<uid>_<customId>`
  {uid, cid, name, p, s, sets, by, username} (`syncSuggestions()`, merge-writes so the owner's decision stays).
  Owner-only "Exercise review" card (Settings tab) groups them by name: Add / Merge… (pick a LIB exercise) /
  Ignore, stored as `decision` + `into` on the docs. "Copy list for Claude" copies the approved ones as a request;
  the agent then adds them to `LIB` + `LIB_ALIASES` (new entry for Add; the names as aliases of the chosen id for
  Merge). Phones then merge the custom exercise on next start, and its suggestion doc disappears.
- Phase 8 (feed extras): under each exercise in a friend's post, "You: best … · last …" from your own history
  (`myLine()`, same exercise id; your units). "Copy as routine" saves a friend's workout as a routine named
  "<Friend>'s <workout name>"; exercises not in LIB are matched to your custom ones by name or created from the
  name + muscles shared in the post (`feedShape()` includes p/s).
- Phase 9 (challenges) in social.js: `challenges/{id}` {from, to, names/usernames, type, ex, exName, target,
  note, deadline, status sent|active|done|missed|declined|cancelled, posted, result, startDate}. Types (Shane will
  refine later): best (beat your own best; target set from the receiver's history when they accept), reps (R reps
  with W), count (log N workouts), mine (beat the sender's best). Private to the two people; the RECEIVER's phone
  checks their sets (`checkChallenges()`) and marks done/missed; only the receiver can post a done one, and then
  their friends see a 🏆 card in the feed with real names and numbers. "Challenge" button per friend (Friends list, profiles).
  Where challenges live (2026-12-04, Shane's call): the Feed tab has a Feed | Challenges switch (`st.ftab`, `data-s="ftab"`);
  the Friends sheet no longer has a Challenges tab. Every "Challenge" button closes the sheet and opens
  Feed → Challenges with the form filled in. New incoming challenges = dot on the Feed tab icon (`Social.feedDot()`, read by
  `renderTabs()`) and a count on the Challenges switch; the Friends-button dot is friend requests only. The form keeps what
  was typed when the feed redraws (paint() saves/restores #soc-chf fields).
- Friend profiles (added 2026-12-04): tap a name in the Friends list or on a Feed post (or "My profile" on your
  account card) to open `profileBody()` inside the Friends sheet (`st.prof`; Back returns to the list, Done closes when
  opened from the feed). Shows name, @username, friends since (`since` on the friend doc), Challenge button, Milestones
  (total workouts + first date, weeks-in-a-row streak current/best, PRs last 30 days, challenges won), Top lifts (best set
  on the 5 most-done exercises), Longest cardio per activity, Routines with Import, "Lifts you both do" (their best vs
  your `bestSet()`, leader highlighted), and their last 10 shared workouts. Weights/distances shown in the viewer's units.
  Data: `buildSummary()` works it out on the OWNER's phone from their full history (friends only get 60 days of
  workouts, so they can't) and `runSummary()` (called from `runShare()`) writes `users/{uid}/shared/summary`
  {v, units, stats, bests (top 80 exercises by how often done), cardio, routines (with names + muscles), at}.
  Same rule as workouts: only while "Share my workouts" is on (Shane's call: routines follow that switch, no
  separate setting); turning sharing off deletes it. Fingerprint in localStorage `<prefix>shs:<uid>`.
  Your own profile is built locally (`localShared()`), so it works offline and shows exactly what friends see.
  Import = `importRoutine(items, name)` (shared with "Copy as routine"): saves "<Friend>'s <routine>", matching or
  creating custom exercises; a name clash gets " (2)". Imported/copied routines keep `from` {name, username} of
  the original creator (kept when a friend re-imports it, and shared in the summary); the Routines tab shows
  "From <name> @<username>" under the title, and the name uses the creator ("Amy's Arm Blaster", never "Ben's Amy's …"). Weekly streak instead of daily (rest days are normal), and no
  total-pounds stat (same reason the muscle map isn't raw pounds).
- Notifications / bell (2026-12-08): a bell icon left of the Friends button (social.js `addButton()`, hidden until signed in)
  with a red count. When someone acts on you, THEIR phone writes a note to `users/{you}/notes/{id}` via `note(to, id, type, extra)`
  {from, name, username, type, at, wid?, wname?, emoji?, text?, cid?}; `unnote()` takes one back. Types: freq (friend request),
  friend (accepted), ch / chacc / chdec / chdone / chmiss (challenges; sender gets the last four), react, cmt (on your workout),
  reply (workout owner commented after you did). Fixed ids so redoing overwrites: `freq_<from>`, `friend_<from>`, `ch_<cid>`,
  `ch_<cid>_acc|dec|done|missed`, `r_<wid>_<from>` (deleted on un-react), `c_<wid>_<commentId>`. Rules: only you read/clear
  your notes; a sender writes as themselves, only to a friend (or "freq" with a pending request), fixed keys + lengths
  (test in tests/rules). Your phone listens live (`watchNotes()`, Firestore onSnapshot, newest 60) while the app is open:
  count on the bell, a toast for new ones, refreshes challenges/friends. Bell sheet = `st.panel === "notes"` in the
  Friends sheet (`notesBody()`): tap goes there (`noteGo()`: Feed post scrolled to + outlined via `data-post` / `focusPost()`,
  Feed → Challenges, a profile, or the Friends list), friend requests have inline Accept/Decline, Clear all. "Seen" =
  newest note time per phone (localStorage `<prefix>ntseen:<uid>`). Notes older than 30 days are deleted on load.
  The older dots (Friends button, Feed tab) still work as before.
- Phone notifications / push (2026-12-08, Shane picked the free GitHub version): "Phone notifications" card at the top of
  the bell sheet (while off) and in Settings (`pushCard()`). Turn on asks permission inside the tap (iPhone requirement),
  subscribes with the browser's push service using the public key from `config/pushkey`, and saves the address to
  `pushsubs/{uid}_{fp(endpoint)}` {uid, sub, at, ua}. States (`pushState()`): on / off / install (iPhone not opened
  from the Home Screen) / update (iOS < 16.4) / denied / unsupported. Refreshed quietly on app start (re-saved daily);
  Turn off and Sign out delete the doc and unsubscribe. Sender: `.github/workflows/push.yml` runs `tools/send-push.mjs`
  every 5 min (GitHub schedules only run from main; they can lag, and pause after 60 days without commits) for both
  projects with the existing FIREBASE_SA_* keys: per phone, notes newer than `last` (or `at`) → one notification
  ("… (+N more)"), then `last` moves on (admin-only field); 404/410 deletes the phone. The VAPID key pair is made by the
  job on first run: private in `config/push` (no client access), public in `config/pushkey`. `sw.js` shows the
  notification (`push`; small Android status-bar icon = `icons/badge-96-v1.png`, white fist + dumbbell on clear, made by
  `tools/make-badge.py`, because Android paints that icon solid white by shape), sets the app icon badge, and on tap focuses the open app (postMessage → `openNotes()`) or opens
  `?open=notes`; social.js clears the icon badge when the app is visible. Wording in send-push.mjs `line()` mirrors `noteLine()`.
  `pushBanner()` shows a "Turn on" banner under the top bar (signed in, push off or iPhone not installed). Gone once
  they turn push on. Each ✕ snoozes it (`PB_SNOOZE`: 3 days, then 7); after the 3rd ✕ it never shows again on that
  phone (localStorage `<prefix>pushbanx2:<uid>` {n, until}). Shane's call 2026-12-08: keep it, but let it give up.
- Profile photos (2026-12-10, Shane's ask): `avatars/{uid}` {b64 = small square JPEG as base64, at} + `avatarfull/{uid}`
  {b64 = the whole photo, longest side ≤1280px, at}. Picked from My profile or Settings → Account → framing screen
  (`openCropper()`, own element `#soc-crop`: drag to move, pinch / slider / mouse wheel to zoom 1–4×, circle mask; starts
  centred, tall photos a little above centre). "Use photo" (`saveCrop()`): `cropSmall()` = the framed square at 320px JPEG
  0.85 stepping down to fit `AV_MAX` (120,000 base64 chars), `makeFull()` = whole photo stepping down to fit `AVF_MAX`
  (900,000, under Firestore's 1 MB doc limit); both written in one batch (`api.setAvatar(uid, small, full)`).
  "Adjust" re-frames from the saved full photo and only rewrites the small one. "Remove" deletes both. Tapping a photo on a
  profile header opens `openPhoto()` (`#soc-photo`, full-screen; shows the small one, then the full one, loaded only on
  tap, cached per session in `avFull`). Not the original file: Firebase Storage needs the paid Blaze plan, and 1280px is
  sharp on a phone. Comments show a 26px photo too. Readable by ANY member (like a name, so requests and friends-of-friends show a face); only you
  write yours (rules + tests, both collections). `avatar(uid, name, size)` draws it (initials on a purple circle when there's none) on feed
  posts, posted challenges, friends list, friend requests, account cards and profiles. `avatarURL()` caches per phone in
  localStorage `<prefix>av:<uid>` (shows offline) and checks each person once per app session. This is not "sharing
  photos with friends" (Ruled out): progress photos still never leave the phone.
- Friends lists on profiles (2026-12-10, Shane's ask): rules let a person's FRIENDS read `users/{uid}/friends`
  (test in tests/rules). A friend's profile shows "Friends (N)" under Milestones (6, then "Show all"), with a "Friend"
  tag on people you're also friends with; your own profile shows your list ("Your friends can see this list").
  Tapping someone opens their profile; profiles stack (`st.profStack`, Back pops). Someone you're NOT friends with opens a
  "stranger" profile (`strangerBody()`): photo, name, @username and Add friend / Accept / Request sent. No numbers,
  routines or friends list until you're friends (the rules block those reads anyway). No switch to hide your list.
- Sign-in is email + password only: on iPhone, links and Google pop-ups open in regular Safari, which has
  separate storage from the Home Screen app.
- **Sign-up is open** (no invite codes; Shane's call 2026-12-03). The invite-code version is in git history
  (commit "Beta: usernames instead of friend codes") if a gate is ever needed again (strangers, quota abuse).
- Friends add each other by **username** (Shane's call 2026-12-03: familiar, and privacy isn't a big concern here;
  requests still need accepting). Usernames: 3–20 of a-z 0-9 _ . , stored lowercase without @, one doc each in
  `usernames/` so each is taken once. Profiles (name, username) are readable by any member.

## Decisions & why
- **Web code first, Android app as a shell around it.** No build step for everyday changes: every push reaches the web version in a minute or two and
  the Android app the next time it opens. (Android app built 2026-12-17; until then Shane stayed on the web app because he pushes updates often.) Data moves over with cloud backup or Export → Import.
- **Name LITEW8; internal names stay "setrep"; Android app ID and web address permanent.** See "Name vs. app ID" above.
- **Free tiers only.** Shane doesn't want to pay for anything to run the app. That's why push goes through a GitHub job and profile photos sit in Firestore.
- **Purple accent kept in the Apple Music look**, not Apple's red: red collides with the muscle-map heat colors. — 2026-12-15
- **Muscle map scored by relative intensity, not raw pounds.** Hard sets build muscle similarly across loads; raw pounds would make legs always outscore arms. Details in "How it's built".
- **A set with no weight = bodyweight set** (shown as "BW"), tracked by reps.
- **Logging boxes show last time's numbers, not the target.** Shane found targets inside the boxes confusing; the target lives in the coach line.
- **Weekly report via a private data repo.** The app syncs numbers to workout-data, a scheduled task writes the report there, and the app shows it on the Week tab.
- **Photo tools never degrade photo quality.** Line-up is done on screen only; stored photos are never re-saved.

## Ruled out
- **Rest timer** — Shane doesn't want one in the app.
- **Scoring muscles by raw pounds lifted** — see Decisions; it overweights leg work.
- **Targets shown inside the logging boxes** — confusing; replaced by last time's numbers.
- **Sharing photos with friends** — privacy and size. Social is numbers only (see Social).
- **Reusing the workout-data GitHub sync for friends** — they'd need a write key to Shane's private repo.
- **Supabase** — free projects pause after a week of low activity.
- **Exercise library in the database** — would need signal to show exercises, and one tap could rename an exercise for everyone.

- **Friend codes and invite-only sign-up** — usernames are more familiar; sign-up is open. — 2026-12-03
- **Built-in GIF search (KLIPY)** — Shane doesn't want to sign up for a GIF service; keyboard, paste and saved GIFs cover it. — 2026-12-09
- **Set tags, plate calculator, workout notes, supersets, year in review, leaderboards** — none appealed to Shane. — 2026-12-10
- **Custom domain** — the free GitHub organization address was used instead. — 2026-12-04
- **Duplicate routine** — Shane passed on it. — 2026-12-30

## Open questions / next up
- **Full iOS app** — being looked into since 2026-12-17. Nothing decided. See "iOS app" below.
- **Strava**: built into the Android app through Health Connect (see "Android app"). Open: confirm it with a real Strava run. The web version and iPhones have no Strava import.
- **Weekly report without AI**: on `beta`, waiting to go live (see "Current stage").
- **Full backup of Firebase** (accounts and every document): the save and restore tools are on the `cloud-backup` branch of workout-data, tested only against a
  pretend Firebase and not switched on. Until then nothing holds a full copy of the shared data.
- Notifications: instant ones go through Cloudflare (see "Instant notifications"). The GitHub timer is only the backup and can run hours late.

### iOS app (exploring, started 2026-12-17)
Nothing is built or chosen. This section is facts, limits and open questions, so anyone can form their own view.

**Facts about the app that affect an iOS build**
- Plain HTML / CSS / JavaScript: `index.html` (~2,460 lines), `social.js` (~2,240 lines), `sw.js`. No framework, no bundler, no npm dependencies at runtime.
- Files to ship inside an app: `vendor/` 22 MB (MediaPipe pose + Firebase 13.4.0), `exercises/` 11 MB.
- It already runs on iPhone as a Home Screen web app, with Web Push (iOS 16.4+, Home Screen only).
- Data sits in IndexedDB tied to the web address. A native app has its own storage, so existing users start empty there and bring data over by
  cloud backup restore (no progress photos) or Export → Import (photos if "Include" is switched on).
- Backend: Firebase Auth (email + password) and Firestore, free Spark plan, called from the browser SDK. No server of our own besides GitHub jobs.

**Browser features the code uses that need checking or replacing inside a native shell**
- Service worker (`sw.js`): offline copy, push display, app icon badge.
- Web Push (`pushSubscribe()` in social.js, `tools/send-push.mjs`): a native iOS app uses Apple's push service (APNs) instead, so both the sign-up
  and the sender change. Web users still need the current path.
- Downloads by link (`a.download`, 3 places: backup export, saved images, share fallback) and `navigator.share` with files.
- File pickers: progress photo, backup import, Hevy / Strong CSV, profile photo, GIF.
- `CHANNEL` (live or beta) is read from the URL path. A native app has no `/beta/` path.
- "Add to Home Screen" steps: `openWelcome()` / `wlPlatform()`, and `pushState()`, which tells an iPhone that isn't in standalone mode to install first.

**Not in the app today, checked in the code 2026-12-17**
- No in-app account deletion (only sign out).
- No way to report a post or comment, or block a person. You can remove a friend and delete comments on your own workouts.
- No privacy policy page.

**Outside limits (checked 2026-12-17; re-check before relying on them)**
- Apple Developer Program: $99 a year. Needed for TestFlight, the App Store and push. A free Apple account only signs builds that expire after 7 days,
  on up to 3 of your own devices. (developer.apple.com/support/compare-memberships)
- TestFlight: up to 10,000 outside testers; each build stops working after 90 days; a build for outside testers may need Apple's review.
- App Store Review Guidelines: 4.2 an app must be more than a repackaged website; 1.2 apps with user posts need filtering, reporting, blocking
  and contact info; 5.1.1(v) apps with accounts need in-app account deletion; 5.1.1(i) privacy policy; 2.5.2 no downloading code that
  adds or changes features.
- iOS builds need macOS and Xcode. GitHub's standard macOS runners are free for public repos, and this repo is public.
- Capacitor 9 (current, released 2026-11-30) needs Xcode 27+ and Node 24+, and supports iOS 16+. GitHub has an Xcode 27 macOS runner image.

**Constraints (Shane's)**
- Free tiers only (see Decisions). Apple's $99 a year conflicts with this; Shane hasn't said whether he'd make an exception.
- Windows PC, no build tools installed or run by him. He has an Android phone and an iPad Air.
- Updates are frequent and should keep being easy to push.
- The web app and everyone's data keep working. Progress photos stay on the phone unless the person exports or shares them. Logging works offline.
- This repo is public: signing keys and certificates live only in GitHub Actions secrets.

**Related work**
- The Android test app (next section) uses Capacitor and its own code to swap web files on the phone without a reinstall, with rollback. It is
  Android code (Kotlin) and Health Connect is Android only; Apple's equivalent is HealthKit. Whether that update method fits guideline 2.5.2 is open.

**Open**
- Is the App Store the goal, or only getting it to friends (TestFlight)? Or is the web app enough?
- Wrap the current web code, or rebuild natively? One codebase for web, Android and iOS, or separate ones?
- How do frequent updates reach people, given guideline 2.5.2 and review times?
- Pay the $99 a year?
- iOS bundle ID: permanent once published, not chosen. (Android's is `com.shanedwyer.workoutlog`.)
- What would a native app add for users: Apple Health, widgets, Apple Watch, Live Activities? Shane hasn't asked for any of these.

### Android app (built 2026-12-17, folder `native/`)
Same web code inside a Capacitor 8 shell. App ID `com.shanedwyer.workoutlog`, address inside the app `https://localhost`: never change either
(phone data is tied to both). `NATIVE` in index.html is true there and loads `native.js` (never on the website).
- **Everyday updates need no new app.** `pages.yml` runs `native/build-www.mjs list` → `app-files.json` (version, commit time, checksum per file).
  `Updates.kt` checks it on open, downloads changed files, and uses them on the next start (or when back after 5+ minutes with nothing open).
  A version that doesn't reach `Updates.ready()` in two starts is dropped for the last good one. New runtime files must be added to `KEEP` in
  build-www.mjs. If web code needs a new shell feature, raise `MIN_SHELL` there to the first build number that has it.
- **New app builds**: a push to main touching `native/**` runs `android.yml`: build, `native/check.mjs` uses the app on an emulator, sign, GitHub
  Release `android-<n>` with `LITEW8.apk`. The app offers it. Download link: /releases/latest/download/LITEW8.apk. Pushes to beta only build and check.
- **Signing key**: secret `ANDROID_SIGNING` = `password:base64 keystore`. Shane has the only backup. If it's lost, everyone must uninstall and reinstall.
- **Strava runs** (native.js, `RunsPlugin.kt`): Strava → Health Connect → log. Only `com.strava`, last 30 days, from the day it was connected (older ones
  by button). Workout id `hc<start seconds base36>`. `np:true` = not posted to the feed until "Post to feed", or never set when auto-post is on
  (off by default). Skips lifting types and anything already logged by hand. Not yet confirmed with a real Strava run.
- Files: `Files.piece/save/share` (chunks). Back button: `lw8Back()`. The emulator check copy draws without hardware graphics on purpose.
- Google requires developer registration for apps outside the Play Store: global in 2027, US date not announced. A free limited account covers 20 devices.

### Instant notifications (2026-12-17, `tools/notify/`)
Cloudflare Worker `litew8-notify.litew8.workers.dev` (Shane's free account; `notify.yml` deploys it with secrets CLOUDFLARE_API_TOKEN /
CLOUDFLARE_ACCOUNT_ID). After `note()` saves a bell note, `nudge(to)` calls it; it checks the caller's sign-in, reads the new notes itself and sends.
Browser push for iPhone/web, Firebase Cloud Messaging for the Android app (`pushsubs` doc `sub:{fcm}`). Free plan allows 10 ms of computing per call.
`tools/send-push.mjs` (GitHub timer) stays as the backup; both claim `last` before sending so nothing is sent twice.
The Android app's public Firebase ids (from google-services.json) are in `ANDROID` in social.js; there's no beta one. Test for turning them on and off: `python3 tests/native/push.py`.

### Android test app (started 2026-12-17, branch `android-test` only; overtaken by the real Android app the same day)
- Throwaway app "LITEW8 Test", folder `android-test/`, app ID `com.shanedwyer.litew8test`, its own data. Not LITEW8. Its README.md has the details.
- It was made to answer two questions: do Strava runs reach us through Health Connect, and can an app update itself
  from a push and recover if an update is broken?
- `.github/workflows/android-test.yml` builds the APK, tries it on an emulator and puts it on the Releases page as a pre-release. Page changes
  (`www/`) reach installed test apps without a new APK. Each APK has a throwaway signing key, so uninstall the old one first.
- Results: none recorded yet.

## History
- 2026-11-24 started as Iron Log, then SetRep. 2026-12-03 accounts, backup, friends, feed and challenges went live. 2026-12-04 renamed LITEW8 and
  moved to the litew8app organization. 2026-12-08 bell and phone push. 2026-12-10 profile photos, researched coach defaults, neck. 2026-12-13 My goals.
  2026-12-15 Apple Music look. 2026-12-17 Android app, instant notifications, two-way sync, Workout done cards in the feed. 2026-12-28 hold to move exercises.
  2026-12-30 visual polish & UX pass (Exercise Picker rail + Recent, Log search/pagination, collapsible untrained muscles, smart Stats, History rep PRs + workout jump, Photos pose filters + ghost overlay; backup tag `v2026-12-29.1`).

`index.html` started as a Claude artifact that saved through Claude's artifact runtime. That was replaced with
on-device storage (IndexedDB) plus Export/Import, and it now works fully offline.
