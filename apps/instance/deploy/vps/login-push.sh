#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# login-push.sh -- an ntfy push on every SSH login and every sudo (#3732,
# epic #3507). pam_exec runs it from the session stacks of sshd and sudo,
# which alerting.sh hooks it into:
#
#   session optional pam_exec.so quiet /usr/local/lib/onyourleft/login-push.sh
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
# The topic URL is the first line of /etc/onyourleft/ntfy-url, root's and
# mode 0600 (sshd and sudo run their session stacks as root). Missing or not
# https: no push, and nothing printed. curl's own errors go nowhere: they name
# the host and the address it dialled. A slow ntfy holds the login up for at
# most five seconds.
#
# OYL_VPS_TEST_ROOT is for the suite (alerting.test.sh): a folder standing in
# for `/`.

set -u

R="${OYL_VPS_TEST_ROOT:-}"
NTFY_URL_FILE="${R}/etc/onyourleft/ntfy-url"

case "${PAM_TYPE:-}" in open_session) ;; *) exit 0 ;; esac
case "${PAM_SERVICE:-}" in
  sshd) message='An SSH session opened on the box.' ;;
  sudo | sudo-i) message='sudo ran on the box.' ;;
  *) exit 0 ;;
esac

url="$(head -n 1 "${NTFY_URL_FILE}" 2> /dev/null | tr -d '\r')"
case "${url}" in https://?*) ;; *) exit 0 ;; esac

curl -fsS --proto '=https' --tlsv1.2 --max-time 5 -o /dev/null \
  -H 'Title: On Your Left: a login' -H 'Priority: high' -H 'Tags: warning' \
  --data-raw "${message}" "${url}" > /dev/null 2>&1
exit 0
