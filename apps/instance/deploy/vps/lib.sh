# shellcheck shell=bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# lib.sh -- what bootstrap.sh and check.sh both need to know (#3728, epic #3507).
#
# Sourced, never run. Two things live here so they are written once:
#
#   * the PASS/FAIL reporter, because every script in this directory prints one
#     PASS or FAIL line per step or check and never a value (no address, no
#     tailnet name, no version, no secret: the hosted deploy rules, section 6);
#   * the address arithmetic: whether an address is public, whether it is on
#     the tailnet, and which public addresses a stream of text holds.
#
# ⚠️ Plain bash 3.2: `check.sh --outside` runs on the owner's own machine,
# which may be a Mac with no newer bash. No `${x,,}`, no associative arrays,
# no `mapfile`.
#
# ⚠️ Nothing here prints an address. The functions that find addresses print
# them to their caller's pipe, and every caller turns that into a count or a
# yes/no before anything reaches the terminal.

# The tailnet's two ranges: Tailscale's CGNAT range for IPv4 and its ULA for
# IPv6. An address in either is a machine on the tailnet, never a rider.
VPS_TAILNET_V4='100.64.0.0/10'
VPS_TAILNET_V6='fd7a:115c:a1e0::/48'

# The IPv4 ranges that are not public. Every other IPv4 address is public,
# INCLUDING the RFC 5737 documentation ranges: the fixtures use them as the
# "public" addresses that must be found, and no real log holds one. The
# tailnet's range is here and only as exactly that range: widening it would
# hide a rider's address that happens to sit next to it.
VPS_NON_PUBLIC_V4="0.0.0.0/8 10.0.0.0/8 ${VPS_TAILNET_V4} 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/3"

vps_failures=0
vps_pass() { printf 'PASS %s\n' "$1"; }
vps_fail() {
  vps_failures=$((vps_failures + 1))
  if [ -n "${2:-}" ]; then
    printf 'FAIL %s -- %s\n' "$1" "$2"
  else
    printf 'FAIL %s\n' "$1"
  fi
}

# vps_ipv4_int <a.b.c.d>: the address as one integer, or fail when it is not
# exactly four parts of 0..255.
vps_ipv4_int() {
  local a b c d rest octet
  case "$1" in *[!0-9.]* | '') return 1 ;; esac
  IFS=. read -r a b c d rest <<< "$1"
  [ -n "${d}" ] && [ -z "${rest}" ] || return 1
  for octet in "${a}" "${b}" "${c}" "${d}"; do
    [ -n "${octet}" ] && [ "${#octet}" -le 3 ] && [ "$((10#${octet}))" -le 255 ] || return 1
  done
  printf '%s' "$(((10#${a} << 24) + (10#${b} << 16) + (10#${c} << 8) + 10#${d}))"
}

# vps_in_cidr4 <address> <network/length>
vps_in_cidr4() {
  local addr net len mask
  addr="$(vps_ipv4_int "$1")" || return 1
  net="$(vps_ipv4_int "${2%/*}")" || return 1
  len="${2##*/}"
  case "${len}" in '' | *[!0-9]*) return 1 ;; esac
  [ "${len}" -le 32 ] || return 1
  [ "${len}" -eq 0 ] && return 0
  mask=$(((0xffffffff << (32 - len)) & 0xffffffff))
  [ "$((addr & mask))" -eq "$((net & mask))" ]
}

# _vps_v6_side <side>: the side's groups as hex, four digits each, or fail.
_vps_v6_side() {
  local side="$1" groups=() group out=""
  [ -n "${side}" ] || return 0
  case "${side}" in :* | *:) return 1 ;; esac
  IFS=: read -r -a groups <<< "${side}"
  for group in "${groups[@]}"; do
    case "${group}" in '' | *[!0-9a-f]*) return 1 ;; esac
    [ "${#group}" -le 4 ] || return 1
    out="${out}$(printf '%04x' "$((16#${group}))")"
  done
  printf '%s' "${out}"
}

# vps_ipv6_expand <address>: the address as 32 lower-case hex digits, or fail
# when it is not a valid IPv6 address (a time, a MAC address, a word).
vps_ipv6_expand() {
  local a left right l r missing
  a="$(printf '%s' "$1" | tr 'A-F' 'a-f')"
  case "${a}" in '' | *[!0-9a-f:]* | *:::* | *::*::*) return 1 ;; esac
  case "${a}" in
    *::*)
      left="$(_vps_v6_side "${a%%::*}")" || return 1
      right="$(_vps_v6_side "${a#*::}")" || return 1
      missing=$((32 - ${#left} - ${#right}))
      [ "${missing}" -ge 4 ] || return 1
      r=""
      while [ "${#r}" -lt "${missing}" ]; do r="${r}0000"; done
      printf '%s' "${left}${r}${right}"
      ;;
    *)
      l="$(_vps_v6_side "${a}")" || return 1
      [ "${#l}" -eq 32 ] || return 1
      printf '%s' "${l}"
      ;;
  esac
}

# vps_in_cidr6 <address> <network/length>
vps_in_cidr6() {
  local addr net len full rem x y mask
  addr="$(vps_ipv6_expand "$1")" || return 1
  net="$(vps_ipv6_expand "${2%/*}")" || return 1
  len="${2##*/}"
  case "${len}" in '' | *[!0-9]*) return 1 ;; esac
  [ "${len}" -le 128 ] || return 1
  full=$((len / 4))
  rem=$((len % 4))
  [ "${addr:0:${full}}" = "${net:0:${full}}" ] || return 1
  [ "${rem}" -eq 0 ] && return 0
  x=$((16#${addr:${full}:1}))
  y=$((16#${net:${full}:1}))
  mask=$(((0xf << (4 - rem)) & 0xf))
  [ "$((x & mask))" -eq "$((y & mask))" ]
}

# vps_public4 <address>: true when the address is a valid, public IPv4 address.
vps_public4() {
  local range
  vps_ipv4_int "$1" > /dev/null || return 1
  for range in ${VPS_NON_PUBLIC_V4}; do
    vps_in_cidr4 "$1" "${range}" && return 1
  done
  return 0
}

# vps_public6 <address>: true when the address is valid and in global unicast:
# its first three bits are 001, so its first hex digit is 2 or 3. (Written as
# a digit rather than as the prefix, which REL004 would read as an address.)
# The documentation prefix 2001:db8::/32 counts as public, for the same reason
# RFC 5737 does above.
vps_public6() {
  local hex
  hex="$(vps_ipv6_expand "$1")" || return 1
  case "${hex}" in 2* | 3*) return 0 ;; esac
  return 1
}

# vps_public <address>: either family.
vps_public() {
  case "$1" in *:*) vps_public6 "$1" ;; *) vps_public4 "$1" ;; esac
}

# vps_in_tailnet <address>: true when the address is in either tailnet range.
vps_in_tailnet() {
  case "$1" in
    *:*) vps_in_cidr6 "$1" "${VPS_TAILNET_V6}" ;;
    *) vps_in_cidr4 "$1" "${VPS_TAILNET_V4}" ;;
  esac
}

