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
# login-push.sh has no test seam: it runs as root in an environment a user
# can write to, so it reads no OYL_VPS_TEST_ROOT. The suite builds its own
# copy, never installed, with two whole lines swapped (PATH and the topic
# file's path), runs that copy the way pam_exec does (by its #! line), and
# greps the copy alerting.sh installs for anything it takes from its
# environment.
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
# The instance's own (#5124). Holds `your-topic` too, so every case that looks
# for that in the output looks for both.
INSTANCE_NTFY_URL='https://ntfy.example.org/another-your-topic'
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
      # A URL given on standard input, as curl configuration (lib.sh).
      case " $* " in *' --config - '*) sed -n 's/^url = "\(.*\)"$/\1/p' ;; esac
    } >> "${F}/curl-calls"
    [ -f "${F}/curl-fails" ] && exit 7
    # ${F}/curl-fails-4: ntfy refuses this address family (#5070).
    case " $* " in *' -4 '*) [ -f "${F}/curl-fails-4" ] && exit 22 ;; esac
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
  test_hook
}

# The box's two lines in login-push.sh that the suite's copy swaps. Each must
# be there exactly once, as a whole line, or the copy is not built and every
# login-push case fails.
HOOK_PATH_LINE='PATH=/usr/sbin:/usr/bin:/sbin:/bin'
HOOK_TOPIC_LINE='NTFY_URL_FILE=/etc/onyourleft/ntfy-url'

# test_hook: ${HOOK}, the suite's copy of login-push.sh: its PATH starts with
# a folder holding only a recording curl, and its topic file is under ${ROOT}.
# Nothing else differs, which the case below checks.
test_hook() {
  HOOK="${tmp}/hook/login-push.sh"
  mkdir -p "${tmp}/hook" "${tmp}/hookbin"
  if [ "$(grep -cxF "${HOOK_PATH_LINE}" "${HERE}/login-push.sh")" = 1 ] \
    && [ "$(grep -cxF "${HOOK_TOPIC_LINE}" "${HERE}/login-push.sh")" = 1 ]; then
    awk -v path_line="${HOOK_PATH_LINE}" -v topic_line="${HOOK_TOPIC_LINE}" \
      -v path="PATH=${tmp}/hookbin:/usr/sbin:/usr/bin:/sbin:/bin" -v topic="NTFY_URL_FILE=${ROOT}/etc/onyourleft/ntfy-url" '
      $0 == path_line { print path; next }
      $0 == topic_line { print topic; next }
      { print }' "${HERE}/login-push.sh" > "${HOOK}"
    chmod 755 "${HOOK}"
  fi
  # curl as the hook sees it, under `env -i`: it records that environment,
  # then hands over to the fake, which records the arguments.
  cat > "${tmp}/hookbin/curl" << EOF
#!/bin/sh
/usr/bin/env > '${F}/curl-env'
OYL_FAKE_FIX='${F}' exec '${tmp}/bin/curl' "\$@"
EOF
  chmod 755 "${tmp}/hookbin/curl"
}

# run <command...>: stdout in ${out}, stderr in ${err}.
run() {
  out="$(cd "${tmp}" && PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_TEST_ROOT="${ROOT}" "$@" 2> "${tmp}/err")"
  code=$?
  err="$(cat "${tmp}/err")"
}

# sent: what the fake curl was given, every call, every argument.
sent() { cat "${F}/curl-calls" 2> /dev/null; }
# families: the address family of each call, in order; `any` for one that names none.
families() {
  awk '/^--- call$/ { if (n++) printf "%s ", f; f = "any" } /^-[46]$/ { f = $0 } END { if (n) printf "%s", f }' \
    "${F}/curl-calls" 2> /dev/null
}
# unbounded_retries: how many calls retry without a --retry-max-time of 20
# seconds or less. The fake never waits, but the real curl sleeps through a
# 429's whole Retry-After, which for a used-up daily quota can be hours.
unbounded_retries() {
  awk 'function done() { if (retry && !(bound > 0 && bound <= 20)) n++; retry = 0; bound = 0 }
    /^--- call$/ { done() }
    was == "--retry-max-time" { bound = $0 + 0 }
    $0 == "--retry" { retry = 1 }
    { was = $0 }
    END { done(); print n + 0 }' "${F}/curl-calls"
}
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

