#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for the host's side of alerting (#3732): login-push.sh (the PAM hook),
# daily-check.sh, host-metrics.sh and alerting.sh, beside this file.
#
# Each case copies the scripts into a scratch deploy folder and runs them with
# fakes first on PATH (`curl`, `systemctl`, `docker`, `df`, `ip`, `chown`,
# `stat`, `id`) and a folder standing in for `/` (OYL_VPS_TEST_ROOT). The
# fake curl records every argument it was given, so a case can read exactly
# what would have left the box. check.sh's own checks have their suite in
# check.test.sh; here a stand-in check.sh prints what each case needs.
#
# ⚠️ Synthetic values only: RFC 5737 and RFC 3849 addresses, example.org
# names, and URLs under example.org with `your-` labels.
#
# Run: bash apps/instance/deploy/vps/alerting.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

pass=0
fail=0
tmp=""
out=""
err=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap cleanup EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

NTFY_URL='https://ntfy.example.org/your-topic'
PING_URL='https://hc-ping.example.org/your-check'
# What a session hands the hook, and what must never leave the box.
FIXTURE_USER='fixture-rider7'
FIXTURE_V4='192.0.2.44'
FIXTURE_V6='2001:db8:44::7'
FIXTURE_HOST='box.example.org'
FIXTURE_COMMAND='/usr/bin/cat /etc/fixture-secret'
LEAKS=("${FIXTURE_USER}" "${FIXTURE_V4}" "${FIXTURE_V6}" "${FIXTURE_HOST}" "${FIXTURE_COMMAND}" fixture-secret)

write_fakes() {
  mkdir -p "${tmp}/bin" "${tmp}/owners"
  cat > "${tmp}/bin/fake" << 'FAKE'
#!/usr/bin/env bash
F="${OYL_FAKE_FIX}"
key() { printf '%s' "$1" | tr '/' '_'; }
case "$(basename "$0")" in
  id) cat "${F}/uid" ;;
  hostname) printf 'box.example.org\n' ;;
  curl)
    {
      printf '%s\n' "--- call"
      printf '%s\n' "$@"
    } >> "${F}/curl-calls"
    [ -f "${F}/curl-fails" ] && exit 7
    exit 0
    ;;
  systemctl)
    printf '%s\n' "$*" >> "${F}/systemctl-calls"
    case "$1" in
      is-enabled) cat "${F}/enabled-$2" 2> /dev/null || printf 'disabled\n' ;;
      enable) printf 'enabled\n' > "${F}/enabled-$3" ;;
      is-failed) [ -f "${F}/unit-failed" ] ;;
    esac
    ;;
  chown) printf '%s' "${1%%:*}" > "${F}/owners/$(key "$2")" ;;
  stat)
    fmt="$2"
    path="$3"
    [ -e "${path}" ] || exit 1
    owner="$(cat "${F}/owners/$(key "${path}")" 2> /dev/null || printf '1000')"
    mode="$(/usr/bin/stat -c '%a' "${path}" 2> /dev/null || /usr/bin/stat -f '%Lp' "${path}")"
    fmt="${fmt//%u/${owner}}"
    printf '%s\n' "${fmt//%a/${mode}}"
    ;;
  df) cat "${F}/df" ;;
  ip)
    case "$*" in
      'route show default') cat "${F}/ip-route4" 2> /dev/null ;;
      '-6 route show default') cat "${F}/ip-route6" 2> /dev/null ;;
    esac
    ;;
  docker)
    case "$1" in
      ps) cat "${F}/docker-ps" 2> /dev/null ;;
      inspect) cat "${F}/inspect-${*: -1}" 2> /dev/null ;;
    esac
    ;;
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in id hostname curl systemctl chown stat df ip docker; do
    ln -s fake "${tmp}/bin/${name}"
  done
}

# new_case: a scratch deploy folder holding copies of the scripts, a root
# folder and a fixture folder.
new_case() {
  cleanup
  tmp="$(mktemp -d)"
  F="${tmp}/fix"
  ROOT="${tmp}/root"
  DEPLOY="${tmp}/deploy"
  mkdir -p "${F}" "${ROOT}" "${DEPLOY}"
  write_fakes
  mkdir -p "${F}/owners"
  printf '0\n' > "${F}/uid"
  local name
  for name in lib.sh check.sh host-metrics.sh daily-check.sh login-push.sh alerting.sh; do
    cp "${HERE}/${name}" "${DEPLOY}/${name}"
  done
}

