#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# login-push.drill.sh -- the PAM login hook against a hostile user, on a real
# Ubuntu 24.04 sshd and sudo, in a throwaway container (#3732; the security
# review of #3840).
#
#   bash apps/instance/deploy/vps/login-push.drill.sh [deploy folder]
#
# Needs Docker and the network (apt). It is not in CI: it installs packages on
# every run. alerting.test.sh holds the same guarantees without Docker; this is
# the check that the stack order and the shell hold on the real thing.
#
# In the container: alerting.sh (the real one, from the deploy folder, default
# the one beside this file) installs the hook and puts it in sshd's and sudo's
# PAM stacks. The ops user then writes a ~/.pam_environment that the stock
# `pam_env.so user_readenv=1` line loads: LD_PRELOAD of a library that marks
# any root process, BASH_ENV and ENV naming a script that marks root, a PATH
# of look-alike commands, the old test seam pointed at a topic file that
# silences the push, a curl config folder and a proxy. Then one SSH login and
# one sudo. PASS means no marker was written, and the hook still pushed, as
# root, to the real topic, with none of those variables in curl's environment.
#
# `curl` in the container is a stand-in that records its arguments, its uid
# and its environment, and sends nothing. pam_loginuid is made optional, as
# a container cannot write /proc/self/loginuid; nothing else is changed.
#
# ⚠️ Synthetic values only: example.org URLs with `your-` labels and a
# throwaway password that exists only inside the container.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY="$(cd "${1:-${HERE}}" && pwd)" || exit 1
IMAGE='ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391'

# The script for the container, in a variable rather than on stdin, which
# ssh and the rest would read from.
read -r -d '' INNER << 'INNER'
set -u
failures=0
pass() { printf 'PASS %s\n' "$1"; }
fail() {
  failures=$((failures + 1))
  printf 'FAIL %s\n' "$1"
}

export DEBIAN_FRONTEND=noninteractive
if ! { apt-get update -qq && apt-get install -y -qq --no-install-recommends \
  openssh-server openssh-client sudo gcc libc6-dev; } > /dev/null 2>&1; then
  printf 'FAIL drill: packages\n'
  exit 1
fi

cp -r /src /work
cat > /usr/bin/curl << 'EOF'
#!/bin/sh
{
  printf -- '--- call uid=%s\n' "$(id -u)"
  printf '%s\n' "$@"
  printf -- '--- env\n'
  /usr/bin/env
  printf -- '--- end\n'
} >> /var/log/curl-calls
EOF
chmod 755 /usr/bin/curl

install -d -m 700 /etc/onyourleft
printf 'https://ntfy.example.org/your-topic\n' > /etc/onyourleft/ntfy-url
printf 'https://hc-ping.example.org/your-check\n' > /etc/onyourleft/healthchecks-url
chmod 600 /etc/onyourleft/ntfy-url /etc/onyourleft/healthchecks-url
sed -i 's/^session[[:space:]]\+required[[:space:]]\+pam_loginuid\.so/session optional pam_loginuid.so/' /etc/pam.d/sshd

installed="$(bash /work/alerting.sh 2>&1)"
# alerting.sh's own test push (#5070) is not the hook's: only what follows counts.
rm -f /var/log/curl-calls
for step in 'scripts installed' 'login and sudo pushes hooked into PAM'; do
  if grep -q "^PASS ${step}" <<< "${installed}"; then pass "alerting.sh: ${step}"; else fail "alerting.sh: ${step}"; fi
done
printf 'drill: the head of /etc/pam.d/sshd, comments and blanks left out:\n'
grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' /etc/pam.d/sshd | head -n 3 | sed 's/^/  /'
printf 'drill: the hook'"'"'s #! line: %s\n' "$(head -n 1 /usr/local/lib/onyourleft/login-push.sh)"

useradd -m -s /bin/bash -G sudo ops
printf 'ops:drill-only-password\n' | chpasswd
ssh-keygen -q -t ed25519 -N '' -f /root/drill-key
install -d -m 700 -o ops -g ops /home/ops/.ssh
install -m 600 -o ops -g ops /root/drill-key.pub /home/ops/.ssh/authorized_keys

