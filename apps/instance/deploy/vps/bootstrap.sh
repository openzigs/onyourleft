#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# bootstrap.sh -- harden a plain Ubuntu LTS VPS for the hosted instance
# (#3728, epic #3507).
#
#   sudo OYL_VPS_OPS_USER=<ops user> bash bootstrap.sh
#
# Idempotent: run it as often as you like. A run that finds the box as it
# would leave it changes nothing, and bootstrap.test.sh proves that against a
# recorded first run. It prints one PASS or FAIL line per step, `(changed)`
# when the step changed the box, and never an address, a tailnet name or a
# secret. It exits non-zero when any step FAILs.
#
# What it does, in order:
#
#   1. Preflight: root, Ubuntu, the ops user exists with an authorized key and
#      sudo, and is NOT in the `docker` or the `lxd` group: each is root
#      without a password (a container can mount `/`), so a stolen SSH key
#      alone would be root, with no sudo and no sudo push. `lxd` counts with no
#      LXD on the box, because Ubuntu's lxd-installer installs it on demand. It
#      never creates the user, changes a group or touches a key.
#   2. The Docker and Tailscale apt repositories, each with its signing key
#      PINNED BY FINGERPRINT: the downloaded key's fingerprint is compared with
#      the constant below, and a mismatch stops the run with FAIL before the
#      key is installed. Nothing is piped into a shell, ever.
#   3. Packages, then unattended-upgrades for the Ubuntu security origin and
#      the Docker and Tailscale origins.
#   4. Docker's daemon.json: the `local` log driver with a max-size, IPv6 and
#      ip6tables on, and published ports on loopback unless a compose file
#      names a public address: ufw does not govern a port Docker publishes.
#  4a. A per-source cap on concurrent connections to 80 and 443, at the head
#      of Docker's DOCKER-USER chain for both families (and a looser one per
#      IPv6 /48), put back after every Docker start by a oneshot unit, and
#      logging nothing (#3814, #3850).
#   5. Core dumps and swap off; the unneeded services in UNNEEDED_UNITS off.
#   6. The tailnet: tailscaled running and signed in (`sudo tailscale up` is
#      the owner's step, because it prints a sign-in link), Tailscale SSH off.
#   7. sshd: keys only, no root, only the ops user; on the tailnet only once
#      the bootstrap window has closed. Hybrid post-quantum key exchange only
#      (#3902): the names in lib.sh's VPS_SSH_PQ_KEX that this OpenSSH knows
#      (`ssh -Q kex`), and a FAIL with nothing changed when it knows none,
#      or when there is no ssh client to ask (#3919). An old sshd still on
#      port 22 is ended before the new one starts, open sessions are kept, and
#      the new one is asked for its host key; if it does not answer, the
#      previous arrangement is put back and the step FAILs (#5069).
#   8. ufw: IPv6 on (IPV6=yes); deny incoming; allow 80/tcp and 443/tcp (no
#      443/udp: no HTTP/3 in the beta); 22/tcp only on tailscale0; logging
#      off. Rules are compared by what they mean, not by ufw's wording, and a
#      rule that means one of the kept ones is never deleted.
#   9. Break-glass: checks that the ops user has a password. The owner sets
#      it as docs/self-hosting/vps.md section 3.1, step 2 says, and keeps it in
#      the password manager: not at the provider's console, where a stock
#      image's user cannot log in, its password being locked. The script never
#      reads, sets or prints it, and SSH password auth stays off. The
#      window does not close without it.
#      Then it checks that sudo asks the ops user for that password (#5067): a
#      cloud image's own rule lets its first user be root without one. It FAILs
#      and never removes the rule. It can see that a password is set, not that
#      the owner's copy of it works, and with a wrong one and no rule the box
#      has no way to root. The guide has the owner remove it with a root shell
#      open (docs/self-hosting/vps.md section 3.1).
#  10. The bootstrap window. Until a login over the tailnet is proven, public
#      port 22 stays open so the owner cannot be locked out. Once an ops-user
#      session from a tailnet address exists, and `ufw status` shows the
#      tailscale0 SSH rule loaded for both families, this run closes public
#      22 and puts sshd on the tailnet only. It waits up to
#      OYL_VPS_PROOF_WAIT_SECONDS (default 900) for that login, and leaves 22
#      open and FAILs if none comes. A lost state file never re-opens it:
#      sshd on the tailnet with no public 22 rule is read as a closed window.
#  11. At the end of the window, auth.log, the login records and the journal
#      are purged, so no address from the window stays on disk, and read back
#      with the checklist's address grep. It waits for every session and every
#      TCP connection to port 22 from outside the tailnet to end first,
#      because sshd logs the address again when one closes. Any later run
#      that finds an address in auth.log or the login records purges again.
#      Journal retention is otherwise left at the distribution's setting.
#
# OYL_VPS_TEST_ROOT is for the suite and empty on the box: a directory
# standing in for `/`.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=apps/instance/deploy/vps/lib.sh
. "${HERE}/lib.sh"

R="${OYL_VPS_TEST_ROOT:-}"
OPS_USER="${OYL_VPS_OPS_USER:-}"
PROOF_WAIT_SECONDS="${OYL_VPS_PROOF_WAIT_SECONDS:-900}"

# The signing keys' primary fingerprints. Check them against the vendors' own
# documentation before changing either: a changed key is news, not a typo.
DOCKER_KEY_URL='https://download.docker.com/linux/ubuntu/gpg'
DOCKER_KEY_FINGERPRINT='9DC858229FC7DD38854AE2D88D81803C0EBFCD88'
TAILSCALE_KEY_FINGERPRINT='2596A99EAAB33821893C0A79458CA832957F5868'

PACKAGES="ufw unattended-upgrades docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin tailscale"

# Services a VPS running one compose stack does not need. Each is disabled
# only if it is installed and enabled; nothing is removed.
# apport is here because it writes its own kernel.core_pattern at boot.
UNNEEDED_UNITS="apport.service avahi-daemon.service avahi-daemon.socket cups.service cups-browsed.service ModemManager.service multipathd.service multipathd.socket rpcbind.service rpcbind.socket udisks2.service"

# The ufw rules the box keeps, in `ufw show added` form. Anything that does
# not mean one of these is deleted (ufw_rule_key says what a rule means). The
# window rule is added only while the window is open.
UFW_RULES=("allow 80/tcp" "allow 443/tcp" "allow in on tailscale0 to any port 22 proto tcp")
UFW_WINDOW_RULE="allow 22/tcp"

STATE="/var/lib/onyourleft/bootstrap-window"
SSHD_DROPIN="/etc/ssh/sshd_config.d/10-onyourleft.conf"
SSHD_UNIT_DROPIN="/etc/systemd/system/ssh.service.d/50-onyourleft.conf"

changed=0

# say_step <name>: PASS, marked when the step changed something.
say_step() {
  if [ "${changed}" -eq 1 ]; then vps_pass "$1 (changed)"; else vps_pass "$1"; fi
  changed=0
}

stop() {
  vps_fail "$@"
  exit 1
}

