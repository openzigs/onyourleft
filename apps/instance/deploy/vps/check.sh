#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check.sh -- the hosted box's re-runnable security checklist (#3728, epic #3507).
#
#   bash check.sh --outside <host>   # off the box: what the internet can see
#   sudo bash check.sh --inside      # on the box, over the tailnet
#
# One PASS or FAIL line per check, and a non-zero exit when any check FAILs.
# It prints NO address, tailnet name, version or secret, not even in a FAIL
# line: its output may be quoted in a pull request as evidence, and the hosted
# deploy rules allow PASS/FAIL lines and timings there and nothing else. A FAIL
# names where to look (a file, a container), never what it found.
#
# This is the skeleton the later pieces of #3507 extend: the compose file,
# backups and alerting each add their own checks here. The off-box backup's
# three (#3731) ask restic and B2 over the network, with the credentials in
# secrets-restic/ beside this file, and print nothing either answered.
#
# --outside <host> needs `dig`, `nc`, `curl` and an OpenSSL 3.5 or later
# (`openssl` on PATH, or OYL_VPS_OPENSSL: a Mac's own is LibreSSL, so
# Homebrew's openssl@3), and the box's addresses in
# the environment (never on the command line, where shell history keeps them):
#   OYL_VPS_EXPECT_IPV4          the address the A record must name
#   OYL_VPS_EXPECT_IPV6          the address the AAAA record must name
#   OYL_VPS_VALIDATING_RESOLVER  the DNSSEC-validating resolver to ask
#                                (default: one.one.one.one)
#   OYL_VPS_MAIL_DOMAIN          the instance's sending subdomain (#3735), or
#                                `none` when it sends no mail; unset is a FAIL
#   OYL_VPS_NO_MAIL_NAMES        other names that send no mail, comma-separated,
#                                each of which must say v=spf1 -all, or `none`
#                                when there are none; unset is a FAIL
# Run it from a network with IPv6: a TCP scan from one without finds every
# IPv6 port closed and cannot tell that from a firewall. So before the IPv6
# scan it connects to the validating resolver's name over IPv6 (port 443), and
# when that fails both IPv6 scan lines FAIL with "no IPv6 route from here":
# never a PASS for a scan that could not have seen anything.
#
# --inside runs as root on the box. Over the tailnet, because once bootstrap.sh
# has closed its window that is the only way in.
#
# OYL_VPS_TEST_ROOT is for the suite (check.test.sh) and empty on the box: a
# directory standing in for `/`. There is no switch that runs fewer lines:
# --inside runs every one (#3877). The suite runs a cut-down copy of this
# file when a case is about a few of them.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

R="${OYL_VPS_TEST_ROOT:-}"

# --- outside ---------------------------------------------------------------

# Every TCP port the outside scan knocks on. Anything here that answers, other
# than 80 and 443, is a FAIL. The usual services (SSH, mail, DNS, file
# sharing, databases), Docker's API and swarm ports, and every port this
# project's stack listens on inside the box (the instance, metrics, the
# embedding model): if one of those answers from outside, a container
# published it past the firewall.
SCAN_PORTS="21 22 23 25 53 80 110 111 135 139 143 443 445 465 587 993 995 2375 2376 2377 3000 3306 4317 4318 5000 5432 6379 7946 8000 8080 8443 8787 9000 9090 9100 9443 11434 12345"
OPEN_PORTS="80 443"
SCAN_SECONDS=3

# The BSD nc on a Mac bounds the connect with -G; -w alone bounds only idle.
NC_CONNECT=()
nc_setup() {
  if grep -q -- ' -G ' <<< "$(nc -h 2>&1)"; then NC_CONNECT=(-G "${SCAN_SECONDS}"); fi
}

# probe_tcp <address> <port>: true when the port accepts a connection.
probe_tcp() {
  nc -z -w "${SCAN_SECONDS}" ${NC_CONNECT[@]+"${NC_CONNECT[@]}"} "$1" "$2" > /dev/null 2>&1
}

# scan <address...>: print each port in SCAN_PORTS that answers on any of the
# addresses, once. The probes run side by side: a dropped port waits out its
# timeout, and one after another that is minutes.
scan() {
  local tmp address port
  tmp="$(mktemp -d)"
  for address in "$@"; do
    for port in ${SCAN_PORTS}; do
      (probe_tcp "${address}" "${port}" && : > "${tmp}/${port}") &
    done
  done
  wait
  for port in ${SCAN_PORTS}; do
    [ -e "${tmp}/${port}" ] && printf '%s\n' "${port}"
  done
  rm -rf "${tmp}"
}

# same_set <list a> <list b>: true when both name the same addresses.
same_set() {
  local x y found
  [ -n "$1" ] && [ -n "$2" ] || return 1
  for x in $1; do
    found=0
    for y in $2; do vps_same_address "${x}" "${y}" && found=1; done
    [ "${found}" -eq 1 ] || return 1
  done
  for y in $2; do
    found=0
    for x in $1; do vps_same_address "${x}" "${y}" && found=1; done
    [ "${found}" -eq 1 ] || return 1
  done
}

# ipv6_route <name>: true when this machine can open a TCP connection to the
# name over IPv6 (port 443). A dual-stack public name, so a failure means no
# IPv6 route from here, not a firewall on the box.
ipv6_route() {
  nc -6 -z -w "${SCAN_SECONDS}" ${NC_CONNECT[@]+"${NC_CONNECT[@]}"} "$1" 443 > /dev/null 2>&1
}

scan_family() {
  local family="$1" open other port
  shift
  if [ "$#" -eq 0 ]; then
    vps_fail "outside: ${family} 22 closed" "no ${family} address to scan"
    vps_fail "outside: ${family} only 80 and 443 answer" "no ${family} address to scan"
    return
  fi
  if [ "${family}" = IPv6 ] && ! ipv6_route "${resolver}"; then
    vps_fail "outside: ${family} 22 closed" "no IPv6 route from here; run it from a network with IPv6"
    vps_fail "outside: ${family} only 80 and 443 answer" "no IPv6 route from here; run it from a network with IPv6"
    return
  fi
  open="$(scan "$@")"
  if grep -qx 22 <<< "${open}"; then
    vps_fail "outside: ${family} 22 closed"
  else
    vps_pass "outside: ${family} 22 closed"
  fi
  other=0
  for port in ${open}; do
    case " ${OPEN_PORTS} " in *" ${port} "*) ;; *) other=$((other + 1)) ;; esac
  done
  if [ "${other}" -eq 0 ]; then
    vps_pass "outside: ${family} only 80 and 443 answer"
  else
    vps_fail "outside: ${family} only 80 and 443 answer" "${other} other port(s) answer"
  fi
}

# caa_records <host>: the CAA set that governs the host, climbing the tree
# as RFC 8659 does: the host's own, else its parent's, up to the zone.
caa_records() {
  local name="$1" records
  while :; do
    records="$(dig +short CAA "${name}" 2> /dev/null | grep -E '^[0-9]+ +[A-Za-z]+ ')"
    if [ -n "${records}" ]; then
      printf '%s\n' "${records}"
      return 0
    fi
    case "${name}" in *.*.*) name="${name#*.}" ;; *) return 0 ;; esac
  done
}

# caa_ok: read the CAA set on stdin; true when it has at least one `issue`
# record and every `issue` or `issuewild` record either refuses issuance
# (`";"`) or names both the ACME account (`accounturi=`) and the validation
# methods (`validationmethods=`). One `issue` record without them would let
# any account at that CA issue for the name.
caa_ok() {
  local flags tag value issue=0
  while read -r flags tag value; do
    [ -n "${flags}" ] || continue
    case "${tag}" in
      issue | issuewild) ;;
      *) continue ;;
    esac
    [ "${value}" = '";"' ] && continue
    case "${value}" in *accounturi=*) ;; *) return 1 ;; esac
    case "${value}" in *validationmethods=*) ;; *) return 1 ;; esac
    [ "${tag}" = issue ] && issue=1
  done
  [ "${issue}" -eq 1 ]
}

# txt_records <name>: the name's TXT records, one per line, each record's
# strings joined into one as SPF and DMARC read them (RFC 7208 3.3).
txt_records() {
  dig +short TXT "$1" 2> /dev/null | sed -e 's/" "//g' -e 's/^"//' -e 's/"$//'
}

# dmarc_tag <tag>: the value of one tag of the DMARC record on stdin, in
# lower case and trimmed; nothing when the record has no such tag.
dmarc_tag() {
  tr ';' '\n' | tr '[:upper:]' '[:lower:]' \
    | sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\([^[:space:]]*\)[[:space:]]*$/\1/p" | head -n 1
}

# dmarc_doubled: true when the DMARC record on stdin writes any tag twice
# (#3981). dmarc_tag reads the first, and a receiver may read another.
dmarc_doubled() {
  local doubled
  doubled="$(tr ';' '\n' | tr '[:upper:]' '[:lower:]' \
    | sed -n 's/^[[:space:]]*\([a-z0-9_]*\)[[:space:]]*=.*/\1/p' | sort | uniq -d)"
  [ -n "${doubled}" ]
}

# dmarc_has_tag <tag>: true when the DMARC record on stdin writes the tag at
# all, its value readable or not (#3981): dmarc_tag prints nothing for both a
# tag left out and one whose value it cannot read.
dmarc_has_tag() {
  local found
  found="$(tr ';' '\n' | tr '[:upper:]' '[:lower:]' | sed -n "s/^[[:space:]]*$1[[:space:]]*=.*/x/p")"
  [ -n "${found}" ]
}

# dmarc_records <name>: the DMARC records published for the name, one per line.
dmarc_records() {
  txt_records "_dmarc.$1" | grep -iE '^v[[:space:]]*=[[:space:]]*DMARC1[[:space:]]*(;|$)'
}

# org_domain <host>: the host's organisational domain as dmarc_held_back's
# climb ends on it, its last two labels (the public suffix list is not read).
# Under a two-label public suffix (box.example.co.uk) that is the suffix
# (co.uk), and the line that reads it reads the suffix's DMARC record in the
# domain's place: it FAILs if the suffix publishes none, and if the suffix
# publishes one of its own (some do), it PASSes or FAILs on that record
# whatever the domain's says (#3981). docs/self-hosting/vps.md 4.1 says to
# read the domain's record by hand under such a suffix.
org_domain() {
  local name="$1"
  while :; do
    case "${name}" in *.*.*) name="${name#*.}" ;; *) break ;; esac
  done
  printf '%s' "${name}"
}

# dmarc_one <name> <what>: the name's one DMARC record, printed. With none, or
# two (RFC 7489 6.6.3: then neither applies), it prints why instead, naming the
# name only as <what>, and fails.
dmarc_one() {
  local records
  records="$(dmarc_records "$1")"
  if [ -z "${records}" ]; then
    printf 'no DMARC record on %s' "$2"
    return 1
  fi
  if [ "$(grep -c '' <<< "${records}")" -ne 1 ]; then
    printf 'two DMARC records on %s: neither applies' "$2"
    return 1
  fi
  printf '%s' "${records}"
}

