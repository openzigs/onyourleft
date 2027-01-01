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
#   2a. that each of those attestations is about THIS image (#3803's review):
#      its in-toto statement's `subject` names the digest of the pinned
#      image's manifest for the box's platform. GHCR keeps referrers in a tag
#      that anyone who can push to the package can rewrite, so it could list a
#      real, Docker-signed attestation of ANOTHER DHI beside this one; the
#      signature check alone would pass it, and its VEX would be given to the
#      scan. Every checked statement is fetched, beside the signatures;
#   2b. that each statement is the kind of attestation it was listed as
#      (#3861): the kind is read from the list's `in-toto.io/predicate-type`
#      annotation, which is not signed, so the statement's own signed
#      `predicateType` must be that same type. Otherwise a list could call an
#      SBOM the VEX document, or a VEX document the provenance. The annotation
#      must be one of the types below as a single word (#4211): the whole
#      annotation only up to whitespace round it, which `read` trims, and up
#      to a line break in it, after which the rest is a line of its own that
#      names no digest. That is not the exact comparison the mirror's
#      select_referrers makes; the signed type is still compared exactly;
#   2c. that each statement is ONE JSON value (#4211). `jq -e` judges only the
#      last value in a file, and the VEX merge below takes every value, so
#      every check of a statement requires exactly one;
#   3. that every VEX document can be fetched and is JSON. With --vex-dir DIR
#      they are kept there as ONE OpenVEX document, <name>.vex.json, for the
#      CVE scan (scripts/scan-image-cves.sh --vex). DHI serves each as an
#      in-toto statement whose `predicate` is the OpenVEX document, and Trivy
#      cannot read the statement (`unable to decode VEX`, Trivy 0.76.2, #3778),
#      so what is kept is the predicates. DHI publishes one VEX attestation
#      per vulnerability (373 for one -dev image), and until #3860 only the
#      first was kept, so the scan reported CVEs DHI had already marked
#      not_affected. Now the statements of every one, each verified as above,
#      are merged into the first document; a statement with no timestamp of
#      its own is given its document's, which OpenVEX says it inherits, so
#      the merge does not change which statement about a CVE is the latest.
#
# It prints `PASS <image>` or `FAIL <image>: <why>` per image, and exits 1 if
# any failed. It FAILS CLOSED: an image it cannot read, an attestation it
# cannot find and a key it cannot verify against are all FAIL. A signature
# by any key but Docker's is FAIL -- the throwaway-key fixture in its suite.
#
# What it does not check (#4245): that the attestations listed are all there
# are. Nothing signed says how many there are -- dhi.io's list is no more
# signed than GHCR's -- and the CVE scan runs this anonymously on the GHCR
# copy, while mirror-base-image.yml is the one workflow that logs in to dhi.io
# (REL005). So a list with a VEX document left out passes, and if that
# document held the later statement about a CVE (`affected` after an earlier
# `not_affected`), the scan believes the earlier one. Leaving one out takes
# push access to the GHCR package, and the mirror's lists_match finds on its
# next run that GHCR's list is not dhi.io's, and copies it again. That run is
# the next push to `main` that touches the mirror's paths, one started by hand,
# or the weekly one (#4272), whichever is first: so the scan can believe such
# a list for about a week. ⚠️ That window holds only while the weekly run is
# green: each week it fails adds a week. A failed run opens an issue (#4659).
#
# `--insecure-ignore-tlog=true`: DHI does not always record its signatures in
# the public transparency log (docs.docker.com/dhi/how-to/verify/), so the
# check is the signature against the committed key, not a log entry.
# `--experimental-oci11`: the signatures are OCI 1.1 referrers, as the
# keyring's README verifies them.
#
# A signature that could not be FETCHED is told apart from one that does not
# verify, and tried again (#5156). cosign 2.6.6 does not tell them apart: when
# the registry answers 429, 500 or 503 for a list of signatures, a signature's
# manifest or its payload, or drops the connection, cosign ends with `Error: no
# signatures found` and status 10, word for word what it says of a signature by
# another key and of an image with none. (Tried on 2026-12-31 against a local
# registry that answers so, and against GHCR.) What does tell them apart is
# its `-d` log, which has the registry's answer to every request. So:
#   - a signature verifies only if cosign exits 0. Nothing in the log can make
#     an image pass: it is read only after cosign has failed;
#   - it could not be fetched (DHI009) if the last answer to some request was
#     429 or 5xx, or none came, and no signature's payload was fetched. That is
#     tried again, twice at most, after 5 and then 10 seconds;
#   - everything else does not verify and is never tried again: a payload that
#     was fetched and refused, whatever else failed beside it, a 401, 403 or
#     404, and a log with no such line in it.
# Both fail. cosign's own error and the answers that were not a success go to
# stderr. The log itself is not kept or printed: it holds the addresses GHCR
# redirects a payload to, each signed for whoever has it, so every address is
# printed without its query.
#
# Needs cosign, regctl and jq, logged in to the registry the image is on
# (mirror-base-image.yml installs both, pinned by SHA-256).
#
# Rules:
#   DHI001  the image is not pinned by digest
#   DHI002  its signature does not verify against the committed key
#   DHI003  an attestation is missing or its signature does not verify
#   DHI004  a VEX document could not be fetched, is not one JSON value, or
#           its `statements` is not a list of objects
#   DHI005  the committed key is not the one recorded here
#   DHI006  the signature is for another image: its signed repository is not
#           dhi/<name>, or its signed tags do not include the tag given
#   DHI007  an attestation is about another image: its statement's subject is
#           not the pinned image's manifest for the box's platform, or the
#           statement could not be fetched as one JSON value
#   DHI008  an attestation's statement's predicateType is not the predicate
#           type its listing names
#   DHI009  a signature, the image's or an attestation's, could not be
#           fetched, so nothing is known of it
#
# A reference with no tag (`<registry>/<name>@sha256:...`) is checked for its
# signed repository only: there is no tag to look for. Every pin REL005
# accepts carries one, and so does every line `mirror-dhi-image.sh --list`
# prints, so only a reference typed by hand reaches that.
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
# The OpenVEX document in a VEX attestation: its in-toto statement's predicate.
VEX_DOCUMENT='(if type == "object" and has("predicate") then .predicate else . end)'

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

