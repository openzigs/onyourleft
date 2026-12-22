#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Spike #4618 only: N cold loads of the before and the after, turn about; the time to
# the first realistic frame from the page's own clock.
#   cold.sh N
source "$(dirname "$0")/env.sh"
set -eu
AFTER='&spike=light,air,surfaces,planting,models,rest&spikelight=small'
if awake; then echo "cold: the tablet is awake; somebody has it. Stopping."; exit 3; fi
mkdir -p "$RUNS/cold"
for i in $(seq 1 "$1"); do
  for each in "before=" "after=$AFTER"; do
    "$(dirname "$0")/open.sh" "https://localhost/realistic.html?town=central-park&panel=0&ladder=0&date=2026-06-21&seconds=2&at=100${each#*=}" >/dev/null
    sleep 28
    if ! ours_in_front; then echo "cold: the spike's app is not in front. Stopping."; exit 3; fi
    echo "{\"label\":\"${each%%=*}\",\"run\":$i,\"page\":$(node "$PROBE" "JSON.stringify({first: (window.__oylRealistic || {}).firstFrameMs, done: (window.__oylRealistic || {}).result !== undefined, light: window.__oylSpike ? window.__oylSpike.reading().light?.bakeMs : null})")}" >> "$RUNS/cold/cold.jsonl"
    adbt shell am force-stop "$PKG"
    sleep 4
  done
done
adbt shell input keyevent KEYCODE_SLEEP
cat "$RUNS/cold/cold.jsonl"
