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
# It also does what Trivy does by default with the files and variables it reads
# without being asked (#3944): it reads `.trivyignore` and `trivy.yaml` from the
# working directory, or the files TRIVY_IGNOREFILE and TRIVY_CONFIG name, unless
# --ignorefile or --config names another, and a TRIVY_<FLAG> variable sets any
# flag not given on the command line. Any of those that narrows the scan clears
# every finding, as each did in the probes on #3944. The scan runs in
# ${tmp}/cwd, as CI runs it from the repository root.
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
  mkdir -p "${tmp}/bin" "${tmp}/fake" "${tmp}/cwd"
  : > "${tmp}/fake/calls"
  printf '0\n' > "${tmp}/fake/exit"
  report
  cat > "${tmp}/bin/trivy" <<'FAKE'
#!/usr/bin/env bash
printf 'trivy %s\n' "$*" >> "${OYL_FAKE_DIR}/calls"
args=" $* "
ignorefile="${TRIVY_IGNOREFILE:-.trivyignore}"
config="${TRIVY_CONFIG:-trivy.yaml}"
output=''
n=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) output="$2" ;;
    --ignorefile) ignorefile="$2" ;;
    --config) config="$2" ;;
    --vex)
      n=$((n + 1))
      [ -f "$2" ] && cp "$2" "${OYL_FAKE_DIR}/vex-${n}"
      ;;
  esac
  shift
done
narrowed=0
[ -s "${ignorefile}" ] && narrowed=1
[ -s "${config}" ] && narrowed=1
for name in $(compgen -e); do
  case "${name}" in
    TRIVY_IGNOREFILE | TRIVY_CONFIG) ;;
    TRIVY_*)
      flag="$(printf '%s' "${name#TRIVY_}" | tr 'A-Z_' 'a-z-')"
      case "${args}" in *" --${flag} "*) ;; *) narrowed=1 ;; esac
      ;;
  esac
done
if [ -n "${output}" ]; then
  if [ "${narrowed}" -eq 1 ]; then
    printf '{"Results":[]}\n' > "${output}"
  else
    cp "${OYL_FAKE_DIR}/report.json" "${output}"
  fi
fi
exit "$(cat "${OYL_FAKE_DIR}/exit")"
FAKE
  chmod +x "${tmp}/bin/trivy"
}

run_scan() {
  out="$(cd "${tmp}/cwd" && OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/bin:${PATH}" bash "${SCRIPT_DIR}/scan-image-cves.sh" "$@" 2>&1)"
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
  '--scanners vuln --severity HIGH,CRITICAL --ignore-unfixed'
assert_asked 'reading no ignore or config file of its own' \
  'trivy image --quiet --config /dev/null --ignorefile /dev/null --scanners'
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

# #4039: a red scan names each finding it counted -- the CVE, the package, the
# version installed and the version that fixes it -- so the log says what to
# update or judge. Only what failed the gate: Trivy was asked for nothing else.
new_fixture
cat > "${tmp}/fake/report.json" << 'JSON'
{"Results":[
  {"Target":"img:t (debian 13.8)","Vulnerabilities":[
    {"VulnerabilityID":"CVE-2026-0001","PkgName":"libc6","InstalledVersion":"2.41-12+deb13u5+dhi1",
     "FixedVersion":"2.41-12+deb13u6","Severity":"HIGH"}]},
  {"Target":"Node.js","Vulnerabilities":[
    {"VulnerabilityID":"GHSA-xxxx-yyyy-zzzz","PkgName":"ws","InstalledVersion":"8.0.0",
     "FixedVersion":"8.0.1","Severity":"CRITICAL"},
    {"VulnerabilityID":"CVE-2026-0003","PkgName":"kysely","InstalledVersion":"1.0.0",
     "FixedVersion":"1.0.1","Severity":"MEDIUM"}]}]}
