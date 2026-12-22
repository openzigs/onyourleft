#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only: the tablet's whole set, about two hours. Every run starts from a
# cool-down, and the chain stops at once if somebody has picked the tablet up.
#   OYL_RUNS=<dir outside the repository> chain.sh
source "$(dirname "$0")/env.sh"
set -u
cd "$(dirname "$0")"
ALL='light,air,surfaces,planting,models,rest'
# AH1: the screen stays on while the tablet is on any charger. The shell holds no wake
# lock on a harness page, and on a dock the 2-minute screen timeout ended the first
# attempt at a run. The setting is put back to what it was, however the chain ends.
STAY=$(adbt shell settings get global stay_on_while_plugged_in | tr -d '[:space:]')
restore() {
  adbt shell settings put global stay_on_while_plugged_in "$STAY"
  adbt forward --remove "tcp:$OYL_DEVTOOLS_PORT" >/dev/null 2>&1 || true
  echo "stay_on_while_plugged_in back to $STAY"
}
trap restore EXIT
adbt shell settings put global stay_on_while_plugged_in 7
step() { # label query seconds [cool-down minutes]
  [ -f "$RUNS/$1/summary.json" ] && { echo "have $1"; return 0; }
  ./cool.sh "${OYL_COOL_TO:-26.5}" "${4:-8}" || exit 3
  ./run.sh "$1" "$2" "$3" || exit 3
}
step B10 '&ladder=0' 600
step A10 "&ladder=0&spike=$ALL&spikelight=small" 600
[ -f "$RUNS/cold/done" ] || { ./cool.sh "${OYL_COOL_TO:-26.5}" 6 || exit 3; ./cold.sh 5 || exit 3; touch "$RUNS/cold/done"; }
step Bf10 '' 600
step Af10 "&spike=$ALL&spikelight=small" 600
step S1 '&ladder=0&spike=light&spikelight=small' 300 5
step S2 '&ladder=0&spike=light,air&spikelight=small' 300 5
step S3 '&ladder=0&spike=light,air,surfaces&spikelight=small' 300 5
step S4 '&ladder=0&spike=light,air,surfaces,planting&spikelight=small' 300 5
step S5 '&ladder=0&spike=light,air,surfaces,planting,models&spikelight=small' 300 5
adbt shell am force-stop "$PKG"
adbt shell input keyevent KEYCODE_SLEEP
echo "chain done $(date +%T)"