# vps_same_address <a> <b>: true when both name the same address, however
# each is written.
vps_same_address() {
  local x y
  case "$1" in
    *:*)
      x="$(vps_ipv6_expand "$1")" || return 1
      y="$(vps_ipv6_expand "$2")" || return 1
      ;;
    *)
      x="$(vps_ipv4_int "$1")" || return 1
      y="$(vps_ipv4_int "$2")" || return 1
      ;;
  esac
  [ "${x}" = "${y}" ]
}

# _vps_v6_candidate <run>: print the public address a run of hex and colons
# holds, if it holds one. The run starts at the leftmost hex digit, so a word
# glued on with a colon (`face:<address>`) becomes part of it, and a port with
# no brackets (`<address>:22`) adds a group at the right: one group is dropped
# from either end, as scripts/deploy-values.sh does.
_vps_v6_candidate() {
  local run="$1" left candidate
  for left in "${run}" "${run#*:}"; do
    for candidate in "${left}" "${left%:*}"; do
      if vps_public6 "${candidate}"; then
        printf '%s\n' "${candidate}"
        return 0
      fi
    done
  done
  return 1
}

# vps_public_addresses: read text on stdin and print each public address in it
# once, IPv4 and IPv6. A run of five or more dotted numbers is a version, not
# an address (so an address written with a dotted port after it, as a packet
# dump does, is missed too; no log this box keeps writes one that way). A run
# of hex and colons is only asked about when it holds `::` or at least seven
# colons, which every IPv6 address does and no time of day (`21:00:00`) or MAC
# address does; without that cut a journal with a time on every line would
# take minutes.
#
# ⚠️ A NUL byte ENDS a field, so it becomes a newline. The login records
# (wtmp, btmp, lastlog) are fixed-width binary records padded with NULs:
# deleting the NULs instead glued `pts/0` or a user name ending in a digit to
# the address after it, the address's first part grew to four digits, and the
# filter below dropped it (Fable review of #3764).
vps_public_addresses() {
  local text run
  text="$(LC_ALL=C tr '\000' '\n')"
  while IFS= read -r run; do
    [ -n "${run}" ] || continue
    vps_public4 "${run}" && printf '%s\n' "${run}"
  done < <(printf '%s\n' "${text}" | LC_ALL=C grep -aoE '[0-9]+(\.[0-9]+)+' \
    | LC_ALL=C grep -E '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' | LC_ALL=C sort -u)
  while IFS= read -r run; do
    [ -n "${run}" ] || continue
    _vps_v6_candidate "${run}"
  done < <(printf '%s\n' "${text}" | LC_ALL=C grep -aoE '[0-9A-Fa-f]{0,4}(:[0-9A-Fa-f]{0,4}){2,9}' \
    | LC_ALL=C grep -E '::|(:[^:]*){7}' | LC_ALL=C sort -u)
}

# vps_ufw_status_rules: read `ufw status verbose` on stdin and print one
# `TO|ACTION|FROM` line per rule, each column with its runs of spaces closed
# up and any `# comment` removed. Both scripts read ufw's state through this,
# so they read a rule's wording the same way.
vps_ufw_status_rules() {
  sed -n '/^--/,$p' | sed '1d' | while IFS= read -r line; do
    line="${line%%#*}"
    [ -n "${line//[[:space:]]/}" ] || continue
    awk -F '  +' '{
      for (i = 1; i <= 3; i++) { gsub(/^ +| +$/, "", $i); gsub(/ +/, " ", $i) }
      printf "%s|%s|%s\n", $1, $2, $3
    }' <<< "${line}"
  done
}

# vps_ufw_tailnet_ssh_active: read `ufw status verbose` on stdin; true when
# ufw is active and allows 22/tcp in on tailscale0 from anywhere, for IPv4
# and for IPv6. This is the rule that keeps SSH reachable once public 22 is
# closed, read back from what ufw has loaded rather than from what was asked.
vps_ufw_tailnet_ssh_active() {
  local status v4=0 v6=0 to action from
  status="$(cat)"
  grep -qx 'Status: active' <<< "${status}" || return 1
  while IFS='|' read -r to action from; do
    [ "${action}" = "ALLOW IN" ] || continue
    case "${to}|${from}" in
      "22/tcp on tailscale0|Anywhere") v4=1 ;;
      "22/tcp (v6) on tailscale0|Anywhere (v6)") v6=1 ;;
    esac
  done < <(vps_ufw_status_rules <<< "${status}")
  [ "${v4}" -eq 1 ] && [ "${v6}" -eq 1 ]
}

