#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-shard-results.sh.
#
# The checker is the required check's whole verdict since #1285, so the case
# worth spending on is the pass it must not give: a shard that was skipped
# (GitHub counts a skipped required check as passing), cancelled at its stop,
# or absent altogether. The green cases are here so that a checker which
# simply always fails is not mistaken for a strict one.
#
# The fixtures are `toJSON(needs)` as the runner writes it -- pretty-printed,
# two spaces, an `outputs` object per job -- and one compact form, because the
# checker must not depend on the layout.
#
# Run: bash scripts/check-shard-results.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECKER="${SCRIPT_DIR}/check-shard-results.sh"

pass=0
fail=0

# Each case sets SKIP_ALLOWED (#3615) and NEVER_ACQUIRED (#3924) for itself;
# none inherits one.
unset SKIP_ALLOWED NEVER_ACQUIRED

# needs_json <shard> <result> [<shard> <result> ...] -- as toJSON(needs) prints.
needs_json() {
  local out='{' first=1
  while [ "$#" -ge 2 ]; do
    [ "${first}" -eq 1 ] || out+=','
    first=0
    out+=$'\n'"  \"$1\": {"$'\n'"    \"result\": \"$2\","$'\n'"    \"outputs\": {}"$'\n'"  }"
    shift 2
  done
  printf '%s\n}\n' "${out}"
}

