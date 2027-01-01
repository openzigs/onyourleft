#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for check.sh beside this file (#3728).
#
# Each case runs the real check.sh over fixture outputs: fake `ufw`, `sshd`,
# `ss`, `docker`, `journalctl`, `dig`, `nc`, `curl` and the rest first on PATH,
# each printing a file from the case's fixture directory, and a directory
# standing in for `/` (OYL_VPS_TEST_ROOT) for the logs and config files. One
# all-good fixture is green; every FAIL line check.sh can print has at least one
# fixture that turns it, and only it, red. Every case also asserts that the
# output is PASS/FAIL lines only and holds none of the fixture's addresses,
# tailnet name or version strings.
#
# ⚠️ Synthetic values only. "Public" addresses are the RFC 5737 and RFC 3849
# documentation ranges, which check.sh counts as public for exactly this
# reason, and names are example.org. The tailnet's IPv4 range has no
# documentation block, so its addresses, and the two public addresses just
# outside it on either side that prove the exclusion is not wider than
# 100.64.0.0/10, are built from their octets when the suite runs. No real
# address is written anywhere, here or in check.sh.
#
# Run: bash apps/instance/deploy/vps/check.test.sh [--part host|stack|cap|backup|outside]

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# --part host | stack | cap | backup | outside: one of five parts, as CI runs
# them side by side; no argument runs every case.
PART=''
if [ "${1:-}" = --part ]; then
  PART="${2:-}"
  case "${PART}" in host | stack | cap | backup | outside) ;; *)
    printf 'usage: check.test.sh [--part host|stack|cap|backup|outside]\n' >&2
    exit 2
    ;;
  esac
fi
part() { [ -z "${PART}" ] || [ "${PART}" = "$1" ]; }
CHECK="${HERE}/check.sh"

pass=0
fail=0
tmp=""
out=""
code=0

cleanup() { [ -n "${tmp}" ] && rm -rf "${tmp}"; }
# BUILT: each all-good fixture as its builder wrote it the first time, which
# every later case starts from a copy of (fresh, below).
BUILT="$(mktemp -d)"
trap 'cleanup; rm -rf "${BUILT}"' EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
bad() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  printf '%s\n' "${out}" | sed 's/^/     | /'
}

octets() { printf '%d.%d.%d.%d' "$1" "$2" "$3" "$4"; }
TS4="$(octets 100 64 0 7)"
CGNAT_FIRST="$(octets 100 64 0 0)"
CGNAT_LAST="$(octets 100 127 255 255)"
BELOW_CGNAT="$(octets 100 63 255 255)"
ABOVE_CGNAT="$(octets 100 128 0 0)"

# Values that must never appear in check.sh's output.
SECRET_VALUES=(203.0.113.9 192.0.2.10 192.0.2.53 192.0.2.1 198.51.100.123 198.51.100.7
  2001:db8:bad::9 2001:db8:10::10 fd7a:115c:a1e0 "${TS4}" "${BELOW_CGNAT}" "${ABOVE_CGNAT}"
  your-tailnet OpenSSH_9 acme.example.org your-topic your-check fixture-metrics-token-value
  fixture-remote-write-token prometheus.example.org
  K004fixturekeyid fixture-application-key-value fixture-restic-password fixtureaccount fixturebucketid
  fixture-bucket fixture-session-token hc-ping.example.org code.example.org security@example.org
  mail.example.org spare.example.org)

# The fake for every command check.sh runs: it prints a fixture file.
write_fake() {
  mkdir -p "${tmp}/bin"
  cat > "${tmp}/bin/fake" << 'FAKE'
#!/usr/bin/env bash
F="${OYL_FAKE_FIX}"
last() { local a; for a in "$@"; do :; done; printf '%s' "${a}"; }
# Its own name by expansion, not `basename`: check.sh runs a fake about a
# hundred times a case, and that was a process each time (#4786).
case "${0##*/}" in
  # `id -u`, and `id -nG <user>`, which fails for a user the box has not got.
  id) if [ "$1" = -nG ]; then cat "${F}/groups-$2" 2> /dev/null; else cat "${F}/uid"; fi ;;
  ufw) cat "${F}/ufw-status" ;;
  tailscale) cat "${F}/tailscale-prefs" ;;
  sshd) cat "${F}/sshd-T" ;;
  sudo) cat "${F}/sudo-l-$(last "$@")" 2> /dev/null ;;
  ss) cat "${F}/ss" ;;
  systemctl)
    # A unit's own answer when the case wrote one (#3732), else the
    # unattended-upgrades fixture, as before.
    if [ -f "${F}/systemctl-$1-$2" ]; then cat "${F}/systemctl-$1-$2"; else cat "${F}/uu-enabled"; fi
    ;;
  dpkg-query) cat "${F}/dpkg" 2> /dev/null ;;
  # `-S DOCKER-USER` or `-S FORWARD`; `--version` the backend's (#3873).
  iptables | ip6tables)
    family=4
    [ "${0##*/}" = iptables ] || family=6
    case "$1 ${2:-}" in
      '--version ') cat "${F}/version-${family}" ;;
      '-S FORWARD') cat "${F}/forward-${family}" ;;
      *) cat "${F}/iptables-${family}" ;;
    esac 2> /dev/null
    ;;
  apt-config) cat "${F}/apt-config" ;;
  sysctl) cat "${F}/sysctl-$2" ;;
  swapon) cat "${F}/swapon" ;;
  journalctl) cat "${F}/journal" ;;
  date) cat "${F}/now" ;;
  docker)
    case "$1" in
      compose)
        # restic.compose.yaml (#3731): `run … restic snapshots` and `config restic`.
        case "$*" in
          *restic.compose.yaml*' snapshots '*'--tag oyl-complete '*)
            [ -e "${F}/restic-fails" ] && exit 1
            cat "${F}/restic-snapshots"
            ;;
          # Untagged: every snapshot, with one newer that restic left
          # incomplete; check.sh must never ask for these.
          *restic.compose.yaml*' snapshots '*)
            printf '[{"time":"2026-12-06T11:59:00Z","tree":"cc33","paths":["/backups"],"hostname":"onyourleft","id":"dd44","short_id":"dd44"}]\n'
            ;;
          *restic.compose.yaml*' config restic') cat "${F}/restic-config" 2> /dev/null ;;
        esac
        ;;
      info) cat "${F}/docker-logdriver" ;;
      network)
        case "$*" in
          *EnableIPv6*) cat "${F}/docker-bridge-ipv6" ;;
          *host_binding_ipv4*) cat "${F}/docker-bridge-hostip" ;;
        esac
        ;;
      ps)
        case "$*" in
          *label=com.docker.compose.project*) cat "${F}/docker-ps-stack" ;;
          *'{{.Image}}'*) cat "${F}/docker-ps-images" 2> /dev/null ;;
          *--format*) cat "${F}/docker-ps-ports" ;;
          *) cat "${F}/docker-ps" ;;
        esac
        ;;
      logs) cat "${F}/container-$2.log" ;;
      inspect)
        case "$*" in
          *Config.Image*) cat "${F}/container-$(last "$@").info" 2> /dev/null ;;
          *Mounts*) cat "${F}/container-$(last "$@").mounts" 2> /dev/null ;;
          *Config.Env*) cat "${F}/container-$(last "$@").env" 2> /dev/null ;;
          *) cat "${F}/container-$(last "$@").name" ;;
        esac
        ;;
      image) cat "${F}/image-$(last "$@").digests" 2> /dev/null ;;
    esac
    ;;
  stat)
    # By the file's folder and name when the case wrote that (#3732: the
    # instance's and Alloy's secrets folders both hold a metrics-token), else
    # by its name.
    p="$(last "$@")"
    k="$(basename "$(dirname "${p}")")-$(basename "${p}")"
    if [ -f "${F}/stat-${k}" ]; then cat "${F}/stat-${k}"; else cat "${F}/stat-$(basename "${p}")" 2> /dev/null; fi
    ;;
  # A logging grep, for the case that holds no value is on its command line.
  grep)
    printf '%s\n' "$*" >> "${F}/grep-args"
    exec /usr/bin/grep "$@"
    ;;
  openssl)
    case "$1" in
      x509) cat "${F}/cert-issuer" 2> /dev/null ;;
      version) cat "${F}/openssl-version" 2> /dev/null ;;
      # The hybrid post-quantum handshake (#3902): its arguments kept, and
      # the answer the case wrote. The issuer's s_client prints nothing.
      s_client)
        # ${F}/s_client-hang: a server that takes the connection and never
        # answers (#3919). exec, so the bound's kill reaches the wait itself.
        [ -e "${F}/s_client-hang" ] && exec sleep 30
        case "$*" in
          *' -groups '*)
            printf '%s\n' "$*" > "${F}/pq-args"
            cat "${F}/pq-handshake" 2> /dev/null
            ;;
        esac
        ;;
    esac
    ;;
  ip)
    case "$*" in
      '-o addr show scope global') cat "${F}/ip-addr" ;;
      'route show default') cat "${F}/ip-route4" ;;
      '-6 route show default') cat "${F}/ip-route6" ;;
    esac
    ;;
  dig)
    case "$*" in
      '+short A '*) cat "${F}/dig-A" ;;
      '+short AAAA '*) cat "${F}/dig-AAAA" ;;
      '+short CAA '*) cat "${F}/dig-CAA-$3" 2> /dev/null || true ;;
      '+short TXT '*) cat "${F}/dig-TXT-$3" 2> /dev/null || true ;;
      '+dnssec +adflag A '*) cat "${F}/dig-dnssec" ;;
    esac
    ;;
  curl)
    case "$*" in
      *ips-v4*) cat "${F}/cf-v4" ;;
      *ips-v6*) cat "${F}/cf-v6" ;;
      # security.txt (#3733): the body, then curl's -w trailer, as one file.
      *'/.well-known/security.txt'*) cat "${F}/security-txt" 2> /dev/null || exit 22 ;;
      # B2 (#5115): the body, then curl's -w trailer, the HTTP status. A
      # `b2-<call>-status` file gives another status, and 000 is no answer.
      # The sign-in answers 400 in any version but v4, as B2 does for a key
      # made in its present format.
      *b2_authorize_account*)
        printf '%s\n' "$*" > "${F}/b2-args"
        cat > "${F}/b2-config"
        status="$(cat "${F}/b2-authorize-status" 2> /dev/null || printf 200)"
        case "$*" in */b2api/v4/*) ;; *) status=400 ;; esac
        case "${status}" in
          000) ;;
          200) cat "${F}/b2-authorize" 2> /dev/null ;;
          *) printf '{ "code": "bad_request", "message": "fixture refusal", "status": %s }\n' "${status}" ;;
        esac
        printf '\n%s' "${status}"
        [ "${status}" != 000 ] || exit 7
        ;;
      *b2_list_buckets*)
        printf '%s\n' "$*" > "${F}/b2-list-args"
        cat > "${F}/b2-list-config"
        status="$(cat "${F}/b2-list-status" 2> /dev/null || printf 200)"
        [ "${status}" != 200 ] || cat "${F}/b2-buckets" 2> /dev/null
        printf '\n%s' "${status}"
        [ "${status}" != 000 ] || exit 7
        ;;
      *' http://'*) cat "${F}/http-redirect" 2> /dev/null ;;
      *' -D - '*) cat "${F}/https-headers" 2> /dev/null ;;
      *' https://'*) cat "${F}/status-$(basename "$(last "$@")")" 2> /dev/null ;;
      *) exit 22 ;;
    esac
    ;;
  nc)
    if [ "$1" = -h ]; then
      printf 'usage: nc [-46] [-w timeout] destination port\n'
      exit 1
    fi
    args=("$@")
    n="${#args[@]}"
    printf '%s %s\n' "${args[n - 2]}" "${args[n - 1]}" >> "${F}/probed"
    grep -qxF "${args[n - 2]} ${args[n - 1]}" "${F}/open"
    ;;
esac
FAKE
  chmod +x "${tmp}/bin/fake"
  local name
  for name in id ufw sshd sudo ss systemctl apt-config sysctl swapon journalctl docker ip dig curl nc tailscale stat openssl dpkg-query iptables ip6tables date; do
    ln -s fake "${tmp}/bin/${name}"
  done
}

# subst <file...>: put the built addresses in place of their tokens.
subst() {
  local f
  for f in "$@"; do
    sed -e "s/@TS4@/${TS4}/g" -e "s/@CGNAT_FIRST@/${CGNAT_FIRST}/g" -e "s/@CGNAT_LAST@/${CGNAT_LAST}/g" \
      -e "s/@BELOW_CGNAT@/${BELOW_CGNAT}/g" -e "s/@ABOVE_CGNAT@/${ABOVE_CGNAT}/g" "${f}" > "${f}.subst"
    mv "${f}.subst" "${f}"
  done
}

# put <fixture file>: write stdin as a fixture file, tokens replaced.
put() {
  mkdir -p "$(dirname "${F}/$1")"
  cat > "${F}/$1"
  subst "${F}/$1"
}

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

# fresh <name> <builder>: a new ${tmp} holding the all-good fixture <builder>
# writes, for one case to change. The builder runs once (#4786): it is some
# 400 processes, a `put` a file, and it writes the same files every time, so
# the first case's are kept in ${BUILT} as they were before any case touched
# them, and every later case starts from a copy. The copy is not `-p`: every
# file is as new as the builder would have made it, which check.sh reads (the
# host-metrics file must be fresh). No case writes under ${BUILT}; the cases
# under "the built fixture" hold both halves. The first copy is made under a
# second name and moved into place whole (#4800): one that stopped part-way,
# on a full disk say, was what every later case started from.
fresh() {
  cleanup
  tmp="$(mktemp -d)"
  F="${tmp}/fix"
  ROOT="${tmp}/root"
  if [ -d "${BUILT}/$1" ]; then
    cp -RP "${BUILT}/$1/." "${tmp}/"
    return
  fi
  "$2"
  rm -rf "${BUILT}/$1.partial"
  mkdir "${BUILT}/$1.partial" && cp -RP "${tmp}/." "${BUILT}/$1.partial/" \
    && mv "${BUILT}/$1.partial" "${BUILT}/$1"
}

# same_files <dir> <dir>: the two trees hold the same files with the same
# bytes, with what differs in $out. The rotated log is compared unpacked: gzip
# writes the second it ran into the packed one.
same_files() {
  local gz=root/var/log/auth.log.2.gz
  out="$(diff -r -x "${gz##*/}" "$1" "$2" 2>&1)" || return 1
  # The outside fixture has no log at all; one in a single tree is a difference.
  [ -e "$1/${gz}" ] || [ -e "$2/${gz}" ] || return 0
  out="$(diff <(gzip -dc "$1/${gz}" 2> /dev/null) <(gzip -dc "$2/${gz}" 2> /dev/null) 2>&1)"
}

# built_fixture <case prefix> <new_…> <build_…>: the two cases that hold fresh,
# for one fixture. A copy is the builder's files, byte for byte, read against
# a second run of the builder; and a case that changes, removes and adds files
# in its copy leaves the next case's as the builder wrote it.
built_fixture() {
  local copied again
  "$2"
  copied="${tmp}"
  tmp="$(mktemp -d)"
  F="${tmp}/fix"
  ROOT="${tmp}/root"
  "$3"
  again="${tmp}"
  if same_files "${copied}" "${again}"; then
    ok "$1: the built fixture: a case's copy is what the builder writes, file for file"
  else
    bad "$1: the built fixture: a case's copy is what the builder writes, file for file"
  fi
  tmp="${copied}"
  F="${tmp}/fix"
  ROOT="${tmp}/root"
  printf 'changed\n' >> "${tmp}/bin/fake"
  rm -rf "${F}"
  : > "${ROOT}/added"
  "$2"
  if same_files "${tmp}" "${again}"; then
    ok "$1: the built fixture: what a case does to its copy reaches no later case"
  else
    bad "$1: the built fixture: what a case does to its copy reaches no later case"
  fi
  rm -rf "${again}"
}

# stopped_copy: a copy into ${BUILT} that stops part-way is no later case's
# start (#4800). The first case still has all of its own files, and the next
# has them too, from the builder run again.
stopped_copy() {
  build_two() { mkdir -p "${F}" && printf 'one\n' > "${F}/one" && printf 'two\n' > "${F}/two"; }
  cp() {
    local to
    for to in "$@"; do :; done
    mkdir -p "${to}/fix" && printf 'one\n' > "${to}/fix/one"
    return 1
  }
  fresh stopped build_two
  unset -f cp
  out="$(ls "${F}")"
  fresh stopped build_two
  out="${out} then $(ls "${F}")"
  # A third, which is a copy: what stopped is not in the way of the next.
  fresh stopped false
  out="${out} then $(ls "${F}")"
  if [ "$(tr '\n' ' ' <<< "${out}")" = 'one two then one two then one two ' ]; then
    ok "$1: the built fixture: a copy that stopped part-way is no later case's start"
  else
    bad "$1: the built fixture: a copy that stopped part-way is no later case's start"
  fi
}

# --- inside ----------------------------------------------------------------

