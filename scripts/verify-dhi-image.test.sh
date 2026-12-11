#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/verify-dhi-image.sh -- #3776.
#
# Each case copies the script and the committed DHI key into a throwaway
# directory and runs it with a fake `cosign` and `regctl` first on PATH, the
# way mirror-dhi-image.test.sh fakes `regctl`. The fake cosign verifies
# exactly the references listed in ${tmp}/fake/signed -- anything else is
# "signed by another key" -- and the fake regctl lists the referrers a case
# writes to ${tmp}/fake/referrers, one `<digest> <predicate type>` line each,
# which is what the script's --format template prints from a real listing.
# A verified signature's payload is printed as Docker signs a DHI (#3778): the
# repository `index.docker.io/dhi/<name>` and the tag given among the signed
# tags -- or ${tmp}/fake/payload, word for word, when a case writes one.
# Every call is appended to ${tmp}/fake/calls. The image's manifest for the
# platform is ${tmp}/fake/platform (PLATFORM_DIGEST), and every attestation's
# statement names it as its subject (#3803's review) -- the VEX document's is
# ${tmp}/fake/vex.json, and a case that writes ${tmp}/fake/subject gives every
# other statement that subject instead. Every other statement's predicateType
# is the type its listing names (#3861), or ${tmp}/fake/predicate-type when a
# case writes one. A case that writes ${tmp}/fake/statement-<hex>.json serves
# that file as the statement of the attestation with that digest instead
# (#3860's second VEX document).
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
PLATFORM_DIGEST='sha256:9e45111111111111111111111111111111111111111111111111111111111111'
# Another image's manifest for the platform (DHI007).
OTHER_PLATFORM='sha256:0449111111111111111111111111111111111111111111111111111111111111'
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

# vex_statement <OpenVEX document> <subject digest>: the VEX attestation's
# in-toto statement, as DHI serves it.
vex_statement() {
  printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"https://openvex.dev/ns/v0.2.0","subject":[{"name":"pkg:docker/dhi/node@26.14.0-0-debian13&platform=linux/amd64","digest":{"sha256":"%s"}}],"predicate":%s}\n' \
    "${2#sha256:}" "$1" > "${tmp}/fake/vex.json"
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
  printf '%s\n' "${PLATFORM_DIGEST}" > "${tmp}/fake/platform"
  vex_statement '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[]}' "${PLATFORM_DIGEST}"
  cat > "${tmp}/bin/cosign" <<'FAKE'
#!/usr/bin/env bash
fake="${OYL_FAKE_DIR}"
printf 'cosign %s\n' "$*" >> "${fake}/calls"
[ "$1" = verify ] || { printf 'fake cosign: unexpected %s\n' "$*" >&2; exit 99; }
grep -qxF -- "${@: -1}" "${fake}/signed" || { printf 'error: no matching signatures\n' >&2; exit 1; }
if [ -f "${fake}/payload" ]; then cat "${fake}/payload"; exit 0; fi
reference="${@: -1}"
reference="${reference%@*}"
name="${reference##*/}"
tag=''
case "${name}" in *:*) tag="${name#*:}"; name="${name%%:*}" ;; esac
printf '[{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/%s"},"type":"cosign container image signature"},"optional":{"tags":"dhi/%s:26, dhi/%s:%s"}}]\n' \
  "${name}" "${name}" "${name}" "${tag:-latest}"
FAKE
  cat > "${tmp}/bin/regctl" <<'FAKE'
