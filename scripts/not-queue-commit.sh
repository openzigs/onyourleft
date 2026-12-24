#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# not-queue-commit.sh -- a pull request may not vouch for a merge-queue commit.
# #4676.
#
# `main` requires a check NAMED `Repository rules` on a commit, and GitHub
# matches it by name and commit, not by event. Since #4676 that name means two
# things: with the tests (the merge queue) and without them (a pull request). A
# queue entry's commit is public as soon as the queue makes it, so a pull
# request opened with that commit as its head could report the weaker one on it
# while the queue's tests were still running. Whether GitHub would then merge
# the entry was not tried; this refuses it instead. The `rules` job of
# .github/workflows/rules.yml runs it, and a refusal fails the required check.
#
# The rule: on a pull request, the head SHA must not be the tip of any
# `refs/heads/gh-readonly-queue/*` branch.
#
# What it covers, by the order of events:
#   the entry is waiting or testing  its branch exists, so the head is refused.
#       This is the only time the check could let an entry in early.
#   the entry was made after this ran  cannot be this commit: the queue makes a
#       new merge commit for each entry, signed and dated then, so a pull
#       request cannot have its SHA as a head before the branch exists.
#   the entry has gone  its branch is deleted, so this passes, and there is no
#       entry for the result to let in. A pull request queued again is a new
#       commit.
#
# ⚠️ What it does not cover:
#   * someone with write access who changes what runs. A pull request's workflow
#     comes from its merge with its base, so a base branch with an edited
#     rules.yml can report the name without this step. Write access could always
#     do that; this stops the unedited workflow from doing it.
#   * a queue branch that GitHub's API does not list yet, or any more, while the
#     entry is live. The `rules` job runs last, minutes after the head existed.
#   * the refusal is itself a red `Repository rules` on that commit, and GitHub
#     may drop the entry for it. That is the safe side: queue it again.
#
# It fails closed: a call that failed, and an answer it cannot read, fail.
#
# Usage: EVENT=<github.event_name> HEAD_SHA=<pull_request.head.sha> \
#          scripts/not-queue-commit.sh
# It reads GITHUB_REPOSITORY, and `gh` reads GH_TOKEN (`contents: read`).
# Exit: 0 when the result may stand; 1 when it may not, or cannot be known.

set -uo pipefail

refuse() {
  printf '::error::%s\n' "$1"
  exit 1
}

# The queue's own run, and a push after the merge, are not a pull request's
# word. Every other event is checked.
case "${EVENT:-}" in
  merge_group | push)
    printf "Not a pull request ('%s'): nothing to refuse.\n" "${EVENT}"
    exit 0
    ;;
esac

head="${HEAD_SHA:-}"
if ! [[ "${head}" =~ ^[0-9a-f]{40}$ ]]; then
  refuse "The head '${head}' is not a commit SHA, so it could not be compared with the merge queue's commits. Re-run this job."
fi

if ! rows="$(gh api --paginate \
  "repos/${GITHUB_REPOSITORY:-}/git/matching-refs/heads/gh-readonly-queue/" \
  --jq '.[] | [.ref, .object.sha] | @tsv')"; then
  refuse "The merge queue's branches could not be read, so this result cannot be told from the queue's own. Re-run this job."
fi

count=0
while IFS=$'\t' read -r ref sha; do
  [ -n "${ref}${sha}" ] || continue
  if [[ "${ref}" != refs/heads/gh-readonly-queue/* ]] || ! [[ "${sha}" =~ ^[0-9a-f]{40}$ ]]; then
    refuse "The list of the merge queue's branches could not be understood. Re-run this job."
  fi
  if [ "${sha}" = "${head}" ]; then
    refuse "The head of this pull request, ${head}, is the merge queue's own commit on ${ref}. Only the queue's run may report 'Repository rules' on it, because a pull request does not run the tests (#4676)."
  fi
  count=$((count + 1))
done <<< "${rows}"

printf "The head %s is none of the merge queue's %s commits.\n" "${head}" "${count}"
