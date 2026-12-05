#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# verify-dhi-image.sh -- verify a Docker Hardened Image before it is pinned or
# copied (#3776).
#
# The owner's ruling of 2026-12-05 on #3776: the hosted box runs Docker
# Hardened Images (DHI), copied by digest to ghcr.io/openzigs/dhi/ by
# .github/workflows/mirror-base-image.yml, and each is verified first. This is
# that verification, for each image given, pinned by digest:
#
#   1. its signature, with cosign, against Docker's DHI public key COMMITTED
#      at scripts/dhi/dhi-2.pub -- the trust anchor. It is not fetched at run
#      time: a key fetched from the registry it vouches for vouches for
#      nothing. Read on 2026-12-05 from three places that agree byte for byte
#      (SHA-256 in DHI_KEY_SHA256 below): https://dhi.io/keyring/latest.pub,
#      https://registry.scout.docker.com/keyring/dhi/latest.pub, and
#      publickey/dhi-2.pub (= dhi-latest.pub) in
#      github.com/docker-hardened-images/keyring at commit d6b11e0, Apache-2.0;
#   2. that it carries a SLSA provenance, an SBOM and an OpenVEX attestation
#      for the platform the box runs (DHI_PLATFORM, linux/amd64 by default),
#      each signed with the same key: listed with `regctl artifact list` by
#      their `in-toto.io/predicate-type` annotation, as the keyring's README
#      lists them, and each attestation's own signature verified with cosign;
#   1a. that the payload that signature covers names the image it is meant to
#      be (#3778, #3779's review F7 and F8): Docker signs each DHI with its
#      repository, `critical.identity.docker-reference` (`.../dhi/node`), and
#      every tag it was published under, `optional.tags`
#      (`dhi/node:26.14.0-debian13,...`). The repository must be dhi/<name>,
#      <name> being the last part of the reference given, and when the
#      reference has a tag, the signed tags must include dhi/<name>:<tag>. So
#      a digest of another DHI -- the `-dev` image under the runtime tag, caddy
#      under node, any DHI-signed image under any name -- fails, though Docker
#      signed it. Read from the signature, not by resolving the tag: a DHI tag
#      is rebuilt and moves on, while the pinned digest's signed tags do not
#      change;
#   3. that the VEX document can be fetched and is JSON. With --vex-dir DIR it
#      is kept there as <name>.vex.json for the CVE scan
#      (scripts/scan-image-cves.sh --vex). DHI serves it as an in-toto
#      statement whose `predicate` is the OpenVEX document, and Trivy cannot
#      read the statement (`unable to decode VEX`, Trivy 0.76.2, #3778), so
#      what is kept is the predicate.
#
# It prints `PASS <image>` or `FAIL <image>: <why>` per image, and exits 1 if
# any failed. It FAILS CLOSED: an image it cannot read, an attestation it
# cannot find and a key it cannot verify against are all FAIL. A signature
# by any key but Docker's is FAIL -- the throwaway-key fixture in its suite.
#
# `--insecure-ignore-tlog=true`: DHI does not always record its signatures in
# the public transparency log (docs.docker.com/dhi/how-to/verify/), so the
# check is the signature against the committed key, not a log entry.
# `--experimental-oci11`: the signatures are OCI 1.1 referrers, as the
# keyring's README verifies them.
#
# Needs cosign, regctl and jq, logged in to the registry the image is on
# (mirror-base-image.yml installs both, pinned by SHA-256).
#
# Rules:
#   DHI001  the image is not pinned by digest
#   DHI002  its signature does not verify against the committed key
#   DHI003  an attestation is missing or its signature does not verify
#   DHI004  the VEX document could not be fetched, or is not JSON
#   DHI005  the committed key is not the one recorded here
#   DHI006  the signature is for another image: its signed repository is not
#           dhi/<name>, or its signed tags do not include the tag given
#
# Its own suite, with a fake `cosign` and `regctl` on PATH:
#   bash scripts/verify-dhi-image.test.sh
#
# Run: bash scripts/verify-dhi-image.sh [--vex-dir DIR] <registry>/<name>[:tag]@sha256:<digest>...

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KEY="${ROOT}/scripts/dhi/dhi-2.pub"
DHI_KEY_SHA256='1d02bbccf149283ae6288d96264dcad3fb23ee1911d90324a48eab28e4cb8a5f'
PLATFORM="${DHI_PLATFORM:-linux/amd64}"
SHAPE='^([a-z0-9.-]+(:[0-9]+)?/[a-z0-9]+([._/-][a-z0-9]+)*)(:[A-Za-z0-9_][A-Za-z0-9._-]*)?@(sha256:[0-9a-f]{64})$'
# Each attestation: a label, then the predicate types that satisfy it.
PROVENANCE='https://slsa.dev/provenance/v0.2 https://slsa.dev/provenance/v1'
SBOM='https://cyclonedx.org/bom https://cyclonedx.org/bom/v1.6 https://cyclonedx.org/bom/v1.5 https://spdx.dev/Document https://scout.docker.com/sbom/v0.1'
VEX='https://openvex.dev/ns/v0.2.0 https://openvex.dev/ns'