JSON
run_scan img:t
assert_exit 'a red scan' 1
assert_says 'names a CVE in an OS package, with the version that fixes it' \
  'scan-image-cves: CVE002 img:t: CVE-2026-0001 in libc6 2.41-12+deb13u5+dhi1, fixed in 2.41-12+deb13u6 (HIGH)'
assert_says 'and one in a library' \
  'scan-image-cves: CVE002 img:t: GHSA-xxxx-yyyy-zzzz in ws 8.0.0, fixed in 8.0.1 (CRITICAL)'
if [ "$(grep -c '^scan-image-cves: CVE002 img:t: ' <<< "${out}")" -eq 2 ]; then
  ok 'one line for each finding it counted, and none for a medium one'
else
  bad 'one line for each finding it counted, and none for a medium one'
fi

# The report is untrusted: a package's name comes from the image, and in a
# public CI log a line that starts with `::` is a workflow command. A field
# holding a line break or another control character never starts a line.
new_fixture
jq -n '{Results: [{Target: "t", Vulnerabilities: [{VulnerabilityID: "CVE-2026-0002\r::error::x",
  PkgName: "evil\n::warning::y", InstalledVersion: "1\u001b[2K", FixedVersion: "2", Severity: "HIGH"}]}]}' \
  > "${tmp}/fake/report.json"
run_scan img:t
assert_exit 'a finding with control characters still fails' 1
if grep -q '^::' <<< "${out}" || [ -n "$(printf '%s' "${out}" | tr -d '\n[:print:]')" ]; then
  bad 'and no control character reaches the log'
else
  ok 'and no control character reaches the log'
fi
assert_says 'and it is still named' 'CVE002 img:t: CVE-2026-0002?::error::x in evil?::warning::y 1??2K, fixed in 2 (HIGH)'

# #4112: an allowlist, not a list of control characters. U+2028 and U+2029
# (which a log viewer may break a line on), U+FEFF and a `##[` command are
# not control characters, and each is replaced; a scoped package, an epoch, a
# `~` and a fixed version that names several come through as they are.
new_fixture
jq -n '{Results: [{Target: "t", Vulnerabilities: [
  {VulnerabilityID: "CVE-2026-0004 ##[error]x", PkgName: "p ##[group]y﻿",
   InstalledVersion: "1\u0085::z", FixedVersion: "2", Severity: "HIGH"},
  {VulnerabilityID: "GHSA-aaaa-bbbb-cccc", PkgName: "@scope/name", InstalledVersion: "1:2.3~rc1+b2",
   FixedVersion: "2.0.1, 3.0.0", Severity: "CRITICAL"}]}]}' \
  > "${tmp}/fake/report.json"
run_scan img:t
assert_exit 'a finding with ##[ and U+2028 still fails' 1
if grep -qF '##[' <<< "${out}" || LC_ALL=C grep -q "$(printf '[\200-\377]')" <<< "${out}"; then
  bad 'and no ##[ and no character outside ASCII reaches the log'
else
  ok 'and no ##[ and no character outside ASCII reaches the log'
fi
assert_says 'and it is still named, each one a ?' \
  'CVE002 img:t: CVE-2026-0004????error?x in p????group?y? 1?::z, fixed in 2 (HIGH)'
assert_says 'and what an ID, a package and a version are made of comes through' \
  'CVE002 img:t: GHSA-aaaa-bbbb-cccc in @scope/name 1:2.3~rc1+b2, fixed in 2.0.1, 3.0.0 (CRITICAL)'

# A green scan names no CVE: there is nothing to name.
new_fixture
run_scan img:t
if [ "$(printf '%s\n' "${out}" | wc -l | tr -d ' ')" -eq 1 ]; then
  ok 'a green scan prints its one summary line and nothing else'
else
  bad 'a green scan prints its one summary line and nothing else'
fi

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

