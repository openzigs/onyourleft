#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/scan-image-cves.sh -- #3776.
#
# A fake `trivy` first on PATH writes the report a case puts in
# ${tmp}/fake/report.json to wherever --output names, and appends its
# arguments to ${tmp}/fake/calls. No image, no database, no network.
#
# Run: bash scripts/scan-image-cves.test.sh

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

# report <severity...>: a Trivy report with one vulnerability of each severity.
report() {
  local severity first=1
  {
    printf '{"Results":[{"Target":"t","Vulnerabilities":['
    for severity in "$@"; do
      [ "${first}" -eq 1 ] || printf ','
      first=0
      printf '{"VulnerabilityID":"CVE-0000-%s","Severity":"%s"}' "${RANDOM}" "${severity}"
    done
    printf ']},{"Target":"u"}]}\n'
  } > "${tmp}/fake/report.json"
}

new_fixture() {
  cleanup
  tmp="$(mktemp -d)"
  mkdir -p "${tmp}/bin" "${tmp}/fake"
  : > "${tmp}/fake/calls"
  printf '0\n' > "${tmp}/fake/exit"
  report
  cat > "${tmp}/bin/trivy" <<'FAKE'
#!/usr/bin/env bash
printf 'trivy %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
while [ "$#" -gt 0 ]; do
  [ "$1" = --output ] && cp "${OYL_FAKE_DIR}/report.json" "$2"
  shift
done
exit "$(cat "${OYL_FAKE_DIR}/exit")"
FAKE
  chmod +x "${tmp}/bin/trivy"
}

run_scan() {
  out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${SCRIPT_DIR}/scan-image-cves.sh" "$@" 2>&1)"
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

new_fixture
run_scan img:t
assert_exit 'an image with no fixable critical or high CVE passes' 0
assert_says 'with the counts' 'scan-image-cves: img:t: 0 critical, 0 high with a fix'
assert_asked 'asking for critical and high only, with a fix, vulnerabilities only' \
  'trivy image --quiet --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed'
assert_asked 'and deciding the verdict itself' '--exit-code 0 img:t'

new_fixture
report HIGH
run_scan img:t
assert_exit 'one high CVE with a fix fails' 1
assert_says 'with the counts' 'img:t: 0 critical, 1 high with a fix'
assert_says 'as CVE002' 'CVE002 img:t holds a critical or high CVE with a fix'

new_fixture
report CRITICAL HIGH HIGH
run_scan img:t
assert_exit 'a critical CVE fails' 1
assert_says 'counting each' 'img:t: 1 critical, 2 high with a fix'
if grep -qF 'CVE-0000' <<< "${out}"; then bad 'and names no CVE: counts only'; else ok 'and names no CVE: counts only'; fi

new_fixture
run_scan --vex "${tmp}/node.vex.json" --vex "${tmp}/caddy.vex.json" --report "${tmp}/r.json" img:t
assert_exit 'VEX documents and a report path are passed on' 0
assert_asked 'every VEX document to Trivy' "--vex ${tmp}/node.vex.json --vex ${tmp}/caddy.vex.json"
if [ -s "${tmp}/r.json" ]; then ok 'the report is kept where --report says'; else bad 'the report is kept where --report says'; fi

new_fixture
printf '1\n' > "${tmp}/fake/exit"
run_scan img:t
assert_exit 'a scan that does not run fails' 1
assert_says 'as CVE001' 'CVE001 the scan of img:t did not run.'

new_fixture
printf 'not json\n' > "${tmp}/fake/report.json"
run_scan img:t
assert_exit 'a report that cannot be read fails' 1
assert_says 'as CVE001' 'CVE001 the report for img:t could not be read.'

new_fixture
run_scan
assert_exit 'no image is a usage error' 2

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
