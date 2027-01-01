#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/mirror-dhi-image.sh -- #3776.
#
# Each case copies the script into a throwaway repository beside a Dockerfile,
# with a stand-in scripts/verify-dhi-image.sh (whose own suite is
# verify-dhi-image.test.sh) and a fake `regctl` first on PATH. The stand-in
# verifier refuses exactly the references listed in ${tmp}/fake/unverified,
# and those in ${tmp}/fake/unverified-until-copy until the fake regctl has
# copied something (a copy cut off part-way, repaired by the next run).
# Every call is appended to ${tmp}/fake/calls, so a case can say what the
# script ASKED, and in what order. Nothing reaches a registry.
#
# The fake's referrers (#3855): dhi.io lists ${tmp}/fake/listing-<digest>
# (JSON descriptors) for a subject; GHCR lists the digests of the referrer
# list the script PUT for it, ${tmp}/fake/put-<hex>, except for the first
# ${tmp}/fake/stale-reads reads, which list nothing (GHCR serving a stale tag).
# A fake `timeout` (#3922) records each bound and holds only a copy made to
# hang to it, with the real `timeout`; every other command runs unbounded.
#
# Run: bash scripts/mirror-dhi-image.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

pass=0
fail=0
tmp=""
out=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap cleanup EXIT

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

D1='sha256:1111111111111111111111111111111111111111111111111111111111111111'
D2='sha256:2222222222222222222222222222222222222222222222222222222222222222'
PLAT='sha256:3333333333333333333333333333333333333333333333333333333333333333'
SIG='sha256:5555555555555555555555555555555555555555555555555555555555555555'
DEV="ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@${D1}"
RUN="ghcr.io/openzigs/dhi/node:26.14.0-debian13@${D2}"

# Two attestations of each kind the verifier checks would be overkill: one
# provenance, one SBOM, two VEX, and two kinds it does not check.
PROV='sha256:6666666666666666666666666666666666666666666666666666666666666666'
SBOM='sha256:7777777777777777777777777777777777777777777777777777777777777777'
VEX1='sha256:8888888888888888888888888888888888888888888888888888888888888888'
VEX2='sha256:9999999999999999999999999999999999999999999999999999999999999999'
TESTS='sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
VSUM='sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'

# descriptor <digest> [<predicate type>]: one referrer as regctl lists it.
descriptor() {
  if [ -n "${2:-}" ]; then
    jq -cn --arg d "$1" --arg t "$2" '{mediaType: "application/vnd.oci.image.manifest.v1+json", digest: $d,
      size: 1000, artifactType: "application/vnd.in-toto+json", annotations: {"in-toto.io/predicate-type": $t}}'
  else
    jq -cn --arg d "$1" '{mediaType: "application/vnd.oci.image.manifest.v1+json", digest: $d, size: 500,
      artifactType: "application/vnd.dev.cosign.artifact.sig.v1+json"}'
  fi
}

# set_listing <subject> <descriptor>...: what dhi.io lists for the subject.
set_listing() {
  local subject="$1"
  shift
  printf '%s\n' "$@" | jq -s -c . > "${tmp}/fake/listing-${subject}"
}

# ghcr_lists <D1|D2|PLAT> <digest>...: the referrer list GHCR serves for that
# subject, as if a run had put it.
ghcr_lists() {
  local subject="${!1}"
  shift
  printf '%s\n' "$@" | jq -R -s -c '{manifests: [split("\n")[] | select(length > 0) | {digest: .}]}' \
    > "${tmp}/fake/put-${subject#sha256:}"
}

new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts" "${tmp}/repo/apps/instance" "${tmp}/bin" "${tmp}/fake/running"
  cp "${SCRIPT_DIR}/mirror-dhi-image.sh" "${tmp}/repo/scripts/mirror-dhi-image.sh"
  printf 'FROM %s AS install\nFROM %s\n' "${DEV}" "${RUN}" > "${tmp}/repo/apps/instance/Dockerfile"
  : > "${tmp}/fake/calls"
  : > "${tmp}/fake/unverified"
  : > "${tmp}/fake/mirrored"
  : > "${tmp}/fake/unverified-until-copy"
  printf '0\n' > "${tmp}/fake/copy"
  : > "${tmp}/fake/copy-referrers-fails"
  : > "${tmp}/fake/copy-referrers-hangs"
  : > "${tmp}/fake/copy-referrers-killed"
  : > "${tmp}/fake/list-fails"
  : > "${tmp}/fake/concurrency"
  printf '0\n' > "${tmp}/fake/stale-reads"
  for index in "${D1}" "${D2}"; do set_listing "${index}" "$(descriptor "${SIG}")"; done
  set_listing "${PLAT}" \
    "$(descriptor "${PROV}" https://slsa.dev/provenance/v0.2)" \
    "$(descriptor "${SBOM}" https://cyclonedx.org/bom/v1.6)" \
    "$(descriptor "${VEX1}" https://openvex.dev/ns/v0.2.0)" \
    "$(descriptor "${TESTS}" https://scout.docker.com/tests/v0.1)" \
    "$(descriptor "${VEX2}" https://openvex.dev/ns/v0.2.0)" \
    "$(descriptor "${VSUM}" https://slsa.dev/verification_summary/v1)"
  printf '%s\n' "node:26.14.0-debian13-dev ${D1}" "node:26.14.0-debian13 ${D2}" > "${tmp}/fake/tags"
  cat > "${tmp}/repo/scripts/verify-dhi-image.sh" <<'FAKE'
