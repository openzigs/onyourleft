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
# Three ways to run it:
#
#   mirror-dhi-image.sh <name>:<tag>...   (the workflow's `dhi_images` input)
#     Resolves each tag on dhi.io to its digest, verifies it, copies it, and
#     prints the pinned reference to write into a Dockerfile or compose file:
#     how a new image or a bump starts, before any file names it.
#
#   mirror-dhi-image.sh <name>:<tag>@sha256:<digest>...
#     The same, for a digest already known: nothing is resolved.
#
#   mirror-dhi-image.sh                   (every push to main)
#     Every ghcr.io/openzigs/dhi/<name>:<tag>@<digest> that apps/instance/Dockerfile
#     and apps/instance/deploy/vps/ name, so a pin that landed is mirrored.
#
# `--list` in front of any of them prints what would be mirrored, one argument
# per line, and asks no registry: the workflow runs one job per line, so one
# slow image cannot spend the others' time (the first run, 47551650850, spent
# its whole 20 minutes on the first of four).
#
# For each image: verify it on dhi.io (scripts/verify-dhi-image.sh: the
# signature against the committed DHI key, the provenance, SBOM and VEX
# attestations); copy it BY DIGEST, so every digest is preserved; then verify
# the copy on GHCR the same way, which is the read-back: a copy whose
# attestations did not arrive fails there. Both are verified WITH the tag
# (#3778; #3779's review, F7): verify-dhi-image.sh requires the signature
# Docker made for that digest to name dhi/<name> and to carry <tag>, so a
# digest written beside the wrong tag -- the `-dev` image's under the runtime
# tag -- fails as DHI006 on every run, a push to main included, and is never
# copied under that tag. A digest GHCR already serves and
# that verifies there is not copied again; one GHCR serves that does NOT
# verify (a copy cut off part-way) is verified on dhi.io and copied again.
#
# The copy is three, so that only the box's platform's referrers travel
# (DHI_PLATFORM, linux/amd64 by default, as verify-dhi-image.sh reads it):
#   1. the index with every platform's manifests and layers, and no referrers.
#      Every platform is copied because the pinned digest is the INDEX's, and
#      an index whose children are missing is not that digest;
#   2. the index's own referrers (its signature), each by digest with its
#      referrers;
#   3. the box's platform's manifest by digest with its referrers -- every
#      attestation of that platform and each attestation's signature.
# `regctl image copy --referrers` on the index would also copy every other
# platform's attestations and signatures (a DHI carries up to 16 per
# platform), and --force-recursive re-sent what was already there.
#
# Needs regctl, cosign and jq, logged in to dhi.io and ghcr.io (the workflow
# does that).
#
# Rules:
#   DHM001  an argument is not <name>:<tag>[@sha256:<digest>]
#   DHM002  a tag could not be resolved to a digest on dhi.io
#   DHM003  the image on dhi.io did not verify
#   DHM004  the copy failed
#   DHM005  the copy on GHCR did not verify
#
# Its own suite, with a fake `regctl` and verifier:
#   bash scripts/mirror-dhi-image.test.sh
#
# Run: bash scripts/mirror-dhi-image.sh [--list] [<name>:<tag>[@sha256:<digest>]...]

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SOURCE='dhi.io'
MIRROR='ghcr.io/openzigs/dhi'
NAME_TAG='^([a-z0-9]+([._-][a-z0-9]+)*):([A-Za-z0-9_][A-Za-z0-9._-]*)(@(sha256:[0-9a-f]{64}))?$'
PLATFORM="${DHI_PLATFORM:-linux/amd64}"
PINNED="^${MIRROR//./\\.}/([a-z0-9]+([._-][a-z0-9]+)*):([A-Za-z0-9_][A-Za-z0-9._-]*)@(sha256:[0-9a-f]{64})\$"

fail() {
  printf 'mirror-dhi-image: %s\n' "$1" >&2
  exit 1
}

verify() {
  bash "${ROOT}/scripts/verify-dhi-image.sh" "$1"
}