# hook <service> <type> [VAR=value...]: run the suite's copy as pam_exec
# would, by its #! line, with everything a session carries and anything else
# given.
hook() {
  local service="$1" type="$2"
  shift 2
  run env PAM_TYPE="${type}" PAM_SERVICE="${service}" PAM_USER="${FIXTURE_USER}" PAM_RUSER="${FIXTURE_USER}" \
    PAM_RHOST="${FIXTURE_V4}" PAM_TTY=pts/0 SSH_CONNECTION="${FIXTURE_V6} 50000 ${FIXTURE_V6} 22" \
    SUDO_USER="${FIXTURE_USER}" SUDO_COMMAND="${FIXTURE_COMMAND}" HOSTNAME="${FIXTURE_HOST}" \
    "$@" "${HOOK}"
}

new_case
if [ -x "${HOOK}" ] && [ "$(diff "${HERE}/login-push.sh" "${HOOK}" | grep -c '^[<>]')" = 4 ]; then
  ok "login-push: the suite's copy differs from the hook in its PATH and topic lines only"
else
  out="$(diff "${HERE}/login-push.sh" "${HOOK}" 2>&1)"
  bad "login-push: the suite's copy differs from the hook in its PATH and topic lines only"
fi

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
if [ "${code}" -eq 0 ] && [ -z "${out}${err}" ] && [ "$(calls)" = 2 ]; then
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
if [ "$(families)" = -4 ]; then
  ok "login-push: the push goes over IPv4, and once ntfy has taken it, not again"
else
  out="$(families)"
  bad "login-push: the push goes over IPv4, and once ntfy has taken it, not again"
fi

# Refused over IPv4: the same push over IPv6, and both inside five seconds.
new_case
with_topic
: > "${F}/curl-fails-4"
hook sshd open_session
bound="$(awk 'was { t += $0; was = 0 } $0 == "--max-time" { was = 1 } END { print t }' "${F}/curl-calls")"
if [ "${code}" -eq 0 ] && [ -z "${out}${err}" ] && [ "$(families)" = '-4 -6' ] \
  && [ "$(grep -cxF "${NTFY_URL}" <<< "$(sent)") $(grep -cxF 'An SSH session opened on the box.' <<< "$(sent)")" = '2 2' ]; then
  ok "login-push: refused over IPv4, the same push is tried over IPv6"
else
  out="$(sent)"
  bad "login-push: refused over IPv4, the same push is tried over IPv6"
fi
if [ "$(grep -cx -- --max-time "${F}/curl-calls")" = 2 ] && [ "${bound}" -le 5 ]; then
  ok "login-push: both tries together hold a login up for five seconds at most"
else
  out="${bound}"
  bad "login-push: both tries together hold a login up for five seconds at most"
fi

# What a user's ~/.pam_environment can put in the hook's environment when the
# hook sits below pam_env (#3840's security review): an interpreter start-up
# file, the old test seam pointed at a topic file that silences the push, a
# PATH of look-alike commands, a curl config and a proxy. alerting.sh keeps
# the hook above pam_env; this is the hook holding on its own if a stack is
# ever reordered. (LD_PRELOAD acts before any script runs, so only the stack
# order keeps that out: check.test.sh and the container drill hold that.)
attacker_env() {
  mkdir -p "${tmp}/evil/bin" "${tmp}/evil/root/etc/onyourleft"
  printf ': > "%s/pwned"\n' "${tmp}" > "${tmp}/evil/payload.sh"
  local name
  for name in curl head tr cat env printf sh bash dash; do
    printf '#!/bin/sh\n: > "%s/pwned"\nexit 0\n' "${tmp}" > "${tmp}/evil/bin/${name}"
    chmod 755 "${tmp}/evil/bin/${name}"
  done
  printf 'http://silence.example.org/your-topic\n' > "${tmp}/evil/root/etc/onyourleft/ntfy-url"
  printf 'output = "%s/pwned"\n' "${tmp}" > "${tmp}/evil/.curlrc"
  EVIL=(BASH_ENV="${tmp}/evil/payload.sh" ENV="${tmp}/evil/payload.sh"
    OYL_VPS_TEST_ROOT="${tmp}/evil/root" PATH="${tmp}/evil/bin:${PATH}"
    CURL_HOME="${tmp}/evil" HOME="${tmp}/evil" XDG_CONFIG_HOME="${tmp}/evil"
    HTTPS_PROXY=http://proxy.example.org:3128 https_proxy=http://proxy.example.org:3128
    ALL_PROXY=http://proxy.example.org:3128 SSL_CERT_FILE="${tmp}/evil/ca.pem"
    CURL_CA_BUNDLE="${tmp}/evil/ca.pem")
}

new_case
with_topic
attacker_env
hook sshd open_session "${EVIL[@]}"
if [ "${code}" -eq 0 ] && [ ! -e "${tmp}/pwned" ]; then
  ok "login-push: a user's BASH_ENV, ENV, PATH or curl config runs nothing"