# The per-source caps on concurrent connections to 80 and 443 (#3814, #3850),
# in Docker's DOCKER-USER chain, which sees every connection to a published
# port (ufw's chains do not). One source is an IPv4 address, or an IPv6 /64: a
# household's devices share one of either. IPv6 has a second, looser cap per
# /48, for one client routed a whole /56 or /48. Why 256 and 1024 is in
# bootstrap.sh, beside the rules.
VPS_CONNECTION_CAP=256
VPS_CONNECTION_CAP_48=1024
VPS_CONNECTION_CAP_COMMENT=onyourleft-connection-cap

# vps_connection_cap_rules <family: 4|6>: the cap's rules for one family, in
# the order they head DOCKER-USER, each worded exactly as `iptables -S`
# prints it (read from real iptables and ip6tables, nft and legacy, #3850).
# bootstrap.sh inserts these words and both scripts compare the chain with
# them, line for line.
vps_connection_cap_rules() {
  local mask above
  for mask in $([ "$1" = 4 ] && echo 32 || echo 64 48); do
    above="${VPS_CONNECTION_CAP}"
    [ "${mask}" = 48 ] && above="${VPS_CONNECTION_CAP_48}"
    printf -- '-A DOCKER-USER -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -m multiport --dports 80,443 -m conntrack --ctstate DNAT -m connlimit --connlimit-above %s --connlimit-mask %s --connlimit-saddr -m comment --comment %s -j REJECT --reject-with tcp-reset\n' \
      "${above}" "${mask}" "${VPS_CONNECTION_CAP_COMMENT}"
  done
}

# vps_connection_cap_ok <family: 4|6>: read `iptables -S DOCKER-USER` (or
# ip6tables') on stdin; true when the chain's first rules are the family's
# cap rules (vps_connection_cap_rules), whole and in order, no other rule
# carries the cap's comment, and no rule in the chain logs. Both scripts read
# the firewall through this.
vps_connection_cap_ok() {
  local rules want n
  rules="$(cat)"
  want="$(vps_connection_cap_rules "$1")"
  n="$(($(wc -l <<< "${want}")))"
  # No LOG, NFLOG or ULOG target anywhere in the chain: a logged packet is
  # an address in the kernel log (the privacy policy; the hosted rulings).
  if grep -qE -- '-j (LOG|NFLOG|ULOG|TRACE)( |$)' <<< "${rules}"; then return 1; fi
  # First in the chain, word for word: a rule before the cap could let a
  # connection past it, and an altered word (a mask, a port, a target, a
  # state) could leave a rule that looks like the cap and is not.
  [ "$(grep -- '^-A ' <<< "${rules}" | sed -n "1,${n}p")" = "${want}" ] || return 1
  # And no other copy further down: an older cap left behind.
  [ "$(grep -cE -- "--comment ${VPS_CONNECTION_CAP_COMMENT}( |$)" <<< "${rules}")" -eq "${n}" ]
}

# vps_forward_jumps_docker_user: read `iptables -S FORWARD` (or ip6tables')
# on stdin; true when FORWARD jumps to DOCKER-USER for every packet and no
# rule but one comes before that jump. Without the jump nothing reaches the
# cap. The jump need not be FIRST: tailscaled puts its own ts-forward jump at
# the head of FORWARD, and that chain accepts only tailnet traffic. That
# rule, word for word, is the only one allowed ahead of it (#3873): an ACCEPT,
# or a jump or goto to any other chain, could let a packet past the cap.
vps_forward_jumps_docker_user() {
  local rules line
  # Read to the end first, so the producer never meets a closed pipe.
  rules="$(cat)"
  while IFS= read -r line; do
    case "${line}" in
      '-A FORWARD -j DOCKER-USER') return 0 ;;
      '-A FORWARD -j ts-forward') ;;
      '-A '*) return 1 ;;
    esac
  done <<< "${rules}"
  return 1
}

# vps_own_addresses: the box's own addresses, its default gateways and its
# DNS resolvers: public addresses that are the box and the provider's
# network, never a rider, and that cloud-init, networkd and resolved write
# into the logs as a matter of course. Found now, never written down. Reads
# below ${R} (the suites' stand-in for `/`).
vps_own_addresses() {
  ip -o addr show scope global 2> /dev/null | sed -nE 's/.* inet6? ([0-9A-Fa-f.:]+)\/.*/\1/p'
  ip route show default 2> /dev/null | sed -nE 's/.* via ([0-9.]+).*/\1/p'
  ip -6 route show default 2> /dev/null | sed -nE 's/.* via ([0-9A-Fa-f:]+).*/\1/p'
  cat "${R:-}/etc/resolv.conf" "${R:-}/run/systemd/resolve/resolv.conf" 2> /dev/null \
    | sed -nE 's/^nameserver +([0-9A-Fa-f.:]+).*/\1/p'
}

# A line systemd-timesyncd wrote, as syslog and `journalctl -o short-iso`
# both lay it out: a timestamp, the host, then the tag. Its lines name the time
# servers this box asked, never a client, so they are skipped in the journal
# and /var/log; a line that merely mentions the name anywhere else is still
# read. NOT in a container's log, where the start of a line is whatever the
# application printed.
VPS_TIMESYNCD_LINE='^([A-Z][a-z]{2} [ 0-9][0-9] [0-9:]{8}|[0-9]{4}-[0-9]{2}-[0-9]{2}T[^ ]+) [^ ]+ systemd-timesyncd\[[0-9]+\]: '

