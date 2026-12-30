#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# scan-image-cves.sh -- fail on a critical or high CVE that has a fix (#3776).
#
# Scans a built image with Trivy, for vulnerabilities only, and fails when it
# holds a CRITICAL or HIGH one that has a fixed version -- `--ignore-unfixed`,
# so a CVE nobody can fix yet is not a red build -- and that no VEX document
# given marks `not_affected`. Docker Hardened Images ship an OpenVEX document
# for that (scripts/verify-dhi-image.sh --vex-dir keeps it); pass it with
# --vex.
#
# --project-vex is the project's own VEX document (#3934),
# apps/instance/deploy/instance.vex.json: a not_affected statement this
# project wrote, for a CVE in the base that cannot reach this service.
# It is read ONCE, into jq's own re-serialisation (#3944), and CVE003 judges
# that copy, which is what Trivy is given, never the original bytes: every
# statement must be `not_affected` with an OpenVEX justification and a
# written impact statement, and name its products as package URLs WITH A
# VERSION and nothing else. So a statement can never clear a package by name
# alone: a base image that carries any other version of it is scanned, and
# judged, again.
#
# It prints one summary line -- `<image>: N critical, M high with a fix` --
# and, when that fails the gate, one CVE002 line for each finding it counted:
# the CVE, the package, the version installed and the version that fixes it
# (#4039). Until then it printed counts only, and the red scan of 2026-12-09
# named nothing a person could act on. Only the findings that fail the gate are
# named, never the full list, and each is a published CVE with a fix in an
# image built from this public tree on a public base, which anyone can scan
# for themselves. Trivy's JSON report is written where --report says.
#
# Run by .github/workflows/scan-instance-image.yml on the instance image, by
# deploy/vps/deploy.sh on the one it built, and by deploy/vps/restic.sh on the
# off-box backup's restic image, which has no project VEX document (#5099).
#
# Rules:
#   CVE001  the scan did not run (no Trivy, no image, no database)
#   CVE002  the image holds a critical or high CVE with a fix
#   CVE003  a --project-vex document is missing or states more than a
#           justified not_affected for a versioned package URL
#
# Trivy reads no ignore or config file and no TRIVY_* variable (#3944). By
# default it reads `.trivyignore` and `trivy.yaml` from the working directory,
# and a TRIVY_<FLAG> variable sets any flag the command line does not; a
# `.trivyignore`, a `trivy.yaml` with `pkg.types: [library]`, TRIVY_IGNOREFILE
# or TRIVY_PKG_TYPES each cleared every finding without CVE003 seeing why. So
# the scan passes --ignorefile /dev/null and --config /dev/null, and unsets
# every TRIVY_* variable first: what the scan clears is what --vex says.
#
# Its own suite, with a fake `trivy` on PATH:
#   bash scripts/scan-image-cves.test.sh
#
# Run: bash scripts/scan-image-cves.sh [--vex FILE]... [--project-vex FILE]... [--report FILE] <image>

set -uo pipefail

work="$(mktemp -d)" || exit 1
trap 'rm -rf "${work}"' EXIT

vex=()
project_vex=()
report=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --vex) vex+=(--vex "$2"); shift 2 ;;
    # Trivy reads the copy CVE003 writes below, in the place the original was given.
    --project-vex)
      project_vex+=("$2")
      vex+=(--vex "${work}/project-${#project_vex[@]}.vex.json")
      shift 2
      ;;
    --report) report="$2"; shift 2 ;;
    *) break ;;
  esac
done
[ "$#" -eq 1 ] || { printf 'usage: scan-image-cves.sh [--vex FILE]... [--project-vex FILE]... [--report FILE] <image>\n' >&2; exit 2; }
image="$1"

