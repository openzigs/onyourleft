#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# verify-dhi-pins.sh -- verify every Docker Hardened Image the repository pins,
# in the required check (#3778; #3779's review, F2).
#
# REL005 (scripts/check-repo-rules.sh) lets apps/instance/Dockerfile and
# apps/instance/deploy/vps/ name an image under ghcr.io/openzigs/dhi/, and
# IMG008 (scripts/check-instance-image.sh) holds the Dockerfile's bases there.
# Both read a NAME, and a name under that path proves nothing: any workflow a
# branch adds with `packages: write` can push an image there, and a pull
# request can then pin its digest. So the path is trusted because each pinned
# digest verifies, here, before a pull request can merge: every
# ghcr.io/openzigs/dhi/<name>:<tag>@<digest> those files name -- read by
# `scripts/mirror-dhi-image.sh --list`, the list the mirror itself works from,
# which asks no registry -- is given to scripts/verify-dhi-image.sh on GHCR:
# Docker's signature against the committed key, the signed name and tag
# (DHI006), and the provenance, SBOM and VEX attestations.
#
# Anonymous: the mirror's packages are public, as every pull outside the
# mirror workflow needs them to be. Needs cosign, regctl and jq (rules.yml
# installs the first two, pinned by SHA-256, in the `checks` shard).
#
# Rules:
#   DHP001  the pins could not be listed
#   DHP002  a pin does not verify: the verifier's FAIL line says why
#   DHP003  no pin was listed although apps/instance/Dockerfile is there:
#           since #3778 it always pins two, so an empty list means the listing
#           broke, not that there is nothing to verify (#3803's review)
#
# Its own suite, with a stand-in verifier:
#   bash scripts/verify-dhi-pins.test.sh
#
# Run: bash scripts/verify-dhi-pins.sh

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIRROR='ghcr.io/openzigs/dhi'

fail() {
  printf 'verify-dhi-pins: %s\n' "$1" >&2
  exit 1
}

# The listing's own reason (a DHM line) goes to the log on stderr.
pins="$(bash "${ROOT}/scripts/mirror-dhi-image.sh" --list)" ||
  fail 'DHP001 the pinned Docker Hardened Images could not be listed (scripts/mirror-dhi-image.sh --list).'
references=()
while IFS= read -r pin; do
  [ -n "${pin}" ] && references+=("${MIRROR}/${pin}")
done <<< "${pins}"
if [ "${#references[@]}" -eq 0 ]; then
  [ -f "${ROOT}/apps/instance/Dockerfile" ] &&
    fail "DHP003 no ${MIRROR}/ pin was listed, but apps/instance/Dockerfile is there and pins its bases there; the listing is broken."
  printf 'verify-dhi-pins: nothing names a %s/ image; nothing to verify.\n' "${MIRROR}"
  exit 0
fi

bash "${ROOT}/scripts/verify-dhi-image.sh" "${references[@]}" ||
  fail "DHP002 a pinned Docker Hardened Image does not verify (the FAIL line above); nothing may pin it."
printf 'verify-dhi-pins: %s pinned Docker Hardened Image(s) verified on %s/.\n' "${#references[@]}" "${MIRROR}"