# vps_leaked <own addresses> <system|container>: read text on stdin; true when
# it holds a public address that is not one of the box's own. `system` text
# (the journal, /var/log) skips timesyncd's lines; `container` text does not.
#
# ⚠️ It reads to the end even after a find. Returning early closed the pipe
# while the producer was still writing, the producer died of SIGPIPE, and its
# "Broken pipe" went to stderr: a line in the checklist's output that is not
# PASS or FAIL (seen on CI, not on a Mac, where the pipe drained in time).
vps_leaked() {
  local own="$1" skip='^$' address mine o found=1
  [ "${2:-}" = system ] && skip="${VPS_TIMESYNCD_LINE}"
  while IFS= read -r address; do
    [ -n "${address}" ] || continue
    mine=0
    for o in ${own}; do vps_same_address "${address}" "${o}" && mine=1 && break; done
    [ "${mine}" -eq 0 ] && found=0
  done < <(LC_ALL=C grep -avE "${skip}" | vps_public_addresses)
  return "${found}"
}

# vps_sudo_asks_password <user>: true when sudo asks this user for a password
# before anything it lets them run (#5067). Read as root from sudo's own list,
# so a rule counts wherever it is written and whichever alias or group names
# the user. Three things turn the password off there, each seen to on sudo
# 1.9.15: a NOPASSWD rule, a Defaults of !authenticate, and an exempt_group.
# A NOPASSWD rule for one command, or to act as another user than root, counts
# too. False as well when sudo lists nothing the user may run: without a rule
# they have no way to root at all.
vps_sudo_asks_password() {
  local rules
  rules="$(LC_ALL=C sudo -n -l -U "$1" 2> /dev/null)"
  grep -q 'may run the following commands' <<< "${rules}" || return 1
  ! grep -qE 'NOPASSWD:|!authenticate|exempt_group=' <<< "${rules}"
}

# --- quantum-safe transport (#3902) -------------------------------------------

# The SSH key exchanges that are hybrid post-quantum, the preferred first:
# ML-KEM-768 with X25519 (OpenSSH 9.9 and later), and Streamlined NTRU Prime
# with X25519 under its standard name (9.9 and later) and its older one (8.5
# and later; the only one Ubuntu 24.04's OpenSSH 9.6 knows). bootstrap.sh
# offers those the installed OpenSSH knows and nothing else, and check.sh
# --inside fails an sshd that offers any other.
VPS_SSH_PQ_KEX='mlkem768x25519-sha256 sntrup761x25519-sha512 sntrup761x25519-sha512@openssh.com'

# vps_ssh_pq_kex: read `ssh -Q kex` on stdin; print the names in
# VPS_SSH_PQ_KEX that it lists, in that order, comma-separated, as
# KexAlgorithms takes them. False when it lists none.
vps_ssh_pq_kex() {
  local known kex out=''
  known="$(cat)"
  for kex in ${VPS_SSH_PQ_KEX}; do
    grep -qxF -- "${kex}" <<< "${known}" && out="${out:+${out},}${kex}"
  done
  [ -n "${out}" ] || return 1
  printf '%s' "${out}"
}

# vps_ssh_kex_pq_only <list>: true when the comma-separated list (sshd -T's
# kexalgorithms) is not empty and every name in it is in VPS_SSH_PQ_KEX.
vps_ssh_kex_pq_only() {
  local kex
  [ -n "$1" ] || return 1
  for kex in ${1//,/ }; do
    case " ${VPS_SSH_PQ_KEX} " in *" ${kex} "*) ;; *) return 1 ;; esac
  done
}

# --- the off-box backup (#3731) ----------------------------------------------
# What restic.sh, check.sh and restore-drill.sh share.

# The host every snapshot is recorded under, whatever the container's own
# hostname was, so `forget` and `snapshots` see one series.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_RESTIC_HOST=onyourleft
# The tag restic.sh adds to a snapshot once restic exited 0. check.sh's age
# line and the restore drill read tagged snapshots only, so one restic left
# incomplete (exit 3) is never taken for a good one.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_RESTIC_COMPLETE_TAG=oyl-complete
# The newest LOCAL snapshot (the backup service's) older than this means the
# backup service has stopped: restic would copy the same old one every 6
# hours with every ping green. restic.sh backup and check.sh --inside FAIL.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_LOCAL_SNAPSHOT_MAX_AGE_SECONDS=$((7 * 3600))
# The most a snapshot may be dated ahead of the box's clock and still be the
# clock's skew (#3877, #4120): 5 minutes. At this much ahead or more it is
# not one the backup service took, and would sort newest for good. restic.sh
# backup and check.sh --inside's two age lines hold this one bound.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_CLOCK_SKEW_SECONDS=300
# The fewest days B2 may keep a hidden file: the window in which files a stolen
# key hid or overwrote can be recovered (docs/self-hosting/vps.md section 8.4).
# A shorter one leaves too little time to notice and undo it.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_B2_HIDDEN_DAYS_MIN=14
# The most days B2's lifecycle rule may keep a hidden file before deleting it
# (owner decision of 2026-12-06): restic.sh says how it makes the retention
# bound, and check.sh --inside FAILs a rule that keeps one longer.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_B2_HIDDEN_DAYS=21
# ---- PRE-DEPLOY SNAPSHOTS: how old one may get (#3980) -----------------------
# deploy.sh keeps the last three pre-deploy/ snapshots by count, however old;
# restic.sh backup, every 6 hours from its timer, removes one this many days
# after the deploy that took it (the time in its name). The box's own disk is
# copied by the provider's automatic disk backup, which must keep images by age, 7
# days or fewer (docs/self-hosting/vps.md section 8): one that keeps 7 images
# by count, and skips a day, holds the oldest for longer. So data erased from
# the instance after a deploy is on the box, or in a disk image of it, for at
# most 21 days + 6 hours 10 minutes (until the next backup run removes the
# snapshot: the timer's RandomizedDelaySec=10m can put two runs that far
# apart) + 7 days (the newest image holding it, taken before that run) + 1 day
# (until the provider deletes that image) = 29 days 6 hours 10 minutes, inside
# the privacy policy's 30 days. That holds only when the prune succeeds on its
# first due run: one that FAILs is a missed ping, and the time to notice and
# fix it comes out of the 17 hours 50 minutes left. Raise it only with that
# sum still under 30.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_PRE_DEPLOY_KEEP_DAYS=21
# deploy.sh --rollback refuses a pre-deploy snapshot a day before the prune
# can remove it (#3998): the age check and the restore are not one step, and
# a snapshot the prune removed mid-restore would leave the instance stopped
# with its data half replaced. A day is far longer than any restore, and
# needs no lock the uid 1000 user could hold to keep the prune off for good.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_PRE_DEPLOY_ROLLBACK_DAYS=$((VPS_PRE_DEPLOY_KEEP_DAYS - 1))