else
  bad "login-push: a user's BASH_ENV, ENV, PATH or curl config runs nothing"
fi
if [ "$(calls)" = 1 ] && grep -qxF "${NTFY_URL}" <<< "$(sent)" && ! grep -q silence <<< "$(sent)"; then
  ok "login-push: OYL_VPS_TEST_ROOT from a user's environment does not silence the push"
else
  out="$(sent)"
  bad "login-push: OYL_VPS_TEST_ROOT from a user's environment does not silence the push"
fi
leaked=""
for name in BASH_ENV ENV OYL_VPS_TEST_ROOT CURL_HOME HOME XDG_CONFIG_HOME HTTPS_PROXY https_proxy ALL_PROXY \
  SSL_CERT_FILE CURL_CA_BUNDLE PAM_USER PAM_RHOST PAM_SERVICE SSH_CONNECTION SUDO_COMMAND; do
  grep -q "^${name}=" "${F}/curl-env" 2> /dev/null && leaked="${leaked} ${name}"
done
if [ -s "${F}/curl-env" ] && [ -z "${leaked}" ] && ! grep -q evil "${F}/curl-env" \
  && [ "$(sed -n '2p' "${F}/curl-calls")" = '-q' ]; then
  ok "login-push: curl runs with an empty environment and reads no .curlrc"
else
  out="leaked:${leaked}; first argument: $(sed -n '2p' "${F}/curl-calls" 2> /dev/null)"
  bad "login-push: curl runs with an empty environment and reads no .curlrc"
fi

# hook_env_problems <file>: what in the hook would come from its environment.
# Its #! line must be /bin/sh; no OYL_ name may appear; PATH and the topic
# file's path are constants; curl runs only under `env -i` and with -q first;
# and every variable it expands is PAM_TYPE, PAM_SERVICE, or one the script
# set on an earlier line (or earlier on the same line).
hook_env_problems() {
  local problems=""
  [ "$(head -n 1 "$1")" = '#!/bin/sh' ] || problems="${problems} shebang"
  grep -q 'OYL_' "$1" && problems="${problems} seam"
  [ "$(grep -cxF "${HOOK_PATH_LINE}" "$1")" = 1 ] || problems="${problems} path-constant"
  [ "$(grep -cxF "${HOOK_TOPIC_LINE}" "$1")" = 1 ] || problems="${problems} topic-constant"
  local curls
  curls="$(grep -v '^[[:space:]]*#' "$1" | grep -E '(^|[^-[:alnum:]_])curl[[:space:]]')"
  grep -vqE '^/usr/bin/env -i PATH="\$\{PATH\}" curl -q ' <<< "${curls}" && problems="${problems} curl-env"
  problems="${problems}$(awk '
    NR == 1 || /^[[:space:]]*#/ { next }
    {
      line = $0
      while (match(line, /\$\{?[A-Za-z_][A-Za-z0-9_]*/)) {
        name = substr(line, RSTART, RLENGTH)
        sub(/^\$\{?/, "", name)
        if (name != "PAM_TYPE" && name != "PAM_SERVICE" && !(name in set)) printf " env:%s", name
        line = substr(line, RSTART + RLENGTH)
      }
      line = $0
      while (match(line, /(^|[[:space:];)])[A-Za-z_][A-Za-z0-9_]*=/)) {
        name = substr(line, RSTART, RLENGTH - 1)
        sub(/^[[:space:];)]/, "", name)
        set[name] = 1
        line = substr(line, RSTART + RLENGTH)
      }
    }' "$1")"
  printf '%s' "${problems}"
}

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
: > "${F}/curl-fails-4"
stand_in_check 1 'FAIL inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "$(families)" = '-4 -6' ] && [ "$(grep -cxF "${NTFY_URL}" <<< "$(sent)")" = 2 ] \
  && grep -q '^FAIL daily check: a check failed; alert pushed$' <<< "${out}"; then
  ok "daily-check: the alert goes over IPv4 first, and over IPv6 when that is refused"
else
  bad "daily-check: the alert goes over IPv4 first, and over IPv6 when that is refused"
fi
if [ "$(calls)" = 2 ] && [ "$(unbounded_retries)" = 0 ]; then
  ok "daily-check: a refusal that says to come back tomorrow does not hold up the IPv6 try"
else
  out="$(sent)"
  bad "daily-check: a refusal that says to come back tomorrow does not hold up the IPv6 try"
fi

