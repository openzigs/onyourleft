#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-shard-results.sh — the required check's verdict: every shard of
# `.github/workflows/rules.yml` succeeded. #1285.
#
# `main` requires ONE status check, whose context is exactly `Repository
# rules`. Since #1285 the work is done by several jobs running side by side
# (the shards) and the job that carries that name does nothing but run this
# over their results. It is the whole of what stands between a red shard and a
# green required check, so it has a suite (check-shard-results.test.sh) and
# that suite runs in a shard.
#
# ⚠️ Anything but `success` fails, and the list is not "failure". A job's result
# is one of `success`, `failure`, `cancelled` and `skipped`, and one more that
# GitHub does not document:
#   failure    a step failed, or a step ran past its own `timeout-minutes`
#   cancelled  the job ran past its `timeout-minutes`, or the run was cancelled
#   skipped    the job's `if:` was false, or a job it `needs` did not succeed
#   abandoned  no runner ever took the job (#3924): seen in `toJSON(needs)` for
#              every `ios` the `macos-latest` pool gave up on, while the API
#              and the checks page call the same job `cancelled`
# `skipped` is the dangerous one. GitHub counts a SKIPPED required check as
# passing, and `needs.x.result == 'failure'` is false for a skipped shard, so
# both ordinary ways of writing this job let a shard that never ran through.
# A result this does not recognise fails too: a fifth value is not a pass.
#
# ONE exception, since #3615: a shard named in SKIP_ALLOWED may end as
# `skipped`, and passes then. The `rules` job sets it to `ios` when, and only
# when, the `changes` job succeeded and its filter (scripts/ios-affected.sh)
# found no path that asks for the iOS build, so the `ios` shard's `if:` was
# false ON PURPOSE. It allows `skipped` and nothing else: an allowed shard that
# ran and failed, or was cancelled, still fails here. Unset or empty, every
# shard must succeed, as before. The `changes` job is itself a shard, so a
# filter that failed fails the check rather than allowing anything.
#
# Since #4676 the list can name more than `ios` (twelve in all since #5305): on
# a PULL REQUEST, whose tests the merge queue runs, the `rules` job adds the
# four Vitest shards and the seven browser shards (six until #5305) when the
# `changes` job succeeded. Under `merge_group` and `push` it
# adds none of them, so a skipped test shard fails there. The list is
# space-separated, and a leading or doubled space is no entry.
#
# And ONE `abandoned` is a pass, since #3924: a shard named in NEVER_ACQUIRED
# may end as `abandoned`, and passes then. The `rules` job sets it from
# scripts/never-acquired.sh, which names `ios` only on a MERGE-QUEUE run, only
# when `ios` ended as `abandoned`, and only when GitHub's own record of the job
# says no runner ever took it: runner id 0 and no step. That is the
# `macos-latest` pool giving up after about fifteen minutes ("The job was not
# acquired by Runner of type hosted even after multiple attempts"), which ran
# no line of the app and so cannot be a failure of it; the own run of the pull
# request that asked for the build, which the queue requires green, built it. It allows `abandoned`
# and nothing else: a named shard that failed, was cancelled (a runner took it
# and it ran past its stop, or the run was cancelled) or was skipped without
# SKIP_ALLOWED still fails here. Unset or empty, `abandoned` fails as before.
#
# ⚠️ No shard at all fails as well (SHARD002). An aggregating job whose `needs:`
# was emptied would otherwise succeed over nothing, which is the vacuous pass.
#
# Input: the environment variable NEEDS, the workflow's `toJSON(needs)`:
#   { "checks": { "result": "success", "outputs": {} }, ... }
# Read with grep and tr rather than a JSON parser, like every bare-clone checker
# here: no Node, no jq, no install. It refuses what it cannot read (SHARD002)
# rather than skipping it.
#
# Rules:
#   SHARD001  a shard's result is not `success`
#   SHARD002  no shard result could be read, or part of NEEDS could not be read
#
# Usage: NEEDS='<toJSON(needs)>' [SKIP_ALLOWED='<shard> ...'] [NEVER_ACQUIRED='<shard> ...'] scripts/check-shard-results.sh
# Exit:  0 when every shard succeeded and there is at least one; 1 otherwise.

set -uo pipefail

findings=0

report() {
  printf '%s: %s\n' "$1" "$2" >&2
  findings=$((findings + 1))
}

# One line, no whitespace, so an entry reads `"<shard>":{"result":"<result>"`
# however the JSON was laid out.
# The shards whose `skipped` is a pass, space-separated (#3615).
read -r -a skip_allowed <<< "${SKIP_ALLOWED:-}"
may_skip() {
  local allowed
  for allowed in "${skip_allowed[@]+"${skip_allowed[@]}"}"; do
    [ "${allowed}" = "$1" ] && return 0
  done
  return 1
}

# The shards no runner ever took, whose `abandoned` is a pass (#3924).
read -r -a never_acquired <<< "${NEVER_ACQUIRED:-}"
never_ran() {
  local named
  for named in "${never_acquired[@]+"${never_acquired[@]}"}"; do
    [ "${named}" = "$1" ] && return 0
  done
  return 1
}

flat="$(printf '%s' "${NEEDS:-}" | tr -d ' \t\r\n')"

entries="$(grep -oE '"[A-Za-z0-9_-]+":\{"result":"[A-Za-z_]*"' <<< "${flat}" || true)"
entry_count=0
[ -n "${entries}" ] && entry_count="$(grep -c '' <<< "${entries}")"

# Every `"result":` in the input must be one this read. A result behind a key
# the pattern above does not take would otherwise be left out of the verdict.
result_count="$(grep -oF '"result":' <<< "${flat}" | grep -c '' || true)"

if [ "${entry_count}" -eq 0 ]; then
  report SHARD002 'no shard result in NEEDS: the aggregating job needs no shard, or NEEDS is not toJSON(needs)'
elif [ "${entry_count}" -ne "${result_count}" ]; then
  report SHARD002 "NEEDS holds ${result_count} results and ${entry_count} could be read"
fi

while IFS= read -r entry; do
  [ -n "${entry}" ] || continue
  shard="$(sed -E 's/^"([^"]+)".*/\1/' <<< "${entry}")"
  result="$(sed -E 's/.*"result":"([^"]*)"$/\1/' <<< "${entry}")"
  if [ "${result}" = 'skipped' ] && may_skip "${shard}"; then
    printf '%s: skipped, as allowed: not run for this change on this event (SKIP_ALLOWED, #3615, #4676)\n' "${shard}"
    continue
  fi
  if [ "${result}" = 'abandoned' ] && never_ran "${shard}"; then
    printf '%s: abandoned before any runner took it, as allowed: none of it ran (NEVER_ACQUIRED, #3924)\n' "${shard}"
    continue
  fi
  printf '%s: %s\n' "${shard}" "${result:-(empty)}"
  if [ "${result}" != 'success' ]; then
    report SHARD001 "the shard '${shard}' ended as '${result:-(empty)}', not 'success'"
  fi
done <<< "${entries}"

if [ "${findings}" -ne 0 ]; then
  printf '\nRepository rules: FAILED. Open the shard named above for what went red.\n' >&2
  exit 1
fi
printf '\nRepository rules: every one of %s shards succeeded, or was skipped or never acquired as allowed.\n' "${entry_count}"