# run <command...>: stdout in ${out}, stderr in ${err}.
run() {
  out="$(cd "${tmp}" && PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_TEST_ROOT="${ROOT}" "$@" 2> "${tmp}/err")"
  code=$?
  err="$(cat "${tmp}/err")"
}

# sent: what the fake curl was given, every call, every argument.
sent() { cat "${F}/curl-calls" 2> /dev/null; }
calls() {
  if [ -f "${F}/curl-calls" ]; then grep -c '^--- call$' "${F}/curl-calls"; else printf '0'; fi
}

# no_leak <case> <text>: none of the fixture's values in it.
no_leak() {
  local value
  for value in "${LEAKS[@]}"; do
    if grep -qF -- "${value}" <<< "$2"; then
      bad "$1: names a fixture value"
      return 1
    fi
  done
  return 0
}

# --- login-push.sh -----------------------------------------------------------

# hook <service> <type>: run the hook as pam_exec would, with everything a
# session carries.
hook() {
  run env PAM_TYPE="$2" PAM_SERVICE="$1" PAM_USER="${FIXTURE_USER}" PAM_RUSER="${FIXTURE_USER}" \
    PAM_RHOST="${FIXTURE_V4}" PAM_TTY=pts/0 SSH_CONNECTION="${FIXTURE_V6} 50000 ${FIXTURE_V6} 22" \
    SUDO_USER="${FIXTURE_USER}" SUDO_COMMAND="${FIXTURE_COMMAND}" HOSTNAME="${FIXTURE_HOST}" \
    bash "${DEPLOY}/login-push.sh"
}

with_topic() {
  mkdir -p "${ROOT}/etc/onyourleft"
  printf '%s\n' "${NTFY_URL}" > "${ROOT}/etc/onyourleft/ntfy-url"
}

for service in sshd sudo sudo-i; do
  new_case
  with_topic
  hook "${service}" open_session
  if [ "${code}" -eq 0 ] && [ -z "${out}${err}" ] && [ "$(calls)" = 1 ] && grep -qxF "${NTFY_URL}" <<< "$(sent)" \
    && no_leak "login-push: ${service}" "$(sent)"; then
    ok "login-push: a ${service} session pushes once, to the topic, with no user, address, host or command"
  else
    bad "login-push: a ${service} session pushes once, to the topic, with no user, address, host or command"
  fi
done

new_case
with_topic
hook sshd open_session
if grep -qxF 'An SSH session opened on the box.' <<< "$(sent)"; then
  ok "login-push: the SSH push is the fixed sentence"
else
  bad "login-push: the SSH push is the fixed sentence"
fi
new_case
with_topic
hook sudo open_session
if grep -qxF 'sudo ran on the box.' <<< "$(sent)"; then
  ok "login-push: the sudo push is the fixed sentence"
else
  bad "login-push: the sudo push is the fixed sentence"
fi

for case in 'sshd close_session' 'login open_session' 'cron open_session' 'sshd auth'; do
  new_case
  with_topic
  # shellcheck disable=SC2086 # two words: service and type
  hook ${case}
  if [ "${code}" -eq 0 ] && [ "$(calls)" = 0 ] && [ -z "${out}${err}" ]; then
    ok "login-push: no push for ${case}"
  else
    bad "login-push: no push for ${case}"
  fi
done

new_case
hook sshd open_session
if [ "${code}" -eq 0 ] && [ "$(calls)" = 0 ] && [ -z "${out}${err}" ]; then
  ok "login-push: no topic file, no push, and the login goes on"
else
  bad "login-push: no topic file, no push, and the login goes on"
fi

new_case
mkdir -p "${ROOT}/etc/onyourleft"
printf 'http://ntfy.example.org/your-topic\n' > "${ROOT}/etc/onyourleft/ntfy-url"
hook sshd open_session
if [ "${code}" -eq 0 ] && [ "$(calls)" = 0 ]; then
  ok "login-push: a topic that is not https is not used"
else
  bad "login-push: a topic that is not https is not used"
fi

