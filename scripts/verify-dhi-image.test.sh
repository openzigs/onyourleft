#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/verify-dhi-image.sh -- #3776.
#
# Each case copies the script and the committed DHI key into a throwaway
# directory and runs it with a fake `cosign` and `regctl` first on PATH, the
# way mirror-base-image.test.sh fakes `skopeo`. The fake cosign verifies
# exactly the references listed in ${tmp}/fake/signed -- anything else is
# "signed by another key" -- and the fake regctl lists the referrers a case
# writes to ${tmp}/fake/referrers, one `<digest> <predicate type>` line each,
# which is what the script's --format template prints from a real listing.
# Every call is appended to ${tmp}/fake/calls.
# Nothing reaches a registry. "Signed by another key" here is the fake's
# answer: the refusal of a real cosign is its own exit status, which this
# script reads the same way.
#
# Run: bash scripts/verify-dhi-image.test.sh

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
PROV='sha256:aaaa111111111111111111111111111111111111111111111111111111111111'
SBOM='sha256:bbbb111111111111111111111111111111111111111111111111111111111111'
VEX='sha256:cccc111111111111111111111111111111111111111111111111111111111111'
IMAGE="dhi.io/node:26.14.0-debian13@${D1}"
OTHER="dhi.io/caddy:2.11.9-debian13@${D2}"

# att <predicate type> <digest...>: the attestations of that type regctl
# lists, in place of any it listed before.
att() {
  local type="$1" digest
  shift
  awk -v t="${type}" '$2 != t' "${tmp}/fake/referrers" > "${tmp}/fake/r" && mv "${tmp}/fake/r" "${tmp}/fake/referrers"
  for digest in "$@"; do printf '%s %s\n' "${digest}" "${type}" >> "${tmp}/fake/referrers"; done
}

# new_fixture -- an image whose signature and three attestations all verify.
new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts/dhi" "${tmp}/bin" "${tmp}/fake"
  cp "${SCRIPT_DIR}/verify-dhi-image.sh" "${tmp}/repo/scripts/verify-dhi-image.sh"
  cp "${SCRIPT_DIR}/dhi/dhi-2.pub" "${tmp}/repo/scripts/dhi/dhi-2.pub"
  : > "${tmp}/fake/calls"
  # A signature referrer has no predicate type: listed, never matched.
  printf '%s \n' 'sha256:dddd111111111111111111111111111111111111111111111111111111111111' > "${tmp}/fake/referrers"
  printf '%s\n' "${IMAGE}" "${OTHER}" "dhi.io/node@${PROV}" "dhi.io/node@${SBOM}" "dhi.io/node@${VEX}" \
    "dhi.io/caddy@${PROV}" "dhi.io/caddy@${SBOM}" "dhi.io/caddy@${VEX}" > "${tmp}/fake/signed"
  att 'https://slsa.dev/provenance/v0.2' "${PROV}"
  att 'https://cyclonedx.org/bom/v1.6' "${SBOM}"
  att 'https://openvex.dev/ns/v0.2.0' "${VEX}"
  printf '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[]}\n' > "${tmp}/fake/vex.json"
  cat > "${tmp}/bin/cosign" <<'FAKE'
#!/usr/bin/env bash
fake="${OYL_FAKE_DIR}"
printf 'cosign %s\n' "$*" >> "${fake}/calls"
[ "$1" = verify ] || { printf 'fake cosign: unexpected %s\n' "$*" >&2; exit 99; }
grep -qxF -- "${@: -1}" "${fake}/signed" || { printf 'error: no matching signatures\n' >&2; exit 1; }
FAKE
  cat > "${tmp}/bin/regctl" <<'FAKE'
#!/usr/bin/env bash
fake="${OYL_FAKE_DIR}"
printf 'regctl %s\n' "$*" >> "${fake}/calls"
case "$1 $2" in
  'artifact list')
    [ -f "${fake}/list-fails" ] && { printf 'fake regctl: 429 Too Many Requests\n' >&2; exit 1; }
    cat "${fake}/referrers" ;;
  'artifact get') cat "${fake}/vex.json" ;;
  *) printf 'fake regctl: unexpected %s\n' "$*" >&2; exit 99 ;;
esac
FAKE
  chmod +x "${tmp}/bin/cosign" "${tmp}/bin/regctl"
}

run_verify() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${tmp}/repo/scripts/verify-dhi-image.sh" "$@" 2>&1)"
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

# --- PASS -------------------------------------------------------------------------

new_fixture
run_verify "${IMAGE}"
assert_exit 'a signed image with its three attestations passes' 0
assert_says 'and says PASS with the image' "PASS ${IMAGE}"
assert_asked 'verifies against the COMMITTED key' "cosign verify --key ${tmp}/repo/scripts/dhi/dhi-2.pub"
assert_asked 'as an OCI 1.1 referrer, with no transparency-log entry required' \
  "--experimental-oci11 --insecure-ignore-tlog=true ${IMAGE}"
assert_asked 'verifies the provenance attestation'"'"'s own signature' "--insecure-ignore-tlog=true dhi.io/node@${PROV}"
assert_asked 'and the SBOM'"'"'s' "--insecure-ignore-tlog=true dhi.io/node@${SBOM}"
assert_asked 'and the VEX document'"'"'s' "--insecure-ignore-tlog=true dhi.io/node@${VEX}"
assert_asked 'lists them for the box'"'"'s platform' "regctl artifact list ${IMAGE} --platform linux/amd64"
assert_asked 'fetches the VEX document' "regctl artifact get dhi.io/node@${VEX}"
if [ "$(grep -c '^regctl artifact list' "${tmp}/fake/calls")" -eq 1 ]; then
  ok 'with ONE listing for every predicate type, not one listing per type'