# dmarc_subdomains_rejected <host> (#3735): true when the organisational
# domain's own DMARC record says sp=reject, applied to all mail. dmarc_held_back
# lets quarantine, or a p= standing in for a missing sp=, hold mail back; this
# line asks for the runbook's end state, written out, so it stays red while
# the domain is still at quarantine. A host's own record does not stand in
# for it: the domain's covers every other name below it. Prints the reason
# for a FAIL and never a record.
dmarc_subdomains_rejected() {
  local record
  record="$(dmarc_one "$(org_domain "$1")" 'the domain')" || {
    printf '%s' "${record}"
    return 1
  }
  if [ "$(dmarc_tag sp <<< "${record}")" != reject ]; then
    printf "the domain's DMARC record has no sp=reject"
    return 1
  fi
  case "$(dmarc_tag pct <<< "${record}")" in '' | 100) ;; *)
    printf "the domain's DMARC record has pct= below 100"
    return 1
    ;;
  esac
}

# dmarc_mail_aligned <mail subdomain> (#3735): true when the sending
# subdomain's one DMARC record holds mail back (p= reject or quarantine, all
# of it) with adkim=s, the DKIM signature the mail subdomain's own, and aspf
# relaxed: a provider's bounce domain is a name below the mail subdomain,
# which aligns only relaxed. A missing adkim= or aspf= is r (RFC 7489 6.3), so
# adkim= must be written and aspf= may be left out. Its sp= holds mail back
# too, or is left out; one written with no readable value is refused as
# sp=bogus is (#3981). Under RFC 7489 the domain's sp= covers the names below
# the mail subdomain; a receiver that walks up the tree (DMARCbis) reads this
# record's sp=, or its p=, for them. A tag written twice is refused: which one
# a receiver reads is not known. Prints the reason for a FAIL and never a
# record or the name.
dmarc_mail_aligned() {
  local record sp
  record="$(dmarc_one "$1" 'the mail subdomain')" || {
    printf '%s' "${record}"
    return 1
  }
  if dmarc_doubled <<< "${record}"; then
    printf "the mail subdomain's DMARC record writes a tag twice"
    return 1
  fi
  case "$(dmarc_tag p <<< "${record}")" in reject | quarantine) ;; *)
    printf "the mail subdomain's DMARC p= is not reject or quarantine"
    return 1
    ;;
  esac
  sp="$(dmarc_tag sp <<< "${record}")"
  if [ -z "${sp}" ] && dmarc_has_tag sp <<< "${record}"; then
    sp=unreadable
  fi
  case "${sp}" in '' | reject | quarantine) ;; *)
    printf "the mail subdomain's DMARC sp= is not reject or quarantine"
    return 1
    ;;
  esac
  case "$(dmarc_tag pct <<< "${record}")" in '' | 100) ;; *)
    printf "the mail subdomain's DMARC record has pct= below 100"
    return 1
    ;;
  esac
  if [ "$(dmarc_tag adkim <<< "${record}")" != s ]; then
    printf "the mail subdomain's DMARC record has no adkim=s"
    return 1
  fi
  case "$(dmarc_tag aspf <<< "${record}")" in '' | r) ;; *)
    printf "the mail subdomain's DMARC aspf= is not r"
    return 1
    ;;
  esac
}

# dmarc_held_back <host> (#3906): true when mail forged from the host, or from
# any name under its domain, is held back. A receiver takes the host's own
# DMARC record, else its organisational domain's, whose sp= (or p= when it
# has no sp=) governs the names below it (RFC 7489 6.6.3). The public suffix
# list is not read here, so it climbs from the host to its last two labels as
# caa_records does, and every record it meets must hold mail back with both
# p= and sp= (reject or quarantine) and pct= 100 or absent. At least one must
# be found, and a name with two DMARC records has none (RFC 7489 6.6.3).
# Prints the reason for a FAIL and never a record: it may name an address.
dmarc_held_back() {
  local name="$1" records found=0 policy subdomain pct
  while :; do
    records="$(dmarc_records "${name}")"
    if [ -n "${records}" ]; then
      if [ "$(grep -c '' <<< "${records}")" -ne 1 ]; then
        printf 'two DMARC records on one name: neither applies'
        return 1
      fi
      found=1
      policy="$(dmarc_tag p <<< "${records}")"
      subdomain="$(dmarc_tag sp <<< "${records}")"
      pct="$(dmarc_tag pct <<< "${records}")"
      case "${policy}" in reject | quarantine) ;; *)
        printf 'a DMARC record whose p= is not reject or quarantine'
        return 1
        ;;
      esac
      case "${subdomain:-${policy}}" in reject | quarantine) ;; *)
        printf 'a DMARC record whose sp= is not reject or quarantine'
        return 1
        ;;
      esac
      case "${pct:-100}" in 100) ;; *)
        printf 'a DMARC record with pct= below 100'
        return 1
        ;;
      esac
    fi
    case "${name}" in *.*.*) name="${name#*.}" ;; *) break ;; esac
  done
  [ "${found}" -eq 1 ] || {
    printf 'no DMARC record on the host or its domain'
    return 1
  }
}

# spf_sends_none <host> (#3906): true when the host has exactly one SPF
# record and it is `v=spf1 -all`: no server may send as it. Two SPF records
# are a permerror (RFC 7208 4.5), which a receiver may treat as none: their
# lines, joined, can never read as the one record.
spf_sends_none() {
  local records
  records="$(txt_records "$1" | grep -iE '^v=spf1([[:space:]]|$)')"
  [ "$(tr '[:upper:]' '[:lower:]' <<< "${records}" | tr -s '[:space:]' ' ' | sed 's/ $//')" = 'v=spf1 -all' ]
}

# cloudflare_ranges: Cloudflare's published ranges, both families, fetched
# now rather than written here: the list changes, and a public range written
# into a host-neutral template is exactly what REL004 refuses.
cloudflare_ranges() {
  curl -fsS --proto '=https' --tlsv1.2 --max-time 20 https://www.cloudflare.com/ips-v4 \
    && printf '\n' \
    && curl -fsS --proto '=https' --tlsv1.2 --max-time 20 https://www.cloudflare.com/ips-v6
}

# check_mail_dns <host> (#3735): the mail runbook's records (vps.md 2.1 and
# 5.5). The domain's DMARC says sp=reject; the mail subdomain's DMARC
# (OYL_VPS_MAIL_DOMAIN) aligns DKIM strictly and SPF relaxed, a line that
# FAILs while the variable is unset and is left out with it `none`, for an
# instance that sends no mail; and every name in OYL_VPS_NO_MAIL_NAMES has
# the one SPF record v=spf1 -all, a line that FAILs while the variable is
# unset and is left out with it `none` (#3981). Each name must pass
# valid_name before dig is given it. No line names a name: a FAIL gives a
# name's place in the list.
check_mail_dns() {
  local why mail="${OYL_VPS_MAIL_DOMAIN:-}" names name n=0 bad=0 invalid=0 list=()
  local sp_line="outside: the domain's DMARC rejects mail forged from the names below it (sp=reject)"
  local mail_line="outside: the mail subdomain's DMARC holds mail back with adkim=s and aspf=r"
  local spf_line="outside: SPF says each other name that sends no mail sends none (v=spf1 -all)"

  if why="$(dmarc_subdomains_rejected "$1")"; then
    vps_pass "${sp_line}"
  else
    vps_fail "${sp_line}" "${why}"
  fi

  if [ -z "${mail}" ]; then
    vps_fail "${mail_line}" "OYL_VPS_MAIL_DOMAIN is not set (none for an instance that sends no mail)"
  elif [ "${mail}" != none ]; then
    if ! valid_name "${mail}"; then
      vps_fail "${mail_line}" "OYL_VPS_MAIL_DOMAIN is not a name: letters, digits, dots and hyphens, not starting with - . + or @"
    elif why="$(dmarc_mail_aligned "${mail}")"; then
      vps_pass "${mail_line}"
    else
      vps_fail "${mail_line}" "${why}"
    fi
  fi

  names="${OYL_VPS_NO_MAIL_NAMES:-}"
  if [ -z "${names}" ]; then
    vps_fail "${spf_line}" "OYL_VPS_NO_MAIL_NAMES is not set (none when no other name sends no mail)"
    return 0
  fi
  [ "${names}" != none ] || return 0
  # Split on commas and spaces by read, not by an unquoted expansion, which
  # would also expand a `*` among them into the files here. read stops at the
  # first newline, so newlines, tabs and carriage returns are commas first: a
  # list written one name per line is read to its last name (#3981).
  names="${names//[$'\n\t\r']/,}"
  IFS=', ' read -r -a list <<< "${names}"
  for name in ${list[@]+"${list[@]}"}; do
    [ -n "${name}" ] || continue
    n=$((n + 1))
    if ! valid_name "${name}"; then
      [ "${invalid}" -ne 0 ] || invalid="${n}"
    elif [ "${bad}" -eq 0 ] && ! spf_sends_none "${name}"; then
      bad="${n}"
    fi
  done
  if [ "${n}" -eq 0 ]; then
    vps_fail "${spf_line}" "OYL_VPS_NO_MAIL_NAMES names no name"
  elif [ "${invalid}" -ne 0 ]; then
    vps_fail "${spf_line}" "name ${invalid} of OYL_VPS_NO_MAIL_NAMES is not a name: letters, digits, dots and hyphens, not starting with - . + or @"
  elif [ "${bad}" -ne 0 ]; then
    vps_fail "${spf_line}" "name ${bad} of OYL_VPS_NO_MAIL_NAMES has an SPF record missing, doubled, or letting a server send"
  else
    vps_pass "${spf_line}"
  fi
}

