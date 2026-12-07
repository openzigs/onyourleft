#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# with-box-git.sh <command...> -- runs the command with Ubuntu 24.04's own git
# first on PATH (#3871).
#
# The hosted box is Ubuntu 24.04 (docs/self-hosting/vps.md), and its git is
# that release's package, 2.43. Every developer's machine and CI's runner have
# a newer one (`ubuntu-latest` is a later Ubuntu, and its image adds git from a
# PPA): on #3871 a `git checkout --end-of-options` passed every suite on a
# newer git and failed every deploy on 2.43. So the `checks` shard runs the
# vps deploy and release suites through this as well.
#
# It asks Ubuntu's own archive for the noble (24.04) git package, through an
# apt configuration of its own in a work directory -- noble, noble-updates
# and noble-security, signed by the system's Ubuntu archive keyring, which apt
# checks -- so it needs no root and changes nothing on the machine. It unpacks
# the package and points PATH, GIT_EXEC_PATH and GIT_TEMPLATE_DIR at it, and
# refuses a git that does not report the archive's version. The binary runs on
# a later Ubuntu as well: it needs only libc, zlib and pcre2, and the suites
# clone over the file system. gpg, flock and bash stay the host's. A container
# of 24.04 itself would come from Docker Hub, which the required job never
# asks (docs/agents/ci.md section 4c, #1231).
#
# Needs an Ubuntu with apt and dpkg. Run as CI does:
#   bash scripts/with-box-git.sh bash apps/instance/deploy/vps/deploy.test.sh

set -euo pipefail

[ "$#" -gt 0 ] || {
  printf 'usage: with-box-git.sh <command...>\n' >&2
  exit 2
}
keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg
command -v apt-get > /dev/null && command -v dpkg-deb > /dev/null && [ -f "${keyring}" ] || {
  printf 'with-box-git: needs Ubuntu: apt, dpkg and %s\n' "${keyring}" >&2
  exit 1
}

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
arch="$(dpkg --print-architecture)"
case "${arch}" in
  amd64 | i386) mirror=http://archive.ubuntu.com/ubuntu ;;
  *) mirror=http://ports.ubuntu.com/ubuntu-ports ;;
esac
mkdir -p "${work}/lists/partial" "${work}/cache/archives/partial" "${work}/parts" "${work}/download"
for pocket in noble noble-updates noble-security; do
  printf 'deb [signed-by=%s] %s %s main\n' "${keyring}" "${mirror}" "${pocket}"
done > "${work}/sources.list"
apt=(-o "Dir::Etc::SourceList=${work}/sources.list" -o "Dir::Etc::SourceParts=${work}/parts"
  -o "Dir::State::Lists=${work}/lists" -o "Dir::Cache=${work}/cache" -o Debug::NoLocking=1
  -o APT::Sandbox::User=root -o "APT::Architecture=${arch}" -o "APT::Architectures::=${arch}")

# fetch: the package list, then the package, up to three times: a mirror
# that is briefly unreachable is not a failed suite. apt's own output is
# printed when the last attempt fails.
fetch() {
  apt-get "${apt[@]}" update -q &&
    version="$(apt-cache "${apt[@]}" madison git | awk -F ' [|] ' '{ print $2; exit }')" &&
    [ -n "${version}" ] &&
    (cd "${work}/download" && apt-get "${apt[@]}" download -q "git=${version}")
}
version=''
for attempt in 1 2 3; do
  fetch > "${work}/apt.log" 2>&1 && break
  if [ "${attempt}" -eq 3 ]; then
    cat "${work}/apt.log" >&2
    printf 'with-box-git: Ubuntu 24.04'"'"'s git package could not be fetched from Ubuntu'"'"'s archive\n' >&2
    exit 1
  fi
  sleep $((attempt * 10))
done
dpkg-deb -x "${work}"/download/git_*.deb "${work}/root"

export PATH="${work}/root/usr/bin:${PATH}"
export GIT_EXEC_PATH="${work}/root/usr/lib/git-core"
export GIT_TEMPLATE_DIR="${work}/root/usr/share/git-core/templates"
upstream="${version#*:}"
upstream="${upstream%%-*}"
[ "$(command -v git)" = "${work}/root/usr/bin/git" ] && [ "$(git --version)" = "git version ${upstream}" ] || {
  printf 'with-box-git: the unpacked git is not the archive'"'"'s %s\n' "${upstream}" >&2
  exit 1
}
printf 'with-box-git: %s (Ubuntu 24.04'"'"'s package %s)\n' "$(git --version)" "${version}" >&2

set +e
"$@"
status=$?
exit "${status}"
