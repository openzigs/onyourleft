# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only, never merged: what every tablet script here shares. The
# device is whichever one adb sees, or ANDROID_SERIAL; nothing names one.
export ANDROID_HOME="${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"
export PATH="$HOME/.nvm/versions/node/v26.13.0/bin:$PATH"
# The spike's own package: it installs BESIDE the owner's app and shares nothing with it.
export PKG=dev.openzigs.onyourleft.spike4618
export OWNER_PKG=dev.openzigs.onyourleft
export ACTIVITY=dev.openzigs.onyourleft.MainActivity
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../../../.." && pwd)"
export REPO
export RUNS="${OYL_RUNS:?a directory outside the repository for the runs}"
export PROBE="$REPO/apps/mobile/tools/webview-probe.mjs"
export OYL_DEVTOOLS_PORT=9226
adbt() { "$ANDROID_HOME/platform-tools/adb" "$@"; }
skin() {
  adbt shell dumpsys thermalservice | awk '/Current temperatures from HAL/{f=1;next} /Current cooling/{f=0} f' |
    grep -m1 VIRTUAL-SKIN | sed -E 's/.*mValue=([0-9.]+).*/\1/'
}
# Somebody is using the tablet when it is awake at a moment these scripts left it asleep,
# or when what is in front is not the spike's own app at a moment they left that in front.
# Every script that would take the screen asks first, and stops the chain if so.
awake() { adbt shell dumpsys power | grep -m1 'mWakefulness=' | grep -q 'Awake'; }
ours_in_front() { adbt shell dumpsys window | grep -m1 'mCurrentFocus' | grep -q "$PKG"; }
