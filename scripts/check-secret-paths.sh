#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-secret-paths.sh -- refuse a hosted-setup secret path BEFORE it leaves
# the machine, and in every commit of a pull request (#3738, after #3724); and,
# before it leaves the machine, a real deployment value (REL004, #3726).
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
#   pre-push <remote> <url>
#                        every path any pushed commit adds, read from the
#                        lines git gives a pre-push hook on stdin. The tracked
#                        `.githooks/pre-push` runs this.
#   range <base> <head>  every path any commit in base..head adds, merges
#                        included. CI runs this over a pull request's range, a
#                        merge-queue entry's and a push's.
#
# `staged` and `pre-push` also run REL004's content rule (#3726) over what they
# carry: the staged copy of each staged file, and each file as every pushed
# commit that is not a merge adds or changes it, read where REL004 reads
# (`deploy_value_read_whole`, `deploy_value_read_hostname` in deploy-values.sh).
# A finding names the file, the line and the kind, never the value. `range`
# does not: CI fetched no blobs, and REL004 reads the tip there already.
#
# The hooks are on once per clone: `git config core.hooksPath .githooks`
# (CONTRIBUTING.md). Nothing turns them on by itself, so `check-repo-rules.sh`
# says so when a clone has not (#3761).
#
# ⚠️ FAILS CLOSED. A matcher or list that will not load, a git command that
# fails, a head that is not a commit, a shallow clone under `range`: each exits
# 2 with a message, never 0. A check that could not run must not read as one
# that passed. `range` with a base that is empty, all zeros (a new branch) or
# not in the clone (a forced push) falls back to head's recent history instead,
# as the commit-identity check beside it in CI does, and says so: the last 50
# commits that ADD a path (`-n` counts after `--diff-filter=A`), so it reads at
# least the last 50 commits and usually further back. Only on a push: under a
# pull request or a merge-queue entry (`GITHUB_EVENT_NAME`) the base is always
# known, and one that is no use exits 2 (#3761).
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

# What opens a commit in the two `git log` walks below: `/`, a nonce drawn for
# this run, and `/`. A path git writes never starts with `/` (it refuses one),
# but a tree built by hand can hold a name that does, and git log prints it as
# it is (#3780). With a fixed header such a name, `/<the parent's sha>`, was
# read as the next commit's header, and every file after it in its commit was
# read from the wrong commit or not at all. A name cannot hold a nonce drawn
# after it was written, and `check_name` refuses the name itself. The header
# was the byte 0x01 until #3761, and a plain `/` until #3780. Held to 32 hex
# characters, not only 32 (#3805): anything else is a draw that failed.
nonce="$(od -An -N16 -tx1 /dev/urandom 2> /dev/null | tr -d ' \n')"
case "${nonce}" in
  *[!0-9a-f]*) nonce="" ;;
esac
[ "${#nonce}" -eq 32 ] || fail_closed "could not draw a random commit marker from /dev/urandom"
COMMIT_HEADER="/${nonce}/"

# shellcheck source=scripts/hosted-secret-paths.sh
if ! . "${SCRIPT_DIR}/hosted-secret-paths.sh" 2> /dev/null \
  || ! declare -F hosted_secret_match > /dev/null; then
  fail_closed "scripts/hosted-secret-paths.sh could not be loaded"
fi
# shellcheck source=scripts/deploy-values.sh
if ! . "${SCRIPT_DIR}/deploy-values.sh" 2> /dev/null \
  || ! declare -F deploy_value_findings > /dev/null \
  || ! declare -F deploy_value_path_findings > /dev/null \
  || ! declare -F deploy_value_read_whole > /dev/null; then
  fail_closed "scripts/deploy-values.sh could not be loaded"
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

# check_name <path> <where>: 1, with a finding, if the path holds a name with a
# `/` in it: one that starts or ends with `/`, or two together. git never writes
# such a tree (`git fsck` calls it fullPathname, and a host that checks what it
# receives refuses it), so it was built by hand, and nothing in it can be read
# by its path (#3780). 0 otherwise.
check_name() {
  case "$1" in
    /* | */ | *//*)
      printf 'REL003: %s: %s, and a name in it holds a \x60/\x60, which git never writes: a tree built by hand, refused unread (#3780)\n' \
        "$1" "$2" >&2
      found=$((found + 1))
      return 1
      ;;
  esac
  return 0
}

