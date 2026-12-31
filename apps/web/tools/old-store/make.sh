#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Writes apps/web/tools/old-store/<tag>.json: a device as that RELEASE's own code
# left it, with made-up rides (content.ts). old-store.test.ts opens it with
# today's code.
#
#   bash apps/web/tools/old-store/make.sh v0.10.0
#
# Needs the tag, Node and pnpm, and installs the release's own dependencies in a
# throwaway checkout. NOT a gate: a release does not change, so its file does not.
# Two runs differ in the keys made for the device and what they signed, and in
# nothing else.
set -euo pipefail

tag="${1:?usage: make.sh <release tag>}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$(git -C "${here}" rev-parse --show-toplevel)"
git -C "${root}" rev-parse --verify --quiet "refs/tags/${tag}^{commit}" >/dev/null || {
  echo "make.sh: no tag ${tag} here: git fetch origin tag ${tag}" >&2
  exit 1
}

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
git -C "${root}" archive "refs/tags/${tag}" | tar -x -C "${work}"

tool="${work}/apps/web/tools/old-store"
mkdir -p "${tool}"
cp "${here}/content.ts" "${here}/fields.ts" "${here}/rows.ts" "${here}/storage.ts" "${tool}/"
cp "${here}/write-device.ts" "${tool}/write-device.test.ts"
echo "${tag}" > "${tool}/release.txt"

(
  cd "${work}"
  pnpm install --frozen-lockfile --ignore-scripts --prefer-offline >&2
  pnpm exec vitest run --project web apps/web/tools/old-store/write-device.test.ts >&2
  node apps/web/tools/old-store/fields.ts >&2
)
(cd "${root}" && pnpm exec prettier --parser json --stdin-filepath "${here}/${tag}.json") \
  < "${tool}/device.json" > "${work}/formatted.json"
mv "${work}/formatted.json" "${here}/${tag}.json"
echo "Wrote apps/web/tools/old-store/${tag}.json"
