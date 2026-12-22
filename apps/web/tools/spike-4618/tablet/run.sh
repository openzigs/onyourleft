#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only: one moving ride of the stretch on the tablet, sampled with
# the product's own instrument (apps/mobile/tools/realistic-sampler.sh and
# realistic-summary.mjs, validation 0002's steps AH4 to AH6).
#
#   run.sh LABEL 'QUERY' SECONDS
source "$(dirname "$0")/env.sh"
set -eu
LABEL=$1; QUERY=$2; SECS=$3
OUT=$RUNS/$LABEL
if awake; then echo "run $LABEL: the tablet is awake and these scripts left it asleep; somebody has it. Stopping."; exit 3; fi
rm -rf "$OUT"; mkdir -p "$OUT"
MINUTES=$((SECS / 60 + 1))
URL="https://localhost/realistic.html?town=central-park&panel=0&date=2026-06-21&seconds=30&soak=$MINUTES$QUERY"
adbt push "$REPO/apps/mobile/tools/realistic-sampler.sh" /data/local/tmp/realistic-sampler.sh >/dev/null
adbt shell rm -rf "/data/local/tmp/oyl4618/$LABEL"
adbt shell dumpsys thermalservice > "$OUT/before.txt"
{ echo "start $(date -u +%FT%TZ)"; echo "url $URL"; echo "skin $(skin)"
  echo "brightness $(adbt shell settings get system screen_brightness)"; } > "$OUT/host-before.txt"
SINCE=$(adbt shell date +%s)
"$(dirname "$0")/open.sh" "$URL" > "$OUT/open.txt"
PID=$(adbt shell pidof "$PKG")
sleep 20
adbt shell dumpsys SurfaceFlinger --list | grep "$PKG" > "$OUT/layers.txt" || true
adbt shell "nohup sh /data/local/tmp/realistic-sampler.sh $SECS 'VRI-dev\.openzigs\.onyourleft\.spike4618/' /data/local/tmp/oyl4618/$LABEL $PID > /dev/null 2>&1 &"
sleep "$SECS"
for _ in $(seq 1 30); do
  if adbt shell test -f "/data/local/tmp/oyl4618/$LABEL/done"; then break; fi
  sleep 2
done
sleep 45   # the page publishes minute N's line during minute N + 1
if ! ours_in_front; then echo "run $LABEL: the spike's app is no longer in front; somebody has the tablet. Stopping."; exit 3; fi
adbt pull "/data/local/tmp/oyl4618/$LABEL/." "$OUT/" >/dev/null
# Only the page's own lines are kept: other apps' logging never leaves the device's buffer.
adbt logcat -d -t 20000 | grep -E 'OYL-REALISTIC' > "$OUT/oyl.txt" || true
node "$PROBE" "JSON.stringify({page: window.__oylRealistic, spike: window.__oylSpike ? window.__oylSpike.reading() : null, buffer: [document.querySelector('canvas').width, document.querySelector('canvas').height], dpr: devicePixelRatio, now: performance.now()})" > "$OUT/page.json" 2> "$OUT/page.err" || true
{ echo "end $(date -u +%FT%TZ)"; echo "skin $(skin)"
  echo "brightness $(adbt shell settings get system screen_brightness)"
  adbt shell dumpsys thermalservice | grep -m1 "Thermal Status"; } > "$OUT/host-after.txt"
adbt shell am force-stop "$PKG"
adbt shell rm -rf "/data/local/tmp/oyl4618/$LABEL"
node "$REPO/apps/mobile/tools/realistic-summary.mjs" --json "$OUT" > "$OUT/summary.json" 2> "$OUT/summary.err" || true
echo "run $LABEL done $(date +%T): $(wc -l < "$OUT/latency.txt" | tr -d ' ') latency lines, skin $(skin), since $SINCE"