outside() {
  local host="$1" resolver a aaaa ranges range address proxied flags why
  resolver="${OYL_VPS_VALIDATING_RESOLVER:-one.one.one.one}"
  a="$(dig +short A "${host}" 2> /dev/null | grep -E '^[0-9]+(\.[0-9]+){3}$' | sort -u)"
  aaaa="$(dig +short AAAA "${host}" 2> /dev/null | grep -E '^[0-9A-Fa-f:]+$' | grep ':' | sort -u)"

  if [ -z "${OYL_VPS_EXPECT_IPV4:-}" ]; then
    vps_fail "outside: A resolves to the box" "OYL_VPS_EXPECT_IPV4 is not set"
  elif same_set "${a}" "${OYL_VPS_EXPECT_IPV4//,/ }"; then
    vps_pass "outside: A resolves to the box"
  else
    vps_fail "outside: A resolves to the box"
  fi
  if [ -z "${OYL_VPS_EXPECT_IPV6:-}" ]; then
    vps_fail "outside: AAAA resolves to the box" "OYL_VPS_EXPECT_IPV6 is not set"
  elif same_set "${aaaa}" "${OYL_VPS_EXPECT_IPV6//,/ }"; then
    vps_pass "outside: AAAA resolves to the box"
  else
    vps_fail "outside: AAAA resolves to the box"
  fi

  ranges="$(cloudflare_ranges 2> /dev/null | grep -E '^[0-9A-Fa-f.:]+/[0-9]+$')"
  if [ -z "${ranges}" ]; then
    vps_fail "outside: DNS only, no address in Cloudflare's ranges" "could not fetch Cloudflare's ranges"
  elif [ -z "${a}${aaaa}" ]; then
    vps_fail "outside: DNS only, no address in Cloudflare's ranges" "no address resolved"
  else
    proxied=0
    for address in ${a} ${aaaa}; do
      for range in ${ranges}; do
        case "${address}" in
          *:*) case "${range}" in *:*) vps_in_cidr6 "${address}" "${range}" && proxied=1 ;; esac ;;
          *) case "${range}" in *:*) ;; *) vps_in_cidr4 "${address}" "${range}" && proxied=1 ;; esac ;;
        esac
      done
    done
    if [ "${proxied}" -eq 0 ]; then
      vps_pass "outside: DNS only, no address in Cloudflare's ranges"
    else
      vps_fail "outside: DNS only, no address in Cloudflare's ranges" "the record is proxied"
    fi
  fi

  nc_setup
  # shellcheck disable=SC2086 # one address per word
  scan_family IPv4 ${a}
  # shellcheck disable=SC2086
  scan_family IPv6 ${aaaa}

  # A here-string, not a pipe: caa_ok stops at the first bad record, and a
  # pipe would leave caa_records writing into a closed pipe (see vps_leaked).
  if caa_ok <<< "$(caa_records "${host}")"; then
    vps_pass "outside: CAA with accounturi and validationmethods"
  else
    vps_fail "outside: CAA with accounturi and validationmethods"
  fi

  flags="$(dig +dnssec +adflag A "${host}" "@${resolver}" 2> /dev/null | grep -E '^;; flags:' | head -n 1)"
  flags="${flags#;; flags:}"
  flags="${flags%%;*}"
  case " ${flags} " in
    *" ad "*) vps_pass "outside: DNSSEC AD flag set by a validating resolver" ;;
    *) vps_fail "outside: DNSSEC AD flag set by a validating resolver" ;;
  esac

  if why="$(dmarc_held_back "${host}")"; then
    vps_pass "outside: DMARC rejects or quarantines mail forged from the host and its domain"
  else
    vps_fail "outside: DMARC rejects or quarantines mail forged from the host and its domain" "${why}"
  fi
  if spf_sends_none "${host}"; then
    vps_pass "outside: SPF says the host sends no mail (v=spf1 -all)"
  else
    vps_fail "outside: SPF says the host sends no mail (v=spf1 -all)" "the host's SPF record is missing, doubled, or lets a server send"
  fi
  check_mail_dns "${host}"

  check_edge "${host}"
  check_pq_tls "${host}"
  check_security_txt "${host}"
}

# The TLS group a client offering only hybrid post-quantum key exchange must
# get (#3902): X25519 with ML-KEM-768, the group the Caddyfile names first.
PQ_TLS_GROUP=X25519MLKEM768

# How long one `openssl s_client` may take, answer and all (#3919): it has no
# bound of its own, and a server that takes the connection and says nothing
# holds it until the connection drops. OYL_VPS_TLS_WAIT_SECONDS is for the
# suite; anything but a whole number of seconds is the default.
TLS_WAIT_SECONDS=15
[[ "${OYL_VPS_TLS_WAIT_SECONDS:-}" =~ ^[1-9][0-9]{0,2}$ ]] && TLS_WAIT_SECONDS="${OYL_VPS_TLS_WAIT_SECONDS}"

# bounded <command...>: the command, its input /dev/null, killed if it has not
# ended after TLS_WAIT_SECONDS. Its status, or the kill's. A Mac has no
# `timeout`, and --outside runs there.
bounded() {
  local pid watchdog status
  "$@" < /dev/null &
  pid=$!
  (sleep "${TLS_WAIT_SECONDS}" && kill "${pid}") > /dev/null 2>&1 &
  watchdog=$!
  wait "${pid}"
  status=$?
  kill "${watchdog}" 2> /dev/null
  wait "${watchdog}" 2> /dev/null
  return "${status}"
}

# pq_openssl: the OpenSSL to ask with, OYL_VPS_OPENSSL or else `openssl` on
# PATH, when it is OpenSSL 3.5 or later (the first that knows the group).
# False otherwise: a Mac's own openssl is LibreSSL, whatever its number, and
# a client that does not know the group cannot offer it alone.
pq_openssl() {
  local client="${OYL_VPS_OPENSSL:-openssl}" version
  command -v "${client}" > /dev/null 2>&1 || return 1
  version="$("${client}" version 2> /dev/null)"
  [[ "${version}" =~ ^OpenSSL\ ([0-9]+)\.([0-9]+)[.\ ] ]] || return 1
  [ "${BASH_REMATCH[1]}" -gt 3 ] || { [ "${BASH_REMATCH[1]}" -eq 3 ] && [ "${BASH_REMATCH[2]}" -ge 5 ]; } || return 1
  printf '%s' "${client}"
}

# check_pq_tls <host>: a TLS 1.3 handshake offering ONLY the hybrid group
# completes on it (#3902). A server with classical key exchange alone refuses
# the handshake, so nothing but the hybrid group can pass. Nothing it read is
# printed.
check_pq_tls() {
  local host="$1" name="outside: TLS key exchange is hybrid post-quantum (${PQ_TLS_GROUP})" client said
  if ! client="$(pq_openssl)"; then
    vps_fail "${name}" "no OpenSSL 3.5 or later to ask with: put one first on PATH, or name it in OYL_VPS_OPENSSL"
    return
  fi
  said="$(bounded "${client}" s_client -connect "${host}:443" -servername "${host}" -tls1_3 \
    -groups "${PQ_TLS_GROUP}" 2> /dev/null | tr -d '\r')"
  if grep -qx "Negotiated TLS1.3 group: ${PQ_TLS_GROUP}" <<< "${said}"; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "the handshake offering only ${PQ_TLS_GROUP} did not complete with it: classical key exchange only, or no answer"
  fi
}

# check_edge <host>: what Caddy answers the internet (#3729): HTTP redirects
# to HTTPS, the certificate is Let's Encrypt's, HSTS without includeSubDomains
# or preload, no Alt-Svc offering HTTP/3, and the instance's internal paths
# answer 404. Nothing it read is printed.
check_edge() {
  local host="$1" answer issuer headers sts path status not404=""
  answer="$(curl -sS -o /dev/null --proto '=http,https' --max-time 15 -w '%{http_code} %{redirect_url}' \
    "http://${host}/" 2> /dev/null)"
  case "${answer}" in
    "301 https://${host}/"* | "308 https://${host}/"*) vps_pass "outside: HTTP redirects to HTTPS" ;;
    *) vps_fail "outside: HTTP redirects to HTTPS" ;;
  esac

  issuer="$(bounded openssl s_client -connect "${host}:443" -servername "${host}" 2> /dev/null \
    | openssl x509 -noout -issuer 2> /dev/null)"
  if grep -qE "O ?= ?Let's Encrypt" <<< "${issuer}"; then
    vps_pass "outside: the certificate is issued by Let's Encrypt"
  else
    vps_fail "outside: the certificate is issued by Let's Encrypt"
  fi

  headers="$(curl -sS -D - -o /dev/null --proto '=https' --max-time 15 "https://${host}/" 2> /dev/null | tr -d '\r')"
  sts="$(grep -i '^strict-transport-security:' <<< "${headers}")"
  if [ -z "${headers}" ]; then
    vps_fail "outside: HSTS without includeSubDomains or preload" "no answer over HTTPS"
    vps_fail "outside: no Alt-Svc offering h3" "no answer over HTTPS"
  else
    if grep -qi 'max-age=[1-9]' <<< "${sts}" && ! grep -qiE 'includesubdomains|preload' <<< "${sts}"; then
      vps_pass "outside: HSTS without includeSubDomains or preload"
    else
      vps_fail "outside: HSTS without includeSubDomains or preload"
    fi
    if grep -qiE '^alt-svc:.*h3' <<< "${headers}"; then
      vps_fail "outside: no Alt-Svc offering h3"
    else
      vps_pass "outside: no Alt-Svc offering h3"
    fi
  fi

  for path in /metrics /admin /setup; do
    status="$(curl -sS -o /dev/null --proto '=https' --max-time 15 -w '%{http_code}' "https://${host}${path}" 2> /dev/null)"
    [ "${status}" = 404 ] || not404="${not404} ${path}"
  done
  if [ -z "${not404}" ]; then
    vps_pass "outside: /metrics, /admin and /setup answer 404"
  else
    vps_fail "outside: /metrics, /admin and /setup answer 404" "not 404:${not404}"
  fi
}

# The fewest days security.txt's Expires may still be ahead: lib.sh's, which
# deploy.sh holds too (#3882). Once it has passed the instance answers 404 for
# the file and keeps running, so these lines fail a month before.
SECURITY_TXT_MIN_DAYS="${VPS_SECURITY_TXT_MIN_DAYS}"
# The most: RFC 9116 section 2.5.5 asks for less than a year, and the
# instance refuses more than a year at start. 366 days, for a leap year.
SECURITY_TXT_MAX_DAYS=366

# check_security_txt <host>: /.well-known/security.txt (#3733, RFC 9116) is
# served 200 as text/plain, with a Contact that is https: or mailto:, a
# Canonical naming this host's own file, and exactly one Expires that is an
# RFC 3339 time more than SECURITY_TXT_MIN_DAYS and at most
# SECURITY_TXT_MAX_DAYS ahead. Nothing it read is printed: the contact is the
# operator's.
check_security_txt() {
  local host="$1" name='outside: security.txt is valid and more than 30 days from expiry'
  local answer trailer body expires epoch left
  answer="$(curl -sS --proto '=https' --max-time 15 -w '\n%{http_code} %{content_type}' \
    "https://${host}/.well-known/security.txt" 2> /dev/null | tr -d '\r')"
  trailer="$(tail -n 1 <<< "${answer}")"
  body="$(sed '$d' <<< "${answer}")"
  case "${trailer}" in
    '200 text/plain' | '200 text/plain;'*) ;;
    '200 '*)
      vps_fail "${name}" "not text/plain"
      return
      ;;
    *)
      vps_fail "${name}" "not served; set OYL_INSTANCE_SECURITY_CONTACT and OYL_INSTANCE_SECURITY_EXPIRES in .env, or a later Expires if it has passed"
      return
      ;;
  esac
  if ! grep -qE '^Contact: (https|mailto):' <<< "${body}"; then
    vps_fail "${name}" "no https: or mailto: Contact"
    return
  fi
  if ! grep -qxF "Canonical: https://${host}/.well-known/security.txt" <<< "${body}"; then
    vps_fail "${name}" "Canonical does not name this host's file; check OYL_INSTANCE_ORIGIN"
    return
  fi
  if [ "$(grep -c '^Expires: ' <<< "${body}")" -ne 1 ]; then
    vps_fail "${name}" "not exactly one Expires"
    return
  fi
  expires="$(sed -n 's/^Expires: //p' <<< "${body}")"
  if ! epoch="$(vps_iso_epoch "${expires}")"; then
    vps_fail "${name}" "Expires is not an RFC 3339 time"
    return
  fi
  left=$((epoch - $(date +%s)))
  if [ "${left}" -le $((SECURITY_TXT_MIN_DAYS * 86400)) ]; then
    vps_fail "${name}" "Expires is ${SECURITY_TXT_MIN_DAYS} days away or less; set a later OYL_INSTANCE_SECURITY_EXPIRES in .env and start the instance again"
  elif [ "${left}" -gt $((SECURITY_TXT_MAX_DAYS * 86400)) ]; then
    vps_fail "${name}" "Expires is more than a year away"
  else
    vps_pass "${name}"
  fi
}

# --- inside ----------------------------------------------------------------

