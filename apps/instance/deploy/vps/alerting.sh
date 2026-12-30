#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# alerting.sh -- put the host's side of alerting in place (#3732, epic #3507).
#
#   sudo bash apps/instance/deploy/vps/alerting.sh
#
# Run it on the box, over the tailnet, after bootstrap.sh and once the stack
# has started (the instance makes its metrics token on its first start).
# Idempotent: a run that finds everything in place changes nothing, and sends
# one test push. One PASS
# or FAIL line per step, `(changed)` when the step changed the box, and never
# a URL, topic, token or address.
#
#   1. The scripts: login-push.sh, daily-check.sh, host-metrics.sh and the
#      check.sh and lib.sh they read, copied to /usr/local/lib/onyourleft/,
#      root's and not writable by anyone else. PAM and the timers run these
#      copies, never the checkout, which the ops user can write.
#   2. PAM: sshd's and sudo's session stacks run login-push.sh, `optional`, so
#      a push that fails never blocks a login. The hook runs as root, and
#      sshd's `pam_env.so user_readenv=1` puts the user's ~/.pam_environment
#      (LD_PRELOAD, BASH_ENV, anything) into the PAM environment pam_exec
#      hands it. So the line keeps every user-set variable out three ways:
#        - it goes FIRST in the file, so at session open it runs before any
#          pam_env line has run;
#        - `type=open_session`: pam_exec does not run it at session close, by
#          when pam_env has filled the environment. Without this, LD_PRELOAD
#          from ~/.pam_environment ran as root at every logout (shown on
#          Ubuntu 24.04 by login-push.drill.sh);
#        - the hook itself reads nothing from its environment (login-push.sh).
#      `seteuid`: under sudo the real uid is the user's, and pam_exec runs the
#      hook as the real uid unless told otherwise, which cannot read the
#      root-only topic file. A hook line found in any other place or form
#      (appended at the end, as the first version of this script did) is
#      replaced.
#      NOT su, cron or the console (#3856, maintainer decision): the only way
#      onto the box is SSH over the tailnet, which pushes, and the only way
#      up from the ops user is sudo, which pushes. `su` to root needs root's
#      password, which Ubuntu's cloud image locks and the guide never sets;
#      a `su` run by root is already past a push. Hooking it would push again
#      for something already pushed.
#   3. The timers: host-metrics.sh every minute, daily-check.sh once a day.
#   4. The owner's root-only files: /etc/onyourleft/ntfy-url (the ntfy
#      topic's URL) and /etc/onyourleft/healthchecks-url (the daily check's
#      ping URL). This script never writes them: the owner does, by hand, from
#      the password manager. It sets their owner and mode, and FAILs when one
#      is missing.
#  4a. One test push to the topic on every run, and a FAIL when ntfy does not
#      take it (#5070). login-push.sh prints nothing when its push is refused,
#      so this is where a topic that takes nothing is seen.
#  4b. The instance's OWN topic (#5124): /etc/onyourleft/ntfy-url-instance, a
#      third root-only file the owner may write, copied to `secrets/ntfy-url`,
#      uid 1000 and 0600. With it the instance pushes what happens on its admin
#      pages, and a new report (docs/self-hosting/vps.md section 7.5); without
#      it those pushes are off, which is a PASS that says so. ⚠️ Never the
#      box's topic: whoever knows a topic reads every push to it and can send
#      their own, and the box's carries the login and sudo pushes, which must
#      stay out of the container's reach. The same topic in both is a FAIL,
#      and nothing is copied. The instance reads the file again for each check,
#      so nothing is restarted. The container can write to that folder, so root
#      writes nothing IN it and reads only a plain file from it: see
#      instance_topic, and vps_read_untrusted in lib.sh.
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
PAM_LINE="session optional pam_exec.so quiet seteuid type=open_session ${LIB}/login-push.sh"
PAM_NOTE='# The login and sudo push (#3732), written by alerting.sh. First, above pam_env: see alerting.sh.'
PAM_FILES="/etc/pam.d/sshd /etc/pam.d/sudo /etc/pam.d/sudo-i"
UNIT_DIR=/etc/systemd/system
OWNER_FILES="/etc/onyourleft/ntfy-url /etc/onyourleft/healthchecks-url"
BOX_TOPIC=/etc/onyourleft/ntfy-url
INSTANCE_TOPIC=/etc/onyourleft/ntfy-url-instance
HOST_METRICS_DIR=/var/lib/onyourleft/host-metrics
ALLOY_UID=473
INSTANCE_UID=1000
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

