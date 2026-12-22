#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Spike #4618 only, never merged: every still of spike 0050, into a directory
# outside the repository. Build the page first:
#   pnpm exec vite build --config vite.browser.config.ts
#   bash tools/spike-4618/capture-all.sh ~/Development/oyl-4618-screenshots [s0 s1 …]
set -euo pipefail
out="${1:?where the pictures go}"
shift
steps=("$@")
[ "${#steps[@]}" -gt 0 ] || steps=(s0 s1 s2 s3 s4 s5 s6)
declare -a query=(
  "s0="
  "s1=&spike=light"
  "s2=&spike=light,air"
  "s3=&spike=light,air,surfaces"
  "s4=&spike=light,air,surfaces,planting"
  "s5=&spike=light,air,surfaces,planting,models"
  "s6=&spike=light,air,surfaces,planting,models,rest"
)
for step in "${steps[@]}"; do
  for each in "${query[@]}"; do
    [ "${each%%=*}" = "$step" ] || continue
    node --import ./tools/ts-extensionless-resolve.mjs tools/spike-4618/capture.ts \
      --out "$out" --label "$step" --query "${each#*=}"
  done
done