# How often cosign is asked for one signature, when it cannot be fetched.
TRIES=3
# How long one of them may take, where cosign's own limit is three minutes: a
# registry that never answers costs three of these and the two waits, 195 s.
TRY_FOR=60s
# What verify_signature returns for a signature that could not be fetched.
UNFETCHED=2

# fetch_failed <cosign's -d log>: whether cosign failed because a signature
# could not be fetched, by the rule in this file's header. The log's lines are
#   <date> <time> <-- 503 https://ghcr.io/v2/... (1.2ms)
#   <date> <time> <-- dial tcp: ... connection refused GET https://... (1.2ms)
# and cosign asks again by itself, so the LAST answer to an address counts.
# The scheme is left out because a registry on localhost is asked by https and
# then by http.
# shellcheck disable=SC2329 # called from verify_signature
fetch_failed() {
  awk '
    $3 != "<--" { next }
    { status = $4; url = $5 }
    status !~ /^[0-9][0-9][0-9]$/ {
      status = "none"
      url = ""
      for (i = 4; i < NF; i++) if (($i == "GET" || $i == "HEAD") && $(i + 1) ~ /^https?:/) url = $(i + 1)
    }
    url == "" { next }
    { sub(/^https?:\/\//, "", url); sub(/\?.*/, "", url); last[url] = status }
    END {
      for (url in last) {
        if (last[url] == "200" && url ~ /\/blobs\//) judged = 1
        if (last[url] == "none" || last[url] == "429" || last[url] ~ /^5/) failed = 1
      }
      exit !(failed && !judged)
    }' "$1"
}

# cosign_said <reference> <cosign's -d log>: its error, and each answer that was
# not a success, on stderr. An address loses its query and its user, a
# credential its value, and a line its control characters. `##[` is broken up: a
# registry's words are in these lines, and a workflow's log reads `##[...]` as a command.
# shellcheck disable=SC2329 # called from verify_signature
cosign_said() {
  grep -E '^Error: |^[^ ]+ [^ ]+ <-- ([^23]|[23][^0-9]|[23][0-9][^0-9])' "$2" | LC_ALL=C tr -d '\000-\011\013-\037\177' |
    LC_ALL=C sed -E -e 's/^[^ ]+ [^ ]+ <-- //' -e 's/\?[^ ]*/?.../g' -e 's#//[^/ ]*@#//#g' \
      -e 's/([Bb]earer|[Bb]asic) +[^ ]+/\1 .../g' -e 's/ \[body redacted.*//' -e 's/##\[/# [/g' |
    LC_ALL=C cut -c1-400 | uniq | head -n 20 |
    while IFS= read -r line; do printf 'verify-dhi-image: cosign, %s: %s\n' "$1" "${line}" >&2; done
}

# verify_signature <reference> [<file>]: 0 only if cosign verified it,
# UNFETCHED if it could not be fetched in TRIES tries, 1 otherwise. The verified
# payloads go to the file, for signed_for to read; an attestation's are not read.
# shellcheck disable=SC2329 # called through timed
verify_signature() {
  local log="${work}/cosign-${1##*@}.err" try=1
  while :; do
    cosign verify --key "${KEY}" -d --timeout "${TRY_FOR}" --experimental-oci11 --insecure-ignore-tlog=true "$1" \
      >"${2:-/dev/null}" 2>"${log}" && return 0
    cosign_said "$1" "${log}"
    fetch_failed "${log}" || return 1
    [ "${try}" -lt "${TRIES}" ] || return "${UNFETCHED}"
    printf 'verify-dhi-image: the signature of %s could not be fetched, trying again (%d of %d)\n' \
      "$1" "$((try + 1))" "${TRIES}" >&2
    sleep "$((5 * try))"
    try=$((try + 1))
  done
}

# one_value <file> <filter> [<jq option>...]: whether the file holds exactly
# one JSON value and the filter is true of it. Every check of a statement, and
# of cosign's verified payloads, goes through here (#4211, #4245): plain
# `jq -e` judges only the last value in a file.
one_value() {
  jq -e -s "${@:3}" "length == 1 and (.[0] | $2)" "$1" >/dev/null 2>&1
}

# signed_for <payloads> <dhi/name> <tag or empty>: whether one verified
# payload names that repository and, given a tag, carries it. cosign prints
# one JSON list of payloads per image.
signed_for() {
  # shellcheck disable=SC2016 # jq variables, bound by --arg
  one_value "$1" '
    any(.[];
      ((.critical.identity["docker-reference"] // "") as $reference
        | $reference == $repository or ($reference | endswith("/" + $repository)))
      and ($tag == "" or
        ((.optional.tags // "") | split(",") | map(gsub("^\\s+|\\s+$"; ""))
          | index($repository + ":" + $tag) != null)))' --arg repository "$2" --arg tag "$3"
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

# platform_digest <image>: the digest of its manifest for the box's platform,
# the digest every attestation of it must name as its subject.
# shellcheck disable=SC2329 # called through timed
platform_digest() {
  regctl image digest --platform "${PLATFORM}" "$1" > "${work}/platform" 2>/dev/null
}

# get_statement <reference> <file>: an attestation's in-toto statement, or no
# file.
# shellcheck disable=SC2329 # called through timed
get_statement() {
  regctl artifact get "$1" > "$2" 2>/dev/null || rm -f "$2"
}

# typed <statement> <predicate type>: whether the statement's own
# predicateType is that type.
typed() {
  # shellcheck disable=SC2016 # a jq variable, bound by --arg
  one_value "$1" '.predicateType == $type' --arg type "$2"
}

# about <statement> <hex digest>: whether the statement's subject names it.
about() {
  # shellcheck disable=SC2016 # a jq variable, bound by --arg
  one_value "$1" 'any(.subject[]?; .digest.sha256 == $digest)' --arg digest "$2"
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
  local image="$1" repository name tag label types type digest listed pending=() failures='' unfetched='' status=0 platform vex_files=()
  [[ "${image}" =~ ${SHAPE} ]] || { printf 'DHI001 not <registry>/<name>[:tag]@sha256:<digest>'; return 1; }
  repository="${BASH_REMATCH[1]}"
  tag="${BASH_REMATCH[4]#:}"
  name="${repository##*/}"
  timed "cosign verify ${image}" verify_signature "${image}" "${work}/payloads" || status=$?
  if [ "${status}" -eq "${UNFETCHED}" ]; then
    printf 'DHI009 the signature could not be fetched in %d tries, so it was not checked' "${TRIES}"
    return 1
  elif [ "${status}" -ne 0 ]; then
    printf 'DHI002 the signature does not verify against scripts/dhi/dhi-2.pub'
    return 1
  fi
  signed_for "${work}/payloads" "dhi/${name}" "${tag}" ||
    { printf 'DHI006 the signature is for another image: it does not name dhi/%s%s' "${name}" "${tag:+:${tag}}"; return 1; }
  if ! timed "regctl artifact list ${image} --platform ${PLATFORM}" list_referrers "${image}"; then
    printf 'DHI003 the attestations for %s could not be listed' "${PLATFORM}"
    return 1
  fi
  if ! timed "regctl image digest ${image} --platform ${PLATFORM}" platform_digest "${image}" ||
    ! platform="$(tr -d '[:space:]' < "${work}/platform")" || ! [[ "${platform}" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    printf 'DHI007 the manifest for %s could not be resolved, so no attestation can be tied to it' "${PLATFORM}"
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
    while read -r digest type extra; do
      [[ "${digest}" =~ ^sha256:[0-9a-f]{64}$ ]] || continue
      # The annotation is one word, once `read` has trimmed the whitespace round
      # it: one of two or more words is none of these.
      [ -z "${extra}" ] || continue
      # The type lists are word-split on purpose: one predicate type per word.
      # shellcheck disable=SC2086
      in_list "${type:-}" ${types} || continue
      printf '%s %s %s\n' "${label}" "${digest}" "${type}" >> "${work}/checked"
      listed=1
    done < "${work}/referrers"
    if [ "${listed}" -eq 0 ]; then
      [ "${label}" != provenance ] || label='SLSA provenance'
      printf 'DHI003 no %s attestation for %s' "${label}" "${PLATFORM}"
      return 1
    fi
  done
  while read -r label digest _; do
    rm -f "${work}/ok-${digest}" "${work}/unfetched-${digest}" "${work}/statement-${digest}"
    (
      timed "cosign verify ${repository}@${digest} (${label})" verify_signature "${repository}@${digest}"
      case "$?" in
        0) : > "${work}/ok-${digest}" ;;
        "${UNFETCHED}") : > "${work}/unfetched-${digest}" ;;
      esac
    ) &
    pending+=("$!")
    timed "regctl artifact get ${repository}@${digest} (${label})" \
      get_statement "${repository}@${digest}" "${work}/statement-${digest}" &
    pending+=("$!")
  done < "${work}/checked"
  wait "${pending[@]}"
  # Fail closed: a signature is good only if its own process said so. One that
  # does not verify is named before one that could not be fetched.
  while read -r label digest _; do
    [ -e "${work}/ok-${digest}" ] && continue
    [ "${label}" != provenance ] || label='SLSA provenance'
    if [ -e "${work}/unfetched-${digest}" ]; then
      unfetched="${unfetched:-$(printf 'DHI009 the signature of the %s attestation %s could not be fetched in %d tries, so it was not checked' "${label}" "${digest}" "${TRIES}")}"
      continue
    fi
    failures="${failures:-$(printf 'DHI003 the %s attestation %s is not signed with the DHI key' "${label}" "${digest}")}"
  done < "${work}/checked"
  failures="${failures:-${unfetched}}"
  [ -z "${failures}" ] || { printf '%s' "${failures}"; return 1; }
  # Every VEX document, not only the first (#3860).
  while read -r label digest _; do
    [ "${label}" = VEX ] || continue
    if ! [ -s "${work}/statement-${digest}" ] ||
      ! one_value "${work}/statement-${digest}" "${VEX_DOCUMENT}"' | (.statements // []) | type == "array" and all(.[]; type == "object")'; then
      printf 'DHI004 the VEX document %s could not be fetched as JSON with a list of statements' "${digest}"
      return 1
    fi
    vex_files+=("${work}/statement-${digest}")
  done < "${work}/checked"
  # Before any statement is kept or believed: each is about this image, and
  # is the kind of attestation it was listed as.
  while read -r label digest type; do
    [ "${label}" != provenance ] || label='SLSA provenance'
    if ! about "${work}/statement-${digest}" "${platform#sha256:}"; then
      printf 'DHI007 the %s attestation %s is not about this image: its statement could not be fetched as one JSON value, or its subject is not %s, the manifest for %s' \
        "${label}" "${digest}" "${platform}" "${PLATFORM}"
      return 1
    fi
    if ! typed "${work}/statement-${digest}" "${type}"; then
      printf 'DHI008 the %s attestation %s is listed as %s, but its signed statement'"'"'s predicateType is not' \
        "${label}" "${digest}" "${type}"
      return 1
    fi
  done < "${work}/checked"
  # Each file is one value (one_value above), so each is one document here.
  [ -z "${vex_dir}" ] ||
    jq -s "map(${VEX_DOCUMENT})"'
      | .[0] + {statements: [.[] | .timestamp as $t | (.statements // [])[]
          | if $t == null or has("timestamp") then . else . + {timestamp: $t} end]}' \
      "${vex_files[@]}" > "${vex_dir}/${name}.vex.json"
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
