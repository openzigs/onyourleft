#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# oyl-release.sh -- the owner's one-command release, run on the owner's OWN
# computer (#3849, epic #3507). It signs the tag, pushes it, and runs deploy.sh
# on the box over the tailnet:
#
#   bash apps/instance/deploy/vps/oyl-release.sh <version>      # e.g. v0.10.0
#   bash apps/instance/deploy/vps/oyl-release.sh --rollback     # deploy.sh --rollback
#   ... --interrupt-rides                                       # with either: handed to deploy.sh
#
# docs/self-hosting/vps.md section 6.4 sets up the `oyl-release` alias for it.
#
# No workflow calls it and none may (deploy.test.sh refuses `oyl-release` in
# .github/workflows/): it needs the owner's release key, which asks for its
# passphrase, and the owner's own SSH key. Nothing runs without the owner.
#
# The box: OYL_VPS_SSH_HOST names a `Host` alias in the owner's own SSH
# configuration, which says the address, the user and the key. It is never in
# the repository, and nothing in this file or its tests names a host, address,
# tailnet name or key. OYL_VPS_CLONE is the path of the box's clone of the
# repository, relative to the login directory or absolute (default:
# onyourleft, what `git clone` makes).
#
# A release, in order. Each step prints one PASS or FAIL line, and the first
# FAIL stops it with a non-zero exit. Nothing is pushed, and nothing runs on
# the box, before steps 1 and 2 have passed.
#
#   1. Refuses unless OYL_VPS_SSH_HOST is set, the version is v<major>.<minor>.<patch>
#      (with an optional -suffix), the clone this script is in has no changes to
#      tracked files, is on `main`, and is level with origin's `main` (fetched
#      now: not behind it and not ahead of it), and no tag of that name exists
#      here or on origin.
#   2. Makes the SIGNED annotated tag on that commit with the release key
#      whose fingerprint is pinned in release-key-fingerprint.txt beside this
#      file (`git tag -u <fingerprint>`; gpg asks for the passphrase), then
#      verifies it as deploy.sh does: a good signature, made by the pinned key
#      and no other, on a tag object carrying the requested name, pointing at
#      the commit checked out. A tag that fails is deleted here and never pushed.
#   3. Pushes that one tag to origin, and nothing else.
#   4. Runs `deploy.sh <version>` in the box's clone over SSH, streaming its
#      PASS/FAIL lines, and exits with deploy.sh's exit code (255 is ssh's own:
#      the box was not reached).
#
# --rollback runs `deploy.sh --rollback` on the box the same way, and nothing
# else: no tag and no check of this clone, because a rollback cannot wait.
# --interrupt-rides is passed to deploy.sh only when it is typed here.
#
# ⚠️ Plain bash 3.2: the owner's computer may be a Mac. No `${x,,}`, no
# associative arrays, no `mapfile`, no empty arrays under `set -u`.
#
# Prints PASS/FAIL lines on stdout and nothing else there, as deploy.sh does:
# no tag, commit, fingerprint, host or path. What git, gpg and ssh say goes to
# stderr, on the owner's own terminal, so a refused push or signature says why.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANCHOR="${HERE}/release-key-fingerprint.txt"
ROOT=''

pass() { printf 'PASS %s\n' "$1"; }
stop() {
  printf 'FAIL %s\n' "$1"
  exit 1
}

usage() {
  printf 'usage: oyl-release.sh <version> [--interrupt-rides]\n       oyl-release.sh --rollback [--interrupt-rides]\n' >&2
  exit 2
}

# --- kept identical to deploy.sh's (oyl-release.test.sh compares them) --------

# pinned_fingerprint: the one fingerprint in the anchor file, upper case with
# no spaces, or nothing when the file has none or more than one.
pinned_fingerprint() {
  local lines
  [ -f "${ANCHOR}" ] || return 1
  lines="$(sed -e 's/#.*//' -e 's/[[:space:]]//g' "${ANCHOR}" | grep -v '^$' | tr 'a-f' 'A-F')"
  [ "$(grep -c . <<< "${lines}")" -eq 1 ] || return 1
  [[ "${lines}" =~ ^([0-9A-F]{40}|[0-9A-F]{64})$ ]] || return 1
  printf '%s' "${lines}"
}