# --- what root reads in the clone (#5115) --------------------------------------
# The off-box backup's timers run the clone's restic.sh as root, behind a guard
# restic.sh install-timers writes here. It refuses a path below that another
# user owns, or that others, or a group not the clone's own, can write to.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_RESTIC_GUARD=/usr/local/sbin/onyourleft-restic-guard

# vps_owner_mode <path>: "uid gid mode" (Linux stat, or a Mac's for the suites).
vps_owner_mode() { stat -c '%u %g %a' "$1" 2> /dev/null || stat -f '%u %g %Lp' "$1" 2> /dev/null; }

# vps_guard_paths <clone> <deploy dir>: every path the guard checks,
# NUL-separated: the clone, its .git, every folder from it down to the deploy
# folder (a writable one could swap that folder for another), and what a run
# reads there. restic.sh writes the guard from this list, and deploy.sh leaves
# each path as the guard takes it, so the two cannot name different files.
vps_guard_paths() {
  printf '%s\0' "$1" "$1/.git" "$1/apps" "$1/apps/instance" "$1/apps/instance/deploy" "$2" \
    "$2/restic.sh" "$2/lib.sh" "$2/restic.compose.yaml" "$2/.env"
}

# vps_settle_guarded <clone> <deploy dir>: puts right, and says nothing about,
# the one thing a deploy itself leaves that the guard refuses: a path the guard
# checks that this run's own group can write to. Under `sudo -g docker` that is
# the docker group, which a checkout's new files belong to. Everything else is
# left as it is and named on stdout, comma-separated, by where it is in the
# clone: a path that others, or any other group, can write to, or one that could
# not be put right. Someone else may have written to it, so the caller says so
# rather than making the guard pass. The clone's own group and root's are no
# finding, since the guard takes both. Whether the group of the clone's folder
# changed since the timers were installed is the guard's to know. A symbolic
# link is left, for the guard to refuse: chmod would follow it.
vps_settle_guarded() {
  local path name gid mode clone_gid run_gid left=''
  run_gid="$(id -g)"
  read -r _ clone_gid _ <<< "$(vps_owner_mode "$1")"
  while IFS= read -r -d '' path; do
    [ ! -L "${path}" ] || continue
    read -r _ gid mode <<< "$(vps_owner_mode "${path}")"
    [[ "${mode}" =~ ^[0-7]+$ ]] || continue
    if [ $((8#${mode} & 2)) -eq 0 ]; then
      [ $((8#${mode} & 16)) -ne 0 ] || continue
      if [ "${gid}" = "${run_gid}" ]; then
        chmod g-w "${path}" 2> /dev/null && continue
      fi
      case "${gid}" in 0 | "${clone_gid}") continue ;; esac
    fi
    # The deploy folder may be reached by another name than the clone's (a link
    # above it), and where the clone is, is never printed.
    case "${path}" in
      "$1") name="the clone's folder" ;;
      "$2" | "$2"/*) name="apps/instance/deploy/vps${path#"$2"}" ;;
      *) name="${path#"$1"/}" ;;
    esac
    left="${left:+${left}, }${name}"
  done < <(vps_guard_paths "$1" "$2")
  printf '%s' "${left}"
}

# vps_file_id: "device:inode uid gid mode" of the file open on stdin, which no
# rename or link can change afterwards.
vps_file_id() { stat -c '%d:%i %u %g %a' - 2> /dev/null || stat -f '%d:%i %u %g %Lp' 2> /dev/null; }

# vps_set_env <file> <name> <value>: the one line for name in a `.env`, put
# where the first line that sets it was (`NAME=`, `NAME:` or `export NAME=`,
# as Compose reads them) or last, any other one dropped, and every other line
# kept. Atomic: written beside the file and moved over it, so a reader sees
# the whole old file or the whole new one. The mode is kept, and the owner and
# group. One exception: a file of root's that the caller, who is not root,
# cannot give back to root becomes the caller's, in the folder's group.
# restic.sh build used to leave `.env` root's, in a folder that is not. False,
# with the file as it was, when any of it fails.
#
# restic.sh runs it as root in a folder that is another user's, so no name in
# that folder is trusted twice. The old file is opened once, and what was opened
# must be what the name is, not what a link there leads to; its owner and mode
# are the open file's. The new one is made inside a folder only the caller can
# enter, checked from inside to be the one just made, and everything until the
# move is done from there. The move replaces a link rather than following it.
# A subshell, so the folder it moves to is its own; and what it starts is not
# given the lock on fd 9.
vps_set_env() (
  exec 9>&-
  umask 077
  base="${1##*/}"
  cd -P -- "$(dirname -- "$1")" 2> /dev/null || exit 1
  [ -f "./${base}" ] && [ ! -L "./${base}" ] || exit 1
  exec 7< "./${base}" || exit 1
  read -r id uid gid mode <<< "$(vps_file_id <&7)"
  [[ "${id}" =~ ^[0-9]+:[0-9]+$ ]] && [[ "${mode}" =~ ^[0-7]+$ ]] || exit 1
  [ "$(stat -c '%d:%i' "./${base}" 2> /dev/null || stat -f '%d:%i' "./${base}" 2> /dev/null)" = "${id}" ] || exit 1
  read -r _ folder_gid _ <<< "$(vps_owner_mode .)"
  [ -n "${folder_gid}" ] || exit 1
  # The x keeps a newline that ends a folder's name (#4258).
  here="$(/bin/pwd -P; printf x)"
  new="$(mktemp -d "./${base}.XXXXXX")" || exit 1
  cd -P -- "${new}" 2> /dev/null || {
    rmdir "${new}" 2> /dev/null
    exit 1
  }
  # Somewhere else: nothing is written or removed there. 2700 is where the
  # deploy folder is setgid, which Linux hands on.
  [ "$(/bin/pwd -P; printf x)" = "${here%$'\n'x}/${new#./}"$'\n'x ] && [ -O . ] &&
    [[ "$(vps_owner_mode .)" =~ \ 2?700$ ]] || exit 1
  status=1
  # The value goes in the environment: awk reads escapes in a `-v`.
  # shellcheck disable=SC2016 # awk's $0, not the shell's
  if SET_NAME="$2" SET_VALUE="$3" awk '
      BEGIN { line = ENVIRON["SET_NAME"] "=" ENVIRON["SET_VALUE"]
        sets = "^[[:space:]]*(export[[:space:]]+)?" ENVIRON["SET_NAME"] "[[:space:]]*[=:]" }
      $0 ~ sets { if (!done) print line; done = 1; next }
      { print }
      END { if (!done) print line }' <&7 > new.env &&
    { chown -h "${uid}:${gid}" new.env 2> /dev/null ||
      { [ "${uid}" = 0 ] && chgrp -h "${folder_gid}" new.env 2> /dev/null; }; } &&
    chmod "${mode}" new.env &&
    # Never into a folder a link there leads to: GNU's -T, or a Mac's -h.
    { mv -fT new.env "../${base}" 2> /dev/null || mv -fh new.env "../${base}" 2> /dev/null; }; then
    status=0
  else
    rm -f new.env
  fi
  # Empty by now, and rmdir takes nothing that is not.
  cd .. && rmdir "${new}" 2> /dev/null
  exit "${status}"
)

# vps_restic <deploy dir> <restic args...>: one restic command, in its own
# container, from restic.compose.yaml beside compose.yaml. The project
# directory is the deploy folder, so `.env` there names the image and the
# snapshot folder, and `./secrets-restic` is the credentials folder beside it.
vps_restic() {
  local here="$1"
  shift
  docker compose --project-directory "${here}" -f "${here}/restic.compose.yaml" run --rm -T restic "$@"
}

# vps_url_config <file>: the URL the file holds, as curl configuration. The
# URL is a secret of the deployment: it goes to curl on its standard input,
# so it is never in a process's arguments. False, and nothing printed, when
# the file is missing or holds anything but one https URL with no quote,
# backslash or space.
vps_url_config() {
  local url
  [ -f "$1" ] || return 1
  url="$(head -n 1 "$1" 2> /dev/null | tr -d '\r')"
  case "${url}" in
    https://*) ;;
    *) return 1 ;;
  esac
  case "${url}" in *'"'* | *\\* | *' '*) return 1 ;; esac
  printf 'url = "%s"\n' "${url}"
}

# vps_topic_names <file>: every part of the path of the ntfy URL the file holds,
# one a line and the topic's own name last, to compare with another's and never
# to print. False when the file holds no URL a push can be sent to
# (vps_url_config), one that names no topic, or one with a `%` that is no
# escape. The name is what makes a topic secret, whatever server it is on, so it
# is given alone: decoded, and in one case.
vps_topic_names() {
  local config
  config="$(vps_url_config "$1")" || return 1
  printf '%s\n' "${config}" | perl -ne '
    m{^url = "https://[^/?#]+(/[^?#"]*)} or exit 1;
    my $path = $1;
    exit 1 if $path =~ /%(?![0-9A-Fa-f]{2})/;
    $path =~ s/%([0-9A-Fa-f]{2})/chr hex $1/ge;
    my @names = grep { length } split m{[/,]}, $path;
    @names or exit 1;
    print lc($_), "\n" for @names; exit 0'
}

