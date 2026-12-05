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
#      sudo. It never creates the user or touches a key.
#   2. The Docker and Tailscale apt repositories, each with its signing key
#      PINNED BY FINGERPRINT: the downloaded key's fingerprint is compared with
#      the constant below, and a mismatch stops the run with FAIL before the
#      key is installed. Nothing is piped into a shell, ever.
#   3. Packages, then unattended-upgrades for the Ubuntu security origin and
#      the Docker and Tailscale origins.
#   4. Docker's daemon.json: the `local` log driver with a max-size, IPv6 and
#      ip6tables on.
#   5. Core dumps and swap off; the unneeded services in UNNEEDED_UNITS off.
#   6. The tailnet: tailscaled running and signed in (`sudo tailscale up` is
#      the owner's step, because it prints a sign-in link), Tailscale SSH off.
#   7. sshd: keys only, no root, only the ops user; on the tailnet only once
#      the bootstrap window has closed.
#   8. ufw: deny incoming; allow 80/tcp and 443/tcp (no 443/udp: no HTTP/3 in
#      the beta); 22/tcp only on tailscale0; logging off.
#   9. The bootstrap window. Until a login over the tailnet is proven, public
#      port 22 stays open so the owner cannot be locked out. Once an ops-user
#      session from a tailnet address exists, this run closes public 22 and
#      puts sshd on the tailnet only. It waits up to
#      OYL_VPS_PROOF_WAIT_SECONDS (default 900) for that login, and leaves 22
#      open and FAILs if none comes.
#  10. At the end of the window, auth.log, the login records and the journal
#      are purged, so no address from the window stays on disk. It waits for
#      every session from outside the tailnet to end first, because sshd logs
#      the address again when such a session closes. Journal retention is
#      otherwise left at the distribution's setting.
#  11. Break-glass: checks that the ops user has a password (the owner sets it
#      at the provider's console and keeps it in the password manager). It
#      never reads, sets or prints it, and SSH password auth stays off.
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
UNNEEDED_UNITS="avahi-daemon.service avahi-daemon.socket cups.service cups-browsed.service ModemManager.service multipathd.service multipathd.socket rpcbind.service rpcbind.socket udisks2.service"

# The ufw rules the box keeps, in `ufw show added` form. Anything else is
# deleted. The window rule is added only while the window is open.
UFW_RULES=("allow 80/tcp" "allow 443/tcp" "allow in on tailscale0 to any port 22 proto tcp")
UFW_WINDOW_RULE="allow 22/tcp"

STATE="/var/lib/onyourleft/bootstrap-window"
SSHD_DROPIN="/etc/ssh/sshd_config.d/10-onyourleft.conf"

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