# check_content <revision prefix> <path> <where>: REL004 over one file as a
# commit (`<sha>:`) or the index (`:`) holds it, when REL004 reads that path.
check_content() {
  local prefix="$1" path="$2" where="$3" blob findings line kind kinds=()
  if deploy_value_read_whole "${path}"; then
    :
  elif deploy_value_read_hostname "${path}"; then
    kinds=(hostname)
  else
    return 0
  fi
  blob="$(mktemp)" || fail_closed "could not create a temporary file"
  if ! git cat-file blob "${prefix}${path}" > "${blob}" 2> /dev/null; then
    rm -f "${blob}"
    # A submodule is a commit, not a blob: nothing to read. (A symbolic link is
    # a blob, mode 120000, whose content is its target's path; it is read above
    # like any other file.)
    [ "$(git cat-file -t "${prefix}${path}" 2> /dev/null)" = blob ] || return 0
    fail_closed "git could not read ${path} (${where})"
  fi
  if [ "${#kinds[@]}" -eq 0 ] && deploy_value_nontext "${blob}"; then
    printf 'REL004: %s: %s, and it is not plain text (a NUL byte, as UTF-16 has), so no deployment value in it can be checked (#3737)\n' \
      "${path}" "${where}" >&2
    found=$((found + 1))
  fi
  if ! findings="$(deploy_value_path_findings "${path}" "${blob}" "${kinds[@]+"${kinds[@]}"}")"; then
    rm -f "${blob}"
    fail_closed "the deployment-value patterns failed on ${path} (${where})"
  fi
  rm -f "${blob}"
  while IFS=$'\t' read -r line kind; do
    [ -n "${line}" ] || continue
    printf 'REL004: %s:%s: %s, %s; write a placeholder, and treat a real value that reached a pushed commit as leaked (#3726)\n' \
      "${path}" "${line}" "${where}" "$(deploy_value_describe "${kind}")" >&2
    found=$((found + 1))
  done <<< "${findings}"
}

# check_changed_content <rev-list arguments...>: REL004 over every file each of
# those commits adds or changes, as that commit has it. Merges are left out:
# against its first parent a merge of main carries all of main's changes.
check_changed_content() {
  local out record commit="" after_header=0
  out="$(mktemp)" || fail_closed "could not create a temporary file"
  if ! git log -z --no-merges --no-renames --diff-filter=AM --name-only \
    --format="${COMMIT_HEADER}%H" "$@" > "${out}"; then
    rm -f "${out}"
    fail_closed "git log $* failed"
  fi
  while IFS= read -r -d '' record; do
    if [ "${after_header}" -eq 1 ]; then
      record="${record#$'\n'}"
      after_header=0
    fi
    case "${record}" in
      '') ;;
      "${COMMIT_HEADER}"*)
        commit="${record#"${COMMIT_HEADER}"}"
        after_header=1
        ;;
      *)
        check_name "${record}" "in ${commit:0:12}" \
          && check_content "${commit}:" "${record}" "in ${commit:0:12}"
        ;;
    esac
  done < "${out}"
  rm -f "${out}"
}

