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

new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/repo/scripts" "${tmp}/repo/apps/instance" "${tmp}/bin" "${tmp}/fake"
  cp "${SCRIPT_DIR}/mirror-dhi-image.sh" "${tmp}/repo/scripts/mirror-dhi-image.sh"
  printf 'FROM %s AS install\nFROM %s\n' "${DEV}" "${RUN}" > "${tmp}/repo/apps/instance/Dockerfile"
  : > "${tmp}/fake/calls"
  : > "${tmp}/fake/unverified"
  : > "${tmp}/fake/mirrored"
  : > "${tmp}/fake/unverified-until-copy"
  printf '0\n' > "${tmp}/fake/copy"
  : > "${tmp}/fake/copy-referrers-fails"
  printf '%s\n' "${SIG}" > "${tmp}/fake/index-referrers"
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
  'artifact list') cat "${fake}/index-referrers" ;;
  'image copy')
    if [ "$3" = --referrers ]; then ! grep -qxF -- "$4" "${fake}/copy-referrers-fails"; exit; fi
    code="$(cat "${fake}/copy")"
    [ "${code}" = 0 ] && printf 'ghcr.io/openzigs/dhi/%s\n' "${3#dhi.io/}" >> "${fake}/mirrored" && : > "${fake}/copied"
    exit "${code}" ;;
  *) printf 'fake regctl: unexpected %s\n' "$*" >&2; exit 99 ;;
esac
FAKE
  chmod +x "${tmp}/bin/regctl"
}

set_fake() { printf '%s\n' "$2" > "${tmp}/fake/$1"; }
run_mirror() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${tmp}/repo/scripts/mirror-dhi-image.sh" "$@" 2>&1)"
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
assert_asked 'with the index'"'"'s signature' "regctl image copy --referrers dhi.io/node@${SIG} ghcr.io/openzigs/dhi/node@${SIG}"
assert_asked 'finding the box'"'"'s platform' "regctl image digest --platform linux/amd64 dhi.io/node@${D2}"
assert_asked 'and only that platform'"'"'s attestations and their signatures' \
  "regctl image copy --referrers dhi.io/node@${PLAT} ghcr.io/openzigs/dhi/node@${PLAT}"
assert_not_asked 'not every platform'"'"'s referrers of the index' "--referrers dhi.io/node@${D2}"
assert_not_asked 'nor a forced re-send of what is already there' '--force-recursive'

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

for referrer in "${SIG}" "${PLAT}"; do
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

# --- From the files (every push to main) -------------------------------------------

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
run_mirror
assert_exit 'digests already mirrored pass' 0
assert_says 'saying so' "already mirrored ghcr.io/openzigs/dhi/node@${D1}"
assert_not_asked 'without copying again' 'regctl image copy'
assert_not_asked 'or asking dhi.io' 'verify dhi.io/'
assert_asked 'but the copy is still verified' "verify ${DEV}"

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