# put_file <path> <mode>: write stdin to the path only when its content or
# its mode differs. True when it wrote. The new content goes to a temporary
# file beside the target and is renamed over it, so an interrupted run never
# leaves a half-written file (an /etc/fstab that does not boot).
put_file() {
  local dest="${R}$1" mode="$2" tmp
  mkdir -p "$(dirname "${dest}")"
  tmp="$(mktemp "${dest}.XXXXXX")"
  cat > "${tmp}"
  if [ -f "${dest}" ] && cmp -s "${tmp}" "${dest}"; then
    rm -f "${tmp}"
    [ -n "$(find "${dest}" -perm "${mode#0}" 2> /dev/null)" ] && return 1
    chmod "${mode}" "${dest}"
    changed=1
    return 0
  fi
  chmod "${mode}" "${tmp}"
  mv -f "${tmp}" "${dest}"
  changed=1
  return 0
}

# ensure_enabled <unit>: enabled and running.
ensure_enabled() {
  if [ "$(systemctl is-enabled "$1" 2> /dev/null)" != enabled ]; then
    systemctl enable --now "$1" > /dev/null 2>&1 || return 1
    changed=1
  elif [ "$(systemctl is-active "$1" 2> /dev/null)" != active ]; then
    systemctl start "$1" > /dev/null 2>&1 || return 1
    changed=1
  fi
}

window_state() { cat "${R}${STATE}" 2> /dev/null; }

# --- 1. preflight ----------------------------------------------------------

preflight() {
  local entry home codename id group
  [ "$(id -u)" = 0 ] || stop "preflight" "run it as root (sudo)"
  case "${OPS_USER}" in
    '' | *[!a-z0-9_-]* | [!a-z_]*) stop "preflight" "set OYL_VPS_OPS_USER to the ops user's name" ;;
  esac
  entry="$(getent passwd "${OPS_USER}")" || stop "preflight" "the ops user does not exist"
  home="$(cut -d: -f6 <<< "${entry}")"
  [ -s "${R}${home}/.ssh/authorized_keys" ] || stop "preflight" "the ops user has no authorized SSH key"
  case " $(id -nG "${OPS_USER}" 2> /dev/null) " in
    *" sudo "*) ;;
    *) stop "preflight" "the ops user is not in the sudo group" ;;
  esac
  for group in docker lxd; do
    case " $(id -nG "${OPS_USER}" 2> /dev/null) " in
      *" ${group} "*) stop "preflight" "the ops user is in the ${group} group, which is root without a password; take it out (gpasswd -d)" ;;
    esac
  done
  id="$(sed -n 's/^ID=//p' "${R}/etc/os-release" 2> /dev/null | tr -d '"')"
  codename="$(sed -n 's/^VERSION_CODENAME=//p' "${R}/etc/os-release" 2> /dev/null | tr -d '"')"
  if [ "${id}" != ubuntu ] || [ -z "${codename}" ]; then stop "preflight" "not Ubuntu"; fi
  if ! command -v curl > /dev/null || ! command -v gpg > /dev/null; then
    stop "preflight" "curl and gpg are needed"
  fi
  CODENAME="${codename}"
  vps_pass "preflight"
}

# --- 2. apt repositories with pinned keys ----------------------------------

# key_fingerprint <file>: the primary key's fingerprint, or fail unless the
# file holds exactly one primary key. A second key appended to the download
# would otherwise be trusted beside the pinned one.
key_fingerprint() {
  local home out
  home="$(mktemp -d)"
  out="$(GNUPGHOME="${home}" gpg --batch --show-keys --with-colons "$1" 2> /dev/null)"
  rm -rf "${home}"
  [ "$(grep -c '^pub:' <<< "${out}")" -eq 1 ] || return 1
  awk -F: '$1 == "pub" { want = 1; next } want && $1 == "fpr" { print $10; exit } { want = 0 }' <<< "${out}"
}

# apt_repo <name> <key url> <fingerprint> <keyring path> <sources line>
# A keyring already installed with the pinned fingerprint is kept, so a run
# does not need the vendor's site to be up. Anything else is downloaded again
# and checked before it is installed.
apt_repo() {
  local name="$1" url="$2" want="$3" keyring="$4" line="$5" tmp got
  if [ ! -f "${R}${keyring}" ] || [ "$(key_fingerprint "${R}${keyring}")" != "${want}" ]; then
    tmp="$(mktemp)"
    # stderr too: curl's errors name the host and the address it reached.
    if ! curl -fsSL --proto '=https' --tlsv1.2 "${url}" -o "${tmp}" 2> /dev/null; then
      rm -f "${tmp}"
      stop "apt repository ${name}" "could not download its signing key"
    fi
    got="$(key_fingerprint "${tmp}")"
    if [ "${got}" != "${want}" ]; then
      rm -f "${tmp}"
      stop "apt repository ${name}" "signing key fingerprint does not match the pinned one; nothing installed"
    fi
    put_file "${keyring}" 0644 < "${tmp}"
    rm -f "${tmp}"
  fi
  put_file "/etc/apt/sources.list.d/${name}.list" 0644 <<< "${line}"
  [ "${changed}" -eq 1 ] && repos_changed=1
  say_step "apt repository ${name}: signing key fingerprint pinned"
}

apt_repos() {
  local arch
  repos_changed=0
  arch="$(dpkg --print-architecture)"
  apt_repo docker "${DOCKER_KEY_URL}" "${DOCKER_KEY_FINGERPRINT}" /etc/apt/keyrings/docker.asc \
    "deb [arch=${arch} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable"
  apt_repo tailscale "https://pkgs.tailscale.com/stable/ubuntu/${CODENAME}.noarmor.gpg" \
    "${TAILSCALE_KEY_FINGERPRINT}" /etc/apt/keyrings/tailscale.gpg \
    "deb [signed-by=/etc/apt/keyrings/tailscale.gpg] https://pkgs.tailscale.com/stable/ubuntu ${CODENAME} main"
}

# --- 3. packages and unattended-upgrades -----------------------------------

packages() {
  local pkg missing=()
  for pkg in ${PACKAGES}; do
    grep -q 'install ok installed' <<< "$(dpkg-query -W -f='${Status}' "${pkg}" 2> /dev/null)" \
      || missing+=("${pkg}")
  done
  if [ "${#missing[@]}" -gt 0 ] || [ "${repos_changed}" -eq 1 ]; then
    # stderr too: apt's connection errors print the mirror's address.
    DEBIAN_FRONTEND=noninteractive apt-get update -q > /dev/null 2>&1 || stop "packages" "apt-get update failed"
  fi
  if [ "${#missing[@]}" -gt 0 ]; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "${missing[@]}" > /dev/null 2>&1 \
      || stop "packages" "apt-get install failed"
    changed=1
  fi
  say_step "packages installed"
}