# vps_topic_name <file>: the name of the topic itself, the last of those.
vps_topic_name() {
  local names
  names="$(vps_topic_names "$1")" || return 1
  printf '%s\n' "${names##*$'\n'}"
}

# vps_names_topic <file> <name>: true when <name> is any part of the path of the
# URL the file holds, not only the last: a path can say more than the topic.
# Compared in this shell: a program's arguments can be read by every user.
vps_names_topic() {
  local names
  names="$(vps_topic_names "$1")" || return 1
  case $'\n'"${names}"$'\n' in
    *$'\n'"$2"$'\n'*) return 0 ;;
    *) return 1 ;;
  esac
}

# vps_read_untrusted <path>: print a small file from a folder that a container
# can write to (secrets/). Whoever holds that container chooses what is there,
# so root reads it only when it is a regular file: a link is not followed, and
# a pipe, a device or a folder is neither read nor waited on. Asked of the name
# before it is opened, and of what was opened after, since it can be changed in
# between. False, with nothing printed, for anything else, and past 64 KiB.
vps_read_untrusted() {
  perl -e '
    use Fcntl qw(O_RDONLY O_NOFOLLOW O_NONBLOCK);
    lstat($ARGV[0]) && -f _ or exit 1;
    sysopen(my $file, $ARGV[0], O_RDONLY | O_NOFOLLOW | O_NONBLOCK) or exit 1;
    stat($file) && -f _ or exit 1;
    my ($all, $some) = ("", "");
    while (my $read = sysread($file, $some, 65536)) {
      $all .= $some;
      exit 1 if length($all) > 65536;
    }
    print $all;' "$1"
}

