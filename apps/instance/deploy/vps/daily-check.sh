#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# daily-check.sh -- check.sh --inside once a day, reported off the box (#3732,
# epic #3507). alerting.sh runs it from a systemd timer, as root.
#
#   * Every line PASS: it pings the box's healthchecks.io check. The check
#     alerts when a day goes by without a ping, so a box that is down, a timer
#     that stopped and a FAIL all reach the owner.
#   * Any FAIL: no ping, and a generic ntfy push. The push names no check, no
#     address and no host: what failed is read on the box, over the tailnet.
#
# The ping URL is the first line of /etc/onyourleft/healthchecks-url, the
# topic URL the first line of /etc/onyourleft/ntfy-url; both root's, mode 0600.
# Neither is ever printed, and curl's errors go nowhere (they name the host and
# the address it dialled). check.sh's own PASS/FAIL lines are printed, for
# the journal: they carry no value by design.
#
# OYL_VPS_TEST_ROOT is for the suite (alerting.test.sh).

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
R="${OYL_VPS_TEST_ROOT:-}"
HEALTHCHECKS_URL_FILE="${R}/etc/onyourleft/healthchecks-url"
NTFY_URL_FILE="${R}/etc/onyourleft/ntfy-url"

# first_https <file>: its first line when that is an https URL, else nothing.
first_https() {
  local url
  url="$(head -n 1 "$1" 2> /dev/null | tr -d '\r')"
  case "${url}" in https://?*) printf '%s' "${url}" ;; esac
}

out="$(bash "${HERE}/check.sh" --inside 2>&1)"
code=$?
printf '%s\n' "${out}" | grep -E '^(PASS|FAIL) '
fails="$(grep -c '^FAIL ' <<< "${out}")"
passes="$(grep -c '^PASS ' <<< "${out}")"

if [ "${code}" -eq 0 ] && [ "${fails}" -eq 0 ] && [ "${passes}" -gt 0 ]; then
  url="$(first_https "${HEALTHCHECKS_URL_FILE}")"
  if [ -z "${url}" ]; then
    printf 'FAIL daily check: healthchecks pinged -- no ping URL in %s\n' "${HEALTHCHECKS_URL_FILE#"${R}"}"
    exit 1
  fi
  if curl -fsS --proto '=https' --tlsv1.2 --max-time 10 --retry 3 -o /dev/null "${url}" > /dev/null 2>&1; then
    printf 'PASS daily check: healthchecks pinged\n'
    exit 0
  fi
  printf 'FAIL daily check: healthchecks pinged -- the ping did not go through\n'
  exit 1
fi

url="$(first_https "${NTFY_URL_FILE}")"
if [ -n "${url}" ] && curl -fsS --proto '=https' --tlsv1.2 --max-time 10 --retry 3 -o /dev/null \
  -H 'Title: On Your Left: the daily check failed' -H 'Priority: high' -H 'Tags: warning' \
  --data-raw 'The daily check on the box found a FAIL. Run check.sh --inside over the tailnet.' \
  "${url}" > /dev/null 2>&1; then
  printf 'FAIL daily check: a check failed; alert pushed\n'
else
  printf 'FAIL daily check: a check failed; the alert did not go through\n'
fi
exit 1