# The ufw rules the box may hold, as `ufw status` writes their "To" column
# with any " (v6)" removed. Nothing else may ALLOW: no 443/udp (no HTTP/3 in
# the beta), and SSH only on the tailnet's interface.
UFW_ALLOWED="80/tcp|443/tcp|22/tcp on tailscale0"
# The same three, as ufw writes their IPv6 twins. Each must be there: a ufw
# with IPV6=no applies every rule to IPv4 only and leaves IPv6 open.
UFW_ALLOWED_V6="80/tcp (v6)|443/tcp (v6)|22/tcp (v6) on tailscale0"

check_ufw() {
  local status to action from rules want v6 bad=0 missing=0
  status="$(ufw status verbose 2> /dev/null)"
  if grep -qx 'Status: active' <<< "${status}" && grep -q '^Default: deny (incoming)' <<< "${status}"; then
    vps_pass "inside: ufw active, default deny incoming"
  else
    vps_fail "inside: ufw active, default deny incoming"
  fi
  if grep -qx 'Logging: off' <<< "${status}"; then
    vps_pass "inside: ufw logging off"
  else
    vps_fail "inside: ufw logging off"
  fi
  rules="$(vps_ufw_status_rules <<< "${status}")"
  while IFS='|' read -r to action from; do
    [ -n "${to}" ] || continue
    to="${to/ (v6)/}"
    case "${action}" in DENY* | REJECT* | *OUT | *FWD) continue ;; esac
    case "|${UFW_ALLOWED}|" in *"|${to}|"*) ;; *) bad=$((bad + 1)) ;; esac
  done <<< "${rules}"
  # An inactive ufw lists no rules, so this passes there; the line above fails.
  if [ "${bad}" -eq 0 ]; then
    vps_pass "inside: ufw allows only 80/tcp, 443/tcp and 22/tcp on tailscale0"
  else
    vps_fail "inside: ufw allows only 80/tcp, 443/tcp and 22/tcp on tailscale0" "${bad} other rule(s)"
  fi
  # IPv6: ufw manages it at all, and each allowed rule has its IPv6 twin.
  IFS='|' read -r -a v6 <<< "${UFW_ALLOWED_V6}"
  for want in "${v6[@]}"; do
    grep -qxF "${want}|ALLOW IN|Anywhere (v6)" <<< "${rules}" || missing=$((missing + 1))
  done
  if grep -qx 'IPV6=yes' "${R}/etc/default/ufw" 2> /dev/null && [ "${missing}" -eq 0 ]; then
    vps_pass "inside: ufw covers IPv6"
  else
    vps_fail "inside: ufw covers IPv6" "IPV6=yes in /etc/default/ufw, and the (v6) rules"
  fi
}

check_sshd() {
  local config
  config="$(sshd -T 2> /dev/null | tr '[:upper:]' '[:lower:]')"
  if grep -qx 'passwordauthentication no' <<< "${config}" \
    && grep -qx 'kbdinteractiveauthentication no' <<< "${config}"; then
    vps_pass "inside: sshd password and keyboard-interactive auth off"
  else
    vps_fail "inside: sshd password and keyboard-interactive auth off"
  fi
  if grep -qx 'permitrootlogin no' <<< "${config}"; then
    vps_pass "inside: sshd root login off"
  else
    vps_fail "inside: sshd root login off"
  fi
  # #3902: the key exchanges sshd offers, as it reads its whole configuration.
  if vps_ssh_kex_pq_only "$(sed -n 's/^kexalgorithms //p' <<< "${config}" | head -n 1)"; then
    vps_pass "inside: sshd offers only hybrid post-quantum key exchange"
  else
    vps_fail "inside: sshd offers only hybrid post-quantum key exchange" "a classical one too, or none: run bootstrap.sh, and check sshd_config.d for an earlier KexAlgorithms"
  fi
}

# ops_user: the ops user, the one name bootstrap.sh gives sshd's AllowUsers.
# False when it does not name exactly one.
ops_user() {
  local user
  user="$(sshd -T 2> /dev/null | sed -n 's/^allowusers //p')"
  case "${user}" in '' | *[!a-z0-9_-]*) return 1 ;; esac
  printf '%s' "${user}"
}

# #5084: a member of docker or lxd is root without a password, as one container
# that mounts `/` shows. bootstrap.sh refuses such an ops user; this notices a
# group added later. lxd counts with no LXD on the box (bootstrap.sh's header).
check_ops_groups() {
  local name="inside: the ops user is in neither the docker nor the lxd group" user groups group why=''
  if ! user="$(ops_user)"; then
    vps_fail "${name}" "sshd's AllowUsers does not name one user: run bootstrap.sh"
    return
  fi
  # Everybody is in a group of their own at least, so an empty list is no answer.
  if ! groups="$(id -nG "${user}" 2> /dev/null)" || [ -z "${groups}" ]; then
    vps_fail "${name}" "the groups of the user in sshd's AllowUsers could not be read"
    return
  fi
  for group in docker lxd; do
    case " ${groups} " in *" ${group} "*) why="${why:+${why} && }sudo gpasswd -d <ops user> ${group}" ;; esac
  done
  if [ -z "${why}" ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "that is root without a password: take it out, then reboot, because an open session keeps its groups: ${why}"
  fi
}

# #5067: a cloud image's own sudoers rule lets its first user be root without
# a password, so a stolen SSH key alone is root.
check_sudo_password() {
  local name="inside: sudo asks the ops user for a password" user
  if ! user="$(ops_user)"; then
    vps_fail "${name}" "sshd's AllowUsers does not name one user: run bootstrap.sh"
    return
  fi
  if vps_sudo_asks_password "${user}"; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "a rule gives root without one, or no rule gives it at all: docs/self-hosting/vps.md section 3.1, step 2"
  fi
}

# listeners: one `PROTO ADDRESS PORT PROCESS` line per listening socket, from
# `ss -Htulpn`. ADDRESS is `*` for every interface (0.0.0.0, ::, *), and
# loses its brackets and any `%interface`.
listeners() {
  local netid local_addr process addr port name
  while read -r netid _ _ _ local_addr _ process; do
    [ -n "${local_addr}" ] || continue
    port="${local_addr##*:}"
    addr="${local_addr%:*}"
    addr="${addr%%%*}"
    addr="${addr#[}"
    addr="${addr%]}"
    case "${addr}" in '*' | 0.0.0.0 | '::' | '[::]') addr='*' ;; esac
    name="$(sed -nE 's/^users:\(\("([^"]*)".*/\1/p' <<< "${process}")"
    printf '%s %s %s %s\n' "${netid}" "${addr}" "${port}" "${name:--}"
  done < <(ss -Htulpn 2> /dev/null)
}

# exempt_listener <proto> <port> <process>: the public sockets that are not a
# service anyone reaches. tailscaled's own WireGuard socket (UDP; ufw denies it
# inbound and it carries only authenticated, encrypted tailnet traffic), and
# the DHCP clients of systemd-networkd (UDP 68 and 546), which answer the
# provider's DHCP server and nothing else.
exempt_listener() {
  case "$1:$2:$3" in
    udp:*:tailscaled) return 0 ;;
    udp:68:systemd-network | udp:546:systemd-network) return 0 ;;
  esac
  return 1
}

check_listeners() {
  local all proto addr port name ssh=0 ssh_bad=0 public_bad=0
  all="$(listeners)"
  while read -r proto addr port name; do
    [ -n "${proto}" ] || continue
    if [ "${proto}" = tcp ] && [ "${port}" = 22 ]; then
      ssh=$((ssh + 1))
      if [ "${addr}" = '*' ] || ! vps_in_tailnet "${addr}"; then ssh_bad=$((ssh_bad + 1)); fi
    fi
    if [ "${addr}" = '*' ] || vps_public "${addr}"; then
      if [ "${proto}" = tcp ] && { [ "${port}" = 80 ] || [ "${port}" = 443 ]; }; then continue; fi
      exempt_listener "${proto}" "${port}" "${name}" && continue
      public_bad=$((public_bad + 1))
    fi
  done <<< "${all}"
  if [ "${ssh}" -gt 0 ] && [ "${ssh_bad}" -eq 0 ]; then
    vps_pass "inside: sshd listens only on the tailnet"
  else
    vps_fail "inside: sshd listens only on the tailnet"
  fi
  if [ -n "${all}" ] && [ "${public_bad}" -eq 0 ]; then
    vps_pass "inside: nothing public listens but 80 and 443"
  else
    vps_fail "inside: nothing public listens but 80 and 443" "${public_bad} other public socket(s)"
  fi
}

check_unattended() {
  local dump origins stamp
  dump="$(apt-config dump 2> /dev/null)"
  origins="$(grep -E '^Unattended-Upgrade::(Allowed-Origins|Origins-Pattern)' <<< "${dump}")"
  if [ "$(systemctl is-enabled unattended-upgrades 2> /dev/null)" = enabled ] \
    && grep -qx 'APT::Periodic::Unattended-Upgrade "1";' <<< "${dump}" \
    && grep -q -- '-security' <<< "${origins}" \
    && grep -qE 'origin=Docker|"Docker:' <<< "${origins}" \
    && grep -qE 'origin=Tailscale|"Tailscale:' <<< "${origins}"; then
    vps_pass "inside: unattended-upgrades on for security, Docker and Tailscale"
  else
    vps_fail "inside: unattended-upgrades on for security, Docker and Tailscale"
  fi
  stamp="${R}/var/lib/apt/periodic/unattended-upgrades-stamp"
  if [ -f "${stamp}" ] && [ -n "$(find "${stamp}" -mmin -2880 2> /dev/null)" ]; then
    vps_pass "inside: unattended-upgrades ran in the last 2 days"
  else
    vps_fail "inside: unattended-upgrades ran in the last 2 days"
  fi
}

check_core_and_swap() {
  if [ "$(sysctl -n kernel.core_pattern 2> /dev/null)" = '|/bin/false' ] \
    && [ "$(sysctl -n fs.suid_dumpable 2> /dev/null)" = 0 ]; then
    vps_pass "inside: core dumps off"
  else
    vps_fail "inside: core dumps off"
  fi
  if swapon --show --noheadings > /dev/null 2>&1 && [ -z "$(swapon --show --noheadings 2> /dev/null)" ]; then
    vps_pass "inside: swap off"
  else
    vps_fail "inside: swap off"
  fi
}

check_tailscale_ssh() {
  local prefs
  prefs="$(tailscale debug prefs 2> /dev/null)"
  if grep -qE '"RunSSH": *false' <<< "${prefs}"; then
    vps_pass "inside: Tailscale SSH off"
  else
    vps_fail "inside: Tailscale SSH off"
  fi
}