# vps_ping <file>: GET the URL the file holds (a healthchecks.io ping), and
# true when it answered 2xx. Nothing of the URL is printed; without one
# (vps_url_config) it is a failure and nothing is sent. --retry-max-time
# bounds the retries, whatever Retry-After says (#5082, and vps_ntfy_push
# below): with one last try of --max-time, it is over within 30 seconds.
vps_ping() {
  local config
  config="$(vps_url_config "$1")" || return 1
  printf '%s\n' "${config}" |
    curl -fsS --proto '=https' --tlsv1.2 --max-time 10 --retry 3 --retry-max-time 20 \
      -o /dev/null --config - > /dev/null 2>&1
}

# vps_ntfy_push <file> <title> <message>: push to the ntfy topic whose URL the
# file holds, and true when ntfy took it. Over IPv4 first (#5070): ntfy.sh
# counts its free daily quota per IPv4 address, but per /64 over IPv6, and a
# provider can put many customers' servers in one /64, so a neighbour can have
# used it up. curl left alone prefers IPv6. IPv6 is tried when IPv4 fails.
# login-push.sh does the same by itself: it reads no other file.
# --retry-max-time is what bounds the retries: ntfy's 429 for a used-up quota
# can carry a Retry-After of hours, which curl's --retry sleeps through and
# --max-time does not cap. curl gives up at once on a wait past the bound.
vps_ntfy_push() {
  local config family
  config="$(vps_url_config "$1")" || return 1
  for family in -4 -6; do
    printf '%s\n' "${config}" |
      curl "${family}" -fsS --proto '=https' --tlsv1.2 --max-time 10 --retry 3 --retry-max-time 20 \
        -o /dev/null -H "Title: $2" -H 'Priority: high' -H 'Tags: warning' --data-raw "$3" --config - > /dev/null 2>&1 &&
      return 0
  done
  return 1
}

# vps_snapshot_epoch <name>: when the backup service took a local snapshot,
# from its name (snapshot-2026-12-06T06-00-00-000Z), as Unix seconds. False
# for any other name.
vps_snapshot_epoch() {
  [[ "$1" =~ ^snapshot-([0-9]{4}-[0-9]{2}-[0-9]{2})T([0-9]{2})-([0-9]{2})-([0-9]{2})-([0-9]{3})Z$ ]] || return 1
  vps_iso_epoch "${BASH_REMATCH[1]}T${BASH_REMATCH[2]}:${BASH_REMATCH[3]}:${BASH_REMATCH[4]}.${BASH_REMATCH[5]}Z"
}

# The fewest days security.txt's Expires may still be ahead (#3733, #3882).
# Once it has passed the instance answers 404 for the file and keeps running,
# so nothing else says so: deploy.sh refuses a deploy with this few left, and
# check.sh's two lines (--outside, and --inside, which the daily check runs)
# FAIL. Their names say 30: keep them together.
# shellcheck disable=SC2034 # read by the scripts that source this file
VPS_SECURITY_TXT_MIN_DAYS=30