# check_added <rev-list arguments...>: every path any of those commits adds,
# each against its own parents (`-m`), so a merge that adds one is seen too.
# `--no-renames` so a secret renamed into place reads as the add it is.
check_added() {
  local out record commit="" after_header=0
  out="$(mktemp)" || fail_closed "could not create a temporary file"
  if ! git -c log.showRoot=true log -z -m --no-renames --diff-filter=A --name-only \
    --format="${COMMIT_HEADER}%H" "$@" > "${out}"; then
    rm -f "${out}"
    fail_closed "git log $* failed"
  fi
  # Records are NUL-separated: "/<nonce>/<sha>" opens a commit (COMMIT_HEADER), and
  # the names that follow it are its added paths. git puts a newline before the
  # first of them only, so only that one loses a leading newline: a name of
  # its own may start with one.
  while IFS= read -r -d '' record; do
    if [ "${after_header}" -eq 1 ]; then
      record="${record#$'\n'}"
      after_header=0
    fi
    case "${record}" in
      '') ;;
      "${COMMIT_HEADER}"*)
        commit="${record#"${COMMIT_HEADER}"}"
        after_header=1
        ;;
      *)
        check_name "${record}" "added in ${commit:0:12}" \
          && check_path "${record}" "added in ${commit:0:12}"
        ;;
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
      check_content ":" "${path}" "staged"
    done < "${staged}"
    rm -f "${staged}"
    ;;
  pre-push)
    # git runs the hook with the remote's name (or, pushing to a URL, the URL)
    # and its URL; the hook passes them on.
    remote="${2:-}"
    [ -n "${remote}" ] || fail_closed "usage: check-secret-paths.sh pre-push <remote> <url>, as git runs the pre-push hook"
    # This remote's tracking refs, named EXACTLY (#3780). `--remotes=<remote>`
    # reads its argument as a glob, and pushed to a URL or path git passes that
    # instead of a name: a push to the path `m*` excluded every commit already
    # on `mirror`'s tracking refs. A remote's name cannot hold a glob character
    # (git refuses one), so escaping changes nothing for a name; a URL now
    # matches no tracking ref, and the whole pushed history is read.
    remote_refs="refs/remotes/$(printf '%s' "${remote}" | sed 's/[][\\*?]/\\&/g')/*"
    # One line per ref: <local ref> <local sha> <remote ref> <remote sha>.
    while read -r _ local_sha _ remote_sha; do
      [ -n "${local_sha:-}" ] || continue
      # Deleting a remote ref pushes nothing.
      ! is_zero "${local_sha}" || continue
      if is_zero "${remote_sha}" || ! is_commit "${remote_sha}"; then
        # A new branch, or a remote tip this clone has not fetched: everything
        # not already on THIS remote's tracking refs (#3761). Not every
        # remote's: a commit another remote has (a fork, a mirror) is not on
        # this one, and this push publishes it here. Pushing to a URL, no
        # tracking ref matches, so the whole history of what is pushed is
        # read: slower, never less.
        check_added "${local_sha}" --not --glob="${remote_refs}"
        check_changed_content "${local_sha}" --not --glob="${remote_refs}"
      else
        check_added "${remote_sha}..${local_sha}"
        check_changed_content "${remote_sha}..${local_sha}"
      fi
    done
    ;;
  range)
    [ "$#" -eq 3 ] || fail_closed "usage: check-secret-paths.sh range <base> <head>"
    base="$2"
    head="$3"
    is_commit "${head}" || fail_closed "head '${head}' is not a commit in this clone"
    # A shallow clone has no history below its boundary: a base..head walk
    # stops there and reads less than the range, and the fallback below reads
    # only the tip's (#3761). CI unshallows before this step.
    shallow="$(git rev-parse --is-shallow-repository 2> /dev/null)" \
      || fail_closed "git could not say whether this clone is shallow"
    [ "${shallow}" = false ] || fail_closed "this clone is shallow, so the range cannot be read in full; fetch with --unshallow first"
    if is_zero "${base}" || ! is_commit "${base}"; then
      # A pull request and a merge-queue entry always have a base, and CI has
      # fetched it: a base that is no use there is a failure, not a reason to
      # read less (#3761). GITHUB_EVENT_NAME is the Actions runner's own.
      case "${GITHUB_EVENT_NAME:-}" in pull_request | merge_group)
        fail_closed "base '${base}' is not a commit in this clone, and a ${GITHUB_EVENT_NAME} always has one"
        ;;
      esac
      printf 'check-secret-paths: no usable base, so checking the last %s commits of %s that add a path\n' \
        "${FALLBACK_COMMITS}" "${head}" >&2
      check_added -n "${FALLBACK_COMMITS}" "${head}"
    else
      check_added "${base}..${head}"
    fi
    ;;
  *)
    fail_closed "usage: check-secret-paths.sh staged | pre-push <remote> <url> | range <base> <head>"
    ;;
esac

if [ "${found}" -gt 0 ]; then
  printf 'check-secret-paths: %s finding(s); take each out of the commit, and if one was pushed, rotate the credential (docs/operating-an-instance.md "Where secrets live")\n' "${found}" >&2
  exit 1
fi
printf 'check-secret-paths: clean (%s)\n' "${mode}" >&2
