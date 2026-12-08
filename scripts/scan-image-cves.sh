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
# project wrote, for a CVE in the base that cannot reach this service. It is
# passed to Trivy like --vex, but only after CVE003 has read it: every
# statement must be `not_affected` with an OpenVEX justification and a
# written impact statement, and name its products as package URLs WITH A
# VERSION and nothing else. So a statement can never clear a package by name
# alone: a base image that carries any other version of it is scanned, and
# judged, again.
#
# It prints one summary line, COUNTS ONLY -- `<image>: N critical, M high
# with a fix` -- because it runs in a public CI log and on a pull request, and
# the CVE list is a map of what to attack (SECURITY.md). Trivy's JSON report
# is written where --report says, for a person to read.
#
# Run by .github/workflows/scan-instance-image.yml on the instance image.
#
# Rules:
#   CVE001  the scan did not run (no Trivy, no image, no database)
#   CVE002  the image holds a critical or high CVE with a fix
#   CVE003  a --project-vex document is missing or states more than a
#           justified not_affected for a versioned package URL
#
# Its own suite, with a fake `trivy` on PATH:
#   bash scripts/scan-image-cves.test.sh
#
# Run: bash scripts/scan-image-cves.sh [--vex FILE]... [--project-vex FILE]... [--report FILE] <image>

set -uo pipefail

vex=()
project_vex=()
report=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --vex) vex+=(--vex "$2"); shift 2 ;;
    --project-vex) project_vex+=("$2"); vex+=(--vex "$2"); shift 2 ;;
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
for document in ${project_vex[@]+"${project_vex[@]}"}; do
  if ! jq -e "${PROJECT_VEX_RULE}" "${document}" > /dev/null 2>&1; then
    printf 'scan-image-cves: CVE003 %s is not a project VEX document this scan accepts: every statement must be not_affected, with a justification and an impact statement, for package URLs with a version only.\n' "${document}" >&2
    exit 1
  fi
done

work="$(mktemp -d)" || exit 1
trap 'rm -rf "${work}"' EXIT
report="${report:-${work}/report.json}"

if ! trivy image --quiet --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed \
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
  exit 1
fi