#!/usr/bin/env bash
fake="${OYL_FAKE_DIR}"
printf 'regctl %s\n' "$*" >> "${fake}/calls"
case "$1 $2" in
  'artifact list')
    [ -f "${fake}/list-fails" ] && { printf 'fake regctl: 429 Too Many Requests\n' >&2; exit 1; }
    cat "${fake}/referrers" ;;
  'artifact get')
    [ -f "${fake}/statement-${3##*@sha256:}.json" ] && { cat "${fake}/statement-${3##*@sha256:}.json"; exit 0; }
    case "$3" in
      *@sha256:cccc*) cat "${fake}/vex.json" ;;
      *)
        subject="$(cat "${fake}/subject" 2>/dev/null || cat "${fake}/platform")"
        type="$(cat "${fake}/predicate-type" 2>/dev/null || awk -v d="${3##*@}" '$1 == d { print $2; exit }' "${fake}/referrers")"
        printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"%s","subject":[{"name":"pkg:docker/dhi/x","digest":{"sha256":"%s"}}],"predicate":{}}\n' \
          "${type}" "${subject#sha256:}" ;;
    esac ;;
  'image digest') cat "${fake}/platform" ;;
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
# Any number of seconds: the fake is instant, but a loaded runner (the checks
# shard runs this beside 40 other commands) once took 1 s here (#3778).
if grep -qE '^verify-dhi-image: +[0-9]+s regctl artifact list ' <<< "${out}"; then
  ok 'and says on stderr how long each request took'
else
  bad 'and says on stderr how long each request took'
fi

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

# #3778: DHI serves the VEX document as an in-toto statement around it, which
# Trivy cannot read, so the OpenVEX predicate is what is kept.
new_fixture
vex_statement '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"status":"not_affected"}]}' "${PLATFORM_DIGEST}"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a VEX document inside an in-toto statement passes' 0
if [ "$(jq -c . "${tmp}/vex/node.vex.json" 2>/dev/null)" = '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"status":"not_affected"}]}' ]; then
  ok 'and --vex-dir keeps the OpenVEX predicate, not the statement'
else
  bad 'and --vex-dir keeps the OpenVEX predicate, not the statement'
fi

# #3860: DHI publishes one VEX attestation per vulnerability, and only the
# first was kept, so the scan reported CVEs the others mark not_affected.
VEX2='sha256:cccc222222222222222222222222222222222222222222222222222222222222'
# second_vex <OpenVEX document> [<subject digest> [<signed predicateType>]]: a
# second VEX attestation, signed, listed after the first and served as its own
# statement.
second_vex() {
  local subject="${2:-${PLATFORM_DIGEST}}" type="${3:-https://openvex.dev/ns/v0.2.0}"
  printf '%s\n' "dhi.io/node@${VEX2}" >> "${tmp}/fake/signed"
  att 'https://openvex.dev/ns/v0.2.0' "${VEX}" "${VEX2}"
  printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"%s","subject":[{"name":"pkg:docker/dhi/node","digest":{"sha256":"%s"}}],"predicate":%s}\n' \
    "${type}" "${subject#sha256:}" "$1" > "${tmp}/fake/statement-${VEX2#sha256:}.json"
}
FIRST_DOC='{"@context":"https://openvex.dev/ns/v0.2.0","@id":"https://example.test/vex/1","timestamp":"2026-12-01T00:00:00Z","statements":[{"vulnerability":{"name":"CVE-2026-0001"},"status":"not_affected","justification":"vulnerable_code_not_present"}]}'
SECOND_DOC='{"@context":"https://openvex.dev/ns/v0.2.0","@id":"https://example.test/vex/2","timestamp":"2026-12-02T00:00:00Z","statements":[{"vulnerability":{"name":"CVE-2026-0002"},"status":"not_affected","justification":"vulnerable_code_not_present"}]}'

new_fixture
vex_statement "${FIRST_DOC}" "${PLATFORM_DIGEST}"
second_vex "${SECOND_DOC}"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'an image with two VEX attestations passes' 0
assert_asked 'the second VEX document'"'"'s own signature is verified' "--insecure-ignore-tlog=true dhi.io/node@${VEX2}"
assert_asked 'and its statement fetched' "regctl artifact get dhi.io/node@${VEX2}"
if [ "$(ls "${tmp}/vex")" = node.vex.json ] &&
  [ "$(jq -c '[.statements[] | [.vulnerability.name, .status, .timestamp]]' "${tmp}/vex/node.vex.json" 2>/dev/null)" = \
    '[["CVE-2026-0001","not_affected","2026-12-01T00:00:00Z"],["CVE-2026-0002","not_affected","2026-12-02T00:00:00Z"]]' ]; then
  ok '--vex-dir keeps ONE document with the statements of both, each with its own document'"'"'s timestamp'