unattended() {
  put_file /etc/apt/apt.conf.d/20auto-upgrades 0644 << 'EOF'
// Written by apps/instance/deploy/vps/bootstrap.sh (#3728).
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  put_file /etc/apt/apt.conf.d/52onyourleft-unattended-upgrades 0644 << 'EOF'
// Written by apps/instance/deploy/vps/bootstrap.sh (#3728): security updates
// from Ubuntu, and every update from the Docker and Tailscale repositories,
// whose keys the bootstrap pinned by fingerprint.
Unattended-Upgrade::Origins-Pattern {
        "origin=Ubuntu,archive=${distro_codename}-security";
        "origin=Docker,archive=${distro_codename}";
        "origin=Tailscale,codename=${distro_codename}";
};
EOF
  ensure_enabled unattended-upgrades || stop "unattended-upgrades" "could not enable it"
  say_step "unattended-upgrades for security, Docker and Tailscale"
}

# --- 4. Docker -------------------------------------------------------------

# ufw does not govern a port Docker publishes: Docker writes its own nat and
# forward rules, past ufw's input chain. So a published port binds loopback
# unless the compose file names a public address for it (the proxy's 80 and
# 443 will): "ip" for the default bridge, default-network-opts for every
# network compose creates.
docker_daemon() {
  local wrote=0
  put_file /etc/docker/daemon.json 0644 << 'EOF' && wrote=1
{
  "log-driver": "local",
  "log-opts": { "max-size": "10m" },
  "ipv6": true,
  "ip6tables": true,
  "fixed-cidr-v6": "fd00:d0c::/64",
  "ip": "127.0.0.1",
  "default-network-opts": { "bridge": { "com.docker.network.bridge.host_binding_ipv4": "127.0.0.1" } }
}
EOF
  ensure_enabled docker || stop "docker daemon.json" "could not start docker"
  if [ "${wrote}" -eq 1 ]; then
    systemctl restart docker > /dev/null 2>&1 || stop "docker daemon.json" "docker did not restart"
  fi
  say_step "docker daemon.json"
}

# --- 4a. a per-source connection cap on 80 and 443 (#3814) -------------------

# Found by the Fable review of #3806: enough idle TCP connections from ONE
# source stopped Caddy answering anyone else, until they were let go. The cap
# is in the firewall, not compose: Docker's DOCKER-USER chain sees every new
# connection to a port a container publishes (ufw's chains never do), so a
# connection over the cap is refused with a TCP reset before Caddy accepts it.
#
#   * ONE SOURCE is an IPv4 address or an IPv6 /64, the share a household's
#     devices have behind one router.
#   * 256 is far above what a household needs -- a rider's device holds a
#     room socket and a handful of HTTP/2 connections, a dozen at most, so
#     ten riders in one home is about 120 -- and far below what starved
#     Caddy, whose open-file limit is 8 192 (compose.yaml): the pull request
#     of #3814 records the count measured against the committed stack.
#   * A SECOND CAP OF 1024 PER IPv6 /48 (#3850). A client routed more than a
#     /64 -- a /56 or a /48 is a common allocation -- holds hundreds of /64s,
#     each under the first cap, and between them they could still use up
#     Caddy's open files. 1024 is the figure the Fable review of #3847 measured
#     as effective, an eighth of Caddy's 8 192, and still room for some eighty
#     riders who share a /48.
#   * NOTHING IS LOGGED: no LOG or NFLOG target, and no fail2ban or CrowdSec
#     (the hosted rulings). The kernel counts; nobody keeps a list.
#   * Only connections Docker forwarded (conntrack state DNAT): the
#     containers' own outbound connections to some other host's 443 pass the
#     same chain and are never counted.
#   * SPOOFED SYNs (#3850). Each SYN is counted, answered or not, so a sender
#     that forges one rider's address can use up that rider's share. Neither
#     remedy is taken, on purpose. Counting only established connections
#     means counting on a packet after the SYN, and connlimit is built for
#     `-p tcp --syn`. (A reason once given here, that nf_conncount adds a
#     connection again when it sees it twice in one jiffy, did not reproduce
#     on kernel 6.12, where connlimit counts a connection on its first packet,
#     #3873. The decision stands on the SYN_RECV timing below, which the
#     review of #3872 confirmed.) A shorter conntrack
#     timeout for unanswered SYNs opens a hole instead: Caddy's kernel keeps a
#     half-open connection about a minute, and once the conntrack entry has
#     expired, the client's late ACK is taken up as a new, uncounted
#     connection that Caddy then accepts -- a way past the cap for any client,
#     not only a forger. What is left needs a network that lets its users
#     forge addresses, and denies one household while it lasts.
#
# The rules do not survive a reboot or a Docker restart on their own, so a
# oneshot unit, started after Docker and with it, puts them back, retrying
# until it works (#4157), after 30 s at first and every 5 min in the end, and
# this step reads them back from the kernel for both families.
CONN_CAP_SCRIPT=/usr/local/sbin/onyourleft-connection-cap
CONN_CAP_UNIT=onyourleft-connection-cap.service

# connection_cap_loaded: the cap heads DOCKER-USER for IPv4 and IPv6, as the
# checklist reads it (lib.sh).
connection_cap_loaded() {
  iptables -S DOCKER-USER 2> /dev/null | vps_connection_cap_ok 4 \
    && ip6tables -S DOCKER-USER 2> /dev/null | vps_connection_cap_ok 6
}