# signed_by_pinned <status>: true when gpg's status lines say the signature is
# good and every key that made it is the pinned one. VALIDSIG's last field is
# the PRIMARY key's fingerprint (a subkey may sign); without it, the signing
# key's own.
signed_by_pinned() {
  local status="$1" pinned="$2" line fields primary seen=''
  grep -q '^\[GNUPG:\] GOODSIG ' <<< "${status}" || return 1
  if grep -qE '^\[GNUPG:\] (BADSIG|ERRSIG|EXPSIG|EXPKEYSIG|REVKEYSIG) ' <<< "${status}"; then
    return 1
  fi
  while IFS= read -r line; do
    case "${line}" in '[GNUPG:] VALIDSIG '*) ;; *) continue ;; esac
    read -r -a fields <<< "${line}"
    primary="${fields[11]:-${fields[2]:-}}"
    [ "$(printf '%s' "${primary}" | tr 'a-f' 'A-F')" = "${pinned}" ] || return 1
    seen=1
  done <<< "${status}"
  [ -n "${seen}" ]
}

# --- 4. the box ---------------------------------------------------------------

# on_box <deploy.sh arguments...>: runs deploy.sh in the box's clone and exits
# with its code. The arguments are checked before they get here; %q quotes
# them for the remote shell all the same.
on_box() {
  local host="$1" clone="${OYL_VPS_CLONE:-onyourleft}" command code
  shift
  command="cd $(printf '%q' "${clone}") 2> /dev/null || { printf 'FAIL clone -- no clone of the repository at OYL_VPS_CLONE on the box\\n'; exit 1; }; exec bash apps/instance/deploy/vps/deploy.sh"
  while [ "$#" -gt 0 ]; do
    command="${command} $(printf '%q' "$1")"
    shift
  done
  ssh -- "${host}" "${command}"
  code=$?
  if [ "${code}" -eq 255 ]; then
    printf 'FAIL ssh -- the box was not reached over SSH (OYL_VPS_SSH_HOST names the Host alias)\n'
  fi
  exit "${code}"
}

# --- 1. the clone and the version ---------------------------------------------

check_clone() {
  local tag="$1" head
  ROOT="$(git -C "${HERE}" rev-parse --show-toplevel 2> /dev/null)" ||
    stop 'clone -- oyl-release.sh runs from a clone of the repository'
  [ -z "$(git -C "${ROOT}" status --porcelain --untracked-files=no)" ] ||
    stop 'clone -- it has changes to tracked files; a release tags main exactly'
  pass 'clone -- no changes to tracked files'
  [ "$(git -C "${ROOT}" symbolic-ref --quiet --short HEAD 2> /dev/null)" = main ] ||
    stop 'clone -- not on main'
  pass 'clone -- on main'
  git -C "${ROOT}" fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' > /dev/null ||
    stop 'fetch -- main could not be fetched from origin'
  head="$(git -C "${ROOT}" rev-parse --verify --quiet HEAD)" || stop 'clone -- HEAD could not be read'
  [ "${head}" = "$(git -C "${ROOT}" rev-parse --verify --quiet refs/remotes/origin/main)" ] ||
    stop 'clone -- main is not level with origin/main (behind it or ahead of it): pull, or push through a pull request'
  pass 'clone -- level with origin/main'
  if git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}" > /dev/null; then
    stop 'version -- a tag of that name exists here already'
  fi
  local remote
  remote="$(git -C "${ROOT}" ls-remote --tags origin "refs/tags/${tag}")" ||
    stop 'version -- origin could not be asked for its tags'
  [ -z "${remote}" ] || stop 'version -- a tag of that name exists on origin already'
  pass 'version -- a new tag name'
}

# --- 2. the tag ---------------------------------------------------------------