new_case
with_topic
: > "${F}/curl-fails"
hook sshd open_session
if [ "${code}" -eq 0 ] && [ -z "${out}${err}" ] && [ "$(calls)" = 1 ]; then
  ok "login-push: a push that fails prints nothing and lets the login go on"
else
  bad "login-push: a push that fails prints nothing and lets the login go on"
fi

new_case
with_topic
hook sshd open_session
if grep -qx -- '--max-time' <<< "$(sent)" && grep -qx -- "--proto" <<< "$(sent)"; then
  ok "login-push: the push is bounded in time and https only"
else
  bad "login-push: the push is bounded in time and https only"
fi

# --- daily-check.sh ----------------------------------------------------------

# stand_in_check <exit> <line...>: a check.sh that prints these lines.
stand_in_check() {
  local exit_code="$1"
  shift
  {
    printf '#!/usr/bin/env bash\n'
    printf 'printf "%%s\\n" %s\n' "$(printf "'%s' " "$@")"
    printf 'exit %s\n' "${exit_code}"
  } > "${DEPLOY}/check.sh"
}

with_ping() {
  mkdir -p "${ROOT}/etc/onyourleft"
  printf '%s\n' "${PING_URL}" > "${ROOT}/etc/onyourleft/healthchecks-url"
}

new_case
with_topic
with_ping
stand_in_check 0 'PASS inside: ufw active, default deny incoming' 'PASS inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -eq 0 ] && [ "$(calls)" = 1 ] && grep -qxF "${PING_URL}" <<< "$(sent)" \
  && ! grep -qF "${NTFY_URL}" <<< "$(sent)" && grep -qx 'PASS daily check: healthchecks pinged' <<< "${out}"; then
  ok "daily-check: all PASS pings healthchecks, and pushes nothing"
else
  bad "daily-check: all PASS pings healthchecks, and pushes nothing"
fi

new_case
with_topic
with_ping
stand_in_check 1 'PASS inside: swap off' "FAIL inside: no public address in container logs -- in ${FIXTURE_HOST}"
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && [ "$(calls)" = 1 ] && grep -qxF "${NTFY_URL}" <<< "$(sent)" \
  && ! grep -qF "${PING_URL}" <<< "$(sent)" && no_leak "daily-check: a FAIL" "$(sent)" \
  && ! grep -qF 'container logs' <<< "$(sent)" && grep -q '^FAIL daily check: a check failed; alert pushed$' <<< "${out}"; then
  ok "daily-check: a FAIL pushes a generic alert, names no check, and does not ping"
else
  bad "daily-check: a FAIL pushes a generic alert, names no check, and does not ping"
fi

new_case
with_topic
with_ping
stand_in_check 0 'PASS inside: swap off' 'FAIL inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && grep -qxF "${NTFY_URL}" <<< "$(sent)" && ! grep -qF "${PING_URL}" <<< "$(sent)"; then
  ok "daily-check: a FAIL line counts even when check.sh exits 0"
else
  bad "daily-check: a FAIL line counts even when check.sh exits 0"
fi

new_case
with_topic
with_ping
stand_in_check 0
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && ! grep -qF "${PING_URL}" <<< "$(sent)"; then
  ok "daily-check: a check that printed nothing is not a PASS"
else
  bad "daily-check: a check that printed nothing is not a PASS"
fi

new_case
with_topic
stand_in_check 0 'PASS inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && [ "$(calls)" = 0 ] && grep -q '^FAIL daily check: healthchecks pinged -- no ping URL' <<< "${out}"; then
  ok "daily-check: no ping URL is a FAIL"
else
  bad "daily-check: no ping URL is a FAIL"
fi

new_case
with_topic
with_ping
: > "${F}/curl-fails"
stand_in_check 0 'PASS inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && grep -q '^FAIL daily check: healthchecks pinged -- the ping did not go through$' <<< "${out}"; then
  ok "daily-check: a ping that does not go through is a FAIL"
else
  bad "daily-check: a ping that does not go through is a FAIL"
fi

for script in daily-check login-push; do
  new_case
  with_topic
  with_ping
  stand_in_check 1 'FAIL inside: swap off'
  if [ "${script}" = login-push ]; then hook sshd open_session; else run bash "${DEPLOY}/daily-check.sh"; fi
  if grep -qF -e "${NTFY_URL}" -e "${PING_URL}" -e your-topic -e your-check <<< "${out}${err}"; then
    bad "${script}: prints no URL"
  else
    ok "${script}: prints no URL"
  fi