vex_dir=''
if [ "${1:-}" = --vex-dir ]; then
  vex_dir="${2:-}"
  shift 2 || true
  if [ -z "${vex_dir}" ] || ! mkdir -p "${vex_dir}"; then
    printf 'verify-dhi-image: --vex-dir needs a directory\n' >&2
    exit 2
  fi
fi
[ "$#" -gt 0 ] || { printf 'usage: verify-dhi-image.sh [--vex-dir DIR] <image@sha256:digest>...\n' >&2; exit 2; }

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}
if [ "$(sha256_of "${KEY}" 2>/dev/null)" != "${DHI_KEY_SHA256}" ]; then
  printf 'FAIL (every image): DHI005 scripts/dhi/dhi-2.pub is not the DHI key read on 2026-12-05; nothing was verified.\n'
  exit 1
fi

work="$(mktemp -d)" || exit 1
trap 'rm -rf "${work}"' EXIT

# timed <what> <command...>: runs the command and says on stderr how long it
# took. The first run of the dhi job (run 47551650850) spent 16 minutes on one
# image and its log could not say where; these lines can.
timed() {
  local what="$1" started="${SECONDS}" status
  shift
  "$@"
  status=$?
  printf 'verify-dhi-image: %4ds %s\n' "$((SECONDS - started))" "${what}" >&2
  return "${status}"
}

# verify_signature <reference> [<file>]: the verified payloads go to the
# file, for signed_for to read; an attestation's are not read.
# shellcheck disable=SC2329 # called through timed
verify_signature() {
  cosign verify --key "${KEY}" --experimental-oci11 --insecure-ignore-tlog=true "$1" \
    >"${2:-/dev/null}" 2>"${work}/cosign-${1##*@}.err"
}

