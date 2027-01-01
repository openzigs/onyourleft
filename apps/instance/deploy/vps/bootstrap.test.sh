#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for bootstrap.sh beside this file (#3728).
#
# Each case runs the real bootstrap.sh against a fake box: a directory standing
# in for `/` (OYL_VPS_TEST_ROOT) and fakes first on PATH for every command it
# runs (`apt-get`, `systemctl`, `ufw`, `tailscale`, `loginctl`, `gpg`, ...).
# The fakes keep the box's state in files, as the real commands do: ufw writes
# its policy and logging level into /etc/default/ufw and /etc/ufw/ufw.conf
# under the fake root, and the rest keep theirs in ${tmp}/state. Every command
# that changes something also appends a line to ${tmp}/state/actions.
#
# The fake ufw keeps each rule as it was added, and prints it back through
# ${S}/ufw-wording, a sed script that is empty unless a case wants ufw to word
# a rule its own way (a comment, another release's syntax), as a real ufw
# may. Adding a rule that is already there is skipped, and deleting matches a
# rule however it is worded, as the real one does. `ufw status verbose` is
# built from the same rules; ${S}/ufw-status-drop, when it holds a pattern,
# leaves matching lines out (a rule ufw has but has not loaded).
#
# The fake box can have an OLD SSHD, as a stock Ubuntu 24.04 image did (#5069):
# ${S}/old-sshd holds the pid of a real process of the suite's, which `ss`
# shows listening on port 22 while it lives (as sshd, or as the name in
# ${S}/old-sshd-name), and while it does no unit can bind the port and nobody
# gets a host key. systemctl ends it when it stops ssh.service, but only while
# ssh.service reads as active: ${S}/alias-loses-sshd makes `enable
# ssh.service` lose that state, as the real one can.
#
# The login records are binary, as on a box: fixed-width records padded with
# NUL bytes (utmp_record, lastlog_record below).
#
# The idempotence case is "against a recorded first run": after a first run
# every file is dated in the year 2000 and the action log is recorded; a second
# run must leave no file newer, add no file and log no action.
#
# ⚠️ Synthetic values only: RFC 5737 / RFC 3849 addresses and example.org. The
# tailnet's IPv4 addresses are built from their octets when the suite runs,
# because that range has no documentation block. The signing keys are stand-in
# files that the fake `gpg` reads a fingerprint from; the fingerprints in them
# are the vendors' real, public ones, written here a second time on purpose, so
# that changing one digit of a constant in bootstrap.sh turns this suite red.
#
# Run: bash apps/instance/deploy/vps/bootstrap.test.sh

# `check` takes its condition as a single-quoted string and evals it later, so
# the variables in it are meant not to expand where it is written (SC2016), and
# the ones only those strings read look unused (SC2034).
# shellcheck disable=SC2016,SC2034

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BOOTSTRAP="${HERE}/bootstrap.sh"

DOCKER_FPR='9DC858229FC7DD38854AE2D88D81803C0EBFCD88'
TAILSCALE_FPR='2596A99EAAB33821893C0A79458CA832957F5868'
TS4="$(printf '%d.%d.%d.%d' 100 64 0 7)"
TS6='fd7a:115c:a1e0::7'
WANT_RULES=$'allow 80/tcp\nallow 443/tcp\nallow in on tailscale0 to any port 22 proto tcp'

pass=0
fail=0
tmp=""
out=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
trap 'end_stand_ins 2> /dev/null; cleanup' EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}
check() {
  if eval "$2"; then ok "$1"; else bad "$1"; fi
}