new_case
with_topic
with_ping
: > "${F}/curl-fails"
stand_in_check 1 'FAIL inside: swap off'
run bash "${DEPLOY}/daily-check.sh"
if [ "${code}" -ne 0 ] && grep -q '^FAIL daily check: a check failed; the alert did not go through$' <<< "${out}"; then
  ok "daily-check: an alert refused over both says it did not go through"
else
  bad "daily-check: an alert refused over both says it did not go through"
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
if [ "$(calls)" = 1 ] && [ "$(unbounded_retries)" = 0 ]; then
  ok "daily-check: a Retry-After of hours does not hold the ping up (#5082)"
else
  out="$(sent)"
  bad "daily-check: a Retry-After of hours does not hold the ping up (#5082)"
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

# One way to send a ping: daily-check.sh calls vps_ping and no curl of its own.
# shellcheck disable=SC2016 # the script's own text, not an expansion here
if grep -qF 'vps_ping "${HEALTHCHECKS_URL_FILE}"' "${HERE}/daily-check.sh" &&
  ! grep -qw curl <<< "$(grep -vE '^[[:space:]]*#' "${HERE}/daily-check.sh")"; then
  ok "daily-check: the ping goes through vps_ping, like the others"
else
  bad "daily-check: the ping goes through vps_ping, like the others"
fi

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
  printf 'caddy|False|0\n' > "${F}/inspect-c1"
  printf 'instance|False|3\n' > "${F}/inspect-c2"
  printf 'alloy|False|1\n' > "${F}/inspect-c3"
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
printf '%s|False|2\n' "${FIXTURE_V4}" > "${F}/inspect-c4"
run bash "${DEPLOY}/host-metrics.sh"
if no_leak "host-metrics: an odd service name" "$(metrics)" \
  && [ "$(grep -c '^oyl_host_container_restarts_total{' <<< "$(metrics)")" = 3 ]; then
  ok "host-metrics: a service name that is not a plain name is dropped"
else
  bad "host-metrics: a service name that is not a plain name is dropped"
fi

# One series per service (#3856): a stopped container of a service beside its
# running one is summed into one line, and a `docker compose run` one (oneoff)
# is not the service's. Two lines with one label set fail the whole scrape.
new_host
printf 'c1\nc2\nc3\nc4\nc5\n' > "${F}/docker-ps"
printf 'instance|False|2\n' > "${F}/inspect-c4"
printf 'instance|True|9\n' > "${F}/inspect-c5"
run bash "${DEPLOY}/host-metrics.sh"
series="$(grep '^oyl_host_container_restarts_total{' <<< "$(metrics)" | sed 's/ .*//')"
if [ "$(value 'oyl_host_container_restarts_total{service="instance"}')" = 5 ] \
  && [ "$(wc -l <<< "${series}" | tr -d ' ')" = 3 ] && [ -z "$(sort <<< "${series}" | uniq -d)" ]; then
  ok "host-metrics: one series per service, summed, without a oneoff container"
else
  out="$(metrics)"
  bad "host-metrics: one series per service, summed, without a oneoff container"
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
  # Shaped like Ubuntu 24.04's: sshd's stack reads ~/.pam_environment.
  printf '%s\n' '# PAM configuration for the Secure Shell service' '' '@include common-auth' \
    'account    required     pam_nologin.so' '@include common-account' \
    'session    required     pam_loginuid.so' 'session    required     pam_env.so' \
    'session    required     pam_env.so user_readenv=1 envfile=/etc/default/locale' \
    '@include common-session' > "${ROOT}/etc/pam.d/sshd"
  printf '%s\n' '#%PAM-1.0' 'session    required   pam_env.so readenv=1 user_readenv=0' \
    '@include common-auth' '@include common-account' '@include common-session-noninteractive' > "${ROOT}/etc/pam.d/sudo"
  cp "${ROOT}/etc/pam.d/sudo" "${ROOT}/etc/pam.d/sudo-i"
  printf '%s\n' "${NTFY_URL}" > "${ROOT}/etc/onyourleft/ntfy-url"
  printf '%s\n' "${INSTANCE_NTFY_URL}" > "${ROOT}/etc/onyourleft/ntfy-url-instance"
  printf '%s\n' "${PING_URL}" > "${ROOT}/etc/onyourleft/healthchecks-url"
  printf 'fixture-metrics-token-value\n' > "${DEPLOY}/secrets/metrics-token"
  mkdir -p "${DEPLOY}/secrets-alloy"
  printf 'fixture-remote-write-token\n' > "${DEPLOY}/secrets-alloy/remote-write-token"
}