# copy <name> <tag> <digest>: the three copies above.
copy() {
  local name="$1" tag="$2" digest="$3" platform referrer referrers
  regctl image copy "${SOURCE}/${name}@${digest}" "${MIRROR}/${name}:${tag}" || return 1
  referrers="$(regctl artifact list "${SOURCE}/${name}@${digest}" \
    --format '{{range .Descriptors}}{{println .Digest}}{{end}}')" || return 1
  for referrer in ${referrers}; do
    [[ "${referrer}" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
    regctl image copy --referrers "${SOURCE}/${name}@${referrer}" "${MIRROR}/${name}@${referrer}" || return 1
  done
  platform="$(regctl image digest --platform "${PLATFORM}" "${SOURCE}/${name}@${digest}")" || return 1
  [[ "${platform}" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  regctl image copy --referrers "${SOURCE}/${name}@${platform}" "${MIRROR}/${name}@${platform}"
}

# name<TAB>tag<TAB>digest, one image per line.
list=0
if [ "${1:-}" = --list ]; then
  list=1
  shift
fi

images=()
if [ "$#" -gt 0 ]; then
  for argument in "$@"; do
    [[ "${argument}" =~ ${NAME_TAG} ]] ||
      fail "DHM001 '${argument}' is not <name>:<tag>[@sha256:<digest>], a DHI repository and tag such as node:26.14.0-debian13."
    name="${BASH_REMATCH[1]}"
    tag="${BASH_REMATCH[3]}"
    digest="${BASH_REMATCH[5]}"
    if [ "${list}" -eq 1 ]; then
      printf '%s\n' "${argument}"
      continue
    fi
    [ -n "${digest}" ] || digest="$(regctl image digest "${SOURCE}/${name}:${tag}" 2>/dev/null)"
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
    printf 'mirror-dhi-image: nothing names a %s/ image yet; nothing to mirror.\n' "${MIRROR}" >&2
    exit 0
  fi
fi
[ "${list}" -eq 0 ] || {
  for image in ${images[@]+"${images[@]}"}; do
    IFS=$'\t' read -r name tag digest <<< "${image}"
    printf '%s:%s@%s\n' "${name}" "${tag}" "${digest}"
  done
  exit 0
}

for image in "${images[@]}"; do
  IFS=$'\t' read -r name tag digest <<< "${image}"
  source="${SOURCE}/${name}@${digest}"
  target="${MIRROR}/${name}@${digest}"
  # What is verified: the same digest, with the tag it is pinned under.
  tagged_source="${SOURCE}/${name}:${tag}@${digest}"
  tagged_target="${MIRROR}/${name}:${tag}@${digest}"
  if regctl manifest head "${target}" >/dev/null 2>&1; then
    if verify "${tagged_target}"; then
      printf 'mirror-dhi-image: already mirrored %s\n' "${target}"
      printf 'mirror-dhi-image: PINNED %s/%s:%s@%s\n' "${MIRROR}" "${name}" "${tag}" "${digest}"
      continue
    fi
    printf 'mirror-dhi-image: %s is on GHCR but does not verify; copying it again.\n' "${tagged_target}"
  fi
  started="${SECONDS}"
  verify "${tagged_source}" || fail "DHM003 ${tagged_source} did not verify; it is not copied."
  printf 'mirror-dhi-image: %4ds verified %s\n' "$((SECONDS - started))" "${source}" >&2
  started="${SECONDS}"
  copy "${name}" "${tag}" "${digest}" ||
    fail "DHM004 could not copy ${source} to ${MIRROR}/${name}:${tag} with the ${PLATFORM} referrers."
  printf 'mirror-dhi-image: %4ds copied %s\n' "$((SECONDS - started))" "${source}" >&2
  verify "${tagged_target}" ||
    fail "DHM005 ${tagged_target} does not verify after the copy: its signature or attestations did not arrive. It stays on GHCR under its digest, which nothing may pin until it verifies: delete that version in the package's settings on GHCR, or run this again to copy it again."
  printf 'mirror-dhi-image: PINNED %s/%s:%s@%s\n' "${MIRROR}" "${name}" "${tag}" "${digest}"
done
