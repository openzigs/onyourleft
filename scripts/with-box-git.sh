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
# newer git and failed every deploy on 2.43. So the `vps` shard runs the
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
# The cache (#3884). With WITH_BOX_GIT_CACHE naming a directory (CI's `vps`
# shard restores one with `actions/cache`, keyed on with-box-git.pin), the
# package of the version with-box-git.pin pins is kept there, and a run that
# finds it there downloads nothing. A cached file is never trusted unverified:
#   - archive reachable: its SHA-256 must be the one the archive's signed
#     `Packages` index states for that version, as apt checked the index;
#   - archive unreachable, or its index listing no git (what two required
#     runs on #3880 saw): its SHA-256 must be the one with-box-git.pin pins.
# A file that fails is refused and deleted. With the archive reachable the
# package is then downloaded again; with it unreachable, and with no cached
# file, the run fails closed with the message it always had. A pin the signed
# index contradicts fails the run, so a wrong pin is red in the pull request
# that makes it. Only the pinned version is ever cached: a newer one in the
# archive is used, said as a `::warning::` annotation, and not kept, since
# nothing could check it with the archive down. An OLDER one (#3879: only the
# `noble` release pocket readable) cannot vouch for the pin either, so the
# cached package is taken first there too, verified against the pin; with no
# verified cached package the older one is used, said as a `::warning::`
# annotation (#4188), and not kept.
#
# WITH_BOX_GIT_TEST_ROOT is for the suite (with-box-git.test.sh) and empty
# everywhere else: a directory standing in for `/`, where it finds the keyring.
#
# Needs an Ubuntu with apt and dpkg. Run as CI does:
#   bash scripts/with-box-git.sh bash apps/instance/deploy/vps/deploy.test.sh

set -euo pipefail

[ "$#" -gt 0 ] || {
  printf 'usage: with-box-git.sh <command...>\n' >&2
  exit 2
}
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
keyring="${WITH_BOX_GIT_TEST_ROOT:-}/usr/share/keyrings/ubuntu-archive-keyring.gpg"
command -v apt-get > /dev/null && command -v dpkg-deb > /dev/null && command -v sha256sum > /dev/null &&
  [ -f "${keyring}" ] || {
  printf 'with-box-git: needs Ubuntu: apt, dpkg, sha256sum and %s\n' "${keyring}" >&2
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
# The two Acquire options (#3875): an unsigned repository, or one that has
# lost its signature, is refused on this command line, whatever the machine's
# own apt.conf.d says, so the signature rule does not depend on the machine.
apt=(-o "Dir::Etc::SourceList=${work}/sources.list" -o "Dir::Etc::SourceParts=${work}/parts"
  -o "Dir::State::Lists=${work}/lists" -o "Dir::Cache=${work}/cache" -o Debug::NoLocking=1
  -o APT::Sandbox::User=root -o "APT::Architecture=${arch}" -o "APT::Architectures::=${arch}"
  -o Acquire::AllowInsecureRepositories=false -o Acquire::AllowDowngradeToInsecureRepositories=false)

# The pin, read and never sourced. A value not in its expected form is no pin:
# then nothing is cached, and an unreachable archive fails the run.
pinned_version=''
pinned_sha256=''
while IFS='=' read -r name value; do
  case "${name}" in
    version) [[ "${value}" =~ ^[0-9]+:[0-9A-Za-z.+~-]+$ ]] && pinned_version="${value}" ;;
    "sha256-${arch}") [[ "${value}" =~ ^[0-9a-f]{64}$ ]] && pinned_sha256="${value}" ;;
  esac
done < "${here}/with-box-git.pin"
cached=''
if [ -n "${WITH_BOX_GIT_CACHE:-}" ] && [ -n "${pinned_version}" ] && [ -n "${pinned_sha256}" ]; then
  cached="${WITH_BOX_GIT_CACHE}/git_${pinned_version//:/%3a}_${arch}.deb"
fi

sha256_of() { sha256sum "$1" | cut -d ' ' -f 1; }

