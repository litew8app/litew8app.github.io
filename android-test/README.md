# LITEW8 Test (Android)
Throwaway test app (2026-12-17, Shane's ask) on the `android-test` branch only. Not LITEW8: separate app ID
(`com.shanedwyer.litew8test`), separate data. It answers two questions before the real Android app is built:
1. Do Strava runs reach us through Health Connect (time + distance)?
2. Can the app update itself from a push, and recover if an update is broken?

- `www/` = the pages. After a change: bump `VERSION` in `app.js`, run `node make-version.mjs`, push. Installed apps fetch
  it from this branch on open and use it on the next open (GitHub can take ~5 minutes to serve the new copy).
- `android/` = the Capacitor shell. `RunsPlugin.kt` reads Health Connect, `Updates.kt` swaps versions and rolls back.
  A push that touches it builds a new APK (`.github/workflows/android-test.yml`), tries it on an emulator (`check.sh`)
  and puts it on the Releases page.
- Each APK here is signed with a fresh throwaway key, so uninstall the old one first. The real app
  (`com.shanedwyer.workoutlog`) must use one permanent key kept only in GitHub Actions secrets.
