#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only, never merged: the baked light's two pictures re-encoded as
# WebP at quality 70 and the same size in texels, for `spikelight=small`. The
# PNG a bake dumps is lossless and four channels; this is what a shipped file
# would be nearer to. Needs `cwebp`.
#
#   bash tools/spike-4618/shrink-light.sh [route id]
set -euo pipefail
route="${1:-central-park}"
dir="$(cd "$(dirname "$0")/../.." && pwd)/public/spike-4618"
cwebp -quiet -q 70 "$dir/$route.light-sun.png" -o "$dir/$route.light-sun.webp"
cwebp -quiet -q 70 "$dir/$route.light-sky.png" -o "$dir/$route.light-sky.webp"
sed -e "s/$route.light-sun.png/$route.light-sun.webp/" -e "s/$route.light-sky.png/$route.light-sky.webp/" \
  "$dir/$route.light.json" > "$dir/$route.light-small.json"
wc -c "$dir/$route".light-s*.png "$dir/$route".light-s*.webp