connection_cap() {
  local wrote=0
  put_file "${CONN_CAP_SCRIPT}" 0755 << EOF && wrote=1
#!/bin/sh
# Written by apps/instance/deploy/vps/bootstrap.sh (#3814, #3850): a per-source
# cap on concurrent connections to 80 and 443, at the head of Docker's
# DOCKER-USER chain: ${VPS_CONNECTION_CAP} from one IPv4 address; ${VPS_CONNECTION_CAP} from one IPv6 /64
# and ${VPS_CONNECTION_CAP_48} from one /48. Run by ${CONN_CAP_UNIT} after Docker starts.
# Logs no packet and no address.
set -uf
# cap <iptables|ip6tables> <its rules, as \`-S\` prints them, one a line>
cap() {
  ipt="\$1"
  want="\$2"
  n="\$((\$(printf '%s\n' "\${want}" | wc -l)))"
  have="\$("\${ipt}" -S DOCKER-USER)" || return 1
  # Unless they head it already, the wanted ones go in at the head, in order,
  # FIRST; only once the kernel shows them there does every other rule of
  # ours go (an older cap, one pushed down the chain, a copy), by its number,
  # from the bottom up so that no number moves. So the chain is never without a cap (#4157):
  # a step that fails leaves the old cap, or the new one, in place.
  # A head that is already the wanted rules is kept, with its counts, and
  # nothing is inserted (a retry after a failed delete adds nothing); and a
  # chain holding more than twice n rules of ours first loses every rule of
  # ours that is a word-for-word copy of one above it (#4274). That keeps one
  # of each distinct rule, the highest, so it never removes the only rule of
  # its kind (a working /48 rule while a new one cannot go in), and the rules
  # do not grow past the distinct ones plus 2n on repeated failures. The chain
  # is read back after the trim: a delete that reports success is not taken
  # on trust. The insert is skipped only when the first n rules are the wanted
  # ones, in order (#4298): under any other head, a RETURN not ours above some
  # rule of ours included, the cap goes in at the head, so the chain is capped
  # while the fault lasts, and the run still fails. A copy still there after
  # the trim with more than 3n rules of ours stops the run before it inserts
  # anything, and says so on stderr: so with deletes lost, inserts that never
  # read back, or another program putting its rule back at the head each run,
  # repeated runs stop adding rules of ours at 4n. The cost of that ceiling:
  # a chain already past 3n rules of ours, with copies, all below a rule not
  # ours, gets no cap at its head while deletes stay lost; the run fails each
  # time, and the first run whose deletes work trims and inserts in one go.
  if ! head_ok "\${have}"; then
    if [ "\$(ours "\${have}")" -gt "\$((2 * n))" ] && [ -n "\$(copies "\${have}")" ]; then
      echo "\${ipt}: DOCKER-USER holds \$(ours "\${have}") rules of the cap; removing their copies" >&2
      copies "\${have}" | sort -rn | while IFS= read -r num; do
        "\${ipt}" -D DOCKER-USER "\${num}" || exit 1
      done || return 1
      have="\$("\${ipt}" -S DOCKER-USER)" || return 1
      if [ -n "\$(copies "\${have}")" ] && [ "\$(ours "\${have}")" -gt "\$((3 * n))" ]; then
        echo "\${ipt}: DOCKER-USER still holds \$(ours "\${have}") rules of the cap after removing their copies; not inserting more" >&2
        return 1
      fi
    fi
    if ! head_ok "\${have}"; then
      i=1
      printf '%s\n' "\${want}" | sed -n 's/^-A DOCKER-USER //p' | while IFS= read -r rule; do
        # shellcheck disable=SC2086 # the rule's words, as iptables prints them
        "\${ipt}" -I DOCKER-USER "\${i}" \${rule} || exit 1
        i=\$((i + 1))
      done || return 1
      have="\$("\${ipt}" -S DOCKER-USER)" || return 1
      head_ok "\${have}" || return 1
    fi
  fi
  # Already the head of the chain, word for word, with no other copy: done.
  [ "\$(ours "\${have}")" -eq "\${n}" ] && return 0
  nums "\${have}" | awk -v n="\${n}" '\$1 > n' | sort -rn | while IFS= read -r num; do
    "\${ipt}" -D DOCKER-USER "\${num}" || exit 1
  done || return 1
  # The numbers came from one read of the chain: read it once more, and
  # succeed only when it holds exactly the wanted rules of ours.
  have="\$("\${ipt}" -S DOCKER-USER)" || return 1
  head_ok "\${have}" && [ "\$(ours "\${have}")" -eq "\${n}" ]
}
# head_ok <chain>: its first n rules are \${want}, word for word.
head_ok() {
  [ "\$(printf '%s\n' "\$1" | grep -- '^-A ' | sed -n "1,\${n}p")" = "\${want}" ]
}
# nums <chain>: the numbers of its rules that carry the cap's comment, in order.
nums() {
  printf '%s\n' "\$1" | grep -- '^-A ' \\
    | grep -nE -- '--comment ${VPS_CONNECTION_CAP_COMMENT}( |\$)' | cut -d: -f1
}
# copies <chain>: the numbers of its rules that carry the cap's comment and are
# a word-for-word copy of one such rule above them, in order.
copies() {
  printf '%s\n' "\$1" | grep -- '^-A ' \\
    | awk -v re='--comment ${VPS_CONNECTION_CAP_COMMENT}( |\$)' '\$0 ~ re && seen[\$0]++ { print NR }'
}
# ours <chain>: how many of its rules carry the cap's comment.
ours() {
  printf '%s\n' "\$1" | grep -cE -- '--comment ${VPS_CONNECTION_CAP_COMMENT}( |\$)'
}
# Both families, each whatever the other's outcome: one family's failure
# never leaves the other without its cap.
rc=0
cap iptables '$(vps_connection_cap_rules 4)' || rc=1
cap ip6tables '$(vps_connection_cap_rules 6)' || rc=1
exit "\${rc}"
EOF
  put_file "/etc/systemd/system/${CONN_CAP_UNIT}" 0644 << EOF && wrote=1
# Written by apps/instance/deploy/vps/bootstrap.sh (#3814).
[Unit]
Description=On Your Left: a per-source connection cap on 80 and 443
After=docker.service
Requires=docker.service
PartOf=docker.service
# Retried until it works, however long that takes (#4157): with no limit on
# starts, a failure is never left as the unit's final state.
StartLimitIntervalSec=0

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=${CONN_CAP_SCRIPT}
Restart=on-failure
RestartSec=30s
# Each retry waits longer, from 30 s up to 5 min (systemd 254 and later), and
# a run that hangs is ended after a minute and retried like a failure.
RestartSteps=4
RestartMaxDelaySec=5min
TimeoutStartSec=60s

[Install]
WantedBy=docker.service
EOF
  if [ "${wrote}" -eq 1 ]; then
    systemctl daemon-reload > /dev/null 2>&1 || stop "per-source connection cap" "systemctl daemon-reload failed"
  fi
  if [ "$(systemctl is-enabled "${CONN_CAP_UNIT}" 2> /dev/null)" != enabled ]; then
    systemctl enable "${CONN_CAP_UNIT}" > /dev/null 2>&1 || stop "per-source connection cap" "could not enable ${CONN_CAP_UNIT}"
    changed=1
  fi
  # A changed script, or a firewall without the cap (a reboot Docker beat
  # the unit to, a flush by hand): run it again.
  if [ "${wrote}" -eq 1 ] || ! connection_cap_loaded; then
    systemctl restart "${CONN_CAP_UNIT}" > /dev/null 2>&1 || stop "per-source connection cap" "${CONN_CAP_UNIT} failed"
    changed=1
  fi
  connection_cap_loaded || stop "per-source connection cap" "the cap is not in DOCKER-USER for both families"
  say_step "per-source connection cap on 80 and 443"
}

# --- 5. core dumps, swap, services -----------------------------------------

core_dumps() {
  local wrote=0
  put_file /etc/sysctl.d/99-onyourleft-no-core.conf 0644 << 'EOF' && wrote=1
# Written by apps/instance/deploy/vps/bootstrap.sh (#3728): no core dumps,
# which would put a process's memory (a request, a key) on disk.
kernel.core_pattern = |/bin/false
fs.suid_dumpable = 0
EOF
  put_file /etc/security/limits.d/99-onyourleft-no-core.conf 0644 << 'EOF'
# Written by apps/instance/deploy/vps/bootstrap.sh (#3728).
* hard core 0
EOF
  put_file /etc/systemd/coredump.conf.d/99-onyourleft.conf 0644 << 'EOF'
# Written by apps/instance/deploy/vps/bootstrap.sh (#3728).
[Coredump]
Storage=none
ProcessSizeMax=0
EOF
  # The live value too, not only the file: something that writes its own
  # pattern at boot (apport) would otherwise leave the file right and the
  # kernel wrong, and every later run would pass.
  if [ "${wrote}" -eq 1 ] || [ "$(sysctl -n kernel.core_pattern 2> /dev/null)" != '|/bin/false' ] \
    || [ "$(sysctl -n fs.suid_dumpable 2> /dev/null)" != 0 ]; then
    sysctl --system > /dev/null 2>&1 || stop "core dumps off" "sysctl --system failed"
    changed=1
  fi
  say_step "core dumps off"
}

