#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for with-box-git.sh beside this file, and its cache (#3884).
#
# Each case copies the real with-box-git.sh, unchanged, into a fixture
# directory beside a pin file of the fixture's own, and runs it with fakes first
# on PATH: `apt-get` and `apt-cache` answer as a reachable archive, an
# unreachable one, or one whose index lists no git (what two required runs saw
# on #3880), and log every call; `dpkg` says amd64; `dpkg-deb -x` unpacks a tar
# file standing in for the .deb, whose one member is a `git` that prints its
# version; `sleep` returns at once. WITH_BOX_GIT_TEST_ROOT is a directory
# standing in for `/`, holding an empty Ubuntu archive keyring. `sha256sum`,
# `tar` and bash are real, so a tampered file has a different hash.
#
# The cases the issue names: a cache hit with a matching hash (archive up, and
# archive down), a cache hit with a tampered file (refused, both ways), and a
# miss with the archive down (fails closed, with the message it always had).
# Then the paths around them: a miss fills the cache, a pin the signed index
# contradicts fails, a newer archive version is used and not cached, and a
# download that is not the index's is refused. Last, the repository's own pin
# file is well formed.
#
# Run: bash scripts/with-box-git.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${HERE}/with-box-git.sh"
FETCH_FAILED="with-box-git: Ubuntu 24.04's git package could not be fetched from Ubuntu's archive"
PINNED='1:2.43.0-1ubuntu7.5'
NEWER='1:2.43.0-1ubuntu7.6'

pass=0
fail=0
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp}"' EXIT

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
not_ok() {
  fail=$((fail + 1))
  printf 'FAIL %s\n' "$1"
  [ -n "${2:-}" ] && printf '     %s\n' "$2"
  return 0
}

# --- Fixtures --------------------------------------------------------------------

bin="${tmp}/bin"
mkdir -p "${bin}" "${tmp}/root/usr/share/keyrings"
: > "${tmp}/root/usr/share/keyrings/ubuntu-archive-keyring.gpg"

# make_deb <file> <version line>: a tar standing in for a .deb.
make_deb() {
  local stage
  stage="$(mktemp -d "${tmp}/stage.XXXXXX")"
  mkdir -p "${stage}/usr/bin" "${stage}/usr/lib/git-core" "${stage}/usr/share/git-core/templates"
  printf '#!/bin/sh\nprintf "%%s\\n" "%s"\n' "$2" > "${stage}/usr/bin/git"
  chmod +x "${stage}/usr/bin/git"
  tar -cf "$1" -C "${stage}" usr
  rm -rf "${stage}"
}
sha() { sha256sum "$1" | cut -d ' ' -f 1; }

GOOD="${tmp}/good.deb"
make_deb "${GOOD}" 'git version 2.43.0'
TAMPERED="${tmp}/tampered.deb"
make_deb "${TAMPERED}" 'git version 2.43.0 '
GOOD_SHA="$(sha "${GOOD}")"
OTHER_SHA="$(printf '%064d' 7)"

cat > "${bin}/apt-get" << 'EOF'
#!/usr/bin/env bash
printf 'apt-get %s\n' "$*" >> "${FAKE_LOG}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    -q) shift ;;
    update)
      [ "${FAKE_ARCHIVE}" != down ] || {
        printf 'Err:1 http://archive.ubuntu.com/ubuntu noble InRelease\n'
        exit 100
      }
      printf 'Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\n'
      exit 0
      ;;
    download)
      [ "${!#}" = "git=${FAKE_VERSION}" ] || exit 100
      cp "${FAKE_DEB}" "git_${FAKE_VERSION//:/%3a}_amd64.deb"
      exit 0
      ;;
    *) exit 64 ;;
  esac
done
EOF
cat > "${bin}/apt-cache" << 'EOF'
#!/usr/bin/env bash
printf 'apt-cache %s\n' "$*" >> "${FAKE_LOG}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) shift 2 ;;
    madison)
      [ "${FAKE_ARCHIVE}" = up ] || exit 0
      printf '       git | %s | http://archive.ubuntu.com/ubuntu noble-updates/main amd64 Packages\n' "${FAKE_VERSION}"
      exit 0
      ;;
    show)
      [ "${FAKE_ARCHIVE}" = up ] && [ "$2" = "git=${FAKE_VERSION}" ] || exit 100
      printf 'Package: git\nVersion: %s\nSHA256: %s\n\n' "${FAKE_VERSION}" "${FAKE_INDEX_SHA}"
      exit 0
      ;;
    *) exit 64 ;;
  esac