check_docker() {
  local daemon
  daemon="$(tr -d ' \t\n' < "${R}/etc/docker/daemon.json" 2> /dev/null)"
  if [ "$(docker info --format '{{.LoggingDriver}}' 2> /dev/null)" = local ] \
    && grep -q '"max-size":"' <<< "${daemon}"; then
    vps_pass "inside: docker log driver local with max-size"
  else
    vps_fail "inside: docker log driver local with max-size"
  fi
  if [ "$(docker network inspect bridge --format '{{.EnableIPv6}}' 2> /dev/null)" = true ] \
    && grep -q '"ipv6":true' <<< "${daemon}" && grep -q '"ip6tables":true' <<< "${daemon}"; then
    vps_pass "inside: docker IPv6 and ip6tables on"
  else
    vps_fail "inside: docker IPv6 and ip6tables on"
  fi
  # ufw does not govern a port Docker publishes: Docker writes its own nat
  # rules. So a published port binds loopback unless its compose file names
  # a public address, on the default bridge ("ip") and on every network
  # compose creates (default-network-opts), and the live bridge says so.
  if [ "$(docker network inspect bridge --format '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}' 2> /dev/null)" = 127.0.0.1 ] \
    && grep -q '"ip":"127.0.0.1"' <<< "${daemon}" \
    && grep -q '"default-network-opts":{"bridge":{"com.docker.network.bridge.host_binding_ipv4":"127.0.0.1"}}' <<< "${daemon}"; then
    vps_pass "inside: docker publishes ports on loopback unless told otherwise"
  else
    vps_fail "inside: docker publishes ports on loopback unless told otherwise"
  fi
}

# The per-source connection cap bootstrap.sh puts in Docker's DOCKER-USER
# chain (#3814, #3850): for IPv4 and IPv6 as the kernel holds it now, its
# rules whole and first in the chain, no rule in the chain logging, FORWARD
# still sending every packet through the chain, and its unit enabled so a
# reboot puts it back. And both commands on the nft backend (#3873): on
# iptables-legacy the review's rig saw Docker starting a container reset the
# counts. Ubuntu 24.04 ships nft; the version itself is never printed.
check_connection_cap() {
  local bad=0 name ipt
  name="inside: a per-source cap of ${VPS_CONNECTION_CAP} connections on 80 and 443 (${VPS_CONNECTION_CAP_48} an IPv6 /48), first in DOCKER-USER, both families, logging nothing"
  for ipt in iptables ip6tables; do
    case "$("${ipt}" --version 2> /dev/null)" in
      *' (nf_tables)') ;;
      *)
        vps_fail "${name}" "${ipt} is not on the nft backend, so the cap's counts are not to be trusted: docs/self-hosting/vps.md section 3"
        return
        ;;
    esac
  done
  iptables -S DOCKER-USER 2> /dev/null | vps_connection_cap_ok 4 || bad=$((bad + 1))
  ip6tables -S DOCKER-USER 2> /dev/null | vps_connection_cap_ok 6 || bad=$((bad + 1))
  iptables -S FORWARD 2> /dev/null | vps_forward_jumps_docker_user || bad=$((bad + 1))
  ip6tables -S FORWARD 2> /dev/null | vps_forward_jumps_docker_user || bad=$((bad + 1))
  [ "$(systemctl is-enabled onyourleft-connection-cap.service 2> /dev/null)" = enabled ] || bad=$((bad + 1))
  if [ "${bad}" -eq 0 ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "${bad} problem(s); run bootstrap.sh"
  fi
}

# read_log <file>: the file as text, decompressed if it was rotated with gzip.
read_log() {
  case "$1" in
    *.gz) gzip -dc "$1" 2> /dev/null ;;
    *) cat "$1" 2> /dev/null ;;
  esac
}

check_addresses() {
  local own file where id name found
  own="$(vps_own_addresses | sort -u | tr '\n' ' ')"

  # /var/log, every file, rotated ones too. Not /var/log/journal: the journal
  # is read through journalctl below, which decompresses it and lays its lines
  # out so the timesyncd skip can see the tag.
  where=""
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    if read_log "${file}" | vps_leaked "${own}" system; then where="${where} ${file#"${R}"}"; fi
  done < <(find "${R}/var/log" -path "${R}/var/log/journal" -prune -o -type f -print 2> /dev/null | sort)
  if [ ! -d "${R}/var/log" ]; then
    vps_fail "inside: no public address in /var/log" "/var/log not found"
  elif [ -z "${where}" ]; then
    vps_pass "inside: no public address in /var/log"
  else
    vps_fail "inside: no public address in /var/log" "in${where}"
  fi

  if ! journalctl --no-pager -q -n 1 > /dev/null 2>&1; then
    vps_fail "inside: no public address in the journal" "journalctl could not read the journal"
  elif journalctl --no-pager -q -a -o short-iso 2> /dev/null | vps_leaked "${own}" system; then
    vps_fail "inside: no public address in the journal"
  else
    vps_pass "inside: no public address in the journal"
  fi

  if ! docker ps -aq > /dev/null 2>&1; then
    vps_fail "inside: no public address in container logs" "docker could not list containers"
  else
    found=""
    for id in $(docker ps -aq 2> /dev/null); do
      if docker logs "${id}" 2>&1 | vps_leaked "${own}" container; then
        name="$(docker inspect --format '{{.Name}}' "${id}" 2> /dev/null)"
        found="${found} ${name#/}"
      fi
    done
    if [ -z "${found}" ]; then
      vps_pass "inside: no public address in container logs"
    else
      vps_fail "inside: no public address in container logs" "in${found}"
    fi
  fi
}

# --- inside: the compose stack (#3729) -----------------------------------------

# The project compose.yaml names (`name: onyourleft`), and the folder its
# instance service mounts its secrets from.
STACK_PROJECT=onyourleft
SECRETS_TARGET=/run/secrets/onyourleft
# What a running container may publish: caddy's four, and nothing else.
STACK_PORTS='0.0.0.0:80->80/tcp [::]:80->80/tcp 0.0.0.0:443->443/tcp [::]:443->443/tcp'
# An environment variable whose name says it holds a secret. *_DIR and *_FILE
# name where one is, never the secret.
SECRET_NAME='(SECRET|TOKEN|PASSWORD|PRIVATE|_KEY$)'

# stack_ids: the stack's running containers, one id a line.
stack_ids() {
  docker ps -q --filter "label=com.docker.compose.project=${STACK_PROJECT}" 2> /dev/null
}

# stack_info <id>: `service|configured image|image id|compose files` for one
# container.
stack_info() {
  docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}}|{{.Config.Image}}|{{.Image}}|{{index .Config.Labels "com.docker.compose.project.config_files"}}' \
    "$1" 2> /dev/null
}

# secrets_source: the host folder the instance mounts at SECRETS_TARGET.
secrets_source() {
  local id service rest
  for id in $(stack_ids); do
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = instance ] || continue
    docker inspect --format '{{range .Mounts}}{{.Source}}|{{.Destination}}{{println}}{{end}}' "${id}" 2> /dev/null \
      | sed -n "s#^\(.*\)|${SECRETS_TARGET}\$#\1#p" | head -n 1
    return 0
  done
}

check_stack_ports() {
  local line service ports binding bad=0 seen=""
  # Every running container on the box, not only the stack's: a port anything
  # publishes is past ufw.
  while IFS='|' read -r service ports; do
    [ -n "${service}${ports}" ] || continue
    for binding in $(tr ',' ' ' <<< "${ports}"); do
      case "${binding}" in *'->'*) ;; *) continue ;; esac
      if [ "${service}" = caddy ] && [[ " ${STACK_PORTS} " == *" ${binding} "* ]]; then
        seen="${seen} ${binding}"
      else
        bad=$((bad + 1))
      fi
    done
  done < <(docker ps --format '{{.Label "com.docker.compose.service"}}|{{.Ports}}' 2> /dev/null)
  for line in ${STACK_PORTS}; do
    [[ " ${seen} " == *" ${line} "* ]] || bad=$((bad + 1))
  done
  if [ "${bad}" -eq 0 ]; then
    vps_pass "inside: docker publishes only caddy's 80/tcp and 443/tcp, as compose.yaml does"
  else
    vps_fail "inside: docker publishes only caddy's 80/tcp and 443/tcp, as compose.yaml does" "${bad} binding(s) differ"
  fi
}

check_stack_images() {
  local id service configured image files compose pinned built digests bad=0 count=0 instance_ids=""
  for id in $(stack_ids); do
    IFS='|' read -r service configured image files <<< "$(stack_info "${id}")"
    count=$((count + 1))
    compose="${R}${files%%,*}"
    case "${service}" in
      migrate | instance | backup)
        # Built on the box: the image .env names, one image for all three.
        built="$(sed -n 's/^OYL_INSTANCE_IMAGE=//p' "$(dirname "${compose}")/.env" 2> /dev/null | tail -n 1)"
        [ -n "${built}" ] && [ "${configured}" = "${built}" ] || bad=$((bad + 1))
        instance_ids="${instance_ids} ${image}"
        ;;
      *)
        # Pinned in compose.yaml: the same reference, and the image running
        # is the one that digest names.
        pinned="$(grep -oE "image: *${configured//./\\.}\$" "${compose}" 2> /dev/null)"
        digests="$(docker image inspect --format '{{join .RepoDigests " "}}' "${image}" 2> /dev/null)"
        if [ -z "${pinned}" ] || [[ "${configured}" != *@sha256:* ]] \
          || [[ " ${digests} " != *" ${configured%%:*}@${configured##*@} "* && " ${digests} " != *" ${configured%%@*}@${configured##*@} "* ]]; then
          bad=$((bad + 1))
        fi
        ;;
    esac
  done
  [ "$(tr ' ' '\n' <<< "${instance_ids}" | sed '/^$/d' | sort -u | wc -l | tr -d ' ')" -le 1 ] || bad=$((bad + 1))
  if [ "${count}" -gt 0 ] && [ "${bad}" -eq 0 ]; then
    vps_pass "inside: running images match compose.yaml's digests"
  elif [ "${count}" -eq 0 ]; then
    vps_fail "inside: running images match compose.yaml's digests" "the stack is not running"
  else
    vps_fail "inside: running images match compose.yaml's digests" "${bad} container(s) differ"
  fi
}

check_stack_secrets() {
  local source owner file mode files=0 bad=0 id mounts
  source="$(secrets_source)"
  if [ -z "${source}" ] || [ ! -d "${R}${source}" ]; then
    vps_fail "inside: the secrets folder is uid 1000 with 0600 files, on the instance only" "the instance's secrets mount not found"
    return
  fi
  owner="$(stat -c '%u' "${R}${source}" 2> /dev/null)"
  [ "${owner}" = 1000 ] || bad=$((bad + 1))
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    files=$((files + 1))
    mode="$(stat -c '%u %a' "${file}" 2> /dev/null)"
    [ "${mode}" = '1000 600' ] || bad=$((bad + 1))
  done < <(find "${R}${source}" -type f 2> /dev/null)
  # No other container mounts it.
  for id in $(docker ps -aq 2> /dev/null); do
    mounts="$(docker inspect --format '{{range .Mounts}}{{.Source}}|{{.Destination}}{{println}}{{end}}' "${id}" 2> /dev/null)"
    grep -q "^${source}|" <<< "${mounts}" || continue
    [[ "$(stack_info "${id}")" == instance\|* ]] || bad=$((bad + 1))
  done
  if [ "${files}" -gt 0 ] && [ "${bad}" -eq 0 ]; then
    vps_pass "inside: the secrets folder is uid 1000 with 0600 files, on the instance only"
  elif [ "${files}" -eq 0 ]; then
    vps_fail "inside: the secrets folder is uid 1000 with 0600 files, on the instance only" "no secret in it yet"
  else
    vps_fail "inside: the secrets folder is uid 1000 with 0600 files, on the instance only" "${bad} problem(s)"
  fi
}

