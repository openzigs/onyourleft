#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# with-box-git.sh <command...> -- runs the command with Ubuntu 24.04's own git
# first on PATH (#3871).
#
# The hosted box is Ubuntu 24.04 (docs/self-hosting/vps.md), and its git is
# the release's package, 2.43. CI's runner is Ubuntu 24.04 too, but its image
# installs a newer git from a PPA, and so does every developer's machine: on
# #3871 a `git checkout --end-of-options` passed every suite on a newer git and
# failed every deploy on 2.43. So the `checks` shard runs the vps deploy and
# release suites through this as well. gpg, flock and bash are the runner's
# own, which are Ubuntu 24.04's packages already.
#
# It takes the git package from Ubuntu's own archive (the noble, -updates or
# -security pocket, never a PPA), as the box's `apt` does, with apt checking
# the archive's signature; unpacks it into a work directory; and points PATH,
# GIT_EXEC_PATH and GIT_TEMPLATE_DIR at it. Nothing is installed. It refuses to
# run anywhere but Ubuntu 24.04, and refuses a git that does not report the
# archive's version.
#
# Needs apt (and sudo when not root). Run as CI does:
#   bash scripts/with-box-git.sh bash apps/instance/deploy/vps/deploy.test.sh

set -euo pipefail

[ "$#" -gt 0 ] || {
  printf 'usage: with-box-git.sh <command...>\n' >&2
  exit 2
}
# shellcheck disable=SC1091 # the running system's, not this repository's
. /etc/os-release
[ "${VERSION_CODENAME:-}" = noble ] || {
  printf 'with-box-git: needs Ubuntu 24.04 (noble), the box'"'"'s release; this is %s\n' "${PRETTY_NAME:-not Ubuntu}" >&2
  exit 1
}

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
sudo=''
[ "$(id -u)" -eq 0 ] || sudo=sudo

${sudo} apt-get update -qq > /dev/null
# The newest version Ubuntu's own archive has, whatever a PPA offers above it.
version="$(apt-cache madison git |
  awk -F ' [|] ' '$3 !~ /launchpad/ && $3 ~ / noble(-updates|-security)?\// { print $2; exit }')"
[ -n "${version}" ] || {
  printf 'with-box-git: Ubuntu'"'"'s archive offers no git for noble\n' >&2
  exit 1
}
(cd "${work}" && apt-get download -qq "git=${version}" > /dev/null)
dpkg-deb -x "${work}"/git_*.deb "${work}/root"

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