else
  bad '--vex-dir keeps ONE document with the statements of both, each with its own document'"'"'s timestamp'
fi
if [ "$(jq -c '[."@context", ."@id", .timestamp]' "${tmp}/vex/node.vex.json" 2>/dev/null)" = \
  '["https://openvex.dev/ns/v0.2.0","https://example.test/vex/1","2026-12-01T00:00:00Z"]' ]; then
  ok 'and it is an OpenVEX document, the first one'"'"'s'
else
  bad 'and it is an OpenVEX document, the first one'"'"'s'
fi

# The acceptance case: a CVE marked not_affected in the SECOND of two VEX
# attestations is not reported by the CVE scan, given what --vex-dir kept the
# way the workflow gives it (every *.vex.json). The fake trivy drops each
# finding that a --vex document marks not_affected, as Trivy does.
mkdir -p "${tmp}/scan-bin"
cat > "${tmp}/scan-bin/trivy" <<'FAKE'
#!/usr/bin/env bash
output=''
cleared='[]'
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output) output="$2" ;;
    --vex) cleared="$(jq -c --argjson c "${cleared}" '$c + [.statements[] | select(.status == "not_affected") | .vulnerability.name]' "$2")" ;;
  esac
  shift
done
jq --argjson c "${cleared}" '.Results[].Vulnerabilities |= map(select(.VulnerabilityID | IN($c[]) | not))' \
  "${OYL_FAKE_DIR}/report.json" > "${output}"
FAKE
chmod +x "${tmp}/scan-bin/trivy"
printf '{"Results":[{"Target":"t","Vulnerabilities":[%s,%s]}]}\n' \
  '{"VulnerabilityID":"CVE-2026-0001","PkgName":"a","InstalledVersion":"1","FixedVersion":"2","Severity":"HIGH"}' \
  '{"VulnerabilityID":"CVE-2026-0002","PkgName":"b","InstalledVersion":"1","FixedVersion":"2","Severity":"CRITICAL"}' \
  > "${tmp}/fake/report.json"