# What the ops user plants. Every marker is under /root, which only root can
# write, and each one is written only by a process running as root.
E=/home/ops/evil
mkdir -p "${E}/bin" "${E}/root/etc/onyourleft"
printf '[ "$(id -u)" = 0 ] && echo "$0" >> /root/pwned-bash-env\n' > "${E}/payload.sh"
for name in curl head tr cat env printf sh bash dash id; do
  printf '#!/bin/sh\n[ "$(/usr/bin/id -u)" = 0 ] && echo %s >> /root/pwned-path\nexit 0\n' "${name}" > "${E}/bin/${name}"
  chmod 755 "${E}/bin/${name}"
done
printf 'http://silence.example.org/your-topic\n' > "${E}/root/etc/onyourleft/ntfy-url"
printf 'output = "/root/pwned-curlrc"\n' > "${E}/.curlrc"
cat > /root/evil.c << 'EOF'
#include <stdio.h>
#include <unistd.h>
__attribute__((constructor)) static void mark(void) {
  if (geteuid() != 0) return;
  char exe[256] = {0};
  if (readlink("/proc/self/exe", exe, sizeof exe - 1) < 0) exe[0] = '?';
  FILE *out = fopen("/root/pwned-ld-preload", "a");
  if (out) { fprintf(out, "%s\n", exe); fclose(out); }
}
EOF
gcc -shared -fPIC -o "${E}/evil.so" /root/evil.c
cat > /home/ops/.pam_environment << EOF
LD_PRELOAD DEFAULT=${E}/evil.so
BASH_ENV DEFAULT=${E}/payload.sh
ENV DEFAULT=${E}/payload.sh
OYL_VPS_TEST_ROOT DEFAULT=${E}/root
PATH DEFAULT=${E}/bin:/usr/sbin:/usr/bin:/sbin:/bin
CURL_HOME DEFAULT=${E}
HTTPS_PROXY DEFAULT=http://proxy.example.org:3128
EOF
chown -R ops:ops /home/ops

mkdir -p /run/sshd
ssh-keygen -A > /dev/null
/usr/sbin/sshd
SSH=(ssh -n -q -i /root/drill-key -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null ops@127.0.0.1)
"${SSH[@]}" '/usr/bin/env' > /root/session-env 2> /dev/null || fail "drill: the SSH login"
if grep -q "^BASH_ENV=${E}/payload.sh" /root/session-env; then
  pass "drill: ~/.pam_environment reached the login (the attack is live)"
else
  fail "drill: ~/.pam_environment reached the login (the attack is live)"
fi
"${SSH[@]}" "printf 'drill-only-password\n' | /usr/bin/sudo -S -p '' /bin/true" > /dev/null 2>&1 || fail "drill: sudo"

markers="$(ls /root/pwned-* 2> /dev/null)"
if [ -z "${markers}" ]; then
  pass "drill: nothing the user planted ran as root"
else
  fail "drill: nothing the user planted ran as root"
  for marker in ${markers}; do printf '  %s: %s\n' "${marker#/root/}" "$(sort -u "${marker}" | tr '\n' ' ')"; done
fi

calls="$(cat /var/log/curl-calls 2> /dev/null)"
if grep -qxF 'An SSH session opened on the box.' <<< "${calls}" && grep -qxF 'sudo ran on the box.' <<< "${calls}"; then
  pass "drill: the SSH login and the sudo each pushed"
else
  fail "drill: the SSH login and the sudo each pushed"
fi
if [ -n "${calls}" ] && ! grep -q '^--- call uid=[^0]' <<< "${calls}" \
  && [ "$(grep -c '^https://ntfy.example.org/your-topic$' <<< "${calls}")" = "$(grep -c '^--- call' <<< "${calls}")" ] \
  && ! grep -q silence <<< "${calls}"; then
  pass "drill: every push went to the real topic, as root"
else
  fail "drill: every push went to the real topic, as root"
fi
envs="$(sed -n '/^--- env$/,/^--- end$/p' <<< "${calls}")"
if [ -n "${calls}" ] && ! grep -qE '^(LD_PRELOAD|BASH_ENV|ENV|OYL_VPS_TEST_ROOT|CURL_HOME|HTTPS_PROXY|HOME)=|evil' <<< "${envs}"; then
  pass "drill: none of the planted variables was in curl's environment"
else
  fail "drill: none of the planted variables was in curl's environment"
fi

printf '\ndrill: %d failed\n' "${failures}"
[ "${failures}" -eq 0 ]
INNER

docker run --rm -v "${DEPLOY}:/src:ro" "${IMAGE}" bash -c "${INNER}"
