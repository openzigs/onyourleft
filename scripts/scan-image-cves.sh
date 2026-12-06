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
#
# Its own suite, with a fake `trivy` on PATH:
#   bash scripts/scan-image-cves.test.sh
#
# Run: bash scripts/scan-image-cves.sh [--vex FILE]... [--report FILE] <image>

set -uo pipefail

vex=()
report=''
while [ "$#" -gt 1 ]; do
  case "$1" in
    --vex) vex+=(--vex "$2"); shift 2 ;;
    --report) report="$2"; shift 2 ;;
    *) break ;;
  esac
done
[ "$#" -eq 1 ] || { printf 'usage: scan-image-cves.sh [--vex FILE]... [--report FILE] <image>\n' >&2; exit 2; }
image="$1"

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