# secret_values <file>: what to search for, one a line: the file's content as
# one line, and, for a file of several lines (the B2 credentials file), the
# value of each `name = value` line. Only a name that is a name splits, and a
# value never starts with `=`, so a one-line secret ending in `==` is searched
# for whole and never as `=`. Builtins only: no value is in a process's
# arguments.
secret_values() {
  local whole line lines=0
  whole=''
  while IFS= read -r line || [ -n "${line}" ]; do
    line="${line%$'\r'}"
    [ -n "${line}" ] || continue
    lines=$((lines + 1))
    whole+="${line}"
  done < "$1"
  [ -n "${whole}" ] || return 0
  printf '%s\n' "${whole}"
  [ "${lines}" -gt 1 ] || return 0
  while IFS= read -r line || [ -n "${line}" ]; do
    line="${line%$'\r'}"
    [[ "${line}" =~ ^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=[[:space:]]*([^=[:space:]].*)$ ]] || continue
    line="${BASH_REMATCH[1]}"
    line="${line%"${line##*[![:space:]]}"}"
    printf '%s\n' "${line}"
  done < "$1"
}

# holds_secret_of <file> <text>: true when the text holds any value the file
# does. grep reads the values from a file descriptor and the text on stdin,
# so neither is on its command line.
holds_secret_of() {
  local values
  values="$(secret_values "$1" 2> /dev/null)"
  [ -n "${values}" ] || return 1
  grep -qF -f <(printf '%s\n' "${values}") <<< "$2"
}

check_stack_environment() {
  local sources source id env line name value file found=0
  # The instance's secrets and Alloy's (#3856): the remote-write token is in
  # Alloy's folder alone.
  sources="$(secrets_source; alloy_secrets_source)"
  for id in $(docker ps -aq 2> /dev/null); do
    env="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "${id}" 2> /dev/null)"
    while IFS= read -r line; do
      name="${line%%=*}"
      value="${line#*=}"
      [ -n "${value}" ] && [ "${name}" != "${line}" ] || continue
      case "${name}" in *_DIR | *_FILE) continue ;; esac
      grep -qE "${SECRET_NAME}" <<< "${name}" && found=$((found + 1))
    done <<< "${env}"
    # And no secret file's content, under any name.
    while IFS= read -r source; do
      [ -n "${source}" ] || continue
      while IFS= read -r file; do
        [ -n "${file}" ] || continue
        holds_secret_of "${file}" "${env}" && found=$((found + 1))
      done < <(find "${R}${source}" -type f 2> /dev/null)
    done <<< "${sources}"
  done
  if [ "${found}" -eq 0 ]; then
    vps_pass "inside: no container's environment holds a secret value"
  else
    vps_fail "inside: no container's environment holds a secret value" "${found} found"
  fi
}

# check_security_txt_expiry: security.txt's Expires, as the running instance
# has it in its environment (what it serves, which .env may not be yet), is an
# RFC 3339 time more than SECURITY_TXT_MIN_DAYS days away (#3882). Once it has
# passed the instance answers 404 for the file and keeps running, so this is
# the line that says so, a month before, and the daily check runs it. Unset is
# a FAIL too: the hosted box serves the file (section 5.1 of vps.md). Nothing
# it read is printed.
check_security_txt_expiry() {
  local name="inside: security.txt's Expires is more than ${SECURITY_TXT_MIN_DAYS} days away"
  local id service rest found='' expires='' epoch
  for id in $(stack_ids); do
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = instance ] || continue
    found=1
    expires="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "${id}" 2> /dev/null |
      sed -n 's/^OYL_INSTANCE_SECURITY_EXPIRES=//p' | head -n 1)"
    break
  done
  if [ -z "${found}" ]; then
    vps_fail "${name}" "no instance container is running"
  elif [ -z "${expires}" ]; then
    vps_fail "${name}" "the instance has no OYL_INSTANCE_SECURITY_EXPIRES; set it and OYL_INSTANCE_SECURITY_CONTACT in .env"
  elif ! epoch="$(vps_iso_epoch "${expires}")"; then
    vps_fail "${name}" "the instance's OYL_INSTANCE_SECURITY_EXPIRES is not an RFC 3339 time"
  elif [ $((epoch - $(date +%s))) -le $((SECURITY_TXT_MIN_DAYS * 86400)) ]; then
    vps_fail "${name}" "it has passed or is ${SECURITY_TXT_MIN_DAYS} days away or less; set a later OYL_INSTANCE_SECURITY_EXPIRES in .env and start the instance again"
  else
    vps_pass "${name}"
  fi
}

# check_mail_links_off (#3918): the running instance does not have
# OYL_INSTANCE_TLS_ENDS_ON_BOX set to true. With it a mailed code carries a
# link that is meant to open the app, which is untrue until the link is
# verified as an Android App Link (#3909, ADR 0105 D-2.3's condition), so it
# stays off until #3909 lands and changes this line. No instance running has
# no mail links. Read as the instance reads it: trimmed, in any case. EVERY
# container of the instance service is read (#3942), so a one-off
# `docker compose run instance ...` beside the served one cannot hide the
# setting on either. compose.yaml never passes it, so it comes from a compose
# override file or a `-e` on the command line, never from .env.
check_mail_links_off() {
  local name="inside: mail links off until the App Link is verified (#3909)"
  local id service rest value on=''
  for id in $(stack_ids); do
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = instance ] || continue
    value="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "${id}" 2> /dev/null |
      sed -n 's/^OYL_INSTANCE_TLS_ENDS_ON_BOX=//p' | head -n 1 | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
    [ "${value}" = true ] && on=1
  done
  if [ -n "${on}" ]; then
    vps_fail "${name}" "an instance container has OYL_INSTANCE_TLS_ENDS_ON_BOX=true; compose.yaml never passes it, so take it out of the compose override or the docker compose run -e that set it, and recreate or remove that container, until #3909 lands (docs/self-hosting/vps.md, section 5.5)"
  else
    vps_pass "${name}"
  fi
}

# --- inside: alerting (#3732) --------------------------------------------------

# Where alerting.sh puts the host's side of alerting. The defaults are the
# box's; the suites point the files at a scratch folder through ${R}.
ALERTING_LIB=/usr/local/lib/onyourleft
NTFY_URL_FILE=/etc/onyourleft/ntfy-url
INSTANCE_NTFY_URL_FILE=/etc/onyourleft/ntfy-url-instance
HEALTHCHECKS_URL_FILE=/etc/onyourleft/healthchecks-url
HOST_METRICS_FILE=/var/lib/onyourleft/host-metrics/onyourleft.prom
ALERTING_TIMERS="onyourleft-daily-check.timer onyourleft-host-metrics.timer"
# Alloy's uid in its Docker Hardened Image (#3776), and where its secrets are.
ALLOY_UID=473
ALLOY_SECRETS_TARGET=/run/secrets/alloy

# root_only <file>: the file is there, owned by root, and mode 0600.
root_only() {
  [ -f "${R}$1" ] && [ "$(stat -c '%u %a' "${R}$1" 2> /dev/null)" = '0 600' ]
}

# The hosted rulings of 2026-12-04: no fail2ban or CrowdSec (each keeps a
# list of client addresses), and no error tracker that captures requests.
# Packages, their files, and any container running one of their images.
check_no_trackers() {
  local found=0 path
  if dpkg-query -W -f='${Package} ${Status}\n' 2> /dev/null \
    | grep -E '^(fail2ban|crowdsec[a-z0-9-]*|sentry[a-z0-9-]*|glitchtip[a-z0-9-]*) .* installed$' > /dev/null; then
    found=$((found + 1))
  fi
  for path in /etc/fail2ban /usr/bin/fail2ban-server /etc/crowdsec /usr/bin/crowdsec /usr/bin/cscli; do
    [ -e "${R}${path}" ] && found=$((found + 1))
  done
  if docker ps -a --format '{{.Image}}' 2> /dev/null \
    | grep -iE '(^|/)(fail2ban|crowdsec|sentry|glitchtip|bugsink)[^/]*$|crowdsecurity/|getsentry/' > /dev/null; then
    found=$((found + 1))
  fi
  if [ "${found}" -eq 0 ]; then
    vps_pass "inside: no fail2ban, CrowdSec or request-capturing error tracker"
  else
    vps_fail "inside: no fail2ban, CrowdSec or request-capturing error tracker" "${found} sign(s) of one"
  fi
}