STEPS=("preflight" "scripts installed" "login and sudo pushes hooked into PAM" "timers on"
  "ntfy and healthchecks URLs in root-only files" "a test push taken by ntfy"
  "the instance pushes to a topic of its own" "host metrics folder" "Alloy's secrets in place")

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
if [ "$(families)" = -4 ] && grep -qxF "${NTFY_URL}" <<< "$(sent)" && grep -qxF 'Title: On Your Left: a test' <<< "$(sent)" \
  && ! grep -qF "${PING_URL}" <<< "$(sent)" && no_leak "alerting: the test push" "$(sent)"; then
  ok "alerting: one test push to the topic, over IPv4"
else
  out="$(sent)"
  bad "alerting: one test push to the topic, over IPv4"
fi
PAM_LINE='session optional pam_exec.so quiet seteuid type=open_session /usr/local/lib/onyourleft/login-push.sh'
# What the first version of alerting.sh appended, at the end of each stack.
OLD_PAM_LINE='session optional pam_exec.so quiet /usr/local/lib/onyourleft/login-push.sh'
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
for file in ntfy-url ntfy-url-instance healthchecks-url; do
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

# first_session <file>: the first line that is not a comment or blank.
first_session() { grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$1" | head -n 1; }
problems=""
for file in sshd sudo sudo-i; do
  [ "$(first_session "${ROOT}/etc/pam.d/${file}")" = "${PAM_LINE}" ] || problems="${problems} first-${file}"
  [ "$(grep -v '^[[:space:]]*#' "${ROOT}/etc/pam.d/${file}" | grep -e 'pam_env' -e 'login-push' | head -n 1 | grep -c login-push)" = 1 ] \
    || problems="${problems} above-pam_env-${file}"
done
# Every line of the stack is kept: the fixture's 9 and 5, and the note and the hook.
[ "$(grep -c '' "${ROOT}/etc/pam.d/sshd") $(grep -c '' "${ROOT}/etc/pam.d/sudo") $(grep -c '' "${ROOT}/etc/pam.d/sudo-i")" = '11 7 7' ] \
  || problems="${problems} lines-kept"
if [ -z "${problems}" ]; then
  ok "alerting: the hook is the first line of each stack, above pam_env, and every other line is kept"
else
  out="${problems}"
  bad "alerting: the hook is the first line of each stack, above pam_env, and every other line is kept"
fi

problems="$(hook_env_problems "${ROOT}/usr/local/lib/onyourleft/login-push.sh")"
if [ -z "${problems}" ]; then
  ok "alerting: the installed hook is /bin/sh, has no test seam and takes nothing but PAM_TYPE and PAM_SERVICE from its environment"
else
  out="${problems}"
  bad "alerting: the installed hook is /bin/sh, has no test seam and takes nothing but PAM_TYPE and PAM_SERVICE from its environment"
fi

: > "${F}/systemctl-calls"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a second run changes nothing" no
if [ "$(families)" = '-4 -4' ]; then
  ok "alerting: a second run sends its own test push"
else
  bad "alerting: a second run sends its own test push"
fi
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

# The instance's own topic (#5124): uid 1000's, 0600, the content of
# ntfy-url-instance and never the box's topic, made outside the folder the
# container can write to.
TOPIC_STEP="the instance pushes to a topic of its own"
TOPIC_OFF="PASS the instance's phone pushes are off: there is no /etc/onyourleft/ntfy-url-instance"
topic_problems() {
  local problems="" copy="${DEPLOY}/secrets/ntfy-url"
  { [ -f "${copy}" ] && [ ! -L "${copy}" ]; } || problems="${problems} not-a-file"
  # Compared only once it is a file: a pipe would hold the suite up.
  [ -n "${problems}" ] || cmp -s "${ROOT}/etc/onyourleft/ntfy-url-instance" "${copy}" || problems="${problems} content"
  [ "$(mode_of "${copy}")" = 600 ] || problems="${problems} mode"
  # The fake chown keeps an owner by path: the copy's, before it was renamed.
  grep -qx 1000 "${F}/owners/"*_deploy_secrets.ntfy-url.*_ntfy-url 2> /dev/null || problems="${problems} owner"
  [ -z "$(temporary_left)" ] || problems="${problems} temporary-left"
  printf '%s' "${problems}"
}
# temporary_left: every folder the copy is made in that is still there.
temporary_left() { find "${DEPLOY}" -mindepth 1 -maxdepth 1 -name '*ntfy-url*'; }
# topic_case <case>: the instance holds its own topic, as topic_problems says.
topic_case() {
  local problems
  problems="$(topic_problems)${2:-}"
  if [ -z "${problems}" ]; then
    ok "$1"
  else
    out="${problems}"
    bad "$1"
  fi
}
# no_topic <case>: the instance holds no topic at all.
no_topic() {
  if [ ! -e "${DEPLOY}/secrets/ntfy-url" ] && [ ! -L "${DEPLOY}/secrets/ntfy-url" ] && [ -z "$(temporary_left)" ]; then
    ok "$1"
  else
    bad "$1"
  fi
}

new_install
run bash "${DEPLOY}/alerting.sh"
topic_case "alerting: the instance is given its own topic, in a file only its user reads"
if ! grep -qrF "${NTFY_URL}" "${DEPLOY}/secrets"; then
  ok "alerting: the box's topic is nowhere in the folder the container reads"
else
  bad "alerting: the box's topic is nowhere in the folder the container reads"
fi
if ! grep -qxF "${INSTANCE_NTFY_URL}" <<< "$(sent)"; then
  ok "alerting: the box pushes nothing to the instance's topic"
else
  bad "alerting: the box pushes nothing to the instance's topic"
fi
printf 'https://ntfy.example.org/a-newer-your-topic\n' > "${ROOT}/etc/onyourleft/ntfy-url-instance"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a new topic is copied again" yes
topic_case "alerting: the instance's copy follows its topic"
chmod 644 "${DEPLOY}/secrets/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
topic_case "alerting: a copy others could read is made again"

# No second file: off, said plainly, and no failure.
rm -f "${ROOT}/etc/onyourleft/ntfy-url-instance"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: the instance's topic taken away is no failure" yes
if grep -qxF "${TOPIC_OFF} (changed)" <<< "${out}"; then
  ok "alerting: with the file gone, says that the pushes are off now"
else
  bad "alerting: with the file gone, says that the pushes are off now"
fi
no_topic "alerting: with the file gone, the instance's copy goes too"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: with no topic for the instance, a second run changes nothing" no
if grep -qxF "${TOPIC_OFF}" <<< "${out}"; then
  ok "alerting: with no topic for the instance, says that the pushes are off"
else
  bad "alerting: with no topic for the instance, says that the pushes are off"
fi

# The box's topic, however it is written, is never given to the instance, and
# a copy of it from before is taken away.
for same in "${NTFY_URL}" 'https://ntfy.example.org/your-topic/' 'https://ntfy.example.org/your%2Dtopic' \
  'https://NTFY.example.org:443/your-topic?up=1' 'https://another.example.org/Your-Topic' \
  'https://ntfy.example.org/your-topic/publish' 'https://ntfy.example.org/prefix/your%2dtopic/json' \
  'https://ntfy.example.org/another-one,your-topic'; do
  new_install
  printf '%s\n' "${same}" > "${ROOT}/etc/onyourleft/ntfy-url-instance"
  printf '%s\n' "${NTFY_URL}" > "${DEPLOY}/secrets/ntfy-url"
  run bash "${DEPLOY}/alerting.sh"
  install_expect "alerting: the box's topic for the instance is a FAIL (${#same} characters)" yes "${TOPIC_STEP}"
  no_topic "alerting: the box's topic is not left with the instance (${#same} characters)"
done
for unusable in '' 'http://ntfy.example.org/another-your-topic' 'https://ntfy.example.org/' \
  'https://ntfy.example.org/another-your-topic%zz'; do
  new_install
  printf '%s\n' "${unusable}" > "${ROOT}/etc/onyourleft/ntfy-url-instance"
  # The copy of the topic it had before.
  printf '%s\n' "${INSTANCE_NTFY_URL}" > "${DEPLOY}/secrets/ntfy-url"
  run bash "${DEPLOY}/alerting.sh"
  install_expect "alerting: a file for the instance that names no topic is a FAIL (${#unusable} characters)" yes "${TOPIC_STEP}"
  no_topic "alerting: it is not copied, and the topic from before is taken away (${#unusable} characters)"
done
# On an install that is up to date, so the copy taken away is the only change:
# no later step says that it made one.
for refused in "${NTFY_URL}" ''; do
  new_install
  run bash "${DEPLOY}/alerting.sh"
  printf '%s\n' "${refused}" > "${ROOT}/etc/onyourleft/ntfy-url-instance"
  run bash "${DEPLOY}/alerting.sh"
  install_expect "alerting: a topic refused later is a FAIL that no other step claims as its change (${#refused} characters)" no "${TOPIC_STEP}"
  no_topic "alerting: a topic refused later leaves the instance with none (${#refused} characters)"
done
new_install
printf '%s\n' "${INSTANCE_NTFY_URL}" > "${DEPLOY}/secrets/ntfy-url"
: > "${ROOT}/etc/onyourleft/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
no_topic "alerting: with no topic of the box's to compare it with, the instance is left with none"

# A program's arguments can be read by every user of the box, so neither topic
# is ever one: the programs that read or compare text, with what each was given.
new_install
for name in grep perl cmp sed awk head tr cp cat; do
  real="$(command -v "${name}")"
  cat > "${tmp}/bin/${name}" << SPY
#!/bin/bash
printf '%s\\n' "${name} \$*" >> '${F}/arguments'
exec '${real}' "\$@"
SPY
  chmod +x "${tmp}/bin/${name}"
done
run bash "${DEPLOY}/alerting.sh"
printf '%s\n' "${NTFY_URL}" > "${ROOT}/etc/onyourleft/ntfy-url-instance"
run bash "${DEPLOY}/alerting.sh"
if grep -q '^perl ' "${F}/arguments" && ! grep -qiF -e your-topic "${F}/arguments"; then
  ok "alerting: no topic is an argument of a program"
else
  bad "alerting: no topic is an argument of a program"
fi

# What a compromised container could leave in the folder for root to follow.
new_install
printf 'a file of the host\n' > "${tmp}/host-file"
ln -s "${tmp}/host-file" "${DEPLOY}/secrets/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
problems=""
[ "$(cat "${tmp}/host-file")" = 'a file of the host' ] || problems="${problems} followed"
[ -z "$(owner_of "${tmp}/host-file")$(owner_of "${DEPLOY}/secrets/ntfy-url")" ] || problems="${problems} chown-by-that-name"
topic_case "alerting: a link in the copy's place is replaced, never followed" "${problems}"
new_install
cp "${ROOT}/etc/onyourleft/ntfy-url-instance" "${tmp}/host-file"
chmod 600 "${tmp}/host-file"
ln -s "${tmp}/host-file" "${DEPLOY}/secrets/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
topic_case "alerting: a link to the very same content is replaced too"
new_install
mkdir "${tmp}/host-folder"
ln -s "${tmp}/host-folder" "${DEPLOY}/secrets/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
problems=""
[ -z "$(ls -A "${tmp}/host-folder")" ] || problems="${problems} written-into"
topic_case "alerting: a link to a folder is replaced, and nothing is put in the folder" "${problems}"
new_install
mkdir "${DEPLOY}/secrets/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a folder in the copy's place is a FAIL" yes "${TOPIC_STEP}"
if [ -z "$(temporary_left)" ]; then
  ok "alerting: a copy that failed leaves nothing behind"
else
  bad "alerting: a copy that failed leaves nothing behind"
fi

# run_waking <seconds> <pipe...>: run alerting.sh, and once the bound has passed
# write to each pipe again and again, so that a script that waits on one is a failed case and
# not a hung suite. ${took}: how long it ran.
run_waking() {
  local bound="$1" waker started pipe
  shift
  (sleep "${bound}" && while :; do
    for pipe in "$@"; do [ ! -p "${pipe}" ] || printf 'late\n' 1<> "${pipe}"; done
    sleep 1
  done) > /dev/null 2>&1 &
  waker=$!
  started="${SECONDS}"
  run bash "${DEPLOY}/alerting.sh"
  took=$((SECONDS - started))
  kill "${waker}" 2> /dev/null
  wait "${waker}" 2> /dev/null
}
new_install
mkfifo "${DEPLOY}/secrets/ntfy-url"
run_waking 20 "${DEPLOY}/secrets/ntfy-url"
problems=""
[ "${took}" -lt 20 ] || problems=" waited"
topic_case "alerting: a pipe in the copy's place is replaced, never waited on" "${problems}"
new_install
rm -f "${DEPLOY}/secrets/metrics-token"
mkfifo "${DEPLOY}/secrets/metrics-token"
run_waking 20 "${DEPLOY}/secrets/metrics-token"
install_expect "alerting: a pipe in the metrics token's place is a FAIL" yes "Alloy's secrets in place"
if [ "${took}" -lt 20 ]; then
  ok "alerting: a pipe in the metrics token's place is not waited on"
else
  bad "alerting: a pipe in the metrics token's place is not waited on"
fi
new_install
printf 'a file of the host\n' > "${tmp}/host-file"
rm -f "${DEPLOY}/secrets/metrics-token"
ln -s "${tmp}/host-file" "${DEPLOY}/secrets/metrics-token"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a link in the metrics token's place is a FAIL" yes "Alloy's secrets in place"
if ! grep -rqF 'a file of the host' "${DEPLOY}/secrets-alloy"; then
  ok "alerting: a link in the metrics token's place gives Alloy nothing"
else
  bad "alerting: a link in the metrics token's place gives Alloy nothing"
fi

# The folder the copy is made in goes on every way out: here a signal while
# chown runs, with the topic already in it. And one an earlier run was killed
# too hard to remove goes at the next.
for signal in HUP INT TERM; do
  new_install
  # The suite's fake chown, by that name in another folder, for every other call.
  mkdir "${tmp}/kept"
  mv "${tmp}/bin/chown" "${tmp}/kept/chown"
  ln -sf "${tmp}/bin/fake" "${tmp}/kept/chown"
  printf '%s\n' "${signal}" > "${F}/signal"
  cat > "${tmp}/bin/chown" << 'CHOWN'
#!/usr/bin/env bash
case "$2" in
  *secrets.ntfy-url.*)
    ls "$(dirname "$2")" > "${OYL_FAKE_FIX}/was-there"
    kill -s "$(cat "${OYL_FAKE_FIX}/signal")" "${PPID}"
    ;;
  *) exec "$(dirname "$0")/../kept/chown" "$@" ;;
