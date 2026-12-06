#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# alerting.sh -- put the host's side of alerting in place (#3732, epic #3507).
#
#   sudo bash apps/instance/deploy/vps/alerting.sh
#
# Run it on the box, over the tailnet, after bootstrap.sh and once the stack
# has started (the instance makes its metrics token on its first start).
# Idempotent: a run that finds everything in place changes nothing. One PASS
# or FAIL line per step, `(changed)` when the step changed the box, and never
# a URL, topic, token or address.
#
#   1. The scripts: login-push.sh, daily-check.sh, host-metrics.sh and the
#      check.sh and lib.sh they read, copied to /usr/local/lib/onyourleft/,
#      root's and not writable by anyone else. PAM and the timers run these
#      copies, never the checkout, which the ops user can write.
#   2. PAM: sshd's and sudo's session stacks run login-push.sh, `optional`, so
#      a push that fails never blocks a login.
#   3. The timers: host-metrics.sh every minute, daily-check.sh once a day.
#   4. The owner's two root-only files: /etc/onyourleft/ntfy-url (the ntfy
#      topic's URL) and /etc/onyourleft/healthchecks-url (the daily check's
#      ping URL). This script never writes them: the owner does, by hand, from
#      the password manager. It sets their owner and mode, and FAILs when one
#      is missing.
#   5. Alloy's secrets, `secrets-alloy/` beside compose.yaml: uid 473 and
#      0700, its files 0400. The instance's metrics token is copied in from
#      `secrets/`; the Grafana Cloud token (`remote-write-token`, one that can
#      only write metrics) the owner writes, and this FAILs while it is not
#      there.
#
# OYL_VPS_TEST_ROOT is for the suite (alerting.test.sh): a folder standing in
# for `/`.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

R="${OYL_VPS_TEST_ROOT:-}"
LIB=/usr/local/lib/onyourleft
SCRIPTS="lib.sh check.sh host-metrics.sh daily-check.sh login-push.sh"
PAM_LINE="session optional pam_exec.so quiet ${LIB}/login-push.sh"
PAM_FILES="/etc/pam.d/sshd /etc/pam.d/sudo /etc/pam.d/sudo-i"
UNIT_DIR=/etc/systemd/system
OWNER_FILES="/etc/onyourleft/ntfy-url /etc/onyourleft/healthchecks-url"
HOST_METRICS_DIR=/var/lib/onyourleft/host-metrics
ALLOY_UID=473
ALLOY_SECRETS="${HERE}/secrets-alloy"
INSTANCE_SECRETS="${HERE}/secrets"

changed=0

say_step() {
  if [ "${changed}" -eq 1 ]; then vps_pass "$1 (changed)"; else vps_pass "$1"; fi
  changed=0
}

# put_file <path> <mode>: write stdin to the path (under ${R}) only when its
# content or mode differs, through a temporary file renamed over it. True when
# it wrote.
put_file() {
  local dest="${R}$1" mode="$2" tmp
  mkdir -p "$(dirname "${dest}")"
  tmp="$(mktemp "${dest}.XXXXXX")" || return 1
  cat > "${tmp}"
  if [ -f "${dest}" ] && cmp -s "${tmp}" "${dest}"; then
    rm -f "${tmp}"
    [ "$(stat -c '%a' "${dest}" 2> /dev/null)" = "${mode#0}" ] && return 1
    chmod "${mode}" "${dest}"
    changed=1
    return 0
  fi
  chmod "${mode}" "${tmp}"
  mv -f "${tmp}" "${dest}"
  changed=1
  return 0
}

# owned <path> <uid> <mode>: set the owner and the mode, when they differ.
# The path is the whole path: callers put ${R} in front of a box path.
owned() {
  local path="$1"
  if [ "$(stat -c '%u %a' "${path}" 2> /dev/null)" != "$2 ${3#0}" ]; then
    chown "$2:$2" "${path}" && chmod "$3" "${path}" || return 1
    changed=1
  fi
}

preflight() {
  if [ "$(id -u)" != 0 ]; then
    vps_fail "preflight" "run it as root (sudo)"
    exit 1
  fi
  vps_pass "preflight"
}

scripts() {
  local name
  mkdir -p "${R}${LIB}"
  owned "${R}${LIB}" 0 0755 || {
    vps_fail "scripts installed" "could not own ${LIB}"
    return
  }
  for name in ${SCRIPTS}; do
    put_file "${LIB}/${name}" 0755 < "${HERE}/${name}"
    owned "${R}${LIB}/${name}" 0 0755 || {
      vps_fail "scripts installed" "could not own ${LIB}/${name}"
      return
    }
  done
  say_step "scripts installed"
}

pam() {
  local file
  for file in ${PAM_FILES}; do
    # sudo-i is Ubuntu's stack for `sudo -i`; skip it where it is not.
    [ -f "${R}${file}" ] || { [ "${file}" = /etc/pam.d/sudo-i ] && continue; }
    if ! grep -qxF "${PAM_LINE}" "${R}${file}" 2> /dev/null; then
      if [ ! -f "${R}${file}" ]; then
        vps_fail "login and sudo pushes hooked into PAM" "${file} not found"
        return
      fi
      printf '# The login and sudo push (#3732), written by alerting.sh.\n%s\n' "${PAM_LINE}" >> "${R}${file}"
      changed=1
    fi
  done
  say_step "login and sudo pushes hooked into PAM"
}

