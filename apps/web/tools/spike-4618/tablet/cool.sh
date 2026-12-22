#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Spike #4618 only: the spike's app stopped, the screen off, until the skin is at or
# under $1 degrees C or $2 minutes have gone (validation 0002's AH3, with a time limit).
source "$(dirname "$0")/env.sh"
adbt shell am force-stop "$PKG"
adbt shell input keyevent KEYCODE_SLEEP
END=$(( $(date +%s) + ${2:-10} * 60 ))
sleep 20
while [ "$(date +%s)" -lt "$END" ]; do
  if awake; then echo "cool: the tablet was woken; somebody has it. Stopping."; exit 3; fi
  T=$(skin)
  echo "$(date +%T) skin=$T"
  if awk "BEGIN{exit !($T <= $1)}"; then exit 0; fi
  sleep 30
done
echo "cool-down ran out of time at skin=$(skin)"