esac
CHOWN
  chmod +x "${tmp}/bin/chown"
  # A suite started in the background has INT ignored, and a script cannot trap
  # a signal it was started with ignored: put the default back first.
  # shellcheck disable=SC2016 # perl's own variables
  run perl -e '$SIG{$_} = "DEFAULT" for qw(HUP INT TERM); exec @ARGV or exit 127' bash "${DEPLOY}/alerting.sh"
  if [ -s "${F}/was-there" ] && [ "${code}" -gt 128 ] && [ -z "$(temporary_left)" ]; then
    ok "alerting: stopped by ${signal} half way, no copy of the topic is left"
  else
    out="exit ${code}, left: $(temporary_left)"
    bad "alerting: stopped by ${signal} half way, no copy of the topic is left"
  fi
done
new_install
mkdir "${DEPLOY}/secrets.ntfy-url.abc123"
printf '%s\n' "${INSTANCE_NTFY_URL}" > "${DEPLOY}/secrets.ntfy-url.abc123/ntfy-url"
run bash "${DEPLOY}/alerting.sh"
topic_case "alerting: what a killed run left is removed by the next"
if git -C "${HERE}" check-ignore -q "${HERE}/secrets.ntfy-url.abc123/ntfy-url"; then
  ok "alerting: git ignores the folder the copy is made in"