swap() {
  local fstab
  if [ -n "$(swapon --show --noheadings 2> /dev/null)" ]; then
    swapoff -a > /dev/null 2>&1 || stop "swap off" "swapoff failed"
    changed=1
  fi
  # Comment out every swap line in fstab, so a reboot does not bring it back.
  if [ -f "${R}/etc/fstab" ] && grep -qE '^[^#[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+swap[[:space:]]' "${R}/etc/fstab"; then
    fstab="$(sed -E 's/^([^#[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+swap[[:space:]].*)$/# swap off, bootstrap.sh (#3728): \1/' "${R}/etc/fstab")"
    put_file /etc/fstab 0644 <<< "${fstab}"
  fi
  say_step "swap off"
}

services() {
  local unit
  for unit in ${UNNEEDED_UNITS}; do
    [ -n "$(systemctl list-unit-files --no-legend "${unit}" 2> /dev/null)" ] || continue
    case "$(systemctl is-enabled "${unit}" 2> /dev/null)" in
      enabled | enabled-runtime)
        systemctl disable --now "${unit}" > /dev/null 2>&1 || stop "unneeded services disabled" "could not disable ${unit}"
        changed=1
        ;;
    esac
  done
  say_step "unneeded services disabled"
}

# --- 6. the tailnet --------------------------------------------------------

# ipv6_off: the kernel lists no IPv6 address, not even loopback's. The list is
# read and not measured: a file under /proc/net has a size of 0 whatever it holds.
ipv6_off() { ! grep -q . "${R}/proc/net/if_inet6" 2> /dev/null; }

tailnet() {
  ensure_enabled tailscaled || stop "tailnet signed in" "tailscaled is not running"
  TS4="$(tailscale ip -4 2> /dev/null | head -n 1)"
  TS6="$(tailscale ip -6 2> /dev/null | head -n 1)"
  if [ -z "${TS4}" ] || ! vps_in_tailnet "${TS4}"; then
    printf 'bootstrap: sign the box in to the tailnet (sudo tailscale up --ssh=false), then run this again\n' >&2
    stop "tailnet signed in"
  fi
  if [ -n "${TS6}" ] && ! vps_in_tailnet "${TS6}"; then TS6=""; fi
  # With IPv6 off the box does not have that address, and `tailscale ip -6`
  # prints it all the same: it is the one the tailnet gave the box. sshd could
  # not answer there, and public 22 would never close.
  if ipv6_off; then TS6=""; fi
  say_step "tailnet signed in"
  # Tailscale SSH is off: SSH is OpenSSH, keys only, on the tailnet.
  if grep -qE '"RunSSH": *true' <<< "$(tailscale debug prefs 2> /dev/null)"; then
    tailscale set --ssh=false > /dev/null 2>&1 || stop "tailscale ssh off" "tailscale set failed"
    changed=1
  fi
  say_step "tailscale ssh off"
}

# --- 7. sshd ---------------------------------------------------------------

# sshd_remember: how the box runs sshd now, for sshd_put_back.
sshd_remember() {
  was_dropin="$(cat "${R}${SSHD_DROPIN}" 2> /dev/null)"
  was_unit_dropin="$(cat "${R}${SSHD_UNIT_DROPIN}" 2> /dev/null)"
  was_service="$(systemctl is-enabled ssh.service 2> /dev/null)"
  was_socket=0
  if [ "$(systemctl is-enabled ssh.socket 2> /dev/null)" = enabled ] \
    || [ "$(systemctl is-active ssh.socket 2> /dev/null)" = active ]; then
    was_socket=1
  fi
}

# put_file_back <path> <content>: the file as it was, gone if it was not there.
put_file_back() {
  if [ -n "$2" ]; then printf '%s\n' "$2" > "${R}$1"; else rm -f "${R}$1"; fi
}

# sshd_config <listen on the tailnet only: 0|1>: write the drop-in, and the
# service settings that let sshd bind a tailnet address at boot. True when
# sshd needs a restart.
sshd_config() {
  local tailnet_only="$1" restart=0 known kex
  # Only names this OpenSSH knows: sshd refuses to start on one it does not,
  # and Ubuntu 24.04's knows sntrup761x25519-sha512@openssh.com alone (#3902).
  # The client lists them: with no ssh client there is no list, which is not
  # an OpenSSH without a hybrid exchange (#3919).
  known="$(ssh -Q kex 2> /dev/null)" ||
    stop "sshd hardened" "the ssh client is not installed or could not list its key exchanges (ssh -Q kex): install openssh-client; nothing was changed"
  kex="$(vps_ssh_pq_kex <<< "${known}")" ||
    stop "sshd hardened" "this OpenSSH offers no hybrid post-quantum key exchange; nothing was changed"
  sshd_remember
  put_file "${SSHD_DROPIN}" 0644 < <(
    printf '# Written by apps/instance/deploy/vps/bootstrap.sh (#3728). Read first\n'
    printf '# (10-), so it wins over a cloud image'"'"'s own drop-in.\n'
    printf 'PasswordAuthentication no\n'
    printf 'KbdInteractiveAuthentication no\n'
    printf 'PermitRootLogin no\n'
    printf 'AllowUsers %s\n' "${OPS_USER}"
    # Hybrid post-quantum key exchange only (#3902): a session recorded today
    # cannot be read later by a quantum computer. A client needs OpenSSH 8.5
    # or later (docs/self-hosting/vps.md section 10).
    printf 'KexAlgorithms %s\n' "${kex}"
    if [ "${tailnet_only}" -eq 1 ]; then
      printf 'ListenAddress %s\n' "${TS4}"
      [ -z "${TS6}" ] || printf 'ListenAddress %s\n' "${TS6}"
    fi
  ) && restart=1
  if [ "${restart}" -eq 1 ]; then
    # sshd -t needs /run/sshd, which systemd removes while ssh.service is down.
    mkdir -p "${R}/run/sshd"
    if ! sshd -t > /dev/null 2>&1; then
      put_file_back "${SSHD_DROPIN}" "${was_dropin}"
      stop "sshd hardened" "sshd -t refused the new configuration; the old one is back"
    fi
  fi
  # sshd binds the tailnet address itself, so it waits for tailscaled and
  # retries until the address exists rather than giving up at boot.
  put_file "${SSHD_UNIT_DROPIN}" 0644 << 'EOF' && restart=1
# Written by apps/instance/deploy/vps/bootstrap.sh (#3728).
[Unit]
After=tailscaled.service
Wants=tailscaled.service
StartLimitIntervalSec=0

[Service]
Restart=always
RestartSec=5
RestartPreventExitStatus=
EOF
  # Ubuntu 24.04 starts sshd from ssh.socket, which listens on every address
  # whatever sshd_config says. sshd runs as a plain service instead.
  if [ "${was_socket}" -eq 1 ]; then
    systemctl disable --now ssh.socket > /dev/null 2>&1 || sshd_put_back "could not disable ssh.socket"
    changed=1
    restart=1
  fi
  if [ "${was_service}" != enabled ]; then
    systemctl enable ssh.service > /dev/null 2>&1 || sshd_put_back "could not enable ssh.service"
    changed=1
    restart=1
  fi
  [ "${restart}" -eq 1 ]
}

