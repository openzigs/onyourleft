#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/scan-image-cves.sh -- #3776.
#
# A fake `trivy` first on PATH writes the report a case puts in
# ${tmp}/fake/report.json to wherever --output names, and appends its
# arguments to ${tmp}/fake/calls. It keeps a copy of each --vex file it is
# given as ${tmp}/fake/vex-<n>, so a case can read what Trivy itself read. No
# image, no database, no network.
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
n=0
while [ "$#" -gt 0 ]; do
  [ "$1" = --output ] && cp "${OYL_FAKE_DIR}/report.json" "$2"
  if [ "$1" = --vex ]; then
    n=$((n + 1))
    [ -f "$2" ] && cp "$2" "${OYL_FAKE_DIR}/vex-${n}"
  fi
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

# --- --project-vex and CVE003 (#3934) -----------------------------------------

# statement <json fragment>: one statement as the project writes it, with a
# fragment merged over it, so each case breaks one thing and nothing else.
statement() {
  jq -n --argjson change "${1:-{\}}" '{
    "@context": "https://openvex.dev/ns/v0.2.0",
    statements: [({
      vulnerability: { name: "CVE-0000-1" },
      products: [{ "@id": "pkg:deb/debian/libexample@1.2.3-1%2Bdhi1" }],
      status: "not_affected",
      justification: "vulnerable_code_not_in_execute_path",
      impact_statement: "Nothing in the image loads it."
    } + $change)]
  }' > "${tmp}/project.vex.json"
}
assert_not_asked() {
  if [ -s "${tmp}/fake/calls" ]; then bad "$1 (Trivy was run)"; else ok "$1"; fi
}

new_fixture
statement
run_scan --vex "${tmp}/node.vex.json" --project-vex "${tmp}/project.vex.json" img:t
assert_exit 'a justified, versioned project VEX document is accepted' 0
if grep -qE -- "--vex ${tmp}/node\.vex\.json --vex [^ ]+/project-1\.vex\.json " "${tmp}/fake/calls"; then
  ok 'and a copy of it is passed to Trivy beside the base image one'
else
  bad 'and a copy of it is passed to Trivy beside the base image one'
fi
if grep -qF -- "${tmp}/project.vex.json" "${tmp}/fake/calls"; then
  bad 'and Trivy is never given the original file'
else
  ok 'and Trivy is never given the original file'
fi
if [ "$(cat "${tmp}/fake/vex-2")" = "$(jq -c . "${tmp}/project.vex.json")" ]; then
  ok "the copy is jq's re-serialisation of the document"
else
  bad "the copy is jq's re-serialisation of the document"
fi

new_fixture
statement '{"products":[{"@id":"pkg:deb/debian/libexample@1.2.3-1%2Bdhi1?arch=amd64&distro=debian-13.8"}]}'
run_scan --project-vex "${tmp}/project.vex.json" img:t
assert_exit 'a versioned package URL with qualifiers is accepted' 0

new_fixture
run_scan --project-vex "${tmp}/missing.vex.json" img:t
assert_exit 'a project VEX document that is not there fails' 1
assert_says 'as CVE003' "CVE003 ${tmp}/missing.vex.json is not a project VEX document this scan accepts"
assert_not_asked 'before Trivy runs'

# Each of these clears more than one judged package version, or says nothing
# of why: the gate refuses the document rather than the scan believing it.
cve003() {
  new_fixture
  if [ -n "$2" ]; then statement "$2"; else printf '%s\n' "$3" > "${tmp}/project.vex.json"; fi
  run_scan --project-vex "${tmp}/project.vex.json" img:t
  assert_exit "$1" 1
  assert_says "$1, as CVE003" 'CVE003'
  assert_not_asked "$1, before Trivy runs"
}
cve003 'a product with no version fails' '{"products":[{"@id":"pkg:deb/debian/libexample"}]}'
cve003 'a product with an empty version fails' '{"products":[{"@id":"pkg:deb/debian/libexample@"}]}'
cve003 'a product that is the image, with subcomponents, fails' \
  '{"products":[{"@id":"pkg:deb/debian/libexample@1","subcomponents":[{"@id":"pkg:deb/debian/libother"}]}]}'
cve003 'a product that is not a package URL fails' '{"products":[{"@id":"libexample@1"}]}'
cve003 'a statement with no products fails' '{"products":[]}'
cve003 'a fixed statement fails' '{"status":"fixed"}'
cve003 'an affected statement fails' '{"status":"affected"}'
cve003 'a statement with no justification fails' '{"justification":null}'
cve003 'a justification OpenVEX does not define fails' '{"justification":"not_reachable"}'
cve003 'a blank impact statement fails' '{"impact_statement":"  "}'
cve003 'a statement with no vulnerability fails' '{"vulnerability":{}}'
cve003 'a document with no statements fails' '' '{"statements":[]}'
cve003 'a document that is not JSON fails' '' 'not json'

# Trivy matches a key case-insensitively and takes the later one; jq does not.
# So each of these reads as compliant to a case-sensitive check, while Trivy
# would clear the package by name alone (#3934): every key is allowlisted.
cve003 'a later Products that names no version fails' \
  '{"Products":[{"@id":"pkg:deb/debian/libexample"}]}'