write_fakes() {
  mkdir -p "${tmp}/bin"
  cat > "${tmp}/bin/fake" << 'FAKE'
#!/usr/bin/env bash
S="${OYL_FAKE_STATE}"
R="${OYL_VPS_TEST_ROOT}"
# A fake's own name is ${0##*/}, not `basename`: bootstrap.sh runs a fake at
# nearly every step, and that was a process or two each time (#4786).
log() { printf '%s %s\n' "${0##*/}" "$*" >> "${S}/actions"; }
last() { local a; for a in "$@"; do :; done; printf '%s' "${a}"; }
unit_field() { awk -v u="$1" -v f="$2" '$1 == u { print $f }' "${S}/units"; }
unit_set() {
  # A unit the box does not have yet (one bootstrap.sh writes) is added.
  awk -v u="$1" -v e="$2" -v a="$3" '$1 == u { if (e != "") $2 = e; if (a != "") $3 = a; seen = 1 } { print }
    END { if (!seen) print u, (e != "" ? e : "disabled"), (a != "" ? a : "inactive") }' \
    "${S}/units" > "${S}/units.new"
  mv "${S}/units.new" "${S}/units"
}
setting() { sed "s|^$2=.*|$2=$3|" "${R}$1" > "${R}$1.new" && mv "${R}$1.new" "${R}$1"; }
# cap_count: after each change to a family's chain, how many rules of the cap
# it holds, a line a change in ${S}/<family>-cap-counts (#4157): a 0 there is
# a moment the family had no cap.
# (grep -c exits 1 when it counts none: the change itself still worked.)
cap_count() { grep -c -- '--comment onyourleft-connection-cap' "${f}" >> "${S}/${0##*/}-cap-counts" || :; }
old_sshd() { [ -e "${S}/old-sshd" ] && kill -0 "$(cat "${S}/old-sshd")" 2> /dev/null; }
case "${0##*/}" in
  id)
    case "$1" in
      -u) printf '0\n' ;;
      -nG) printf '%s %s\n' "$2" "$(cat "${S}/groups")" ;;
    esac
    ;;
  getent) [ "$2" = ops ] && printf 'ops:x:1000:1000::/home/ops:/bin/bash\n' || exit 2 ;;
  dpkg) printf 'amd64\n' ;;
  dpkg-query) grep -qxF "$(last "$@")" "${S}/dpkg" && printf 'install ok installed' ;;
  apt-get)
    # What apt prints to stderr when a mirror is slow: its address.
    printf 'W: Failed to fetch http://mirror.example.org/  Could not connect to 192.0.2.80:80\n' >&2
    case " $* " in
      *' update '*) log update ;;
      *' install '*)
        log "$@"
        for a in "$@"; do
          case "${a}" in -* | install) ;; *) printf '%s\n' "${a}" >> "${S}/dpkg" ;; esac
        done
        ;;
    esac
    ;;
  curl)
    printf 'curl: (28) Failed to connect to 192.0.2.81 port 443 after 3000 ms\n' >&2
    url="" dest=""
    while [ $# -gt 0 ]; do
      case "$1" in
        -o) dest="$2"; shift 2 ;;
        --proto | --tlsv1.2) [ "$1" = --proto ] && shift; shift ;;
        -*) shift ;;
        *) url="$1"; shift ;;
      esac
    done
    case "${url}" in
      https://download.docker.com/linux/ubuntu/gpg) cp "${S}/keys/docker" "${dest}" ;;
      https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg) cp "${S}/keys/tailscale" "${dest}" ;;
      *) exit 22 ;;
    esac
    ;;
  gpg)
    while read -r kind fpr; do
      case "${kind}" in
        KEY) printf 'pub:-:4096:1:0000000000000000:1487788586:::-:::scESC:\nfpr:::::::::%s:\n' "${fpr}" ;;
        SUB) printf 'sub:-:4096:1:0000000000000000:1487788586::::::e:\nfpr:::::::::%s:\n' "${fpr}" ;;
      esac
    done < "$(last "$@")"
    ;;
  systemctl)
    case "$1" in
      is-enabled) e="$(unit_field "$2" 2)"; printf '%s\n' "${e:-not-found}"; [ "${e}" = enabled ] ;;
      is-active) a="$(unit_field "$2" 3)"; printf '%s\n' "${a:-inactive}"; [ "${a}" = active ] ;;
      list-unit-files) e="$(unit_field "$3" 2)"; [ -z "${e}" ] || printf '%s %s\n' "$3" "${e}" ;;
      enable)
        log "$@"
        # ${S}/<unit>-no-<verb>: that verb fails for that unit (#5069).
        [ -e "${S}/$2-no-enable" ] && exit 1
        # ${S}/hup-on-enable: the session that runs bootstrap.sh drops here.
        [ "$2" = ssh.service ] && [ -e "${S}/hup-on-enable" ] && kill -HUP "${PPID}"
        if [ "$2" = --now ]; then unit_set "$3" enabled active; else unit_set "$2" enabled ""; fi
        [ "$2" = ssh.service ] && [ -e "${S}/alias-loses-sshd" ] && unit_set ssh.service "" inactive
        true
        ;;
      disable)
        log "$@"
        if [ "$2" = --now ]; then
          unit_set "$3" disabled inactive
          [ ! -e "${S}/$3-no-disable" ]
        else
          unit_set "$2" disabled ""
        fi
        ;;
      stop)
        log "$@"
        if [ "$2" = ssh.service ] && [ "$(unit_field "$2" 3)" = active ] && old_sshd; then
          kill "$(cat "${S}/old-sshd")"
        fi
        unit_set "$2" "" inactive
        ;;
      start)
        log "$@"
        # ${S}/hup-on-start: or here.
        [ -e "${S}/hup-on-start" ] && kill -HUP "${PPID}"
        case "$2" in ssh.*) old_sshd && exit 1 ;; esac
        [ -e "${S}/$2-no-start" ] && exit 1
        unit_set "$2" "" active
        ;;
      restart | daemon-reload)
        log "$@"
        # The connection cap's unit runs the script bootstrap.sh wrote, with
        # the fake iptables below (#3814). ${S}/cap-unit-noop: the unit
        # reports success and runs nothing.
        if [ "$1" = restart ] && [ "$2" = onyourleft-connection-cap.service ]; then
          if [ ! -e "${S}/cap-unit-noop" ]; then
            sh "${R}/usr/local/sbin/onyourleft-connection-cap" || exit 1
          fi
          unit_set "$2" "" active
        fi
        ;;
    esac
    ;;
  iptables | ip6tables)
    # Each family's DOCKER-USER chain, kept as `-S` prints it.
    f="${S}/${0##*/}"
    [ -e "${S}/${0##*/}-broken" ] && exit 1
    case "$1" in
      -S) cat "${f}" ;;
      -I)
        # -I DOCKER-USER <position> <rule>: the rule goes in at that position
        # (line 1 is the chain's -N). With ${S}/<family>-loses-inserts the
        # command reports success and the rule is not there (#3850).
        n="$3"
        shift 3
        log "${0##*/}" -I "${n}" "$@"
        [ -e "${S}/${0##*/}-loses-inserts" ] && exit 0
        # ${S}/<family>-fails-insert: the first -I fails, the rest work (#3873).
        if [ -e "${S}/${0##*/}-fails-insert" ]; then
          rm "${S}/${0##*/}-fails-insert"
          exit 1
        fi
        # ${S}/<family>-fails-insert-always: every -I at the position the file
        # holds fails, on every run (#4157).
        f_at="${S}/${0##*/}-fails-insert-always"
        [ -e "${f_at}" ] && [ "$(cat "${f_at}")" = "${n}" ] && exit 1
        # ${S}/<family>-rewords-inserts: the kernel prints the rule back with
        # another last word, so it never reads back as the wanted one.
        r="-A DOCKER-USER $*"
        [ -e "${S}/${0##*/}-rewords-inserts" ] && r="${r% *} other"
        { head -n "${n}" "${f}"; printf '%s\n' "${r}"; tail -n +"$((n + 1))" "${f}"; } > "${f}.new" && mv "${f}.new" "${f}"
        cap_count
        ;;
      -D)
        shift 2
        log "${0##*/}" -D "$@"
        # ${S}/<family>-fails-delete: the first -D fails, the rest work (#3873).
        if [ -e "${S}/${0##*/}-fails-delete" ]; then
          rm "${S}/${0##*/}-fails-delete"
          exit 1
        fi
        # ${S}/<family>-fails-delete-always: every -D fails (#4157).
        [ -e "${S}/${0##*/}-fails-delete-always" ] && exit 1
        # ${S}/<family>-loses-deletes: -D reports success and deletes nothing.
        [ -e "${S}/${0##*/}-loses-deletes" ] && exit 0
        # As the real one does: -D DOCKER-USER <number> deletes that rule
        # (line 1 is the chain's -N), and -D DOCKER-USER <rule> the first
        # rule that matches it; neither there is an error.
        case "$*" in
          *[!0-9]*) n="$(grep -nxF -- "-A DOCKER-USER $*" "${f}" | head -n 1 | cut -d: -f1)" ;;
          *) n="$(($1 + 1))" ;;
        esac
        [ -n "${n}" ] && [ "${n}" -gt 1 ] && [ "${n}" -le "$(wc -l < "${f}")" ] || exit 1
        sed "${n}d" "${f}" > "${f}.new" && mv "${f}.new" "${f}"
        cap_count
        ;;
    esac
    ;;
  # sshd -t and -T refuse to run without its privilege separation directory
  # (#5069). -T prints the addresses it reads from the whole configuration: the
  # drop-in's and those of ${S}/sshd-listen, which stands for another file's
  # ListenAddress lines; every address when neither names one (#5090).
  sshd)
    [ ! -e "${S}/sshd-invalid" ] && [ -d "${R}/run/sshd" ] || exit 255
    [ "$1" = -T ] || exit 0
    [ ! -e "${S}/sshd-says-nothing" ] || exit 0
    printf 'port 22\n'
    {
      cat "${S}/sshd-listen"
      sed -n 's/^ListenAddress //p' "${R}/etc/ssh/sshd_config.d/10-onyourleft.conf"
    } 2> /dev/null | awk '
      { print "listenaddress " (/:.*:/ && !/^\[/ ? "[" $0 "]:22" : (/:[0-9]+$/ ? $0 : $0 ":22")) }
      END { if (!NR) print "listenaddress 0.0.0.0:22\nlistenaddress [::]:22" }'
    ;;
  # ${S}/clock, when a case makes it: the seconds, which each ssh-keyscan of a
  # silent sshd (${S}/keyscan-silent) moves on by its -T.
  date) if [ -e "${S}/clock" ] && [ "$*" = +%s ]; then cat "${S}/clock"; else exec /bin/date "$@"; fi ;;
  # A host key from whatever unit runs, unless the old sshd holds the port.
  # ${S}/no-key-from: a unit or an address that never gives one.
  # ${S}/banner-only-from: a unit whose sshd greets, then hangs up. As a newer
  # OpenSSH's, the greeting is a comment on stdout, with or without a key.
  # ${S}/keyscan-drops: how many tries sshd turns away first.
  # ${S}/keyscan-asked, when a case makes it: each address asked, a line a try.
  ssh-keyscan)
    [ -e "${S}/keyscan-asked" ] && printf '%s\n' "$(last "$@")" >> "${S}/keyscan-asked"
    old_sshd && exit 1
    if [ -e "${S}/keyscan-silent" ]; then
      printf '%s\n' "$(($(cat "${S}/clock") + $2))" > "${S}/clock"
      exit 1
    fi
    drops="$(cat "${S}/keyscan-drops" 2> /dev/null || printf 0)"
    if [ "${drops}" -gt 0 ]; then
      printf '%s\n' "$((drops - 1))" > "${S}/keyscan-drops"
      exit 1
    fi
    unit=''
    for u in ssh.socket ssh.service; do [ "$(unit_field "${u}" 3)" = active ] && unit="${u}"; done
    [ -n "${unit}" ] || exit 1
    grep -qxF -e "${unit}" -e "$(last "$@")" "${S}/no-key-from" 2> /dev/null && exit 1
    printf '# %s:22 SSH-2.0-OpenSSH_10.3\n' "$(last "$@")"
    grep -qxF -e "${unit}" "${S}/banner-only-from" 2> /dev/null && exit 0
    printf '%s ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample\n' "$(last "$@")"
    ;;
  sleep) ;;
  # `ssh -Q kex`: the key exchanges this OpenSSH knows (#3902).
  # ${S}/no-ssh: no ssh client on the box (#3919), as the shell answers one.
  ssh)
    if [ -e "${S}/no-ssh" ]; then
      printf 'ssh: command not found\n' >&2
      exit 127
    fi
    [ "$1" = -Q ] && [ "$2" = kex ] && cat "${S}/ssh-kex"
    ;;
  tailscale)
    case "$*" in
      'ip -4') cat "${S}/ip4" ;;
      'ip -6') cat "${S}/ip6" ;;
      'debug prefs') printf '{\n  "RunSSH": %s\n}\n' "$(cat "${S}/ssh")" ;;
      'set --ssh=false') log "$@"; printf 'false\n' > "${S}/ssh" ;;
    esac
    ;;
  loginctl)
    case "$1" in
      list-sessions) for f in "${S}"/sessions/*; do [ -f "${f}" ] && printf '%s 1000 ops - pts/0\n' "${f##*/}"; done ;;
      show-session) cat "${S}/sessions/$2" ;;
    esac
    ;;
  passwd) printf '%s %s 12/04/2026 0 99999 7 -1\n' "$2" "$(cat "${S}/passwd")" ;;
  swapon) cat "${S}/swaps" ;;
  swapoff) log "$@"; printf 'swapoff: /swap.img: 192.0.2.82\n' >&2; : > "${S}/swaps" ;;
  sysctl)
    case "$1" in
      -n) cat "${S}/sysctl-$2" ;;
      --system)
        log "$@"
        printf '|/bin/false\n' > "${S}/sysctl-kernel.core_pattern"
        printf '0\n' > "${S}/sysctl-fs.suid_dumpable"
        ;;
    esac
    ;;
  journalctl)
    case "$1" in
      --rotate) log "$@" ;;
      --vacuum-time=*) log "$@"; [ -e "${S}/journal-keeps" ] || : > "${S}/journal" ;;
      *) cat "${S}/journal" ;;
    esac
    ;;
  ufw)
    [ "$1" = --force ] && shift
    worded() { printf '%s\n' "$1" | sed -f "${S}/ufw-wording"; }
    # same <stored rule> <rule as given>: the same rule, however worded.
    same() {
      local w
      w="$(worded "$1")"
      [ "$1" = "${2%% comment *}" ] || [ "${w%% comment *}" = "${2%% comment *}" ]
    }
    case "$1" in
      show)
        printf "Added user rules (see 'ufw status' for running firewall):\n"
        if [ -s "${S}/ufw-rules" ]; then
          while IFS= read -r r; do printf 'ufw %s\n' "$(worded "${r}")"; done < "${S}/ufw-rules"
        else
          printf '(None)\n'
        fi
        ;;
      status)
        if grep -qx ENABLED=yes "${R}/etc/ufw/ufw.conf"; then
          printf 'Status: active\nLogging: off\nDefault: deny (incoming), allow (outgoing), deny (routed)\nNew profiles: skip\n\n'
          printf 'To                         Action      From\n--                         ------      ----\n'
          {
            while IFS= read -r r; do
              case "${r}" in
                'allow in on tailscale0 to any port 22 proto tcp') to='22/tcp on tailscale0' ;;
                *) to="${r#allow }" ;;
              esac
              printf '%-25s  %-10s  %s\n' "${to}" 'ALLOW IN' Anywhere
            done < "${S}/ufw-rules"
            if grep -qx IPV6=yes "${R}/etc/default/ufw"; then
              while IFS= read -r r; do
                case "${r}" in
                  'allow in on tailscale0 to any port 22 proto tcp') to='22/tcp (v6) on tailscale0' ;;
                  *) to="${r#allow } (v6)" ;;
                esac
                printf '%-25s  %-10s  %s\n' "${to}" 'ALLOW IN' 'Anywhere (v6)'
              done < "${S}/ufw-rules"
            fi
          } | grep -vE "$(cat "${S}/ufw-status-drop" 2> /dev/null || printf '^$')" || true
        else
          printf 'Status: inactive\n'
        fi
        ;;
      default)
        # ${S}/term-on-ufw: somebody stops the run here, after the sshd step.
        [ -e "${S}/term-on-ufw" ] && kill -TERM "${PPID}"
        log "$@"
        setting /etc/default/ufw DEFAULT_INPUT_POLICY '"DROP"'
        ;;
      logging) log "$@"; setting /etc/ufw/ufw.conf LOGLEVEL "$2" ;;
      enable) log "$@"; setting /etc/ufw/ufw.conf ENABLED yes ;;
      delete)
        shift
        log delete "$@"
        while IFS= read -r r; do same "${r}" "$*" || printf '%s\n' "${r}"; done < "${S}/ufw-rules" > "${S}/ufw-rules.new"
        mv "${S}/ufw-rules.new" "${S}/ufw-rules"
        ;;
      allow | deny | limit)
        while IFS= read -r r; do same "${r}" "$*" && exit 0; done < "${S}/ufw-rules"
        log "$@"
        printf '%s\n' "$*" >> "${S}/ufw-rules"
        ;;
    esac
    ;;
  # As sudo 1.9.15 lists a user's rules.
  sudo) [ "$*" = '-n -l -U ops' ] && cat "${S}/sudo-l" ;;
  ip) ;;
  ss)
    case "$1" in
      *l*)
        if old_sshd; then
          for a in 0.0.0.0 '[::]'; do
            printf 'LISTEN 0 4096 %s:22 %s:* users:(("%s",pid=%s,fd=3))\n' "${a}" "${a}" \
              "$(cat "${S}/old-sshd-name" 2> /dev/null || printf sshd)" "$(cat "${S}/old-sshd")"
          done
        fi
        ;;
      *) cat "${S}/tcp" ;;
    esac
    ;;
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in id getent dpkg dpkg-query apt-get curl gpg systemctl sshd ssh tailscale loginctl passwd \
    swapon swapoff sysctl journalctl ufw ip ss iptables ip6tables ssh-keyscan sleep date; do
    ln -s fake "${tmp}/bin/${name}"
  done
  ln -s fake "${tmp}/bin/sudo"
}

# session <id> <host> [user]: a remote login session, of the ops user unless
# another is named.
session() { printf 'Name=%s\nRemote=yes\nRemoteHost=%s\nState=active\n' "${3:-ops}" "$2" > "${S}/sessions/$1"; }