else
  bad 'with ONE listing for every predicate type, not one listing per type'
fi
assert_says 'and says on stderr how long each request took' 'verify-dhi-image:    0s regctl artifact list'

new_fixture
att 'https://slsa.dev/provenance/v0.2'
att 'https://slsa.dev/provenance/v1' "${PROV}"
att 'https://cyclonedx.org/bom/v1.6'
att 'https://spdx.dev/Document' "${SBOM}"
run_verify "${IMAGE}"
assert_exit 'SLSA v1 provenance and an SPDX SBOM pass too' 0

new_fixture
run_verify --vex-dir "${tmp}/vex" "${IMAGE}" "${OTHER}"
assert_exit 'two images pass' 0
assert_says 'each with its own PASS line' "PASS ${OTHER}"
if [ -s "${tmp}/vex/node.vex.json" ] && [ -s "${tmp}/vex/caddy.vex.json" ]; then
  ok '--vex-dir keeps each VEX document by the image'"'"'s name'
else
  bad '--vex-dir keeps each VEX document by the image'"'"'s name'
fi

# --- FAIL -------------------------------------------------------------------------

new_fixture
grep -vxF "${IMAGE}" "${tmp}/fake/signed" > "${tmp}/fake/s" && mv "${tmp}/fake/s" "${tmp}/fake/signed"
run_verify "${IMAGE}"
assert_exit 'an image signed by another key fails' 1
assert_says 'as DHI002' "FAIL ${IMAGE}: DHI002 the signature does not verify against scripts/dhi/dhi-2.pub"
assert_not_asked 'and its attestations are not read' 'regctl artifact list'

for unpinned in 'dhi.io/node:26.14.0-debian13' "dhi.io/node:26@sha256:123" "node@${D1}" ''; do
  new_fixture
  run_verify "${unpinned}"
  assert_exit "an image that is not pinned by digest fails: '${unpinned}'" 1
  assert_says 'as DHI001' 'DHI001 not <registry>/<name>[:tag]@sha256:<digest>'
  assert_not_asked 'without asking cosign' 'cosign'
done

new_fixture
att 'https://slsa.dev/provenance/v0.2'
run_verify "${IMAGE}"
assert_exit 'an image with no provenance fails' 1
assert_says 'as DHI003, naming it' 'DHI003 no SLSA provenance attestation for linux/amd64'

new_fixture
att 'https://cyclonedx.org/bom/v1.6'
run_verify "${IMAGE}"
assert_exit 'an image with no SBOM fails' 1
assert_says 'as DHI003, naming it' 'DHI003 no SBOM attestation for linux/amd64'

new_fixture
att 'https://openvex.dev/ns/v0.2.0'
run_verify "${IMAGE}"
assert_exit 'an image with no VEX document fails' 1
assert_says 'as DHI003, naming it' 'DHI003 no VEX attestation for linux/amd64'

new_fixture
grep -vxF "dhi.io/node@${SBOM}" "${tmp}/fake/signed" > "${tmp}/fake/s" && mv "${tmp}/fake/s" "${tmp}/fake/signed"
run_verify "${IMAGE}"
assert_exit 'an SBOM attestation signed by another key fails' 1
assert_says 'as DHI003, naming it' "DHI003 the SBOM attestation ${SBOM} is not signed with the DHI key"

new_fixture
att 'https://cyclonedx.org/bom/v1.6' "${SBOM}"
att 'https://spdx.dev/Document' 'sha256:bbbb222222222222222222222222222222222222222222222222222222222222'
run_verify "${IMAGE}"
assert_exit 'a second SBOM signed by another key fails, though the first verifies' 1
assert_says 'as DHI003, naming the second' \
  'DHI003 the SBOM attestation sha256:bbbb222222222222222222222222222222222222222222222222222222222222 is not signed'

new_fixture
: > "${tmp}/fake/list-fails"
run_verify "${IMAGE}"
assert_exit 'attestations that cannot be listed fail' 1
assert_says 'as DHI003' 'DHI003 the attestations for linux/amd64 could not be listed'

new_fixture
printf 'not json\n' > "${tmp}/fake/vex.json"
run_verify "${IMAGE}"
assert_exit 'a VEX document that is not JSON fails' 1
assert_says 'as DHI004' "DHI004 the VEX document ${VEX} could not be fetched as JSON"

new_fixture
grep -vxF "${OTHER}" "${tmp}/fake/signed" > "${tmp}/fake/s" && mv "${tmp}/fake/s" "${tmp}/fake/signed"
run_verify "${IMAGE}" "${OTHER}"
assert_exit 'one bad image of two fails the run' 1
assert_says 'the good one still says PASS' "PASS ${IMAGE}"
assert_says 'and the bad one FAIL' "FAIL ${OTHER}: DHI002"

new_fixture
printf '\n' >> "${tmp}/repo/scripts/dhi/dhi-2.pub"
run_verify "${IMAGE}"
assert_exit 'a changed trust anchor fails everything' 1
assert_says 'as DHI005' 'DHI005 scripts/dhi/dhi-2.pub is not the DHI key read on 2026-12-05'
assert_not_asked 'before anything is verified with it' 'cosign'

new_fixture
run_verify
assert_exit 'no image at all is a usage error' 2

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