new_inside() { fresh inside build_inside; }
build_inside() {
  write_fake
  mkdir -p "${F}" "${ROOT}/var/log/journal" "${ROOT}/var/lib/apt/periodic" "${ROOT}/etc/docker" \
    "${ROOT}/run/systemd/resolve" "${ROOT}/etc/default"
  printf 'IPV6=yes\nDEFAULT_INPUT_POLICY="DROP"\n' > "${ROOT}/etc/default/ufw"
  printf '{\n  "RunSSH": false\n}\n' | put tailscale-prefs
  printf '127.0.0.1\n' | put docker-bridge-hostip

  printf '0\n' | put uid
  put ufw-status << 'EOF'
Status: active
Logging: off
Default: deny (incoming), allow (outgoing), deny (routed)
New profiles: skip

To                         Action      From
--                         ------      ----
80/tcp                     ALLOW IN    Anywhere
443/tcp                    ALLOW IN    Anywhere
22/tcp on tailscale0       ALLOW IN    Anywhere
80/tcp (v6)                ALLOW IN    Anywhere (v6)
443/tcp (v6)               ALLOW IN    Anywhere (v6)
22/tcp (v6) on tailscale0  ALLOW IN    Anywhere (v6)
EOF
  put sshd-T << 'EOF'
port 22
listenaddress @TS4@:22
listenaddress [fd7a:115c:a1e0::7]:22
permitrootlogin no
allowusers ops
passwordauthentication no
kbdinteractiveauthentication no
kexalgorithms sntrup761x25519-sha512@openssh.com
versionaddendum none
EOF
  printf 'ops sudo users\n' | put groups-ops
  # As sudo 1.9.15 lists the rules of a user in Ubuntu's sudo group (#5067).
  put sudo-l-ops << 'EOF'
Matching Defaults entries for ops on box:
    env_reset, mail_badpass, secure_path=/usr/local/sbin\:/usr/local/bin\:/usr/sbin\:/usr/bin, use_pty

User ops may run the following commands on box:
    (ALL : ALL) ALL
EOF
  put ss << 'EOF'
tcp   LISTEN 0      4096   @TS4@:22                 0.0.0.0:*    users:(("sshd",pid=900,fd=3))
tcp   LISTEN 0      4096   [fd7a:115c:a1e0::7]:22   [::]:*       users:(("sshd",pid=900,fd=4))
tcp   LISTEN 0      4096   0.0.0.0:80               0.0.0.0:*    users:(("docker-proxy",pid=1200,fd=7))
tcp   LISTEN 0      4096   [::]:80                  [::]:*       users:(("docker-proxy",pid=1201,fd=7))
tcp   LISTEN 0      4096   0.0.0.0:443              0.0.0.0:*    users:(("docker-proxy",pid=1202,fd=7))
tcp   LISTEN 0      4096   [::]:443                 [::]:*       users:(("docker-proxy",pid=1203,fd=7))
tcp   LISTEN 0      4096   127.0.0.1:8787           0.0.0.0:*    users:(("docker-proxy",pid=1204,fd=7))
tcp   LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*    users:(("systemd-resolve",pid=600,fd=15))
tcp   LISTEN 0      4096   @TS4@:41000              0.0.0.0:*    users:(("tailscaled",pid=700,fd=20))
udp   UNCONN 0      0      127.0.0.53%lo:53         0.0.0.0:*    users:(("systemd-resolve",pid=600,fd=14))
udp   UNCONN 0      0      192.0.2.10%eth0:68       0.0.0.0:*    users:(("systemd-network",pid=500,fd=22))
udp   UNCONN 0      0      [fe80::1]%eth0:546       [::]:*       users:(("systemd-network",pid=500,fd=23))
udp   UNCONN 0      0      0.0.0.0:41641            0.0.0.0:*    users:(("tailscaled",pid=700,fd=9))
udp   UNCONN 0      0      [::]:41641               [::]:*       users:(("tailscaled",pid=700,fd=10))
EOF
  printf 'enabled\n' | put uu-enabled
  put apt-config << 'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Allowed-Origins "";
Unattended-Upgrade::Allowed-Origins:: "${distro_id}:${distro_codename}";
Unattended-Upgrade::Origins-Pattern "";
Unattended-Upgrade::Origins-Pattern:: "origin=Ubuntu,archive=${distro_codename}-security";
Unattended-Upgrade::Origins-Pattern:: "origin=Docker,archive=${distro_codename}";
Unattended-Upgrade::Origins-Pattern:: "origin=Tailscale,codename=${distro_codename}";
EOF
  printf '|/bin/false\n' | put sysctl-kernel.core_pattern
  printf '0\n' | put sysctl-fs.suid_dumpable
  : | put swapon
  printf 'local\n' | put docker-logdriver
  printf 'true\n' | put docker-bridge-ipv6
  printf 'c1\n' | put docker-ps
  # The private ranges are not public: Docker's bridge pool, and the other two.
  printf 'caddy: serving on :443, client @TS4@ healthy\nupstream 172.17.0.2:8787 via 10.0.0.5 and 192.168.1.20\n' \
    | put container-c1.log
  printf '/caddy\n' | put container-c1.name
  put ip-addr << 'EOF'
2: eth0    inet 192.0.2.10/24 metric 100 brd 192.0.2.255 scope global dynamic eth0\       valid_lft 86000sec preferred_lft 86000sec
2: eth0    inet6 2001:db8:10::10/64 scope global \       valid_lft forever preferred_lft forever
EOF
  printf 'default via 192.0.2.1 dev eth0 proto dhcp src 192.0.2.10 metric 100\n' | put ip-route4
  printf 'default via fe80::1 dev eth0 proto ra metric 100 pref medium\n' | put ip-route6
  put journal << 'EOF'
2026-12-04T21:00:00+0000 box systemd-timesyncd[500]: Contacted time server 198.51.100.123:123 (ntp.example.org).
2026-12-04T21:00:01+0000 box systemd-networkd[501]: eth0: DHCPv4 address 192.0.2.10/24, gateway 192.0.2.1 acquired from 192.0.2.1
2026-12-04T21:00:02+0000 box systemd-resolved[600]: Using degraded feature set UDP instead of UDP+EDNS0 for DNS server 192.0.2.53.
2026-12-04T21:00:03+0000 box sshd[901]: Accepted publickey for ops from @TS4@ port 50122 ssh2
2026-12-04T21:00:04+0000 box sshd[902]: Accepted publickey for ops from fd7a:115c:a1e0::9 port 50123 ssh2
2026-12-04T21:00:05+0000 box tailscaled[700]: peers: @CGNAT_FIRST@ @CGNAT_LAST@ box.your-tailnet.ts.net
2026-12-04T21:00:06+0000 box sshd[903]: Server listening on fd7a:115c:a1e0::7 port 22 (OpenSSH_9.6p1)
2026-12-04T21:00:07+0000 box kernel: eth0: link up at 21:00:07, mac 52:54:00:12:34:56
EOF
  daemon_json '"ipv6":true,"ip6tables":true'
  # The connection cap (#3814, #3850), as `iptables -S DOCKER-USER` prints
  # it on a box (read from real iptables, nft and legacy): bootstrap.sh's
  # rules and nothing else, as current Docker leaves the chain empty. IPv6
  # has the /64 cap, then the /48 one.
  # The nft backend, as Ubuntu 24.04 ships it (#3873).
  printf 'iptables v1.8.10 (nf_tables)\n' | put version-4
  printf 'ip6tables v1.8.10 (nf_tables)\n' | put version-6
  { printf -- '-N DOCKER-USER\n'; cap_rule 256 32; } | put iptables-4
  { printf -- '-N DOCKER-USER\n'; cap_rule 256 64; cap_rule 1024 48; } | put iptables-6
  # FORWARD as Docker and tailscaled leave it: tailscaled's jump first, then
  # Docker's to DOCKER-USER, then the rest.
  for family in 4 6; do
    printf -- '-P FORWARD DROP\n-A FORWARD -j ts-forward\n-A FORWARD -j DOCKER-USER\n-A FORWARD -j DOCKER-FORWARD\n-A FORWARD -j ufw-before-logging-forward\n' \
      | put "forward-${family}"
  done
  printf 'enabled\n' | put systemctl-is-enabled-onyourleft-connection-cap.service
  # The login records, binary and NUL-padded as on a box, holding only the
  # tailnet's addresses. A `pts/0` terminal and a user name ending in a digit
  # sit right before each address.
  utmp_record pts/0 ops2 "${TS4}" > "${ROOT}/var/log/wtmp"
  utmp_record ssh:notty ops2 "${TS4}" > "${ROOT}/var/log/btmp"
  { head -c 292000 /dev/zero; lastlog_record pts/0 "${TS4}"; } > "${ROOT}/var/log/lastlog"
  touch "${ROOT}/var/lib/apt/periodic/unattended-upgrades-stamp"
  printf 'nameserver 127.0.0.53\noptions edns0 trust-ad\n' > "${ROOT}/etc/resolv.conf"
  printf 'nameserver 192.0.2.53\n' > "${ROOT}/run/systemd/resolve/resolv.conf"
  printf '2026-12-04T21:00:03.000000+00:00 box sshd[901]: Accepted publickey for ops from @TS4@ port 50122 ssh2\n' \
    > "${ROOT}/var/log/auth.log"
  printf '2026-12-04T21:00:00.000000+00:00 box systemd-timesyncd[500]: Contacted time server 198.51.100.123:123 (ntp.example.org).\n2026-12-04T21:00:01.000000+00:00 box cloud-init[400]: address 192.0.2.10 via 192.0.2.1, resolver 192.0.2.53, 2001:db8:10::10\n' \
    > "${ROOT}/var/log/syslog"
  printf '2026-12-04 21:00:00 status installed libexample:amd64 2.6.1.1.4-1\n' > "${ROOT}/var/log/dpkg.log"
  printf 'Dec  4 20:00:00 box sshd[800]: Accepted publickey for ops from @TS4@ port 40000 ssh2\n' > "${tmp}/rotated"
  # The journal's own files are binary and are read through journalctl, so a
  # stray address in one must not count twice or be read raw.
  printf 'MESSAGE=Contacted time server 198.51.100.123:123\n' > "${ROOT}/var/log/journal/system.journal"
  subst "${ROOT}/var/log/auth.log" "${tmp}/rotated"
  gzip -c "${tmp}/rotated" > "${ROOT}/var/log/auth.log.2.gz"
  stack_fixtures
}

# The compose stack (#3729): caddy (c1), the instance (c2) and the backup
# (c3), running the COMMITTED compose.yaml from a deploy folder, with the
# instance's secrets folder beside it.
DEPLOY=/srv/onyourleft/apps/instance/deploy/vps
CADDY_IMAGE="$(sed -n 's/^ *image: \(ghcr\.io\/openzigs\/dhi\/caddy:.*\)$/\1/p' "${HERE}/compose.yaml")"
CADDY_DIGEST="${CADDY_IMAGE##*@}"
ALLOY_IMAGE="$(sed -n 's/^ *image: \(ghcr\.io\/openzigs\/dhi\/alloy:.*\)$/\1/p' "${HERE}/compose.yaml")"
ALLOY_DIGEST="${ALLOY_IMAGE##*@}"
stack_fixtures() {
  mkdir -p "${ROOT}${DEPLOY}/secrets"
  cp "${HERE}/compose.yaml" "${ROOT}${DEPLOY}/compose.yaml"
  printf 'OYL_INSTANCE_IMAGE=onyourleft-instance:v1\nOYL_VPS_HOSTNAME=box.example.org\nOYL_RESTIC_IMAGE=onyourleft-restic:0123456789ab\nOYL_BACKUP_DIR=/srv/backups\n' \
    > "${ROOT}${DEPLOY}/.env"
  printf 'tag=hosted-v1\ncommit=0123456789abcdef0123456789abcdef01234567\nimage=onyourleft-instance:v1\n' \
    > "${ROOT}${DEPLOY}/.deployed"
  printf 'fixture-secret-key-value\n' > "${ROOT}${DEPLOY}/secrets/instance-secret-key"
  printf 'fixture-metrics-token-value\n' > "${ROOT}${DEPLOY}/secrets/metrics-token"
  printf '1000\n' | put stat-secrets
  printf '1000 600\n' | put stat-instance-secret-key
  printf '1000 600\n' | put stat-metrics-token
  printf 'c1\nc2\nc3\nc4\n' | put docker-ps
  printf 'c1\nc2\nc3\nc4\n' | put docker-ps-stack
  printf '%s\n' 'caddy|0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, [::]:443->443/tcp' \
    'instance|8787/tcp' 'backup|8787/tcp' 'alloy|12345/tcp' | put docker-ps-ports
  printf 'caddy|%s|sha256:aaa1|%s/compose.yaml\n' "${CADDY_IMAGE}" "${DEPLOY}" | put container-c1.info
  printf 'instance|onyourleft-instance:v1|sha256:bbb2|%s/compose.yaml\n' "${DEPLOY}" | put container-c2.info
  printf 'backup|onyourleft-instance:v1|sha256:bbb2|%s/compose.yaml\n' "${DEPLOY}" | put container-c3.info
  printf 'ghcr.io/openzigs/dhi/caddy@%s\n' "${CADDY_DIGEST}" | put image-sha256:aaa1.digests
  printf '/var/lib/docker/volumes/onyourleft_caddy_data/_data|/data\n%s/caddy|/etc/caddy\n' "${DEPLOY}" \
    | put container-c1.mounts
  printf '/var/lib/docker/volumes/onyourleft_data/_data|/data\n%s/secrets|/run/secrets/onyourleft\n' "${DEPLOY}" \
    | put container-c2.mounts
  printf '/var/lib/docker/volumes/onyourleft_data/_data|/data\n/srv/backups|/backups\n' | put container-c3.mounts
  printf 'PATH=/usr/local/bin\nXDG_DATA_HOME=/data\nOYL_VPS_HOSTNAME=box.example.org\n' | put container-c1.env
  printf '%s\n' PATH=/usr/local/bin OYL_INSTANCE_SECRETS_DIR=/run/secrets/onyourleft \
    OYL_INSTANCE_ORIGIN=https://box.example.org OYL_INSTANCE_REGISTRATION=invite \
    OYL_INSTANCE_DISCORD_BOT_TOKEN_FILE=/run/secrets/onyourleft/discord-bot-token \
    OYL_INSTANCE_METRICS_TOKEN= OYL_INSTANCE_SECURITY_EXPIRES=2027-06-01T00:00:00.000Z | put container-c2.env
  printf 'PATH=/usr/local/bin\n' | put container-c3.env
  printf 'instance: listening on :8787\n' | put container-c2.log
  printf '/instance\n' | put container-c2.name
  printf 'backup: snapshot written\n' | put container-c3.log
  printf '/backup\n' | put container-c3.name
  alerting_fixtures
  restic_fixtures
}

# Alerting (#3732): Alloy (c4) with its own secrets folder, the PAM hook, the
# owner's two root-only files, the timers and a fresh host-metrics file.
alerting_fixtures() {
  mkdir -p "${ROOT}${DEPLOY}/secrets-alloy" "${ROOT}/etc/pam.d" "${ROOT}/etc/onyourleft" \
    "${ROOT}/usr/local/lib/onyourleft" "${ROOT}/var/lib/onyourleft/host-metrics"
  printf 'fixture-metrics-token-value\n' > "${ROOT}${DEPLOY}/secrets-alloy/metrics-token"
  printf 'fixture-remote-write-token\n' > "${ROOT}${DEPLOY}/secrets-alloy/remote-write-token"
  printf '473\n' | put stat-secrets-alloy
  printf '473 400\n' | put stat-secrets-alloy-metrics-token
  printf '473 400\n' | put stat-secrets-alloy-remote-write-token
  printf 'alloy|%s|sha256:ddd4|%s/compose.yaml\n' "${ALLOY_IMAGE}" "${DEPLOY}" | put container-c4.info
  printf 'ghcr.io/openzigs/dhi/alloy@%s\n' "${ALLOY_DIGEST}" | put image-sha256:ddd4.digests
  printf '%s/alloy|/etc/alloy\n%s/secrets-alloy|/run/secrets/alloy\n/var/lib/onyourleft/host-metrics|/host-metrics\n' \
    "${DEPLOY}" "${DEPLOY}" | put container-c4.mounts
  printf '%s\n' PATH=/usr/local/bin OYL_ALLOY_REMOTE_WRITE_URL=https://prometheus.example.org/api/prom/push \
    OYL_ALLOY_REMOTE_WRITE_USER=000000 | put container-c4.env
  printf 'level=error msg="fixture"\n' | put container-c4.log
  printf '/alloy\n' | put container-c4.name
  printf '%s\n' "${CADDY_IMAGE}" onyourleft-instance:v1 onyourleft-instance:v1 "${ALLOY_IMAGE}" | put docker-ps-images
  printf 'openssh-server install ok installed\nufw install ok installed\n' | put dpkg
  local stack
  for stack in sshd sudo; do
    printf '%s\n' '# PAM configuration for the fixture.' \
      '# The login and sudo push (#3732), written by alerting.sh. First, above pam_env: see alerting.sh.' \
      'session optional pam_exec.so quiet seteuid type=open_session /usr/local/lib/onyourleft/login-push.sh' \
      '@include common-auth' \
      'session    required     pam_env.so user_readenv=1 envfile=/etc/default/locale' \
      '@include common-session' > "${ROOT}/etc/pam.d/${stack}"
  done
  printf '#!/bin/sh\n' > "${ROOT}/usr/local/lib/onyourleft/login-push.sh"
  printf '0 755\n' | put stat-login-push.sh
  printf 'https://ntfy.example.org/your-topic\n' > "${ROOT}/etc/onyourleft/ntfy-url"
  printf 'https://hc-ping.example.org/your-check\n' > "${ROOT}/etc/onyourleft/healthchecks-url"
  printf '0 600\n' | put stat-ntfy-url
  printf 'https://ntfy.example.org/another-your-topic\n' > "${ROOT}/etc/onyourleft/ntfy-url-instance"
  printf 'https://ntfy.example.org/another-your-topic\n' > "${ROOT}${DEPLOY}/secrets/ntfy-url"
  printf '0 600\n' | put stat-ntfy-url-instance
  printf '1000 600\n' | put stat-secrets-ntfy-url
  printf '0 600\n' | put stat-healthchecks-url
  printf 'enabled\n' | put systemctl-is-enabled-onyourleft-daily-check.timer
  printf 'enabled\n' | put systemctl-is-enabled-onyourleft-host-metrics.timer
  printf 'oyl_host_metrics_written_seconds 1\n' > "${ROOT}/var/lib/onyourleft/host-metrics/onyourleft.prom"
}

# The off-box backup (#3731): restic.compose.yaml beside compose.yaml, its
# credentials folder, and what restic, Compose and B2 answer. "Now" is
# 2026-12-06T12:00:00Z, and the newest snapshot is 2 h 45 min older.
NOW=1796558400
restic_fixtures() {
  cp "${HERE}/restic.compose.yaml" "${ROOT}${DEPLOY}/restic.compose.yaml"
  # Written straight to the fixture folder: these hold no @…@ placeholder,
  # and put's sed would cost four processes a file in every case.
  # The backup service's local snapshots: the newest 3 hours old.
  mkdir -p "${ROOT}${DEPLOY}/secrets-restic" "${ROOT}/srv/backups/snapshot-2026-12-06T03-00-00-000Z" \
    "${ROOT}/srv/backups/snapshot-2026-12-06T09-00-00-000Z" "${ROOT}/srv/backups/pre-deploy"
  printf '[default]\naws_access_key_id = K004fixturekeyid\naws_secret_access_key = fixture-application-key-value\n' \
    > "${ROOT}${DEPLOY}/secrets-restic/b2-credentials"
  printf 'fixture-restic-password\n' > "${ROOT}${DEPLOY}/secrets-restic/restic-password"
  printf 'https://hc-ping.example.org/fixture-backup\n' > "${ROOT}${DEPLOY}/secrets-restic/ping-backup"
  printf '1000 700\n' > "${F}/stat-secrets-restic"
  for file in b2-credentials restic-password ping-backup; do printf '1000 600\n' > "${F}/stat-${file}"; done
  printf '%s\n' "${NOW}" > "${F}/now"
  snapshot_at 2026-12-06T09:15:02.123456789Z
  cat > "${F}/restic-config" << 'EOF'
name: onyourleft-restic
services:
  restic:
    cap_drop:
      - ALL
    environment:
      AWS_SHARED_CREDENTIALS_FILE: /run/secrets/restic/b2-credentials
      RESTIC_CACHE_DIR: /cache
      RESTIC_PASSWORD_FILE: /run/secrets/restic/restic-password
      RESTIC_REPOSITORY_FILE: /run/secrets/restic/repository
    image: onyourleft-restic:0123456789ab
    read_only: true
EOF
  b2_answer '"writeFiles", "listBuckets", "listFiles", "readFiles"' "${B2_BUCKET}"
  b2_rules '{ "daysFromHidingToDeleting": 21, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
}

# b2_rules <rules>: b2_list_buckets's answer, the bucket's lifecycle rules varied.
b2_rules() {
  cat > "${F}/b2-buckets" << EOF
{
  "buckets": [
    {
      "accountId": "fixtureaccount",
      "bucketId": "fixturebucketid",
      "bucketName": "fixture-bucket",
      "bucketType": "allPrivate",
      "lifecycleRules": [
        $1
      ],
      "revision": 3
    }
  ]
}
EOF
}

# b2_says <case> <FAIL line>: the last run printed that whole line.
b2_says() { if grep -qxF -- "FAIL $2" <<< "${out}"; then ok "$1"; else bad "$1"; fi; }

# snapshot_at <time>: restic's `snapshots --json` with one snapshot at that time.
snapshot_at() {
  printf '[{"time":"%s","tree":"aa11","paths":["/backups"],"hostname":"onyourleft","username":"","id":"bb22","short_id":"bb22"}]\n' \
    "$1" > "${F}/restic-snapshots"
}