# pad <text> <width>: the text, then NUL bytes up to the width.
pad() {
  printf '%s' "$1"
  [ "$(($2 - ${#1}))" -le 0 ] || head -c "$(($2 - ${#1}))" /dev/zero
}
# utmp_record <line> <user> <host>: one wtmp/btmp record as glibc lays it out
# on x86-64 (384 bytes): type, pid, line[32], id[4], user[32], host[256],
# then exit status, session, time and address, all zero here.
utmp_record() {
  printf '\007\000\000\000\000\000\000\000'
  pad "$1" 32
  pad "$(printf '%s' "${1#pts/}" | cut -c 1-4)" 4
  pad "$2" 32
  pad "$3" 256
  head -c 52 /dev/zero
}
# lastlog_record <line> <host>: one lastlog record (292 bytes): time, line[32],
# host[256].
lastlog_record() {
  head -c 4 /dev/zero
  pad "$1" 32
  pad "$2" 256
}

new_box() {
  cleanup
  tmp="$(mktemp -d)"
  write_fakes
  ROOT="${tmp}/root"
  S="${tmp}/state"
  # The box has IPv6. The real list has a size of 0 and something in it, which
  # an ordinary file cannot have, so on Linux another file of the kernel's
  # stands for it. A Mac has none: there an ordinary file does.
  mkdir -p "${ROOT}/proc/net"
  if [ -r /proc/version ]; then
    ln -s /proc/version "${ROOT}/proc/net/if_inet6"
  else
    printf '00000000000000000000000000000001 01 80 10 80       lo\n' > "${ROOT}/proc/net/if_inet6"
  fi
  mkdir -p "${ROOT}/etc/default" "${ROOT}/etc/ufw" "${ROOT}/home/ops/.ssh" "${ROOT}/var/log" \
    "${S}/keys" "${S}/sessions"
  printf 'NAME="Ubuntu"\nID=ubuntu\nVERSION_CODENAME=noble\n' > "${ROOT}/etc/os-release"
  printf 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample ops@example.org\n' > "${ROOT}/home/ops/.ssh/authorized_keys"
  printf 'IPV6=yes\nDEFAULT_INPUT_POLICY="ACCEPT"\nDEFAULT_OUTPUT_POLICY="ACCEPT"\n' > "${ROOT}/etc/default/ufw"
  printf 'ENABLED=no\nLOGLEVEL=low\n' > "${ROOT}/etc/ufw/ufw.conf"
  printf 'LABEL=cloudimg-rootfs / ext4 discard,errors=remount-ro 0 1\n/swap.img none swap sw 0 0\n' > "${ROOT}/etc/fstab"
  printf 'Dec  4 20:00:00 box sshd[800]: Accepted publickey for ops from 203.0.113.9 port 40000 ssh2\n' \
    | tee "${ROOT}/var/log/auth.log" > "${ROOT}/var/log/auth.log.1"
  # A user name ending in a digit and a `pts/0` terminal: with the NULs
  # deleted rather than read as field ends, each glues a digit to the address.
  utmp_record pts/0 ops2 203.0.113.9 > "${ROOT}/var/log/wtmp"
  utmp_record ssh:notty rider7 203.0.113.9 > "${ROOT}/var/log/btmp"
  { head -c 292000 /dev/zero; lastlog_record pts/0 203.0.113.9; } > "${ROOT}/var/log/lastlog"
  printf 'sshd: Accepted publickey for ops from 203.0.113.9\n' > "${S}/journal"
  : > "${S}/actions"
  # Ubuntu 24.04's OpenSSH 9.6p1, as `ssh -Q kex` lists them (#3902).
  printf '%s\n' diffie-hellman-group1-sha1 diffie-hellman-group14-sha1 diffie-hellman-group14-sha256 \
    diffie-hellman-group16-sha512 diffie-hellman-group18-sha512 diffie-hellman-group-exchange-sha1 \
    diffie-hellman-group-exchange-sha256 ecdh-sha2-nistp256 ecdh-sha2-nistp384 ecdh-sha2-nistp521 \
    curve25519-sha256 curve25519-sha256@libssh.org sntrup761x25519-sha512@openssh.com > "${S}/ssh-kex"
  printf 'sudo\n' > "${S}/groups"
  printf 'ca-certificates\ncurl\ngnupg\n' > "${S}/dpkg"
  printf 'KEY %s\nSUB D3306A018370199E527AE7997EA0A9C3F273FCD8\n' "${DOCKER_FPR}" > "${S}/keys/docker"
  printf 'KEY %s\nSUB 2F625B3A774B946822EDDBEEB1547A3DDAAF03C6\n' "${TAILSCALE_FPR}" > "${S}/keys/tailscale"
  cat > "${S}/units" << 'EOF'
unattended-upgrades disabled inactive
docker enabled active
tailscaled enabled active
ssh.socket enabled active
ssh.service disabled active
ModemManager.service enabled active
multipathd.service enabled active
udisks2.service disabled inactive
EOF
  printf '%s\n' "${TS4}" > "${S}/ip4"
  printf '%s\n' "${TS6}" > "${S}/ip6"
  printf 'true\n' > "${S}/ssh"
  printf 'P\n' > "${S}/passwd"
  printf 'User ops may run the following commands on box:\n    (ALL : ALL) ALL\n' > "${S}/sudo-l"
  printf '/swap.img file 2G 0B -2\n' > "${S}/swaps"
  : > "${S}/ufw-rules"
  : > "${S}/ufw-wording"
  : > "${S}/tcp"
  printf '|/usr/share/apport/apport -p%%p\n' > "${S}/sysctl-kernel.core_pattern"
  printf '2\n' > "${S}/sysctl-fs.suid_dumpable"
  # The owner is logged in over the tailnet already.
  session 3 "${TS4}"
  # Docker's DOCKER-USER chain as current Docker leaves it: empty. (Docker
  # before 28 put a RETURN in it; a case below keeps one.)
  printf -- '-N DOCKER-USER\n' | tee "${S}/iptables" > "${S}/ip6tables"
}

# cap_rule <above> <mask>: one rule of the connection cap as `iptables -S`
# prints it (read from real iptables, #3850). Written here a second time, so
# that a changed word in lib.sh turns this suite red.
cap_rule() {
  printf -- '-A DOCKER-USER -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -m multiport --dports 80,443 -m conntrack --ctstate DNAT -m connlimit --connlimit-above %s --connlimit-mask %s --connlimit-saddr -m comment --comment onyourleft-connection-cap -j REJECT --reject-with tcp-reset\n' "$1" "$2"
}
# capped_chains <rules after the cap, the same in both families>: true when
# each family's chain is -N, then its cap rules in order, then those rules.
capped_chains() {
  [ "$(cat "${S}/iptables")" = "$(printf -- '-N DOCKER-USER\n'; cap_rule 256 32; printf '%s' "${1:-}")" ] \
    && [ "$(cat "${S}/ip6tables")" = "$(printf -- '-N DOCKER-USER\n'; cap_rule 256 64; cap_rule 1024 48; printf '%s' "${1:-}")" ]
}

run_bootstrap() {
  out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_STATE="${S}" OYL_VPS_TEST_ROOT="${ROOT}" OYL_VPS_OPS_USER=ops \
    OYL_VPS_PROOF_WAIT_SECONDS=0 bash "${BOOTSTRAP}" 2>&1)"
  code=$?
}

rules() { cat "${S}/ufw-rules"; }
# The fake apt-get, curl and swapoff write an address to stderr, as the real
# ones do on an error; the run's output is PASS/FAIL and `bootstrap:` lines.
pass_or_fail_only() { ! grep -vE '^(PASS|FAIL) |^bootstrap: ' <<< "${out}" > /dev/null; }
no_values() {
  local v
  for v in 203.0.113.9 192.0.2.80 192.0.2.81 192.0.2.82 "${TS4}" "${TS6}" fd7a:115c ops@example.org; do
    if grep -qF -- "${v}" <<< "${out}"; then return 1; fi
  done
}
sshd_dropin() { cat "${ROOT}/etc/ssh/sshd_config.d/10-onyourleft.conf" 2> /dev/null; }

# --- static: what the script must never contain ------------------------------

code_lines() { grep -vE '^[[:space:]]*#' "$1"; }
for f in "${HERE}"/*.sh; do
  out="$(grep -nE '\|[[:space:]]*(sudo[[:space:]]+)?(ba|z|da)?sh([[:space:]]|$)' "${f}")"
  check "static: nothing is piped into a shell in ${f##*/}" '[ -z "${out}" ]'
done
out="$(code_lines "${BOOTSTRAP}" | grep -nE '443/udp|443 proto udp|port 443 proto udp')"
check "static: no 443/udp rule (no HTTP/3 in the beta)" '[ -z "${out}" ]'
out="$(code_lines "${BOOTSTRAP}" | grep -nE 'logging (on|low|medium|high|full)')"
check "static: ufw logging is never turned on" '[ -z "${out}" ]'
out="$(code_lines "${BOOTSTRAP}" | grep -cF 'ufw logging off')"
check "static: ufw logging is turned off" '[ "${out}" -ge 1 ]'
out="$(code_lines "${BOOTSTRAP}" | grep -E '^UFW_RULES=')"
check "static: the kept rules allow 22 only on tailscale0" \
  '[ "${out}" = "UFW_RULES=(\"allow 80/tcp\" \"allow 443/tcp\" \"allow in on tailscale0 to any port 22 proto tcp\")" ]'
out="$(code_lines "${BOOTSTRAP}" | grep -E "^(DOCKER|TAILSCALE)_KEY_FINGERPRINT=")"
check "static: both signing keys are pinned to their published fingerprints" \
  "[ \"\${out}\" = \"DOCKER_KEY_FINGERPRINT='${DOCKER_FPR}'
TAILSCALE_KEY_FINGERPRINT='${TAILSCALE_FPR}'\" ]"

# --- a first run on a fresh box ----------------------------------------------

new_box
run_bootstrap
check "first run: exits 0" '[ "${code}" -eq 0 ]'
check "first run: prints PASS/FAIL lines only, and no address or tailnet value" 'pass_or_fail_only && no_values'
check "first run: no FAIL" '! grep -q "^FAIL" <<< "${out}"'
check "first run: ufw keeps exactly 80/tcp, 443/tcp and 22 on tailscale0" '[ "$(rules)" = "${WANT_RULES}" ]'
check "first run: ufw logging off, default deny, enabled" \
  'grep -qx LOGLEVEL=off "${ROOT}/etc/ufw/ufw.conf" && grep -qx ENABLED=yes "${ROOT}/etc/ufw/ufw.conf" && grep -qx "DEFAULT_INPUT_POLICY=\"DROP\"" "${ROOT}/etc/default/ufw"'
check "first run: public 22 was allowed before ufw was enabled" \
  '[ "$(grep -n "^ufw allow 22/tcp" "${S}/actions" | cut -d: -f1)" -lt "$(grep -n "^ufw enable" "${S}/actions" | cut -d: -f1)" ]'
check "first run: public 22 was closed again" 'grep -q "^ufw delete allow 22/tcp" "${S}/actions"'
check "first run: both keyrings installed from the pinned keys" \
  'cmp -s "${S}/keys/docker" "${ROOT}/etc/apt/keyrings/docker.asc" && cmp -s "${S}/keys/tailscale" "${ROOT}/etc/apt/keyrings/tailscale.gpg"'
check "first run: the repositories are signed-by their own keyring" \
  'grep -q "signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" "${ROOT}/etc/apt/sources.list.d/docker.list" && grep -q "signed-by=/etc/apt/keyrings/tailscale.gpg] https://pkgs.tailscale.com/stable/ubuntu noble main" "${ROOT}/etc/apt/sources.list.d/tailscale.list"'
check "first run: the packages are installed" \
  '(for p in ufw unattended-upgrades docker-ce docker-compose-plugin tailscale; do grep -qx "$p" "${S}/dpkg" || exit 1; done)'
check "first run: unattended-upgrades for all three origins, and enabled" \
  'u="${ROOT}/etc/apt/apt.conf.d/52onyourleft-unattended-upgrades"; grep -qF "\"origin=Ubuntu,archive=\${distro_codename}-security\";" "$u" && grep -qF "\"origin=Docker,archive=\${distro_codename}\";" "$u" && grep -qF "\"origin=Tailscale,codename=\${distro_codename}\";" "$u" && grep -qx "APT::Periodic::Unattended-Upgrade \"1\";" "${ROOT}/etc/apt/apt.conf.d/20auto-upgrades" && grep -qx "unattended-upgrades enabled active" "${S}/units"'
check "first run: daemon.json has the local driver, a max-size, IPv6 and ip6tables" \
  'd="$(tr -d " \n" < "${ROOT}/etc/docker/daemon.json")"; grep -q "\"log-driver\":\"local\"" <<< "$d" && grep -q "\"max-size\":\"10m\"" <<< "$d" && grep -q "\"ipv6\":true" <<< "$d" && grep -q "\"ip6tables\":true" <<< "$d" && grep -q "^systemctl restart docker" "${S}/actions"'
check "first run: daemon.json publishes ports on loopback unless told otherwise" \
  'd="$(tr -d " \n" < "${ROOT}/etc/docker/daemon.json")"; grep -q "\"ip\":\"127.0.0.1\"" <<< "$d" && grep -q "\"default-network-opts\":{\"bridge\":{\"com.docker.network.bridge.host_binding_ipv4\":\"127.0.0.1\"}}" <<< "$d"'
check "first run: sshd keys only, no root, the ops user only, on the tailnet only" \
  '[ "$(sshd_dropin | grep -v "^#")" = "PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowUsers ops
KexAlgorithms sntrup761x25519-sha512@openssh.com
ListenAddress ${TS4}
ListenAddress ${TS6}" ]'
check "first run: sshd runs as a service, not from ssh.socket" \
  'grep -qx "ssh.socket disabled inactive" "${S}/units" && grep -q "^ssh.service enabled" "${S}/units" && [ -f "${ROOT}/etc/systemd/system/ssh.service.d/50-onyourleft.conf" ]'
check "first run: Tailscale SSH turned off" '[ "$(cat "${S}/ssh")" = false ]'
check "first run: core dumps off" \
  'grep -qx "kernel.core_pattern = |/bin/false" "${ROOT}/etc/sysctl.d/99-onyourleft-no-core.conf" && grep -qx "fs.suid_dumpable = 0" "${ROOT}/etc/sysctl.d/99-onyourleft-no-core.conf" && grep -qx "Storage=none" "${ROOT}/etc/systemd/coredump.conf.d/99-onyourleft.conf" && grep -q "^sysctl --system" "${S}/actions" && [ "$(cat "${S}/sysctl-kernel.core_pattern")" = "|/bin/false" ]'
check "first run: swap off now and after a reboot" \
  '[ ! -s "${S}/swaps" ] && ! grep -qE "^[^#].* swap " "${ROOT}/etc/fstab" && grep -q "^LABEL=cloudimg-rootfs" "${ROOT}/etc/fstab"'
