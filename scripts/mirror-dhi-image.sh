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
#   mirror-dhi-image.sh                   (a push to main, and every week: #4272)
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
# copied under that tag. A digest GHCR already serves, that verifies there
# and whose referrer lists match dhi.io's (#3861, below) is not copied again;
# one GHCR serves that does NOT verify (a copy cut off part-way), or whose
# lists differ, is verified on dhi.io and copied again.
#
# The copy is three, so that only the box's platform's referrers travel
# (DHI_PLATFORM, linux/amd64 by default, as verify-dhi-image.sh reads it):
#   1. the index with every platform's manifests and layers, and no referrers.
#      Every platform is copied because the pinned digest is the INDEX's, and
#      an index whose children are missing is not that digest;
#   2. the index's own referrers (its signature);
#   3. of the box's platform's manifest's referrers, only those
#      verify-dhi-image.sh checks: the SLSA provenance, SBOM and VEX
#      attestations (CHECKED_TYPES), each with its signature. The rest (Docker
#      Scout's test, virus and verification-summary attestations, ...) stay on
#      dhi.io.
# Steps 2 and 3 copy each referrer by digest with its own referrers, DHI_COPY_JOBS
# at a time (8 by default), each bounded by DHI_COPY_TIMEOUT seconds (180),
# and say how long each took. --force-recursive, so that a referrer a cut-off
# copy left on GHCR is pushed again and its signature listed again (#3855).
#
# Why the referrer lists are written here (#3855): GHCR has no referrers API,
# so regctl keeps each subject's referrers in a fallback tag,
# sha256-<subject's hex>, which it reads, adds one entry to and writes back
# once per referrer it pushes. With hundreds of referrers, entries are lost:
# after run 47678104627 copied golang:1.27.4-debian13-dev, whose linux/amd64
# manifest has 2 provenance, 3 SBOM and 373 VEX attestations on dhi.io, GHCR's
# list named 1, 1 and 58 of them, though the manifests left out were on GHCR.
# regctl serialises its own writes, so the loss is a read of the tag that
# missed the write before it. And a referrer a cut-off copy had already pushed
# is not pushed again, so its entry is never added back. So once a subject's
# referrers are copied, its list is written in ONE put, from dhi.io's listing,
# and read back until GHCR serves every entry (DHI_READBACK_TRIES times,
# DHI_READBACK_DELAY seconds apart). A selection from dhi.io that is EMPTY is
# refused, so a short listing never overwrites a whole one (#3861).
#
# And a list a cut-off run left lossy can still verify -- the verifier needs
# one provenance, SBOM and VEX, not all of them -- so a copy GHCR already
# serves is not taken on its verification alone (#3861): on every run, GHCR's
# list for the index and for the box's platform is compared with dhi.io's
# selection, and when the two name different referrers, or either cannot be
# read, the image is verified on dhi.io and copied again, which writes both
# lists whole.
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
#   DHM006  DHI_COPY_JOBS, DHI_COPY_TIMEOUT or DHI_READBACK_TRIES is not a
#           whole number of at least 1, or DHI_READBACK_DELAY is not a whole
#           number (#3861)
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