cve003 'a later Status fails' '{"Status":"fixed"}'
cve003 'a vulnerability with a later Name fails' '{"vulnerability":{"name":"CVE-0000-1","Name":"CVE-0000-2"}}'
cve003 'a vulnerability with aliases fails' '{"vulnerability":{"name":"CVE-0000-1","aliases":["CVE-0000-2"]}}'
cve003 'a top-level Statements fails' '' '{
  "@context": "https://openvex.dev/ns/v0.2.0",
  "statements": [{"vulnerability":{"name":"CVE-0000-1"},
    "products":[{"@id":"pkg:deb/debian/libexample@1.2.3-1"}],"status":"not_affected",
    "justification":"vulnerable_code_not_in_execute_path","impact_statement":"Not loaded."}],
  "Statements": [{"vulnerability":{"name":"CVE-0000-1"},
    "products":[{"@id":"pkg:deb/debian/libexample"}],"status":"not_affected",
    "justification":"vulnerable_code_not_in_execute_path","impact_statement":"Not loaded."}]
}'

# jq judges the LAST of several values in a file, and Trivy reads the FIRST:
# a name-only document followed by a compliant one is refused (#3934).
new_fixture
statement
{
  printf '%s\n' '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"vulnerability":{"name":"CVE-0000-1"},"products":[{"@id":"pkg:deb/debian/libexample"}],"status":"not_affected","justification":"vulnerable_code_not_in_execute_path","impact_statement":"x"}]}'
  cat "${tmp}/project.vex.json"
} > "${tmp}/two.vex.json"
run_scan --project-vex "${tmp}/two.vex.json" img:t
assert_exit 'a file with two JSON values fails' 1
assert_says 'a file with two JSON values fails, as CVE003' 'CVE003'
assert_not_asked 'a file with two JSON values fails, before Trivy runs'
# And whichever comes first: a file holds one document or it is refused.
new_fixture
statement
{ cat "${tmp}/project.vex.json"; printf '{}\n'; } > "${tmp}/two.vex.json"
run_scan --project-vex "${tmp}/two.vex.json" img:t
assert_exit 'a compliant document followed by another value fails' 1
assert_says 'a compliant document followed by another value fails, as CVE003' 'CVE003'

# Of two identical keys jq keeps the last and Trivy's decoder merges both, so
# what the first copy says beside the second would reach Trivy. Trivy reads
# jq's re-serialisation instead: each key once, the copy the rule judged.
# dup_key <name> <document>: the document is judged on its last copies, and
# Trivy's copy holds nothing from the first.
dup_key() {
  new_fixture
  printf '%s\n' "$2" > "${tmp}/dup.vex.json"
  run_scan --project-vex "${tmp}/dup.vex.json" img:t
  if [ "${code}" -ne 0 ] && grep -qF 'CVE003' <<< "${out}" && [ ! -s "${tmp}/fake/calls" ]; then
    ok "$1: refused"
  elif [ "${code}" -eq 0 ] && [ -f "${tmp}/fake/vex-1" ] &&
    [ "$(cat "${tmp}/fake/vex-1")" = "$(jq -c . "${tmp}/dup.vex.json")" ] &&
    ! grep -qE 'identifiers|aliases|"pkg:deb/debian/libexample"' "${tmp}/fake/vex-1"; then
    ok "$1: Trivy reads only the copy the rule judged"
  else
    bad "$1"
  fi
}
good='"status":"not_affected","justification":"vulnerable_code_not_in_execute_path","impact_statement":"Not loaded."'
dup_key 'duplicate products, the first with identifiers' \
  "{\"statements\":[{\"vulnerability\":{\"name\":\"CVE-0000-1\"},\"products\":[{\"identifiers\":{\"purl\":\"pkg:deb/debian/libexample\"}}],\"products\":[{\"@id\":\"pkg:deb/debian/libexample@1.2.3-1\"}],${good}}]}"
dup_key 'duplicate vulnerability, the first with aliases' \
  "{\"statements\":[{\"vulnerability\":{\"aliases\":[\"CVE-0000-2\"]},\"vulnerability\":{\"name\":\"CVE-0000-1\"},\"products\":[{\"@id\":\"pkg:deb/debian/libexample@1.2.3-1\"}],${good}}]}"
dup_key 'duplicate statements, the first name-only' \
  "{\"statements\":[{\"vulnerability\":{\"name\":\"CVE-0000-1\"},\"products\":[{\"@id\":\"pkg:deb/debian/libexample\"}],${good}}],\"statements\":[{\"vulnerability\":{\"name\":\"CVE-0000-1\"},\"products\":[{\"@id\":\"pkg:deb/debian/libexample@1.2.3-1\"}],${good}}]}"

# The document the instance's scan and deploy pass (#3934) meets the rule.
new_fixture
run_scan --project-vex "${SCRIPT_DIR}/../apps/instance/deploy/instance.vex.json" img:t
assert_exit "the instance's own VEX document is accepted" 0

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