# b2_answer <capabilities> <buckets, a JSON list or null>:
# b2_authorize_account's answer, in the shape v4 gives (#5115). groupsApi's own
# `capabilities` comes first, where a reader that took the first would find it.
B2_BUCKET='[ { "id": "fixturebucketid", "name": "fixture-bucket" } ]'
b2_answer() {
  cat > "${F}/b2-authorize" << EOF
{
  "accountId": "fixtureaccount",
  "apiInfo": {
    "groupsApi": {
      "capabilities": [ "all" ],
      "groupsApiUrl": "https://api000.backblazeb2.com",
      "infoType": "groupsApi"
    },
    "storageApi": {
      "absoluteMinimumPartSize": 5000000,
      "allowed": {
        "buckets": $2,
        "capabilities": [
          $1
        ],
        "namePrefix": null
      },
      "apiUrl": "https://api000.backblazeb2.com",
      "downloadUrl": "https://f000.backblazeb2.example.org",
      "infoType": "storageApi",
      "recommendedPartSize": 100000000,
      "s3ApiUrl": "https://s3.example.org"
    }
  },
  "applicationKeyExpirationTimestamp": null,
  "authorizationToken": "fixture-session-token"
}
EOF
}

# cap_rule <above> <mask>: one rule of the connection cap as `iptables -S`
# prints it. Written here a second time, so that a changed word in lib.sh
# turns this suite red.
cap_rule() {
  printf -- '-A DOCKER-USER -p tcp -m tcp --tcp-flags FIN,SYN,RST,ACK SYN -m multiport --dports 80,443 -m conntrack --ctstate DNAT -m connlimit --connlimit-above %s --connlimit-mask %s --connlimit-saddr -m comment --comment onyourleft-connection-cap -j REJECT --reject-with tcp-reset\n' "$1" "$2"
}

# daemon_json <ipv6 part>: the bootstrap's daemon.json, the IPv6 part varied.
daemon_json() {
  printf '{"log-driver":"local","log-opts":{"max-size":"10m"},%s,"ip":"127.0.0.1","default-network-opts":{"bridge":{"com.docker.network.bridge.host_binding_ipv4":"127.0.0.1"}}}\n' \
    "$1" > "${ROOT}/etc/docker/daemon.json"
}

INSIDE_NAMES=(
  "inside: ufw active, default deny incoming"
  "inside: ufw logging off"
  "inside: ufw allows only 80/tcp, 443/tcp and 22/tcp on tailscale0"
  "inside: sshd password and keyboard-interactive auth off"
  "inside: sshd root login off"
  "inside: sshd listens only on the tailnet"
  "inside: nothing public listens but 80 and 443"
  "inside: unattended-upgrades on for security, Docker and Tailscale"
  "inside: unattended-upgrades ran in the last 2 days"
  "inside: core dumps off"
  "inside: swap off"
  "inside: docker log driver local with max-size"
  "inside: docker IPv6 and ip6tables on"
  "inside: no public address in /var/log"
  "inside: no public address in the journal"
  "inside: no public address in container logs"
  "inside: ufw covers IPv6"
  "inside: Tailscale SSH off"
  "inside: docker publishes ports on loopback unless told otherwise"
  "inside: docker publishes only caddy's 80/tcp and 443/tcp, as compose.yaml does"
  "inside: running images match compose.yaml's digests"
  "inside: the secrets folder is uid 1000 with 0600 files, on the instance only"
  "inside: no container's environment holds a secret value"
  "inside: a per-source cap of 256 connections on 80 and 443 (1024 an IPv6 /48), first in DOCKER-USER, both families, logging nothing"
  "inside: no fail2ban, CrowdSec or request-capturing error tracker"
  "inside: SSH logins and sudo push through PAM, the topic in a root-only file"
  "inside: the daily check and host metrics run on timers, the ping URL in a root-only file"
  "inside: Alloy's secrets are uid 473 with 0400 files, on alloy only, its scrape token the instance's"
  "inside: the newest complete restic snapshot, and the local snapshot it copies, are under 7 hours old"
  "inside: the restic image is the one built at the deployed commit"
  "inside: secrets-restic/ is uid 1000 and 0700, its files 0600, mounted by restic only"
  "inside: the B2 key holds exactly listBuckets, listFiles, readFiles and writeFiles, on one bucket"
  "inside: the B2 bucket deletes a hidden file after 14 to 21 days, and hides nothing itself"
  "inside: the backup and restic environments hold no secret"
  "inside: security.txt's Expires is more than 30 days away"
  "inside: sshd offers only hybrid post-quantum key exchange"
  "inside: mail links off until the App Link is verified (#3909)"
  "inside: sudo asks the ops user for a password"
  "inside: the instance pushes to a topic of its own, not the box's"
  "inside: the ops user is in neither the docker nor the lxd group"
)
SUDO_PASSWORD="inside: sudo asks the ops user for a password"
OPS_GROUPS="inside: the ops user is in neither the docker nor the lxd group"
SSHD_KEX="inside: sshd offers only hybrid post-quantum key exchange"

# INSIDE_ONLY: the lines a run checks, when a block of cases is about a few
# of them; empty is all, and runs check.sh itself.
INSIDE_ONLY=''

# cut_check <check function...>: a copy of check.sh, beside a copy of lib.sh,
# whose inside() runs only the named lines, so a case about one line does not
# pay for all of them. check.sh itself has no such switch (#3877): the
# shipped script has no test-only path. False, printing why, when a name is
# not a line inside() runs, so a typo is never an empty clean run.
cut_check() {
  local dir="${tmp}/cut" want="$#" kept
  mkdir -p "${dir}" && cp "${HERE}/lib.sh" "${dir}/lib.sh" || return 1
  awk -v only=" $* " '
    /^inside\(\) \{$/ { body = 1 }
    body && /^}$/ { body = 0 }
    body && /^  check_[a-z0-9_]+$/ { if (index(only, " " substr($0, 3) " ") == 0) next }
    { print }' "${CHECK}" > "${dir}/check.sh" || return 1
  kept="$(sed -n '/^inside() {$/,/^}$/p' "${dir}/check.sh" | grep -cE '^  check_[a-z0-9_]+$')"
  if [ "${kept}" -ne "${want}" ]; then
    printf 'cut-down check.sh: %s of the %s named line(s) are lines inside() runs\n' "${kept}" "${want}"
    return 1
  fi
}

run_inside() {
  local check="${CHECK}"
  if [ -n "${INSIDE_ONLY}" ]; then
    # shellcheck disable=SC2086 # one function name a word
    if ! out="$(cut_check ${INSIDE_ONLY})"; then
      code=99
      return
    fi
    check="${tmp}/cut/check.sh"
  fi
  out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_TEST_ROOT="${ROOT}" bash "${check}" --inside 2>&1)"
  code=$?
}

# expect <case> <expected FAIL name...>: the run's FAIL lines are exactly
# these, every other line is PASS, the exit says so, and no value leaked.
expect() {
  local name="$1" want got line value
  shift
  want="$(printf '%s\n' "$@" | sed '/^$/d' | sort)"
  got="$(printf '%s\n' "${out}" | sed -n 's/^FAIL //p' | sed 's/ -- .*//' | sort)"
  while IFS= read -r line; do
    case "${line}" in
      'PASS '* | 'FAIL '*) ;;
      *)
        bad "${name}: a line that is neither PASS nor FAIL"
        return
        ;;
    esac
  done <<< "${out}"
  for value in "${SECRET_VALUES[@]}"; do
    if grep -qF -- "${value}" <<< "${out}"; then
      bad "${name}: the output names a fixture value"
      return
    fi
  done
  if [ "${got}" != "${want}" ]; then
    bad "${name}: expected FAIL lines [${want//$'\n'/; }], got [${got//$'\n'/; }]"
    return
  fi
  if { [ -z "${want}" ] && [ "${code}" -ne 0 ]; } || { [ -n "${want}" ] && [ "${code}" -eq 0 ]; }; then
    bad "${name}: exit ${code} does not match the FAIL lines"
    return
  fi
  ok "${name}"
}

# edit <fixture> <sed expression>: change one fixture file.
edit() {
  sed -e "$2" "$1" > "$1.edit"
  mv "$1.edit" "$1"
}

# --part splits the cases in five for CI's concurrent vps step (rules.yml):
# the host's inside lines in three (the host's own, the compose stack's with
# alerting, and the connection cap's: `host` alone was 172 cases one after
# another and the step's long pole, #4786), the off-box backup's lines, and
# --outside. A part starts from what the part before it leaves in the shell,
# so the whole suite and the five parts run each case alike.

# The lines before the off-box backup's, which the three host parts run.
LINES_BEFORE_BACKUP='check_ufw check_sshd check_ops_groups check_sudo_password check_listeners check_unattended check_core_and_swap check_tailscale_ssh check_docker check_connection_cap check_addresses check_stack_ports check_stack_images check_stack_secrets check_stack_environment check_security_txt_expiry check_no_trackers check_login_pushes check_instance_topic check_alerting_timers check_alloy_secrets'

if part host; then

new_inside
run_inside
expect "inside: the all-good fixture is green"
if [ "$(grep -c '^PASS ' <<< "${out}")" -eq "${#INSIDE_NAMES[@]}" ]; then
  ok "inside: the all-good fixture prints one PASS per check (${#INSIDE_NAMES[@]})"
else
  bad "inside: the all-good fixture prints one PASS per check"
fi

built_fixture inside new_inside build_inside
stopped_copy inside

# From here each case runs the lines before the off-box backup's, the ones
# these cases are about; the few that need every line say so. The backup's
# own block, further down, runs its own.
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"

new_inside
printf '1000\n' | put uid
run_inside
expect "inside: not root is one FAIL and nothing else" "inside: running as root"

new_inside
edit "${F}/ufw-status" 's/^Default: deny (incoming)/Default: allow (incoming)/'
run_inside
expect "inside: ufw default allow incoming" "${INSIDE_NAMES[0]}"

new_inside
edit "${F}/ufw-status" 's/^Status: active/Status: inactive/'
run_inside
expect "inside: ufw inactive" "${INSIDE_NAMES[0]}"

new_inside
edit "${F}/ufw-status" 's/^Logging: off/Logging: on (low)/'
run_inside
expect "inside: ufw logging on" "${INSIDE_NAMES[1]}"

new_inside
printf '443/udp                    ALLOW IN    Anywhere\n' >> "${F}/ufw-status"
run_inside
expect "inside: ufw allows 443/udp (HTTP/3)" "${INSIDE_NAMES[2]}"

new_inside
edit "${F}/ufw-status" 's/^22\/tcp on tailscale0      /22\/tcp                   /'
run_inside
expect "inside: ufw allows 22 on every interface" "${INSIDE_NAMES[2]}"

new_inside
printf '8787/tcp                   LIMIT IN    Anywhere\n' >> "${F}/ufw-status"
run_inside
expect "inside: ufw LIMIT counts as allowing" "${INSIDE_NAMES[2]}"

new_inside
printf '3306/tcp                   DENY IN     Anywhere\n' >> "${F}/ufw-status"
run_inside
expect "inside: a ufw DENY rule is not an allow"

new_inside
edit "${F}/sshd-T" 's/^passwordauthentication no/passwordauthentication yes/'
run_inside
expect "inside: sshd password auth on" "${INSIDE_NAMES[3]}"

new_inside
edit "${F}/sshd-T" 's/^kbdinteractiveauthentication no/kbdinteractiveauthentication yes/'
run_inside
expect "inside: sshd keyboard-interactive auth on" "${INSIDE_NAMES[3]}"

new_inside
edit "${F}/sshd-T" 's/^permitrootlogin no/permitrootlogin prohibit-password/'
run_inside
expect "inside: sshd root login by key" "${INSIDE_NAMES[4]}"

# #5067: each way sudo 1.9.15 lists a user it asks for no password, as a real
# one printed it: the cloud image's rule, one command, and the three Defaults
# (for the user, for one command, and by group).
for passwordless in '    (ALL) NOPASSWD: ALL' '    (root) NOPASSWD: /usr/bin/id' \
  '    env_reset, use_pty, !authenticate' '    Defaults!/usr/bin/id !authenticate' \
  '    env_reset, use_pty, exempt_group=sudo'; do
  new_inside
  printf '%s\n' "${passwordless}" >> "${F}/sudo-l-ops"
  run_inside
  expect "inside: sudo asks the ops user for no password (${passwordless#"    "})" "${SUDO_PASSWORD}"
done

new_inside
printf 'User ops is not allowed to run sudo on box.\n' > "${F}/sudo-l-ops"
run_inside
expect "inside: no sudo rule for the ops user at all" "${SUDO_PASSWORD}"

new_inside
rm "${F}/sudo-l-ops"
run_inside
expect "inside: sudo lists nothing" "${SUDO_PASSWORD}"

# The name comes from sshd's AllowUsers: another user's rules are read under
# that user's name, and with no name nothing is guessed.
new_inside
edit "${F}/sshd-T" 's/^allowusers ops/allowusers rider/'
mv "${F}/sudo-l-ops" "${F}/sudo-l-rider"
mv "${F}/groups-ops" "${F}/groups-rider"
run_inside
expect "inside: the user in AllowUsers is the one whose rules are read"

for names in '' $'allowusers ops\nallowusers rider' 'allowusers *'; do
  new_inside
  grep -v '^allowusers ' "${F}/sshd-T" > "${F}/sshd-T.edit"
  printf '%s\n' "${names}" >> "${F}/sshd-T.edit"
  mv "${F}/sshd-T.edit" "${F}/sshd-T"
  run_inside
  expect "inside: AllowUsers does not name one user (${names//$'\n'/, })" "${SUDO_PASSWORD}" "${OPS_GROUPS}"
  if grep -qxF "FAIL ${SUDO_PASSWORD} -- sshd's AllowUsers does not name one user: run bootstrap.sh" <<< "${out}" &&
    grep -qxF "FAIL ${OPS_GROUPS} -- sshd's AllowUsers does not name one user: run bootstrap.sh" <<< "${out}"; then
    ok "inside: AllowUsers does not name one user (${names//$'\n'/, }): the line says so"
  else
    bad "inside: AllowUsers does not name one user (${names//$'\n'/, }): the line says so"
  fi
done

# #5084: a group added to the ops user after the bootstrap. Each line names the
# command that takes it out, and never the user.
REMOVE='sudo gpasswd -d <ops user>'
for case in "ops sudo docker|${REMOVE} docker" "lxd ops sudo|${REMOVE} lxd" \
  "ops docker sudo lxd|${REMOVE} docker && ${REMOVE} lxd"; do
  new_inside
  printf '%s\n' "${case%%|*}" > "${F}/groups-ops"
  run_inside
  expect "inside: the ops user's groups are ${case%%|*}" "${OPS_GROUPS}"
  if grep -qxF "FAIL ${OPS_GROUPS} -- that is root without a password: take it out, then reboot, because an open session keeps its groups: ${case#*|}" <<< "${out}"; then
    ok "inside: the ops user's groups are ${case%%|*}: the line names the command"
  else
    bad "inside: the ops user's groups are ${case%%|*}: the line names the command"
  fi
done

new_inside
printf 'ops sudo docker-users my-lxd\n' > "${F}/groups-ops"
run_inside
expect "inside: a group whose name only holds docker or lxd is neither"

for groups in missing empty; do
  new_inside
  rm "${F}/groups-ops"
  [ "${groups}" = missing ] || : > "${F}/groups-ops"
  run_inside
  expect "inside: the ops user's groups cannot be read (${groups})" "${OPS_GROUPS}"
  if grep -qxF "FAIL ${OPS_GROUPS} -- the groups of the user in sshd's AllowUsers could not be read" <<< "${out}"; then
    ok "inside: the ops user's groups cannot be read (${groups}): the line says so"
  else
    bad "inside: the ops user's groups cannot be read (${groups}): the line says so"
  fi
done

# #3902: sshd offers hybrid post-quantum key exchange and nothing else.
new_inside
edit "${F}/sshd-T" 's/^kexalgorithms .*/&,curve25519-sha256,curve25519-sha256@libssh.org/'
run_inside
expect "inside: sshd offers a classical key exchange too" "${SSHD_KEX}"

new_inside
edit "${F}/sshd-T" 's/^kexalgorithms .*/kexalgorithms curve25519-sha256/'
run_inside
expect "inside: sshd offers only a classical key exchange" "${SSHD_KEX}"

new_inside
edit "${F}/sshd-T" '/^kexalgorithms /d'
run_inside
expect "inside: sshd -T names no key exchange" "${SSHD_KEX}"

new_inside
edit "${F}/sshd-T" 's/^kexalgorithms .*/kexalgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com/'
run_inside
expect "inside: a newer sshd offering ML-KEM and both NTRU Prime names passes"

new_inside
edit "${F}/ss" 's/\[fd7a:115c:a1e0::7\]:22 /10.0.0.5:22             /'
run_inside
expect "inside: sshd also on a private address" "${INSIDE_NAMES[5]}"

new_inside
edit "${F}/ss" "s/${TS4}:22  /0.0.0.0:22/"
run_inside
expect "inside: sshd on every address" "${INSIDE_NAMES[5]}" "${INSIDE_NAMES[6]}"

new_inside
grep -v 'sshd' "${F}/ss" > "${F}/ss.edit" && mv "${F}/ss.edit" "${F}/ss"
run_inside
expect "inside: no sshd listener at all" "${INSIDE_NAMES[5]}"

new_inside
printf 'tcp   LISTEN 0      4096   0.0.0.0:8787             0.0.0.0:*    users:(("docker-proxy",pid=1300,fd=7))\n' >> "${F}/ss"
run_inside
expect "inside: the instance published on every address" "${INSIDE_NAMES[6]}"

new_inside
printf 'udp   UNCONN 0      0      [::]:443                 [::]:*       users:(("docker-proxy",pid=1301,fd=7))\n' >> "${F}/ss"
run_inside
expect "inside: 443/udp listening (HTTP/3)" "${INSIDE_NAMES[6]}"

new_inside
printf 'tcp   LISTEN 0      4096   192.0.2.10:9100          0.0.0.0:*    users:(("node_exporter",pid=1302,fd=3))\n' >> "${F}/ss"
run_inside
expect "inside: a service on the public address" "${INSIDE_NAMES[6]}"

new_inside
printf 'udp   UNCONN 0      0      0.0.0.0:5353             0.0.0.0:*    users:(("avahi-daemon",pid=1303,fd=12))\n' >> "${F}/ss"
run_inside
expect "inside: a public UDP service that is not exempt" "${INSIDE_NAMES[6]}"

new_inside
printf 'tcp   LISTEN 0      4096   0.0.0.0:41000            0.0.0.0:*    users:(("tailscaled",pid=700,fd=21))\n' >> "${F}/ss"
run_inside
expect "inside: tailscaled's exemption is for its UDP socket only, not a public TCP one" "${INSIDE_NAMES[6]}"

new_inside
printf 'disabled\n' | put uu-enabled
run_inside
expect "inside: unattended-upgrades disabled" "${INSIDE_NAMES[7]}"

new_inside
edit "${F}/apt-config" '/origin=Tailscale/d'
run_inside
expect "inside: unattended-upgrades without the Tailscale origin" "${INSIDE_NAMES[7]}"

new_inside
edit "${F}/apt-config" '/origin=Docker/d'
run_inside
expect "inside: unattended-upgrades without the Docker origin" "${INSIDE_NAMES[7]}"

new_inside
edit "${F}/apt-config" '/security/d'
run_inside
expect "inside: unattended-upgrades without the security origin" "${INSIDE_NAMES[7]}"

new_inside
touch -t 202001010000 "${ROOT}/var/lib/apt/periodic/unattended-upgrades-stamp"
run_inside
expect "inside: unattended-upgrades last ran long ago" "${INSIDE_NAMES[8]}"