# The predicate types verify-dhi-image.sh checks: its PROVENANCE, SBOM and
# VEX lists, one word each (the suite checks they match).
CHECKED_TYPES='https://slsa.dev/provenance/v0.2 https://slsa.dev/provenance/v1
https://cyclonedx.org/bom https://cyclonedx.org/bom/v1.6 https://cyclonedx.org/bom/v1.5 https://spdx.dev/Document https://scout.docker.com/sbom/v0.1
https://openvex.dev/ns/v0.2.0 https://openvex.dev/ns'
JOBS="${DHI_COPY_JOBS:-8}"
REFERRER_TIMEOUT="${DHI_COPY_TIMEOUT:-180}"
READBACK_TRIES="${DHI_READBACK_TRIES:-5}"
READBACK_DELAY="${DHI_READBACK_DELAY:-3}"
# DHM006 (#3861): a knob that is not a number would reach xargs -P, timeout,
# the read-back's count and sleep, and fail there, or not at all.
[[ "${JOBS}" =~ ^[1-9][0-9]{0,3}$ && "${REFERRER_TIMEOUT}" =~ ^[1-9][0-9]{0,5}$ &&
  "${READBACK_TRIES}" =~ ^[1-9][0-9]{0,3}$ && "${READBACK_DELAY}" =~ ^[0-9]{1,4}$ ]] ||
  fail "DHM006 DHI_COPY_JOBS, DHI_COPY_TIMEOUT and DHI_READBACK_TRIES must each be a whole number of at least 1, and DHI_READBACK_DELAY a whole number of seconds."

# copy_referrer <name> <digest>: one referrer and its own referrers, within
# the timeout, saying how long it took. Run by xargs, so exported.
copy_referrer() {
  local started="${SECONDS}" status
  # -k: a regctl that ignores SIGTERM is killed 10 s later, not left to hold
  # the job to its own limit (#3861).
  timeout -k 10 "${REFERRER_TIMEOUT}" regctl image copy --referrers --force-recursive \
    "${SOURCE}/$1@$2" "${MIRROR}/$1@$2" >/dev/null
  status=$?
  if [ "${status}" -eq 124 ]; then
    printf 'mirror-dhi-image: %4ds referrer %s TIMED OUT after %ss\n' "$((SECONDS - started))" "$2" "${REFERRER_TIMEOUT}" >&2
  elif [ "${status}" -eq 137 ]; then
    # 128 + SIGKILL: what `timeout -k` returns when SIGTERM was ignored.
    printf 'mirror-dhi-image: %4ds referrer %s TIMED OUT after %ss and was killed\n' "$((SECONDS - started))" "$2" "${REFERRER_TIMEOUT}" >&2
  else
    printf 'mirror-dhi-image: %4ds referrer %s\n' "$((SECONDS - started))" "$2" >&2
  fi
  return "${status}"
}
export -f copy_referrer
export SOURCE MIRROR REFERRER_TIMEOUT