timers() {
  local wrote=0 timer
  put_file "${UNIT_DIR}/onyourleft-host-metrics.service" 0644 << EOF && wrote=1
# Written by apps/instance/deploy/vps/alerting.sh (#3732).
[Unit]
Description=On Your Left: the host's numbers for Alloy

[Service]
Type=oneshot
ExecStart=/bin/bash ${LIB}/host-metrics.sh
EOF
  put_file "${UNIT_DIR}/onyourleft-host-metrics.timer" 0644 << 'EOF' && wrote=1
# Written by apps/instance/deploy/vps/alerting.sh (#3732).
[Unit]
Description=On Your Left: the host's numbers for Alloy, every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF
  put_file "${UNIT_DIR}/onyourleft-daily-check.service" 0644 << EOF && wrote=1
# Written by apps/instance/deploy/vps/alerting.sh (#3732).
[Unit]
Description=On Your Left: the daily inside check, reported off the box
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash ${LIB}/daily-check.sh
EOF
  put_file "${UNIT_DIR}/onyourleft-daily-check.timer" 0644 << 'EOF' && wrote=1
# Written by apps/instance/deploy/vps/alerting.sh (#3732).
[Unit]
Description=On Your Left: the daily inside check, once a day

[Timer]
OnCalendar=daily
RandomizedDelaySec=1h
Persistent=true

[Install]
WantedBy=timers.target
EOF
  if [ "${wrote}" -eq 1 ]; then
    systemctl daemon-reload > /dev/null 2>&1 || {
      vps_fail "timers on" "systemctl daemon-reload failed"
      return
    }
  fi
  for timer in onyourleft-host-metrics.timer onyourleft-daily-check.timer; do
    if [ "$(systemctl is-enabled "${timer}" 2> /dev/null)" != enabled ]; then
      systemctl enable --now "${timer}" > /dev/null 2>&1 || {
        vps_fail "timers on" "could not enable ${timer}"
        return
      }
      changed=1
    fi
  done
  say_step "timers on"
}

owner_files() {
  local file missing=0
  mkdir -p "${R}/etc/onyourleft"
  owned "${R}/etc/onyourleft" 0 0700 || missing=$((missing + 1))
  for file in ${OWNER_FILES}; do
    if [ ! -s "${R}${file}" ]; then
      missing=$((missing + 1))
      continue
    fi
    owned "${R}${file}" 0 0600 || missing=$((missing + 1))
  done
  if [ "${missing}" -eq 0 ]; then
    say_step "ntfy and healthchecks URLs in root-only files"
  else
    changed=0
    printf 'alerting: write the ntfy topic URL and the healthchecks.io ping URL, one line each, into /etc/onyourleft/ntfy-url and /etc/onyourleft/healthchecks-url (sudo tee), then run this again\n' >&2
    vps_fail "ntfy and healthchecks URLs in root-only files" "${missing} missing"
  fi
}

host_metrics_dir() {
  mkdir -p "${R}${HOST_METRICS_DIR}"
  if owned "${R}${HOST_METRICS_DIR}" 0 0755; then
    say_step "host metrics folder"
  else
    vps_fail "host metrics folder" "could not own it"
  fi
}

alloy_secrets() {
  local name="Alloy's secrets in place"
  if [ ! -s "${INSTANCE_SECRETS}/metrics-token" ]; then
    vps_fail "${name}" "the instance has not made its metrics token yet; start the stack first"
    return
  fi
  mkdir -p "${ALLOY_SECRETS}"
  owned "${ALLOY_SECRETS}" "${ALLOY_UID}" 0700 || {
    vps_fail "${name}" "could not own secrets-alloy/"
    return
  }
  if ! cmp -s "${INSTANCE_SECRETS}/metrics-token" "${ALLOY_SECRETS}/metrics-token"; then
    # Made owner-only before the token goes in, and renamed into place.
    if ! { (umask 077 && cp "${INSTANCE_SECRETS}/metrics-token" "${ALLOY_SECRETS}/.metrics-token.new") \
      && chown "${ALLOY_UID}:${ALLOY_UID}" "${ALLOY_SECRETS}/.metrics-token.new" \
      && chmod 0400 "${ALLOY_SECRETS}/.metrics-token.new" \
      && mv -f "${ALLOY_SECRETS}/.metrics-token.new" "${ALLOY_SECRETS}/metrics-token"; }; then
      rm -f "${ALLOY_SECRETS}/.metrics-token.new"
      vps_fail "${name}" "could not copy the metrics token"
      return
    fi
    changed=1
  fi
  owned "${ALLOY_SECRETS}/metrics-token" "${ALLOY_UID}" 0400 || {
    vps_fail "${name}" "could not own the metrics token"
    return
  }
  if [ ! -s "${ALLOY_SECRETS}/remote-write-token" ]; then
    changed=0
    printf 'alerting: write the Grafana Cloud token that can only write metrics into secrets-alloy/remote-write-token (sudo tee), then run this again\n' >&2
    vps_fail "${name}" "no remote-write token yet"
    return
  fi
  owned "${ALLOY_SECRETS}/remote-write-token" "${ALLOY_UID}" 0400 || {
    vps_fail "${name}" "could not own the remote-write token"
    return
  }
  say_step "${name}"
}

preflight
scripts
pam
timers
owner_files
host_metrics_dir
alloy_secrets

[ "${vps_failures}" -eq 0 ]