# sshd_listeners: the pid of every sshd that listens on port 22. An open
# session has an sshd process of its own, which listens on nothing.
sshd_listeners() {
  ss -Hltnp 'sport = :22' 2> /dev/null | grep -oE '"sshd",pid=[0-9]+' | sed 's/.*=//' | sort -u
}

# sshd_free_port: end every sshd that still listens on port 22, and no other
# process. True when none is left.
#
# ⚠️ systemd can lose the sshd it started (#5069, found on a stock Ubuntu 24.04
# image and reproduced in a VM). `systemctl enable ssh.service` adds the alias
# sshd.service, a name cloud-init.service orders itself before, so systemd
# already holds a unit of that name: not found, and dead. The reload merges the
# two, and one's state survives: on some boots always the dead one's, on others
# never. That much was measured. An inference, not read from systemd's source:
# its own hash order, fixed when it starts, decides which. When the dead one
# wins, ssh.service reads as inactive with its sshd still running, stopping it
# does nothing, and no new sshd can bind the port.
sshd_free_port() {
  local signal pid
  for signal in TERM KILL; do
    for pid in $(sshd_listeners); do kill -s "${signal}" "${pid}" 2> /dev/null; done
    for _ in $(seq 25); do
      [ -n "$(sshd_listeners)" ] || return 0
      sleep 0.2
    done
  done
  return 1
}

# sshd_addresses: the addresses to ask sshd at on port 22, one a line. When the
# drop-in names the tailnet's, those alone: an answer anywhere else does not
# prove the one way in that is left once public 22 closes. Otherwise every
# address that sshd reads from its whole configuration, because another file's
# ListenAddress can take it off loopback (#5090), with loopback for a wildcard.
# Loopback too when sshd -T says nothing. It needs /run/sshd, as sshd -t does.
# On a box with IPv6 off, sshd still lists the IPv6 wildcard and there is no
# ::1 to ask, so that one is left out when another address is there.
sshd_addresses() {
  local at
  at="$(sed -n 's/^ListenAddress //p' "${R}${SSHD_DROPIN}" 2> /dev/null)"
  if [ -z "${at}" ]; then
    mkdir -p "${R}/run/sshd"
    at="$(sshd -T 2> /dev/null | awk '
      tolower($1) == "listenaddress" && sub(/:22$/, "", $2) {
        gsub(/[][]/, "", $2)
        if ($2 == "0.0.0.0") $2 = "127.0.0.1"
        if ($2 == "::") $2 = "::1"
        print $2
      }')"
    if ipv6_off && grep -qvx '::1' <<< "${at}"; then at="$(grep -vx '::1' <<< "${at}")"; fi
  fi
  printf '%s\n' "${at:-127.0.0.1}"
}

# sshd_answers: sshd gives its host key at every one of sshd_addresses: an
# answer at one says nothing of another, which can be the one the owner logs in
# at. A key means a whole key exchange: an sshd that accepts a connection and
# drops it (#5069) gives none. A line that starts with # is no key: a newer
# ssh-keyscan prints sshd's greeting that way, on stdout. Each is asked ten
# times, because sshd turns some connections away while scanners hold many open.
# An sshd that accepts and then says nothing takes ssh-keyscan's 5 seconds a
# try, so no address is asked again once 30 seconds are over: nobody can log in
# meanwhile, and the run ignores Ctrl-C.
sshd_answers() {
  local at silent left began
  silent="$(sshd_addresses)"
  began="$(date +%s)"
  for _ in $(seq 10); do
    [ "$(($(date +%s) - began))" -lt 30 ] || return 1
    left=''
    for at in ${silent}; do
      grep -q '^[^#]' <<< "$(ssh-keyscan -T 5 "${at}" 2> /dev/null)" || left="${left} ${at}"
    done
    silent="${left}"
    [ -n "${silent}" ] || return 0
    sleep 1
  done
  return 1
}

# sshd_start <ssh.service|ssh.socket>: stop the sshd that listens, start this
# unit, and ask it for a host key. Open sessions stay: each lives in its own
# process, and stopping the unit ends only the one that listens.
sshd_start() {
  systemctl daemon-reload > /dev/null 2>&1
  systemctl stop ssh.service > /dev/null 2>&1
  sshd_free_port && systemctl start "$1" > /dev/null 2>&1 && sshd_answers
}

# sshd_put_back <why>: run sshd as this run found it, then FAIL and stop.
sshd_put_back() {
  local unit=ssh.service
  put_file_back "${SSHD_DROPIN}" "${was_dropin}"
  put_file_back "${SSHD_UNIT_DROPIN}" "${was_unit_dropin}"
  if [ "${was_service}" != enabled ]; then systemctl disable ssh.service > /dev/null 2>&1; fi
  if [ "${was_socket}" -eq 1 ]; then
    unit=ssh.socket
    systemctl enable ssh.socket > /dev/null 2>&1
  fi
  # A first run has no settings of an earlier one to fall back on. A port that
  # scanners keep busy can be the only reason it ends here (#5090).
  if [ -z "${was_dropin}" ]; then
    printf 'bootstrap: SSH is not hardened: this run took its new settings out again, and did not reach the firewall step. Run it again once a new SSH login works\n' >&2
  fi
  sshd_start "${unit}" && stop "sshd hardened" "$1; the previous arrangement is back, and sshd answers"
  printf 'bootstrap: sshd does not answer at every address it is set to listen on, so a new SSH login may not work. Keep this session open; without one, restart the box from the provider'"'"'s website, or log in at its console with the break-glass password\n' >&2
  stop "sshd hardened" "$1, and the previous arrangement does not answer at every address"
}

restart_sshd() {
  sshd_start ssh.service || sshd_put_back "sshd did not answer after the restart"
  changed=1
}

# sshd_converge <listen on the tailnet only: 0|1>: the configuration written,
# and an sshd that answers with it.
sshd_converge() {
  # From the moment ssh.socket goes off until sshd is proved, or put back,
  # nobody can log in, so a session that drops or a Ctrl-C does not end the run
  # here.
  trap '' HUP INT TERM
  # An sshd with the right files that answers nobody is restarted too.
  if sshd_config "$1" || ! sshd_answers; then restart_sshd; fi
  trap - HUP INT TERM
}

sshd_step() {
  local tailnet_only=1
  [ -n "$(window_state)" ] || tailnet_only=0
  sshd_converge "${tailnet_only}"
  say_step "sshd hardened"
}

# --- 8. ufw ----------------------------------------------------------------

ufw_added() { ufw show added 2> /dev/null | sed -n 's/^ufw //p'; }