check "first run: the unneeded services that were enabled are disabled" \
  'grep -qx "ModemManager.service disabled inactive" "${S}/units" && grep -qx "multipathd.service disabled inactive" "${S}/units" && ! grep -q "disable --now udisks2" "${S}/actions"'
check "first run: auth.log, the login records and the journal are purged" \
  '[ ! -s "${ROOT}/var/log/auth.log" ] && [ ! -e "${ROOT}/var/log/auth.log.1" ] && [ ! -s "${ROOT}/var/log/wtmp" ] && [ ! -s "${ROOT}/var/log/btmp" ] && [ ! -s "${ROOT}/var/log/lastlog" ] && [ ! -s "${S}/journal" ]'
check "first run: the window is recorded as closed and purged" '[ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

check "first run: the cap heads DOCKER-USER: 256 a source in both families, and 1024 an IPv6 /48" 'capped_chains'
check "first run: nothing in DOCKER-USER logs" '! grep -qE -- "-j (LOG|NFLOG|ULOG)" "${S}/iptables" "${S}/ip6tables"'
check "first run: the cap's unit runs after Docker, with it, and is enabled" \
  'u="${ROOT}/etc/systemd/system/onyourleft-connection-cap.service"; grep -qx "After=docker.service" "$u" && grep -qx "PartOf=docker.service" "$u" && grep -qx "WantedBy=docker.service" "$u" && grep -qx "ExecStart=/usr/local/sbin/onyourleft-connection-cap" "$u" && grep -q "^onyourleft-connection-cap.service enabled" "${S}/units" && [ -x "${ROOT}/usr/local/sbin/onyourleft-connection-cap" ]'
check "first run: the cap step passes, as changed" 'grep -qx "PASS per-source connection cap on 80 and 443 (changed)" <<< "${out}"'
# A failure is retried until it works (#4157): after 30 s at first, backing
# off to 5 min (the case further down), with no start limit that would leave
# the unit failed for good.
check "first run: the cap's unit retries on failure, from 30 s backing off to 5 min, with no start limit" \
  'u="${ROOT}/etc/systemd/system/onyourleft-connection-cap.service"; grep -qx "Restart=on-failure" "$u" && grep -qx "RestartSec=30s" "$u" && grep -qx "StartLimitIntervalSec=0" "$u"'

# --- a second run changes nothing ----------------------------------------------

# Not through the link to a file of the kernel: one touch stops there.
find "${ROOT}" "${S}" ! -type l -exec touch -t 200001010000 {} +
before_files="$(cd "${tmp}" && find root state -type f | sort)"
before_actions="$(wc -l < "${S}/actions")"
run_bootstrap
after_files="$(cd "${tmp}" && find root state -type f | sort)"
newer="$(find "${ROOT}" "${S}" -type f ! -name actions -newermt '2000-01-02' -print)"
check "second run: exits 0 with no FAIL" '[ "${code}" -eq 0 ] && ! grep -q "^FAIL" <<< "${out}"'
check "second run: rewrites no file" '[ -z "${newer}" ]'
check "second run: adds no file" '[ "${before_files}" = "${after_files}" ]'
check "second run: runs no command that changes the box" '[ "$(wc -l < "${S}/actions")" -eq "${before_actions}" ]'
check "second run: reports nothing as changed" '! grep -q "(changed)" <<< "${out}"'

# --- the connection cap (#3814, #3850) ---------------------------------------------

# A reboot: Docker starts with its chain empty, before the unit runs.
printf -- '-N DOCKER-USER\n' | tee "${S}/iptables" > "${S}/ip6tables"
run_bootstrap
check "after a reboot that lost the cap: the next run puts it back, both families" \
  '[ "${code}" -eq 0 ] && grep -qx "PASS per-source connection cap on 80 and 443 (changed)" <<< "${out}" && capped_chains'

new_box
printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n' | tee "${S}/iptables" > "${S}/ip6tables"
run_bootstrap
check "a Docker that still adds a RETURN to DOCKER-USER: the cap goes in before it" \
  '[ "${code}" -eq 0 ] && capped_chains "-A DOCKER-USER -j RETURN"'

new_box
{ printf -- '-N DOCKER-USER\n'; cap_rule 64 32; } > "${S}/iptables"
run_bootstrap
check "an older cap (another number) is replaced, and exactly one is left" '[ "${code}" -eq 0 ] && capped_chains'
# no_window: no change to either chain left it with no rule of the cap (#4157).
# A case that changed neither chain has no counts, and fails it.
no_window() {
  local c
  c="$(cat "${S}/iptables-cap-counts" "${S}/ip6tables-cap-counts" 2> /dev/null)"
  [ -n "${c}" ] && ! grep -qx 0 <<< "${c}"
}
check "an older cap replaced: the chain is never without a cap on the way" 'no_window'

# The box as #3814 left it: IPv6 capped per /64 only.
new_box
{ printf -- '-N DOCKER-USER\n'; cap_rule 256 32; } > "${S}/iptables"
{ printf -- '-N DOCKER-USER\n'; cap_rule 256 64; } > "${S}/ip6tables"
run_bootstrap
check "a box with #3814's cap: the /48 cap is added after the /64 one, and nothing doubled" \
  '[ "${code}" -eq 0 ] && grep -qx "PASS per-source connection cap on 80 and 443 (changed)" <<< "${out}" && capped_chains'
check "a box with #3814's cap: the chain is never without a cap on the way" 'no_window'

# Something put a rule at the head of the chain, above the cap.
new_box
run_bootstrap
for f in iptables ip6tables; do
  { head -n 1 "${S}/${f}"; printf -- '-A DOCKER-USER -j my-rules\n'; tail -n +2 "${S}/${f}"; } > "${S}/${f}.new"
  mv "${S}/${f}.new" "${S}/${f}"
done
run_bootstrap
check "a rule put above the cap: the cap is moved back to the head, the rule kept after it" \
  '[ "${code}" -eq 0 ] && capped_chains "-A DOCKER-USER -j my-rules"'
check "a rule put above the cap: the chain is never without a cap on the way" 'no_window'

# A second copy further down the chain.
new_box
run_bootstrap
cap_rule 256 32 >> "${S}/iptables"
run_bootstrap
check "a second copy of the cap further down: removed, one copy left" '[ "${code}" -eq 0 ] && capped_chains'

new_box
: > "${S}/ip6tables-broken"
run_bootstrap
check "ip6tables refuses: FAIL and stop, before the window or ufw is touched" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL per-source connection cap" <<< "${out}" && ! grep -q "^ufw" "${S}/actions" && [ -z "$(sshd_dropin)" ] && pass_or_fail_only && no_values'

# The unit says it ran and the kernel holds no cap: the read-back after it
# is what catches it (#3850).
new_box
: > "${S}/cap-unit-noop"
run_bootstrap
check "the unit succeeds and the cap is not there: FAIL and stop, before the window or ufw is touched" \
  '[ "${code}" -ne 0 ] && grep -qx "FAIL per-source connection cap -- the cap is not in DOCKER-USER for both families" <<< "${out}" && ! grep -q "^ufw" "${S}/actions" && [ -z "$(sshd_dropin)" ] && pass_or_fail_only && no_values'

# The unit's script stops at the first -I or -D that fails (#3873), and says
# so by its exit: a failure further on is never hidden by a later success.
# Run as the unit runs it, after a bootstrap that wrote it. The IPv6 chain
# has two rules to insert, and two of an older cap to delete.
# run_cap_unit: the script bootstrap.sh wrote, with the fakes.
run_cap_unit() {
  PATH="${tmp}/bin:${PATH}" OYL_FAKE_STATE="${S}" OYL_VPS_TEST_ROOT="${ROOT}" \
    sh "${ROOT}/usr/local/sbin/onyourleft-connection-cap" > /dev/null 2>&1
  code=$?
}
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' > "${S}/ip6tables"
: > "${S}/ip6tables-fails-insert"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: the first -I failing is its non-zero exit, though the next one works" \
  '[ "${code}" -ne 0 ] && [ "$(grep -c "^ip6tables ip6tables -I " "${S}/actions")" -eq 1 ]'

# The wanted rules go in before any old one goes (#4157), so a failure at
# either step leaves the family with a cap: the new one, or the old one.
older6() { printf -- '-N DOCKER-USER\n'; cap_rule 64 64; cap_rule 512 48; }
new_box
run_bootstrap
older6 > "${S}/ip6tables"
: > "${S}/ip6tables-fails-delete"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: the first -D failing is its non-zero exit, with the new cap already at the head" \
  '[ "${code}" -ne 0 ] && [ "$(grep -c "^ip6tables ip6tables -D " "${S}/actions")" -eq 1 ] && [ "$(grep -c "^ip6tables ip6tables -I " "${S}/actions")" -eq 2 ] && [ "$(sed -n 2,3p "${S}/ip6tables")" = "$(cap_rule 256 64; cap_rule 1024 48)" ]'

new_box
run_bootstrap
older6 > "${S}/ip6tables"
: > "${S}/ip6tables-fails-insert"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: an -I failing over an older cap deletes nothing, and the older cap stays" \
  '[ "${code}" -ne 0 ] && ! grep -q "^ip6tables ip6tables -D " "${S}/actions" && [ "$(cat "${S}/ip6tables")" = "$(older6)" ]'

# An -I that reports success and is not in the kernel: the script reads the
# head back before it deletes anything.
new_box
run_bootstrap
older6 > "${S}/ip6tables"
: > "${S}/ip6tables-loses-inserts"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: inserts the kernel did not take are its non-zero exit, and the older cap stays" \
  '[ "${code}" -ne 0 ] && ! grep -q "^ip6tables ip6tables -D " "${S}/actions" && [ "$(cat "${S}/ip6tables")" = "$(older6)" ]'

# Rules no longer grow on repeated failures (#4157). The unit retries a
# failed run; a retry after a failed delete finds the new cap at the head
# already, and inserts nothing.
# ours6: how many rules of the cap the IPv6 chain holds.
ours6() { grep -c -- '--comment onyourleft-connection-cap' "${S}/ip6tables"; }
new_box
run_bootstrap
older6 > "${S}/ip6tables"
: > "${S}/ip6tables-fails-delete-always"
: > "${S}/actions"
codes=""
for _ in 1 2 3 4; do run_cap_unit; codes="${codes}${code} "; done
check "the cap's unit: a -D that keeps failing, run four times: each run fails, and only the first inserts" \
  '! grep -q "0 " <<< "${codes}" && [ "$(grep -c "^ip6tables ip6tables -I " "${S}/actions")" -eq 2 ] && [ "$(ours6)" -eq 4 ]'
rm "${S}/ip6tables-fails-delete-always"
run_cap_unit
check "the cap's unit: once the -D works again, one run leaves exactly the wanted rules" \
  '[ "${code}" -eq 0 ] && capped_chains'

# Inserts that never read back as the wanted rules: a run that finds more
# than twice n rules of ours first loses their copies, keeping one of each,
# so the chain never holds more than 3n, and never none.
# fault_runs <count>: the unit run that many times; codes and counts kept.
fault_runs() {
  codes=""
  counts=""
  for _ in $(seq "$1"); do run_cap_unit; codes="${codes}${code} "; counts="${counts}$(ours6) "; done
}
# bounded <most>: every run failed, and no count was above most or zero.
bounded() {
  local c
  c="$(tr ' ' '\n' <<< "${counts}")"
  ! grep -q "0 " <<< "${codes}" && ! grep -qx 0 <<< "${c}" && [ "$(sort -n <<< "${c}" | tail -n 1)" -le "$1" ]
}
# peak: the most rules of ours any of those runs left.
peak() { tr ' ' '\n' <<< "${counts}" | sort -n | tail -n 1; }
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' > "${S}/ip6tables"
: > "${S}/ip6tables-rewords-inserts"
fault_runs 9
check "the cap's unit: inserts that never read back, nine runs: each fails, and the chain holds at most 3n rules of ours" \
  'bounded 6 && [ "$(ours6)" -eq 6 ]'
# The fault clears with the chain over the bound: one run repairs it.
rm "${S}/ip6tables-rewords-inserts"
run_cap_unit
check "the cap's unit: after the bound was reached, once the inserts work again, one run leaves exactly the wanted rules" \
  '[ "${code}" -eq 0 ] && capped_chains'