done

# --- host-metrics.sh ---------------------------------------------------------

# A check.sh standing in for the real one: the three checks host-metrics.sh
# reads print what the case says, and the constants it reads are the real ones.
stand_in_checks() {
  {
    cat << 'EOF'
# shellcheck shell=bash
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "${HERE}/lib.sh"
R="${OYL_VPS_TEST_ROOT:-}"
check_unattended() { cat "${OYL_FAKE_FIX}/check-unattended"; }
check_stack_images() { cat "${OYL_FAKE_FIX}/check-images"; }
check_listeners() { cat "${OYL_FAKE_FIX}/check-listeners"; }
EOF
    grep -E '^(STACK_PROJECT|HOST_METRICS_FILE)=' "${HERE}/check.sh"
  } > "${DEPLOY}/check.sh"
}

new_host() {
  new_case
  stand_in_checks
  printf 'PASS inside: unattended-upgrades on\nPASS inside: unattended-upgrades ran\n' > "${F}/check-unattended"
  printf 'PASS inside: running images match\n' > "${F}/check-images"
  printf 'PASS inside: sshd listens only on the tailnet\nPASS inside: nothing public listens\n' > "${F}/check-listeners"
  cat > "${F}/df" << 'EOF'
Filesystem     1024-blocks    Used Available Capacity Mounted on
/dev/sda1         40000000 9000000  31000000      23% /
/dev/sdb1         40000000 30000000 10000000      75% /var/lib/docker
EOF
  printf 'default via 192.0.2.1 dev eth0 proto dhcp src %s metric 100\n' "${FIXTURE_V4}" > "${F}/ip-route4"
  mkdir -p "${ROOT}/sys/class/net/eth0/statistics"
  printf '123456789\n' > "${ROOT}/sys/class/net/eth0/statistics/tx_bytes"
  printf 'c1\nc2\nc3\n' > "${F}/docker-ps"
  printf 'caddy|0\n' > "${F}/inspect-c1"
  printf 'instance|3\n' > "${F}/inspect-c2"
  printf 'alloy|1\n' > "${F}/inspect-c3"
}

METRICS_FILE=/var/lib/onyourleft/host-metrics/onyourleft.prom
metrics() { cat "${ROOT}${METRICS_FILE}" 2> /dev/null; }
value() { sed -n "s/^$1 //p" <<< "$(metrics)"; }

new_host
run bash "${DEPLOY}/host-metrics.sh"
if [ "${code}" -eq 0 ] && [ "${out}" = 'PASS host metrics written' ]; then
  ok "host-metrics: one PASS line"
else
  bad "host-metrics: one PASS line"
fi
want="oyl_host_disk_used_ratio=0.7500 oyl_host_network_transmit_bytes_total=123456789 oyl_host_image_drift=0 oyl_host_unexpected_listeners=0 oyl_host_unattended_upgrades_failed=0"
got=""
for pair in ${want}; do got="${got} ${pair%%=*}=$(value "${pair%%=*}")"; done
if [ "${got# }" = "${want}" ]; then
  ok "host-metrics: the fullest disk, bytes sent, and no drift, listener or upgrade problem"
else
  out="${got}"
  bad "host-metrics: the fullest disk, bytes sent, and no drift, listener or upgrade problem"
fi
if [ "$(value 'oyl_host_container_restarts_total{service="instance"}')" = 3 ] \
  && [ "$(value 'oyl_host_container_restarts_total{service="caddy"}')" = 0 ] \
  && [ "$(value 'oyl_host_container_restarts_total{service="alloy"}')" = 1 ]; then
  ok "host-metrics: restarts per compose service"
else
  out="$(metrics)"
  bad "host-metrics: restarts per compose service"
fi
written="$(value oyl_host_metrics_written_seconds)"
if [[ "${written}" =~ ^[0-9]+$ ]] && [ "$((written - $(date +%s)))" -le 5 ] && [ "$(($(date +%s) - written))" -le 60 ]; then
  ok "host-metrics: when it was written, now"
else
  out="$(metrics)"
  bad "host-metrics: when it was written, now"