# ufw_rule_key <rule>: what a rule in `ufw show added` form means, as
# `action direction interface from from-port to to-port proto`, whatever
# ufw's wording: a `comment '...'` is dropped, a short form (`allow 80/tcp`)
# and a long one (`allow proto tcp from any to any port 80`) give the same
# key. A rule in a form this does not know gives a key no kept rule has, so
# it is deleted -- unless it was the only way a kept rule was there, in which
# case ufw_converge stops before deleting anything.
#
# ⚠️ This replaced an exact text match (Fable review of #3764): a kept rule
# that ufw printed with a comment, or in another release's wording, was added
# again (ufw skipped it as existing), then deleted as unknown, and the run
# went on to close public 22 with no SSH rule left, printing PASS.
ufw_rule_key() {
  local action dir=in iface=- from=any sport=any to=any dport=any proto=any side=to
  local -a w
  read -r -a w <<< "${1%% comment *}"
  set -- "${w[@]}"
  action="${1:-}"
  case "${action}" in allow | deny | reject | limit) shift ;; *) printf '?%s' "${w[*]}" && return ;; esac
  case "${1:-}" in in | out) dir="$1" && shift ;; esac
  if [ "${1:-}" = on ] && [ "$#" -ge 2 ]; then iface="$2" && shift 2; fi
  if [ "$#" -eq 1 ]; then
    dport="${1%%/*}"
    [ "$1" = "${dport}" ] || proto="${1#*/}"
  else
    while [ "$#" -ge 2 ]; do
      case "$1" in
        from) from="$2" side=from ;;
        to) to="$2" side=to ;;
        port) if [ "${side}" = from ]; then sport="$2"; else dport="$2"; fi ;;
        proto) proto="$2" ;;
        *) printf '?%s' "${w[*]}" && return ;;
      esac
      shift 2
    done
    [ "$#" -eq 0 ] || { printf '?%s' "${w[*]}" && return; }
  fi
  printf '%s %s %s %s %s %s %s %s' "${action}" "${dir}" "${iface}" "${from}" "${sport}" "${to}" "${dport}" "${proto}"
}

# ufw_has <rule> <added rules>: true when one of the added rules means the
# same as the rule.
ufw_has() {
  local want have
  want="$(ufw_rule_key "$1")"
  while IFS= read -r have; do
    [ -n "${have}" ] && [ "$(ufw_rule_key "${have}")" = "${want}" ] && return 0
  done <<< "$2"
  return 1
}

# ufw_converge <rule...>: exactly these rules. Every wanted rule is added and
# READ BACK first; only when all of them are there is anything deleted, and
# a rule that means a wanted one is never deleted, however it is worded.
ufw_converge() {
  local rule have keep added
  for rule in "$@"; do
    if ! ufw_has "${rule}" "$(ufw_added)"; then
      # shellcheck disable=SC2086 # a rule is several words
      ufw ${rule} > /dev/null 2>&1 || stop "ufw" "could not add a rule"
      changed=1
    fi
  done
  added="$(ufw_added)"
  for rule in "$@"; do
    ufw_has "${rule}" "${added}" \
      || stop "ufw" "a rule this script keeps is not in ufw as it reads it; nothing deleted, public 22 left as it was"
  done
  while IFS= read -r have; do
    [ -n "${have}" ] || continue
    keep=0
    for rule in "$@"; do
      [ "$(ufw_rule_key "${have}")" = "$(ufw_rule_key "${rule}")" ] && keep=1
    done
    if [ "${keep}" -eq 0 ]; then
      # shellcheck disable=SC2086
      ufw --force delete ${have%% comment *} > /dev/null 2>&1 || stop "ufw" "could not delete a rule"
      changed=1
    fi
  done <<< "${added}"
}

# tailnet_ssh_active: ufw has the tailscale0 SSH rule loaded, both families,
# read back from `ufw status` rather than from what this script asked for.
tailnet_ssh_active() { ufw status verbose 2> /dev/null | vps_ufw_tailnet_ssh_active; }

ufw_step() {
  local rules=("${UFW_RULES[@]}")
  [ -n "$(window_state)" ] || rules+=("${UFW_WINDOW_RULE}")
  # Without IPV6=yes every rule below applies to IPv4 only, and IPv6 input
  # stays at accept.
  grep -qx 'IPV6=yes' "${R}/etc/default/ufw" 2> /dev/null \
    || stop "ufw" "IPv6 is off in /etc/default/ufw; set IPV6=yes and run this again"
  if ! grep -qx 'DEFAULT_INPUT_POLICY="DROP"' "${R}/etc/default/ufw" 2> /dev/null; then
    ufw default deny incoming > /dev/null 2>&1 || stop "ufw" "could not set the default"
    changed=1
  fi
  if ! grep -qx 'LOGLEVEL=off' "${R}/etc/ufw/ufw.conf" 2> /dev/null; then
    ufw logging off > /dev/null 2>&1 || stop "ufw" "could not turn logging off"
    changed=1
  fi
  # The rules go in BEFORE ufw is enabled, so the session running this keeps
  # its port 22 while the window is open.
  ufw_converge "${rules[@]}"
  if ! grep -qx 'ENABLED=yes' "${R}/etc/ufw/ufw.conf" 2> /dev/null; then
    ufw --force enable > /dev/null 2>&1 || stop "ufw" "could not enable it"
    changed=1
  fi
  # Once the window has closed, the tailscale0 rule is the only way in.
  if [ -n "$(window_state)" ] && ! tailnet_ssh_active; then
    printf 'bootstrap: ufw does not show SSH on tailscale0 loaded; use the provider'"'"'s console if the tailnet session drops\n' >&2
    stop "ufw" "the SSH rule on tailscale0 is not active in ufw status"
  fi
  say_step "ufw"
}

# --- 9. break-glass --------------------------------------------------------

break_glass_ok=0
break_glass() {
  # `passwd -S` says only whether a password is set (P), locked (L) or absent
  # (NP). The password itself is never read.
  if [ "$(passwd -S "${OPS_USER}" 2> /dev/null | awk '{ print $2 }')" = P ]; then
    break_glass_ok=1
    vps_pass "break-glass password set"
  else
    printf 'bootstrap: set the ops user'"'"'s password as docs/self-hosting/vps.md section 3.1, step 2 says, and keep it in the password manager\n' >&2
    vps_fail "break-glass password set"
  fi
}

sudo_password() {
  if vps_sudo_asks_password "${OPS_USER}"; then
    vps_pass "sudo asks the ops user for a password"
  else
    printf 'bootstrap: a sudoers rule gives the ops user root without a password, or no rule gives it at all: docs/self-hosting/vps.md section 3.1, step 2\n' >&2
    vps_fail "sudo asks the ops user for a password"
  fi
}

# --- 10 and 11. the bootstrap window ---------------------------------------

# sessions: one `NAME REMOTE_HOST` line per remote login session.
sessions() {
  local id show name remote host
  for id in $(loginctl list-sessions --no-legend 2> /dev/null | awk '{ print $1 }'); do
    show="$(loginctl show-session "${id}" 2> /dev/null)"
    name="$(sed -n 's/^Name=//p' <<< "${show}")"
    remote="$(sed -n 's/^Remote=//p' <<< "${show}")"
    host="$(sed -n 's/^RemoteHost=//p' <<< "${show}")"
    [ "${remote}" = yes ] && [ -n "${host}" ] && printf '%s %s\n' "${name}" "${host}"
  done
}