done
EOF
cat > "${bin}/dpkg" << 'EOF'
#!/usr/bin/env bash
[ "$1" = --print-architecture ] && printf 'amd64\n'
EOF
cat > "${bin}/dpkg-deb" << 'EOF'
#!/usr/bin/env bash
[ "$1" = -x ] && mkdir -p "$3" && tar -xf "$2" -C "$3"
EOF
printf '#!/bin/sh\nexit 0\n' > "${bin}/sleep"
chmod +x "${bin}"/*

fixture="${tmp}/fixture"
mkdir -p "${fixture}"
cp "${SCRIPT}" "${fixture}/with-box-git.sh"
printf '# a fixture pin\nversion=%s\nsha256-amd64=%s\n' "${PINNED}" "${GOOD_SHA}" > "${fixture}/with-box-git.pin"

cache="${tmp}/cache"
CACHED="${cache}/git_${PINNED//:/%3a}_amd64.deb"
out="${tmp}/out"
err="${tmp}/err"
code=0

# reset: an empty cache, a reachable archive offering the pinned version.
reset() {
  rm -rf "${cache}"
  : > "${tmp}/log"
  FAKE_ARCHIVE=up
  FAKE_VERSION="${PINNED}"
  FAKE_INDEX_SHA="${GOOD_SHA}"
  FAKE_DEB="${GOOD}"
  CACHE_ENV="${cache}"
}
# cache_with <file>: the cache holds that file under the pinned version's name.
cache_with() {
  mkdir -p "${cache}"
  cp "$1" "${CACHED}"
}
# run <command...>: with-box-git.sh with the fakes and the current settings.
run() {
  code=0
  PATH="${bin}:${PATH}" FAKE_LOG="${tmp}/log" FAKE_ARCHIVE="${FAKE_ARCHIVE}" \
    FAKE_VERSION="${FAKE_VERSION}" FAKE_INDEX_SHA="${FAKE_INDEX_SHA}" FAKE_DEB="${FAKE_DEB}" \
    WITH_BOX_GIT_TEST_ROOT="${tmp}/root" WITH_BOX_GIT_CACHE="${CACHE_ENV}" \
    bash "${fixture}/with-box-git.sh" "$@" > "${out}" 2> "${err}" || code=$?
}
# The command every case runs: the git it finds, and where.
WHICH=(bash -c 'git --version; command -v git; printf "ran\n"')
ran_package_git() { grep -qx 'git version 2.43.0' "${out}" && grep -q '/root/usr/bin/git$' "${out}"; }
did_not_run() { ! grep -qx ran "${out}"; }
downloads() { grep -c '^apt-get .*download' "${tmp}/log"; }

# --- Cases -----------------------------------------------------------------------

reset
run
if [ "${code}" -eq 2 ] && grep -q '^usage: with-box-git.sh' "${err}"; then
  ok 'no command is a usage error'
else
  not_ok 'no command is a usage error' "exit ${code}"
fi

reset
CACHE_ENV=''
run bash -c 'exit 7'
if [ "${code}" -eq 7 ] && [ "$(downloads)" -eq 1 ] && [ ! -e "${cache}" ]; then
  ok 'no cache set: the archive package, and the command'"'"'s exit code'
else
  not_ok 'no cache set: the archive package, and the command'"'"'s exit code' "exit ${code}, $(downloads) downloads"
fi
# #3875: every apt call refuses an unsigned or downgraded repository itself,
# whatever the machine's own apt.conf.d says.
secure=' -o Acquire::AllowInsecureRepositories=false -o Acquire::AllowDowngradeToInsecureRepositories=false '
calls="$(grep -cE '^apt-(get|cache) ' "${tmp}/log")"
if [ "${calls}" -ge 3 ] && [ "$(grep -cF -- "${secure}" "${tmp}/log")" -eq "${calls}" ]; then
  ok 'every apt call refuses an insecure repository on its own command line'
else
  not_ok 'every apt call refuses an insecure repository on its own command line' "$(cat "${tmp}/log")"
fi

reset
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && [ "$(downloads)" -eq 1 ] &&
  [ -f "${CACHED}" ] && [ "$(sha "${CACHED}")" = "${GOOD_SHA}" ] &&
  [ "$(find "${cache}" -type f | wc -l)" -eq 1 ]; then
  ok 'a miss downloads the package, runs with it, and leaves it, alone, in the cache'
else
  not_ok 'a miss downloads the package, runs with it, and leaves it, alone, in the cache' "exit ${code}, $(downloads) downloads; $(cat "${err}")"
fi

reset
cache_with "${GOOD}"
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && [ "$(downloads)" -eq 0 ] &&
  grep -q 'cache.*signed index' "${err}"; then
  ok 'a hit with the index'"'"'s hash, archive up: no download, verified against the signed index'
else
  not_ok 'a hit with the index'"'"'s hash, archive up: no download, verified against the signed index' "exit ${code}, $(downloads) downloads; $(cat "${err}")"
fi

reset
cache_with "${GOOD}"
FAKE_ARCHIVE=down
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && [ "$(downloads)" -eq 0 ] &&
  grep -q 'cache.*pinned' "${err}"; then
  ok 'a hit with the pinned hash, archive down: runs, verified against the pin'
else
  not_ok 'a hit with the pinned hash, archive down: runs, verified against the pin' "exit ${code}; $(cat "${err}")"
fi

reset
cache_with "${GOOD}"
FAKE_ARCHIVE=nogit
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && [ "$(downloads)" -eq 0 ] &&
  grep -q 'cache.*pinned' "${err}"; then
  ok 'a hit with the pinned hash, an index listing no git (#3880): runs, verified against the pin'
else
  not_ok 'a hit with the pinned hash, an index listing no git (#3880): runs, verified against the pin' "exit ${code}; $(cat "${err}")"
fi

reset
cache_with "${TAMPERED}"
FAKE_ARCHIVE=down
run "${WHICH[@]}"
if [ "${code}" -eq 1 ] && did_not_run && grep -q 'refused the cached package' "${err}" &&
  grep -qxF "${FETCH_FAILED}" "${err}" && [ ! -e "${CACHED}" ]; then
  ok 'a hit with a tampered file, archive down: refused, deleted, and the run fails'
else
  not_ok 'a hit with a tampered file, archive down: refused, deleted, and the run fails' "exit ${code}; $(cat "${out}" "${err}")"
fi

reset
cache_with "${TAMPERED}"
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && grep -q 'refused the cached package' "${err}" &&
  [ "$(downloads)" -eq 1 ] && [ "$(sha "${CACHED}")" = "${GOOD_SHA}" ]; then
  ok 'a hit with a tampered file, archive up: refused, downloaded again, and the cache holds the good one'
else
  not_ok 'a hit with a tampered file, archive up: refused, downloaded again, and the cache holds the good one' "exit ${code}, $(downloads) downloads; $(cat "${out}" "${err}")"
fi

reset
FAKE_ARCHIVE=down
run "${WHICH[@]}"
if [ "${code}" -eq 1 ] && did_not_run && grep -qxF "${FETCH_FAILED}" "${err}" &&
  grep -q '^Err:1' "${err}" && [ ! -e "${cache}" ] &&
  [ "$(grep -c 'apt-get .*update' "${tmp}/log")" -eq 3 ]; then
  ok 'a miss, archive down: three tries, apt'"'"'s output and the old message, and the run fails'
else
  not_ok 'a miss, archive down: three tries, apt'"'"'s output and the old message, and the run fails' "exit ${code}; $(cat "${out}" "${err}")"
fi

reset
FAKE_INDEX_SHA="${OTHER_SHA}"
cache_with "${GOOD}"
run "${WHICH[@]}"
if [ "${code}" -eq 1 ] && did_not_run && grep -q 'pinned .* is not the one in the archive' "${err}"; then
  ok 'a pin the signed index contradicts fails the run'
else
  not_ok 'a pin the signed index contradicts fails the run' "exit ${code}; $(cat "${out}" "${err}")"
fi

reset
FAKE_VERSION="${NEWER}"
NEWER_DEB="${tmp}/newer.deb"
make_deb "${NEWER_DEB}" 'git version 2.43.0'
FAKE_DEB="${NEWER_DEB}"
FAKE_INDEX_SHA="$(sha "${NEWER_DEB}")"
cache_with "${GOOD}"
run "${WHICH[@]}"
if [ "${code}" -eq 0 ] && ran_package_git && [ "$(downloads)" -eq 1 ] &&
  grep -q "package ${NEWER}" "${err}" && grep -q 'newer than the pin' "${err}" &&
  [ "$(find "${cache}" -type f | wc -l)" -eq 1 ] && [ "$(sha "${CACHED}")" = "${GOOD_SHA}" ]; then
  ok 'a newer archive version is downloaded and used, says so, and is not cached'
else
  not_ok 'a newer archive version is downloaded and used, says so, and is not cached' "exit ${code}; $(cat "${err}")"
fi

reset
FAKE_DEB="${TAMPERED}"
run "${WHICH[@]}"
if [ "${code}" -eq 1 ] && did_not_run && grep -q 'download is not the one in the archive' "${err}" &&
  [ ! -e "${CACHED}" ]; then
  ok 'a download that is not the index'"'"'s is refused and not cached'
else
  not_ok 'a download that is not the index'"'"'s is refused and not cached' "exit ${code}; $(cat "${out}" "${err}")"
fi

# The repository's own pin: one version, one amd64 hash, nothing else.
pin="${HERE}/with-box-git.pin"
if [ "$(grep -cv '^#' "${pin}")" -eq 2 ] &&
  grep -Eq '^version=[0-9]+:[0-9][0-9A-Za-z.+~-]*-[0-9A-Za-z.+~]+$' "${pin}" &&
  grep -Eq '^sha256-amd64=[0-9a-f]{64}$' "${pin}"; then
  ok 'the repository'"'"'s pin is one version and one amd64 hash'
else
  not_ok 'the repository'"'"'s pin is one version and one amd64 hash' "$(grep -v '^#' "${pin}")"
fi

printf '\n%d passed, %d failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