new_inside
printf '|/usr/lib/systemd/systemd-coredump %%P %%u\n' | put sysctl-kernel.core_pattern
run_inside
expect "inside: core dumps go to systemd-coredump" "${INSIDE_NAMES[9]}"

new_inside
printf '2\n' | put sysctl-fs.suid_dumpable
run_inside
expect "inside: setuid processes dump core" "${INSIDE_NAMES[9]}"

new_inside
printf '/swap.img file 2G 0B -2\n' | put swapon
run_inside
expect "inside: a swap file is on" "${INSIDE_NAMES[10]}"

new_inside
printf 'json-file\n' | put docker-logdriver
run_inside
expect "inside: docker logs to json-file" "${INSIDE_NAMES[11]}"

new_inside
sed 's/"log-opts":{"max-size":"10m"},//' "${ROOT}/etc/docker/daemon.json" > "${tmp}/d" && mv "${tmp}/d" "${ROOT}/etc/docker/daemon.json"
run_inside
expect "inside: docker's local driver has no max-size" "${INSIDE_NAMES[11]}"

new_inside
printf 'false\n' | put docker-bridge-ipv6
run_inside
expect "inside: docker's bridge has no IPv6" "${INSIDE_NAMES[12]}"

new_inside
daemon_json '"ipv6":true,"ip6tables":false'
run_inside
expect "inside: docker with ip6tables off" "${INSIDE_NAMES[12]}"

new_inside
sed 's/^IPV6=yes/IPV6=no/' "${ROOT}/etc/default/ufw" > "${tmp}/u" && mv "${tmp}/u" "${ROOT}/etc/default/ufw"
run_inside
expect "inside: ufw with IPV6=no" "${INSIDE_NAMES[16]}"

for v6 in '80/tcp (v6)' '443/tcp (v6)' '22/tcp (v6) on tailscale0'; do
  new_inside
  grep -vF "${v6}  " "${F}/ufw-status" > "${F}/ufw-status.edit" && mv "${F}/ufw-status.edit" "${F}/ufw-status"
  run_inside
  expect "inside: ufw without the rule ${v6}" "${INSIDE_NAMES[16]}"
done

new_inside
edit "${F}/ufw-status" 's/^22\/tcp.* on tailscale0 .*$/&   # ssh over the tailnet/'
[ "$(grep -c '# ssh over the tailnet$' "${F}/ufw-status")" -eq 2 ] || bad "inside: the comment fixture holds two commented rules"
run_inside
expect "inside: a ufw rule with a comment is read like one without"

new_inside
printf '{\n  "RunSSH": true\n}\n' | put tailscale-prefs
run_inside
expect "inside: Tailscale SSH on" "${INSIDE_NAMES[17]}"

new_inside
: | put tailscale-prefs
run_inside
expect "inside: Tailscale's prefs cannot be read" "${INSIDE_NAMES[17]}"

new_inside
printf '0.0.0.0\n' | put docker-bridge-hostip
run_inside
expect "inside: docker's bridge publishes on every address" "${INSIDE_NAMES[18]}"

new_inside
sed 's/"ip":"127.0.0.1",//' "${ROOT}/etc/docker/daemon.json" > "${tmp}/d" && mv "${tmp}/d" "${ROOT}/etc/docker/daemon.json"
run_inside
expect "inside: daemon.json has no loopback default for the default bridge" "${INSIDE_NAMES[18]}"

new_inside
sed 's/,"default-network-opts":[^}]*}}//' "${ROOT}/etc/docker/daemon.json" > "${tmp}/d" && mv "${tmp}/d" "${ROOT}/etc/docker/daemon.json"
run_inside
expect "inside: daemon.json has no loopback default for compose's networks" "${INSIDE_NAMES[18]}"

# The address grep. Each source has a fixture with one rider's address in it.
new_inside
printf '2026-12-04T22:00:00.000000+00:00 box sshd[999]: Connection closed by 203.0.113.9 port 4242\n' \
  >> "${ROOT}/var/log/auth.log"
run_inside
expect "inside: an address in auth.log" "${INSIDE_NAMES[13]}"

new_inside
printf 'Dec  4 19:00:00 box sshd[700]: Failed password for root from 2001:db8:bad::9 port 22 ssh2\n' \
  | gzip -c > "${ROOT}/var/log/auth.log.3.gz"
run_inside
expect "inside: an address in a rotated, compressed log" "${INSIDE_NAMES[13]}"

new_inside
printf '2026-12-04T22:00:00.000000+00:00 box sshd[999]: invalid user systemd-timesyncd[1]: from 203.0.113.9\n' \
  >> "${ROOT}/var/log/syslog"
run_inside
expect "inside: a line that only mentions timesyncd is still read" "${INSIDE_NAMES[13]}"

new_inside
mkdir -p "${ROOT}/var/log/caddy"
printf '{"level":"error","request":{"remote_ip":"203.0.113.9","client_ip":"203.0.113.9"}}\n' \
  > "${ROOT}/var/log/caddy/error.log"
run_inside
expect "inside: an address in a log below /var/log" "${INSIDE_NAMES[13]}"

new_inside
printf '2026-12-04T22:00:00+0000 box sshd[999]: Accepted publickey for ops from 2001:db8:bad::9 port 4242 ssh2\n' \
  >> "${F}/journal"
run_inside
expect "inside: an IPv6 address in the journal" "${INSIDE_NAMES[14]}"

new_inside
printf '2026-12-04T22:00:00+0000 box sshd[999]: Accepted publickey for ops from 203.0.113.9 port 4242 ssh2\n' \
  >> "${F}/journal"
run_inside
expect "inside: an IPv4 address in the journal" "${INSIDE_NAMES[14]}"

new_inside
printf '2026-12-04T22:00:00+0000 box sshd[999]: Connection from @BELOW_CGNAT@ port 4242\n' >> "${F}/journal"
subst "${F}/journal"
run_inside
expect "inside: the address just below the tailnet range is public" "${INSIDE_NAMES[14]}"

new_inside
printf '2026-12-04T22:00:00+0000 box sshd[999]: Connection from @ABOVE_CGNAT@ port 4242\n' >> "${F}/journal"
subst "${F}/journal"
run_inside
expect "inside: the address just above the tailnet range is public" "${INSIDE_NAMES[14]}"

new_inside
printf '2026-12-04T22:00:00+0000 box sshd[999]: Connection from face:2001:db8:bad::9 port 4242\n' >> "${F}/journal"
run_inside
expect "inside: an IPv6 address glued to a word is still found" "${INSIDE_NAMES[14]}"

# The login records are binary, NUL-padded. Before the fix the NULs were
# deleted, which glued `pts/0`'s digit or a user name's last digit to the
# address and hid it.
new_inside
{ head -c 292000 /dev/zero; lastlog_record pts/0 203.0.113.9; } > "${ROOT}/var/log/lastlog"
run_inside
expect "inside: an address in lastlog after pts/0 (binary, NUL-padded)" "${INSIDE_NAMES[13]}"

new_inside
utmp_record ssh:notty rider7 203.0.113.9 >> "${ROOT}/var/log/btmp"
run_inside
expect "inside: an address in btmp after a user name ending in a digit" "${INSIDE_NAMES[13]}"

new_inside
utmp_record pts/0 rider7 203.0.113.9 > "${ROOT}/var/log/wtmp.1"
run_inside
expect "inside: an address in a rotated wtmp, after pts/0 and a user name ending in a digit" "${INSIDE_NAMES[13]}"

new_inside
utmp_record pts/1 ops2 2001:db8:bad::9 >> "${ROOT}/var/log/wtmp"
run_inside
expect "inside: an IPv6 address in wtmp" "${INSIDE_NAMES[13]}"

# A container's log is not the journal: a line laid out like timesyncd's is
# whatever the application printed, and is read.
new_inside
printf '2026-12-04T22:00:00+0000 box systemd-timesyncd[1]: request from 203.0.113.9\n' >> "${F}/container-c1.log"
run_inside
expect "inside: a container line that looks like timesyncd's is still read" "${INSIDE_NAMES[15]}"

new_inside
printf '203.0.113.9 - - [04/Dec/2026:22:00:00 +0000] "GET / HTTP/1.1" 200\n' >> "${F}/container-c1.log"
run_inside
expect "inside: an address in a container's log" "${INSIDE_NAMES[15]}"

new_inside
printf 'c1\nc2\n' | put docker-ps
printf 'instance: listening\n' | put container-c2.log
printf '/instance\n' | put container-c2.name
printf 'request from [2001:db8:bad::9]:5000\n' >> "${F}/container-c2.log"
run_inside
expect "inside: an address in the second container's log" "${INSIDE_NAMES[15]}"
if grep -q -- '-- in instance$' <<< "${out}"; then
  ok "inside: a container FAIL names the container"
else
  bad "inside: a container FAIL names the container"
fi

fi

if part stack; then
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"

# The compose stack (#3729): each line has fixtures that turn it, and only it, red.
STACK_PORTS_NAME="${INSIDE_NAMES[19]}"
STACK_IMAGES_NAME="${INSIDE_NAMES[20]}"
TOPIC_NAME="inside: the instance pushes to a topic of its own, not the box's"
STACK_SECRETS_NAME="${INSIDE_NAMES[21]}"
STACK_ENV_NAME="${INSIDE_NAMES[22]}"
TRACKERS_NAME="${INSIDE_NAMES[24]}"
PUSHES_NAME="${INSIDE_NAMES[25]}"
TIMERS_NAME="${INSIDE_NAMES[26]}"
ALLOY_NAME="${INSIDE_NAMES[27]}"

new_inside
printf '%s\n' 'caddy|0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, [::]:443->443/tcp' \
  'instance|127.0.0.1:8788->8788/tcp, 8787/tcp' 'backup|8787/tcp' | put docker-ps-ports
run_inside
expect "inside: the instance publishes a port, even on loopback" "${STACK_PORTS_NAME}"

new_inside
printf '%s\n' 'caddy|0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, [::]:443->443/tcp, 0.0.0.0:443->443/udp' \
  'instance|8787/tcp' 'backup|8787/tcp' | put docker-ps-ports
run_inside
expect "inside: caddy publishes 443/udp" "${STACK_PORTS_NAME}"

new_inside
printf '%s\n' 'caddy|0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp' 'instance|8787/tcp' 'backup|8787/tcp' \
  | put docker-ps-ports
run_inside
expect "inside: caddy publishes no IPv6 binding" "${STACK_PORTS_NAME}"

new_inside
printf '%s\n' 'caddy|0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, [::]:443->443/tcp' \
  'instance|8787/tcp' 'backup|8787/tcp' '|0.0.0.0:9000->9000/tcp' | put docker-ps-ports
run_inside
expect "inside: a container outside the stack publishes a port" "${STACK_PORTS_NAME}"

new_inside
printf 'caddy|ghcr.io/openzigs/dhi/caddy:2.11.9-debian13|sha256:aaa1|%s/compose.yaml\n' "${DEPLOY}" \
  | put container-c1.info
run_inside
expect "inside: caddy runs a tag, not the pinned digest" "${STACK_IMAGES_NAME}"

new_inside
printf 'ghcr.io/openzigs/dhi/caddy@sha256:%s\n' "$(printf '0%.0s' $(seq 1 64))" | put image-sha256:aaa1.digests
run_inside
expect "inside: the image caddy runs is not the one the digest names" "${STACK_IMAGES_NAME}"

new_inside
edit "${ROOT}${DEPLOY}/compose.yaml" 's/@sha256:[0-9a-f]*/@sha256:1111111111111111111111111111111111111111111111111111111111111111/'
run_inside
expect "inside: compose.yaml pins another digest than the one running" "${STACK_IMAGES_NAME}"

new_inside
printf 'instance|onyourleft-instance:v0|sha256:bbb2|%s/compose.yaml\n' "${DEPLOY}" | put container-c2.info
run_inside
expect "inside: the instance runs another image than .env names" "${STACK_IMAGES_NAME}"

new_inside
printf 'backup|onyourleft-instance:v1|sha256:ccc3|%s/compose.yaml\n' "${DEPLOY}" | put container-c3.info
run_inside
expect "inside: the backup runs another build of the instance image" "${STACK_IMAGES_NAME}"

new_inside
: | put docker-ps-stack
INSIDE_ONLY=''
run_inside
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"
# The off-box backup's lines find the deploy folder and the backup service
# through the stack, so they fail with it (#3731), as Alloy's does (#3732),
# and security.txt's Expires is read from the running instance (#3882).
expect "inside: the stack is not running" "${STACK_IMAGES_NAME}" "${STACK_SECRETS_NAME}" "${ALLOY_NAME}" \
  "${INSIDE_NAMES[28]}" "${INSIDE_NAMES[29]}" "${INSIDE_NAMES[30]}" "${INSIDE_NAMES[31]}" "${INSIDE_NAMES[32]}" \
  "${INSIDE_NAMES[33]}" "${INSIDE_NAMES[34]}"

new_inside
printf '0\n' | put stat-secrets
run_inside
expect "inside: the secrets folder is owned by root" "${STACK_SECRETS_NAME}"

new_inside
printf '1000 644\n' | put stat-metrics-token
run_inside
expect "inside: a secret file readable by others" "${STACK_SECRETS_NAME}"

new_inside
printf '/var/lib/docker/volumes/onyourleft_data/_data|/data\n%s/secrets|/run/secrets/onyourleft\n' "${DEPLOY}" \
  | put container-c3.mounts
run_inside
expect "inside: the secrets folder mounted on the backup" "${STACK_SECRETS_NAME}"

new_inside
rm -f "${ROOT}${DEPLOY}/secrets/"*
run_inside
# Alloy's copy of the metrics token is now not the instance's (there is none),
# and the instance's topic is not the one it was given.
expect "inside: an empty secrets folder" "${STACK_SECRETS_NAME}" "${TOPIC_NAME}" "${ALLOY_NAME}"

new_inside
printf 'OYL_INSTANCE_SECRET_KEY=0123456789abcdef\n' >> "${F}/container-c2.env"
run_inside
expect "inside: the secret key in the instance's environment" "${STACK_ENV_NAME}"

new_inside
printf 'BACKUP_SEED=fixture-secret-key-value\n' >> "${F}/container-c3.env"
INSIDE_ONLY=''
run_inside
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"
expect "inside: a secret file's content under another name" "${STACK_ENV_NAME}" "${INSIDE_NAMES[33]}"

new_inside
printf 'SMTP_PASSWORD=hunter2\n' >> "${F}/container-c1.env"
run_inside
expect "inside: a password in caddy's environment" "${STACK_ENV_NAME}"
if grep -qE 'hunter2|0123456789abcdef|fixture-secret-key-value' <<< "${out}"; then
  bad "inside: a secret FAIL prints no secret"
else
  ok "inside: a secret FAIL prints no secret"
fi

# security.txt's Expires as the running instance has it (#3882), read at NOW
# (2026-12-06T12:00:00Z): the instance answers 404 for the file once it has
# passed and keeps running, so this line, which the daily check runs, is what
# says so, a month before. Each way it can be wrong turns it, and only it, red.
SECURITY_EXPIRY_NAME="${INSIDE_NAMES[34]}"
INSIDE_ONLY='check_security_txt_expiry'
# expires_is <value>: the instance container's environment, with this Expires.
expires_is() {
  edit "${F}/container-c2.env" '/^OYL_INSTANCE_SECURITY_EXPIRES=/d'
  [ -z "$1" ] || printf 'OYL_INSTANCE_SECURITY_EXPIRES=%s\n' "$1" >> "${F}/container-c2.env"
}
for case in '2027-01-05T12:00:01Z|30 days and a second away|' \
  '2027-01-06T13:00:00+01:00|30 days and an hour away, as an offset|' \
  '2027-01-05T12:00:00Z|exactly 30 days away|x' '2026-12-16T12:00:00.000Z|10 days away|x' \
  '2026-12-01T00:00:00Z|passed|x' '2026-12-06T12:00:00Z|passing at this moment|x' \
  '|unset|x' 'June 2027|not an RFC 3339 time|x'; do
  IFS='|' read -r value what fails <<< "${case}"
  new_inside
  expires_is "${value}"
  run_inside
  if [ -n "${fails}" ]; then
    expect "inside: security.txt's Expires ${what}" "${SECURITY_EXPIRY_NAME}"
  else
    expect "inside: security.txt's Expires ${what}"
  fi
done
new_inside
printf 'c1\nc3\nc4\n' | put docker-ps-stack
run_inside
expect "inside: security.txt's Expires with no instance running" "${SECURITY_EXPIRY_NAME}"
new_inside
expires_is '2026-12-16T12:00:00.000Z'
run_inside
if grep -qF -- '-- it has passed or is 30 days away or less; set a later OYL_INSTANCE_SECURITY_EXPIRES in .env' <<< "${out}" &&
  ! grep -qF '2026-12-16' <<< "${out}"; then
  ok "inside: security.txt's Expires FAIL names the setting and never the date"
else
  bad "inside: security.txt's Expires FAIL names the setting and never the date"
fi
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"

# Mail links stay off until the App Link is verified (#3918, #3909): the
# running instance's OYL_INSTANCE_TLS_ENDS_ON_BOX, read as the instance
# reads it. Each way it can be on turns the line, and only it, red.
MAIL_LINKS_NAME="${INSIDE_NAMES[36]}"
INSIDE_ONLY='check_mail_links_off'
for case in 'true|true|x' 'TRUE|in capitals|x' ' true |with spaces|x' 'false|false|' '|empty|'; do
  IFS='|' read -r value what fails <<< "${case}"
  new_inside
  printf 'OYL_INSTANCE_TLS_ENDS_ON_BOX=%s\n' "${value}" >> "${F}/container-c2.env"
  run_inside
  if [ -n "${fails}" ]; then
    expect "inside: mail links ${what}" "${MAIL_LINKS_NAME}"
  else
    expect "inside: mail links ${what}"
  fi
done
new_inside
printf 'OYL_INSTANCE_TLS_ENDS_ON_BOX=true\n' >> "${F}/container-c1.env"
run_inside
expect "inside: mail links set on a container that is not the instance"
new_inside
printf 'OYL_INSTANCE_TLS_ENDS_ON_BOX=true\n' >> "${F}/container-c2.env"
printf 'c1\nc3\nc4\n' | put docker-ps-stack
run_inside
expect "inside: mail links with no instance running"
# A second instance container, as `docker compose run instance ...` makes
# (#3942): the line is red when EITHER has the setting on, whichever is read
# first, and green when neither has.
for case in 'c2|c5|c2|the first' 'c2|c5|c5|the second' 'c5|c2|c2|the second' 'c2|c5||neither'; do
  IFS='|' read -r first second on which <<< "${case}"
  new_inside
  printf 'instance|onyourleft-instance:v1|sha256:bbb2|%s/compose.yaml\n' "${DEPLOY}" | put container-c5.info
  printf 'PATH=/usr/local/bin\n' | put container-c5.env
  printf 'c1\n%s\n%s\nc3\nc4\n' "${first}" "${second}" | put docker-ps-stack
  for id in "${first}" "${second}"; do
    value=false
    [ "${id}" = "${on}" ] && value=true
    printf 'OYL_INSTANCE_TLS_ENDS_ON_BOX=%s\n' "${value}" >> "${F}/container-${id}.env"
  done
  run_inside
  if [ -n "${on}" ]; then
    expect "inside: mail links on in ${which} of two instance containers (${first} listed first)" "${MAIL_LINKS_NAME}"
  else
    expect "inside: mail links on in ${which} of two instance containers"
  fi
