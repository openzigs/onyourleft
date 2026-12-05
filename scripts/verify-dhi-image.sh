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
#   3. that the VEX document can be fetched and is JSON. With --vex-dir DIR it
#      is kept there as <name>.vex.json for the CVE scan
#      (scripts/scan-image-cves.sh --vex).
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

verify_signature() {
  cosign verify --key "${KEY}" --experimental-oci11 --insecure-ignore-tlog=true "$1" >/dev/null 2>"${work}/cosign.err"
}

# attestation <repository> <reference> <label> <types...>: verify every
# attestation of one of the types; answers the first one's digest on stdout.
attestation() {
  local repository="$1" reference="$2" label="$3" type digests digest first=''
  shift 3
  for type in "$@"; do
    digests="$(regctl artifact list "${reference}" --platform "${PLATFORM}" \
      --filter-annotation "in-toto.io/predicate-type=${type}" \
      --format '{{range .Descriptors}}{{println .Digest}}{{end}}' 2>/dev/null)" || continue
    for digest in ${digests}; do
      [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] || continue
      verify_signature "${repository}@${digest}" || {
        printf 'DHI003 the %s attestation %s is not signed with the DHI key' "${label}" "${digest}"
        return 1
      }
      first="${first:-${digest}}"
    done
  done
  [ -n "${first}" ] || { printf 'DHI003 no %s attestation for %s' "${label}" "${PLATFORM}"; return 1; }
  printf '%s' "${first}"
}

# verify <image>: prints the reason and fails, or succeeds silently.
verify() {
  local image="$1" repository name answer
  [[ "${image}" =~ ${SHAPE} ]] || { printf 'DHI001 not <registry>/<name>[:tag]@sha256:<digest>'; return 1; }
  repository="${BASH_REMATCH[1]}"
  name="${repository##*/}"
  verify_signature "${image}" || { printf 'DHI002 the signature does not verify against scripts/dhi/dhi-2.pub'; return 1; }
  # The type lists are word-split on purpose: one predicate type per word.
  # shellcheck disable=SC2086
  answer="$(attestation "${repository}" "${image}" 'SLSA provenance' ${PROVENANCE})" ||
    { printf '%s' "${answer}"; return 1; }
  # shellcheck disable=SC2086
  answer="$(attestation "${repository}" "${image}" SBOM ${SBOM})" || { printf '%s' "${answer}"; return 1; }
  # shellcheck disable=SC2086
  answer="$(attestation "${repository}" "${image}" VEX ${VEX})" || { printf '%s' "${answer}"; return 1; }
  if ! regctl artifact get "${repository}@${answer}" > "${work}/vex.json" 2>/dev/null ||
    ! [ -s "${work}/vex.json" ] || ! jq empty "${work}/vex.json" >/dev/null 2>&1; then
    printf 'DHI004 the VEX document %s could not be fetched as JSON' "${answer}"
    return 1
  fi
  [ -z "${vex_dir}" ] || cp "${work}/vex.json" "${vex_dir}/${name}.vex.json"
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