fi
labels="$(grep -v '^#' <<< "$(metrics)" | grep -oE '\{[^}]*\}' | sed -E 's/="[^"]*"//g' | sort -u)"
if [ "${labels}" = '{service}' ] && no_leak "host-metrics" "$(metrics)" && ! grep -q eth0 <<< "$(metrics)"; then
  ok "host-metrics: the only label is the service; no address, interface or host name"
else
  out="$(metrics)"
  bad "host-metrics: the only label is the service; no address, interface or host name"
fi
if [ "$(/usr/bin/stat -c '%a' "${ROOT}${METRICS_FILE}" 2> /dev/null || /usr/bin/stat -f '%Lp' "${ROOT}${METRICS_FILE}")" = 644 ] \
  && [ -z "$(find "${ROOT}$(dirname "${METRICS_FILE}")" -name '*.prom.*')" ]; then
  ok "host-metrics: the file is readable by Alloy's uid, with no temporary file left"
else
  bad "host-metrics: the file is readable by Alloy's uid, with no temporary file left"
fi

new_host
printf 'FAIL inside: running images match -- 1 container(s) differ\n' > "${F}/check-images"
run bash "${DEPLOY}/host-metrics.sh"
if [ "$(value oyl_host_image_drift)" = 1 ]; then
  ok "host-metrics: a running image check.sh does not match is drift"
else
  out="$(metrics)"
  bad "host-metrics: a running image check.sh does not match is drift"
fi

new_host
printf 'FAIL inside: sshd listens only on the tailnet\nFAIL inside: nothing public listens\n' > "${F}/check-listeners"
run bash "${DEPLOY}/host-metrics.sh"
if [ "$(value oyl_host_unexpected_listeners)" = 2 ]; then
  ok "host-metrics: each listener FAIL counts"
else
  out="$(metrics)"
  bad "host-metrics: each listener FAIL counts"
fi

new_host
: > "${F}/unit-failed"
run bash "${DEPLOY}/host-metrics.sh"
if [ "$(value oyl_host_unattended_upgrades_failed)" = 1 ]; then
  ok "host-metrics: a failed upgrade unit is an upgrade failure"
else
  out="$(metrics)"
  bad "host-metrics: a failed upgrade unit is an upgrade failure"
fi

new_host
printf 'FAIL inside: unattended-upgrades ran in the last 2 days\n' > "${F}/check-unattended"
run bash "${DEPLOY}/host-metrics.sh"
if [ "$(value oyl_host_unattended_upgrades_failed)" = 1 ]; then
  ok "host-metrics: stale unattended-upgrades is an upgrade failure"
else
  out="$(metrics)"
  bad "host-metrics: stale unattended-upgrades is an upgrade failure"
fi

new_host
printf 'c1\nc2\nc3\nc4\n' > "${F}/docker-ps"
printf '%s|2\n' "${FIXTURE_V4}" > "${F}/inspect-c4"
run bash "${DEPLOY}/host-metrics.sh"
if no_leak "host-metrics: an odd service name" "$(metrics)" \
  && [ "$(grep -c '^oyl_host_container_restarts_total{' <<< "$(metrics)")" = 3 ]; then
  ok "host-metrics: a service name that is not a plain name is dropped"
else
  bad "host-metrics: a service name that is not a plain name is dropped"
fi

new_host
: > "${F}/ip-route4"
printf 'default via fe80::1 dev eth0 proto ra metric 100\n' > "${F}/ip-route6"
run bash "${DEPLOY}/host-metrics.sh"
if [ "$(value oyl_host_network_transmit_bytes_total)" = 123456789 ]; then
  ok "host-metrics: with no IPv4 default route, the IPv6 one's interface"
else
  out="$(metrics)"
  bad "host-metrics: with no IPv4 default route, the IPv6 one's interface"
fi

# --- alerting.sh -------------------------------------------------------------

new_install() {
  new_case
  mkdir -p "${ROOT}/etc/pam.d" "${ROOT}/etc/onyourleft" "${DEPLOY}/secrets"
  printf '@include common-session\n' > "${ROOT}/etc/pam.d/sshd"
  printf '@include common-session-noninteractive\n' > "${ROOT}/etc/pam.d/sudo"
  printf '@include common-session-noninteractive\n' > "${ROOT}/etc/pam.d/sudo-i"
  printf '%s\n' "${NTFY_URL}" > "${ROOT}/etc/onyourleft/ntfy-url"
  printf '%s\n' "${PING_URL}" > "${ROOT}/etc/onyourleft/healthchecks-url"
  printf 'fixture-metrics-token-value\n' > "${DEPLOY}/secrets/metrics-token"
  mkdir -p "${DEPLOY}/secrets-alloy"
  printf 'fixture-remote-write-token\n' > "${DEPLOY}/secrets-alloy/remote-write-token"
}

STEPS=("preflight" "scripts installed" "login and sudo pushes hooked into PAM" "timers on"
  "ntfy and healthchecks URLs in root-only files" "host metrics folder" "Alloy's secrets in place")

# install_expect <case> <changed: yes|no> <FAIL step...>
install_expect() {
  local name="$1" changed_wanted="$2" step want_fail line
  shift 2
  while IFS= read -r line; do
    case "${line}" in 'PASS '* | 'FAIL '*) ;; *)
      bad "${name}: a line that is neither PASS nor FAIL"
      return
      ;;
    esac
  done <<< "${out}"
  if grep -qF -e fixture-metrics-token-value -e fixture-remote-write-token -e your-topic -e your-check <<< "${out}${err}"; then
    bad "${name}: prints a token or a URL"
    return
  fi
  for step in "${STEPS[@]}"; do
    want_fail=0
    for line in "$@"; do [ "${line}" = "${step}" ] && want_fail=1; done
    if [ "${want_fail}" -eq 1 ]; then
      grep -q "^FAIL ${step}\( --\|$\)" <<< "${out}" || {
        bad "${name}: expected FAIL ${step}"
        return
      }
    elif grep -q "^FAIL ${step}" <<< "${out}"; then
      bad "${name}: unexpected FAIL ${step}"
      return
    fi
  done
  if [ "${changed_wanted}" = no ] && grep -q '(changed)' <<< "${out}"; then
    bad "${name}: changed something on a run that should change nothing"
    return
  fi
  if { [ "$#" -eq 0 ] && [ "${code}" -ne 0 ]; } || { [ "$#" -gt 0 ] && [ "${code}" -eq 0 ]; }; then
    bad "${name}: exit ${code} does not match the FAIL lines"
    return
  fi
  ok "${name}"
}