#!/usr/bin/env bash
printf 'verify %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
if grep -qxF -- "$1" "${OYL_FAKE_DIR}/unverified"; then printf 'FAIL %s: DHI002\n' "$1"; exit 1; fi
if grep -qxF -- "$1" "${OYL_FAKE_DIR}/unverified-until-copy" && ! [ -e "${OYL_FAKE_DIR}/copied" ]; then
  printf 'FAIL %s: DHI002\n' "$1"
  exit 1
fi
printf 'PASS %s\n' "$1"
FAKE
  cat > "${tmp}/bin/regctl" <<FAKE
#!/usr/bin/env bash
PLAT='${PLAT}'
FAKE
  cat >> "${tmp}/bin/regctl" <<'FAKE'
fake="${OYL_FAKE_DIR}"
printf 'regctl %s\n' "$*" >> "${fake}/calls"
case "$1 $2" in
  'image digest')
    if [ "$3" = --platform ]; then printf '%s\n' "${PLAT}"; exit 0; fi
    tag="${3#dhi.io/}"
    awk -v t="${tag}" '$1 == t { print $2; found = 1 } END { exit !found }' "${fake}/tags" ;;
  'manifest head') grep -qxF -- "$3" "${fake}/mirrored" ;;
  'manifest put')
    # manifest put --content-type <type> <name>:sha256-<hex>, the list on stdin.
    # With ${fake}/put-fails, the list is stored but the put still answers
    # with an error (#3861), so only the exit status can catch it.
    cat > "${fake}/put-${5##*:sha256-}"
    [ ! -e "${fake}/put-fails" ] || exit 1 ;;
  'artifact list')
    subject="${3##*@}"
    case "$3" in
      dhi.io/*)
        ! grep -qxF -- "$3" "${fake}/list-fails" || exit 1
        cat "${fake}/listing-${subject}" 2>/dev/null || printf 'null\n' ;;
      *)
        stale="$(cat "${fake}/stale-reads")"
        if [ "${stale}" -gt 0 ]; then printf '%s\n' "$((stale - 1))" > "${fake}/stale-reads"; exit 0; fi
        jq -r '.manifests[].digest' "${fake}/put-${subject#sha256:}" 2>/dev/null ;;
    esac ;;
  'image copy')
    if [ "$3" = --referrers ]; then
      # How many referrer copies run at once: with ${fake}/slow, each lasts a
      # moment, so the ones running together see each other.
      : > "${fake}/running/${5##*@}"
      ls "${fake}/running" | wc -l | tr -d ' ' >> "${fake}/concurrency"
      [ ! -e "${fake}/slow" ] || sleep 0.3
      ! grep -qxF -- "$5" "${fake}/copy-referrers-hangs" || sleep 30
      rm -f "${fake}/running/${5##*@}"
      ! grep -qxF -- "$5" "${fake}/copy-referrers-fails"
      exit
    fi
    code="$(cat "${fake}/copy")"
    [ "${code}" = 0 ] && printf 'ghcr.io/openzigs/dhi/%s\n' "${3#dhi.io/}" >> "${fake}/mirrored" && : > "${fake}/copied"
    exit "${code}" ;;
  *) printf 'fake regctl: unexpected %s\n' "$*" >&2; exit 99 ;;
esac
FAKE
  chmod +x "${tmp}/bin/regctl"
  # #3922: a fake `timeout` too, which records the bound it was given and
  # holds to it ONLY the copy made to hang. A healthy copy runs unbounded:
  # with DHI_COPY_TIMEOUT=1 the real one also bounded every healthy copy, and
  # on a loaded runner one of those crossed the second and was the one named.
  # The hung copy still gets the real `timeout`, at the script's own bound.
  cat > "${tmp}/bin/timeout" <<FAKE
#!/usr/bin/env bash
REAL_TIMEOUT='$(command -v timeout)'
FAKE
  cat >> "${tmp}/bin/timeout" <<'FAKE'
printf 'timeout %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
for argument in "$@"; do
  if grep -qxF -- "${argument}" "${OYL_FAKE_DIR}/copy-referrers-hangs"; then exec "${REAL_TIMEOUT}" "$@"; fi
  # A copy that ignored SIGTERM, as `timeout -k` reports it (#3861).
  if grep -qxF -- "${argument}" "${OYL_FAKE_DIR}/copy-referrers-killed"; then exit 137; fi
done
[ "$1" != -k ] || shift 2
shift
exec "$@"
FAKE
  chmod +x "${tmp}/bin/timeout"
}

set_fake() { printf '%s\n' "$2" > "${tmp}/fake/$1"; }
run_mirror() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" DHI_READBACK_DELAY=0 \
    bash "${tmp}/repo/scripts/mirror-dhi-image.sh" "$@" 2>&1)"
  code=$?
}
assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}
assert_asked() {
  if grep -qF -- "$2" "${tmp}/fake/calls"; then ok "$1"; else bad "$1 (never asked '$2')"; fi
}
assert_not_asked() {
  if grep -qF -- "$2" "${tmp}/fake/calls"; then bad "$1 (asked '$2')"; else ok "$1"; fi
}
# assert_order <name> <earlier> <later>: both asked, the first before the second.
assert_order() {
  local first second
  first="$(grep -nF -- "$2" "${tmp}/fake/calls" | head -n 1 | cut -d: -f1)"
  second="$(grep -nF -- "$3" "${tmp}/fake/calls" | head -n 1 | cut -d: -f1)"
  if [ -n "${first}" ] && [ -n "${second}" ] && [ "${first}" -lt "${second}" ]; then ok "$1"; else bad "$1"; fi
}

# --- By tag (the workflow's input) -------------------------------------------------

new_fixture
run_mirror node:26.14.0-debian13
assert_exit 'a tag resolves, verifies, copies and verifies again' 0
assert_says 'and prints the reference to pin' "PINNED ${RUN}"
assert_asked 'resolving the tag on dhi.io' 'regctl image digest dhi.io/node:26.14.0-debian13'
assert_order 'verifying dhi.io'"'"'s image BEFORE copying it' "verify dhi.io/node:26.14.0-debian13@${D2}" 'regctl image copy'
assert_asked 'copying the index by digest, every platform' \
  "regctl image copy dhi.io/node@${D2} ghcr.io/openzigs/dhi/node:26.14.0-debian13"
assert_asked 'with the index'"'"'s signature' \
  "regctl image copy --referrers --force-recursive dhi.io/node@${SIG} ghcr.io/openzigs/dhi/node@${SIG}"
assert_asked 'finding the box'"'"'s platform' "regctl image digest --platform linux/amd64 dhi.io/node@${D2}"
for attestation in "${PROV}" "${SBOM}" "${VEX1}" "${VEX2}"; do
  assert_asked "and that platform's checked attestations, each with its signature: ${attestation}" \
    "regctl image copy --referrers --force-recursive dhi.io/node@${attestation} ghcr.io/openzigs/dhi/node@${attestation}"
done
assert_not_asked 'not every platform'"'"'s referrers of the index' "--referrers dhi.io/node@${D2}"
assert_not_asked 'nor every referrer of the platform at once' "--referrers dhi.io/node@${PLAT}"
assert_not_asked 'nor a forced re-send of the index and its layers' "--force-recursive dhi.io/node@${D2}"

new_fixture
run_mirror "node:26.14.0-debian13@${D2}"
assert_exit 'a tag with its digest verifies, copies and verifies again' 0
assert_says 'printing the reference to pin' "PINNED ${RUN}"
assert_not_asked 'without resolving the tag' 'regctl image digest dhi.io/node:'
assert_order 'and verifying the copy on GHCR after it' 'regctl image copy' "verify ${RUN}"

new_fixture
set_fake unverified "dhi.io/node:26.14.0-debian13@${D2}"
run_mirror node:26.14.0-debian13
assert_exit 'an image that does not verify on dhi.io fails' 1
assert_says 'as DHM003' "DHM003 dhi.io/node:26.14.0-debian13@${D2} did not verify; it is not copied."
assert_says 'with the verifier'"'"'s own FAIL line' "FAIL dhi.io/node:26.14.0-debian13@${D2}: DHI002"
assert_not_asked 'and is not copied' 'regctl image copy'

new_fixture
set_fake unverified "${RUN}"
run_mirror node:26.14.0-debian13
assert_exit 'a copy that does not verify on GHCR fails' 1
assert_says 'as DHM005' "DHM005 ${RUN} does not verify after the copy"
assert_says 'saying the copy stays on GHCR and how to remove it' "delete that version in the package's settings on GHCR"
if grep -qF 'PINNED' <<< "${out}"; then bad 'and prints no reference to pin'; else ok 'and prints no reference to pin'; fi

new_fixture
set_fake copy 1
run_mirror node:26.14.0-debian13
assert_exit 'a copy that fails fails' 1
assert_says 'as DHM004' "DHM004 could not copy dhi.io/node@${D2}"

for referrer in "${SIG}" "${VEX2}"; do
  new_fixture
  set_fake copy-referrers-fails "dhi.io/node@${referrer}"
  run_mirror node:26.14.0-debian13
  assert_exit "a referrer copy that fails fails: ${referrer}" 1
  assert_says 'as DHM004' "DHM004 could not copy dhi.io/node@${D2} to ghcr.io/openzigs/dhi/node:26.14.0-debian13 with the linux/amd64 referrers."
  if grep -qF 'PINNED' <<< "${out}"; then bad 'and prints no reference to pin'; else ok 'and prints no reference to pin'; fi
done

new_fixture
run_mirror node:27-debian13
assert_exit 'a tag dhi.io does not have fails' 1
assert_says 'as DHM002' 'DHM002 dhi.io/node:27-debian13 did not resolve to a digest'

for argument in 'node' 'dhi.io/node:26' 'node:26 ; rm -rf /' "node@${D1}" 'Node:26' '../node:26'; do
  new_fixture
  run_mirror "${argument}"
  assert_exit "an argument that is not <name>:<tag> fails: '${argument}'" 1
  assert_says 'as DHM001' 'DHM001'
  assert_not_asked 'before asking any registry' 'regctl'
done

# --- Which referrers travel, and GHCR's list of them (#3855) ----------------------

new_fixture
run_mirror node:26.14.0-debian13
assert_exit 'the copy with the checked attestations succeeds' 0
assert_not_asked 'Docker Scout'"'"'s test attestation stays on dhi.io' "dhi.io/node@${TESTS}"
assert_not_asked 'and so does the verification summary' "dhi.io/node@${VSUM}"
assert_asked 'the platform'"'"'s referrer list is written in one put' \
  "regctl manifest put --content-type application/vnd.oci.image.index.v1+json ghcr.io/openzigs/dhi/node:sha256-${PLAT#sha256:}"
if [ "$(jq -r '[.manifests[].digest] | join(" ")' "${tmp}/fake/put-${PLAT#sha256:}" 2>/dev/null)" = "${PROV} ${SBOM} ${VEX1} ${VEX2}" ]; then
  ok 'naming exactly the attestations copied, in dhi.io'"'"'s order'
else
  bad 'naming exactly the attestations copied, in dhi.io'"'"'s order'
fi
if [ "$(jq -r '.manifests[2].annotations["in-toto.io/predicate-type"]' "${tmp}/fake/put-${PLAT#sha256:}" 2>/dev/null)" = https://openvex.dev/ns/v0.2.0 ]; then
  ok 'with each one'"'"'s predicate type, which the verifier filters on'
else
  bad 'with each one'"'"'s predicate type, which the verifier filters on'
fi
if [ "$(jq -r '.mediaType, (.manifests | length)' "${tmp}/fake/put-${D2#sha256:}" 2>/dev/null | paste -sd ' ' -)" = 'application/vnd.oci.image.index.v1+json 1' ]; then
  ok 'and the index'"'"'s list, naming its signature'
else
  bad 'and the index'"'"'s list, naming its signature'
fi
assert_order 'only after every referrer is copied' \
  "regctl image copy --referrers --force-recursive dhi.io/node@${VEX2}" "ghcr.io/openzigs/dhi/node:sha256-${PLAT#sha256:}"
assert_order 'and read back from GHCR before the copy is verified' \
  "regctl artifact list ghcr.io/openzigs/dhi/node@${PLAT}" "verify ${RUN}"
assert_says 'saying how long each referrer took' "referrer ${VEX1}"
assert_says 'and each list' "4 referrer(s) of ${PLAT}, listed on GHCR"

new_fixture
: > "${tmp}/fake/slow"
DHI_COPY_JOBS=2 run_mirror node:26.14.0-debian13
max="$(sort -n "${tmp}/fake/concurrency" | tail -n 1)"
if [ "${max}" = 2 ]; then
  ok 'referrers are copied DHI_COPY_JOBS at a time, no more and no fewer'
else
  bad "referrers are copied DHI_COPY_JOBS at a time, no more and no fewer (at most ${max:-none} at once, wanted 2)"
fi

new_fixture
set_fake copy-referrers-hangs "dhi.io/node@${VEX1}"
started="${SECONDS}"
DHI_COPY_TIMEOUT=1 run_mirror node:26.14.0-debian13
assert_exit 'a referrer copy that hangs fails' 1
if [ "$((SECONDS - started))" -lt 20 ]; then ok 'within its timeout, not the job'"'"'s'; else bad 'within its timeout, not the job'"'"'s'; fi
assert_says 'naming the referrer' "referrer ${VEX1} TIMED OUT after 1s"
assert_asked 'the bound given to the healthy copies too' \
  "timeout -k 10 1 regctl image copy --referrers --force-recursive dhi.io/node@${SIG}"
assert_says 'as DHM004' 'DHM004'

# #3861: a regctl that ignores SIGTERM is killed (-k 10), which `timeout`
# reports as 137, not 124.
new_fixture
set_fake copy-referrers-killed "dhi.io/node@${VEX1}"
run_mirror node:26.14.0-debian13
assert_exit 'a referrer copy killed after its timeout fails' 1
assert_says 'naming the referrer' "referrer ${VEX1} TIMED OUT after 180s and was killed"
assert_says 'as DHM004' 'DHM004'

new_fixture
set_fake stale-reads 2
run_mirror node:26.14.0-debian13
assert_exit 'a list GHCR serves stale at first is read again until it is whole' 0
assert_says 'and the copy is pinned' "PINNED ${RUN}"

new_fixture
set_fake stale-reads 99
DHI_READBACK_TRIES=3 run_mirror node:26.14.0-debian13
assert_exit 'a list GHCR never serves whole fails' 1
assert_says 'saying how many referrers it lacks' "GHCR still does not list 1 of the referrers of ${D2} after 3 reads."
assert_says 'as DHM004' 'DHM004'

new_fixture
set_fake list-fails "dhi.io/node@${PLAT}"
run_mirror node:26.14.0-debian13
assert_exit 'a referrer listing on dhi.io that fails fails' 1
assert_says 'as DHM004' 'DHM004'
assert_not_asked 'and writes no list' "node:sha256-${PLAT#sha256:}"

new_fixture
set_listing "${PLAT}" "$(descriptor "${PROV}" https://slsa.dev/provenance/v0.2)" \
  "$(descriptor 'sha256:../../x' https://openvex.dev/ns/v0.2.0)"
run_mirror node:26.14.0-debian13
assert_exit 'a listed referrer whose digest is not a sha256 digest fails' 1
assert_says 'as DHM004' 'DHM004'
assert_not_asked 'before any of that platform'"'"'s referrers is copied' "dhi.io/node@${PROV}"

# #3861: jq's `$` matches before a trailing newline, so the digest is anchored
# with \A and \z.
new_fixture
set_listing "${PLAT}" "$(descriptor "${PROV}" https://slsa.dev/provenance/v0.2)" \
  "$(descriptor "${SBOM}"$'\n' https://openvex.dev/ns/v0.2.0)"
run_mirror node:26.14.0-debian13
assert_exit 'a listed digest with a trailing newline fails' 1
assert_says 'as DHM004' 'DHM004'
assert_not_asked 'before any of that platform'"'"'s referrers is copied' "dhi.io/node@${PROV}"

# #3861: an empty selection never overwrites a list.
new_fixture
set_listing "${PLAT}" "$(descriptor "${TESTS}" https://scout.docker.com/tests/v0.1)"
run_mirror node:26.14.0-debian13
assert_exit 'a platform with none of the checked attestations on dhi.io fails' 1
assert_says 'as DHM004' 'DHM004'
assert_says 'saying dhi.io listed nothing to copy' "dhi.io lists no referrer of ${PLAT} to copy"
assert_not_asked 'and writes no list for it' "node:sha256-${PLAT#sha256:}"

# #3861: a put GHCR answered with an error is a failure, even if the list
# arrived; only the exit status says so.
new_fixture
: > "${tmp}/fake/put-fails"
run_mirror node:26.14.0-debian13
assert_exit 'a referrer list put that fails fails' 1
assert_says 'as DHM004' 'DHM004'
if grep -qF 'PINNED' <<< "${out}"; then bad 'and prints no reference to pin'; else ok 'and prints no reference to pin'; fi

# #3861: each knob is a whole number in range, before any registry is asked.
for knob in DHI_COPY_JOBS=0 DHI_COPY_JOBS=abc 'DHI_COPY_JOBS=8 ' DHI_COPY_TIMEOUT=0 DHI_COPY_TIMEOUT=1.5 \
  DHI_COPY_TIMEOUT=-1 DHI_READBACK_TRIES=0 DHI_READBACK_TRIES=x DHI_READBACK_DELAY=-1 DHI_READBACK_DELAY=1s; do
  new_fixture
  out="$(env "${knob}" OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" \
    bash "${tmp}/repo/scripts/mirror-dhi-image.sh" node:26.14.0-debian13 2>&1)"
  code=$?
  assert_exit "a knob that is not a whole number in range fails: '${knob}'" 1
  assert_says 'as DHM006' 'DHM006'
  assert_not_asked 'before asking any registry' 'regctl'
done
new_fixture
out="$(DHI_COPY_JOBS=1 DHI_COPY_TIMEOUT=60 DHI_READBACK_TRIES=1 DHI_READBACK_DELAY=0 OYL_FAKE_DIR="${tmp}/fake" \
  PATH="${tmp}/bin:${PATH}" bash "${tmp}/repo/scripts/mirror-dhi-image.sh" node:26.14.0-debian13 2>&1)"
code=$?
assert_exit 'the smallest knobs in range pass' 0

# The copy must carry every predicate type the verifier checks, and no other.
verifier_types="$(grep -E '^(PROVENANCE|SBOM|VEX)=' "${SCRIPT_DIR}/verify-dhi-image.sh" | cut -d"'" -f2 | tr ' ' '\n' | LC_ALL=C sort)"
mirror_types="$(sed -n "/^CHECKED_TYPES='/,/'\$/p" "${SCRIPT_DIR}/mirror-dhi-image.sh" | tr -d "'" | sed 's/^CHECKED_TYPES=//' | tr ' ' '\n' | grep -v '^$' | LC_ALL=C sort)"
if [ -n "${verifier_types}" ] && [ "${verifier_types}" = "${mirror_types}" ]; then
  ok 'CHECKED_TYPES is the verifier'"'"'s PROVENANCE, SBOM and VEX lists'
else
  bad 'CHECKED_TYPES is the verifier'"'"'s PROVENANCE, SBOM and VEX lists'
fi

# --- --list (the workflow's one job per image) -------------------------------------

new_fixture
run_mirror --list node:26.14.0-debian13-dev "node:26.14.0-debian13@${D2}"
assert_exit '--list prints the arguments' 0
if [ "${out}" = "node:26.14.0-debian13-dev"$'\n'"node:26.14.0-debian13@${D2}" ]; then
  ok 'one per line, as given'
else
  bad 'one per line, as given'
fi
assert_not_asked 'asking no registry' 'regctl'
assert_not_asked 'and verifying nothing' 'verify'

new_fixture
run_mirror --list 'node:26 ; rm -rf /'
assert_exit '--list refuses an argument that is not <name>:<tag>' 1
assert_says 'as DHM001' 'DHM001'

new_fixture
run_mirror --list
assert_exit '--list with no argument lists the files'"'"' images' 0
if [ "${out}" = "node:26.14.0-debian13-dev@${D1}"$'\n'"node:26.14.0-debian13@${D2}" ]; then
  ok 'by name, tag and digest'
else
  bad 'by name, tag and digest'
fi
assert_not_asked 'asking no registry' 'regctl'

new_fixture
printf 'FROM ghcr.io/openzigs/node:26.13.0-bookworm-slim@%s\n' "${D1}" > "${tmp}/repo/apps/instance/Dockerfile"
out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${tmp}/repo/scripts/mirror-dhi-image.sh" --list 2>/dev/null)"
if [ -z "${out}" ]; then ok '--list with nothing to mirror prints nothing'; else bad '--list with nothing to mirror prints nothing'; fi

# --- The workflow's weekly run (#4272) ----------------------------------------------

# A GHCR list that lost an attestation still verifies, and only a mirror run
# finds it; the header of verify-dhi-image.sh says one comes every week. So
# the committed workflow must have that schedule, on a standard runner, and no
# job of it may be limited to another event.
WORKFLOW="${SCRIPT_DIR}/../.github/workflows/mirror-base-image.yml"
out="$(awk '/^on:/ { on = 1; next } /^[^[:space:]#]/ { on = 0; schedule = 0 }
  on && /^  [^[:space:]#]/ { schedule = ($0 ~ /^  schedule:[[:space:]]*$/); next }
  schedule && /^    - cron:/' "${WORKFLOW}")"
if grep -qE "^    - cron: '[0-9]{1,2} [0-9]{1,2} \* \* [0-6]'\$" <<< "${out}"; then
  ok 'the mirror workflow runs every week'
else
  bad 'the mirror workflow runs every week'
fi
# uncommented: the workflow with no comment line, so that prose may name what
# a case refuses.
uncommented() { grep -vE '^[[:space:]]*#' "${WORKFLOW}"; }
# #4659: and no oftener. Each run asks dhi.io for every image.
out="$(uncommented | grep -E "cron['\"]?[[:space:]]*:")"
if [ "$(grep -c . <<< "${out}")" = 1 ]; then
  ok 'by one schedule line, with no second and more frequent one'
else
  bad 'by one schedule line, with no second and more frequent one'
fi
# cancel-in-progress: a run stopped half way leaves one image copied and the
# next not.
out="$(uncommented | grep -F 'cancel-in-progress')"
if [ "${out}" = '  cancel-in-progress: false' ]; then
  ok 'a new run never stops one that is copying'
else
  bad 'a new run never stops one that is copying'
fi
out="$(grep -E '^[[:space:]]+runs-on:' "${WORKFLOW}")"
if [ -n "${out}" ] && ! grep -qvE '^    runs-on: ubuntu-latest$' <<< "${out}"; then
  ok 'on standard runners only'
else
  bad 'on standard runners only'
fi
out="$(grep -vE '^[[:space:]]*#' "${WORKFLOW}" | grep -F 'github.event_name' | sed "s/github\.event_name != 'pull_request'//g")"
if [ -n "${out}" ] && ! grep -qF 'github.event_name' <<< "${out}"; then
  ok 'and no job refuses any event but a pull request'
else
  bad 'and no job refuses any event but a pull request'
fi
# #4659: nor by what only one event carries. github.event.schedule is empty on
# a push, and the inputs are empty on all but a hand run, so a condition on
# either can skip the weekly run with no word of an event's name. The one line
# that may read an input gives dhi-plan the hand run's images.
# shellcheck disable=SC2016 # the workflow's own text
out="$(uncommented | grep -vxF '          DHI_IMAGES: ${{ inputs.dhi_images }}' |
  grep -E "inputs[.[]|github\.event([^_[:alnum:]]|$)|github\[|toJSON\(")"
if [ -z "${out}" ]; then
  ok 'and nothing but the image list reads what one event alone carries'
else
  bad 'and nothing but the image list reads what one event alone carries'
fi

# --- The report of a failed run (#4659) -----------------------------------------------

# report_job: the workflow's `report` job, with no comment line.
report_job() {
  uncommented | awk '/^  [A-Za-z0-9_-]+:/ { on = ($0 == "  report:") } on'
}
report_has() { grep -qxF -- "$1" <<< "$(report_job)"; }
out="$(report_job)"
if report_has '    needs: [dhi-plan, dhi]' && report_has '      always() &&' &&
  grep -qF "contains(needs.*.result, 'failure')" <<< "${out}" &&
  grep -qF "contains(needs.*.result, 'cancelled')" <<< "${out}" &&
  grep -qF "contains(needs.*.result, 'abandoned')" <<< "${out}" &&
  ! grep -qF 'github.event' <<< "${out}" && ! grep -qF 'continue-on-error' <<< "$(uncommented)"; then
  ok 'a failed, stopped or never started job of either kind is reported, whatever started the run'
else
  bad 'a failed, stopped or never started job of either kind is reported, whatever started the run'
fi
out="$(report_job | awk '/^    permissions:/ { on = 1; next } /^    [^ ]/ { on = 0 } on')"
if [ "${out}" = '      issues: write' ] && ! grep -qE '^ +(- )?(uses|environment):' <<< "$(report_job)" &&
  ! grep -qF 'secrets.' <<< "$(report_job)"; then
  ok 'the report writes issues and nothing else: no checkout, no action, no environment, no secret'
else
  bad 'the report writes issues and nothing else: no checkout, no action, no environment, no secret'
fi

# run_report <issues, one "number state author title" a line>: the job's own
# script, with a gh that records what it is asked. It answers as the real one
# does, through the script's own --jq program: the issues in the state and by
# the author it is given (open ones, by anybody, when it is given none), and a
# run with one job that failed at a step, one that passed and one that no
# runner took. ${tmp}/gh-api-fails: the steps cannot be read.
run_report() {
  report_job | awk '/^        run: \|$/ { on = 1; next } on' | sed 's/^          //' > "${tmp}/report.sh"
  jq -R -s '[split("\n")[] | select(. != "") | split(" ") |
    { number: (.[0] | tonumber), state: .[1], author: .[2], title: (.[3:] | join(" ")) }]' <<< "$1" > "${tmp}/issues.json"
  cat > "${tmp}/jobs.json" << 'EOF'
{"jobs": [
  {"name": "Mirror node to GHCR", "conclusion": "failure", "steps": [
    {"name": "Log in", "conclusion": "success"}, {"name": "Mirror", "conclusion": "failure"}]},
  {"name": "Plan", "conclusion": "success", "steps": [{"name": "Read", "conclusion": "success"}]},
  {"name": "Mirror static to GHCR", "conclusion": "cancelled", "steps": []}
]}
EOF
  : > "${tmp}/gh-calls"
  cat > "${tmp}/bin/gh" << EOF
#!/usr/bin/env bash
what="\$1 \$2" state=open author='' program=.
args=("\$@")
while [ "\$#" -gt 0 ]; do
  case "\$1" in --state) state="\$2" ;; --author) author="\$2" ;; --jq) program="\$2" ;; esac
  shift
done
case "\${what}" in
  api\ *) [ ! -e "${tmp}/gh-api-fails" ] && jq -r "\${program}" "${tmp}/jobs.json" ;;
  'issue list')
    jq --arg state "\${state}" --arg author "\${author}" \
      '[.[] | select((\$state == "all" or .state == \$state) and (\$author == "" or .author == \$author))]' \
      "${tmp}/issues.json" | jq -r "\${program}"
    ;;
  *) printf '%s\n' "\${args[@]}" >> "${tmp}/gh-calls" ;;
esac
EOF
  chmod +x "${tmp}/bin/gh"
  out="$(GH_REPO=example/repo RUN_URL=https://example.invalid/run/1 RUN_ID=1 RUN_ATTEMPT=1 HEAD_SHA=abc \
    PATH="${tmp}/bin:${PATH}" bash -eo pipefail "${tmp}/report.sh" 2>&1)" || out="${out} (exit non-zero)"
  out="${out}$(cat "${tmp}/gh-calls")"
}
MIRROR_TITLE='Base-image mirror run failed'

new_fixture
run_report ''
if grep -qx 'create' <<< "${out}" && grep -qxF "${MIRROR_TITLE}" <<< "${out}" && grep -qF 'https://example.invalid/run/1' <<< "${out}" &&
  [ "$(grep '^- ' <<< "${out}")" = '- Mirror node to GHCR: Mirror (failure)
- Mirror static to GHCR: cancelled, with no step to name' ]; then
  ok 'the first failed run opens an issue that names the run and the steps that went red, and no other'
else
  bad 'the first failed run opens an issue that names the run and the steps that went red, and no other'
fi
run_report "41 open app/github-actions ${MIRROR_TITLE}"
if grep -qx 'comment' <<< "${out}" && grep -qx '41' <<< "${out}" && ! grep -qx 'create' <<< "${out}"; then
  ok 'the next failed run comments on the open issue'
else
  bad 'the next failed run comments on the open issue'
fi
# Anybody may open an issue with the title. nightly.yml reports the same way.
for case in "mirror-base-image ${MIRROR_TITLE}" 'nightly Nightly heavy checks failed'; do
  name="${case%% *}" title="${case#* }"
  others="39 closed app/github-actions ${title}
40 open somebody ${title}
42 open app/github-actions ${title} again"
  # shellcheck disable=SC2030,SC2031 # the other cases read mirror-base-image.yml
  out="$(WORKFLOW="${WORKFLOW%/*}/${name}.yml"; run_report "${others}
41 open app/github-actions ${title}"; printf '%s' "${out}")"
  if grep -qx 'comment' <<< "${out}" && grep -qx '41' <<< "${out}" && ! grep -qxE '39|40|42|create' <<< "${out}" &&
    grep -qxF -- '- Mirror node to GHCR: Mirror (failure)' <<< "${out}" && ! grep -qF '(success)' <<< "${out}"; then
    ok "${name}.yml comments on the open issue its own account opened with the title, and on no other"
  else
    bad "${name}.yml comments on the open issue its own account opened with the title, and on no other"
  fi
  # shellcheck disable=SC2030,SC2031 # as above
  out="$(WORKFLOW="${WORKFLOW%/*}/${name}.yml"; run_report "${others}"; printf '%s' "${out}")"
  if grep -qx 'create' <<< "${out}" && ! grep -qx 'comment' <<< "${out}"; then
    ok "${name}.yml opens its own when only a closed one, somebody else's or a longer title is there"
  else
    bad "${name}.yml opens its own when only a closed one, somebody else's or a longer title is there"
  fi
done
: > "${tmp}/gh-api-fails"
run_report ''
if grep -qx 'create' <<< "${out}" && grep -qF '(the steps could not be read; open the run)' <<< "${out}"; then
  ok 'steps that cannot be read do not cost the issue'
else
  bad 'steps that cannot be read do not cost the issue'
fi

# --- From the files (a push to main, and every week) ---------------------------------

new_fixture
run_mirror
assert_exit 'every DHI the Dockerfile names is mirrored' 0
assert_says 'the build stage' "PINNED ${DEV}"
assert_says 'and the final stage' "PINNED ${RUN}"
assert_not_asked 'with no tag lookup: the digest is the pin' 'regctl image digest dhi.io/node:'
assert_asked 'verifying each with the tag it is pinned under, so its signed tags are checked' "verify ${DEV}"
assert_asked 'the runtime one too' "verify ${RUN}"

new_fixture
printf '%s\n' "ghcr.io/openzigs/dhi/node@${D1}" "ghcr.io/openzigs/dhi/node@${D2}" > "${tmp}/fake/mirrored"
ghcr_lists D1 "${SIG}"
ghcr_lists D2 "${SIG}"
ghcr_lists PLAT "${PROV}" "${SBOM}" "${VEX1}" "${VEX2}"
run_mirror
assert_exit 'digests already mirrored pass' 0
assert_says 'saying so' "already mirrored ghcr.io/openzigs/dhi/node@${D1}"
assert_not_asked 'without copying again' 'regctl image copy'
assert_not_asked 'or asking dhi.io' 'verify dhi.io/'
assert_asked 'but the copy is still verified' "verify ${DEV}"
assert_asked 'and GHCR'"'"'s lists compared with dhi.io'"'"'s (#3861)' "regctl artifact list dhi.io/node@${PLAT}"
assert_not_asked 'writing no list' 'regctl manifest put'

# #3861: a list a cut-off run left lossy can still verify, so it is compared
# with dhi.io's on every run and written again when the two differ.
for lossy in 'PLAT:a VEX the list lost' 'D2:the index'"'"'s signature' 'PLAT:an attestation the verifier never reads'; do
  new_fixture
  printf '%s\n' "ghcr.io/openzigs/dhi/node@${D2}" > "${tmp}/fake/mirrored"
  ghcr_lists D2 "${SIG}"
  ghcr_lists PLAT "${PROV}" "${SBOM}" "${VEX1}" "${VEX2}"
  case "${lossy}" in
    'PLAT:a VEX'*) ghcr_lists PLAT "${PROV}" "${SBOM}" "${VEX1}" ;;
    D2:*) ghcr_lists D2 ;;
    *) ghcr_lists PLAT "${PROV}" "${SBOM}" "${VEX1}" "${VEX2}" "${TESTS}" ;;
  esac
  run_mirror node:26.14.0-debian13
  assert_exit "a copy that verifies but whose list differs from dhi.io's is copied again: ${lossy#*:}" 0
  assert_says 'saying so' "${RUN} verifies, but GHCR does not list the referrers dhi.io lists for it; copying it again."
  assert_order 'after verifying dhi.io'"'"'s image' "verify dhi.io/node:26.14.0-debian13@${D2}" 'regctl image copy'
  if [ "$(jq -r '[.manifests[].digest] | join(" ")' "${tmp}/fake/put-${PLAT#sha256:}" 2>/dev/null)" = "${PROV} ${SBOM} ${VEX1} ${VEX2}" ] &&
    [ "$(jq -r '[.manifests[].digest] | join(" ")' "${tmp}/fake/put-${D2#sha256:}" 2>/dev/null)" = "${SIG}" ]; then
    ok 'and both lists are written whole'
  else
    bad 'and both lists are written whole'
  fi
  assert_says 'and the copy is pinned' "PINNED ${RUN}"
done

new_fixture
printf '%s\n' "ghcr.io/openzigs/dhi/node@${D2}" > "${tmp}/fake/mirrored"
ghcr_lists D2 "${SIG}"
ghcr_lists PLAT "${PROV}" "${SBOM}" "${VEX1}" "${VEX2}"
set_listing "${PLAT}" "$(descriptor "${TESTS}" https://scout.docker.com/tests/v0.1)"
run_mirror node:26.14.0-debian13
assert_exit 'a whole list on GHCR with nothing selected on dhi.io fails' 1
assert_says 'as DHM004' 'DHM004'
assert_says 'saying dhi.io listed nothing to copy' "dhi.io lists no referrer of ${PLAT} to copy"
if [ "$(jq -r '[.manifests[].digest] | join(" ")' "${tmp}/fake/put-${PLAT#sha256:}" 2>/dev/null)" = "${PROV} ${SBOM} ${VEX1} ${VEX2}" ]; then
  ok 'and the whole list is not overwritten with the empty one'
else
  bad 'and the whole list is not overwritten with the empty one'
fi
assert_not_asked 'no list put for the platform at all' "node:sha256-${PLAT#sha256:}"

new_fixture
printf '%s\n' "ghcr.io/openzigs/dhi/node@${D2}" > "${tmp}/fake/mirrored"
printf '%s\n' "${RUN}" > "${tmp}/fake/unverified-until-copy"
run_mirror node:26.14.0-debian13
assert_exit 'a copy on GHCR that does not verify is copied again' 0
assert_says 'saying so' "${RUN} is on GHCR but does not verify; copying it again."
assert_order 'after verifying dhi.io'"'"'s image' "verify dhi.io/node:26.14.0-debian13@${D2}" 'regctl image copy'
assert_says 'and prints the reference to pin' "PINNED ${RUN}"

new_fixture
printf '%s\n' "ghcr.io/openzigs/dhi/node@${D2}" > "${tmp}/fake/mirrored"
printf '%s\n' "${RUN}" > "${tmp}/fake/unverified"
run_mirror node:26.14.0-debian13
assert_exit 'but a copy that still does not verify after that fails' 1
assert_says 'as DHM005' "DHM005 ${RUN} does not verify after the copy"

new_fixture
mkdir -p "${tmp}/repo/apps/instance/deploy/vps"
printf 'services:\n  proxy:\n    image: ghcr.io/openzigs/dhi/caddy:2.11.9-debian13@%s\n' "${D1}" \
  > "${tmp}/repo/apps/instance/deploy/vps/compose.yaml"
run_mirror
assert_exit 'a VPS compose image is mirrored too' 0
assert_says 'naming it' "PINNED ghcr.io/openzigs/dhi/caddy:2.11.9-debian13@${D1}"

new_fixture
printf 'FROM ghcr.io/openzigs/node:26.13.0-bookworm-slim@%s\n' "${D1}" > "${tmp}/repo/apps/instance/Dockerfile"
run_mirror
assert_exit 'a Dockerfile naming no DHI yet has nothing to mirror' 0
assert_says 'and says so' 'nothing to mirror'
assert_not_asked 'and asks no registry' 'regctl'

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
