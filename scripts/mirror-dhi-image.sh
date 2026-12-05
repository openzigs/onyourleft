#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# mirror-dhi-image.sh -- copy Docker Hardened Images from dhi.io to the
# project's GHCR mirror, ghcr.io/openzigs/dhi/, verified on both sides (#3776).
#
# The owner's ruling of 2026-12-05 on #3776: dhi.io takes a Docker login, and
# that login is the repository secret DOCKERHUB_TOKEN, which only
# .github/workflows/mirror-base-image.yml's dhi job uses, on `main` (WF002). Everything else --
# the box, CI, every Dockerfile -- pulls the GHCR copy anonymously, by digest
# (REL005, scripts/check-repo-rules.sh).
#
# Two ways to run it:
#
#   mirror-dhi-image.sh <name>:<tag>...   (the workflow's `dhi_images` input)
#     Resolves each tag on dhi.io to its digest, verifies it, copies it, and
#     prints the pinned reference to write into a Dockerfile or compose file:
#     how a new image or a bump starts, before any file names it.
#
#   mirror-dhi-image.sh                   (every push to main)
#     Every ghcr.io/openzigs/dhi/<name>:<tag>@<digest> that apps/instance/Dockerfile
#     and apps/instance/deploy/vps/ name, so a pin that landed is mirrored.
#
# For each image: verify it on dhi.io (scripts/verify-dhi-image.sh: the
# signature against the committed DHI key, the provenance, SBOM and VEX
# attestations); copy it BY DIGEST with `regctl image copy --referrers`, so the
# signature and attestations travel with it and every digest is preserved;
# then verify the copy on GHCR the same way, which is the read-back: a copy
# whose attestations did not arrive fails there. A digest GHCR already serves
# is not copied again, only verified.
#
# Needs regctl, cosign and jq, logged in to dhi.io and ghcr.io (the workflow
# does that).
#
# Rules:
#   DHM001  an argument is not <name>:<tag>
#   DHM002  a tag could not be resolved to a digest on dhi.io
#   DHM003  the image on dhi.io did not verify
#   DHM004  the copy failed
#   DHM005  the copy on GHCR did not verify
#
# Its own suite, with a fake `regctl` and verifier:
#   bash scripts/mirror-dhi-image.test.sh
#
# Run: bash scripts/mirror-dhi-image.sh [<name>:<tag>...]

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE='dhi.io'
MIRROR='ghcr.io/openzigs/dhi'
NAME_TAG='^([a-z0-9]+([._-][a-z0-9]+)*):([A-Za-z0-9_][A-Za-z0-9._-]*)$'
PINNED="^${MIRROR//./\\.}/([a-z0-9]+([._-][a-z0-9]+)*):([A-Za-z0-9_][A-Za-z0-9._-]*)@(sha256:[0-9a-f]{64})\$"

fail() {
  printf 'mirror-dhi-image: %s\n' "$1" >&2
  exit 1
}

verify() {
  bash "${ROOT}/scripts/verify-dhi-image.sh" "$1"
}

# name<TAB>tag<TAB>digest, one image per line.
images=()
if [ "$#" -gt 0 ]; then
  for argument in "$@"; do
    [[ "${argument}" =~ ${NAME_TAG} ]] ||
      fail "DHM001 '${argument}' is not <name>:<tag>, a DHI repository and tag such as node:26.14.0-debian13."
    name="${BASH_REMATCH[1]}"
    tag="${BASH_REMATCH[3]}"
    digest="$(regctl image digest "${SOURCE}/${name}:${tag}" 2>/dev/null)"
    [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] ||
      fail "DHM002 ${SOURCE}/${name}:${tag} did not resolve to a digest (no such tag, or not logged in to ${SOURCE})."
    images+=("${name}"$'\t'"${tag}"$'\t'"${digest}")
  done
else
  files=("${ROOT}/apps/instance/Dockerfile")
  if [ -d "${ROOT}/apps/instance/deploy/vps" ]; then
    while IFS= read -r file; do files+=("${file}"); done < <(find "${ROOT}/apps/instance/deploy/vps" -type f | LC_ALL=C sort)
  fi
  while IFS= read -r reference; do
    [[ "${reference}" =~ ${PINNED} ]] || continue
    line="${BASH_REMATCH[1]}"$'\t'"${BASH_REMATCH[3]}"$'\t'"${BASH_REMATCH[4]}"
    case " ${images[*]+"${images[*]}"} " in
      *" ${line} "*) ;;
      *) images+=("${line}") ;;
    esac
  done < <(grep -ohE "${MIRROR//./\\.}/[a-z0-9._-]+:[A-Za-z0-9_][A-Za-z0-9._-]*@sha256:[0-9a-f]{64}" "${files[@]}" 2>/dev/null | LC_ALL=C sort -u)
  if [ "${#images[@]}" -eq 0 ]; then
    printf 'mirror-dhi-image: nothing names a %s/ image yet; nothing to mirror.\n' "${MIRROR}"
    exit 0
  fi
fi

for image in "${images[@]}"; do
  IFS=$'\t' read -r name tag digest <<< "${image}"
  source="${SOURCE}/${name}@${digest}"
  target="${MIRROR}/${name}@${digest}"
  if regctl manifest head "${target}" >/dev/null 2>&1; then
    printf 'mirror-dhi-image: already mirrored %s\n' "${target}"
  else
    verify "${source}" || fail "DHM003 ${source} did not verify; it is not copied."
    regctl image copy --referrers --force-recursive "${source}" "${MIRROR}/${name}:${tag}" ||
      fail "DHM004 could not copy ${source} to ${MIRROR}/${name}:${tag}."
  fi
  verify "${target}" ||
    fail "DHM005 ${target} does not verify after the copy: its signature or attestations did not arrive."
  printf 'mirror-dhi-image: PINNED %s/%s:%s@%s\n' "${MIRROR}" "${name}" "${tag}" "${digest}"
done