# assert_clean <name> <NEEDS>
assert_clean() {
  local name="$1" out status
  out="$(NEEDS="$2" SKIP_ALLOWED="${SKIP_ALLOWED:-}" NEVER_ACQUIRED="${NEVER_ACQUIRED:-}" bash "${CHECKER}" 2>&1)"
  status=$?
  if [ "${status}" -eq 0 ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit 0, got %s\n%s\n' "${name}" "${status}" "${out}"
  fi
}

# assert_violation <name> <rule> <expected-substring> <NEEDS>
assert_violation() {
  local name="$1" rule="$2" needle="$3" out status
  out="$(NEEDS="$4" SKIP_ALLOWED="${SKIP_ALLOWED:-}" NEVER_ACQUIRED="${NEVER_ACQUIRED:-}" bash "${CHECKER}" 2>&1)"
  status=$?
  if [ "${status}" -eq 1 ] \
     && grep -qF -- "${needle}" <<< "$(grep "^${rule}: " <<< "${out}")"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit 1 and a %s finding containing: %s\n     got exit %s:\n%s\n' \
      "${name}" "${rule}" "${needle}" "${status}" "${out}"
  fi
}

# assert_unset <name> -- NEEDS not in the environment at all.
assert_unset() {
  local name="$1" out status
  out="$(env -u NEEDS bash "${CHECKER}" 2>&1)"
  status=$?
  if [ "${status}" -eq 1 ] && grep -q '^SHARD002: ' <<< "${out}"; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     expected exit 1 and SHARD002, got exit %s:\n%s\n' "${name}" "${status}" "${out}"
  fi
}

# --- Green -------------------------------------------------------------------

assert_clean 'three shards that all succeeded pass' \
  "$(needs_json checks success tests success browser success)"

assert_clean 'one shard that succeeded passes' \
  "$(needs_json checks success)"

# #1362: the browser gate is two shards whose ids end in a digit after a hyphen.
assert_clean 'four shards, the browser gate in two, that all succeeded pass' \
  "$(needs_json checks success tests success browser-1 success browser-2 success)"

assert_clean 'the layout does not matter: compact JSON passes' \
  '{"checks":{"result":"success","outputs":{}},"browser-gate":{"result":"success","outputs":{}}}'

# --- Red: every result that is not success ------------------------------------

assert_violation 'a failed shard fails, and is named' SHARD001 \
  "the shard 'tests' ended as 'failure'" \
  "$(needs_json checks success tests failure browser success)"

assert_violation 'a cancelled shard fails (a job past its own stop ends as cancelled)' SHARD001 \
  "the shard 'browser' ended as 'cancelled'" \
  "$(needs_json checks success tests success browser cancelled)"

# The case the whole job exists for: GitHub counts a skipped required check as
# passing, so a shard that never ran must not be read as one that passed.
assert_violation 'a SKIPPED shard fails' SHARD001 \
  "the shard 'checks' ended as 'skipped'" \
  "$(needs_json checks skipped tests success browser success)"

assert_violation 'every shard skipped fails' SHARD001 \
  "the shard 'browser' ended as 'skipped'" \
  "$(needs_json checks skipped tests skipped browser skipped)"

assert_violation 'the LAST shard failing fails (not only the first is read)' SHARD001 \
  "the shard 'browser' ended as 'failure'" \
  "$(needs_json checks success tests success browser failure)"

# #1362: the second browser half is the last shard, and a half of the gate
# that never ran must not pass because the other half did.
assert_violation 'one half of the browser gate failing fails, and is named' SHARD001 \
  "the shard 'browser-2' ended as 'failure'" \
  "$(needs_json checks success tests success browser-1 success browser-2 failure)"

assert_violation 'one half of the browser gate skipped fails' SHARD001 \
  "the shard 'browser-1' ended as 'skipped'" \
  "$(needs_json checks success tests success browser-1 skipped browser-2 success)"

assert_violation 'the FIRST shard failing fails (not only the last is read)' SHARD001 \
  "the shard 'checks' ended as 'failure'" \
  "$(needs_json checks failure tests success browser success)"

assert_violation 'a result that is not one of the four fails' SHARD001 \
  "the shard 'tests' ended as 'neutral'" \
  "$(needs_json checks success tests neutral)"

assert_violation 'an empty result fails' SHARD001 \
  "the shard 'tests' ended as '(empty)'" \
  "$(needs_json checks success tests '')"

assert_violation 'a result that merely contains the word fails' SHARD001 \
  "the shard 'tests' ended as 'unsuccess'" \
  "$(needs_json checks success tests unsuccess)"

# --- Red: nothing to read, the vacuous pass ----------------------------------

assert_violation 'no shard at all fails: a job that needs nothing proves nothing' SHARD002 \
  'no shard result in NEEDS' '{}'

assert_violation 'an empty NEEDS fails' SHARD002 'no shard result in NEEDS' ''

assert_unset 'an unset NEEDS fails'

assert_violation 'text that is not toJSON(needs) fails' SHARD002 \
  'no shard result in NEEDS' 'success'

# A result under a key the checker cannot read must not be left out of the
# verdict: here one of the two is a failure it would otherwise never see.
assert_violation 'a result it cannot read is refused, not skipped' SHARD002 \
  'NEEDS holds 2 results and 1 could be read' \
  '{"checks":{"result":"success","outputs":{}},"a.shard":{"result":"failure","outputs":{}}}'

# --- #3615: the one shard the iOS filter may skip ------------------------------
#
# The `rules` job sets SKIP_ALLOWED=ios only when the `changes` job succeeded
# and found no path that asks for the iOS build. That allowance passes a
# SKIPPED `ios` and nothing else: the case the check must still fail on is the
# `ios` job that ran and went red, and every other shard stays as strict.

SKIP_ALLOWED=ios assert_clean 'an allowed shard that was skipped passes (#3615)' \
  "$(needs_json changes success checks success ios skipped)"

SKIP_ALLOWED=ios assert_clean 'an allowed shard that ran and succeeded passes (#3615)' \
  "$(needs_json changes success checks success ios success)"

SKIP_ALLOWED=ios assert_violation 'an allowed shard that ran and FAILED still fails (#3615)' SHARD001 \
  "the shard 'ios' ended as 'failure'" \
  "$(needs_json changes success checks success ios failure)"

SKIP_ALLOWED=ios assert_violation 'an allowed shard that was CANCELLED still fails (#3615)' SHARD001 \
  "the shard 'ios' ended as 'cancelled'" \
  "$(needs_json changes success checks success ios cancelled)"

SKIP_ALLOWED=ios assert_violation 'the allowance is for that shard alone: another skipped fails (#3615)' SHARD001 \
  "the shard 'checks' ended as 'skipped'" \
  "$(needs_json changes success checks skipped ios skipped)"

SKIP_ALLOWED='' assert_violation 'with no allowance, a skipped ios fails as any shard does (#3615)' SHARD001 \
  "the shard 'ios' ended as 'skipped'" \
  "$(needs_json changes success checks success ios skipped)"

# An id that merely contains the allowed one is not it.
SKIP_ALLOWED=ios assert_violation 'an allowance matches the whole id, not part of it (#3615)' SHARD001 \
  "the shard 'ios-2' ended as 'skipped'" \
  "$(needs_json checks success ios-2 skipped)"

SKIP_ALLOWED=ios assert_violation 'a filter that failed fails, whatever was allowed (#3615)' SHARD001 \
  "the shard 'changes' ended as 'failure'" \
  "$(needs_json changes failure checks success ios skipped)"

# toJSON(needs) as the runner writes it carries the filter's output beside its
# result: that must neither be read as a result nor stop the count matching.
SKIP_ALLOWED=ios assert_clean 'a shard with outputs is read as one result (#3615)' \
  '{"changes":{"result":"success","outputs":{"ios":"false"}},"checks":{"result":"success","outputs":{}},"ios":{"result":"skipped","outputs":{}}}'

# #3767: the `rules` job renders SKIP_ALLOWED with format('{0} {1}', …), so
# the list arrives with a space wherever the iOS half is empty, and names the
# eleven web shards (ten until #5305) on every pull request since #4676 (#3767
# had a filter choose).
WEB_SHARDS='tests-1 tests-2 tests-3 tests-4 browser-1 browser-2 browser-3 browser-4 browser-5 browser-6 browser-7'
SKIP_ALLOWED=" ${WEB_SHARDS}" assert_clean 'the web shards skipped as allowed pass, the leading space read as none (#3767)' \
  "$(needs_json changes success checks success lint success tests-1 skipped tests-2 skipped tests-3 skipped tests-4 skipped browser-1 skipped browser-2 skipped browser-3 skipped browser-4 skipped browser-5 skipped browser-6 skipped browser-7 skipped ios success)"

SKIP_ALLOWED="ios ${WEB_SHARDS}" assert_clean 'both allowances at once pass every allowed skip (#3767)' \
  "$(needs_json changes success checks success tests-1 skipped browser-5 skipped ios skipped)"

SKIP_ALLOWED=" ${WEB_SHARDS}" assert_violation 'an allowed web shard that ran and FAILED still fails (#3767)' SHARD001 \
  "the shard 'browser-3' ended as 'failure'" \
  "$(needs_json changes success checks success tests-1 skipped browser-3 failure)"

SKIP_ALLOWED=" ${WEB_SHARDS}" assert_violation 'the web allowance does not cover lint (#3767)' SHARD001 \
  "the shard 'lint' ended as 'skipped'" \
  "$(needs_json changes success checks success lint skipped tests-1 skipped)"

for shard in ${WEB_SHARDS}; do
  SKIP_ALLOWED='ios ' assert_violation "off a pull request, a skipped ${shard} fails (#4676)" SHARD001 \
    "the shard '${shard}' ended as 'skipped'" \
    "$(needs_json changes success checks success "${shard}" skipped ios skipped)"
  SKIP_ALLOWED=" ${WEB_SHARDS}" assert_violation "on a pull request, a cancelled ${shard} still fails (#4676)" SHARD001 \
    "the shard '${shard}' ended as 'cancelled'" \
    "$(needs_json changes success checks success "${shard}" cancelled)"
done

for shard in checks lint bare-clone vps changes; do
  SKIP_ALLOWED="ios ${WEB_SHARDS}" assert_violation "a skipped ${shard} fails on a pull request too (#4676)" SHARD001 \
    "the shard '${shard}' ended as 'skipped'" \
    "$(needs_json tests-1 skipped "${shard}" skipped ios skipped)"
done

out="$(NEEDS="$(needs_json changes success tests-1 skipped)" SKIP_ALLOWED=" ${WEB_SHARDS}" bash "${CHECKER}" 2>&1)"
if grep -qxF 'tests-1: skipped, as allowed: not run for this change on this event (SKIP_ALLOWED, #3615, #4676)' <<< "${out}"; then
  pass=$((pass + 1)); printf 'ok   %s\n' 'the log names the shard that was skipped (#4676)'
else
  fail=$((fail + 1)); printf 'FAIL %s\n%s\n' 'the log names the shard that was skipped (#4676)' "${out}"
fi

# Under merge_group and push both halves are empty: a skipped test shard fails.
SKIP_ALLOWED=' ' assert_violation 'with both halves empty, a skipped web shard fails (#3767)' SHARD001 \
  "the shard 'tests-2' ended as 'skipped'" \
  "$(needs_json changes success checks success tests-2 skipped)"

# --- #3924: the shard no runner ever took --------------------------------------
#
# The `rules` job sets NEVER_ACQUIRED=ios only on a merge-queue run whose `ios`
# ended `abandoned`, with no runner and no step (scripts/never-acquired.sh).
# It passes that and nothing else: the cases it must still fail on are the
# `ios` that ran and went red or was cancelled at its stop, a skip the filter
# did not allow, and every other shard's `abandoned`.

NEVER_ACQUIRED=ios assert_clean 'a shard no runner took, abandoned, passes (#3924)' \
  "$(needs_json changes success checks success ios abandoned)"

out="$(NEEDS="$(needs_json checks success ios abandoned)" NEVER_ACQUIRED=ios bash "${CHECKER}" 2>&1)"
if grep -qxF 'ios: abandoned before any runner took it, as allowed: none of it ran (NEVER_ACQUIRED, #3924)' <<< "${out}"; then
  pass=$((pass + 1)); printf 'ok   %s\n' 'the log names the shard that never ran (#3924)'
else
  fail=$((fail + 1)); printf 'FAIL %s\n%s\n' 'the log names the shard that never ran (#3924)' "${out}"
fi

NEVER_ACQUIRED=ios assert_violation 'a named shard that ran and FAILED still fails (#3924)' SHARD001 \
  "the shard 'ios' ended as 'failure'" \
  "$(needs_json changes success checks success ios failure)"

NEVER_ACQUIRED=ios assert_violation 'a named shard CANCELLED (a runner took it, past its stop) still fails (#3924)' SHARD001 \
  "the shard 'ios' ended as 'cancelled'" \
  "$(needs_json changes success checks success ios cancelled)"

NEVER_ACQUIRED=ios assert_violation 'a named shard SKIPPED without SKIP_ALLOWED still fails (#3924)' SHARD001 \
  "the shard 'ios' ended as 'skipped'" \
  "$(needs_json changes success checks success ios skipped)"

NEVER_ACQUIRED=ios assert_violation 'the allowance is for that shard alone: another abandoned fails (#3924)' SHARD001 \
  "the shard 'browser-2' ended as 'abandoned'" \
  "$(needs_json changes success browser-2 abandoned ios abandoned)"

NEVER_ACQUIRED=ios assert_violation 'an allowance matches the whole id, not part of it (#3924)' SHARD001 \
  "the shard 'ios-2' ended as 'abandoned'" \
  "$(needs_json checks success ios-2 abandoned)"

# The workflow renders an empty step output when nothing was named.
NEVER_ACQUIRED='' assert_violation 'with nothing named, an abandoned ios fails as any shard does (#3924)' SHARD001 \
  "the shard 'ios' ended as 'abandoned'" \
  "$(needs_json changes success checks success ios abandoned)"

SKIP_ALLOWED=ios NEVER_ACQUIRED=ios assert_violation 'both allowances still fail a failed ios (#3924)' SHARD001 \
  "the shard 'ios' ended as 'failure'" \
  "$(needs_json changes success checks success ios failure)"

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