# signed_for <payloads> <dhi/name> <tag or empty>: whether one verified
# payload names that repository and, given a tag, carries it.
signed_for() {
  jq -e --arg repository "$2" --arg tag "$3" '
    any(.[];
      ((.critical.identity["docker-reference"] // "") as $reference
        | $reference == $repository or ($reference | endswith("/" + $repository)))
      and ($tag == "" or
        ((.optional.tags // "") | split(",") | map(gsub("^\\s+|\\s+$"; ""))
          | index($repository + ":" + $tag) != null)))' "$1" >/dev/null 2>&1
}

# list_referrers <image>: <digest> <predicate type>, one referrer of the box's
# platform per line; a referrer with no predicate type (a signature) has an
# empty second word and matches nothing.
# shellcheck disable=SC2329 # called through timed
list_referrers() {
  regctl artifact list "$1" --platform "${PLATFORM}" \
    --format '{{range .Descriptors}}{{println .Digest (index .Annotations "in-toto.io/predicate-type")}}{{end}}' \
    > "${work}/referrers" 2>/dev/null
}

# get_vex <reference>: the VEX document, or no file.
# shellcheck disable=SC2329 # called through timed
get_vex() {
  regctl artifact get "$1" > "${work}/vex.json" 2>/dev/null || rm -f "${work}/vex.json"
}

# in_list <word> <words...>: whether the first word is one of the others.
in_list() {
  local word="$1"
  shift
  case " $* " in *" ${word} "*) return 0 ;; esac
  return 1
}

# verify <image>: prints the reason and fails, or succeeds silently.
#
# Every request to dhi.io is slow (see `timed`), so this asks as few as it can
# and asks the independent ones at once, without dropping a check:
#   - ONE `regctl artifact list` for the box's platform, with each referrer's
#     predicate type, filtered here -- not one listing per predicate type
#     (the first version asked nine), each of which resolved the index again;
#   - the signature of every attestation that is checked, verified by
#     concurrent cosign processes, with the VEX document fetched beside them;
#     every one must succeed, and one that did not finish is a failure.
verify() {
  local image="$1" repository name tag label types type digest listed pending=() failures='' first_vex=''
  [[ "${image}" =~ ${SHAPE} ]] || { printf 'DHI001 not <registry>/<name>[:tag]@sha256:<digest>'; return 1; }
  repository="${BASH_REMATCH[1]}"
  tag="${BASH_REMATCH[4]#:}"
  name="${repository##*/}"
  timed "cosign verify ${image}" verify_signature "${image}" "${work}/payloads" ||
    { printf 'DHI002 the signature does not verify against scripts/dhi/dhi-2.pub'; return 1; }
  signed_for "${work}/payloads" "dhi/${name}" "${tag}" ||
    { printf 'DHI006 the signature is for another image: it does not name dhi/%s%s' "${name}" "${tag:+:${tag}}"; return 1; }
  if ! timed "regctl artifact list ${image} --platform ${PLATFORM}" list_referrers "${image}"; then
    printf 'DHI003 the attestations for %s could not be listed' "${PLATFORM}"
    return 1
  fi
  # Each label's attestations, every one of which must verify.
  : > "${work}/checked"
  for label in provenance SBOM VEX; do
    case "${label}" in
      provenance) types="${PROVENANCE}" ;;
      SBOM) types="${SBOM}" ;;
      VEX) types="${VEX}" ;;
    esac
    listed=0
    while read -r digest type _; do
      [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] || continue
      # The type lists are word-split on purpose: one predicate type per word.
      # shellcheck disable=SC2086
      in_list "${type:-}" ${types} || continue
      printf '%s %s\n' "${label}" "${digest}" >> "${work}/checked"
      listed=1
      [ "${label}" != VEX ] || first_vex="${first_vex:-${digest}}"
    done < "${work}/referrers"
    if [ "${listed}" -eq 0 ]; then
      [ "${label}" != provenance ] || label='SLSA provenance'
      printf 'DHI003 no %s attestation for %s' "${label}" "${PLATFORM}"
      return 1
    fi
  done
  while read -r label digest; do
    rm -f "${work}/ok-${digest}"
    ( timed "cosign verify ${repository}@${digest} (${label})" verify_signature "${repository}@${digest}" &&
      : > "${work}/ok-${digest}" ) &
    pending+=("$!")
  done < "${work}/checked"
  rm -f "${work}/vex.json"
  timed "regctl artifact get ${repository}@${first_vex}" get_vex "${repository}@${first_vex}" &
  pending+=("$!")
  wait "${pending[@]}"
  # Fail closed: a signature is good only if its own process said so.
  while read -r label digest; do
    [ -e "${work}/ok-${digest}" ] && continue
    [ "${label}" != provenance ] || label='SLSA provenance'
    failures="${failures:-$(printf 'DHI003 the %s attestation %s is not signed with the DHI key' "${label}" "${digest}")}"
  done < "${work}/checked"
  [ -z "${failures}" ] || { printf '%s' "${failures}"; return 1; }
  if ! [ -s "${work}/vex.json" ] || ! jq empty "${work}/vex.json" >/dev/null 2>&1; then
    printf 'DHI004 the VEX document %s could not be fetched as JSON' "${first_vex}"
    return 1
  fi
  [ -z "${vex_dir}" ] ||
    jq 'if type == "object" and has("predicate") then .predicate else . end' "${work}/vex.json" \
      > "${vex_dir}/${name}.vex.json"
}

failed=0
for image in "$@"; do
  if reason="$(verify "${image}")"; then
    printf 'PASS %s\n' "${image}"
  else
    printf 'FAIL %s: %s\n' "${image}" "${reason}"
    failed=1
  fi
done
exit "${failed}"