# vps_iso_epoch <time>: an RFC 3339 time as restic writes it (fractional
# seconds, `Z` or an offset), as Unix seconds. Arithmetic, not `date -d`,
# which a Mac's date does not have. False for anything else.
#
# Every field is range-checked (#3899): month 01-12, a day that month has
# (29 February only in a leap year), hour 00-23, minute and second 00-59, and
# an offset no further than 14:00 either way with minutes 00-59. Node's
# Date.parse, which the instance reads OYL_INSTANCE_SECURITY_EXPIRES with,
# refuses month 13, a day or month of 00, hour 25 and second 60; a check here
# that let them through passed the deploy preflight with a typo the instance
# then refused at start, which sets off the rollback. Where this is STRICTER
# than Date.parse (31 April, 30 February, hour 24, an offset past 14:00,
# which no time zone has), it refuses a value the instance would have read:
# a refusal before anything changes, never one after.
vps_iso_epoch() {
  local y mo d h mi s tz oh om off=0 last
  [[ "$1" =~ ^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$ ]] ||
    return 1
  y=$((10#${BASH_REMATCH[1]}))
  mo=$((10#${BASH_REMATCH[2]}))
  d=$((10#${BASH_REMATCH[3]}))
  h=$((10#${BASH_REMATCH[4]}))
  mi=$((10#${BASH_REMATCH[5]}))
  s=$((10#${BASH_REMATCH[6]}))
  tz="${BASH_REMATCH[8]}"
  [ "${mo}" -ge 1 ] && [ "${mo}" -le 12 ] || return 1
  case "${mo}" in
    2)
      last=28
      if [ $((y % 4)) -eq 0 ] && { [ $((y % 100)) -ne 0 ] || [ $((y % 400)) -eq 0 ]; }; then last=29; fi
      ;;
    4 | 6 | 9 | 11) last=30 ;;
    *) last=31 ;;
  esac
  [ "${d}" -ge 1 ] && [ "${d}" -le "${last}" ] || return 1
  [ "${h}" -le 23 ] && [ "${mi}" -le 59 ] && [ "${s}" -le 59 ] || return 1
  if [ "${tz}" != Z ]; then
    oh=$((10#${tz:1:2}))
    om=$((10#${tz:4:2}))
    [ "${om}" -le 59 ] && [ $((oh * 60 + om)) -le $((14 * 60)) ] || return 1
    off=$((oh * 3600 + om * 60))
    [ "${tz:0:1}" = - ] && off=$((-off))
  fi
  printf '%s' $(($(_vps_civil_epoch "${y}" "${mo}" "${d}" "${h}" "${mi}" "${s}") - off))
}

# _vps_civil_epoch <year> <month> <day> <hour> <minute> <second>: the UTC time
# as Unix seconds, with no range check: a day past the month's end runs on
# into the next month, as JavaScript's Date does (vps_year_ahead_epoch needs
# that). Days since 1970-01-01, the civil-calendar algorithm: the year starts
# in March, so the leap day is the year's last.
_vps_civil_epoch() {
  local y="$1" mo="$2" d="$3" era yoe mp doy doe
  [ "${mo}" -le 2 ] && y=$((y - 1))
  era=$((y / 400))
  yoe=$((y - era * 400))
  mp=$(((mo + 9) % 12))
  doy=$(((153 * mp + 2) / 5 + d - 1))
  doe=$((yoe * 365 + yoe / 4 - yoe / 100 + doy))
  printf '%s' $(((era * 146097 + doe - 719468) * 86400 + $4 * 3600 + $5 * 60 + $6))
}

# vps_year_ahead_epoch: this moment a year on, as Unix seconds, as the
# instance reckons the limit at start (security-txt.ts: the UTC year plus
# one, so 29 February runs on to 1 March). Read from the clock now: a check
# made before the instance starts reckons from an earlier moment, so it never
# allows a time the start refuses.
vps_year_ahead_epoch() {
  local y mo d h mi s
  read -r y mo d h mi s <<< "$(date -u '+%Y %m %d %H %M %S')"
  _vps_civil_epoch $((10#${y} + 1)) $((10#${mo})) $((10#${d})) $((10#${h})) $((10#${mi})) $((10#${s}))
}

# The longest security.txt contact the instance accepts, in characters
# (security-txt.ts, MAXIMUM_CONTACT_LENGTH).
VPS_SECURITY_TXT_CONTACT_MAX=500

# vps_security_txt_contact_ok <value>: true when the value, trimmed, is a
# contact the instance accepts at start (security-txt.ts, contactOf): a
# `mailto:` address by the instance's own rule, or an `https:` URL with no
# user name or password (#3899). The instance asks the WHATWG URL parser,
# which no shell can repeat, so the URL form here is a narrower one that
# parser always takes: a host of letters, digits and hyphens in dotted labels
# whose last label starts with a letter (one that is all digits, or 0x and
# hex, is read as an IPv4 address and may be refused), a port up to 65535,
# then printable ASCII after a `/`, `?` or `#`; a length in bytes. Anything else is refused,
# which may refuse a URL the instance would take (an IPv6 literal, a non-ASCII
# host): before anything changes, never after. Never printed.
vps_security_txt_contact_ok() {
  # Byte by byte, whatever the caller's locale: a range or a length in a
  # UTF-8 locale is not the ASCII one meant here.
  local LC_ALL=C value lower port
  local mailbox='^[A-Za-z0-9.!#$*+/=^_`{|}~-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$'
  local label='[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?'
  local url="^https://((${label}[.])*[A-Za-z]([A-Za-z0-9-]*[A-Za-z0-9])?)(:([0-9]{1,5}))?([/?#][[:graph:]]*)?\$"
  value="$(vps_trim "$1")"
  [ -n "${value}" ] && [ "${#value}" -le "${VPS_SECURITY_TXT_CONTACT_MAX}" ] || return 1
  case "${value}" in *[[:space:]]*) return 1 ;; esac
  lower="$(printf '%s' "${value}" | tr '[:upper:]' '[:lower:]')"
  case "${lower}" in
    mailto:*) [[ "${value:7}" =~ ${mailbox} ]] ;;
    https://*)
      [[ "${lower}" =~ ${url} ]] || return 1
      port="${BASH_REMATCH[6]}"
      [ -z "${port}" ] || [ "$((10#${port}))" -le 65535 ]
      ;;
    *) return 1 ;;
  esac
}

# vps_security_txt_refusal <contact> <expires>: true when the instance would
# start with these two settings (security-txt.ts, readSecurityTxtSettings);
# otherwise false, printing which refusal it is, a word and never a value:
#   expires-alone   Expires set, Contact not
#   contact-alone   Contact set, Expires not
#   contact         not a contact vps_security_txt_contact_ok takes
#   form            Expires is not a time vps_iso_epoch takes
#   far             Expires is more than a year ahead (vps_year_ahead_epoch)
# Neither set is no file: true. An Expires that has passed is not refused
# here, as the instance does not refuse it: deploy.sh adds that (#3882).
# security-txt.preflight.test.ts runs this against the instance's own reader
# (#3899): every pair the instance refuses, this refuses.
vps_security_txt_refusal() {
  local contact expires epoch
  contact="$(vps_trim "$1")"
  expires="$(vps_trim "$2")"
  [ -n "${contact}" ] || [ -n "${expires}" ] || return 0
  if [ -z "${contact}" ]; then
    printf 'expires-alone'
  elif [ -z "${expires}" ]; then
    printf 'contact-alone'
  elif ! vps_security_txt_contact_ok "${contact}"; then
    printf 'contact'
  elif ! epoch="$(vps_iso_epoch "${expires}")"; then
    printf 'form'
  elif [ "${epoch}" -gt "$(vps_year_ahead_epoch)" ]; then
    printf 'far'
  else
    return 0
  fi
  return 1
}

# vps_trim <value>: the value without leading or trailing white space, as the
# instance trims each setting (String.prototype.trim) before it reads it.
vps_trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "${value}"
}