# sign_and_verify <tag> <pinned>: makes the tag, and deletes it again on any
# refusal so that nothing unverified is left to push by hand.
sign_and_verify() {
  local tag="$1" pinned="$2" object status
  git -C "${ROOT}" -c gpg.format=openpgp tag -u "${pinned}" -m "${tag}" "${tag}" HEAD > /dev/null ||
    stop 'sign -- the tag was not made: is the release key in your keyring, and was the passphrase given?'
  pass 'sign -- an annotated tag signed'
  object="$(git -C "${ROOT}" rev-parse --verify --quiet "refs/tags/${tag}")" ||
    refuse "${tag}" 'tag -- not found after it was made'
  [ "$(git -C "${ROOT}" cat-file -t "${object}")" = tag ] ||
    refuse "${tag}" 'tag -- a lightweight tag: only a signed annotated tag is deployed'
  # gpg's status lines are on stderr with --raw; stdout is thrown away.
  if ! status="$(git -C "${ROOT}" verify-tag --raw "${object}" 2>&1 > /dev/null)"; then
    refuse "${tag}" 'signature -- the tag has no good signature'
  fi
  signed_by_pinned "${status}" "${pinned}" ||
    refuse "${tag}" 'signature -- the tag is not signed by the pinned release key'
  pass 'signature -- a good signature by the pinned release key'
  [ "$(git -C "${ROOT}" cat-file -p "${object}" | sed -n 's/^tag //p' | head -n 1)" = "${tag}" ] ||
    refuse "${tag}" 'tag -- the signed tag object is named for a different tag than the one requested'
  [ "$(git -C "${ROOT}" rev-parse --verify --quiet "${object}^{commit}")" = "$(git -C "${ROOT}" rev-parse HEAD)" ] ||
    refuse "${tag}" 'tag -- it does not point at the commit checked out'
  pass 'tag -- the signed object carries the requested name and points at main'
}

# refuse <tag> <message>: the local tag deleted, then FAIL.
refuse() {
  git -C "${ROOT}" tag -d "$1" > /dev/null 2>&1
  stop "$2"
}

main() {
  local mode='' tag='' interrupt='' host pinned
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --rollback) mode=rollback ;;
      --interrupt-rides) interrupt=--interrupt-rides ;;
      -*) usage ;;
      *)
        [ -z "${tag}" ] || usage
        tag="$1"
        ;;
    esac
    shift
  done
  if [ "${mode}" = rollback ]; then
    [ -z "${tag}" ] || usage
  else
    [ -n "${tag}" ] || usage
  fi

  host="${OYL_VPS_SSH_HOST:-}"
  [ -n "${host}" ] ||
    stop 'box -- OYL_VPS_SSH_HOST is not set: name the Host alias in your own SSH config (docs/self-hosting/vps.md section 6.4)'
  [[ "${host}" =~ ^[A-Za-z0-9_][A-Za-z0-9._@-]*$ ]] ||
    stop 'box -- OYL_VPS_SSH_HOST is not an SSH config Host alias (letters, digits, dot, dash, underscore, @)'

  if [ "${mode}" = rollback ]; then
    if [ -n "${interrupt}" ]; then on_box "${host}" --rollback "${interrupt}"; fi
    on_box "${host}" --rollback
  fi

  [[ "${tag}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] ||
    stop 'version -- not a release version: v<major>.<minor>.<patch>, with an optional -suffix'

  check_clone "${tag}"

  pinned="$(pinned_fingerprint)" ||
    stop 'trust anchor -- release-key-fingerprint.txt holds no single key fingerprint'
  pass 'trust anchor -- one release key fingerprint pinned'

  sign_and_verify "${tag}" "${pinned}"

  git -C "${ROOT}" push --quiet origin "refs/tags/${tag}:refs/tags/${tag}" > /dev/null ||
    refuse "${tag}" 'push -- the tag was not pushed to origin; it is deleted here, so run oyl-release again'
  pass 'push -- the one tag pushed to origin'

  if [ -n "${interrupt}" ]; then on_box "${host}" "${tag}" "${interrupt}"; fi
  on_box "${host}" "${tag}"
}

main "$@"
