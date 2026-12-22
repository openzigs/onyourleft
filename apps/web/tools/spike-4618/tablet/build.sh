#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only, never merged: the Capacitor shell holding ONLY the harness
# pages of this branch, under an application id of its own. There is no product
# page in it, so nothing in it can find or command a trainer.
#
#   OYL_RUNS=<dir> bash apps/web/tools/spike-4618/tablet/build.sh
#   adb install <dir>/spike4618.apk        # beside the owner's app, never over it
source "$(dirname "$0")/env.sh"
set -euo pipefail
export JAVA_HOME="${JAVA_HOME:-$(/usr/libexec/java_home -v 21)}"
cd "$REPO/apps/web"
VITE_CONFIG_NATIVE_IGNORE_WARNING=true pnpm exec vite build --config vite.browser.config.ts 2>&1 | tail -1
rm -rf dist
cp -R browser/dist dist
[ -f dist/index.html ] || printf '%s\n' '<!doctype html><meta charset="utf-8"><title>OYL spike 4618</title><p>Spike 4618: harness pages only.</p>' > dist/index.html
(cd "$REPO/apps/mobile" && pnpm exec cap sync android 2>&1 | tail -2)
cd "$REPO/apps/mobile/android"
rm -f app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleDebug -q 2>&1 | grep -v '^Note:' | tail -20 || true
mkdir -p "$RUNS"
cp app/build/outputs/apk/debug/app-debug.apk "$RUNS/spike4618.apk"
ls -la "$RUNS/spike4618.apk"
"$ANDROID_HOME"/build-tools/*/aapt2 dump badging "$RUNS/spike4618.apk" 2>/dev/null | head -1 | tr ' ' '\n' | grep -m1 "name="