# CVE003: what a project-written statement may say. The justifications are
# OpenVEX v0.2.0's five; `fixed` is refused because Trivy honours it too.
#
# Every object's keys are allowlisted EXACTLY, at every level. jq reads a key
# case-sensitively, but Trivy's JSON decoder matches one case-insensitively
# and the later key wins, so a document whose `statements`, `products`,
# `status` or `vulnerability.name` read well to jq could hand Trivy a later
# `Statements`, `Products`, `Status` or `Name` -- or a `vulnerability.aliases`
# -- that clears a package by name alone. A key that is not one of these,
# letter for letter, refuses the document, so a case variant does too.
#
# And Trivy never reads the original bytes, and they are read once: judging
# one read and copying another lets a FIFO or a concurrent writer show the
# rule one document and Trivy another (#3944). jq judges the LAST of several JSON
# values in a file while Trivy reads the FIRST, and of two identical keys jq
# keeps the last while Trivy's decoder merges both, so fields the second copy
# omits survive from the first (an `identifiers` beside `products`, an
# `aliases` beside `vulnerability`). So the file must hold exactly one value,
# judged as jq parsed it, and Trivy is given jq's re-serialisation of that one
# value: one value, each key once, exactly what the rule passed.
PROJECT_VEX_RULE='
  (type == "object")
  and (keys - ["@context", "@id", "author", "role", "timestamp", "last_updated",
    "version", "tooling", "statements"] == [])
  and (.statements | type == "array" and length > 0)
  and all(.statements[];
    type == "object"
    and (keys - ["vulnerability", "products", "status", "justification",
      "impact_statement", "timestamp"] == [])
    and (.vulnerability | type == "object" and keys == ["name"])
    and (.vulnerability.name | type == "string" and length > 0)
    and .status == "not_affected"
    and (.justification | IN("component_not_present", "vulnerable_code_not_present",
      "vulnerable_code_not_in_execute_path", "vulnerable_code_cannot_be_controlled_by_adversary",
      "inline_mitigations_already_exist"))
    and (.impact_statement | type == "string" and test("[^[:space:]]"))
    and (.products | type == "array" and length > 0)
    and all(.products[];
      type == "object" and keys == ["@id"]
      and (.["@id"] | type == "string" and test("^pkg:[a-z]+/[^@?#]+@[^@?#/]+([?#].*)?$"))))'
n=0
for document in ${project_vex[@]+"${project_vex[@]}"}; do
  n=$((n + 1))
  if ! jq -c -s 'if length == 1 then .[0] else error end' "${document}" > "${work}/project-${n}.vex.json" 2> /dev/null ||
    ! jq -e "${PROJECT_VEX_RULE}" "${work}/project-${n}.vex.json" > /dev/null 2>&1; then
    printf 'scan-image-cves: CVE003 %s is not a project VEX document this scan accepts: every statement must be not_affected, with a justification and an impact statement, for package URLs with a version only.\n' "${document}" >&2
    exit 1
  fi
done

report="${report:-${work}/report.json}"

for name in $(compgen -e); do
  case "${name}" in TRIVY_*) unset "${name}" ;; esac
done
if ! trivy image --quiet --config /dev/null --ignorefile /dev/null \
  --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed \
  ${vex[@]+"${vex[@]}"} --format json --output "${report}" --exit-code 0 "${image}" >&2; then
  printf 'scan-image-cves: CVE001 the scan of %s did not run.\n' "${image}" >&2
  exit 1
fi
count() {
  jq --arg s "$1" '[.Results[]?.Vulnerabilities[]? | select(.Severity == $s)] | length' "${report}"
}
if ! critical="$(count CRITICAL)" || ! high="$(count HIGH)"; then
  printf 'scan-image-cves: CVE001 the report for %s could not be read.\n' "${image}" >&2
  exit 1
fi
printf 'scan-image-cves: %s: %s critical, %s high with a fix\n' "${image}" "${critical}" "${high}"
if [ "$((critical + high))" -gt 0 ]; then
  printf 'scan-image-cves: CVE002 %s holds a critical or high CVE with a fix; update the base image or the dependency, or mark it not_affected in a VEX document.\n' "${image}" >&2
  # #4039: and names each one. The report is untrusted input (a package name
  # comes from the image), so every character outside a short allowlist is
  # replaced (#4112): no field can end the line and start a `::` workflow
  # command in the CI log, and none carries a U+2028, a U+FEFF or a `##[`. The
  # list is what an ID, a package name and a version are made of, and a comma
  # and a space for a fixed version that names several ("1.2.3, 2.0.1").
  jq -r --arg image "${image}" '
    def clean: tostring | gsub("[^A-Za-z0-9._:+~@/, -]"; "?");
    .Results[]?.Vulnerabilities[]? | select(.Severity == "CRITICAL" or .Severity == "HIGH")
    | "scan-image-cves: CVE002 \($image): \(.VulnerabilityID | clean) in \(.PkgName | clean) \(.InstalledVersion | clean), fixed in \(.FixedVersion | clean) (\(.Severity))"
  ' "${report}" >&2
  exit 1
fi
