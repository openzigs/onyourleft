#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only: the tablet's runs, in the order named. Every run starts from a
# cool-down, a run already summarised is skipped, and the chain stops at once if
# somebody has picked the tablet up.
#
#   OYL_RUNS=<dir outside the repository> chain.sh B10 A10 cold S1 S2 S3 S4 S5
#   OYL_RUNS=<dir> OYL_SURVIVORS=light,air,surfaces,planting,models chain.sh Bf10 As10 Asf10
#
#   B10 / A10     the before and every step together, 10 minutes, the top rung held
#   Bf10 / Af10   the same pair with the quality ladder free
#   S1 … S5       each step with the ones before it, 5 minutes, the rung held
#   B5b           the before again, 5 minutes, to see how far the session has drifted
#   As10 / Asf10  the steps that survived (OYL_SURVIVORS), held and free, 10 minutes
#   cold          five cold loads each of the before and of every step together
source "$(dirname "$0")/env.sh"
set -u
cd "$(dirname "$0")"
ALL='light,air,surfaces,planting,models,rest'
KEPT="${OYL_SURVIVORS:-$ALL}"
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
step() { # label query seconds cool-down-minutes
  [ -f "$RUNS/$1/summary.json" ] && { echo "have $1"; return 0; }
  ./cool.sh "${OYL_COOL_TO:-26.5}" "$4" || exit 3
  ./run.sh "$1" "$2" "$3" || exit 3
}
for stage in "$@"; do
  case "$stage" in
    B10) step B10 '&ladder=0' 600 8 ;;
    A10) step A10 "&ladder=0&spike=$ALL&spikelight=small" 600 8 ;;
    B5b) step B5b '&ladder=0' 300 5 ;;
    Bf10) step Bf10 '' 600 8 ;;
    Af10) step Af10 "&spike=$ALL&spikelight=small" 600 8 ;;
    As10) step As10 "&ladder=0&spike=$KEPT&spikelight=small" 600 8 ;;
    Asf10) step Asf10 "&spike=$KEPT&spikelight=small" 600 8 ;;
    S1) step S1 '&ladder=0&spike=light&spikelight=small' 300 5 ;;
    S2) step S2 '&ladder=0&spike=light,air&spikelight=small' 300 5 ;;
    S3) step S3 '&ladder=0&spike=light,air,surfaces&spikelight=small' 300 5 ;;
    S4) step S4 '&ladder=0&spike=light,air,surfaces,planting&spikelight=small' 300 5 ;;
    S5) step S5 '&ladder=0&spike=light,air,surfaces,planting,models&spikelight=small' 300 5 ;;
    cold)
      [ -f "$RUNS/cold/done" ] || {
        ./cool.sh "${OYL_COOL_TO:-26.5}" 6 || exit 3
        ./cold.sh 5 || exit 3
        touch "$RUNS/cold/done"
      } ;;
    *) echo "chain: no stage $stage"; exit 2 ;;
  esac
done
adbt shell am force-stop "$PKG"
adbt shell input keyevent KEYCODE_SLEEP
echo "chain done $(date +%T)"
