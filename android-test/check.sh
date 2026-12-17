#!/usr/bin/env bash
# Runs on GitHub's Android emulator. Proves: reads a run from Health Connect, updates itself, and recovers from a broken update.
set -u
P=com.shanedwyer.litew8test; OUT=$PWD/shots; mkdir -p "$OUT"
WANT=$(python3 -c 'import json;print(json.load(open("www/version.json"))["version"])')
pref(){ adb shell run-as $P cat shared_prefs/updates.xml 2>/dev/null; }
val(){ pref | sed -n "s/.*name=\"$1\">\([^<]*\)<.*/\1/p"; }
shot(){ adb exec-out screencap -p > "$OUT/$1.png"; }
screen(){ adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml; }
open(){ adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity >/dev/null; sleep "${1:-20}"; }
fail(){ shot fail; adb logcat -d | grep -iE "SEED|Capacitor|AndroidRuntime|litew8" | tail -50; echo "::error::$1"; exit 1; }

adb install -r check.apk || fail "install failed"
for x in READ_EXERCISE READ_DISTANCE WRITE_EXERCISE WRITE_DISTANCE; do adb shell pm grant $P android.permission.health.$x || fail "grant $x"; done
adb shell am start -W -n $P/.SeedActivity; sleep 12
adb logcat -d | grep -q "SEED.*added" || fail "could not add the pretend run"

open 30; shot 1-first-open
screen | grep -q "Pretend 5K" || fail "run not shown"
screen | grep -q "3.11 mi" || fail "wrong distance"
for i in 1 2 3 4 5 6 7 8; do [ "$(val next)" = "$WANT" ] && break; sleep 45; open 20; [ "$(val good)" = "$WANT" ] && break; done
[ "$(val good)" = "$WANT" ] || open 20
shot 2-updated
[ "$(val good)" = "$WANT" ] || fail "update did not take: $(pref)"
screen | grep -q "$WANT" || fail "new version not on screen"
echo "PASS: run read, updated to $WANT"

# A broken update: the page never reports it works.
adb shell am force-stop $P
adb shell "run-as $P sh -c 'mkdir -p files/web/broken && echo oops > files/web/broken/index.html'"
adb shell "run-as $P sh -c 'sed -i \"s#<string name=.next.>[^<]*</string>##; s#<string name=.next. */>##; s#</map>#<string name=\\\"next\\\">broken</string></map>#\" shared_prefs/updates.xml'"
pref | grep -q 'broken' || fail "test could not plant the broken version"
open 12; shot 3-broken
[ "$(val running)" = broken ] || fail "broken version was not tried: $(pref)"
open 20; shot 4-recovered
[ "$(val running)" = "$WANT" ] || fail "did not go back: $(pref)"
screen | grep -q "Pretend 5K" || fail "app not working after going back"
echo "PASS: recovered from a broken update"
