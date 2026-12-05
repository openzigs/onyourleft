#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/verify-dhi-pins.sh -- #3778.
#
# Each case copies the script and the REAL scripts/mirror-dhi-image.sh (whose
# --list asks no registry) into a throwaway repository beside a Dockerfile, and
# puts a stand-in scripts/verify-dhi-image.sh there (its own suite is
# verify-dhi-image.test.sh) that records what it was asked and fails the
# references listed in ${tmp}/fake/unverified. Nothing reaches a registry.
#
# Run: bash scripts/verify-dhi-pins.test.sh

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
D3='sha256:3333333333333333333333333333333333333333333333333333333333333333'
DEV="ghcr.io/openzigs/dhi/node:26.14.0-debian13-dev@${D1}"
RUN="ghcr.io/openzigs/dhi/node:26.14.0-debian13@${D2}"
CADDY="ghcr.io/openzigs/dhi/caddy:2.11.9-debian13@${D3}"

new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts" "${tmp}/repo/apps/instance" "${tmp}/fake"
  cp "${SCRIPT_DIR}/verify-dhi-pins.sh" "${tmp}/repo/scripts/verify-dhi-pins.sh"
  cp "${SCRIPT_DIR}/mirror-dhi-image.sh" "${tmp}/repo/scripts/mirror-dhi-image.sh"
  printf 'FROM %s AS install\nFROM %s\n' "${DEV}" "${RUN}" > "${tmp}/repo/apps/instance/Dockerfile"
  : > "${tmp}/fake/calls"
  : > "${tmp}/fake/unverified"
  cat > "${tmp}/repo/scripts/verify-dhi-image.sh" <<'FAKE'
#!/usr/bin/env bash
printf 'verify %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
failed=0
for image in "$@"; do
  if grep -qxF -- "${image}" "${OYL_FAKE_DIR}/unverified"; then
    printf 'FAIL %s: DHI006 the signature is for another image\n' "${image}"
    failed=1
  else
    printf 'PASS %s\n' "${image}"
  fi
done
exit "${failed}"
FAKE
}

run_pins() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" bash "${tmp}/repo/scripts/verify-dhi-pins.sh" 2>&1)"
  code=$?
}
assert_exit() {
  if [ "${code}" -eq "$2" ]; then ok "$1"; else bad "$1 (exit ${code}, wanted $2)"; fi
}
assert_says() {
  if grep -qF -- "$2" <<< "${out}"; then ok "$1"; else bad "$1 (no '$2')"; fi
}
assert_asked() {
  if grep -qxF -- "$2" "${tmp}/fake/calls"; then ok "$1"; else bad "$1 (never asked '$2')"; fi
}

new_fixture
run_pins
assert_exit 'both stages'"'"' pins verify and pass' 0
assert_asked 'each verified on GHCR, with its tag, in one call' "verify ${DEV} ${RUN}"
assert_says 'with the verifier'"'"'s PASS lines' "PASS ${RUN}"
assert_says 'and a count' 'verify-dhi-pins: 2 pinned Docker Hardened Image(s) verified on ghcr.io/openzigs/dhi/.'

new_fixture
printf '%s\n' "${RUN}" > "${tmp}/fake/unverified"
run_pins
assert_exit 'a pin that does not verify fails' 1
assert_says 'with the verifier'"'"'s FAIL line' "FAIL ${RUN}: DHI006"
assert_says 'as DHP002' 'verify-dhi-pins: DHP002 a pinned Docker Hardened Image does not verify'

new_fixture
mkdir -p "${tmp}/repo/apps/instance/deploy/vps"
printf 'services:\n  proxy:\n    image: %s\n' "${CADDY}" > "${tmp}/repo/apps/instance/deploy/vps/compose.yaml"
run_pins
assert_exit 'a VPS compose pin is verified too' 0
assert_asked 'beside the Dockerfile'"'"'s, in sorted order' "verify ${CADDY} ${DEV} ${RUN}"

new_fixture
printf 'FROM %s AS install\nFROM %s\n' "${RUN}" "${RUN}" > "${tmp}/repo/apps/instance/Dockerfile"
run_pins
assert_exit 'a pin named twice' 0
assert_asked 'is verified once' "verify ${RUN}"

new_fixture
printf 'FROM ghcr.io/openzigs/node:26.13.0-bookworm-slim@%s\n' "${D1}" > "${tmp}/repo/apps/instance/Dockerfile"
run_pins
# #3803's review: since #3778 the Dockerfile always pins two, so an empty list
# means the listing broke, and is no pass.
assert_exit 'no DHI pin at all beside apps/instance/Dockerfile fails' 1
assert_says 'as DHP003' 'verify-dhi-pins: DHP003 no ghcr.io/openzigs/dhi/ pin was listed'
if [ -s "${tmp}/fake/calls" ]; then bad 'and asks the verifier nothing'; else ok 'and asks the verifier nothing'; fi

new_fixture
rm "${tmp}/repo/apps/instance/Dockerfile"
run_pins
assert_exit 'with no apps/instance/Dockerfile, no pin verifies nothing and passes' 0
assert_says 'and says so' 'nothing names a ghcr.io/openzigs/dhi/ image; nothing to verify.'

new_fixture
rm "${tmp}/repo/scripts/mirror-dhi-image.sh"
run_pins
assert_exit 'pins that cannot be listed fail' 1
assert_says 'as DHP001' 'verify-dhi-pins: DHP001 the pinned Docker Hardened Images could not be listed'
assert_says 'with the listing'"'"'s own reason in the log' 'mirror-dhi-image.sh: No such file or directory'
if [ -s "${tmp}/fake/calls" ]; then bad 'before verifying anything'; else ok 'before verifying anything'; fi

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