# put_file <path> <mode>: write stdin to the path only when it differs.
# True when it wrote.
put_file() {
  local dest="${R}$1" mode="$2" tmp
  tmp="$(mktemp)"
  cat > "${tmp}"
  if [ -f "${dest}" ] && cmp -s "${tmp}" "${dest}"; then
    rm -f "${tmp}"
    return 1
  fi
  mkdir -p "$(dirname "${dest}")"
  cat "${tmp}" > "${dest}"
  chmod "${mode}" "${dest}"
  rm -f "${tmp}"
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
  local entry home codename id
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
apt_repo() {
  local name="$1" url="$2" want="$3" keyring="$4" line="$5" tmp got
  tmp="$(mktemp)"
  if ! curl -fsSL --proto '=https' --tlsv1.2 "${url}" -o "${tmp}"; then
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
    DEBIAN_FRONTEND=noninteractive apt-get update -q > /dev/null || stop "packages" "apt-get update failed"
  fi
  if [ "${#missing[@]}" -gt 0 ]; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends "${missing[@]}" > /dev/null \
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

docker_daemon() {
  local wrote=0
  put_file /etc/docker/daemon.json 0644 << 'EOF' && wrote=1
{
  "log-driver": "local",
  "log-opts": { "max-size": "10m" },
  "ipv6": true,
  "ip6tables": true,
  "fixed-cidr-v6": "fd00:d0c::/64"
}
EOF
  ensure_enabled docker || stop "docker daemon.json" "could not start docker"
  if [ "${wrote}" -eq 1 ]; then
    systemctl restart docker > /dev/null 2>&1 || stop "docker daemon.json" "docker did not restart"
  fi
  say_step "docker daemon.json"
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
  if [ "${wrote}" -eq 1 ]; then
    sysctl --system > /dev/null 2>&1 || stop "core dumps off" "sysctl --system failed"
  fi
  say_step "core dumps off"
}

swap() {
  local fstab
  if [ -n "$(swapon --show --noheadings 2> /dev/null)" ]; then
    swapoff -a || stop "swap off" "swapoff failed"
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

tailnet() {
  ensure_enabled tailscaled || stop "tailnet signed in" "tailscaled is not running"
  TS4="$(tailscale ip -4 2> /dev/null | head -n 1)"
  TS6="$(tailscale ip -6 2> /dev/null | head -n 1)"
  if [ -z "${TS4}" ] || ! vps_in_tailnet "${TS4}"; then
    printf 'bootstrap: sign the box in to the tailnet (sudo tailscale up --ssh=false), then run this again\n' >&2
    stop "tailnet signed in"
  fi
  if [ -n "${TS6}" ] && ! vps_in_tailnet "${TS6}"; then TS6=""; fi
  say_step "tailnet signed in"
  # Tailscale SSH is off: SSH is OpenSSH, keys only, on the tailnet.
  if grep -qE '"RunSSH": *true' <<< "$(tailscale debug prefs 2> /dev/null)"; then
    tailscale set --ssh=false > /dev/null 2>&1 || stop "tailscale ssh off" "tailscale set failed"
    changed=1
  fi
  say_step "tailscale ssh off"
}

# --- 7. sshd ---------------------------------------------------------------

# sshd_config <listen on the tailnet only: 0|1>: write the drop-in, and the
# service settings that let sshd bind a tailnet address at boot. True when
# sshd needs a restart.
sshd_config() {
  local tailnet_only="$1" restart=0 before
  before="$(cat "${R}${SSHD_DROPIN}" 2> /dev/null)"
  put_file "${SSHD_DROPIN}" 0644 < <(
    printf '# Written by apps/instance/deploy/vps/bootstrap.sh (#3728). Read first\n'
    printf '# (10-), so it wins over a cloud image'"'"'s own drop-in.\n'
    printf 'PasswordAuthentication no\n'
    printf 'KbdInteractiveAuthentication no\n'
    printf 'PermitRootLogin no\n'
    printf 'AllowUsers %s\n' "${OPS_USER}"
    if [ "${tailnet_only}" -eq 1 ]; then
      printf 'ListenAddress %s\n' "${TS4}"
      [ -z "${TS6}" ] || printf 'ListenAddress %s\n' "${TS6}"
    fi
  ) && restart=1
  if [ "${restart}" -eq 1 ] && ! sshd -t > /dev/null 2>&1; then
    if [ -n "${before}" ]; then
      printf '%s\n' "${before}" > "${R}${SSHD_DROPIN}"
    else
      rm -f "${R}${SSHD_DROPIN}"
    fi
    stop "sshd hardened" "sshd -t refused the new configuration; the old one is back"
  fi
  # sshd binds the tailnet address itself, so it waits for tailscaled and
  # retries until the address exists rather than giving up at boot.
  put_file /etc/systemd/system/ssh.service.d/50-onyourleft.conf 0644 << 'EOF' && restart=1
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
  if [ "$(systemctl is-enabled ssh.socket 2> /dev/null)" = enabled ] \
    || [ "$(systemctl is-active ssh.socket 2> /dev/null)" = active ]; then
    systemctl disable --now ssh.socket > /dev/null 2>&1 || stop "sshd hardened" "could not disable ssh.socket"
    changed=1
    restart=1
  fi
  if [ "$(systemctl is-enabled ssh.service 2> /dev/null)" != enabled ]; then
    systemctl enable ssh.service > /dev/null 2>&1 || stop "sshd hardened" "could not enable ssh.service"
    changed=1
    restart=1
  fi
  [ "${restart}" -eq 1 ]
}

restart_sshd() {
  systemctl daemon-reload > /dev/null 2>&1
  # A restart keeps every open session: each lives in its own sshd process.
  systemctl restart ssh.service > /dev/null 2>&1 || stop "sshd hardened" "ssh.service did not restart"
}

sshd_step() {
  local tailnet_only=1
  [ -n "$(window_state)" ] || tailnet_only=0
  if sshd_config "${tailnet_only}"; then restart_sshd; fi
  say_step "sshd hardened"
}

# --- 8. ufw ----------------------------------------------------------------

ufw_added() { ufw show added 2> /dev/null | sed -n 's/^ufw //p'; }

# ufw_converge <rule...>: exactly these rules, in this order of adding.
ufw_converge() {
  local rule have keep
  for rule in "$@"; do
    if ! grep -qxF -- "${rule}" <<< "$(ufw_added)"; then
      # shellcheck disable=SC2086 # a rule is several words
      ufw ${rule} > /dev/null 2>&1 || stop "ufw" "could not add a rule"
      changed=1
    fi
  done
  while IFS= read -r have; do
    [ -n "${have}" ] || continue
    keep=0
    for rule in "$@"; do [ "${have}" = "${rule}" ] && keep=1; done
    if [ "${keep}" -eq 0 ]; then
      # shellcheck disable=SC2086
      ufw --force delete ${have} > /dev/null 2>&1 || stop "ufw" "could not delete a rule"
      changed=1
    fi
  done <<< "$(ufw_added)"
}

ufw_step() {
  local rules=("${UFW_RULES[@]}")
  [ -n "$(window_state)" ] || rules+=("${UFW_WINDOW_RULE}")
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
  say_step "ufw"
}

# --- 9 and 10. the bootstrap window ----------------------------------------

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
  if sshd_config 1; then restart_sshd; fi
  ufw_converge "${UFW_RULES[@]}"
  put_file "${STATE}" 0644 <<< closed
  changed=0
  vps_pass "bootstrap window: public 22 closed, sshd on the tailnet only (changed)"
}

purge_window() {
  local f
  if outside_session_open; then
    printf 'bootstrap: log out of every session from outside the tailnet, then run this again over the tailnet\n' >&2
    stop "bootstrap window: logs purged" "a session from outside the tailnet is still open"
  fi
  [ -f "${R}/var/log/auth.log" ] && : > "${R}/var/log/auth.log"
  rm -f "${R}"/var/log/auth.log.[0-9]*
  for f in wtmp btmp lastlog; do
    [ -f "${R}/var/log/${f}" ] && : > "${R}/var/log/${f}"
    rm -f "${R}/var/log/${f}".[0-9]*
  done
  if ! journalctl --rotate > /dev/null 2>&1 || ! journalctl --vacuum-time=1s > /dev/null 2>&1; then
    stop "bootstrap window: logs purged" "journalctl could not purge the journal"
  fi
  put_file "${STATE}" 0644 <<< purged
  changed=0
  vps_pass "bootstrap window: logs purged (changed)"
}

window() {
  [ -n "$(window_state)" ] || close_window
  [ "$(window_state)" = purged ] || purge_window
  [ "$(window_state)" = purged ] && vps_pass "bootstrap window closed"
}

# --- 11. break-glass -------------------------------------------------------

break_glass() {
  # `passwd -S` says only whether a password is set (P), locked (L) or absent
  # (NP). The password itself is never read.
  if [ "$(passwd -S "${OPS_USER}" 2> /dev/null | awk '{ print $2 }')" = P ]; then
    vps_pass "break-glass password set"
  else
    printf 'bootstrap: set the ops user'"'"'s password at the provider'"'"'s console and keep it in the password manager\n' >&2
    vps_fail "break-glass password set"
  fi
}

preflight
apt_repos
packages
unattended
docker_daemon
core_dumps
swap
services
tailnet
sshd_step
ufw_step
window
break_glass

[ "${vps_failures}" -eq 0 ]
