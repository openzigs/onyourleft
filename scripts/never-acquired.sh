#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# never-acquired.sh -- did GitHub ever give the named shard a runner? #3924.
#
# The `rules` job of .github/workflows/rules.yml runs this before its verdict
# (scripts/check-shard-results.sh), and passes what it writes to the verdict
# as NEVER_ACQUIRED.
#
# Why: the `ios` shard is the one job on `macos-latest`, and that pool is often
# out of capacity. When it is, GitHub leaves the job queued for about fifteen
# minutes and then cancels it with the annotation "The job was not acquired by
# Runner of type hosted even after multiple attempts". The job then has
# runner id 0, no runner name and no step (merge-queue runs 47890008611,
# 47895158568 and 48170528377, pull-request runs 48141231989 and 48181803917).
# The API and the checks page call it `cancelled`; `toJSON(needs)` gives the
# verdict `abandoned`, a result GitHub does not document. No line of the app
# ran, yet the verdict failed the required check on it, and on a merge-queue
# run that throws a passing pull request out of the queue.
#
# What it names: the shard, and only when ALL of these hold --
#   * the event is `merge_group`. The queue only takes a pull request whose
#     own run passed the required check, and `ios` is judged there by the same
#     filter (scripts/ios-affected.sh) with no lookup, so the pull request
#     whose change asked for this build, this entry's or one ahead of it in the
#     queue, had built it. ⚠️ That holds for `ios` ALONE: since #4676 a pull
#     request does not run the Vitest and browser shards at all, so the queue's
#     run is their first and one no runner took must fail. Never name another
#     shard here. A pull-request run and a push to `main` are never looked up:
#     there `abandoned` still fails, as before;
#   * RESULT, the shard's `needs.<id>.result`, is `abandoned`. A `cancelled`
#     one is a job a runner took and stopped at its `timeout-minutes` (a hung
#     build), or a run someone cancelled, and is never looked up: it fails;
#   * GitHub's record of exactly one job of that name in this run attempt
#     says `cancelled`, runner id 0 (or none) and zero steps.
# Anything it cannot read (no `gh`, a failed call, no job of that name, two)
# names nothing, so the verdict stays strict.
#
# Usage: EVENT=<github.event_name> RESULT=<needs.<shard>.result> \
#          scripts/never-acquired.sh <shard id> '<job name>'
# In a run it reads GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT,
# and `gh` reads GH_TOKEN (the job needs `actions: read`).
# Output: `shards=<shard id>` or `shards=` appended to GITHUB_OUTPUT (stdout
# when that is unset), and the reason to stdout.
# Exit:  0, whatever it found; 2 on a missing argument.

set -uo pipefail

shard="${1:-}"
job="${2:-}"
if [ -z "${shard}" ] || [ -z "${job}" ]; then
  printf 'usage: EVENT=<event> RESULT=<result> %s <shard id> <job name>\n' "$0" >&2
  exit 2
fi

named=''
finish() {
  printf 'shards=%s\n' "${named}" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  exit 0
}

if [ "${EVENT:-}" != 'merge_group' ]; then
  printf "%s: not looked up: the event is '%s', and only a merge-queue run passes a shard no runner took (#3924).\n" \
    "${shard}" "${EVENT:-}"
  finish
fi

if [ "${RESULT:-}" != 'abandoned' ]; then
  printf "%s: ended as '%s', not 'abandoned': nothing to look up.\n" "${shard}" "${RESULT:-}"
  finish
fi

# One line per job of this attempt: name, conclusion, runner id, step count.
# A null runner id prints as an empty field.
if ! rows="$(gh api \
  "repos/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}/attempts/${GITHUB_RUN_ATTEMPT:-}/jobs?per_page=100" \
  --jq '.jobs[] | [.name, .conclusion, .runner_id, (.steps | length)] | @tsv')"; then
  printf "::warning::%s: the jobs of this run could not be read, so its 'abandoned' is judged as a failure.\n" "${shard}"
  finish
fi

matches="$(awk -F '\t' -v name="${job}" '$1 == name' <<< "${rows}")"
count=0
[ -n "${matches}" ] && count="$(grep -c '' <<< "${matches}")"
if [ "${count}" -ne 1 ]; then
  printf "%s: %s jobs named '%s' in this run attempt, not one, so its 'abandoned' is judged as a failure.\n" \
    "${shard}" "${count}" "${job}"
  finish
fi

conclusion="$(cut -f 2 <<< "${matches}")"
runner="$(cut -f 3 <<< "${matches}")"
steps="$(cut -f 4 <<< "${matches}")"

if [ "${conclusion}" = 'cancelled' ] && { [ "${runner}" = '0' ] || [ -z "${runner}" ]; } \
   && [ "${steps}" = '0' ]; then
  named="${shard}"
  printf "::warning::%s: '%s' was abandoned before any runner took it (runner id %s, no step), so none of it ran. A merge-queue run passes it (#3924): the pull request that asked for the build built it on its own run, and the nightly builds it again.\n" \
    "${shard}" "${job}" "${runner:-none}"
  finish
fi

printf "%s: '%s' ended as '%s' with runner id '%s' and %s steps: not a job no runner took, so its 'abandoned' is judged as a failure.\n" \
  "${shard}" "${job}" "${conclusion}" "${runner}" "${steps}"
finish