# The second IPv6 -I fails on every run, so each run leaves the first one
# in: the count stays bounded, and the first run that works heals it.
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' > "${S}/ip6tables"
printf '2\n' > "${S}/ip6tables-fails-insert-always"
fault_runs 8
check "the cap's unit: the second -I failing on every run, eight runs: each fails, and the chain holds at most 3n rules of ours" \
  'bounded 6 && [ "$(peak)" -gt 4 ]'
rm "${S}/ip6tables-fails-insert-always"
run_cap_unit
check "the cap's unit: once the second -I works again, one run leaves exactly the wanted rules" \
  '[ "${code}" -eq 0 ] && capped_chains'

# The trim removes only copies (#4274). The whole cap under a rule not ours,
# and the second IPv6 -I failing on every run: the /48 rule that works stays
# in after every run, through the trims, and the first run that works heals it.
# held48: how many rules of the cap per /48 the IPv6 chain holds.
held48() { grep -c -- '--connlimit-mask 48 .*--comment onyourleft-connection-cap' "${S}/ip6tables"; }
new_box
run_bootstrap
{ printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n'; cap_rule 256 64; cap_rule 1024 48; } > "${S}/ip6tables"
printf '2\n' > "${S}/ip6tables-fails-insert-always"
codes=""
counts=""
per48=""
for _ in $(seq 8); do
  run_cap_unit
  codes="${codes}${code} "
  counts="${counts}$(ours6) "
  per48="${per48}$(held48) "
done
check "the cap's unit: the cap under a RETURN, the second -I failing, eight runs: each fails, the trim fires, and the /48 rule is there after every run" \
  'bounded 6 && [ "$(peak)" -gt 4 ] && ! grep -qw 0 <<< "${per48}"'
rm "${S}/ip6tables-fails-insert-always"
run_cap_unit
check "the cap's unit: the cap under a RETURN, once the second -I works again: one run leaves the cap at the head, the RETURN after it" \
  '[ "${code}" -eq 0 ] && [ "$(cat "${S}/ip6tables")" = "$(printf -- "-N DOCKER-USER\n"; cap_rule 256 64; cap_rule 1024 48; printf -- "-A DOCKER-USER -j RETURN\n")" ]'

# Which copy the trim keeps: the first of each rule, the one that matches
# first, and every rule of which there is one. Five rules of ours, three of
# them copies of the head rule below a RETURN; the second -I failing.
# run_cap_unit_err: run_cap_unit, with the script's stderr kept in ${err}.
run_cap_unit_err() {
  err="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_STATE="${S}" OYL_VPS_TEST_ROOT="${ROOT}" \
    sh "${ROOT}/usr/local/sbin/onyourleft-connection-cap" 2>&1 > /dev/null)"
  code=$?
}
copies6() { printf -- '-N DOCKER-USER\n'; cap_rule 256 64; printf -- '-A DOCKER-USER -j RETURN\n'; cap_rule 256 64; cap_rule 256 64; cap_rule 256 64; cap_rule 1024 48; }
new_box
run_bootstrap
copies6 > "${S}/ip6tables"
printf '2\n' > "${S}/ip6tables-fails-insert-always"
run_cap_unit_err
check "the cap's unit: the trim keeps the first of each rule and the only /48 one, then inserts" \
  '[ "${code}" -ne 0 ] && [ "$(cat "${S}/ip6tables")" = "$(printf -- "-N DOCKER-USER\n"; cap_rule 256 64; cap_rule 256 64; printf -- "-A DOCKER-USER -j RETURN\n"; cap_rule 1024 48)" ]'
check "the cap's unit: the trim says so on stderr, with the count and no address" \
  '[ "${err}" = "ip6tables: DOCKER-USER holds 5 rules of the cap; removing their copies" ]'

# The trim's own -D failing stops the run there: no other -D, no -I.
new_box
run_bootstrap
copies6 > "${S}/ip6tables"
: > "${S}/ip6tables-fails-delete"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: the trim's first -D failing is its non-zero exit, with no other -D and no -I" \
  '[ "${code}" -ne 0 ] && [ "$(grep -c "^ip6tables ip6tables -D " "${S}/actions")" -eq 1 ] && ! grep -q "^ip6tables ip6tables -I " "${S}/actions"'

# Two faults at once (#4274): deletes that report success and delete nothing,
# and inserts that never read back. A copy still there after the trim, with
# more than 3n rules of ours, stops each run before it inserts (#4298), so ten
# runs leave the chain bounded at 4n, and the run says so on stderr.
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' > "${S}/ip6tables"
: > "${S}/ip6tables-rewords-inserts"
: > "${S}/ip6tables-loses-deletes"
fault_runs 10
check "the cap's unit: deletes lost and inserts reworded, ten runs: each fails, and the chain holds at most 4n rules of ours" \
  'bounded 8'
: > "${S}/actions"
run_cap_unit_err
check "the cap's unit: deletes lost and inserts reworded, at the ceiling: no -I, and it says so on stderr" \
  '[ "${code}" -ne 0 ] && ! grep -q "^ip6tables ip6tables -I " "${S}/actions" && grep -qxF "ip6tables: DOCKER-USER still holds 8 rules of the cap after removing their copies; not inserting more" <<< "${err}"'

# The trim removes copies of OUR rules only (#4298): a rule not ours, there
# word for word three times, is left as it was, every copy of it.
foreign() { printf -- '-A DOCKER-USER -p udp -m udp --dport 9 -j DROP\n'; }
new_box
run_bootstrap
{ printf -- '-N DOCKER-USER\n'; foreign; foreign; foreign; cap_rule 256 64; printf -- '-A DOCKER-USER -j RETURN\n'; cap_rule 256 64; cap_rule 256 64; cap_rule 256 64; cap_rule 1024 48; } > "${S}/ip6tables"
printf '2\n' > "${S}/ip6tables-fails-insert-always"
run_cap_unit_err
check "the cap's unit: the trim leaves a rule not ours, and its word-for-word copies, as they were" \
  '[ "${code}" -ne 0 ] && [ "${err}" = "ip6tables: DOCKER-USER holds 5 rules of the cap; removing their copies" ] && [ "$(grep -cxF -- "$(foreign)" "${S}/ip6tables")" -eq 3 ] && [ "$(cat "${S}/ip6tables")" = "$(printf -- "-N DOCKER-USER\n"; cap_rule 256 64; foreign; foreign; foreign; cap_rule 256 64; printf -- "-A DOCKER-USER -j RETURN\n"; cap_rule 1024 48)" ]'

# A delete that reports success and deletes nothing, with stale copies of ours
# under a rule not ours (#4298): the trim's read-back fails, and the cap still
# goes in at the head, over that rule, so the chain is capped while the fault
# lasts. It inserts once: the next run finds the cap at the head.
under_return6() { printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n'; cap_rule 256 64; cap_rule 256 64; cap_rule 256 64; cap_rule 1024 48; cap_rule 1024 48; }
new_box
run_bootstrap
under_return6 > "${S}/ip6tables"
: > "${S}/ip6tables-loses-deletes"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: deletes lost under a RETURN: the run fails, and the cap is at the head, over the RETURN" \
  '[ "${code}" -ne 0 ] && [ "$(sed -n 2,4p "${S}/ip6tables")" = "$(cap_rule 256 64; cap_rule 1024 48; printf -- "-A DOCKER-USER -j RETURN\n")" ]'
run_cap_unit
check "the cap's unit: deletes lost under a RETURN, a second run: it fails, and inserts nothing more" \
  '[ "${code}" -ne 0 ] && [ "$(grep -c "^ip6tables ip6tables -I " "${S}/actions")" -eq 2 ] && [ "$(ours6)" -eq 7 ]'
rm "${S}/ip6tables-loses-deletes"
run_cap_unit
check "the cap's unit: deletes lost under a RETURN, once they work again: one run leaves the cap at the head, the RETURN after it" \
  '[ "${code}" -eq 0 ] && [ "$(cat "${S}/ip6tables")" = "$(printf -- "-N DOCKER-USER\n"; cap_rule 256 64; cap_rule 1024 48; printf -- "-A DOCKER-USER -j RETURN\n")" ]'

# A rule of ours at the head is not enough (#4298): the insert is skipped only
# when the first n rules are the wanted ones. Our /48 rule, a RETURN not ours,
# three copies of our /64 rule and one of our /48, with deletes lost: the trim
# removes nothing, and the cap still goes in at the head, over the RETURN.
ours_over_return6() { printf -- '-N DOCKER-USER\n'; cap_rule 1024 48; printf -- '-A DOCKER-USER -j RETURN\n'; cap_rule 256 64; cap_rule 256 64; cap_rule 256 64; cap_rule 1024 48; }
new_box
run_bootstrap
ours_over_return6 > "${S}/ip6tables"
: > "${S}/ip6tables-loses-deletes"
: > "${S}/actions"
run_cap_unit
check "the cap's unit: our /48 rule over a RETURN, deletes lost: the run fails, and the first n rules are the wanted ones" \
  '[ "${code}" -ne 0 ] && [ "$(grep -c "^ip6tables ip6tables -I " "${S}/actions")" -eq 2 ] && [ "$(sed -n 2,3p "${S}/ip6tables")" = "$(cap_rule 256 64; cap_rule 1024 48)" ]'

# The double fault (#4298): deletes lost, and another program putting its
# RETURN back at the head before every run. Each run inserts the cap again
# until the chain holds more than 3n rules of ours; then it stops inserting
# and says so, so the rules of ours never grow past 4n.
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' > "${S}/ip6tables"
: > "${S}/ip6tables-loses-deletes"
codes=""
counts=""
for _ in $(seq 10); do
  { head -n 1 "${S}/ip6tables"; printf -- '-A DOCKER-USER -j RETURN\n'; tail -n +2 "${S}/ip6tables"; } > "${S}/ip6tables.new" && mv "${S}/ip6tables.new" "${S}/ip6tables"
  run_cap_unit_err
  codes="${codes}${code} "
  counts="${counts}$(ours6) "
done
check "the cap's unit: deletes lost and a RETURN put back at the head each run, ten runs: the chain holds at most 4n rules of ours" \
  '! grep -qx 0 <<< "$(tr " " "\n" <<< "${counts}")" && [ "$(peak)" -le 8 ] && [ "$(ours6)" -eq 8 ]'
check "the cap's unit: deletes lost and a RETURN put back at the head each run: the last run fails, and says it inserts no more" \
  '[ "${code}" -ne 0 ] && grep -qxF "ip6tables: DOCKER-USER still holds 8 rules of the cap after removing their copies; not inserting more" <<< "${err}"'

# A rule not ours at the head, with stale copies of ours below it, more than
# twice n of them: repaired in one run, and never without a cap on the way.
new_box
run_bootstrap
{ printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n'; cap_rule 64 32; cap_rule 128 32; cap_rule 256 32; } > "${S}/iptables"
printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n' > "${S}/ip6tables"
rm -f "${S}/iptables-cap-counts" "${S}/ip6tables-cap-counts"
run_cap_unit_err
check "the cap's unit: a RETURN at the head over three stale rules of ours: one run leaves the cap at the head, the RETURN after it" \
  '[ "${code}" -eq 0 ] && capped_chains "-A DOCKER-USER -j RETURN"'
check "the cap's unit: three distinct rules of ours, no copy: no trim, and nothing on stderr" '[ -z "${err}" ]'
check "the cap's unit: a RETURN over three stale rules of ours: the chain is never without a cap on the way" 'no_window'

# Deletes by number trust one read of the chain: a final read-back decides.
new_box
run_bootstrap
older6 > "${S}/ip6tables"
: > "${S}/ip6tables-loses-deletes"
run_cap_unit
check "the cap's unit: deletes the kernel did not take are its non-zero exit" \
  '[ "${code}" -ne 0 ] && [ "$(sed -n 2,3p "${S}/ip6tables")" = "$(cap_rule 256 64; cap_rule 1024 48)" ]'

# One family failing does not stop the other from being capped.
new_box
run_bootstrap
printf -- '-N DOCKER-USER\n' | tee "${S}/iptables" > "${S}/ip6tables"
: > "${S}/iptables-broken"
run_cap_unit
check "the cap's unit: IPv4 failing still caps IPv6, and the run fails" \
  '[ "${code}" -ne 0 ] && [ "$(cat "${S}/ip6tables")" = "$(printf -- "-N DOCKER-USER\n"; cap_rule 256 64; cap_rule 1024 48)" ]'

check "first run: the cap's unit backs off to 5 min and times out a hung run" \
  'u="${ROOT}/etc/systemd/system/onyourleft-connection-cap.service"; grep -qx "RestartSteps=4" "$u" && grep -qx "RestartMaxDelaySec=5min" "$u" && grep -qx "TimeoutStartSec=60s" "$u"'

out="$(code_lines "${BOOTSTRAP}" | grep -nE -- '-j (LOG|NFLOG|ULOG)|--log-prefix')"
check "static: the cap logs nothing" '[ -z "${out}" ]'

# --- pinned keys ----------------------------------------------------------------

new_box
printf 'KEY 9DC858229FC7DD38854AE2D88D81803C0EBFCD89\n' > "${S}/keys/docker"
run_bootstrap
check "docker key with another fingerprint: FAIL and stop" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL apt repository docker -- signing key fingerprint does not match" <<< "${out}" && [ "$(grep -c "^PASS" <<< "${out}")" -eq 1 ]'
check "docker key with another fingerprint: no keyring, no repository, nothing installed" \
  '[ ! -e "${ROOT}/etc/apt/keyrings/docker.asc" ] && [ ! -e "${ROOT}/etc/apt/sources.list.d/docker.list" ] && ! grep -q "^apt-get" "${S}/actions"'

new_box
printf 'KEY 2596A99EAAB33821893C0A79458CA832957F5869\n' > "${S}/keys/tailscale"
run_bootstrap
check "tailscale key with another fingerprint: FAIL and stop, nothing installed" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL apt repository tailscale" <<< "${out}" && [ ! -e "${ROOT}/etc/apt/keyrings/tailscale.gpg" ] && ! grep -q "^apt-get" "${S}/actions"'

new_box
printf 'KEY %s\nKEY 0123456789ABCDEF0123456789ABCDEF01234567\n' "${DOCKER_FPR}" > "${S}/keys/docker"
run_bootstrap
check "a second key appended to the pinned one: FAIL and stop" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL apt repository docker" <<< "${out}" && [ ! -e "${ROOT}/etc/apt/keyrings/docker.asc" ]'

# --- the bootstrap window ---------------------------------------------------------

new_box
rm -f "${S}"/sessions/*
session 1 203.0.113.9
run_bootstrap
check "no tailnet login yet: FAIL, exit non-zero" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: tailnet login proven" <<< "${out}"'
check "no tailnet login yet: public 22 stays open, so the owner is not locked out" \
  'grep -qx "allow 22/tcp" "${S}/ufw-rules" && ! grep -q "^ufw delete allow 22/tcp" "${S}/actions"'
check "no tailnet login yet: sshd still listens everywhere" '! grep -q ListenAddress <<< "$(sshd_dropin)"'
# #3919: the drop-in written while the window is open is hybrid-only too, not
# only the one written once it closes.
check "no tailnet login yet: sshd already offers only hybrid post-quantum key exchange" \
  '[ "$(grep "^KexAlgorithms " <<< "$(sshd_dropin)")" = "KexAlgorithms sntrup761x25519-sha512@openssh.com" ]'
check "no tailnet login yet: nothing is purged" \
  '[ -s "${ROOT}/var/log/auth.log" ] && [ -s "${S}/journal" ] && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'

new_box
rm -f "${S}"/sessions/*
session 1 203.0.113.9
session 2 "$(printf '%d.%d.%d.%d' 100 128 0 7)"
run_bootstrap
check "a login from just outside the tailnet range proves nothing" \
  '[ "${code}" -ne 0 ] && grep -qx "allow 22/tcp" "${S}/ufw-rules"'

new_box
rm -f "${S}"/sessions/*
session 1 203.0.113.9
session 2 "${TS6}"
run_bootstrap
check "tailnet login with a session from outside still open: public 22 closed" \
  '[ "$(rules)" = "${WANT_RULES}" ] && grep -qx "ListenAddress ${TS4}" <<< "$(sshd_dropin)"'
check "tailnet login with a session from outside still open: purge refused" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: logs purged" <<< "${out}" && [ -s "${ROOT}/var/log/auth.log" ] && [ -s "${S}/journal" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = closed ]'
rm -f "${S}/sessions/1"
run_bootstrap
check "the session from outside ends: the next run purges" \
  '[ "${code}" -eq 0 ] && [ ! -s "${ROOT}/var/log/auth.log" ] && [ ! -s "${S}/journal" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

# --- refusals ------------------------------------------------------------------------

new_box
: > "${S}/ip4"
run_bootstrap
check "not signed in to the tailnet: FAIL before sshd or ufw is touched" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL tailnet signed in" <<< "${out}" && [ -z "$(sshd_dropin)" ] && ! grep -q "^ufw" "${S}/actions"'

new_box
printf 'L\n' > "${S}/passwd"
run_bootstrap
check "no break-glass password: FAIL, and the window does not close without it" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL break-glass password set" <<< "${out}" && grep -q "^bootstrap: .*password as docs/self-hosting/vps.md section 3.1, step 2 says" <<< "${out}" && grep -q "^FAIL bootstrap window: public 22 closed -- no break-glass password" <<< "${out}" && grep -qx "allow 22/tcp" "${S}/ufw-rules" && ! grep -q ListenAddress <<< "$(sshd_dropin)" && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'
printf 'P\n' > "${S}/passwd"
run_bootstrap
check "the password is set: the next run closes the window" \
  '[ "${code}" -eq 0 ] && [ "$(rules)" = "${WANT_RULES}" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

# A cloud image's own sudoers rule (#5067).
sudo_fail_says() {
  grep -qx "FAIL sudo asks the ops user for a password" <<< "${out}" \
    && grep -qx "bootstrap: a sudoers rule gives the ops user root without a password, or no rule gives it at all: docs/self-hosting/vps.md section 3.1, step 2" <<< "${out}"
}
new_box
printf '    (ALL) NOPASSWD: ALL\n' >> "${S}/sudo-l"
run_bootstrap
check "sudo asks the ops user for no password: FAIL naming the guide, and the window still closes" \
  '[ "${code}" -ne 0 ] && sudo_fail_says && grep -qx "PASS bootstrap window closed" <<< "${out}" && pass_or_fail_only && no_values'

# The same line when sudo lists no rule, or nothing: "remove the rule" alone
# would send the owner the wrong way.
for listed in 'User ops is not allowed to run sudo on box.' ''; do
  new_box
  printf '%s\n' "${listed}" > "${S}/sudo-l"
  run_bootstrap
  check "sudo gives the ops user no rule (${listed:-it lists nothing}): FAIL that covers that case too" \
    '[ "${code}" -ne 0 ] && sudo_fail_says && pass_or_fail_only && no_values'
done

new_box
printf 'allow 443/udp\nallow OpenSSH\nallow 22\n' > "${S}/ufw-rules"
run_bootstrap
check "rules a provider image left behind are deleted" '[ "${code}" -eq 0 ] && [ "$(rules)" = "${WANT_RULES}" ]'

# #3902: an OpenSSH that knows ML-KEM too (9.9 and later) offers every hybrid
# name it knows, ML-KEM first, and still no classical one.
new_box
printf '%s\n' curve25519-sha256 ecdh-sha2-nistp256 mlkem768x25519-sha256 sntrup761x25519-sha512 \
  sntrup761x25519-sha512@openssh.com >> "${S}/ssh-kex"
run_bootstrap
check "a newer OpenSSH: sshd offers ML-KEM first, then both NTRU Prime names, and nothing classical" \
  '[ "${code}" -eq 0 ] && [ "$(grep "^KexAlgorithms " <<< "$(sshd_dropin)")" = "KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com" ]'

# An OpenSSH with no hybrid post-quantum key exchange: refused before the
# drop-in is written, and before ufw is touched.
new_box
grep -v x25519-sha512 "${S}/ssh-kex" > "${S}/ssh-kex.new" && mv "${S}/ssh-kex.new" "${S}/ssh-kex"
run_bootstrap
check "no hybrid post-quantum key exchange: FAIL, no drop-in, ufw untouched" \
  '[ "${code}" -ne 0 ] && grep -qx "FAIL sshd hardened -- this OpenSSH offers no hybrid post-quantum key exchange; nothing was changed" <<< "${out}" && [ -z "$(sshd_dropin)" ] && ! grep -q "^ufw" "${S}/actions" && pass_or_fail_only && no_values'

# #3919: a box with no ssh client cannot say which key exchanges its OpenSSH
# knows. Its own FAIL, not "no hybrid key exchange", and nothing changed.
new_box
touch "${S}/no-ssh"
run_bootstrap
check "no ssh client: FAIL that names it, no drop-in, ufw untouched" \
  '[ "${code}" -ne 0 ] && grep -qx "FAIL sshd hardened -- the ssh client is not installed or could not list its key exchanges (ssh -Q kex): install openssh-client; nothing was changed" <<< "${out}" && [ -z "$(sshd_dropin)" ] && ! grep -q "^ufw" "${S}/actions" && pass_or_fail_only && no_values'

# --- an old sshd that systemd has lost (#5069) ---------------------------------

# stand_in [trap]: a process of the suite's own that stands in for an sshd; its
# pid. With `trap` it ignores TERM. Started from a subshell, so that bash says
# nothing when it is killed.
stand_ins=""
stand_in() {
  if [ "${1:-}" = trap ]; then
    (bash -c 'trap "" TERM; while :; do sleep 1; done' > /dev/null 2>&1 & printf '%s' "$!")
  else
    (sleep 300 > /dev/null 2>&1 & printf '%s' "$!")
  fi
}
end_stand_ins() {
  local p
  for p in ${stand_ins}; do kill -KILL "${p}" 2> /dev/null; done
  stand_ins=""
}
alive() { kill -0 "$1" 2> /dev/null; }
unit_is() { grep -qx "$1" "${S}/units"; }
sshd_unit_dropin() { cat "${ROOT}/etc/systemd/system/ssh.service.d/50-onyourleft.conf" 2> /dev/null; }
# as_found: sshd runs from ssh.socket again, with neither file of this script.
as_found() {
  unit_is "ssh.socket enabled active" && grep -q "^ssh.service disabled " "${S}/units" \
    && [ -z "$(sshd_dropin)" ] && [ -z "$(sshd_unit_dropin)" ]
}
# reloads_first <how many>: this run started ssh.service so many times, each
# right after a daemon-reload and a stop. Without the reload systemd starts it
# with the settings it read before the file changed.
reloads_first() {
  tail -n +"$((before_actions + 1))" "${S}/actions" | awk -v want="$1" '
    $0 == "systemctl start ssh.service" {
      n++
      if (b != "systemctl daemon-reload" || a != "systemctl stop ssh.service") bad = 1
    }
    { b = a; a = $0 }
    END { exit bad || n != want }'
}
ANSWERS_AGAIN='; the previous arrangement is back, and sshd answers'

new_box
: > "${S}/alias-loses-sshd"
old="$(stand_in)"
open_session="$(stand_in)"
stand_ins="${old} ${open_session}"
printf '%s\n' "${old}" > "${S}/old-sshd"
run_bootstrap
check "systemd lost the old sshd: it is ended, the new one starts, and the run passes" \
  '[ "${code}" -eq 0 ] && ! alive "${old}" && unit_is "ssh.service enabled active" && unit_is "ssh.socket disabled inactive" && grep -qx "PASS sshd hardened (changed)" <<< "${out}"'
check "systemd lost the old sshd: an sshd that listens on nothing, an open session, is left alone" 'alive "${open_session}"'
end_stand_ins

new_box
: > "${S}/alias-loses-sshd"
old="$(stand_in trap)"
stand_ins="${old}"
printf '%s\n' "${old}" > "${S}/old-sshd"
sleep 0.3
run_bootstrap
check "an old sshd that ignores TERM is killed" '[ "${code}" -eq 0 ] && ! alive "${old}"'
end_stand_ins

new_box
old="$(stand_in)"
stand_ins="${old}"
printf 'other\n' > "${S}/old-sshd-name"
: > "${S}/alias-loses-sshd"
printf '%s\n' "${old}" > "${S}/old-sshd"
run_bootstrap
check "another program on port 22 is not ended; FAIL says a login may not work and names both ways back" \
  '[ "${code}" -ne 0 ] && alive "${old}" && grep -qx "FAIL sshd hardened -- sshd did not answer after the restart, and the previous arrangement does not answer at every address" <<< "${out}" && grep -q "^bootstrap: sshd does not answer at every address it is set to listen on, so a new SSH login may not work. .*restart the box from the provider.*console with the break-glass password" <<< "${out}" && pass_or_fail_only && no_values'
end_stand_ins

# The new arrangement does not work: what the box had comes back.
for fault in ssh.service-no-start no-key-from banner-only-from; do
  new_box
  printf 'ssh.service\n' > "${S}/${fault}"
  run_bootstrap
  check "sshd does not answer after the restart (${fault}): the socket and the files are put back, FAIL, ufw untouched" \
    '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- sshd did not answer after the restart${ANSWERS_AGAIN}" <<< "${out}" && as_found && ! grep -q "^ufw" "${S}/actions" && pass_or_fail_only && no_values'
done

new_box
: > "${S}/ssh.service-no-enable"
run_bootstrap
check "ssh.service cannot be enabled: the socket and the files are put back, and FAIL" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- could not enable ssh.service${ANSWERS_AGAIN}" <<< "${out}" && as_found'

new_box
: > "${S}/ssh.socket-no-disable"
run_bootstrap
check "ssh.socket cannot be disabled: the socket and the files are put back, and FAIL" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- could not disable ssh.socket${ANSWERS_AGAIN}" <<< "${out}" && as_found'

# The move to the tailnet only: a box whose sshd answers on every address, and
# not at the tailnet one.
new_box
rm "${S}/sessions/3"
run_bootstrap
everywhere="$(sshd_dropin)"
session 3 "${TS4}"
printf '%s\n' "${TS4}" > "${S}/no-key-from"
before_actions="$(wc -l < "${S}/actions")"
run_bootstrap
check "sshd does not answer at the tailnet address: it stays on every address, and public 22 stays open" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- sshd did not answer after the restart${ANSWERS_AGAIN}" <<< "${out}" && [ -n "${everywhere}" ] && [ "$(sshd_dropin)" = "${everywhere}" ] && [ -n "$(sshd_unit_dropin)" ] && unit_is "ssh.service enabled active" && grep -qx "allow 22/tcp" "${S}/ufw-rules" && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'
# ssh.service was enabled already, so nothing else in the run reloads systemd.
check "sshd does not answer at the tailnet address: systemd reads the new settings, then the old ones, before each start" \
  'reloads_first 2'

new_box
printf '18\n' > "${S}/keyscan-drops"
run_bootstrap
check "sshd turns nine tries away (scanners) at both addresses and answers the tenth: no FAIL" '[ "${code}" -eq 0 ]'

# #5090: another file's ListenAddress takes sshd off loopback.
NOT_HARDENED='bootstrap: SSH is not hardened: this run took its new settings out again, and did not reach the firewall step. Run it again once a new SSH login works'
for listen in 203.0.113.40 2001:db8::40; do
  new_box
  rm "${S}/sessions/3"
  printf '%s\n' "${listen}" > "${S}/sshd-listen"
  : > "${S}/keyscan-asked"
  printf '127.0.0.1\n::1\n' > "${S}/no-key-from"
  run_bootstrap
  check "sshd listens at another file's address alone (${listen}): it is asked there, and the step passes" \
    'grep -qx "PASS sshd hardened (changed)" <<< "${out}" && [ "$(sort -u "${S}/keyscan-asked")" = "${listen}" ] && ! grep -qF "${listen}" <<< "${out}"'
done

# The same box again, with /run/sshd gone, as systemd leaves it while
# ssh.service is down: sshd -T still has to say where sshd listens.
rm -r "${ROOT}/run/sshd"
run_bootstrap
check "sshd listens at another file's address and /run/sshd is gone: it is asked there, and nothing is restarted" \
  'grep -qx "PASS sshd hardened" <<< "${out}"'

new_box
rm "${S}/sessions/3"
printf '0.0.0.0\n' > "${S}/sshd-listen"
: > "${S}/keyscan-asked"
printf '0.0.0.0\n' > "${S}/no-key-from"
run_bootstrap
check "sshd listens on every IPv4 address: loopback is asked" \
  'grep -qx "PASS sshd hardened (changed)" <<< "${out}" && [ "$(head -n 1 "${S}/keyscan-asked")" = 127.0.0.1 ]'

new_box
rm "${S}/sessions/3"
printf '::\n' > "${S}/sshd-listen"
: > "${S}/keyscan-asked"
printf '127.0.0.1\n::\n' > "${S}/no-key-from"
run_bootstrap
check "sshd listens on every IPv6 address alone: IPv6 loopback is asked" \
  'grep -qx "PASS sshd hardened (changed)" <<< "${out}" && [ "$(sort -u "${S}/keyscan-asked")" = ::1 ]'

# An answer at one address says nothing of the next.
for silent in 203.0.113.40 198.51.100.40; do
  new_box
  printf '203.0.113.40\n198.51.100.40\n' > "${S}/sshd-listen"
  printf '%s\n' "${silent}" > "${S}/no-key-from"
  run_bootstrap
  check "sshd listens at two addresses and is silent at one (${silent}): FAIL, ufw untouched" \
    '[ "${code}" -ne 0 ] && grep -qx "FAIL sshd hardened -- sshd did not answer after the restart, and the previous arrangement does not answer at every address" <<< "${out}" && ! grep -q "^ufw" "${S}/actions" && pass_or_fail_only && ! grep -qF "${silent}" <<< "${out}"'
done

# IPv6 on: both loopbacks are asked, and then both tailnet addresses.
new_box
: > "${S}/keyscan-asked"
run_bootstrap
check "a box with IPv6 on: IPv4 and IPv6 are both asked, on loopback and then on the tailnet" \
  '[ "${code}" -eq 0 ] && [ "$(LC_ALL=C sort -u "${S}/keyscan-asked")" = "$(printf "%s\n" 127.0.0.1 ::1 "${TS4}" "${TS6}" | LC_ALL=C sort)" ] && [ "$(grep -c "^ListenAddress" <<< "$(sshd_dropin)")" = 2 ]'

# IPv6 off, as sysctl does it (an empty list) and as the kernel's own switch
# does (no list). sshd still lists the IPv6 wildcard, and there is no ::1.
# Tailscale still names an IPv6 address, which the box does not have either.
for list in empty none; do
  new_box
  rm "${ROOT}/proc/net/if_inet6"
  [ "${list}" = none ] || : > "${ROOT}/proc/net/if_inet6"
  printf '::1\n%s\n' "${TS6}" > "${S}/no-key-from"
  run_bootstrap
  check "a box with IPv6 off (${list}): IPv4 alone is asked and written down, and public 22 closes" \
    '[ "${code}" -eq 0 ] && [ "$(grep "^ListenAddress" <<< "$(sshd_dropin)")" = "ListenAddress ${TS4}" ] && ! grep -qx "allow 22/tcp" "${S}/ufw-rules"'
done

# A box set up before, whose drop-in has the tailnet's IPv6 address.
new_box
run_bootstrap
rm "${ROOT}/proc/net/if_inet6"
printf '::1\n%s\n' "${TS6}" > "${S}/no-key-from"
run_bootstrap
check "IPv6 goes off on a box set up before: the next run takes the IPv6 address out and passes" \
  '[ "${code}" -eq 0 ] && [ "$(grep "^ListenAddress" <<< "$(sshd_dropin)")" = "ListenAddress ${TS4}" ]'
run_bootstrap
check "... and the run after that restarts nothing" \
  '[ "${code}" -eq 0 ] && ! grep -q "(changed)" <<< "${out}"'

# sshd -T prints nothing: loopback is asked, until the drop-in names the tailnet.
new_box
: > "${S}/sshd-says-nothing"
: > "${S}/keyscan-asked"
run_bootstrap
check "sshd -T prints nothing: loopback is asked, and the step passes" \
  '[ "${code}" -eq 0 ] && [ "$(head -n 1 "${S}/keyscan-asked")" = 127.0.0.1 ]'

# sshd accepts and says nothing: 5 seconds a try, at two addresses, for the new
# arrangement and then the old one (a second run asks once more, before it restarts). Ten tries each would take 200 seconds.
new_box
: > "${S}/keyscan-silent"
printf '1000\n' > "${S}/clock"
run_bootstrap
check "sshd accepts and says nothing: each of the two waits ends after 30 seconds of it" \
  '[ "${code}" -ne 0 ] && [ "$(cat "${S}/clock")" = 1060 ] && grep -qx "FAIL sshd hardened -- sshd did not answer after the restart, and the previous arrangement does not answer at every address" <<< "${out}"'

# A port other than 22 is no way in: the firewall allows 22 alone.
new_box
printf '203.0.113.40:2222\n' > "${S}/sshd-listen"
: > "${S}/keyscan-asked"
printf '127.0.0.1\n' > "${S}/no-key-from"
run_bootstrap
check "sshd listens on another port alone: FAIL, ufw untouched" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL sshd hardened" <<< "${out}" && ! grep -q "^ufw" "${S}/actions" && ! grep -qF 203.0.113.40 "${S}/keyscan-asked"'

# The move to the tailnet only, silent at the tailnet IPv6 address alone.
new_box
rm "${S}/sessions/3"
run_bootstrap
session 3 "${TS4}"
printf '%s\n' "${TS6}" > "${S}/no-key-from"
run_bootstrap
check "sshd answers at the tailnet IPv4 address and not at the IPv6 one: FAIL, and public 22 stays open" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- sshd did not answer after the restart${ANSWERS_AGAIN}" <<< "${out}" && grep -qx "allow 22/tcp" "${S}/ufw-rules"'

# The move to the tailnet only, with another file's address that does answer:
# the tailnet address is the one that has to.
new_box
rm "${S}/sessions/3"
printf '203.0.113.40\n' > "${S}/sshd-listen"
run_bootstrap
session 3 "${TS4}"
printf '%s\n' "${TS4}" > "${S}/no-key-from"
run_bootstrap
check "sshd answers at another file's address and not at the tailnet one: FAIL, and public 22 stays open" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- sshd did not answer after the restart${ANSWERS_AGAIN}" <<< "${out}" && grep -qx "allow 22/tcp" "${S}/ufw-rules" && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'
check "the settings of an earlier run are back: the run does not say SSH is not hardened" \
  '! grep -qF "SSH is not hardened" <<< "${out}"'

# The other way round, once public 22 is closed: the tailnet address answers
# and the other one does not.
new_box
rm "${S}/sessions/3"
printf '203.0.113.40\n' > "${S}/sshd-listen"
run_bootstrap
session 3 "${TS4}"
run_bootstrap
printf '203.0.113.40\n' > "${S}/no-key-from"
: > "${S}/actions"
run_bootstrap
check "sshd answers at the tailnet addresses and not at another file's: the next run passes, and nothing is restarted" \
  '[ "${code}" -eq 0 ] && ! grep -qE "^systemctl (re)?start ssh" "${S}/actions" && ! grep -qx "allow 22/tcp" "${S}/ufw-rules"'

# A first run on a port that scanners keep busy: all its tries (two addresses,
# ten times) are turned away, then the previous arrangement answers.
new_box
printf '20\n' > "${S}/keyscan-drops"
run_bootstrap
check "a busy port on a first run: the previous arrangement is back, and the run says SSH is not hardened and to run it again" \
  '[ "${code}" -ne 0 ] && as_found && grep -qxF "FAIL sshd hardened -- sshd did not answer after the restart${ANSWERS_AGAIN}" <<< "${out}" && grep -qxF "${NOT_HARDENED}" <<< "${out}" && pass_or_fail_only && no_values'
run_bootstrap
check "a busy port on a first run: the next run hardens sshd" \
  '[ "${code}" -eq 0 ] && grep -qx "PASS sshd hardened (changed)" <<< "${out}" && ! grep -qF "SSH is not hardened" <<< "${out}"'

new_box
: > "${S}/hup-on-start"
run_bootstrap
check "the session drops while sshd restarts: the run goes on to its end" \
  '[ "${code}" -eq 0 ] && unit_is "ssh.service enabled active"'

new_box
: > "${S}/hup-on-enable"
run_bootstrap
check "the session drops when ssh.socket is off and sshd is not started yet: the run goes on to its end" \
  '[ "${code}" -eq 0 ] && unit_is "ssh.service enabled active"'

new_box
: > "${S}/ssh.service-no-enable"
: > "${S}/hup-on-start"
run_bootstrap
check "the session drops while the previous arrangement is put back: it is put back, and FAIL" \
  '[ "${code}" -ne 0 ] && grep -qxF "FAIL sshd hardened -- could not enable ssh.service${ANSWERS_AGAIN}" <<< "${out}" && as_found'

# TERM, not HUP: a suite started with HUP ignored cannot get it back.
new_box
: > "${S}/term-on-ufw"
run_bootstrap
check "a signal after the sshd step ends the run again" \
  '[ "${code}" -eq 143 ] && grep -q "^PASS sshd hardened" <<< "${out}" && ! grep -q "^PASS ufw" <<< "${out}"'

# Every file is right and sshd is down, as a run that was cut short left it.
new_box
run_bootstrap
awk '$1 == "ssh.service" { $3 = "inactive" } { print }' "${S}/units" > "${S}/units.new" && mv "${S}/units.new" "${S}/units"
rm -r "${ROOT}/run/sshd"
run_bootstrap
check "nothing to change and no sshd answering: it is started, and the step says it changed the box" \
  '[ "${code}" -eq 0 ] && unit_is "ssh.service enabled active" && grep -qx "PASS sshd hardened (changed)" <<< "${out}"'

new_box
touch "${S}/sshd-invalid"
run_bootstrap
check "sshd -t refuses the drop-in: FAIL, the drop-in is taken back, ufw untouched" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL sshd hardened" <<< "${out}" && [ ! -e "${ROOT}/etc/ssh/sshd_config.d/10-onyourleft.conf" ] && ! grep -q "^ufw" "${S}/actions"'

new_box
printf 'adm\n' > "${S}/groups"
run_bootstrap
check "an ops user without sudo: preflight FAIL, nothing changed" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL preflight" <<< "${out}" && [ ! -s "${S}/actions" ]'

for group in docker lxd; do
  new_box
  printf 'sudo %s\n' "${group}" > "${S}/groups"
  run_bootstrap
  check "an ops user in the ${group} group: preflight FAIL, nothing changed" \
    '[ "${code}" -ne 0 ] && grep -q "^FAIL preflight -- the ops user is in the ${group} group, which is root without a password; take it out (gpasswd -d)" <<< "${out}" && [ ! -s "${S}/actions" ]'
done

new_box
: > "${ROOT}/home/ops/.ssh/authorized_keys"
run_bootstrap
check "an ops user with no key: preflight FAIL, nothing changed" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL preflight" <<< "${out}" && [ ! -s "${S}/actions" ]'

# --- ufw words a rule its own way (Fable review of #3764) ---------------------

TS_RULE='allow in on tailscale0 to any port 22 proto tcp'

# The reviewer's lock-out: ufw prints the kept tailscale0 rule with a comment.
# The exact-text match added it again (skipped as existing), deleted it as
# unknown, closed public 22 and printed PASS with no SSH rule left.
new_box
printf 's/^%s$/& comment '"'"'ssh over the tailnet'"'"'/\n' "${TS_RULE}" > "${S}/ufw-wording"
run_bootstrap
check "ufw words the tailscale0 rule with a comment: the rule is kept, never deleted" \
  '[ "${code}" -eq 0 ] && [ "$(rules)" = "${WANT_RULES}" ] && ! grep -q "^ufw delete allow in on tailscale0" "${S}/actions"'
check "ufw words the tailscale0 rule with a comment: public 22 closed only with SSH on tailscale0 left" \
  'grep -q "^ufw delete allow 22/tcp" "${S}/actions" && grep -qxF "${TS_RULE}" "${S}/ufw-rules" && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'
find "${ROOT}" "${S}" ! -type l -exec touch -t 200001010000 {} +
before_actions="$(wc -l < "${S}/actions")"
run_bootstrap
check "ufw words the tailscale0 rule with a comment: a second run deletes nothing" \
  '[ "${code}" -eq 0 ] && [ "$(wc -l < "${S}/actions")" -eq "${before_actions}" ] && [ "$(rules)" = "${WANT_RULES}" ]'

# Another release's wording of the same three rules.
new_box
printf 's/^allow 80\\/tcp$/allow proto tcp from any to any port 80/\ns/^%s$/allow in on tailscale0 proto tcp from any to any port 22/\n' \
  "${TS_RULE}" > "${S}/ufw-wording"
run_bootstrap
check "ufw words the rules in another release's syntax: kept, and the window closes" \
  '[ "${code}" -eq 0 ] && [ "$(rules)" = "${WANT_RULES}" ] && ! grep -q "^ufw delete allow in on tailscale0" "${S}/actions" && ! grep -q "^ufw delete allow 80" "${S}/actions"'

# A wording this script cannot read: it refuses rather than delete anything.
new_box
printf 's/^%s$/allow in on tailscale0 log to any port 22 proto tcp/\n' "${TS_RULE}" > "${S}/ufw-wording"
run_bootstrap
check "ufw words the tailscale0 rule in a way the script cannot read: FAIL, nothing deleted, 22 stays open" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL ufw -- a rule this script keeps is not in ufw" <<< "${out}" && ! grep -q "^ufw delete" "${S}/actions" && grep -qx "allow 22/tcp" "${S}/ufw-rules" && grep -qxF "${TS_RULE}" "${S}/ufw-rules" && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'

# The rule is in ufw's list but `ufw status` does not show it loaded.
for drop in 'on tailscale0' '\(v6\) on tailscale0'; do
  new_box
  printf '%s' "${drop}" > "${S}/ufw-status-drop"
  run_bootstrap
  check "ufw status does not show SSH on tailscale0 (${drop}): public 22 stays open, sshd stays everywhere" \
    '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: public 22 closed -- ufw status does not show SSH on tailscale0" <<< "${out}" && grep -qx "allow 22/tcp" "${S}/ufw-rules" && ! grep -q "^ufw delete allow 22/tcp" "${S}/actions" && ! grep -q ListenAddress <<< "$(sshd_dropin)" && [ ! -e "${ROOT}/var/lib/onyourleft/bootstrap-window" ]'
done

# After the window: the tailscale0 rule stops showing. FAIL, and public 22 is
# not re-opened by the script.
new_box
run_bootstrap
printf 'on tailscale0' > "${S}/ufw-status-drop"
run_bootstrap
check "window closed, then SSH on tailscale0 not loaded: FAIL, public 22 not re-opened" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL ufw -- the SSH rule on tailscale0 is not active" <<< "${out}" && [ "$(rules)" = "${WANT_RULES}" ]'

new_box
edit_ipv6() { sed 's/^IPV6=yes/IPV6=no/' "${ROOT}/etc/default/ufw" > "${tmp}/u" && mv "${tmp}/u" "${ROOT}/etc/default/ufw"; }
edit_ipv6
run_bootstrap
check "ufw with IPV6=no: FAIL before any rule, public 22 not touched" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL ufw -- IPv6 is off" <<< "${out}" && ! grep -q "^ufw" "${S}/actions"'

# --- the window, continued -------------------------------------------------------

new_box
rm -f "${S}"/sessions/*
session 1 203.0.113.9
session 2 "${TS4}" deploy
run_bootstrap
check "a tailnet session of another user proves nothing" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: tailnet login proven" <<< "${out}" && grep -qx "allow 22/tcp" "${S}/ufw-rules"'

# A lost state file must not re-open public 22.
new_box
run_bootstrap
rm -f "${ROOT}/var/lib/onyourleft/bootstrap-window"
before_actions="$(wc -l < "${S}/actions")"
run_bootstrap
check "the state file is lost: public 22 stays closed and sshd stays on the tailnet" \
  '[ "${code}" -eq 0 ] && [ "$(rules)" = "${WANT_RULES}" ] && ! grep -q "^ufw allow 22/tcp" <<< "$(tail -n +"$((before_actions + 1))" "${S}/actions")" && grep -qx "ListenAddress ${TS4}" <<< "$(sshd_dropin)" && ! grep -qE "^systemctl (re)?start ssh" <<< "$(tail -n +"$((before_actions + 1))" "${S}/actions")"'
check "the state file is lost: it is written back, and the logs are purged again" \
  '[ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

# A connection to 22 from outside with no login session (sshd's grace time).
new_box
printf 'ESTAB 0 0 192.0.2.10:22 203.0.113.9:40000\n' > "${S}/tcp"
run_bootstrap
check "a connection to 22 from outside is still open: public 22 closed, purge refused" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: logs purged -- a connection from outside" <<< "${out}" && [ "$(rules)" = "${WANT_RULES}" ] && [ -s "${ROOT}/var/log/auth.log" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = closed ]'
printf 'ESTAB 0 0 [::ffff:192.0.2.10]:22 [2001:db8:bad::9]:40000\n' > "${S}/tcp"
run_bootstrap
check "a connection to 22 from outside over IPv6: purge refused" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: logs purged -- a connection from outside" <<< "${out}"'
printf 'ESTAB 0 0 %s:22 %s:50000\nESTAB 0 0 192.0.2.10:443 203.0.113.9:40001\n' "${TS4}" "$(printf '%d.%d.%d.%d' 100 64 0 9)" > "${S}/tcp"
run_bootstrap
check "only tailnet connections to 22 (and a web client on 443): the purge runs" \
  '[ "${code}" -eq 0 ] && [ ! -s "${ROOT}/var/log/auth.log" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

# The purge is read back.
new_box
touch "${S}/journal-keeps"
run_bootstrap
check "the journal still holds an address after the purge: FAIL, state stays closed" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL bootstrap window: logs purged -- an address is still there" <<< "${out}" && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = closed ]'
rm -f "${S}/journal-keeps"
run_bootstrap
check "the journal still holds an address after the purge: the next run purges again" \
  '[ "${code}" -eq 0 ] && [ ! -s "${S}/journal" ] && [ "$(cat "${ROOT}/var/lib/onyourleft/bootstrap-window")" = purged ]'

# Purged once is not purged for good: an address logged afterwards.
new_box
run_bootstrap
lastlog_record pts/0 203.0.113.9 > "${ROOT}/var/log/lastlog"
run_bootstrap
check "an address in lastlog after the purge: the next run purges again" \
  '[ "${code}" -eq 0 ] && grep -q "^PASS bootstrap window: logs purged (changed)" <<< "${out}" && [ ! -s "${ROOT}/var/log/lastlog" ]'
utmp_record ssh:notty rider7 203.0.113.9 > "${ROOT}/var/log/btmp"
run_bootstrap
check "an address in btmp after the purge: the next run purges again" \
  '[ "${code}" -eq 0 ] && grep -q "^PASS bootstrap window: logs purged (changed)" <<< "${out}" && [ ! -s "${ROOT}/var/log/btmp" ]'
printf 'Dec  4 22:00:00 box sshd[990]: Connection closed by 203.0.113.9 port 40002 [preauth]\n' >> "${ROOT}/var/log/auth.log"
run_bootstrap
check "an address in auth.log after the purge: the next run purges again" \
  '[ "${code}" -eq 0 ] && grep -q "^PASS bootstrap window: logs purged (changed)" <<< "${out}" && [ ! -s "${ROOT}/var/log/auth.log" ]'

# --- convergence of what is on the box, not only of the files -------------------

new_box
run_bootstrap
printf '|/usr/share/apport/apport -p%%p\n' > "${S}/sysctl-kernel.core_pattern"
: > "${S}/actions"
run_bootstrap
check "something resets the live core_pattern: the next run applies the file again" \
  '[ "${code}" -eq 0 ] && grep -q "^sysctl --system" "${S}/actions" && grep -q "^PASS core dumps off (changed)" <<< "${out}"'

new_box
run_bootstrap
chmod 0666 "${ROOT}/etc/ssh/sshd_config.d/10-onyourleft.conf"
run_bootstrap
check "a file with the right content and a drifted mode: its mode is put back" \
  '[ "${code}" -eq 0 ] && [ -n "$(find "${ROOT}/etc/ssh/sshd_config.d/10-onyourleft.conf" -perm 644)" ] && grep -q "^PASS sshd hardened (changed)" <<< "${out}"'

new_box
run_bootstrap
rm -f "${S}/keys/docker" "${S}/keys/tailscale"
run_bootstrap
check "keyrings already installed with the pinned fingerprints: no download needed" \
  '[ "${code}" -eq 0 ] && ! grep -q "^FAIL" <<< "${out}"'
printf 'KEY 9DC858229FC7DD38854AE2D88D81803C0EBFCD89\n' > "${ROOT}/etc/apt/keyrings/docker.asc"
run_bootstrap
check "an installed keyring with another fingerprint: downloaded again, and FAIL when that fails" \
  '[ "${code}" -ne 0 ] && grep -q "^FAIL apt repository docker -- could not download" <<< "${out}"'

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