# The login and sudo pushes (login-push.sh): hooked into sshd's and sudo's
# PAM session above every pam_env line and at session open only (and as
# root under sudo), the installed hook root's, not writable by anyone else
# and run by /bin/sh, and the ntfy topic in a root-only file. Above pam_env,
# open only and not bash because the hook runs as root: after
# `pam_env.so user_readenv=1` a user's ~/.pam_environment is in its
# environment (LD_PRELOAD, BASH_ENV), which is root for that user.
check_login_pushes() {
  local file bad=0
  for file in /etc/pam.d/sshd /etc/pam.d/sudo; do
    awk -v hook="^[[:space:]]*session[[:space:]]+optional[[:space:]]+pam_exec[.]so[[:space:]]+(quiet[[:space:]]+)?seteuid[[:space:]]+type=open_session[[:space:]]+${ALERTING_LIB}/login-push[.]sh[[:space:]]*$" '
      $0 ~ hook { if (!env) first = 1 }
      /^[[:space:]]*[^#[:space:]].*pam_env\.so/ { env = 1 }
      END { exit !first }' "${R}${file}" 2> /dev/null || bad=$((bad + 1))
  done
  [ "$(stat -c '%u %a' "${R}${ALERTING_LIB}/login-push.sh" 2> /dev/null)" = '0 755' ] || bad=$((bad + 1))
  [ "$(head -n 1 "${R}${ALERTING_LIB}/login-push.sh" 2> /dev/null)" = '#!/bin/sh' ] || bad=$((bad + 1))
  root_only "${NTFY_URL_FILE}" || bad=$((bad + 1))
  if [ "${bad}" -eq 0 ]; then
    vps_pass "inside: SSH logins and sudo push through PAM, the topic in a root-only file"
  else
    vps_fail "inside: SSH logins and sudo push through PAM, the topic in a root-only file" "${bad} problem(s); run alerting.sh"
  fi
}

# The two timers (daily-check.sh and host-metrics.sh) enabled, the ping URL in
# a root-only file, and the host's numbers written in the last ten minutes.
check_alerting_timers() {
  local timer bad=0
  for timer in ${ALERTING_TIMERS}; do
    [ "$(systemctl is-enabled "${timer}" 2> /dev/null)" = enabled ] || bad=$((bad + 1))
  done
  root_only "${HEALTHCHECKS_URL_FILE}" || bad=$((bad + 1))
  if [ ! -f "${R}${HOST_METRICS_FILE}" ] || [ -z "$(find "${R}${HOST_METRICS_FILE}" -mmin -10 2> /dev/null)" ]; then
    bad=$((bad + 1))
  fi
  if [ "${bad}" -eq 0 ]; then
    vps_pass "inside: the daily check and host metrics run on timers, the ping URL in a root-only file"
  else
    vps_fail "inside: the daily check and host metrics run on timers, the ping URL in a root-only file" "${bad} problem(s); run alerting.sh"
  fi
}

# The instance's own pushes (#5124): off, which is a PASS that says so, or to a
# topic that is not the box's, in a root-only file, of which the instance holds
# a copy. The box's topic carries the login and sudo pushes, so a container
# that knew it could read them and send its own. The copy is in a folder the
# container can write to, so it is read as vps_read_untrusted does.
check_instance_topic() {
  local name="inside: the instance pushes to a topic of its own, not the box's" source copy box bad=0
  source="$(secrets_source)"
  copy="${R}${source}/ntfy-url"
  if [ ! -e "${R}${INSTANCE_NTFY_URL_FILE}" ]; then
    if [ -n "${source}" ] && { [ -e "${copy}" ] || [ -L "${copy}" ]; }; then
      vps_fail "${name}" "it has a topic and there is no ${INSTANCE_NTFY_URL_FILE}; run alerting.sh"
    else
      vps_pass "inside: the instance's phone pushes are off: there is no ${INSTANCE_NTFY_URL_FILE}"
    fi
    return
  fi
  root_only "${INSTANCE_NTFY_URL_FILE}" || bad=$((bad + 1))
  vps_topic_names "${R}${INSTANCE_NTFY_URL_FILE}" > /dev/null || bad=$((bad + 1))
  # With no topic of the box's, check_login_pushes has said so.
  if box="$(vps_topic_name "${R}${NTFY_URL_FILE}")" && vps_names_topic "${R}${INSTANCE_NTFY_URL_FILE}" "${box}"; then
    bad=$((bad + 1))
  fi
  # With no stack running, check_stack_secrets has said so.
  if [ -n "${source}" ] && ! vps_read_untrusted "${copy}" | cmp -s "${R}${INSTANCE_NTFY_URL_FILE}" -; then
    bad=$((bad + 1))
  fi
  if [ "${bad}" -eq 0 ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "${bad} problem(s); run alerting.sh"
  fi
}

# alloy_secrets_source: the host folder alloy mounts at ALLOY_SECRETS_TARGET.
alloy_secrets_source() {
  local id service rest
  for id in $(stack_ids); do
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = alloy ] || continue
    docker inspect --format '{{range .Mounts}}{{.Source}}|{{.Destination}}{{println}}{{end}}' "${id}" 2> /dev/null \
      | sed -n "s#^\(.*\)|${ALLOY_SECRETS_TARGET}\$#\1#p" | head -n 1
    return 0
  done
}

# Alloy's secrets (compose.yaml): a folder of uid 473 with 0400 files, mounted
# on alloy alone, holding the instance's own metrics token (else every scrape
# is refused and the instance looks down).
check_alloy_secrets() {
  local id source instance_source file files=0 bad=0 mounts name="inside: Alloy's secrets are uid 473 with 0400 files, on alloy only, its scrape token the instance's"
  source="$(alloy_secrets_source)"
  if [ -z "${source}" ] || [ ! -d "${R}${source}" ]; then
    vps_fail "${name}" "alloy or its secrets mount not found"
    return
  fi
  [ "$(stat -c '%u' "${R}${source}" 2> /dev/null)" = "${ALLOY_UID}" ] || bad=$((bad + 1))
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    files=$((files + 1))
    [ "$(stat -c '%u %a' "${file}" 2> /dev/null)" = "${ALLOY_UID} 400" ] || bad=$((bad + 1))
  done < <(find "${R}${source}" -type f 2> /dev/null)
  [ -f "${R}${source}/remote-write-token" ] || bad=$((bad + 1))
  instance_source="$(secrets_source)"
  if [ -z "${instance_source}" ] || ! vps_read_untrusted "${R}${instance_source}/metrics-token" | cmp -s "${R}${source}/metrics-token" -; then
    bad=$((bad + 1))
  fi
  for id in $(docker ps -aq 2> /dev/null); do
    mounts="$(docker inspect --format '{{range .Mounts}}{{.Source}}|{{.Destination}}{{println}}{{end}}' "${id}" 2> /dev/null)"
    grep -q "^${source}|" <<< "${mounts}" || continue
    [[ "$(stack_info "${id}")" == alloy\|* ]] || bad=$((bad + 1))
  done
  if [ "${files}" -gt 0 ] && [ "${bad}" -eq 0 ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "${bad} problem(s); run alerting.sh"
  fi
}

# --- inside: the off-box backup (#3731) ----------------------------------------

# The newest restic snapshot must be younger than this: the backup runs every
# 6 hours, so one missed run is a FAIL here within the hour.
RESTIC_MAX_AGE_SECONDS=$((7 * 3600))
# B2's native sign-in, which answers what a key may do. The S3 API cannot say.
# v4 (#5115): B2 answers 400 to v2 and v3 for a key made in its present format.
B2_AUTHORIZE='https://api.backblazeb2.com/b2api/v4/b2_authorize_account'

# deploy_dir: the deploy folder on the box (no test root in front), from the
# compose file a stack container was started from.
deploy_dir() {
  local id service rest files
  for id in $(stack_ids); do
    IFS='|' read -r service rest rest files <<< "$(stack_info "${id}")"
    [ -n "${files}" ] || continue
    dirname "${files%%,*}"
    return 0
  done
}

check_restic_snapshot() {
  local name='inside: the newest complete restic snapshot, and the local snapshot it copies, are under 7 hours old'
  local deploy json time epoch newest=0 age dir local_name taken=0
  deploy="$(deploy_dir)"
  if [ -z "${deploy}" ]; then
    vps_fail "${name}" "the stack is not running"
    return
  fi
  # --no-lock: a read that leaves nothing behind in the repository. Only a
  # snapshot restic.sh tagged complete counts: one restic left incomplete
  # (exit 3) is not a backup.
  if ! json="$(vps_restic "${deploy}" snapshots --json --no-lock --host "${VPS_RESTIC_HOST}" \
    --tag "${VPS_RESTIC_COMPLETE_TAG}" --latest 1 2> /dev/null)"; then
    vps_fail "${name}" "restic could not list the snapshots; run restic.sh backup and read its journal"
    return
  fi
  while IFS= read -r time; do
    epoch="$(vps_iso_epoch "${time}")" || continue
    [ "${epoch}" -gt "${newest}" ] && newest="${epoch}"
  done < <(grep -oE '"time": *"[^"]+"' <<< "${json}" | sed -E 's/^"time": *"//; s/"$//')
  age=$(($(date +%s) - newest))
  if [ "${newest}" -eq 0 ]; then
    vps_fail "${name}" "the repository holds no complete snapshot of this host"
    return
  elif [ "${age}" -ge "${RESTIC_MAX_AGE_SECONDS}" ] || [ "${age}" -le "-${VPS_CLOCK_SKEW_SECONDS}" ]; then
    vps_fail "${name}" "see the backup timer: systemctl status onyourleft-restic-backup.timer"
    return
  fi
  # The local snapshot too: a stalled backup service leaves restic copying
  # the same old one, every restic snapshot fresh and every ping green.
  dir="$(sed -n 's/^OYL_BACKUP_DIR=//p' "${R}${deploy}/.env" 2> /dev/null | tail -n 1)"
  local_name="$([ -n "${dir}" ] && cd "${R}${dir}" 2> /dev/null && find . -mindepth 1 -maxdepth 1 -type d -name 'snapshot-*' |
    sed 's#^\./##' | LC_ALL=C sort | tail -n 1)"
  [ -n "${local_name}" ] && taken="$(vps_snapshot_epoch "${local_name}")" || taken=0
  age=$(($(date +%s) - taken))
  if [ "${taken}" -eq 0 ]; then
    vps_fail "${name}" "no local snapshot in OYL_BACKUP_DIR (.env); see docker compose ps backup"
  elif [ "${age}" -lt "${VPS_LOCAL_SNAPSHOT_MAX_AGE_SECONDS}" ] && [ "${age}" -gt "-${VPS_CLOCK_SKEW_SECONDS}" ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "the newest local snapshot is old: the backup service has stopped (docker compose ps backup)"
  fi
}

# The B2 key restic uses holds exactly the four capabilities the runbook
# grants (an allow-list: writeBuckets could shorten the lifecycle rule,
# deleteFiles or the retention ones could destroy the history), on one bucket.
# What it hides, the bucket keeps for VPS_B2_HIDDEN_DAYS days, and the second
# line reads that rule back. Asked of B2 itself, with the key from its file.
# The key and the session token reach curl on its standard input, never its
# arguments, and of what B2 answered only an HTTP status is printed: the
# answers hold the token.
B2_CAPABILITIES='listBuckets,listFiles,readFiles,writeFiles'

# b2_ask <url>: one call to B2, its curl configuration (with the key or the
# token) on stdin. Prints the HTTP status, 000 when nothing answered, a space,
# and the body with its white space closed up. For check_b2 only: the body
# holds the token.
b2_ask() {
  local answer status
  answer="$(curl -sS --proto '=https' --tlsv1.2 --max-time 20 --config - -w '\n%{http_code}' "$1" 2> /dev/null)"
  status="${answer##*$'\n'}"
  [[ "${status}" =~ ^[0-9]{3}$ ]] || status=000
  printf '%s %s' "${status}" "$(printf '%s' "${answer%$'\n'*}" | tr -d ' \t\r\n')"
}

check_b2() {
  local key_name='inside: the B2 key holds exactly listBuckets, listFiles, readFiles and writeFiles, on one bucket'
  local rule_name="inside: the B2 bucket deletes a hidden file after ${VPS_B2_HIDDEN_DAYS_MIN} to ${VPS_B2_HIDDEN_DAYS} days, and hides nothing itself"
  local deploy file id key answer status storage allowed capabilities account bucket among api token buckets rules days
  deploy="$(deploy_dir)"
  file="${R}${deploy}/secrets-restic/b2-credentials"
  if [ -z "${deploy}" ] || [ ! -f "${file}" ]; then
    vps_fail "${key_name}" "secrets-restic/b2-credentials not found"
    vps_fail "${rule_name}" "the key could not be read"
    return
  fi
  id="$(sed -n 's/^[[:space:]]*aws_access_key_id[[:space:]]*=[[:space:]]*//p' "${file}" | head -n 1 | tr -d '\r\t ')"
  key="$(sed -n 's/^[[:space:]]*aws_secret_access_key[[:space:]]*=[[:space:]]*//p' "${file}" | head -n 1 | tr -d '\r\t ')"
  case "${id}:${key}" in
    :* | *: | *'"'* | *\\*)
      vps_fail "${key_name}" "secrets-restic/b2-credentials holds no key in the AWS credentials format"
      vps_fail "${rule_name}" "the key could not be read"
      return
      ;;
  esac
  answer="$(printf 'user = "%s:%s"\n' "${id}" "${key}" | b2_ask "${B2_AUTHORIZE}")"
  key=''
  status="${answer%% *}"
  answer="${answer#* }"
  # A refused sign-in is not an answer that leaves the key's rights out
  # (#5115): the first says to look at the key or at this check, the second
  # that B2's answer has changed shape.
  if [ "${status}" != 200 ]; then
    if [ "${status}" = 000 ]; then
      vps_fail "${key_name}" "B2 did not answer the sign-in"
    else
      vps_fail "${key_name}" "B2 refused the sign-in: HTTP ${status}"
    fi
    vps_fail "${rule_name}" "there was no sign-in to B2 to read it with"
    return
  fi
  # What the key may do is in apiInfo.storageApi.allowed, its buckets a list
  # (null for every bucket). Another suite's own `capabilities` (groupsApi's)
  # is not this key's.
  case "${answer}" in *'"storageApi":{'*) storage="${answer#*'"storageApi":{'}" ;; *) storage='' ;; esac
  allowed="$(grep -oE '"allowed":\{([^{}]|\{[^{}]*\})*\}' <<< "${storage}" | head -n 1)"
  capabilities="$(grep -oE '"capabilities":\[[^]]*\]' <<< "${allowed}" | head -n 1 |
    sed 's/^"capabilities":\[//; s/\]$//; s/"//g' | tr ',' '\n' | LC_ALL=C sort | paste -sd , -)"
  among="$(grep -oE '"buckets":\[[^]]*\]' <<< "${allowed}" | head -n 1)"
  bucket=''
  [ "$(grep -o '{' <<< "${among}" | wc -l | tr -d ' ')" = 1 ] &&
    bucket="$(grep -oE '"id":"[A-Za-z0-9]+"' <<< "${among}" | head -n 1 | cut -d '"' -f 4)"
  if [ -z "${capabilities}" ]; then
    vps_fail "${key_name}" "B2 signed the key in and did not say what it may do"
  elif [ "${capabilities}" != "${B2_CAPABILITIES}" ]; then
    vps_fail "${key_name}" "the key's capabilities are not exactly those four; make one as docs/self-hosting/vps.md section 8.1 says"
  elif [ -z "${bucket}" ]; then
    vps_fail "${key_name}" "the key is not limited to one bucket"
  else
    vps_pass "${key_name}"
  fi

  # The lifecycle rule, from b2_list_buckets with the session the sign-in
  # gave. Its API host must be B2's own, so the token goes nowhere else.
  account="$(grep -oE '"accountId":"[A-Za-z0-9]+"' <<< "${answer}" | head -n 1 | cut -d '"' -f 4)"
  api="$(grep -oE '"apiUrl":"https://api[0-9]*\.backblazeb2\.com"' <<< "${storage}" | head -n 1 | cut -d '"' -f 4)"
  token="$(grep -oE '"authorizationToken":"[^"\\]+"' <<< "${answer}" | head -n 1 | cut -d '"' -f 4)"
  answer='' storage=''
  if [ -z "${account}" ] || [ -z "${bucket}" ] || [ -z "${api}" ] || [ -z "${token}" ]; then
    vps_fail "${rule_name}" "B2's sign-in gave no session for one bucket"
    return
  fi
  buckets="$(printf 'header = "Authorization: %s"\ndata = "{\\"accountId\\":\\"%s\\",\\"bucketId\\":\\"%s\\"}"\n' \
    "${token}" "${account}" "${bucket}" | b2_ask "${api}/b2api/v4/b2_list_buckets")"
  token=''
  status="${buckets%% *}"
  rules="$(grep -oE '"lifecycleRules":\[[^]]*\]' <<< "${buckets}" | head -n 1)"
  days="$(grep -oE '"daysFromHidingToDeleting":[0-9]+' <<< "${rules}" | head -n 1 | cut -d : -f 2)"
  if [ "${status}" = 000 ]; then
    vps_fail "${rule_name}" "B2 did not answer when asked for the bucket"
  elif [ "${status}" != 200 ]; then
    vps_fail "${rule_name}" "B2 refused to list the bucket: HTTP ${status}"
  elif [ -z "${rules}" ]; then
    vps_fail "${rule_name}" "B2 did not give the bucket's lifecycle rules"
  elif [ "$(grep -o '{' <<< "${rules}" | wc -l | tr -d ' ')" != 1 ] || ! grep -qF '"fileNamePrefix":""' <<< "${rules}" ||
    ! grep -qF '"daysFromUploadingToHiding":null' <<< "${rules}"; then
    vps_fail "${rule_name}" "the bucket needs one lifecycle rule, for every file, that hides nothing itself (docs/self-hosting/vps.md section 8.1)"
  elif [ -z "${days}" ] || [ "${days}" -gt "${VPS_B2_HIDDEN_DAYS}" ]; then
    vps_fail "${rule_name}" "the rule keeps a hidden file for ever or longer than ${VPS_B2_HIDDEN_DAYS} days (docs/self-hosting/vps.md section 8.1)"
  elif [ "${days}" -lt "${VPS_B2_HIDDEN_DAYS_MIN}" ]; then
    vps_fail "${rule_name}" "the rule deletes a hidden file within ${VPS_B2_HIDDEN_DAYS_MIN} days, too soon to recover one a stolen key hid (docs/self-hosting/vps.md section 8.4)"
  else
    vps_pass "${rule_name}"
  fi
}