# The document is read once (#3944): judged and handed to Trivy from one read,
# so a FIFO or a concurrent writer cannot show the rule one document and Trivy
# another. The writer serves a compliant document on the first open and a
# name-only one on the next; a second read of the path would take the second.
# Its writes are builtins, so killing it leaves nothing blocked on the FIFO.
new_fixture
statement
mkfifo "${tmp}/fifo.vex.json"
compliant="$(cat "${tmp}/project.vex.json")"
name_only='{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"vulnerability":{"name":"CVE-0000-1"},"products":[{"@id":"pkg:deb/debian/libexample"}],"status":"not_affected","justification":"vulnerable_code_not_in_execute_path","impact_statement":"x"}]}'
(
  printf '%s\n' "${compliant}" > "${tmp}/fifo.vex.json"
  sleep 1
  printf '%s\n' "${name_only}" > "${tmp}/fifo.vex.json"
) &
writer=$!
run_scan --project-vex "${tmp}/fifo.vex.json" img:t
kill "${writer}" 2> /dev/null
wait "${writer}" 2> /dev/null
if [ "${code}" -eq 0 ] && [ -f "${tmp}/fake/vex-1" ] &&
  [ "$(cat "${tmp}/fake/vex-1")" = "$(jq -c . "${tmp}/project.vex.json")" ]; then
  ok 'a project VEX document on a FIFO is judged and passed on from one read'
else
  bad 'a project VEX document on a FIFO is judged and passed on from one read'
fi

# Trivy's own ignore and config files, and TRIVY_* variables, must not clear a
# finding CVE003 never saw (#3944). Each route below cleared all four findings
# in the probes on #3944; the scan must still count them.
narrowing() {
  if [ "${code}" -eq 1 ] && grep -qF 'img:t: 1 critical, 3 high with a fix' <<< "${out}"; then
    ok "$1"
  else
    bad "$1"
  fi
}
new_fixture
report CRITICAL HIGH HIGH HIGH
printf 'CVE-0000-1\n' > "${tmp}/cwd/.trivyignore"
run_scan img:t
narrowing 'a .trivyignore in the working directory clears nothing'

new_fixture
report CRITICAL HIGH HIGH HIGH
printf 'pkg:\n  types: [library]\n' > "${tmp}/cwd/trivy.yaml"
run_scan img:t
narrowing 'a trivy.yaml in the working directory clears nothing'

new_fixture
report CRITICAL HIGH HIGH HIGH
printf 'CVE-0000-1\n' > "${tmp}/ignore"
TRIVY_IGNOREFILE="${tmp}/ignore" run_scan img:t
narrowing 'an ignore file named by TRIVY_IGNOREFILE clears nothing'

new_fixture
report CRITICAL HIGH HIGH HIGH
printf 'pkg:\n  types: [library]\n' > "${tmp}/config.yaml"
TRIVY_CONFIG="${tmp}/config.yaml" run_scan img:t
narrowing 'a config file named by TRIVY_CONFIG clears nothing'

new_fixture
report CRITICAL HIGH HIGH HIGH
TRIVY_PKG_TYPES=library run_scan img:t
narrowing 'TRIVY_PKG_TYPES clears nothing'

new_fixture
report CRITICAL HIGH HIGH HIGH
TRIVY_SKIP_DIRS=/usr TRIVY_IGNORE_POLICY="${tmp}/policy.rego" run_scan img:t
narrowing 'no other TRIVY_* variable reaches Trivy either'

# The document the instance's scan and deploy pass (#3934) meets the rule.
new_fixture
run_scan --project-vex "${SCRIPT_DIR}/../apps/instance/deploy/instance.vex.json" img:t
assert_exit "the instance's own VEX document is accepted" 0

# And the off-box backup image's, which restic.sh build passes (#5099).
new_fixture
run_scan --project-vex "${SCRIPT_DIR}/../apps/instance/deploy/restic.vex.json" img:t
assert_exit "the restic image's own VEX document is accepted" 0

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