tailnet_login_proven() {
  local name host
  while read -r name host; do
    [ "${name}" = "${OPS_USER}" ] && vps_in_tailnet "${host}" && return 0
  done <<< "$(sessions)"
  return 1
}

outside_session_open() {
  local name host
  while read -r name host; do
    [ -n "${host}" ] && ! vps_in_tailnet "${host}" && return 0
  done <<< "$(sessions)"
  return 1
}

# outside_connection_open: a TCP connection to port 22 from a public address,
# whatever its state. A connection has no login session while sshd's login
# grace time runs (scanners knock on a new box's 22 all the time) or when it
# only forwards; sshd logs its address when it ends, so the purge waits.
outside_connection_open() {
  local state local_addr peer
  while read -r state _ _ local_addr peer _; do
    [ -n "${peer}" ] && [ "${state}" != LISTEN ] && [ "${local_addr##*:}" = 22 ] || continue
    peer="${peer%:*}"
    peer="${peer#[}"
    peer="${peer%]}"
    peer="${peer%%%*}"
    peer="${peer#::ffff:}"
    vps_public "${peer}" && return 0
  done <<< "$(ss -Htn 2> /dev/null)"
  return 1
}

# recover_state: a lost state file must not re-open public 22. sshd already
# on the tailnet and no public 22 rule in ufw is a closed window, so the
# state is written back as `closed` (and the purge runs again, harmlessly).
# It runs before the sshd step, which would otherwise put sshd back on every
# address.
recover_state() {
  [ -z "$(window_state)" ] || return 0
  grep -q '^ListenAddress ' "${R}${SSHD_DROPIN}" 2> /dev/null || return 0
  ufw_has "${UFW_WINDOW_RULE}" "$(ufw_added)" && return 0
  printf 'bootstrap: the window state was missing; sshd is on the tailnet only and public 22 is closed, so the window stays closed\n' >&2
  put_file "${STATE}" 0644 <<< closed
  changed=0
}

close_window() {
  local waited=0
  if ! tailnet_login_proven; then
    printf 'bootstrap: public port 22 stays open until you log in as the ops user over the tailnet; waiting up to %ss\n' \
      "${PROOF_WAIT_SECONDS}" >&2
    while ! tailnet_login_proven; do
      if [ "${waited}" -ge "${PROOF_WAIT_SECONDS}" ]; then
        stop "bootstrap window: tailnet login proven" "no login over the tailnet yet; public 22 stays open, run this again"
      fi
      sleep 5
      waited=$((waited + 5))
    done
  fi
  vps_pass "bootstrap window: tailnet login proven"
  # Proof that SSH will still be reachable once public 22 goes: ufw shows the
  # tailscale0 rule loaded. Checked before sshd moves, so a refusal leaves
  # sshd on every address and public 22 open.
  tailnet_ssh_active \
    || stop "bootstrap window: public 22 closed" "ufw status does not show SSH on tailscale0 loaded; public 22 stays open"
  sshd_converge 1
  ufw_converge "${UFW_RULES[@]}"
  put_file "${STATE}" 0644 <<< closed
  changed=0
  vps_pass "bootstrap window: public 22 closed, sshd on the tailnet only (changed)"
}

# The files sshd and login write a client's address into, rotated ones too.
login_files() {
  local f
  for f in "${R}"/var/log/auth.log "${R}"/var/log/auth.log.* "${R}"/var/log/wtmp* "${R}"/var/log/btmp* \
    "${R}"/var/log/lastlog; do
    [ -f "${f}" ] && printf '%s\n' "${f}"
  done
}

# login_files_leak: an address that is not the box's own is in one of them,
# read with the checklist's own grep (lib.sh).
login_files_leak() {
  local own f
  own="$(vps_own_addresses | sort -u | tr '\n' ' ')"
  while IFS= read -r f; do
    [ -n "${f}" ] || continue
    case "${f}" in
      *.gz) gzip -dc "${f}" 2> /dev/null ;;
      *) cat "${f}" ;;
    esac | vps_leaked "${own}" system && return 0
  done <<< "$(login_files)"
  return 1
}

purge_window() {
  local f since
  if outside_session_open; then
    printf 'bootstrap: log out of every session from outside the tailnet, then run this again over the tailnet\n' >&2
    stop "bootstrap window: logs purged" "a session from outside the tailnet is still open"
  fi
  if outside_connection_open; then
    printf 'bootstrap: a connection to port 22 from outside the tailnet is still open (it ends within sshd'"'"'s login grace time); run this again in a few minutes\n' >&2
    stop "bootstrap window: logs purged" "a connection from outside the tailnet is still open"
  fi
  [ -f "${R}/var/log/auth.log" ] && : > "${R}/var/log/auth.log"
  rm -f "${R}"/var/log/auth.log.[0-9]*
  for f in wtmp btmp lastlog; do
    [ -f "${R}/var/log/${f}" ] && : > "${R}/var/log/${f}"
    rm -f "${R}/var/log/${f}".[0-9]*
  done
  if ! journalctl --rotate > /dev/null 2>&1; then
    stop "bootstrap window: logs purged" "journalctl could not purge the journal"
  fi
  since="$(date +%s)"
  if ! journalctl --vacuum-time=1s > /dev/null 2>&1; then
    stop "bootstrap window: logs purged" "journalctl could not purge the journal"
  fi
  # Read back through the checklist's grep: the files, and the journal up to
  # the rotation (what follows it is new, and check.sh --inside reads that).
  # An archive vacuum-time had not yet aged out shows here; the state stays
  # `closed` and the next run purges again.
  if login_files_leak \
    || journalctl --no-pager -q -a -o short-iso --until "@${since}" 2> /dev/null \
    | vps_leaked "$(vps_own_addresses | sort -u | tr '\n' ' ')" system; then
    put_file "${STATE}" 0644 <<< closed
    changed=0
    stop "bootstrap window: logs purged" "an address is still there after the purge; run this again"
  fi
  put_file "${STATE}" 0644 <<< purged
  changed=0
  vps_pass "bootstrap window: logs purged (changed)"
}

window() {
  if [ -z "$(window_state)" ]; then
    if [ "${break_glass_ok}" -ne 1 ]; then
      stop "bootstrap window: public 22 closed" "no break-glass password yet; public 22 stays open"
    fi
    close_window
  fi
  # Purged once is not purged for good: an address sshd logged after the
  # purge (a connection that ended late) is purged by the next run.
  if [ "$(window_state)" != purged ] || login_files_leak; then purge_window; fi
  [ "$(window_state)" = purged ] && vps_pass "bootstrap window closed"
}

preflight
apt_repos
packages
unattended
docker_daemon
connection_cap
core_dumps
swap
services
tailnet
recover_state
sshd_step
ufw_step
break_glass
sudo_password
window

[ "${vps_failures}" -eq 0 ]
