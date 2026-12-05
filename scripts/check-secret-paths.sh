#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-secret-paths.sh -- refuse a hosted-setup secret path BEFORE it leaves
# the machine, and in every commit of a pull request (#3738, after #3724).
#
# REL003 in `check-repo-rules.sh` reads the index: it sees what the tip would
# carry. That is too late twice over. A commit is pushed before CI reads it, and
# a pushed commit is permanent; and a secret added in one commit and deleted in
# the next is in the history while the tip is clean. This script reads the same
# list through the same matcher (`hosted-secret-paths.txt`, `hosted-secret-paths.sh`)
# at the three points that see a path first:
#
#   staged               every path the next commit adds or changes. The
#                        tracked `.githooks/pre-commit` runs this.
#   pre-push             every path any pushed commit adds, read from the
#                        lines git gives a pre-push hook on stdin. The tracked
#                        `.githooks/pre-push` runs this.
#   range <base> <head>  every path any commit in base..head adds, merges
#                        included. CI runs this over a pull request's range, a
#                        merge-queue entry's and a push's.
#
# The hooks are on once per clone: `git config core.hooksPath .githooks`
# (CONTRIBUTING.md).
#
# ⚠️ FAILS CLOSED. A matcher or list that will not load, a git command that
# fails, a base or head that is not a commit: each exits 2 with a message, never
# 0. A check that could not run must not read as one that passed. `range` with a
# base that is empty, all zeros (a new branch) or not in the clone (a forced
# push) checks the last 50 commits of head instead, as the commit-identity
# check beside it in CI does, and says so.
#
# Exit: 0 clean, 1 a secret path, 2 the check could not run.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FALLBACK_COMMITS=50
found=0

fail_closed() {
  printf 'check-secret-paths: %s; refusing, because a check that could not run is not a pass (#3738)\n' "$1" >&2
  exit 2
}

# shellcheck source=scripts/hosted-secret-paths.sh
if ! . "${SCRIPT_DIR}/hosted-secret-paths.sh" 2> /dev/null \
  || ! declare -F hosted_secret_match > /dev/null; then
  fail_closed "scripts/hosted-secret-paths.sh could not be loaded"
fi
hosted_secret_load "${SCRIPT_DIR}/hosted-secret-paths.txt"
case "$?" in
  0) ;;
  1) fail_closed "scripts/hosted-secret-paths.txt was not found" ;;
  *) fail_closed "scripts/hosted-secret-paths.txt names no path" ;;
esac

# check_path <path> <where>: report the path if the list refuses it.
check_path() {
  if hosted_secret_match "$1"; then
    printf 'REL003: %s: %s, and it matches the hosted-secret path \x60%s\x60; secrets live on the box and in a password manager, never in git, and a pushed commit is permanent (#3724)\n' \
      "$1" "$2" "${HOSTED_SECRET_MATCHED}" >&2
    found=$((found + 1))
  fi
}

# check_added <rev-list arguments...>: every path any of those commits adds,
# each against its own parents (`-m`), so a merge that adds one is seen too.
# `--no-renames` so a secret renamed into place reads as the add it is.
check_added() {
  local out record commit=""
  out="$(mktemp)" || fail_closed "could not create a temporary file"
  if ! git -c log.showRoot=true log -z -m --no-renames --diff-filter=A --name-only \
    --format='%x01%H' "$@" > "${out}"; then
    rm -f "${out}"
    fail_closed "git log $* failed"
  fi
  # Records are NUL-separated: "\x01<sha>" opens a commit, and the names that
  # follow it are its added paths (the first after a newline git puts there).
  while IFS= read -r -d '' record; do
    record="${record#$'\n'}"
    case "${record}" in
      '') ;;
      $'\x01'*) commit="${record#$'\x01'}" ;;
      *) check_path "${record}" "added in ${commit:0:12}" ;;
    esac
  done < "${out}"
  rm -f "${out}"
}

is_commit() {
  [ -n "$1" ] && git rev-parse --verify --quiet "$1^{commit}" > /dev/null
}

is_zero() {
  case "$1" in *[!0]*) return 1 ;; *) return 0 ;; esac
}

mode="${1:-}"
case "${mode}" in
  staged)
    staged="$(mktemp)" || fail_closed "could not create a temporary file"
    # `d`: everything but a deletion. Before the first commit there is no HEAD,
    # and `diff --cached` compares with the empty tree, which is what we want.
    if ! git diff --cached --name-only -z --no-renames --diff-filter=d > "${staged}"; then
      rm -f "${staged}"
      fail_closed "git diff --cached failed"
    fi
    while IFS= read -r -d '' path; do
      check_path "${path}" "staged"
    done < "${staged}"
    rm -f "${staged}"
    ;;
  pre-push)
    # One line per ref: <local ref> <local sha> <remote ref> <remote sha>.
    while read -r _ local_sha _ remote_sha; do
      [ -n "${local_sha:-}" ] || continue
      # Deleting a remote ref pushes nothing.
      ! is_zero "${local_sha}" || continue
      if is_zero "${remote_sha}" || ! is_commit "${remote_sha}"; then
        # A new branch, or a remote tip this clone has not fetched: everything
        # not already on a remote.
        check_added "${local_sha}" --not --remotes
      else
        check_added "${remote_sha}..${local_sha}"
      fi
    done
    ;;
  range)
    [ "$#" -eq 3 ] || fail_closed "usage: check-secret-paths.sh range <base> <head>"
    base="$2"
    head="$3"
    is_commit "${head}" || fail_closed "head '${head}' is not a commit in this clone"
    if is_zero "${base}" || ! is_commit "${base}"; then
      printf 'check-secret-paths: no usable base, so checking the last %s commits of %s\n' \
        "${FALLBACK_COMMITS}" "${head}" >&2
      check_added -n "${FALLBACK_COMMITS}" "${head}"
    else
      check_added "${base}..${head}"
    fi
    ;;
  *)
    fail_closed "usage: check-secret-paths.sh staged | pre-push | range <base> <head>"
    ;;
esac

if [ "${found}" -gt 0 ]; then
  printf 'check-secret-paths: %s hosted-secret path(s); take each out of the commit, and if one was pushed, rotate the credential (docs/operating-an-instance.md "Where secrets live")\n' "${found}" >&2
  exit 1
fi
printf 'check-secret-paths: clean (%s)\n' "${mode}" >&2