# index: the package list, then the version of git it offers and that
# version's SHA-256 as the signed index states it.
version=''
index_sha256=''
index() {
  apt-get "${apt[@]}" update -q &&
    version="$(apt-cache "${apt[@]}" madison git | awk -F ' [|] ' '{ print $2; exit }')" &&
    [ -n "${version}" ] &&
    index_sha256="$(apt-cache "${apt[@]}" show "git=${version}" | awk '/^SHA256: / { print $2; exit }')" &&
    [[ "${index_sha256}" =~ ^[0-9a-f]{64}$ ]]
}
download() {
  rm -f "${work}"/download/*.deb
  (cd "${work}/download" && apt-get "${apt[@]}" download -q "git=${version}")
}
# Each is tried up to three times, since a mirror that is briefly unreachable
# is not a failed suite; apt's output of the last attempt is kept.
# pause <attempt>: true after a failed attempt that is not the last.
pause() {
  [ "$1" -lt 3 ] && sleep $(($1 * 10))
}
index_read() {
  local attempt
  for attempt in 1 2 3; do
    index > "${work}/apt.log" 2>&1 && return 0
    pause "${attempt}" || return 1
  done
  return 1
}
downloaded() {
  local attempt
  for attempt in 1 2 3; do
    download > "${work}/apt.log" 2>&1 && return 0
    pause "${attempt}" || return 1
  done
  return 1
}
fetch_failed() {
  cat "${work}/apt.log" >&2
  printf 'with-box-git: Ubuntu 24.04'"'"'s git package could not be fetched from Ubuntu'"'"'s archive\n' >&2
  exit 1
}
refuse_cached() {
  printf 'with-box-git: refused the cached package: it is not the one %s\n' "$1" >&2
  rm -f "${cached}"
}

deb=''
source='the archive'
reachable=''
index_read && reachable=yes
# #3879: an index whose newest git is OLDER than the pin -- only the `noble`
# release pocket readable, say -- cannot vouch for the pinned package, and its
# older git is not the box's. Then the cache, verified against the pin, comes
# first, as it does with the archive down; dpkg orders the two versions.
older=''
if [ -n "${reachable}" ] && [ -n "${pinned_version}" ] && [ "${version}" != "${pinned_version}" ] &&
  dpkg --compare-versions "${version}" lt "${pinned_version}"; then
  older="${version}"
fi
if [ -n "${older}" ] && [ -n "${cached}" ] && [ -f "${cached}" ]; then
  if [ "$(sha256_of "${cached}")" = "${pinned_sha256}" ]; then
    deb="${cached}"
    version="${pinned_version}"
    source="the cache, verified against the pinned hash: the archive offers only the older ${older}"
  else
    refuse_cached 'with-box-git.pin pins'
  fi
fi
if [ -n "${deb}" ]; then
  : # the cached package, verified against the pin just above
elif [ -n "${reachable}" ]; then
  if [ "${version}" = "${pinned_version}" ] && [ -n "${pinned_sha256}" ] && [ "${index_sha256}" != "${pinned_sha256}" ]; then
    printf 'with-box-git: the hash with-box-git.pin pinned for %s is not the one in the archive'"'"'s signed index\n' "${version}" >&2
    exit 1
  fi
  if [ -n "${cached}" ] && [ "${version}" = "${pinned_version}" ] && [ -f "${cached}" ]; then
    if [ "$(sha256_of "${cached}")" = "${index_sha256}" ]; then
      deb="${cached}"
      source='the cache, verified against the archive'"'"'s signed index'
    else
      refuse_cached 'in the archive'"'"'s signed index'
    fi
  fi
  if [ -z "${deb}" ]; then
    downloaded || fetch_failed
    deb="$(find "${work}/download" -name 'git_*.deb' -print -quit)"
    [ -n "${deb}" ] && [ "$(sha256_of "${deb}")" = "${index_sha256}" ] || {
      printf 'with-box-git: the download is not the one in the archive'"'"'s signed index\n' >&2
      exit 1
    }
    if [ -n "${cached}" ] && [ "${version}" = "${pinned_version}" ]; then
      # Written beside, then renamed: a concurrent run never reads half a file.
      { mkdir -p "${WITH_BOX_GIT_CACHE}" && cp "${deb}" "${cached}.$$" && mv -f "${cached}.$$" "${cached}"; } ||
        printf 'with-box-git: could not write the cache; carrying on without it\n' >&2
    fi
  fi
  # A stale pin (#3879), and a git older than the pin (#4188), are each a
  # `::warning::` annotation: a stderr line in a green job is read by nobody.
  # run-concurrently.sh lets it through.
  if [ -n "${older}" ]; then
    printf '::warning::with-box-git: the archive offers only git %s, older than the pin %s, and no verified cached package: using it, not cached\n' "${version}" "${pinned_version}" >&2
  elif [ "${version}" != "${pinned_version}" ]; then
    printf '::warning::with-box-git: the archive'"'"'s git %s is newer than the pin %s, so it is not cached: update scripts/with-box-git.pin\n' "${version}" "${pinned_version:-(none)}" >&2
  fi
elif [ -n "${cached}" ] && [ -f "${cached}" ]; then
  if [ "$(sha256_of "${cached}")" = "${pinned_sha256}" ]; then
    deb="${cached}"
    version="${pinned_version}"
    source='the cache, verified against the pinned hash: the archive could not be read'
  else
    refuse_cached 'with-box-git.pin pins'
    fetch_failed
  fi
else
  fetch_failed
fi
dpkg-deb -x "${deb}" "${work}/root"

export PATH="${work}/root/usr/bin:${PATH}"
export GIT_EXEC_PATH="${work}/root/usr/lib/git-core"
export GIT_TEMPLATE_DIR="${work}/root/usr/share/git-core/templates"
upstream="${version#*:}"
upstream="${upstream%%-*}"
[ "$(command -v git)" = "${work}/root/usr/bin/git" ] && [ "$(git --version)" = "git version ${upstream}" ] || {
  printf 'with-box-git: the unpacked git is not the archive'"'"'s %s\n' "${upstream}" >&2
  exit 1
}
printf 'with-box-git: %s (Ubuntu 24.04'"'"'s package %s, from %s)\n' "$(git --version)" "${version}" "${source}" >&2

set +e
"$@"
status=$?
exit "${status}"