# select_referrers <name> <subject> [<types>]: prints the subject's referrers
# on dhi.io -- those of the given predicate types, or all of them -- as a JSON
# list of descriptors, or fails. A digest must be the whole string: `\A` and
# `\z`, because jq's `$` also matches before a trailing newline (#3861). An
# empty selection fails, so it can never be written over a whole list.
select_referrers() {
  local listed selected
  listed="$(regctl artifact list "${SOURCE}/$1@$2" --format '{{json .Descriptors}}')" || return 1
  selected="$(jq -c --arg types "${3:-}" '
    [.[]? | (.annotations["in-toto.io/predicate-type"] // "") as $type
      | select($types == "" or ($types | split("\\s+"; null) | any(length > 0 and . == $type)))]
    | if all(.[]; (.digest | type) == "string" and (.digest | test("\\Asha256:[0-9a-f]{64}\\z"))) then . else error("digest") end' \
    <<< "${listed}")" || return 1
  if [ "$(jq length <<< "${selected}")" -eq 0 ]; then
    printf 'mirror-dhi-image: dhi.io lists no referrer of %s to copy; GHCR'"'"'s list is left as it is.\n' "$2" >&2
    return 1
  fi
  printf '%s\n' "${selected}"
}

# ghcr_lists <name> <subject>: the digests GHCR lists for the subject, one per
# line, or fails.
ghcr_lists() {
  regctl artifact list "${MIRROR}/$1@$2" --format '{{range .Descriptors}}{{println .Digest}}{{end}}' 2>/dev/null
}

# copy_referrers <name> <subject> [<types>]: the subject's selected referrers
# copied to GHCR, then GHCR's list of them written in one put and read back
# (see above).
copy_referrers() {
  local name="$1" subject="$2" types="${3:-}" listed selected digest missing try=1 started="${SECONDS}"
  selected="$(select_referrers "${name}" "${subject}" "${types}")" || return 1
  # shellcheck disable=SC2016 # expanded by the bash that xargs starts
  jq -r '.[].digest' <<< "${selected}" | xargs -I{} -P "${JOBS}" bash -c 'copy_referrer "$1" "$2"' _ "${name}" {} ||
    return 1
  jq -c '{schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: .}' <<< "${selected}" |
    regctl manifest put --content-type application/vnd.oci.image.index.v1+json \
      "${MIRROR}/${name}:sha256-${subject#sha256:}" || return 1
  while :; do
    listed="$(ghcr_lists "${name}" "${subject}")" || listed=''
    missing=0
    for digest in $(jq -r '.[].digest' <<< "${selected}"); do
      grep -qxF -- "${digest}" <<< "${listed}" || missing=$((missing + 1))
    done
    [ "${missing}" -ne 0 ] || break
    if [ "${try}" -ge "${READBACK_TRIES}" ]; then
      printf 'mirror-dhi-image: GHCR still does not list %d of the referrers of %s after %d reads.\n' \
        "${missing}" "${subject}" "${try}" >&2
      return 1
    fi
    try=$((try + 1))
    sleep "${READBACK_DELAY}"
  done
  printf 'mirror-dhi-image: %4ds %d referrer(s) of %s, listed on GHCR\n' \
    "$((SECONDS - started))" "$(jq length <<< "${selected}")" "${subject}" >&2
}

# lists_match <name> <digest>: whether GHCR lists exactly the referrers this
# script would write for the index and for the box's platform -- dhi.io's
# selection, by digest -- so a lossy list a cut-off run left is found though
# the copy verifies (#3861). Anything it cannot read is a mismatch.
lists_match() {
  local name="$1" digest="$2" platform subject types selected listed
  platform="$(regctl image digest --platform "${PLATFORM}" "${SOURCE}/${name}@${digest}" 2>/dev/null)" || return 1
  [[ "${platform}" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  for subject in "${digest}" "${platform}"; do
    types=''
    [ "${subject}" = "${digest}" ] || types="${CHECKED_TYPES}"
    selected="$(select_referrers "${name}" "${subject}" "${types}" 2>/dev/null)" || return 1
    listed="$(ghcr_lists "${name}" "${subject}")" || return 1
    [ "$(jq -r '.[].digest' <<< "${selected}" | LC_ALL=C sort -u)" = "$(grep -v '^$' <<< "${listed}" | LC_ALL=C sort -u)" ] ||
      return 1
  done
}

# copy <name> <tag> <digest>: the three copies above.
copy() {
  local name="$1" tag="$2" digest="$3" platform
  regctl image copy "${SOURCE}/${name}@${digest}" "${MIRROR}/${name}:${tag}" || return 1
  copy_referrers "${name}" "${digest}" || return 1
  platform="$(regctl image digest --platform "${PLATFORM}" "${SOURCE}/${name}@${digest}")" || return 1
  [[ "${platform}" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  copy_referrers "${name}" "${platform}" "${CHECKED_TYPES}"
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
    if ! verify "${tagged_target}"; then
      printf 'mirror-dhi-image: %s is on GHCR but does not verify; copying it again.\n' "${tagged_target}"
    elif ! lists_match "${name}" "${digest}"; then
      printf 'mirror-dhi-image: %s verifies, but GHCR does not list the referrers dhi.io lists for it; copying it again.\n' "${tagged_target}"
    else
      printf 'mirror-dhi-image: already mirrored %s\n' "${target}"
      printf 'mirror-dhi-image: PINNED %s/%s:%s@%s\n' "${MIRROR}" "${name}" "${tag}" "${digest}"
      continue
    fi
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
