#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# host-metrics.sh -- the host's numbers for Alloy (#3732, epic #3507).
#
#   sudo bash host-metrics.sh      # alerting.sh runs it every minute on a timer
#
# Alloy runs in a container and sees nothing of the host but one read-only
# folder, so what only the host can see is written there as Prometheus text
# (Alloy's text-file collector reads it). Every number is one the alert rules
# in apps/instance/deploy/alerting/rules.yaml read:
#
#   oyl_host_metrics_written_seconds       when this ran (a stale file alerts)
#   oyl_host_disk_used_ratio               the fullest of / and Docker's root
#   oyl_host_network_transmit_bytes_total  bytes sent on the default route
#   oyl_host_container_restarts_total      Docker's restart count, per service
#   oyl_host_image_drift                   1 when a running image is not the
#                                          one compose.yaml pins (check.sh)
#   oyl_host_unexpected_listeners          check.sh's listener FAIL lines
#   oyl_host_unattended_upgrades_failed    1 when unattended-upgrades is off,
#                                          stale, or its last run failed
#
# The image, listener and unattended-upgrades numbers come from check.sh's own
# checks, sourced, so the timer and the checklist can never disagree about
# what counts.
#
# ⚠️ NO LABEL CAN HOLD AN ADDRESS: the only label is a compose service name,
# and anything that is not a plain service name is dropped. No interface name,
# mount point, host name or address is written.
#
# It prints one PASS or FAIL line. OYL_VPS_TEST_ROOT is for the suite.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/check.sh
. "${HERE}/check.sh"

# The folder compose.yaml mounts into Alloy; HOST_METRICS_FILE is check.sh's.
OUT="${HOST_METRICS_FILE}"
OUT_DIR="$(dirname "${OUT}")"

# fail_count <check function>: how many FAIL lines one of check.sh's checks
# prints. Its PASS and FAIL lines go nowhere else.
fail_count() {
  local lines
  lines="$("$1")"
  grep -c '^FAIL ' <<< "${lines}"
}

# disk_ratio: the fullest of the filesystems under / and Docker's data root,
# as used / (used + available), the way df counts its percentage.
disk_ratio() {
  df -P / /var/lib/docker 2> /dev/null | awk '
    NR > 1 && $3 ~ /^[0-9]+$/ && $4 ~ /^[0-9]+$/ && ($3 + $4) > 0 {
      r = $3 / ($3 + $4); if (r > max) max = r; seen = 1
    }
    END { if (seen) printf "%.4f", max }'
}

# transmit_bytes: bytes sent on the interface of the default route (IPv4,
# else IPv6). The interface's name is read and never written out.
transmit_bytes() {
  local dev bytes
  dev="$(ip route show default 2> /dev/null | sed -nE 's/.* dev ([A-Za-z0-9_.-]+).*/\1/p' | head -n 1)"
  [ -n "${dev}" ] || dev="$(ip -6 route show default 2> /dev/null | sed -nE 's/.* dev ([A-Za-z0-9_.-]+).*/\1/p' | head -n 1)"
  [ -n "${dev}" ] || return 0
  bytes="$(cat "${R}/sys/class/net/${dev}/statistics/tx_bytes" 2> /dev/null)"
  case "${bytes}" in '' | *[!0-9]*) return 0 ;; esac
  printf '%s' "${bytes}"
}

# restarts: `service count`, ONE line per compose service (#3856): the sum
# over the stack's containers of that service, running or not. Two lines with
# one label set are a duplicate series, which fails the whole scrape, so the
# no-data rules would fire for every host number at once. A `docker compose
# run` container (oneoff) carries its service's label too and is left out:
# its restarts are not the service's.
restarts() {
  local id service oneoff count
  for id in $(docker ps -aq --filter "label=com.docker.compose.project=${STACK_PROJECT}" 2> /dev/null); do
    IFS='|' read -r service oneoff count <<< "$(docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}}|{{index .Config.Labels "com.docker.compose.oneoff"}}|{{.RestartCount}}' "${id}" 2> /dev/null)"
    case "${service}" in '' | *[!a-z0-9_-]*) continue ;; esac
    [ "${oneoff}" = True ] && continue
    case "${count}" in '' | *[!0-9]*) continue ;; esac
    printf '%s %s\n' "${service}" "${count}"
  done | awk '{ sum[$1] += $2 } END { for (service in sum) printf "%s %d\n", service, sum[service] }' | sort
}

unattended_failed() {
  if [ "$(fail_count check_unattended)" -gt 0 ] \
    || systemctl is-failed --quiet unattended-upgrades.service apt-daily-upgrade.service 2> /dev/null; then
    printf 1
  else
    printf 0
  fi
}

write_metrics() {
  local ratio bytes drift
  printf '# HELP oyl_host_metrics_written_seconds When host-metrics.sh last wrote this file.\n'
  printf '# TYPE oyl_host_metrics_written_seconds gauge\n'
  printf 'oyl_host_metrics_written_seconds %s\n' "$(date +%s)"
  ratio="$(disk_ratio)"
  if [ -n "${ratio}" ]; then
    printf '# HELP oyl_host_disk_used_ratio The fullest of / and Docker'"'"'s data root, 0 to 1.\n'
    printf '# TYPE oyl_host_disk_used_ratio gauge\n'
    printf 'oyl_host_disk_used_ratio %s\n' "${ratio}"
  fi
  bytes="$(transmit_bytes)"
  if [ -n "${bytes}" ]; then
    printf '# HELP oyl_host_network_transmit_bytes_total Bytes sent on the default route.\n'
    printf '# TYPE oyl_host_network_transmit_bytes_total counter\n'
    printf 'oyl_host_network_transmit_bytes_total %s\n' "${bytes}"
  fi
  printf '# HELP oyl_host_container_restarts_total Docker'"'"'s restart count, per compose service.\n'
  printf '# TYPE oyl_host_container_restarts_total counter\n'
  restarts | while read -r service count; do
    printf 'oyl_host_container_restarts_total{service="%s"} %s\n' "${service}" "${count}"
  done
  drift=0
  [ "$(fail_count check_stack_images)" -eq 0 ] || drift=1
  printf '# HELP oyl_host_image_drift 1 when a running image is not the one compose.yaml pins.\n'
  printf '# TYPE oyl_host_image_drift gauge\n'
  printf 'oyl_host_image_drift %s\n' "${drift}"
  printf '# HELP oyl_host_unexpected_listeners Public listening sockets out of place, as check.sh counts them.\n'
  printf '# TYPE oyl_host_unexpected_listeners gauge\n'
  printf 'oyl_host_unexpected_listeners %s\n' "$(fail_count check_listeners)"
  printf '# HELP oyl_host_unattended_upgrades_failed 1 when unattended-upgrades is off, stale or failed.\n'
  printf '# TYPE oyl_host_unattended_upgrades_failed gauge\n'
  printf 'oyl_host_unattended_upgrades_failed %s\n' "$(unattended_failed)"
}

# Written beside the file and renamed over it, so Alloy never reads half of
# one. World-readable: Alloy's uid reads it, and it holds counts only.
if ! mkdir -p "${R}${OUT_DIR}" 2> /dev/null; then
  vps_fail "host metrics written" "could not make the folder"
  exit 1
fi
tmp="$(mktemp "${R}${OUT}.XXXXXX")" || {
  vps_fail "host metrics written" "could not write the folder"
  exit 1
}
write_metrics > "${tmp}"
chmod 0644 "${tmp}"
mv -f "${tmp}" "${R}${OUT}"
vps_pass "host metrics written"