done
new_inside
printf 'OYL_INSTANCE_TLS_ENDS_ON_BOX=true\n' >> "${F}/container-c2.env"
run_inside
if grep -qF -- 'compose.yaml never passes it' <<< "${out}" && ! grep -qF 'in .env' <<< "${out}"; then
  ok "inside: mail links FAIL says where the setting came from, and not .env"
else
  bad "inside: mail links FAIL says where the setting came from, and not .env"
fi
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"

# Alerting (#3732): each line has fixtures that turn it, and only it, red.

new_inside
printf 'fail2ban install ok installed\n' >> "${F}/dpkg"
run_inside
expect "inside: fail2ban installed" "${TRACKERS_NAME}"

new_inside
printf 'crowdsec-firewall-bouncer-iptables install ok installed\n' >> "${F}/dpkg"
run_inside
expect "inside: a CrowdSec bouncer installed" "${TRACKERS_NAME}"

new_inside
printf 'fail2ban deinstall ok config-files\n' >> "${F}/dpkg"
run_inside
expect "inside: fail2ban removed, its config left, is not installed"

new_inside
mkdir -p "${ROOT}/etc/crowdsec"
run_inside
expect "inside: CrowdSec's folder, whatever installed it" "${TRACKERS_NAME}"

new_inside
mkdir -p "${ROOT}/usr/bin" && : > "${ROOT}/usr/bin/fail2ban-server"
run_inside
expect "inside: fail2ban's server, whatever installed it" "${TRACKERS_NAME}"

for image in getsentry/sentry:24.1.0 glitchtip/glitchtip:v4 crowdsecurity/crowdsec:v1.6.0 \
  ghcr.io/example/fail2ban:1 sentry:9; do
  new_inside
  printf '%s\n' "${image}" >> "${F}/docker-ps-images"
  run_inside
  expect "inside: a container running ${image}" "${TRACKERS_NAME}"
done

new_inside
printf 'ghcr.io/sentry-mirror/app:1\n' >> "${F}/docker-ps-images"
run_inside
expect "inside: an image whose folder alone says sentry is not one"

new_inside
printf '@include common-session\n' > "${ROOT}/etc/pam.d/sshd"
run_inside
expect "inside: sshd's PAM stack has no push" "${PUSHES_NAME}"

new_inside
sed -e 's/^session optional/# session optional/' "${ROOT}/etc/pam.d/sudo" > "${tmp}/sudo" && mv "${tmp}/sudo" "${ROOT}/etc/pam.d/sudo"
run_inside
expect "inside: sudo's push commented out" "${PUSHES_NAME}"

new_inside
sed -e 's#/usr/local/lib/onyourleft/login-push.sh#/home/ops/login-push.sh#' "${ROOT}/etc/pam.d/sshd" > "${tmp}/sshd" \
  && mv "${tmp}/sshd" "${ROOT}/etc/pam.d/sshd"
run_inside
expect "inside: sshd's push runs a copy the ops user can write" "${PUSHES_NAME}"

new_inside
sed -e 's/session optional/session required/' "${ROOT}/etc/pam.d/sshd" > "${tmp}/sshd" && mv "${tmp}/sshd" "${ROOT}/etc/pam.d/sshd"
run_inside
expect "inside: a required push could block a login" "${PUSHES_NAME}"

# The hook below `pam_env.so user_readenv=1` runs as root with the user's
# ~/.pam_environment in its environment.
new_inside
grep -v 'login-push' "${ROOT}/etc/pam.d/sshd" > "${tmp}/sshd" \
  && printf 'session optional pam_exec.so quiet seteuid type=open_session /usr/local/lib/onyourleft/login-push.sh\n' >> "${tmp}/sshd" \
  && mv "${tmp}/sshd" "${ROOT}/etc/pam.d/sshd"
run_inside
expect "inside: sshd's push below pam_env, where a user's environment reaches it" "${PUSHES_NAME}"

# At session close pam_env has run: a hook that runs then gets the user's
# environment however high it sits.
new_inside
sed -e 's/ type=open_session / /' "${ROOT}/etc/pam.d/sshd" > "${tmp}/sshd" && mv "${tmp}/sshd" "${ROOT}/etc/pam.d/sshd"
run_inside
expect "inside: sshd's push runs at session close too" "${PUSHES_NAME}"

# Under sudo the real uid is the user's: without seteuid the hook cannot read
# the root-only topic, and no sudo push is sent.
new_inside
sed -e 's/ seteuid / /' "${ROOT}/etc/pam.d/sudo" > "${tmp}/sudo" && mv "${tmp}/sudo" "${ROOT}/etc/pam.d/sudo"
run_inside
expect "inside: sudo's push runs as the user, who cannot read the topic" "${PUSHES_NAME}"

new_inside
printf '#!/usr/bin/env bash\n' > "${ROOT}/usr/local/lib/onyourleft/login-push.sh"
run_inside
expect "inside: the installed hook runs under bash, which sources BASH_ENV" "${PUSHES_NAME}"

new_inside
printf '1000 755\n' | put stat-login-push.sh
run_inside
expect "inside: the installed hook is the ops user's" "${PUSHES_NAME}"

new_inside
printf '0 777\n' | put stat-login-push.sh
run_inside
expect "inside: the installed hook is writable by anyone" "${PUSHES_NAME}"

new_inside
printf '0 644\n' | put stat-ntfy-url
run_inside
expect "inside: the topic file readable by others" "${PUSHES_NAME}"

new_inside
rm -f "${ROOT}/etc/onyourleft/ntfy-url"
run_inside
expect "inside: no topic file" "${PUSHES_NAME}"

# The instance's own topic (#5124).
new_inside
rm -f "${ROOT}/etc/onyourleft/ntfy-url-instance" "${ROOT}${DEPLOY}/secrets/ntfy-url"
run_inside
expect "inside: no topic for the instance is no failure"
if grep -qxF "PASS inside: the instance's phone pushes are off: there is no /etc/onyourleft/ntfy-url-instance" <<< "${out}"; then
  ok "inside: no topic for the instance is said plainly"
else
  bad "inside: no topic for the instance is said plainly"
fi

new_inside
rm -f "${ROOT}/etc/onyourleft/ntfy-url-instance"
run_inside
expect "inside: the instance has a topic the box did not give it" "${TOPIC_NAME}"

new_inside
rm -f "${ROOT}/etc/onyourleft/ntfy-url-instance" "${ROOT}${DEPLOY}/secrets/ntfy-url"
ln -s nowhere "${ROOT}${DEPLOY}/secrets/ntfy-url"
run_inside
expect "inside: a dead link in the copy's place, with no topic for the instance" "${TOPIC_NAME}"

for same in 'https://ntfy.example.org/your-topic' 'https://ntfy.example.org/your%2Dtopic/' 'https://another.example.org/Your-Topic?up=1' \
  'https://ntfy.example.org/your-topic/publish'; do
  new_inside
  printf '%s\n' "${same}" | tee "${ROOT}/etc/onyourleft/ntfy-url-instance" > "${ROOT}${DEPLOY}/secrets/ntfy-url"
  run_inside
  expect "inside: the instance was given the box's topic, as it can be written (${#same} characters)" "${TOPIC_NAME}"
done

new_inside
printf '0 644\n' | put stat-ntfy-url-instance
run_inside
expect "inside: the instance's topic file readable by others" "${TOPIC_NAME}"

new_inside
printf 'http://ntfy.example.org/another-your-topic\n' | tee "${ROOT}/etc/onyourleft/ntfy-url-instance" > "${ROOT}${DEPLOY}/secrets/ntfy-url"
run_inside
expect "inside: the instance's topic is not https" "${TOPIC_NAME}"

new_inside
printf 'https://ntfy.example.org/an-older-your-topic\n' > "${ROOT}${DEPLOY}/secrets/ntfy-url"
run_inside
expect "inside: the instance's copy is not the topic it was given" "${TOPIC_NAME}"

# In the folder the container can write to: a pipe must not hold the check up,
# and a link to the right content is still a link. (A bound of the suite's own,
# so that a check that waits is a failure and not a hung suite.)
new_inside
rm -f "${ROOT}${DEPLOY}/secrets/ntfy-url" "${ROOT}${DEPLOY}/secrets/metrics-token"
mkfifo "${ROOT}${DEPLOY}/secrets/ntfy-url" "${ROOT}${DEPLOY}/secrets/metrics-token"
(sleep 20 && while :; do
  for pipe in ntfy-url metrics-token; do printf 'late\n' 1<> "${ROOT}${DEPLOY}/secrets/${pipe}"; done
  sleep 1
done) > /dev/null 2>&1 &
waker=$!
started="${SECONDS}"
run_inside
took=$((SECONDS - started))
kill "${waker}" 2> /dev/null
wait "${waker}" 2> /dev/null
expect "inside: pipes in the instance's secrets folder are not read" "${TOPIC_NAME}" "${ALLOY_NAME}"
if [ "${took}" -lt 20 ]; then
  ok "inside: a pipe in the instance's secrets folder is not waited on"
else
  bad "inside: a pipe in the instance's secrets folder is not waited on"
fi

new_inside
cp "${ROOT}/etc/onyourleft/ntfy-url-instance" "${tmp}/elsewhere"
rm -f "${ROOT}${DEPLOY}/secrets/ntfy-url"
ln -s "${tmp}/elsewhere" "${ROOT}${DEPLOY}/secrets/ntfy-url"
run_inside
expect "inside: a link in the copy's place is not followed" "${TOPIC_NAME}"

new_inside
printf 'disabled\n' | put systemctl-is-enabled-onyourleft-daily-check.timer
run_inside
expect "inside: the daily check's timer off" "${TIMERS_NAME}"

new_inside
printf 'disabled\n' | put systemctl-is-enabled-onyourleft-host-metrics.timer
run_inside
expect "inside: the host metrics timer off" "${TIMERS_NAME}"

new_inside
printf '1000 600\n' | put stat-healthchecks-url
run_inside
expect "inside: the ping URL file is the ops user's" "${TIMERS_NAME}"

new_inside
touch -t 202001010000 "${ROOT}/var/lib/onyourleft/host-metrics/onyourleft.prom"
run_inside
expect "inside: the host metrics are stale" "${TIMERS_NAME}"

new_inside
rm -f "${ROOT}/var/lib/onyourleft/host-metrics/onyourleft.prom"
run_inside
expect "inside: no host metrics written" "${TIMERS_NAME}"

new_inside
printf 'c1\nc2\nc3\n' | put docker-ps-stack
run_inside
expect "inside: alloy is not running" "${ALLOY_NAME}"

new_inside
printf '0\n' | put stat-secrets-alloy
run_inside
expect "inside: Alloy's secrets folder is root's" "${ALLOY_NAME}"

new_inside
printf '473 644\n' | put stat-secrets-alloy-remote-write-token
run_inside
expect "inside: Alloy's remote-write token readable by others" "${ALLOY_NAME}"

new_inside
printf '1000 400\n' | put stat-secrets-alloy-metrics-token
run_inside
expect "inside: Alloy's copy of the metrics token is not Alloy's" "${ALLOY_NAME}"

new_inside
rm -f "${ROOT}${DEPLOY}/secrets-alloy/remote-write-token"
run_inside
expect "inside: no remote-write token" "${ALLOY_NAME}"

new_inside
printf 'fixture-metrics-token-stale\n' > "${ROOT}${DEPLOY}/secrets-alloy/metrics-token"
run_inside
expect "inside: Alloy's scrape token is not the instance's" "${ALLOY_NAME}"

new_inside
printf '/var/lib/docker/volumes/onyourleft_caddy_data/_data|/data\n%s/secrets-alloy|/run/secrets/alloy\n' "${DEPLOY}" \
  | put container-c1.mounts
run_inside
expect "inside: Alloy's secrets mounted on caddy" "${ALLOY_NAME}"

new_inside
printf '%s/alloy|/etc/alloy\n%s/secrets|/run/secrets/onyourleft\n%s/secrets-alloy|/run/secrets/alloy\n' \
  "${DEPLOY}" "${DEPLOY}" "${DEPLOY}" | put container-c4.mounts
run_inside
expect "inside: the instance's secrets mounted on alloy" "${STACK_SECRETS_NAME}"

fi

if part cap; then
INSIDE_ONLY="${LINES_BEFORE_BACKUP}"

# The connection cap (#3814): each fixture turns it, and only it, red.
CAP_NAME="${INSIDE_NAMES[23]}"

new_inside
printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n' | put iptables-4
run_inside
expect "inside: no cap for IPv4" "${CAP_NAME}"

new_inside
printf -- '-N DOCKER-USER\n' | put iptables-6
run_inside
expect "inside: no cap for IPv6" "${CAP_NAME}"

new_inside
: | put iptables-6
run_inside
expect "inside: ip6tables has no DOCKER-USER chain" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/--connlimit-above 256/--connlimit-above 20000/'
run_inside
expect "inside: a cap too high to protect Caddy" "${CAP_NAME}"

new_inside
edit "${F}/iptables-6" 's/--connlimit-mask 64/--connlimit-mask 128/'
run_inside
expect "inside: an IPv6 cap per address, which one /64 walks around" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/--dports 80,443/--dports 80/'
run_inside
expect "inside: a cap on 80 alone" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/-j REJECT --reject-with tcp-reset/-j ACCEPT/'
run_inside
expect "inside: a matching rule that accepts" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/-j REJECT --reject-with tcp-reset/-j MARK --set-mark 1/'
run_inside
expect "inside: a matching rule whose target does not stop the packet" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/ -m conntrack --ctstate DNAT//'
run_inside
expect "inside: a matching rule that does not match Docker's forwarded connections" "${CAP_NAME}"

new_inside
printf -- '-N DOCKER-USER\n-A DOCKER-USER -j RETURN\n%s\n' "$(grep -- '--comment' "${F}/iptables-4")" | put iptables-4
run_inside
expect "inside: the cap after a RETURN, where no packet reaches it" "${CAP_NAME}"

# A Docker before 28 still adds a RETURN to the chain: after the cap, it is
# harmless.
new_inside
printf -- '-A DOCKER-USER -j RETURN\n' >> "${F}/iptables-4"
printf -- '-A DOCKER-USER -j RETURN\n' >> "${F}/iptables-6"
run_inside
expect "inside: an older Docker's RETURN after the cap is green"

# #3850: the whole rule line, first in the chain. Each of these passed the
# check #3814 shipped.
new_inside
{ head -n 1 "${F}/iptables-4"; printf -- '-A DOCKER-USER -j my-rules\n'; tail -n +2 "${F}/iptables-4"; } | put iptables-4.new
mv "${F}/iptables-4.new" "${F}/iptables-4"
run_inside
expect "inside: a jump to another chain before the cap, which may accept" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/-p tcp -m tcp/-i eth9 -p tcp -m tcp/'
run_inside
expect "inside: a cap narrowed by an added match" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/--connlimit-saddr/--connlimit-daddr/'
run_inside
expect "inside: a cap counted per destination, not per source" "${CAP_NAME}"

new_inside
edit "${F}/iptables-6" '2s/-m multiport --dports 80,443/-m multiport ! --dports 80,443/'
run_inside
expect "inside: a cap inverted to every port but 80 and 443" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/--tcp-flags FIN,SYN,RST,ACK SYN/--tcp-flags FIN,SYN,RST,ACK ACK/'
run_inside
expect "inside: a cap that never sees a SYN" "${CAP_NAME}"

new_inside
edit "${F}/iptables-4" 's/--reject-with tcp-reset/--reject-with icmp-port-unreachable/'
run_inside
expect "inside: a cap that answers with ICMP, not a TCP reset" "${CAP_NAME}"

new_inside
edit "${F}/iptables-6" '/--connlimit-mask 48/d'
run_inside
expect "inside: no /48 cap for IPv6" "${CAP_NAME}"

new_inside
edit "${F}/iptables-6" 's/--connlimit-above 1024/--connlimit-above 65536/'
run_inside
expect "inside: a /48 cap too high to protect Caddy" "${CAP_NAME}"

new_inside
cap_rule 64 32 >> "${F}/iptables-4"
run_inside
expect "inside: an older cap left further down the chain" "${CAP_NAME}"

# FORWARD must still send packets through DOCKER-USER.
new_inside
edit "${F}/forward-4" '/-j DOCKER-USER/d'
run_inside
expect "inside: FORWARD no longer jumps to DOCKER-USER (IPv4)" "${CAP_NAME}"

new_inside
: | put forward-6
run_inside
expect "inside: no FORWARD chain to read (IPv6)" "${CAP_NAME}"

new_inside
edit "${F}/forward-6" 's/-A FORWARD -j DOCKER-USER/-A FORWARD -i eth9 -j DOCKER-USER/'
run_inside
expect "inside: FORWARD jumps to DOCKER-USER for one interface only" "${CAP_NAME}"

new_inside
edit "${F}/forward-4" 's/-A FORWARD -j ts-forward/-A FORWARD -i eth0 -j ACCEPT/'
run_inside
expect "inside: FORWARD accepts before it jumps to DOCKER-USER" "${CAP_NAME}"

# Only tailscaled's ts-forward, by name, may come before the jump to
# DOCKER-USER (#3873): a jump or goto to any other chain could accept a
# packet the cap never sees.
new_inside
edit "${F}/forward-4" 's/-A FORWARD -j ts-forward/-A FORWARD -j my-forward/'
run_inside
expect "inside: FORWARD jumps to another chain before DOCKER-USER" "${CAP_NAME}"

new_inside
edit "${F}/forward-6" 's/-A FORWARD -j ts-forward/-A FORWARD -g my-forward/'
run_inside
expect "inside: FORWARD goes to another chain before DOCKER-USER" "${CAP_NAME}"

new_inside
edit "${F}/forward-4" 's/-A FORWARD -j ts-forward/-A FORWARD -i tailscale0 -j ts-forward/'
run_inside
expect "inside: FORWARD jumps to ts-forward with a condition before DOCKER-USER" "${CAP_NAME}"

# The cap is counted well only on the nft backend (#3873): on
# iptables-legacy, Docker starting a container reset the counts.
new_inside
printf 'iptables v1.8.10 (legacy)\n' | put version-4
run_inside
expect "inside: iptables on the legacy backend" "${CAP_NAME}"
if grep -qF 'v1.8.10' <<< "${out}"; then bad "inside: the backend's FAIL names no version"; else ok "inside: the backend's FAIL names no version"; fi

new_inside
: | put version-6
run_inside
expect "inside: ip6tables that names no backend" "${CAP_NAME}"

new_inside
printf -- '-A DOCKER-USER -p tcp -m multiport --dports 80,443 -j LOG --log-prefix "conn "\n' >> "${F}/iptables-6"
run_inside
expect "inside: a LOG rule in the chain" "${CAP_NAME}"

new_inside
printf 'disabled\n' | put systemctl-is-enabled-onyourleft-connection-cap.service
run_inside
expect "inside: the cap's unit is not enabled, so a reboot loses it" "${CAP_NAME}"
fi

if part backup; then
STACK_ENV_NAME="${INSIDE_NAMES[22]}"

# The off-box backup (#3731): each line has fixtures that turn it, and only it, red.
# Each group of cases runs the lines it is about (INSIDE_ONLY), not all of
# them: the all-good fixture above runs every line together.
RESTIC_AGE_NAME="${INSIDE_NAMES[28]}"
RESTIC_IMAGE_NAME="${INSIDE_NAMES[29]}"
RESTIC_SECRETS_NAME="${INSIDE_NAMES[30]}"
B2_KEY_NAME="${INSIDE_NAMES[31]}"
B2_RULE_NAME="${INSIDE_NAMES[32]}"
BACKUP_ENV_NAME="${INSIDE_NAMES[33]}"