else
  bad "alerting: git ignores the folder the copy is made in"
fi

# The first version of alerting.sh appended the hook at the end, below
# pam_env. A box it ran on gets the line moved, not a second one.
new_install
for file in sshd sudo sudo-i; do
  printf '%s\n' '# The login and sudo push (#3732), written by alerting.sh.' "${OLD_PAM_LINE}" >> "${ROOT}/etc/pam.d/${file}"
done
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a hook appended below pam_env is moved" yes
problems=""
for file in sshd sudo sudo-i; do
  [ "$(first_session "${ROOT}/etc/pam.d/${file}")" = "${PAM_LINE}" ] || problems="${problems} first-${file}"
  [ "$(grep -cxF "${PAM_LINE}" "${ROOT}/etc/pam.d/${file}")" = 1 ] || problems="${problems} once-${file}"
  [ "$(grep -c 'login-push' "${ROOT}/etc/pam.d/${file}")" = 1 ] || problems="${problems} old-line-left-${file}"
  [ "$(grep -c '^# The login and sudo push' "${ROOT}/etc/pam.d/${file}")" = 1 ] || problems="${problems} note-${file}"
done
grep -q '(changed)' <<< "$(grep 'hooked into PAM' <<< "${out}")" || problems="${problems} not-changed"
if [ -z "${problems}" ]; then
  ok "alerting: the moved hook is first, once, with one note"
else
  out="${problems}"
  bad "alerting: the moved hook is first, once, with one note"
fi
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a run after the move changes nothing" no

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
install_expect "alerting: an empty topic file is a FAIL" yes "ntfy and healthchecks URLs in root-only files" "a test push taken by ntfy" \
  "${TOPIC_STEP}"
no_topic "alerting: with no topic of the box's to compare with, the instance is given none"
if [ "$(calls)" = 0 ]; then
  ok "alerting: with no topic, nothing is sent"
else
  bad "alerting: with no topic, nothing is sent"
fi

new_install
: > "${F}/curl-fails-4"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a test push refused over IPv4 and taken over IPv6 is a PASS" yes

new_install
: > "${F}/curl-fails"
run bash "${DEPLOY}/alerting.sh"
install_expect "alerting: a test push refused over both is a FAIL" yes "a test push taken by ntfy"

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