owner_of() { cat "${F}/owners/$(printf '%s' "$1" | tr '/' '_')" 2> /dev/null; }
mode_of() { /usr/bin/stat -c '%a' "$1" 2> /dev/null || /usr/bin/stat -f '%Lp' "$1"; }

new_install
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a first run puts everything in place" yes
first="${out}"
PAM_LINE='session optional pam_exec.so quiet /usr/local/lib/onyourleft/login-push.sh'
problems=""
for file in sshd sudo sudo-i; do
  [ "$(grep -cxF "${PAM_LINE}" "${ROOT}/etc/pam.d/${file}")" = 1 ] || problems="${problems} pam-${file}"
done
for name in lib.sh check.sh host-metrics.sh daily-check.sh login-push.sh; do
  cmp -s "${HERE}/${name}" "${ROOT}/usr/local/lib/onyourleft/${name}" || problems="${problems} copy-${name}"
  [ "$(owner_of "${ROOT}/usr/local/lib/onyourleft/${name}") $(mode_of "${ROOT}/usr/local/lib/onyourleft/${name}")" = '0 755' ] \
    || problems="${problems} own-${name}"
done
for unit in onyourleft-host-metrics.service onyourleft-host-metrics.timer onyourleft-daily-check.service onyourleft-daily-check.timer; do
  [ -f "${ROOT}/etc/systemd/system/${unit}" ] || problems="${problems} unit-${unit}"
done
grep -qx 'ExecStart=/bin/bash /usr/local/lib/onyourleft/daily-check.sh' "${ROOT}/etc/systemd/system/onyourleft-daily-check.service" \
  || problems="${problems} exec-daily"