INSIDE_ONLY='check_restic_snapshot'
new_inside
snapshot_at 2026-12-06T05:00:01Z
run_inside
expect "inside: a snapshot 6 h 59 min 59 s old passes"

new_inside
snapshot_at 2026-12-06T05:00:00Z
run_inside
expect "inside: a snapshot exactly 7 hours old fails" "${RESTIC_AGE_NAME}"

new_inside
snapshot_at 2026-12-06T03:00:01-02:00
run_inside
expect "inside: a snapshot time with an offset is read with it (05:00:01Z)"

new_inside
snapshot_at 2026-12-06T07:00:00+02:00
run_inside
expect "inside: a positive offset moves the time back (05:00:00Z)" "${RESTIC_AGE_NAME}"

# Dated ahead of the clock (#3877, #4120): lib.sh's VPS_CLOCK_SKEW_SECONDS,
# 5 minutes, is skew and passes; that much ahead or more is not a snapshot
# taken, for restic's newest and for the local one it copies alike.
new_inside
snapshot_at 2026-12-06T12:04:59Z
run_inside
expect "inside: a restic snapshot 4 min 59 s ahead of the clock passes"

new_inside
snapshot_at 2026-12-06T12:05:00Z
run_inside
expect "inside: a restic snapshot 5 minutes ahead of the clock fails" "${RESTIC_AGE_NAME}"

new_inside
mkdir "${ROOT}/srv/backups/snapshot-2026-12-06T12-04-59-000Z"
run_inside
expect "inside: a local snapshot 4 min 59 s ahead of the clock passes"

new_inside
mkdir "${ROOT}/srv/backups/snapshot-2026-12-06T12-05-00-000Z"
run_inside
expect "inside: a local snapshot 5 minutes ahead of the clock fails" "${RESTIC_AGE_NAME}"

new_inside
printf '[]\n' | put restic-snapshots
run_inside
expect "inside: a repository with no snapshot of this host" "${RESTIC_AGE_NAME}"
# One line per check: a FAIL here, then no second line for the local snapshot.
if [ "$(grep -cF "${RESTIC_AGE_NAME}" <<< "${out}")" -eq 1 ]; then
  ok "inside: no complete snapshot is one line, not a FAIL and then a second line"
else
  bad "inside: no complete snapshot is one line, not a FAIL and then a second line"
fi

new_inside
: > "${F}/restic-fails"
run_inside
expect "inside: restic could not list the snapshots" "${RESTIC_AGE_NAME}"

INSIDE_ONLY='check_b2'
new_inside
b2_answer '"deleteFiles", "listBuckets", "listFiles", "readFiles", "writeFiles"' "${B2_BUCKET}"
run_inside
expect "inside: a B2 key with deleteFiles" "${B2_KEY_NAME}"

new_inside
b2_answer '"listBuckets", "listFiles", "readFiles", "writeFiles"' null
run_inside
expect "inside: a B2 key for every bucket" "${B2_KEY_NAME}" "${B2_RULE_NAME}"
for among in '[]' '[ { "id": "fixturebucketid", "name": "fixture-bucket" }, { "id": "otherbucketid", "name": null } ]'; do
  new_inside
  b2_answer '"listBuckets", "listFiles", "readFiles", "writeFiles"' "${among}"
  run_inside
  expect "inside: a B2 key whose buckets are ${among:0:4}..." "${B2_KEY_NAME}" "${B2_RULE_NAME}"
  b2_says "inside: and it says the key is not limited to one bucket" "${B2_KEY_NAME} -- the key is not limited to one bucket"
  if [ ! -e "${F}/b2-list-config" ]; then ok "inside: and no bucket of such a key is asked about"; else bad "inside: and no bucket of such a key is asked about"; fi
done

# A refused sign-in, an answer with no rights in it and no answer at all are
# three different FAILs (#5115), and the status is all that is printed of one.
for status in 400 401; do
  new_inside
  printf '%s' "${status}" > "${F}/b2-authorize-status"
  run_inside
  expect "inside: B2 answers the sign-in with ${status}" "${B2_KEY_NAME}" "${B2_RULE_NAME}"
  b2_says "inside: and the FAIL names HTTP ${status}" "${B2_KEY_NAME} -- B2 refused the sign-in: HTTP ${status}"
  if [ ! -e "${F}/b2-list-config" ]; then ok "inside: and nothing more is asked of B2 (${status})"; else bad "inside: and nothing more is asked of B2 (${status})"; fi
done
new_inside
printf '{ "accountId": "fixtureaccount", "apiInfo": { "groupsApi": { "capabilities": [ "all" ] } } }\n' > "${F}/b2-authorize"
run_inside
expect "inside: B2 signs the key in and names no right of its storage API" "${B2_KEY_NAME}" "${B2_RULE_NAME}"
b2_says "inside: and that is not called an HTTP error" "${B2_KEY_NAME} -- B2 signed the key in and did not say what it may do"
new_inside
printf 403 > "${F}/b2-list-status"
run_inside
expect "inside: B2 refuses to list the bucket" "${B2_RULE_NAME}"
b2_says "inside: and the FAIL names HTTP 403" "${B2_RULE_NAME} -- B2 refused to list the bucket: HTTP 403"

# An allow-list: any capability beyond the four is a FAIL, whichever it is,
# and so is one of the four missing.
for extra in writeBuckets bypassGovernance writeFileRetentions shareFiles; do
  new_inside
  b2_answer "\"listBuckets\", \"listFiles\", \"readFiles\", \"writeFiles\", \"${extra}\"" "${B2_BUCKET}"
  run_inside
  expect "inside: a B2 key with ${extra} as well" "${B2_KEY_NAME}"
done
new_inside
b2_answer '"listBuckets", "listFiles", "writeFiles"' "${B2_BUCKET}"
run_inside
expect "inside: a B2 key without readFiles" "${B2_KEY_NAME}"

new_inside
printf 000 > "${F}/b2-authorize-status"
run_inside
expect "inside: B2 did not answer" "${B2_KEY_NAME}" "${B2_RULE_NAME}"
b2_says "inside: and it says so" "${B2_KEY_NAME} -- B2 did not answer the sign-in"
new_inside
printf 000 > "${F}/b2-list-status"
run_inside
expect "inside: B2 did not answer about the bucket" "${B2_RULE_NAME}"
b2_says "inside: and it says so of the bucket" "${B2_RULE_NAME} -- B2 did not answer when asked for the bucket"

new_inside
rm "${ROOT}${DEPLOY}/secrets-restic/b2-credentials"
run_inside
expect "inside: no B2 credentials file" "${B2_KEY_NAME}" "${B2_RULE_NAME}"

# The bucket's lifecycle rule (owner decision of 2026-12-06: at most 21 days).
for days in 1 13; do
  new_inside
  b2_rules "{ \"daysFromHidingToDeleting\": ${days}, \"daysFromUploadingToHiding\": null, \"fileNamePrefix\": \"\" }"
  run_inside
  expect "inside: a rule of ${days} day(s) leaves too little time to recover" "${B2_RULE_NAME}"
done
new_inside
b2_rules '{ "daysFromHidingToDeleting": 14, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
run_inside
expect "inside: a rule of 14 days passes"
new_inside
b2_rules '{ "daysFromHidingToDeleting": 22, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
run_inside
expect "inside: a rule of 22 days is longer than the policy allows" "${B2_RULE_NAME}"
new_inside
b2_rules '{ "daysFromHidingToDeleting": 30, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
run_inside
expect "inside: the old 30-day rule fails" "${B2_RULE_NAME}"
new_inside
b2_rules ''
run_inside
expect "inside: no lifecycle rule: hidden files kept for ever" "${B2_RULE_NAME}"
new_inside
b2_rules '{ "daysFromHidingToDeleting": null, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
run_inside
expect "inside: a rule that never deletes a hidden file" "${B2_RULE_NAME}"
new_inside
b2_rules '{ "daysFromHidingToDeleting": 21, "daysFromUploadingToHiding": 7, "fileNamePrefix": "" }'
run_inside
expect "inside: a rule that hides live files itself" "${B2_RULE_NAME}"
new_inside
b2_rules '{ "daysFromHidingToDeleting": 21, "daysFromUploadingToHiding": null, "fileNamePrefix": "data/" }'
run_inside
expect "inside: a rule for part of the bucket only" "${B2_RULE_NAME}"
new_inside
b2_rules '{ "daysFromHidingToDeleting": 21, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }, { "daysFromHidingToDeleting": 400, "daysFromUploadingToHiding": null, "fileNamePrefix": "" }'
run_inside
expect "inside: a second rule beside the right one" "${B2_RULE_NAME}"
new_inside
: | put b2-buckets
run_inside
expect "inside: B2 did not list the bucket" "${B2_RULE_NAME}"
new_inside
edit "${F}/b2-authorize" 's#https://api000.backblazeb2.com#https://api000.backblazeb2.example.org#'
run_inside
expect "inside: a session whose API host is not B2's gets no token" "${B2_RULE_NAME}"
if [ ! -e "${F}/b2-list-config" ]; then ok "inside: nothing sent to an API host that is not B2's"; else bad "inside: nothing sent to an API host that is not B2's"; fi
new_inside
run_inside
if grep -qxF 'header = "Authorization: fixture-session-token"' "${F}/b2-list-config" 2> /dev/null &&
  grep -qxF 'data = "{\"accountId\":\"fixtureaccount\",\"bucketId\":\"fixturebucketid\"}"' "${F}/b2-list-config" &&
  ! grep -qF fixture-session-token "${F}/b2-list-args" && grep -qF 'https://api000.backblazeb2.com/b2api/v4/b2_list_buckets' "${F}/b2-list-args"; then
  ok "inside: the bucket is listed with the session token on curl's stdin, never in its arguments"
else
  bad "inside: the bucket is listed with the session token on curl's stdin, never in its arguments"
fi

INSIDE_ONLY='check_restic_secrets check_b2'
# secrets-restic/: modes, owner and mounts.
new_inside
printf '1000 755\n' | put stat-secrets-restic
run_inside
expect "inside: secrets-restic/ others can list" "${RESTIC_SECRETS_NAME}"
new_inside
printf '0 644\n' | put stat-restic-password
run_inside
expect "inside: a restic credential typed in with sudo and the default umask" "${RESTIC_SECRETS_NAME}"
new_inside
printf '/var/lib/docker/volumes/onyourleft_data/_data|/data\n/srv/backups|/backups\n%s/secrets-restic|/run/secrets/restic\n' "${DEPLOY}" \
  | put container-c3.mounts
run_inside
expect "inside: secrets-restic/ mounted on the backup service" "${RESTIC_SECRETS_NAME}"
new_inside
printf 'c1\nc2\nc3\nc4\nc5\n' | put docker-ps
printf 'restic|onyourleft-restic:0123456789ab|sha256:ccc3|%s/restic.compose.yaml\n' "${DEPLOY}" | put container-c5.info
printf '%s/secrets-restic|/run/secrets/restic\n' "${DEPLOY}" | put container-c5.mounts
run_inside
if ! grep -qF "FAIL ${RESTIC_SECRETS_NAME}" <<< "${out}"; then
  ok "inside: a running restic container may mount it"
else
  bad "inside: a running restic container may mount it"
fi
new_inside
printf '/var/lib/docker/volumes/onyourleft_data/_data|/data\n/srv/backups|/backups\n%s/secrets-restic/restic-password|/run/one-file\n' "${DEPLOY}" \
  | put container-c3.mounts
run_inside
expect "inside: one file of secrets-restic/ mounted on the backup service" "${RESTIC_SECRETS_NAME}"
new_inside
rm -rf "${ROOT}${DEPLOY}/secrets-restic"
run_inside
expect "inside: no secrets-restic/" "${RESTIC_SECRETS_NAME}" "${B2_KEY_NAME}" "${B2_RULE_NAME}"

INSIDE_ONLY='check_restic_image'
# The restic image after a deploy.
new_inside
printf 'tag=hosted-v2\ncommit=fedcba9876543210fedcba9876543210fedcba98\nimage=onyourleft-instance:v2\n' > "${ROOT}${DEPLOY}/.deployed"
run_inside
expect "inside: a deploy since restic.sh build" "${RESTIC_IMAGE_NAME}"
new_inside
edit "${ROOT}${DEPLOY}/.env" '/^OYL_RESTIC_IMAGE=/d'
run_inside
expect "inside: restic never built" "${RESTIC_IMAGE_NAME}"
new_inside
rm "${ROOT}${DEPLOY}/.deployed"
run_inside
expect "inside: no deploy recorded" "${RESTIC_IMAGE_NAME}"

INSIDE_ONLY='check_restic_snapshot'
# A stalled backup service: restic's snapshots stay fresh, the local one does not.
new_inside
rm -rf "${ROOT}/srv/backups/snapshot-2026-12-06T09-00-00-000Z"
mkdir -p "${ROOT}/srv/backups/snapshot-2026-12-06T05-00-01-000Z"
run_inside
expect "inside: a local snapshot 6 h 59 min 59 s old passes"
new_inside
rm -rf "${ROOT}/srv/backups/snapshot-2026-12-06T09-00-00-000Z"
mkdir -p "${ROOT}/srv/backups/snapshot-2026-12-06T05-00-00-000Z"
run_inside
expect "inside: the backup service stopped: the newest local snapshot is 7 hours old" "${RESTIC_AGE_NAME}"
new_inside
rm -rf "${ROOT}/srv/backups/"snapshot-*
run_inside
expect "inside: no local snapshot at all" "${RESTIC_AGE_NAME}"
new_inside
edit "${ROOT}${DEPLOY}/.env" '/^OYL_BACKUP_DIR=/d'
run_inside
expect "inside: no OYL_BACKUP_DIR in .env" "${RESTIC_AGE_NAME}"

# The newest snapshot restic left incomplete does not count.
new_inside
snapshot_at 2026-12-06T04:00:00Z
run_inside
expect "inside: an old complete snapshot fails though a newer incomplete one exists" "${RESTIC_AGE_NAME}"

INSIDE_ONLY='check_b2'
new_inside
run_inside
if grep -qF 'fixture-application-key-value' "${F}/b2-args" "${F}/b2-list-args" || ! grep -qxF 'user = "K004fixturekeyid:fixture-application-key-value"' "${F}/b2-config"; then
  bad "inside: the B2 key reaches curl on stdin, never in its arguments"
else
  ok "inside: the B2 key reaches curl on stdin, never in its arguments"
fi

INSIDE_ONLY='check_stack_environment check_backup_environments'
new_inside
printf 'RESTIC_PASSWORD=fixture-restic-password\n' >> "${F}/container-c3.env"
run_inside
expect "inside: the restic password in the backup's environment" "${STACK_ENV_NAME}" "${BACKUP_ENV_NAME}"

new_inside
printf 'NOTHING_TO_SEE=fixture-restic-password\n' >> "${F}/container-c3.env"
run_inside
expect "inside: the restic password's value under another name in the backup's environment" "${BACKUP_ENV_NAME}"

# #3856: Alloy's remote-write token is in Alloy's secrets folder alone, and the
# scan reads that folder too.
new_inside
printf 'NOTHING_TO_SEE=fixture-remote-write-token\n' >> "${F}/container-c1.env"
run_inside
expect "inside: Alloy's remote-write token under another name in a container's environment" "${STACK_ENV_NAME}"

new_inside
edit "${F}/restic-config" 's#^      RESTIC_CACHE_DIR: /cache$#      RESTIC_CACHE_DIR: /cache\n      AWS_SECRET_ACCESS_KEY: fixture-application-key-value#'
run_inside
expect "inside: the B2 key in restic's environment" "${BACKUP_ENV_NAME}"

new_inside
edit "${F}/restic-config" 's#^      RESTIC_CACHE_DIR: /cache$#      RESTIC_CACHE_DIR: /cache\n      B2_SEED: fixture-secret-key-value#'
run_inside
expect "inside: the instance's secret key under another name in restic's environment" "${BACKUP_ENV_NAME}"

new_inside
edit "${F}/restic-config" 's#^      RESTIC_CACHE_DIR: /cache$#      RESTIC_CACHE_DIR: /cache\n      B2_APP: fixture-application-key-value#'
run_inside
expect "inside: the B2 key's value under another name in restic's environment" "${BACKUP_ENV_NAME}"

new_inside
: | put restic-config
run_inside
expect "inside: restic.compose.yaml that Compose cannot read" "${BACKUP_ENV_NAME}"

# A one-line secret ending in `==` (base64) is searched for whole, never as
# "=" (#3731's cycle 2: a false FAIL), in both copies of the search.
new_inside
printf 'Zml4dHVyZS1yZXN0aWMtcGFzc3dvcmQ==\n' > "${ROOT}${DEPLOY}/secrets-restic/restic-password"
printf 'Zml4dHVyZS1zZWNyZXQta2V5LXZhbHVl==\n' > "${ROOT}${DEPLOY}/secrets/instance-secret-key"
run_inside
expect "inside: secrets ending in == are not a false FAIL"

# Each of secret_values' two guards on its own. A one-line secret holding an
# `=` is searched for whole only, never split: "Q=bin" would match "bin" in
# every PATH. And in a file of several lines, a line that is base64 ending in
# `==` is not read as a name and the value "=".
new_inside
printf 'Q=bin\n' > "${ROOT}${DEPLOY}/secrets-restic/restic-password"
run_inside
expect "inside: a one-line secret with an = in it is searched for whole only"
new_inside
printf 'Zml4dHVyZS1hYmM=\nYW5vdGhlcg==\n' > "${ROOT}${DEPLOY}/secrets/two-line-key"
printf '1000 600\n' | put stat-two-line-key
run_inside
expect "inside: a file of base64 lines ending in = or == is not split at its padding"
new_inside
printf 'Zml4dHVyZS1yZXN0aWMtcGFzc3dvcmQ==\n' > "${ROOT}${DEPLOY}/secrets-restic/restic-password"
printf 'Zml4dHVyZS1zZWNyZXQta2V5LXZhbHVl==\n' > "${ROOT}${DEPLOY}/secrets/instance-secret-key"
printf 'SEED=Zml4dHVyZS1yZXN0aWMtcGFzc3dvcmQ==\n' >> "${F}/container-c3.env"
printf 'OTHER=Zml4dHVyZS1zZWNyZXQta2V5LXZhbHVl==\n' >> "${F}/container-c1.env"
run_inside
expect "inside: such a secret under another name is still found, by both searches" "${STACK_ENV_NAME}" "${BACKUP_ENV_NAME}"

# No secret value is ever on grep's command line: a logging grep sees every
# call, and none holds a value from either secrets folder.
new_inside
ln -s fake "${tmp}/bin/grep"
printf 'BACKUP_SEED=fixture-secret-key-value\n' >> "${F}/container-c3.env"
run_inside
rm "${tmp}/bin/grep"
leaked=0
for value in fixture-restic-password fixture-application-key-value K004fixturekeyid fixture-secret-key-value \
  fixture-metrics-token-value hc-ping.example.org fixture-session-token; do
  grep -qF -- "${value}" "${F}/grep-args" 2> /dev/null && leaked=$((leaked + 1))
done
if [ -s "${F}/grep-args" ] && [ "${leaked}" -eq 0 ] && grep -qF "FAIL ${BACKUP_ENV_NAME}" <<< "${out}"; then
  ok "inside: no secret value on grep's command line, and the search still finds one"
else
  bad "inside: no secret value on grep's command line, and the search still finds one (${leaked} leaked)"
fi

