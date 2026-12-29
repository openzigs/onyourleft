#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# login-push.sh -- an ntfy push on every SSH login and every sudo (#3732,
# epic #3507). pam_exec runs it from the session stacks of sshd and sudo,
# which alerting.sh hooks it into:
#
#   session optional pam_exec.so quiet seteuid type=open_session /usr/local/lib/onyourleft/login-push.sh
#
# `optional`: whatever this does, the login or the sudo goes on. A push the
# owner did not expect is the alert; there is nothing to block here.
#
# ⚠️ THE MESSAGE IS GENERIC. pam_exec hands this script the user (PAM_USER),
# the client's address (PAM_RHOST), the terminal and the command line's
# environment; it reads none of them. It reads PAM_TYPE and PAM_SERVICE only,
# and pushes one of two fixed sentences: no username, address, hostname or
# command reaches ntfy, whose topic is a third party's server.
#
# ⚠️ IT RUNS AS ROOT IN AN ENVIRONMENT IT DOES NOT OWN. pam_exec gives it the
# PAM environment, and Ubuntu's sshd stack has `pam_env.so user_readenv=1`,
# which loads the logging-in user's ~/.pam_environment into it. So:
#
#   - alerting.sh puts the hook FIRST in each session stack, above pam_env,
#     and with `type=open_session`, so it runs only at session open and
#     before pam_env has run (at session close the environment is full).
#     That is the only thing that keeps out LD_PRELOAD and the like, which
#     act before the first line of any script; check.sh fails a stack where
#     the line is not so, and login-push.drill.sh tries it on Ubuntu 24.04.
#   - `#!/bin/sh` (dash), never bash: bash sources $BASH_ENV before line 1.
#     dash reads $ENV only when interactive.
#   - PAM_TYPE and PAM_SERVICE are the only variables it reads. PATH and IFS
#     are set here, the topic file's path is a constant, the file is read
#     with a builtin, and curl runs under `env -i` with `-q` (no .curlrc, no
#     proxy, no CA bundle, no HOME from the environment).
#   - There is no test seam. alerting.test.sh builds its own copy with PATH
#     and the topic file's path swapped; the copy alerting.sh installs is
#     this file as it is.
#
# The topic URL is the first line of /etc/onyourleft/ntfy-url, root's and
# mode 0600 (sshd and sudo run their session stacks as root). Missing or not
# https: no push, and nothing printed. curl's own errors go nowhere: they name
# the host and the address it dialled. A slow ntfy holds the login up for at
# most five seconds: three over IPv4, then, only if that failed, two over IPv6.
# IPv4 first, because ntfy.sh's free quota over IPv6 is shared with a
# provider's other customers (#5070; vps_ntfy_push in lib.sh says why).

PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
IFS="$(printf ' \t\nx')"
IFS="${IFS%x}"
NTFY_URL_FILE=/etc/onyourleft/ntfy-url

set -u

case "${PAM_TYPE:-}" in open_session) ;; *) exit 0 ;; esac
case "${PAM_SERVICE:-}" in
  sshd) message='An SSH session opened on the box.' ;;
  sudo | sudo-i) message='sudo ran on the box.' ;;
  *) exit 0 ;;
esac

url=''
{ IFS= read -r url < "${NTFY_URL_FILE}"; } 2> /dev/null || :
cr="$(printf '\r')"
url="${url%"${cr}"}"
case "${url}" in https://?*) ;; *) exit 0 ;; esac

set -- -fsS --proto '=https' --tlsv1.2 -o /dev/null \
  -H 'Title: On Your Left: a login' -H 'Priority: high' -H 'Tags: warning' \
  --data-raw "${message}" "${url}"
/usr/bin/env -i PATH="${PATH}" curl -q -4 --max-time 3 "$@" > /dev/null 2>&1 && exit 0
/usr/bin/env -i PATH="${PATH}" curl -q -6 --max-time 2 "$@" > /dev/null 2>&1
exit 0