# secrets-restic/ is restic's alone: uid 1000 and 0700, each file uid 1000 and
# 0600 (they are typed in by hand, and a default umask makes them readable by
# every user on the box), and no running container but restic mounts it.
check_restic_secrets() {
  local name='inside: secrets-restic/ is uid 1000 and 0700, its files 0600, mounted by restic only'
  local deploy dir file files=0 bad=0 id mounts service rest source found
  deploy="$(deploy_dir)"
  dir="${R}${deploy}/secrets-restic"
  if [ -z "${deploy}" ] || [ ! -d "${dir}" ]; then
    vps_fail "${name}" "secrets-restic/ not found"
    return
  fi
  [ "$(stat -c '%u %a' "${dir}" 2> /dev/null)" = '1000 700' ] || bad=$((bad + 1))
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    files=$((files + 1))
    [ "$(stat -c '%u %a' "${file}" 2> /dev/null)" = '1000 600' ] || bad=$((bad + 1))
  done < <(find "${dir}" -mindepth 1 2> /dev/null)
  for id in $(docker ps -aq 2> /dev/null); do
    mounts="$(docker inspect --format '{{range .Mounts}}{{.Source}}|{{.Destination}}{{println}}{{end}}' "${id}" 2> /dev/null)"
    # The folder, or any one file in it.
    found=0
    while IFS='|' read -r source rest; do
      case "${source}" in "${deploy}/secrets-restic" | "${deploy}/secrets-restic/"*) found=1 ;; esac
    done <<< "${mounts}"
    [ "${found}" -eq 1 ] || continue
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = restic ] || bad=$((bad + 1))
  done
  if [ "${files}" -gt 0 ] && [ "${bad}" -eq 0 ]; then
    vps_pass "${name}"
  elif [ "${files}" -eq 0 ]; then
    vps_fail "${name}" "it holds nothing"
  else
    vps_fail "${name}" "${bad} problem(s): chown -R 1000:1000, chmod 700 on the folder and 600 on each file"
  fi
}

# The image .env names for restic is the one restic.sh build made at the
# commit deploy.sh last verified. A deploy does not rebuild it, so after one
# this FAILs until `restic.sh build` is run: otherwise a fix the deploy
# carried for restic or its base would silently not reach the backups.
check_restic_image() {
  local name='inside: the restic image is the one built at the deployed commit' deploy image commit
  deploy="$(deploy_dir)"
  image="$([ -n "${deploy}" ] && sed -n 's/^OYL_RESTIC_IMAGE=//p' "${R}${deploy}/.env" 2> /dev/null | tail -n 1)"
  commit="$([ -n "${deploy}" ] && sed -n 's/^commit=//p' "${R}${deploy}/.deployed" 2> /dev/null | head -n 1)"
  if [ -z "${commit}" ]; then
    vps_fail "${name}" "no deploy is recorded (.deployed)"
  elif [ "${image}" = "onyourleft-restic:${commit:0:12}" ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "run restic.sh build after a deploy (docs/self-hosting/vps.md section 8.3)"
  fi
}

# restic_environment <deploy dir>: the restic service's environment as
# restic.compose.yaml gives it, NAME=value a line. It runs only from a timer,
# so there is usually no container to inspect: Compose resolves the file.
restic_environment() {
  docker compose --project-directory "$1" -f "$1/restic.compose.yaml" config restic 2> /dev/null |
    awk '/^    environment:$/ { e = 1; next }
      e && /^      [^ ]/ { line = $0; sub(/^ +/, "", line); k = line; sub(/:.*/, "", k)
        v = line; sub(/^[^:]*: ?/, "", v); gsub(/^"|"$/, "", v); print k "=" v; next }
      { e = 0 }'
}

# The two containers that read the instance's data for a backup hold no
# secret in their environment: no secret-named variable, and no value from
# the instance's secrets or restic's credentials under any name.
check_backup_environments() {
  local name='inside: the backup and restic environments hold no secret' deploy id service rest backup='' restic env line var value file found=0
  deploy="$(deploy_dir)"
  for id in $(stack_ids); do
    IFS='|' read -r service rest <<< "$(stack_info "${id}")"
    [ "${service}" = backup ] && backup="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "${id}" 2> /dev/null)"
  done
  restic="$([ -n "${deploy}" ] && restic_environment "${deploy}")"
  if [ -z "${backup}" ]; then
    vps_fail "${name}" "the backup service is not running"
    return
  fi
  if [ -z "${restic}" ]; then
    vps_fail "${name}" "restic.compose.yaml could not be read"
    return
  fi
  env="${backup}"$'\n'"${restic}"
  while IFS= read -r line; do
    var="${line%%=*}"
    value="${line#*=}"
    [ -n "${value}" ] && [ "${var}" != "${line}" ] || continue
    case "${var}" in *_DIR | *_FILE) continue ;; esac
    grep -qE "${SECRET_NAME}" <<< "${var}" && found=$((found + 1))
  done <<< "${env}"
  while IFS= read -r file; do
    [ -n "${file}" ] || continue
    holds_secret_of "${file}" "${env}" && found=$((found + 1))
  done < <({
    source="$(secrets_source)"
    [ -n "${source}" ] && find "${R}${source}" -type f 2> /dev/null
    [ -n "${deploy}" ] && find "${R}${deploy}/secrets-restic" -type f 2> /dev/null
  })
  if [ "${found}" -eq 0 ]; then
    vps_pass "${name}"
  else
    vps_fail "${name}" "${found} found"
  fi
}

inside() {
  if [ "$(id -u)" != 0 ]; then
    vps_fail "inside: running as root" "run it with sudo"
    return
  fi
  check_ufw
  check_sshd
  check_ops_groups
  check_sudo_password
  check_listeners
  check_unattended
  check_core_and_swap
  check_tailscale_ssh
  check_docker
  check_connection_cap
  check_addresses
  check_stack_ports
  check_stack_images
  check_stack_secrets
  check_stack_environment
  check_security_txt_expiry
  check_mail_links_off
  check_no_trackers
  check_login_pushes
  check_instance_topic
  check_alerting_timers
  check_alloy_secrets
  check_restic_snapshot
  check_restic_image
  check_restic_secrets
  check_b2
  check_backup_environments
}

usage() {
  printf 'usage: check.sh --outside <host> | --inside\n' >&2
  exit 2
}

# A name for dig: letters, digits, dots and hyphens, not starting with one of
# dig's option characters, so a typo fails here and is not read as an option.
valid_name() {
  case "$1" in '' | [-.+@]* | *[!A-Za-z0-9.-]*) return 1 ;; esac
}

# Sourced (host-metrics.sh reads the box with these same checks, #3732):
# define everything above and run nothing.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then return 0; fi

case "${1:-}" in
  --outside)
    valid_name "${2:-}" || usage
    valid_name "${OYL_VPS_VALIDATING_RESOLVER:-one.one.one.one}" || usage
    outside "$2"
    ;;
  --inside) inside ;;
  *) usage ;;
esac

[ "${vps_failures}" -eq 0 ]
