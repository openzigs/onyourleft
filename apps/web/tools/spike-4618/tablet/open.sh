#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Spike #4618 only: start the spike's app afresh and send its WebView to a URL.
source "$(dirname "$0")/env.sh"
set -eu
adbt shell input keyevent KEYCODE_WAKEUP
adbt shell wm dismiss-keyguard
sleep 1
adbt shell am force-stop "$PKG"
adbt shell am start -n "$PKG/$ACTIVITY" >/dev/null
PID=
for _ in $(seq 1 40); do
  PID=$(adbt shell pidof "$PKG" || true)
  [ -n "$PID" ] && break
  sleep 0.25
done
adbt forward --remove "tcp:$OYL_DEVTOOLS_PORT" >/dev/null 2>&1 || true
adbt forward "tcp:$OYL_DEVTOOLS_PORT" "localabstract:webview_devtools_remote_$PID" >/dev/null
for _ in $(seq 1 60); do
  if node "$PROBE" "location.href" 2>/dev/null | grep -q 'https://localhost/'; then break; fi
  sleep 0.25
done
# A navigation, never a reload.
node "$PROBE" "location.href = '$1'" >/dev/null
echo "pid $PID"