# The shipped check.sh has no test-only filter (#3877): whatever names the
# environment carries, the old filter's included, and with a test root that
# holds the old filter's marker, every line runs. The suite cuts a copy down
# instead (cut_check), and refuses a cut that names a line inside() does not
# run, so a typo is never an empty clean run.
all_lines() { [ "$(grep -cE '^(PASS|FAIL) ' <<< "${out}")" -eq "${#INSIDE_NAMES[@]}" ]; }
new_inside
: > "${ROOT}/.oyl-check-fixture"
out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_TEST_ROOT="${ROOT}" OYL_VPS_TEST_ONLY=check_b2 \
  bash "${CHECK}" --inside 2>&1)"
if all_lines; then ok "no filter: check.sh runs every line whatever the environment names"; else bad "no filter: check.sh runs every line whatever the environment names"; fi
if ! grep -q 'OYL_VPS_TEST_ONLY' "${CHECK}"; then ok "no filter: check.sh does not read OYL_VPS_TEST_ONLY"; else bad "no filter: check.sh does not read OYL_VPS_TEST_ONLY"; fi
INSIDE_ONLY='check_b2'
new_inside
run_inside
if [ "$(grep -cE '^(PASS|FAIL) ' <<< "${out}")" -eq 2 ]; then ok "cut-down copy: runs only the named line (two lines)"; else bad "cut-down copy: runs only the named line (two lines)"; fi
new_inside
INSIDE_ONLY='check_b2 check_nope'
run_inside
if [ "${code}" -eq 99 ] && ! grep -qE '^(PASS|FAIL) ' <<< "${out}"; then
  ok "cut-down copy: one naming a line inside() does not run is refused, never an empty clean run"
else
  bad "cut-down copy: one naming a line inside() does not run is refused, never an empty clean run"
fi

INSIDE_ONLY=''
fi

if part outside; then

# --- outside ---------------------------------------------------------------

HOST=box.example.org
SCAN_PORTS_EXPECTED="21 22 23 25 53 80 110 111 135 139 143 443 445 465 587 993 995 2375 2376 2377 3000 3306 4317 4318 5000 5432 6379 7946 8000 8080 8443 8787 9000 9090 9100 9443 11434 12345"

# The files are build_outside's, once (fresh, above); what a case may change
# in the shell is set again for every case.
new_outside() {
  fresh outside build_outside
  MAIL_DOMAIN=mail.example.org
  NO_MAIL_NAMES=example.org
  EXPECT4=192.0.2.10
  EXPECT6=2001:db8:10::10
  PQ_OPENSSL=''
  TLS_WAIT=''
}
build_outside() {
  # Its own `path`: the cases below loop over one of that name, and until
  # #4786 this loop, run again for every case, left theirs at `setup`, so the
  # /metrics and /admin cases both tested /setup.
  local path
  write_fake
  mkdir -p "${F}" "${ROOT}"
  printf '192.0.2.10\n' | put dig-A
  printf '2001:db8:10::10\n' | put dig-AAAA
  printf '0 issue "letsencrypt.org; accounturi=https://acme.example.org/acct/1; validationmethods=http-01"\n0 issuewild ";"\n' \
    | put dig-CAA-example.org
  printf ';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n;; flags: qr rd ra ad; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 1\n' \
    | put dig-dnssec
  # Mail forged from the host is held back (#3906): DMARC on the
  # organisational domain covers the host and every name below it, and the
  # host's SPF says it sends no mail. Other TXT records sit beside them, as
  # they do on a real name. The reports address must never be printed.
  printf '"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; rua=mailto:dmarc-reports@reports.example.net"\n' \
    | put dig-TXT-_dmarc.example.org
  printf '"site-verification=synthetic-token"\n"v=spf1 -all"\n' | put "dig-TXT-${HOST}"
  # The mail (#3735): a sending subdomain whose DMARC aligns DKIM strictly
  # and SPF relaxed, still at quarantine as the runbook starts it, and the
  # organisational domain, which sends no mail, says so in SPF. Neither name
  # nor the reports address may be printed.
  printf '"v=DMARC1; p=quarantine; adkim=s; aspf=r; rua=mailto:dmarc-reports@reports.example.net"\n' \
    | put dig-TXT-_dmarc.mail.example.org
  printf '"site-verification=synthetic-token"\n"v=spf1 -all"\n' | put dig-TXT-example.org
  printf '"v=spf1 -all"\n' | put dig-TXT-spare.example.org
  printf '198.51.100.0/24\n' | put cf-v4
  printf '2001:db8:cf::/48\n' | put cf-v6
  # The last line is the IPv6 route probe: the validating resolver's name, 443.
  printf '192.0.2.10 80\n192.0.2.10 443\n2001:db8:10::10 80\n2001:db8:10::10 443\none.one.one.one 443\n' | put open
  # The edge (#3729): what Caddy answers.
  printf '308 https://%s/' "${HOST}" | put http-redirect
  printf "issuer=C = US, O = Let's Encrypt, CN = R11\n" | put cert-issuer
  printf 'HTTP/2 200\r\ncontent-type: application/json\r\nstrict-transport-security: max-age=31536000\r\n\r\n' \
    | put https-headers
  for path in metrics admin setup; do printf '404' | put "status-${path}"; done
  # security.txt (#3733), read at NOW_OUTSIDE (2026-12-06T12:00:00Z): it
  # expires in about six months.
  printf '%s\n' "${NOW_OUTSIDE}" | put now
  security_txt '2027-06-01T00:00:00.000Z'
  # The hybrid post-quantum handshake (#3902): an OpenSSL that knows the
  # group, and an answer that took it. The address it dialled is in the
  # answer, as s_client prints one: it must never reach the output.
  printf 'OpenSSL 3.5.0 8 Apr 2025 (Library: OpenSSL 3.5.0 8 Apr 2025)\n' | put openssl-version
  pq_handshake X25519MLKEM768
}

# pq_handshake <group>: what `openssl s_client` prints when the handshake
# completes with that group. X25519 alone is printed as a temporary key, as a
# real one does.
pq_handshake() {
  {
    printf 'Connecting to 192.0.2.10\r\nCONNECTED(00000003)\r\n---\r\n'
    if [ "$1" = X25519 ]; then
      printf 'Peer Temp Key: X25519, 253 bits\r\n'
    else
      printf 'Negotiated TLS1.3 group: %s\r\n' "$1"
    fi
    printf 'New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256\r\n'
  } | put pq-handshake
}

# The clock the outside cases run at: 2026-12-06T12:00:00Z.
NOW_OUTSIDE=1796558400

# security_txt <expires> [trailer]: the file the instance serves, with this
# Expires, and curl's `-w` trailer (status and content type).
security_txt() {
  printf 'Contact: https://code.example.org/security/advisories/new\nExpires: %s\nCanonical: https://%s/.well-known/security.txt\n\n%s\n' \
    "$1" "${HOST}" "${2:-200 text/plain; charset=utf-8}" | put security-txt
}

OUTSIDE_A="outside: A resolves to the box"
OUTSIDE_AAAA="outside: AAAA resolves to the box"
OUTSIDE_DNS="outside: DNS only, no address in Cloudflare's ranges"
OUTSIDE_22_4="outside: IPv4 22 closed"
OUTSIDE_ONLY_4="outside: IPv4 only 80 and 443 answer"
OUTSIDE_22_6="outside: IPv6 22 closed"
OUTSIDE_ONLY_6="outside: IPv6 only 80 and 443 answer"
OUTSIDE_CAA="outside: CAA with accounturi and validationmethods"
OUTSIDE_DNSSEC="outside: DNSSEC AD flag set by a validating resolver"
OUTSIDE_REDIRECT="outside: HTTP redirects to HTTPS"
OUTSIDE_ISSUER="outside: the certificate is issued by Let's Encrypt"
OUTSIDE_HSTS="outside: HSTS without includeSubDomains or preload"
OUTSIDE_H3="outside: no Alt-Svc offering h3"
OUTSIDE_404="outside: /metrics, /admin and /setup answer 404"
OUTSIDE_SECURITY_TXT="outside: security.txt is valid and more than 30 days from expiry"
OUTSIDE_PQ="outside: TLS key exchange is hybrid post-quantum (X25519MLKEM768)"
OUTSIDE_DMARC="outside: DMARC rejects or quarantines mail forged from the host and its domain"
OUTSIDE_SPF="outside: SPF says the host sends no mail (v=spf1 -all)"
OUTSIDE_SP="outside: the domain's DMARC rejects mail forged from the names below it (sp=reject)"
OUTSIDE_MAIL="outside: the mail subdomain's DMARC holds mail back with adkim=s and aspf=r"
OUTSIDE_NO_MAIL="outside: SPF says each other name that sends no mail sends none (v=spf1 -all)"

# MAIL_DOMAIN and NO_MAIL_NAMES unset (`unset MAIL_DOMAIN`) leave their
# variable out of check.sh's environment altogether.
run_outside() {
  local mail=()
  [ -z "${MAIL_DOMAIN+x}" ] || mail+=("OYL_VPS_MAIL_DOMAIN=${MAIL_DOMAIN}")
  [ -z "${NO_MAIL_NAMES+x}" ] || mail+=("OYL_VPS_NO_MAIL_NAMES=${NO_MAIL_NAMES}")
  out="$(env -u OYL_VPS_MAIL_DOMAIN -u OYL_VPS_NO_MAIL_NAMES PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" \
    OYL_VPS_EXPECT_IPV4="${EXPECT4}" OYL_VPS_EXPECT_IPV6="${EXPECT6}" OYL_VPS_OPENSSL="${PQ_OPENSSL}" \
    OYL_VPS_TLS_WAIT_SECONDS="${TLS_WAIT:-}" ${mail[@]+"${mail[@]}"} bash "${CHECK}" --outside "${HOST}" 2>&1)"
  code=$?
}

new_outside
run_outside
expect "outside: the all-good fixture is green"
if [ "$(grep -c '^PASS ' <<< "${out}")" -eq 21 ]; then
  ok "outside: the all-good fixture prints one PASS per check (21)"
else
  bad "outside: the all-good fixture prints one PASS per check"
fi
# #3902: the handshake offered the hybrid group alone, over TLS 1.3, to the
# host by name.
if [ "$(cat "${F}/pq-args" 2> /dev/null)" = "s_client -connect ${HOST}:443 -servername ${HOST} -tls1_3 -groups X25519MLKEM768" ]; then
  ok "outside: the post-quantum handshake offers X25519MLKEM768 alone, over TLS 1.3"
else
  out="$(cat "${F}/pq-args" 2> /dev/null)"
  bad "outside: the post-quantum handshake offers X25519MLKEM768 alone, over TLS 1.3"
fi

built_fixture outside new_outside build_outside

# A server with classical key exchange alone refuses a handshake that offers
# only the hybrid group: s_client prints no group.
new_outside
printf 'CONNECTED(00000003)\r\nNegotiated TLS1.3 group NID: 0\r\nNew, (NONE), Cipher is (NONE)\r\n' | put pq-handshake
run_outside
expect "outside: a server with classical key exchange only" "${OUTSIDE_PQ}"

# An answer naming another group (X25519 alone) is not the hybrid one.
new_outside
pq_handshake X25519
run_outside
expect "outside: an answer that took X25519 alone" "${OUTSIDE_PQ}"

new_outside
: > "${F}/pq-handshake"
run_outside
expect "outside: no answer to the post-quantum handshake" "${OUTSIDE_PQ}"

# #3919: a server that takes the connection and never answers. Both
# s_client calls, the hybrid handshake's and the issuer's, are cut off at the
# bound, so the run ends in seconds, not when the server lets go (30 s here).
new_outside
: > "${F}/s_client-hang"
TLS_WAIT=1
started="${SECONDS}"
run_outside
elapsed=$((SECONDS - started))
expect "outside: a server that never answers the handshake" "${OUTSIDE_PQ}"
if [ "${elapsed}" -lt 15 ]; then
  ok "outside: each s_client is cut off at its bound (${elapsed} s)"
else
  bad "outside: each s_client is cut off at its bound (${elapsed} s)"
fi

# No client that knows the group: a Mac's own LibreSSL, whatever its number,
# an OpenSSL before 3.5, and an OYL_VPS_OPENSSL that is not there. Each FAILs
# without asking the server.
# LibreSSL 4.1.0 is past 3.5 by number (#3919): refused by its name.
for version in 'LibreSSL 3.3.6' 'LibreSSL 4.1.0' 'OpenSSL 3.4.1 11 Feb 2025 (Library: OpenSSL 3.4.1 11 Feb 2025)' 'OpenSSL 1.1.1w  11 Sep 2023'; do
  new_outside
  printf '%s\n' "${version}" | put openssl-version
  run_outside
  expect "outside: no OpenSSL 3.5 or later here (${version%% (*})" "${OUTSIDE_PQ}"
  if [ -e "${F}/pq-args" ]; then bad "outside: ${version%% (*} was asked to offer the group"; fi
done
new_outside
PQ_OPENSSL="${tmp}/no-such-openssl"
run_outside
expect "outside: OYL_VPS_OPENSSL names no program" "${OUTSIDE_PQ}"

# OYL_VPS_OPENSSL is asked over the one on PATH: here the PATH one is
# LibreSSL, and the named one OpenSSL 4.
new_outside
printf 'LibreSSL 3.3.6\n' | put openssl-version
mkdir -p "${tmp}/brew"
cat > "${tmp}/brew/openssl" << 'BREW'
#!/usr/bin/env bash
case "$1" in
  version) printf 'OpenSSL 4.1.0 23 Oct 2026 (Library: OpenSSL 4.1.0 23 Oct 2026)\n' ;;
  *) exec "$(dirname "$0")/../bin/openssl" "$@" ;;
esac
BREW
chmod +x "${tmp}/brew/openssl"
PQ_OPENSSL="${tmp}/brew/openssl"
run_outside
expect "outside: OYL_VPS_OPENSSL is asked over the openssl on PATH"

new_outside
printf '192.0.2.11\n' | put dig-A
run_outside
expect "outside: A names another address" "${OUTSIDE_A}"

new_outside
EXPECT4=""
run_outside
expect "outside: no expected IPv4 given" "${OUTSIDE_A}"

new_outside
printf '192.0.2.10\n192.0.2.11\n' | put dig-A
run_outside
expect "outside: A names the box and another address" "${OUTSIDE_A}"

new_outside
EXPECT4=192.0.2.10,192.0.2.11
run_outside
expect "outside: A misses one of the box's addresses" "${OUTSIDE_A}"

new_outside
printf '2001:db8:10::11\n' | put dig-AAAA
run_outside
expect "outside: AAAA names another address" "${OUTSIDE_AAAA}"

new_outside
EXPECT6=""
run_outside
expect "outside: no expected IPv6 given" "${OUTSIDE_AAAA}"

new_outside
: | put dig-AAAA
run_outside
expect "outside: no AAAA record, so nothing to scan over IPv6" "${OUTSIDE_AAAA}" "${OUTSIDE_22_6}" "${OUTSIDE_ONLY_6}"

new_outside
printf '198.51.100.7\n' | put dig-A
printf '198.51.100.7 80\n198.51.100.7 443\n' >> "${F}/open"
EXPECT4=198.51.100.7
run_outside
expect "outside: A in Cloudflare's range (proxied)" "${OUTSIDE_DNS}"

new_outside
printf '2001:db8:cf::7\n' | put dig-AAAA
EXPECT6=2001:db8:cf::7
printf '2001:db8:cf::7 80\n' >> "${F}/open"
run_outside
expect "outside: AAAA in Cloudflare's range (proxied)" "${OUTSIDE_DNS}"

new_outside
rm -f "${F}/cf-v4" "${F}/cf-v6"
run_outside
expect "outside: Cloudflare's ranges cannot be fetched" "${OUTSIDE_DNS}"

new_outside
printf '192.0.2.10 22\n' >> "${F}/open"
run_outside
expect "outside: 22 answers over IPv4" "${OUTSIDE_22_4}" "${OUTSIDE_ONLY_4}"

new_outside
printf '2001:db8:10::10 22\n' >> "${F}/open"
run_outside
expect "outside: 22 answers over IPv6" "${OUTSIDE_22_6}" "${OUTSIDE_ONLY_6}"

# Every port in the list is knocked on, at every address of both families:
# the fake nc records each probe. Dropping a port from check.sh's list turns
# this red.
new_outside
run_outside
missed=""
for port in ${SCAN_PORTS_EXPECTED}; do
  grep -qxF "192.0.2.10 ${port}" "${F}/probed" || missed="${missed} IPv4:${port}"
  grep -qxF "2001:db8:10::10 ${port}" "${F}/probed" || missed="${missed} IPv6:${port}"
done
if [ -z "${missed}" ]; then
  ok "outside: every port in the scan list is knocked on, over IPv4 and IPv6"
else
  out="not scanned:${missed}"
  bad "outside: every port in the scan list is knocked on, over IPv4 and IPv6"
fi

# And any of them answering, other than 80 and 443, is a FAIL: one port from
# each kind in the list.
for port in 21 3306 2375 8787 11434; do
  new_outside
  printf '192.0.2.10 %s\n' "${port}" >> "${F}/open"
  run_outside
  expect "outside: port ${port} answers over IPv4" "${OUTSIDE_ONLY_4}"
done

new_outside
printf '2001:db8:10::10 8787\n' >> "${F}/open"
run_outside
expect "outside: the instance's port answers over IPv6" "${OUTSIDE_ONLY_6}"

# No IPv6 route from where the scan runs: the IPv6 scan could not have seen
# anything, so it is a FAIL and never a PASS. IPv4 is still scanned.
new_outside
grep -v '^one.one.one.one ' "${F}/open" > "${F}/open.edit" && mv "${F}/open.edit" "${F}/open"
run_outside
expect "outside: no IPv6 route from here" "${OUTSIDE_22_6}" "${OUTSIDE_ONLY_6}"
if grep -q -- '-- no IPv6 route from here' <<< "${out}" && ! grep -q '^2001:db8:10::10 ' "${F}/probed"; then
  ok "outside: no IPv6 route from here: says so, and knocks on no IPv6 port"
else
  bad "outside: no IPv6 route from here: says so, and knocks on no IPv6 port"
fi

new_outside
rm -f "${F}/dig-CAA-example.org"
run_outside
expect "outside: no CAA record" "${OUTSIDE_CAA}"

new_outside
printf '0 issue "letsencrypt.org; validationmethods=http-01"\n' | put dig-CAA-example.org
run_outside
expect "outside: CAA without accounturi" "${OUTSIDE_CAA}"

new_outside
printf '0 issue "letsencrypt.org; accounturi=https://acme.example.org/acct/1"\n' | put dig-CAA-example.org
run_outside
expect "outside: CAA without validationmethods" "${OUTSIDE_CAA}"

new_outside
printf '0 issue "letsencrypt.org; accounturi=https://acme.example.org/acct/1; validationmethods=http-01"\n0 issue "pki.example.org"\n' \
  | put dig-CAA-example.org
run_outside
expect "outside: a second CA with no account pinned" "${OUTSIDE_CAA}"

new_outside
printf '0 issuewild "letsencrypt.org; accounturi=https://acme.example.org/acct/1; validationmethods=http-01"\n' \
  | put dig-CAA-example.org
run_outside
expect "outside: CAA with only an issuewild record, however pinned" "${OUTSIDE_CAA}"

new_outside
printf '0 issuewild ";"\n' | put dig-CAA-example.org
run_outside
expect "outside: CAA that only refuses wildcards" "${OUTSIDE_CAA}"

new_outside
printf '0 issue "pki.example.org"\n' | put "dig-CAA-${HOST}"
run_outside
expect "outside: the host's own CAA set governs, not its parent's" "${OUTSIDE_CAA}"