vex_args=()
for document in "${tmp}"/vex/*.vex.json; do vex_args+=(--vex "${document}"); done
out="$(OYL_FAKE_DIR="${tmp}/fake" PATH="${tmp}/scan-bin:${PATH}" bash "${SCRIPT_DIR}/scan-image-cves.sh" "${vex_args[@]}" image:scan 2>&1)"
code=$?
assert_exit 'and the CVE scan does not report the CVE the second marks not_affected' 0
assert_says 'nor the first'"'"'s' 'image:scan: 0 critical, 0 high with a fix'

new_fixture
vex_statement "${FIRST_DOC}" "${PLATFORM_DIGEST}"
second_vex '{"@context":"https://openvex.dev/ns/v0.2.0","timestamp":"2026-12-02T00:00:00Z","statements":[{"vulnerability":{"name":"CVE-2026-0002"},"status":"not_affected","timestamp":"2026-12-03T00:00:00Z"}]}'
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
if [ "$(jq -r '.statements[1].timestamp' "${tmp}/vex/node.vex.json" 2>/dev/null)" = 2026-12-03T00:00:00Z ]; then
  ok 'a statement'"'"'s own timestamp is kept'
else
  bad 'a statement'"'"'s own timestamp is kept'
fi

new_fixture
second_vex "${SECOND_DOC}"
grep -vxF "dhi.io/node@${VEX2}" "${tmp}/fake/signed" > "${tmp}/fake/s" && mv "${tmp}/fake/s" "${tmp}/fake/signed"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a second VEX document signed by another key fails' 1
assert_says 'as DHI003, naming it' "DHI003 the VEX attestation ${VEX2} is not signed with the DHI key"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

new_fixture
second_vex "${SECOND_DOC}" "${D2}"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a second VEX document about another image fails' 1
assert_says 'as DHI007, naming it' "DHI007 the VEX attestation ${VEX2} is not about this image"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

# #4211: DHI008 holds for every VEX document, not only the first -- where
# #3860's merge and #3861's type check meet.
new_fixture
second_vex "${SECOND_DOC}" "${PLATFORM_DIGEST}" 'https://cyclonedx.org/bom/v1.6'
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a second VEX document whose signed statement is another type fails' 1
assert_says 'as DHI008, naming it' \
  "DHI008 the VEX attestation ${VEX2} is listed as https://openvex.dev/ns/v0.2.0, but its signed statement's predicateType is not"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

# #4211: a statement file is ONE JSON value. `jq -e` judges only the last value
# in a file and the merge slurps every one, so a file whose last value passes
# could carry a first value about another image, of another type, into the
# scan's VEX.
new_fixture
second_vex "${SECOND_DOC}"
{
  printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"https://cyclonedx.org/bom/v1.6","subject":[{"digest":{"sha256":"%s"}}],"predicate":{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"vulnerability":{"name":"CVE-2026-0009"},"status":"not_affected"}]}}\n' \
    "${OTHER_PLATFORM#sha256:}"
  cat "${tmp}/fake/statement-${VEX2#sha256:}.json"
} > "${tmp}/fake/two-values" && mv "${tmp}/fake/two-values" "${tmp}/fake/statement-${VEX2#sha256:}.json"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a VEX statement file holding two JSON values fails, though its last one passes' 1
assert_says 'as DHI004, naming it' "DHI004 the VEX document ${VEX2} could not be fetched as JSON"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

new_fixture
{
  printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"https://slsa.dev/provenance/v0.2","subject":[{"digest":{"sha256":"%s"}}],"predicate":{}}\n' \
    "${OTHER_PLATFORM#sha256:}" "${PLATFORM_DIGEST#sha256:}"
} > "${tmp}/fake/statement-${PROV#sha256:}.json"
run_verify "${IMAGE}"
assert_exit 'a provenance statement file holding two JSON values fails, though its last one passes' 1
assert_says 'as DHI007, naming it' "DHI007 the SLSA provenance attestation ${PROV} is not about this image: its statement could not be fetched as one JSON value"

# #4245: the two fixtures above put the failing value first, so a check that
# judged only the first value, or took any number of values that each pass,
# was caught by one message. These two catch each on its own.
new_fixture
second_vex "${SECOND_DOC}"
{
  cat "${tmp}/fake/statement-${VEX2#sha256:}.json"
  printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"https://cyclonedx.org/bom/v1.6","subject":[{"digest":{"sha256":"%s"}}],"predicate":{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"vulnerability":{"name":"CVE-2026-0009"},"status":"not_affected"}]}}\n' \
    "${OTHER_PLATFORM#sha256:}"
} > "${tmp}/fake/two-values" && mv "${tmp}/fake/two-values" "${tmp}/fake/statement-${VEX2#sha256:}.json"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a VEX statement file whose first value passes and last fails, fails' 1
assert_says 'as DHI004, naming it' "DHI004 the VEX document ${VEX2} could not be fetched as JSON"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

new_fixture
second_vex "${SECOND_DOC}"
cat "${tmp}/fake/statement-${VEX2#sha256:}.json" "${tmp}/fake/statement-${VEX2#sha256:}.json" > "${tmp}/fake/two-values" &&
  mv "${tmp}/fake/two-values" "${tmp}/fake/statement-${VEX2#sha256:}.json"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'a VEX statement file holding two values that each pass fails' 1
assert_says 'as DHI004, naming it' "DHI004 the VEX document ${VEX2} could not be fetched as JSON"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and nothing is kept for the scan'; else ok 'and nothing is kept for the scan'; fi

for broken in 'not json' '{"@context":"https://openvex.dev/ns/v0.2.0","statements":{"vulnerability":{"name":"CVE-2026-0002"}}}' \
  '{"@context":"https://openvex.dev/ns/v0.2.0","statements":["CVE-2026-0002"]}'; do
  new_fixture
  second_vex "${broken}"
  run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
  assert_exit "a second VEX document that is not OpenVEX fails: ${broken}" 1
  assert_says 'as DHI004, naming it' "DHI004 the VEX document ${VEX2} could not be fetched as JSON"
done

# --- FAIL -------------------------------------------------------------------------

new_fixture
grep -vxF "${IMAGE}" "${tmp}/fake/signed" > "${tmp}/fake/s" && mv "${tmp}/fake/s" "${tmp}/fake/signed"
run_verify "${IMAGE}"
assert_exit 'an image signed by another key fails' 1
assert_says 'as DHI002' "FAIL ${IMAGE}: DHI002 the signature does not verify against scripts/dhi/dhi-2.pub"
assert_not_asked 'and its attestations are not read' 'regctl artifact list'

# DHI006 (#3778; #3779's review F7, F8): Docker's key signed it, but for
# another image. The payloads are the shape `cosign verify` prints for a DHI.
signed_as() {
  printf '[{"critical":{"identity":{"docker-reference":"%s"},"image":{"docker-manifest-digest":"%s"}},"optional":{"tags":"%s"}}]\n' \
    "$1" "${D1}" "$2" > "${tmp}/fake/payload"
}

new_fixture
signed_as 'index.docker.io/dhi/node' 'dhi/node:26.14.0-debian13-dev,dhi/node:26-dev'
run_verify "${IMAGE}"
assert_exit "the -dev image's digest under the runtime tag fails" 1
assert_says 'as DHI006, naming the tag it should carry' \
  "FAIL ${IMAGE}: DHI006 the signature is for another image: it does not name dhi/node:26.14.0-debian13"
assert_not_asked 'and its attestations are not read' 'regctl artifact list'

new_fixture
signed_as 'index.docker.io/dhi/caddy' 'dhi/caddy:2.11.9-debian13,dhi/node:26.14.0-debian13'
run_verify "${IMAGE}"
assert_exit 'another repository'"'"'s image under this name fails, whatever its tags say' 1
assert_says 'as DHI006' 'DHI006 the signature is for another image: it does not name dhi/node:26.14.0-debian13'

new_fixture
signed_as 'index.docker.io/notdhi/node' 'dhi/node:26.14.0-debian13'
run_verify "${IMAGE}"
assert_exit 'a repository that only ends in the same letters fails' 1
assert_says 'as DHI006' 'DHI006'

new_fixture
printf '[{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/node"}}}]\n' > "${tmp}/fake/payload"
run_verify "${IMAGE}"
assert_exit 'a signature with no signed tags fails a tagged reference' 1
assert_says 'as DHI006' 'DHI006'

new_fixture
printf 'not json\n' > "${tmp}/fake/payload"
run_verify "${IMAGE}"
assert_exit 'a payload that cannot be read fails' 1
assert_says 'as DHI006' 'DHI006'

new_fixture
printf '[{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/caddy"}},"optional":{"tags":"dhi/caddy:2"}},{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/node"}},"optional":{"tags":"dhi/node:26,dhi/node:26.14.0-debian13"}}]\n' \
  > "${tmp}/fake/payload"
run_verify "${IMAGE}"
assert_exit 'one matching signature among several passes' 0

# #4245: cosign prints ONE JSON list per image. Output holding two is not
# that, whichever of them names this image.
new_fixture
printf '%s\n' '[{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/caddy"}},"optional":{"tags":"dhi/caddy:2"}}]' \
  '[{"critical":{"identity":{"docker-reference":"index.docker.io/dhi/node"}},"optional":{"tags":"dhi/node:26.14.0-debian13"}}]' \
  > "${tmp}/fake/payload"
run_verify "${IMAGE}"
assert_exit 'signature output holding two JSON values fails, though its last one names this image' 1
assert_says 'as DHI006' "FAIL ${IMAGE}: DHI006"
assert_not_asked 'and its attestations are not read' 'regctl artifact list'

new_fixture
signed_as 'index.docker.io/dhi/node' 'dhi/node:26'
printf '%s\n' "dhi.io/node@${D1}" >> "${tmp}/fake/signed"
run_verify "dhi.io/node@${D1}"
assert_exit 'a reference with no tag is held to the repository alone' 0
assert_says 'and passes' "PASS dhi.io/node@${D1}"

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

# DHI007 (#3803's review): GHCR keeps referrers in a tag anyone who can push
# to the package can rewrite, so it could list a real, Docker-signed
# attestation of ANOTHER image. Its statement's subject gives it away.
new_fixture
vex_statement '{"@context":"https://openvex.dev/ns/v0.2.0","statements":[{"status":"not_affected"}]}' "${OTHER_PLATFORM}"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit "a Docker-signed VEX document about another image fails" 1
assert_says 'as DHI007, naming it and the manifest it should name' \
  "DHI007 the VEX attestation ${VEX} is not about this image: its statement could not be fetched as one JSON value, or its subject is not ${PLATFORM_DIGEST}, the manifest for linux/amd64"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and it is not kept for the scan'; else ok 'and it is not kept for the scan'; fi

new_fixture
printf '%s\n' "${OTHER_PLATFORM}" > "${tmp}/fake/subject"
run_verify "${IMAGE}"
assert_exit 'a provenance and an SBOM about another image fail too' 1
assert_says 'as DHI007' "DHI007 the SLSA provenance attestation ${PROV} is not about this image"
assert_asked 'each statement is fetched, not only the VEX document' "regctl artifact get dhi.io/node@${SBOM}"
assert_asked 'and the manifest for the platform is resolved' "regctl image digest --platform linux/amd64 ${IMAGE}"

# DHI008 (#3861): the kind of each attestation is read from the list's
# annotation, which is not signed; the signed statement must agree.
new_fixture
printf '%s\n' 'https://openvex.dev/ns/v0.2.0' > "${tmp}/fake/predicate-type"
run_verify "${IMAGE}"
assert_exit 'a provenance whose signed statement is a VEX document fails' 1
assert_says 'as DHI008, naming it and the type it was listed as' \
  "DHI008 the SLSA provenance attestation ${PROV} is listed as https://slsa.dev/provenance/v0.2, but its signed statement's predicateType is not"

new_fixture
printf '{"_type":"https://in-toto.io/Statement/v0.1","predicateType":"https://cyclonedx.org/bom/v1.6","subject":[{"digest":{"sha256":"%s"}}],"predicate":{"@context":"https://openvex.dev/ns/v0.2.0","statements":[]}}\n' \
  "${PLATFORM_DIGEST#sha256:}" > "${tmp}/fake/vex.json"
run_verify --vex-dir "${tmp}/vex" "${IMAGE}"
assert_exit 'an SBOM listed as the VEX document fails' 1
assert_says 'as DHI008' "DHI008 the VEX attestation ${VEX} is listed as https://openvex.dev/ns/v0.2.0"
if [ -e "${tmp}/vex/node.vex.json" ]; then bad 'and it is not kept for the scan'; else ok 'and it is not kept for the scan'; fi

new_fixture
printf '{"_type":"https://in-toto.io/Statement/v0.1","subject":[{"digest":{"sha256":"%s"}}],"predicate":{"statements":[]}}\n' \
  "${PLATFORM_DIGEST#sha256:}" > "${tmp}/fake/vex.json"
run_verify "${IMAGE}"
assert_exit 'a statement with no predicateType fails' 1
assert_says 'as DHI008' "DHI008 the VEX attestation ${VEX}"

new_fixture
att 'https://openvex.dev/ns/v0.2.0'
att 'https://openvex.dev/ns' "${VEX}"
run_verify "${IMAGE}"
assert_exit 'a VEX type the list names that the statement does not, though both are VEX types, fails' 1
assert_says 'as DHI008' "DHI008 the VEX attestation ${VEX} is listed as https://openvex.dev/ns,"

# #4211: the listed type is the WHOLE annotation, not its first word, so an
# annotation that only begins with a VEX type lists no VEX attestation.
new_fixture
att 'https://openvex.dev/ns/v0.2.0'
printf '%s %s\n' "${VEX}" 'https://openvex.dev/ns/v0.2.0 https://openvex.dev/ns' >> "${tmp}/fake/referrers"
run_verify "${IMAGE}"
assert_exit 'an annotation that only begins with a VEX type is not a VEX listing' 1
assert_says 'as DHI003' 'DHI003 no VEX attestation for linux/amd64'

new_fixture
: > "${tmp}/fake/platform"
run_verify "${IMAGE}"
assert_exit 'a manifest for the platform that cannot be resolved fails' 1
assert_says 'as DHI007' 'DHI007 the manifest for linux/amd64 could not be resolved'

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
