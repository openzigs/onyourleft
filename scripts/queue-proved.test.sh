#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/queue-proved.sh (#4676).
#
# It decides whether a push to `main` is tested again, so the case worth
# spending on is the `proved=true` it must not give: a commit the merge queue
# did not pass. `gh` is a stub that prints the rows it is given.
#
# Run: bash scripts/queue-proved.test.sh

set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/queue-proved.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
pass=0
fail=0

mkdir -p "${WORK}/bin"
cat > "${WORK}/bin/gh" << 'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "${STUB_CALLS}"
printf '%s\n' "${STUB_ROWS}"
exit "${STUB_EXIT}"
STUB
chmod +x "${WORK}/bin/gh"

SHA_A=f39b982e218bd855aac69a5907d804b3981700ea
SHA_B=c0a3804b390deaa21be3b24b3a946bb8d42c2865
REF="gh-readonly-queue/main/pr-4625-${SHA_B}"

row() { # row <sha> <event> <ref> <status> <conclusion>
  printf '%s\t%s\t%s\t%s\t%s\t51098211699' "$@"
}

# assert_proved <expected true|false> <name> <rows> [<sha>] [<gh exit>]
assert_proved() {
  local expected="$1" name="$2" out status written
  : > "${WORK}/output"
  : > "${WORK}/summary"
  : > "${WORK}/calls"
  out="$(PATH="${WORK}/bin:${PATH}" STUB_CALLS="${WORK}/calls" STUB_ROWS="$3" STUB_EXIT="${5:-0}" \
    GITHUB_REPOSITORY=openzigs/onyourleft GITHUB_OUTPUT="${WORK}/output" \
    GITHUB_STEP_SUMMARY="${WORK}/summary" SHA="${4-${SHA_A}}" bash "${SCRIPT}" 2>&1)"
  status=$?
  written="$(cat "${WORK}/output")"
  if [ "${status}" -eq 0 ] && [ "${written}" = "proved=${expected}" ] \
    && [ "$(cat "${WORK}/summary")" = "${out}" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "${name}"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     exit %s, output: %s\n%s\n' "${name}" "${status}" "${written}" "${out}"
  fi
}

GOOD="$(row "${SHA_A}" merge_group "${REF}" completed success)"
assert_proved true 'a commit whose queue run succeeded is proved' "${GOOD}"
if grep -qF "repos/openzigs/onyourleft/actions/workflows/rules.yml/runs?event=merge_group&head_sha=${SHA_A}&" "${WORK}/calls"; then
  pass=$((pass + 1))
  printf 'ok   it asks for the queue runs of rules.yml on that commit\n'
else
  fail=$((fail + 1))
  printf 'FAIL it asks for the queue runs of rules.yml on that commit\n%s\n' "$(cat "${WORK}/calls")"
fi
assert_proved true 'one success among other runs of the commit is enough' \
  "$(row "${SHA_A}" merge_group "${REF}" completed failure)
${GOOD}"

assert_proved false 'a commit pushed past the queue has no run' ''
assert_proved false 'a queue run that failed, an iOS build no runner took included' \
  "$(row "${SHA_A}" merge_group "${REF}" completed failure)"
assert_proved false 'a queue run that was cancelled' \
  "$(row "${SHA_A}" merge_group "${REF}" completed cancelled)"
assert_proved false 'a queue run still going' "$(row "${SHA_A}" merge_group "${REF}" in_progress '')"
assert_proved false 'a run not completed, whatever its conclusion says' \
  "$(row "${SHA_A}" merge_group "${REF}" in_progress success)"
assert_proved false 'the success of another commit' \
  "$(row "${SHA_B}" merge_group "${REF}" completed success)"
assert_proved false 'the success of a pull-request run' \
  "$(row "${SHA_A}" pull_request "${REF}" completed success)"
assert_proved false 'the success of a queue for another branch' \
  "$(row "${SHA_A}" merge_group gh-readonly-queue/other/pr-1-x completed success)"
assert_proved false 'a call that failed, even with a row' "${GOOD}" "${SHA_A}" 1
assert_proved false 'an answer that is not rows' '{"message":"Not Found"}'
assert_proved false 'no SHA at all' "${GOOD}" ''
assert_proved false 'a short SHA' "${GOOD}" f39b982e2

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