# pam_first <file>: true when the file has one line that runs the hook, it is
# ${PAM_LINE} exactly, with this script's note above it, and it comes before
# every pam_env line.
pam_first() {
  awk -v line="${PAM_LINE}" -v note="${PAM_NOTE}" -v hook="${LIB}/login-push.sh" '
    !/^[[:space:]]*#/ && index($0, hook) { hooks++; if ($0 == line && !env && prev == note) first = 1 }
    /^[[:space:]]*[^#[:space:]].*pam_env\.so/ { env = 1 }
    { prev = $0 }
    END { exit !(hooks == 1 && first) }' "$1"
}

# pam_hooked <file>: the file with every line that runs the hook and every
# note taken out, and the note and ${PAM_LINE} put in above the first line
# that is not a comment or blank.
pam_hooked() {
  awk -v line="${PAM_LINE}" -v note="${PAM_NOTE}" -v hook="${LIB}/login-push.sh" '
    (!/^[[:space:]]*#/ && index($0, hook)) || $0 == note || /^# The login and sudo push \(#3732\)/ { next }
    !done && !/^[[:space:]]*#/ && !/^[[:space:]]*$/ { print note; print line; done = 1 }
    { print }
    END { if (!done) { print note; print line } }' "$1"
}

pam() {
  local file hooked
  for file in ${PAM_FILES}; do
    # sudo-i is Ubuntu's stack for `sudo -i`; skip it where it is not.
    [ -f "${R}${file}" ] || { [ "${file}" = /etc/pam.d/sudo-i ] && continue; }
    if [ ! -f "${R}${file}" ]; then
      vps_fail "login and sudo pushes hooked into PAM" "${file} not found"
      return
    fi
    pam_first "${R}${file}" && continue
    hooked="$(pam_hooked "${R}${file}")" && put_file "${file}" 0644 <<< "${hooked}"
    if ! pam_first "${R}${file}"; then
      vps_fail "login and sudo pushes hooked into PAM" "could not put the hook first in ${file}"
      return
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

test_push() {
  if vps_ntfy_push "${R}/etc/onyourleft/ntfy-url" 'On Your Left: a test' \
    'alerting.sh ran on the box. Logins and failed checks push here.'; then
    vps_pass "a test push taken by ntfy"
  else
    vps_fail "a test push taken by ntfy" "no https topic URL, or ntfy refused it over IPv4 and IPv6: docs/self-hosting/vps.md section 7.4"
  fi
}

# The folder the instance's topic is copied in, while there is one. Gone on
# every way out of this script. Its name starts with `secrets`, which the
# ignore rules cover (scripts/hosted-secret-paths.txt), so a run that was
# killed outright leaves nothing git would add; the next run removes it.
made=""
cleanup() {
  [ -z "${made}" ] || rm -rf -- "${made}"
  made=""
  rm -f -- "${ALLOY_SECRETS}/.metrics-token.new"
}

# instance_topic: the instance's own topic copied into its secrets folder, or
# its pushes left off. That folder is uid 1000's and mounted writable in the
# instance, so whatever is in it may have been put there by a compromised
# container: a link named as the file would have a plain `cp` or `chown`, run
# by root, follow it to any file on the host, and a pipe would have root wait
# for good. So the copy is made whole in a folder of root's own beside it, and
# then renamed over the name, which replaces a link or a pipe and never follows
# or opens one. perl's rename and not `mv`, which moves INTO a folder, or a
# link to one, of that name.
instance_topic() {
  local name="the instance pushes to a topic of its own" to="${INSTANCE_SECRETS}/ntfy-url" own="${R}${INSTANCE_TOPIC}"
  local box_name
  rm -rf -- "${HERE}"/secrets.ntfy-url.??????
  if [ ! -e "${own}" ]; then
    # Off, and a copy from before the owner took the file away goes too.
    drop_instance_topic "${name}" "could not remove the old copy" || return
    say_step "the instance's phone pushes are off: there is no ${INSTANCE_TOPIC}"
    return
  fi
  if ! owned "${own}" 0 0600; then
    vps_fail "${name}" "could not own ${INSTANCE_TOPIC}"
    return
  fi
  if ! vps_topic_names "${own}" > /dev/null; then
    refuse_instance_topic "${name}" "${INSTANCE_TOPIC} does not hold the https URL of a topic"
    return
  fi
  if ! box_name="$(vps_topic_name "${R}${BOX_TOPIC}")"; then
    refuse_instance_topic "${name}" "no topic of the box's to compare it with yet"
    return
  fi
  if vps_names_topic "${own}" "${box_name}"; then
    refuse_instance_topic "${name}" "it is the box's topic, so it was not given to the instance: make a second one"
    return
  fi
  if [ ! -d "${INSTANCE_SECRETS}" ]; then
    vps_fail "${name}" "no secrets/ folder yet; start the stack first"
    return
  fi
  if vps_read_untrusted "${to}" | cmp -s "${own}" - \
    && [ "$(stat -c '%u %a' "${to}" 2> /dev/null)" = "${INSTANCE_UID} 600" ]; then
    say_step "${name}"
    return
  fi
  made="$(mktemp -d "${HERE}/secrets.ntfy-url.XXXXXX")" || {
    vps_fail "${name}" "could not make a folder to copy it in"
    return
  }
  if (umask 077 && cp "${own}" "${made}/ntfy-url") \
    && chmod 0600 "${made}/ntfy-url" && chown "${INSTANCE_UID}:${INSTANCE_UID}" "${made}/ntfy-url" \
    && perl -e 'rename($ARGV[0], $ARGV[1]) or exit 1' "${made}/ntfy-url" "${to}"; then
    changed=1
    say_step "${name}"
  else
    vps_fail "${name}" "could not copy it"
  fi
  cleanup
}

# drop_instance_topic <step> <why>: remove the instance's copy, whatever it is
# but a folder: rm takes a link or a pipe itself, and opens neither. False,
# with the step's FAIL said, when something of that name is still there.
drop_instance_topic() {
  local to="${INSTANCE_SECRETS}/ntfy-url"
  [ -e "${to}" ] || [ -L "${to}" ] || return 0
  rm -f -- "${to}" 2> /dev/null
  if [ -e "${to}" ] || [ -L "${to}" ]; then
    vps_fail "$1" "$2"
    return 1
  fi
  changed=1
}

# refuse_instance_topic <step> <why>: the step's FAIL, with the pushes left off:
# a copy from before goes too, so an emptied or mistyped file never leaves the
# instance on the topic it had.
refuse_instance_topic() {
  drop_instance_topic "$1" "$2; and the old copy could not be removed" || return 0
  changed=0
  vps_fail "$1" "$2"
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
  # From the folder the container can write to: a plain file or nothing.
  if [ "$(vps_read_untrusted "${INSTANCE_SECRETS}/metrics-token" | wc -c)" -eq 0 ]; then
    vps_fail "${name}" "the instance has not made its metrics token yet, or it is not a plain file; start the stack first"
    return
  fi
  mkdir -p "${ALLOY_SECRETS}"
  owned "${ALLOY_SECRETS}" "${ALLOY_UID}" 0700 || {
    vps_fail "${name}" "could not own secrets-alloy/"
    return
  }
  if ! vps_read_untrusted "${INSTANCE_SECRETS}/metrics-token" | cmp -s - "${ALLOY_SECRETS}/metrics-token"; then
    # Made owner-only before the token goes in, and renamed into place.
    if ! { (umask 077 && vps_read_untrusted "${INSTANCE_SECRETS}/metrics-token" > "${ALLOY_SECRETS}/.metrics-token.new") \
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
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
scripts
pam
timers
owner_files
test_push
instance_topic
host_metrics_dir
alloy_secrets

[ "${vps_failures}" -eq 0 ]
