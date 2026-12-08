#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/never-acquired.sh (#3924).
#
# What it names is an `abandoned` shard the required check then PASSES, so the
# cases worth spending on are the ones it must not name: a pull-request or
# push run, a shard that failed or was cancelled, a job a runner took, a
# record it cannot read. The case it must name is the one GitHub's API returned for
# merge-queue run 48170528377: `iOS simulator build`, cancelled, runner id 0,
# zero steps, while `toJSON(needs)` gave the verdict `abandoned` for it.
#
# `gh` is a stub on PATH that prints GH_STUB_ROWS (the TSV the script's `--jq`
# asks for), exits GH_STUB_EXIT, and logs its arguments, so the suite can say
# which API path was read and that no call was made when none should be. Each
# case reads the result back from GITHUB_OUTPUT, as the verdict step does.
#
# Run: bash scripts/never-acquired.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="${SCRIPT_DIR}/never-acquired.sh"

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
mkdir -p "${work}/bin"
cat > "${work}/bin/gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${GH_STUB_LOG}"
printf '%s' "${GH_STUB_ROWS:-}"
exit "${GH_STUB_EXIT:-0}"
STUB
chmod +x "${work}/bin/gh"

pass=0
fail=0
JOB='iOS simulator build'
TAB=$'\t'

# The other jobs of a run, as the API listed them for 48170528377.
OTHERS="Checks${TAB}success${TAB}1000172207${TAB}18
Change filter${TAB}success${TAB}1000172205${TAB}6
Repository rules${TAB}${TAB}1000172220${TAB}2"

# run_case <event> <result> <rows> [<gh exit>] -- sets `written` (GITHUB_OUTPUT),
# `out` (stdout and stderr), `status` and `calls` (the stub's log).
run_case() {
  : > "${work}/output"
  : > "${work}/gh.log"
  out="$(PATH="${work}/bin:${PATH}" EVENT="$1" RESULT="$2" GH_STUB_ROWS="$3" \
    GH_STUB_EXIT="${4:-0}" GH_STUB_LOG="${work}/gh.log" GITHUB_OUTPUT="${work}/output" \
    GITHUB_REPOSITORY=openzigs/onyourleft GITHUB_RUN_ID=48170528377 GITHUB_RUN_ATTEMPT=2 \
    bash "${SCRIPT}" ios "${JOB}" 2>&1)"
  status=$?
  written="$(cat "${work}/output")"
  calls="$(cat "${work}/gh.log")"
}

check() {
  local name="$1" ok="$2"
  if [ "${ok}" = 1 ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     exit %s, GITHUB_OUTPUT: %s\n     gh calls: %s\n%s\n' \
      "${name}" "${status}" "${written}" "${calls}" "${out}"
  fi
}

# assert_named <name> <event> <result> <rows>
assert_named() {
  run_case "$2" "$3" "$4"
  local ok=0
  [ "${status}" -eq 0 ] && [ "${written}" = 'shards=ios' ] && ok=1
  check "$1" "${ok}"
}

# assert_none <name> <event> <result> <rows> [<gh exit>]
assert_none() {
  run_case "$2" "$3" "$4" "${5:-0}"
  local ok=0
  [ "${status}" -eq 0 ] && [ "${written}" = 'shards=' ] && ok=1
  check "$1" "${ok}"
}

UNACQUIRED="${JOB}${TAB}cancelled${TAB}0${TAB}0"

# --- Named: the job no runner took, in the merge queue ------------------------

assert_named 'an abandoned merge-queue job, recorded as cancelled with runner id 0 and no step, is named' \
  merge_group abandoned "${OTHERS}
${UNACQUIRED}"

run_case merge_group abandoned "${UNACQUIRED}"
check 'it reads this run attempt'"'"'s jobs, not the latest attempt'"'"'s' \
  "$([ "$(grep -c '' <<< "${calls}")" -eq 1 ] \
    && grep -qF 'repos/openzigs/onyourleft/actions/runs/48170528377/attempts/2/jobs?per_page=100' <<< "${calls}" \
    && echo 1 || echo 0)"
check 'it says so as a warning on the run, naming the job' \
  "$(grep -qF "::warning::ios: 'iOS simulator build' was abandoned before any runner took it" <<< "${out}" && echo 1 || echo 0)"

assert_named 'a runner id the API left null counts as none' \
  merge_group abandoned "${JOB}${TAB}cancelled${TAB}${TAB}0"

# --- Not named: every other event ---------------------------------------------

assert_none 'a pull-request run is never looked up' pull_request abandoned "${UNACQUIRED}"
check 'and no API call is made for it' "$([ -z "${calls}" ] && echo 1 || echo 0)"

assert_none 'a push to main is never looked up' push abandoned "${UNACQUIRED}"
assert_none 'an empty event is never looked up' '' abandoned "${UNACQUIRED}"

# --- Not named: a result that is not a cancel -----------------------------------

assert_none 'a shard that FAILED is not looked up' merge_group failure "${UNACQUIRED}"
check 'and no API call is made for it' "$([ -z "${calls}" ] && echo 1 || echo 0)"
# What the verdict sees for a build a runner took and stopped at its stop.
assert_none 'a CANCELLED shard is not looked up: a runner took it' merge_group cancelled "${UNACQUIRED}"
check 'and no API call is made for it' "$([ -z "${calls}" ] && echo 1 || echo 0)"
assert_none 'a shard that succeeded is not named' merge_group success "${UNACQUIRED}"
assert_none 'a skipped shard is not named' merge_group skipped "${UNACQUIRED}"

# --- Not named: a job a runner took ----------------------------------------------

# A build that hung and was stopped at its `timeout-minutes`.
assert_none 'a job a runner took and cancelled at its stop is not named' \
  merge_group abandoned "${JOB}${TAB}cancelled${TAB}1000172122${TAB}7"
assert_none 'a runner id with no step is not named' \
  merge_group abandoned "${JOB}${TAB}cancelled${TAB}1000172122${TAB}0"
assert_none 'no runner id but a step is not named' \
  merge_group abandoned "${JOB}${TAB}cancelled${TAB}0${TAB}3"
assert_none 'a record that says failure, not cancelled, is not named' \
  merge_group abandoned "${JOB}${TAB}failure${TAB}0${TAB}0"

# --- Not named: a record it cannot read ------------------------------------------

assert_none 'a failed API call names nothing, and does not fail the step' \
  merge_group abandoned "${UNACQUIRED}" 1
check 'and it says the record could not be read' \
  "$(grep -qF '::warning::ios: the jobs of this run could not be read' <<< "${out}" && echo 1 || echo 0)"
assert_none 'no job of that name names nothing' merge_group abandoned "${OTHERS}"
assert_none 'an empty answer names nothing' merge_group abandoned ''
assert_none 'two jobs of that name name nothing' \
  merge_group abandoned "${UNACQUIRED}
${UNACQUIRED}"
check 'and it says it found two, not one' \
  "$(grep -qF "ios: 2 jobs named 'iOS simulator build' in this run attempt, not one" <<< "${out}" && echo 1 || echo 0)"
assert_none 'the name matches whole, not as a prefix' \
  merge_group abandoned "${JOB} (2)${TAB}cancelled${TAB}0${TAB}0"

# --- Misuse ------------------------------------------------------------------------

out="$(bash "${SCRIPT}" ios 2>&1)"
status=$?
written=''
calls=''
check 'a missing job name is a usage error, exit 2' \
  "$([ "${status}" -eq 2 ] && grep -q '^usage:' <<< "${out}" && echo 1 || echo 0)"

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