new_outside
printf ';; flags: qr rd ra; QUERY: 1, ANSWER: 2, AUTHORITY: 0, ADDITIONAL: 1\n' | put dig-dnssec
run_outside
expect "outside: no AD flag" "${OUTSIDE_DNSSEC}"

new_outside
printf ';; flags: qr aa rd; QUERY: 1, ANSWER: 1, AUTHORITY: 0, ADDITIONAL: 1\n' | put dig-dnssec
run_outside
expect "outside: an authoritative answer is not a validated one" "${OUTSIDE_DNSSEC}"

# DMARC and SPF for the host (#3906). Each fixture turns its one line red,
# and no FAIL line names a record or the reports address.
new_outside
rm -f "${F}/dig-TXT-_dmarc.example.org"
run_outside
expect "outside: no DMARC record for the host or its domain" "${OUTSIDE_DMARC}" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; p=none; sp=reject; rua=mailto:dmarc-reports@reports.example.net"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: the domain's DMARC policy is none" "${OUTSIDE_DMARC}"
if grep -qF 'reports.example.net' <<< "${out}"; then bad "outside: a DMARC FAIL names the reports address"; fi

new_outside
printf '"v=DMARC1; p=reject; sp=none"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: the domain's DMARC subdomain policy is none" "${OUTSIDE_DMARC}" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; p=reject; pct=50; sp=reject"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: DMARC applied to only half the mail (pct=50)" "${OUTSIDE_DMARC}" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; p=reject; sp=reject"\n"v=DMARC1; p=quarantine"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: two DMARC records on one name, so neither applies" "${OUTSIDE_DMARC}" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; p=none"\n' | put "dig-TXT-_dmarc.${HOST}"
run_outside
expect "outside: the host's own DMARC record says none, whatever its domain's says" "${OUTSIDE_DMARC}"

new_outside
printf '"v=DMARC1; p=quarantine; sp=quarantine"\n' | put "dig-TXT-_dmarc.${HOST}"
run_outside
expect "outside: the host's own quarantine record and the domain's reject record"

new_outside
printf '"v=DMARC1; P=Reject"\n' | put dig-TXT-_dmarc.example.org
run_outside
# The missing-sp fixture (#3735): it holds mail back, so the host's line
# passes, but it says no sp=reject.
expect "outside: DMARC with no sp= takes p= for names below, in any case, but is no sp=reject" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; " "p=reject; sp=reject; rua=mailto:dmarc-reports@reports.example.net"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: a DMARC record in two strings is read as one"

new_outside
printf '"v=DMARC1;p=quarantine;sp=reject"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: DMARC tags with no spaces between them"

new_outside
printf '"site-verification=synthetic-token"\n' | put "dig-TXT-${HOST}"
run_outside
expect "outside: no SPF record on the host" "${OUTSIDE_SPF}"

new_outside
printf '"v=spf1 include:_spf.example.net -all"\n' | put "dig-TXT-${HOST}"
run_outside
expect "outside: the host's SPF lets another server send" "${OUTSIDE_SPF}"

new_outside
printf '"v=spf1 ~all"\n' | put "dig-TXT-${HOST}"
run_outside
expect "outside: the host's SPF soft-fails rather than fails" "${OUTSIDE_SPF}"

new_outside
printf '"v=spf1 -all"\n"v=spf1 -all"\n' | put "dig-TXT-${HOST}"
run_outside
expect "outside: two SPF records on the host, a permerror" "${OUTSIDE_SPF}"

new_outside
printf '"v=spf1  -all "\n' | put "dig-TXT-${HOST}"
run_outside
expect "outside: the host's SPF with extra spaces is still -all"

# The organisational domain's sp=reject (#3735). The missing-sp fixture is
# the one above (`P=Reject` alone); these are the rest.
new_outside
printf '"v=DMARC1; p=reject; sp=quarantine"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: the domain's sp=quarantine holds mail back but is not sp=reject" "${OUTSIDE_SP}"

new_outside
printf '"v=DMARC1; p=quarantine; SP=Reject"\n' | put dig-TXT-_dmarc.example.org
run_outside
expect "outside: sp=reject in any case, beside a p=quarantine"

new_outside
rm -f "${F}/dig-TXT-_dmarc.example.org"
printf '"v=DMARC1; p=reject; sp=reject"\n' | put "dig-TXT-_dmarc.${HOST}"
run_outside
expect "outside: the host's own sp=reject does not stand in for its domain's" "${OUTSIDE_SP}"

# The mail subdomain's DMARC (#3735). Each fixture turns its one line red,
# and no FAIL line names the mail subdomain or the reports address.
new_outside
printf '"v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc-reports@reports.example.net"\n' \
  | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC says adkim=r" "${OUTSIDE_MAIL}"
if grep -qF 'reports.example.net' <<< "${out}"; then bad "outside: a mail DMARC FAIL names the reports address"; fi

new_outside
printf '"v=DMARC1; p=quarantine; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC has no adkim=, which is relaxed" "${OUTSIDE_MAIL}"

new_outside
printf '"v=DMARC1; p=quarantine; adkim=s; aspf=s"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC says aspf=s, which a provider's bounce domain fails" "${OUTSIDE_MAIL}"

new_outside
printf '"v=DMARC1; p=reject; adkim=s"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: no aspf= is relaxed, and p=reject is the policy it moves to"

new_outside
printf '"v=DMARC1;P=Quarantine;ADKIM=S;ASPF=R"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC tags in any case, with no spaces"

new_outside
printf '"v=DMARC1; p=none; adkim=s; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC policy is none" "${OUTSIDE_MAIL}"

new_outside
printf '"v=DMARC1; p=quarantine; pct=10; adkim=s; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC applied to a tenth of the mail" "${OUTSIDE_MAIL}"

new_outside
rm -f "${F}/dig-TXT-_dmarc.mail.example.org"
run_outside
expect "outside: no DMARC record on the mail subdomain" "${OUTSIDE_MAIL}"

new_outside
printf '"v=DMARC1; p=quarantine; adkim=s; aspf=r"\n"v=DMARC1; p=reject; adkim=s; aspf=r"\n' \
  | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: two DMARC records on the mail subdomain, so neither applies" "${OUTSIDE_MAIL}"

# #3981: a tag written twice, of which a receiver may read either.
new_outside
printf '"v=DMARC1; p=quarantine; adkim=s; ADKIM=r; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC writes adkim= twice" "${OUTSIDE_MAIL}"
if grep -qF 'writes a tag twice' <<< "${out}"; then
  ok "outside: a doubled mail DMARC tag says so"
else
  bad "outside: a doubled mail DMARC tag says so"
fi

# #3981: the mail subdomain's sp= governs the names below it, the bounce
# domain among them.
new_outside
printf '"v=DMARC1; p=reject; sp=none; adkim=s; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC says sp=none" "${OUTSIDE_MAIL}"

new_outside
printf '"v=DMARC1; p=quarantine; sp=reject; adkim=s; aspf=r"\n' | put dig-TXT-_dmarc.mail.example.org
run_outside
expect "outside: the mail subdomain's DMARC says sp=reject"

# #3981: an sp= written but unreadable is refused as sp=bogus is, never read
# as left out.
for sp in 'sp=' 'sp=none x' 'sp= ' 'sp=bogus'; do
  new_outside
  printf '"v=DMARC1; p=reject; %s; adkim=s; aspf=r"\n' "${sp}" | put dig-TXT-_dmarc.mail.example.org
  run_outside
  expect "outside: the mail subdomain's DMARC says '${sp}'" "${OUTSIDE_MAIL}"
done

# #3981: a mail domain dig would read as an option is refused before dig.
new_outside
MAIL_DOMAIN=-mail.example.org
printf '"v=DMARC1; p=quarantine; adkim=s; aspf=r"\n' | put dig-TXT-_dmarc.-mail.example.org
run_outside
expect "outside: OYL_VPS_MAIL_DOMAIN starts with -" "${OUTSIDE_MAIL}"
if grep -qF 'OYL_VPS_MAIL_DOMAIN is not a name' <<< "${out}"; then
  ok "outside: OYL_VPS_MAIL_DOMAIN that is no name says so"
else
  bad "outside: OYL_VPS_MAIL_DOMAIN that is no name says so"
fi

new_outside
unset MAIL_DOMAIN
run_outside
expect "outside: OYL_VPS_MAIL_DOMAIN unset is a FAIL, never a skipped line" "${OUTSIDE_MAIL}"
if grep -qF 'OYL_VPS_MAIL_DOMAIN is not set' <<< "${out}"; then
  ok "outside: OYL_VPS_MAIL_DOMAIN unset says so"
else
  bad "outside: OYL_VPS_MAIL_DOMAIN unset says so"
fi

new_outside
MAIL_DOMAIN=none
run_outside
expect "outside: OYL_VPS_MAIL_DOMAIN=none, an instance that sends no mail"
if grep -qF "${OUTSIDE_MAIL}" <<< "${out}"; then
  bad "outside: OYL_VPS_MAIL_DOMAIN=none prints no mail DMARC line"
else
  ok "outside: OYL_VPS_MAIL_DOMAIN=none prints no mail DMARC line"
fi

# The other names that send no mail (#3735): one line for all of them, which
# never names one.
new_outside
NO_MAIL_NAMES=example.org,spare.example.org
run_outside
expect "outside: two names that send no mail, both -all"

new_outside
NO_MAIL_NAMES=example.org,spare.example.org
printf '"v=spf1 ~all"\n' | put dig-TXT-spare.example.org
run_outside
expect "outside: the second name that sends no mail soft-fails" "${OUTSIDE_NO_MAIL}"
if grep -qF 'name 2 of OYL_VPS_NO_MAIL_NAMES' <<< "${out}"; then
  ok "outside: the SPF FAIL says which name by its place in the list"
else
  bad "outside: the SPF FAIL says which name by its place in the list"
fi

new_outside
printf '"site-verification=synthetic-token"\n' | put dig-TXT-example.org
run_outside
expect "outside: no SPF record on a name that sends no mail" "${OUTSIDE_NO_MAIL}"

new_outside
printf '"v=spf1 include:_spf.example.net -all"\n' | put dig-TXT-example.org
run_outside
expect "outside: a name that sends no mail lets another server send" "${OUTSIDE_NO_MAIL}"

# #3981: a list written one name per line, or split by a tab, is read to its
# last name: the second has an SPF record that lets a server send.
for sep in $'\n' $'\t' $'\r\n'; do
  new_outside
  NO_MAIL_NAMES="example.org${sep}spare.example.org"
  printf '"v=spf1 ~all"\n' | put dig-TXT-spare.example.org
  run_outside
  expect "outside: the second name on its own line soft-fails ($(printf '%q' "${sep}"))" "${OUTSIDE_NO_MAIL}"
  if grep -qF 'name 2 of OYL_VPS_NO_MAIL_NAMES has' <<< "${out}"; then
    ok "outside: the name on its own line is checked, by its place ($(printf '%q' "${sep}"))"
  else
    bad "outside: the name on its own line is checked, by its place ($(printf '%q' "${sep}"))"
  fi
done

new_outside
NO_MAIL_NAMES=' , '
run_outside
expect "outside: OYL_VPS_NO_MAIL_NAMES that names no name" "${OUTSIDE_NO_MAIL}"

# #3981: unset is a FAIL, never a skipped line; `none` says there are none.
new_outside
unset NO_MAIL_NAMES
run_outside
expect "outside: OYL_VPS_NO_MAIL_NAMES unset is a FAIL, never a skipped line" "${OUTSIDE_NO_MAIL}"
if grep -qF 'OYL_VPS_NO_MAIL_NAMES is not set' <<< "${out}"; then
  ok "outside: OYL_VPS_NO_MAIL_NAMES unset says so"
else
  bad "outside: OYL_VPS_NO_MAIL_NAMES unset says so"
fi

new_outside
NO_MAIL_NAMES=none
run_outside
expect "outside: OYL_VPS_NO_MAIL_NAMES=none, a domain whose other names all send mail"
if grep -qF "${OUTSIDE_NO_MAIL}" <<< "${out}"; then
  bad "outside: OYL_VPS_NO_MAIL_NAMES=none prints no line for it"
else
  ok "outside: OYL_VPS_NO_MAIL_NAMES=none prints no line for it"
fi

# #3981: a name dig would read as an option or a query is refused before dig
# is given it. Each has a fixture that would pass, were it asked.
for entry in -x @example.org +short; do
  new_outside
  NO_MAIL_NAMES="example.org,${entry}"
  printf '"v=spf1 -all"\n' | put "dig-TXT-${entry}"
  run_outside
  expect "outside: OYL_VPS_NO_MAIL_NAMES holds ${entry}" "${OUTSIDE_NO_MAIL}"
  if grep -qF 'name 2 of OYL_VPS_NO_MAIL_NAMES is not a name' <<< "${out}"; then
    ok "outside: OYL_VPS_NO_MAIL_NAMES's ${entry} is refused as no name, by its place"
  else
    bad "outside: OYL_VPS_NO_MAIL_NAMES's ${entry} is refused as no name, by its place"
  fi
done

# A `*` is one entry, never the files of the folder check.sh runs in.
new_outside
NO_MAIL_NAMES='*'
printf '"v=spf1 -all"\n' | put 'dig-TXT-*'
run_outside
expect "outside: OYL_VPS_NO_MAIL_NAMES holds *" "${OUTSIDE_NO_MAIL}"
if grep -qF 'name 1 of OYL_VPS_NO_MAIL_NAMES is not a name' <<< "${out}"; then
  ok "outside: OYL_VPS_NO_MAIL_NAMES's * is one entry, refused as no name"
else
  bad "outside: OYL_VPS_NO_MAIL_NAMES's * is one entry, refused as no name"
fi

new_outside
NO_MAIL_NAMES='example.org, spare.example.org,'
run_outside
expect "outside: OYL_VPS_NO_MAIL_NAMES with spaces and a trailing comma"

# The edge (#3729): each line has a fixture that turns it, and only it, red.
new_outside
printf '200 ' | put http-redirect
run_outside
expect "outside: HTTP answered without a redirect" "${OUTSIDE_REDIRECT}"

new_outside
printf '308 https://other.example.org/' | put http-redirect
run_outside
expect "outside: HTTP redirects to another host" "${OUTSIDE_REDIRECT}"

new_outside
printf '301 http://%s/' "${HOST}" | put http-redirect
run_outside
expect "outside: HTTP redirects to HTTP" "${OUTSIDE_REDIRECT}"

new_outside
printf 'issuer=C = AT, O = ZeroSSL, CN = ZeroSSL ECC Domain Secure Site CA\n' | put cert-issuer
run_outside
expect "outside: a certificate from another CA" "${OUTSIDE_ISSUER}"

new_outside
: | put cert-issuer
run_outside
expect "outside: no certificate read" "${OUTSIDE_ISSUER}"

new_outside
printf 'HTTP/2 200\r\nstrict-transport-security: max-age=31536000; includeSubDomains\r\n\r\n' | put https-headers
run_outside
expect "outside: HSTS with includeSubDomains" "${OUTSIDE_HSTS}"

new_outside
printf 'HTTP/2 200\r\nstrict-transport-security: max-age=31536000; preload\r\n\r\n' | put https-headers
run_outside
expect "outside: HSTS with preload" "${OUTSIDE_HSTS}"

new_outside
printf 'HTTP/2 200\r\ncontent-type: text/plain\r\n\r\n' | put https-headers
run_outside
expect "outside: no HSTS" "${OUTSIDE_HSTS}"

new_outside
printf 'HTTP/2 200\r\nstrict-transport-security: max-age=31536000\r\nalt-svc: h3=":443"; ma=2592000\r\n\r\n' \
  | put https-headers
run_outside
expect "outside: Alt-Svc offers h3" "${OUTSIDE_H3}"

new_outside
: | put https-headers
run_outside
expect "outside: no answer over HTTPS fails both header lines" "${OUTSIDE_HSTS}" "${OUTSIDE_H3}"

for path in metrics admin setup; do
  new_outside
  printf '401' | put "status-${path}"
  run_outside
  expect "outside: /${path} answers something else than 404" "${OUTSIDE_404}"
done

# security.txt (#3733): each way it can be wrong turns its line, and only it,
# red. Ten days left is the case that holds the 30-day threshold.
new_outside
security_txt '2026-12-16T12:00:00.000Z'
run_outside
expect "outside: security.txt expires in 10 days" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-01-05T12:00:00.000Z'
run_outside
expect "outside: security.txt expires in exactly 30 days" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-01-05T12:00:01.000Z'
run_outside
expect "outside: security.txt expires in 30 days and a second"

new_outside
security_txt '2026-12-01T00:00:00.000Z'
run_outside
expect "outside: security.txt has expired" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2028-01-01T00:00:00.000Z'
run_outside
expect "outside: security.txt expires more than a year ahead" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt 'June 2027'
run_outside
expect "outside: security.txt Expires is not an RFC 3339 time" "${OUTSIDE_SECURITY_TXT}"

new_outside
rm -f "${F}/security-txt"
run_outside
expect "outside: security.txt is not served" "${OUTSIDE_SECURITY_TXT}"
if grep -q -- '-- not served; set OYL_INSTANCE_SECURITY_CONTACT' <<< "${out}"; then
  ok "outside: security.txt not served names the settings"
else
  bad "outside: security.txt not served names the settings"
fi

new_outside
security_txt '2027-06-01T00:00:00.000Z' '404 application/json; charset=utf-8'
run_outside
expect "outside: security.txt answers 404" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-06-01T00:00:00.000Z' '200 text/html; charset=utf-8'
run_outside
expect "outside: security.txt is served as HTML" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-06-01T00:00:00.000Z'
edit "${F}/security-txt" 's#^Canonical: https://box#Canonical: https://other#'
run_outside
expect "outside: security.txt names another host's file" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-06-01T00:00:00.000Z'
edit "${F}/security-txt" 's#^Contact: https:#Contact: http:#'
run_outside
expect "outside: security.txt has no https: or mailto: Contact" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-06-01T00:00:00.000Z'
edit "${F}/security-txt" '1i\
Expires: 2026-12-10T00:00:00.000Z
'
run_outside
expect "outside: security.txt has two Expires" "${OUTSIDE_SECURITY_TXT}"

new_outside
security_txt '2027-06-01T00:00:00.000Z'
printf 'Contact: mailto:security@example.org\nExpires: 2027-06-01T00:00:00.000Z\nCanonical: https://%s/.well-known/security.txt\n\n200 text/plain\n' "${HOST}" |
  put security-txt
run_outside
expect "outside: security.txt with a mailto: Contact and a bare text/plain"

out="$(bash "${CHECK}" 2>&1)"
code=$?
if [ "${code}" -eq 2 ]; then ok "no mode is a usage error"; else bad "no mode is a usage error"; fi

for host in -x @192.0.2.53 '+short' 'box example.org' 'box;example.org'; do
  new_outside
  out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" bash "${CHECK}" --outside "${host}" 2>&1)"
  code=$?
  if [ "${code}" -eq 2 ] && [ ! -e "${F}/probed" ]; then
    ok "outside: a host that dig would read as an option or two words is a usage error (${host})"
  else
    bad "outside: a host that dig would read as an option or two words is a usage error (${host})"
  fi
done
new_outside
out="$(PATH="${tmp}/bin:${PATH}" OYL_FAKE_FIX="${F}" OYL_VPS_VALIDATING_RESOLVER=-x bash "${CHECK}" --outside "${HOST}" 2>&1)"
code=$?
if [ "${code}" -eq 2 ]; then ok "outside: a resolver that dig would read as an option is a usage error"; else bad "outside: a resolver that dig would read as an option is a usage error"; fi

fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