grep -qx 'OnUnitActiveSec=1min' "${ROOT}/etc/systemd/system/onyourleft-host-metrics.timer" || problems="${problems} every-minute"
grep -qx 'OnCalendar=daily' "${ROOT}/etc/systemd/system/onyourleft-daily-check.timer" || problems="${problems} daily"
for timer in onyourleft-host-metrics.timer onyourleft-daily-check.timer; do
  grep -qx "enable --now ${timer}" "${F}/systemctl-calls" || problems="${problems} enable-${timer}"
done
for file in ntfy-url healthchecks-url; do
  [ "$(owner_of "${ROOT}/etc/onyourleft/${file}") $(mode_of "${ROOT}/etc/onyourleft/${file}")" = '0 600' ] \
    || problems="${problems} root-only-${file}"
done
[ "$(owner_of "${DEPLOY}/secrets-alloy") $(mode_of "${DEPLOY}/secrets-alloy")" = '473 700' ] || problems="${problems} alloy-dir"
for file in metrics-token remote-write-token; do
  [ "$(owner_of "${DEPLOY}/secrets-alloy/${file}") $(mode_of "${DEPLOY}/secrets-alloy/${file}")" = '473 400' ] \
    || problems="${problems} alloy-${file}"
done
cmp -s "${DEPLOY}/secrets/metrics-token" "${DEPLOY}/secrets-alloy/metrics-token" || problems="${problems} token-copy"
[ -z "$(find "${DEPLOY}/secrets-alloy" -name '.metrics-token.new')" ] || problems="${problems} token-temp"
[ "$(owner_of "${ROOT}/var/lib/onyourleft/host-metrics") $(mode_of "${ROOT}/var/lib/onyourleft/host-metrics")" = '0 755' ] \
  || problems="${problems} metrics-dir"
if [ -z "${problems}" ] && grep -q '(changed)' <<< "${first}"; then
  ok "alerting: PAM hooked once in each stack, root-owned copies run, timers on, every secret file owned"
else
  out="${problems}"
  bad "alerting: PAM hooked once in each stack, root-owned copies run, timers on, every secret file owned"
fi

: > "${F}/systemctl-calls"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a second run changes nothing" no
if [ "$(grep -cxF "${PAM_LINE}" "${ROOT}/etc/pam.d/sshd")" = 1 ] && ! grep -q 'daemon-reload\|^enable' "${F}/systemctl-calls"; then
  ok "alerting: a second run adds no PAM line and reloads nothing"
else
  bad "alerting: a second run adds no PAM line and reloads nothing"
fi

printf 'fixture-metrics-token-rotated\n' > "${DEPLOY}/secrets/metrics-token"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a new instance token is copied again" yes
if cmp -s "${DEPLOY}/secrets/metrics-token" "${DEPLOY}/secrets-alloy/metrics-token"; then
  ok "alerting: Alloy's copy follows the instance's token"
else
  bad "alerting: Alloy's copy follows the instance's token"
fi

new_install
rm -f "${ROOT}/etc/pam.d/sudo-i"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a box with no sudo-i stack is fine" yes

new_install
rm -f "${ROOT}/etc/pam.d/sudo"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: no sudo PAM stack is a FAIL" yes "login and sudo pushes hooked into PAM"

new_install
rm -f "${ROOT}/etc/onyourleft/healthchecks-url"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: no ping URL is a FAIL" yes "ntfy and healthchecks URLs in root-only files"

new_install
: > "${ROOT}/etc/onyourleft/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: an empty topic file is a FAIL" yes "ntfy and healthchecks URLs in root-only files"

new_install
rm -f "${DEPLOY}/secrets-alloy/remote-write-token"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: no remote-write token is a FAIL" yes "Alloy's secrets in place"

new_install
rm -f "${DEPLOY}/secrets/metrics-token"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: before the instance made its token, a FAIL" yes "Alloy's secrets in place"
if [ ! -e "${DEPLOY}/secrets-alloy/metrics-token" ]; then
  ok "alerting: no token is copied before there is one"
else
  bad "alerting: no token is copied before there is one"
fi

new_install
printf '1000\n' > "${F}/uid"
run bash "${DEPLOY}/alerting.sh"
if [ "${code}" -ne 0 ] && [ "${out}" = 'FAIL preflight -- run it as root (sudo)' ] && [ ! -d "${ROOT}/usr/local/lib/onyourleft" ]; then
  ok "alerting: not root stops before changing anything"
else
  bad "alerting: not root stops before changing anything"
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
