#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/not-queue-commit.sh (#4676).
#
# It keeps a pull request's untested `Repository rules` off a merge-queue
# commit, so the case worth spending on is the pass it must not give. `gh` is a
# stub that prints the rows it is given.
#
# Run: bash scripts/not-queue-commit.test.sh

set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/not-queue-commit.sh"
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

HEAD_A=fc327971f8b3641f4c09d4a84aeaceb8d5359058
QUEUE_A=eae287af9a107274054d21c765a95866a3fb63b9
QUEUE_B=347ff269a01c5f9bb385e64fc394a25173b5776f
row() { printf 'refs/heads/gh-readonly-queue/%s\t%s' "$1" "$2"; }
QUEUE="$(row main/pr-3530-x "${QUEUE_A}")
$(row main/pr-4623-x "${QUEUE_B}")"

check() { # check <name> <ok 1|0>
  if [ "$2" = 1 ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  else
    fail=$((fail + 1))
    printf 'FAIL %s\n     exit %s\n%s\n' "$1" "${status}" "${out}"
  fi
}

# assert_exit <0|1> <words in the output> <name> <event> <head> <rows> [<gh exit>]
assert_exit() {
  : > "${WORK}/calls"
  out="$(PATH="${WORK}/bin:${PATH}" STUB_CALLS="${WORK}/calls" STUB_ROWS="$6" STUB_EXIT="${7:-0}" \
    GITHUB_REPOSITORY=openzigs/onyourleft EVENT="$4" HEAD_SHA="$5" bash "${SCRIPT}" 2>&1)"
  status=$?
  check "$3" "$([ "${status}" -eq "$1" ] && grep -qF -- "$2" <<< "${out}" && echo 1 || echo 0)"
}

assert_exit 0 "none of the merge queue's 2 commits" 'an ordinary head passes' \
  pull_request "${HEAD_A}" "${QUEUE}"
check 'it lists every page of the queue branches' \
  "$(grep -qF 'api --paginate repos/openzigs/onyourleft/git/matching-refs/heads/gh-readonly-queue/ ' "${WORK}/calls" && echo 1 || echo 0)"
assert_exit 0 "none of the merge queue's 0 commits" 'an empty queue passes' \
  pull_request "${HEAD_A}" ''

assert_exit 1 "is the merge queue's own commit on refs/heads/gh-readonly-queue/main/pr-3530-x" \
  'the tip of the first queue branch is refused' pull_request "${QUEUE_A}" "${QUEUE}"
assert_exit 1 "is the merge queue's own commit" 'the tip of the last queue branch is refused' \
  pull_request "${QUEUE_B}" "${QUEUE}"
assert_exit 1 "is the merge queue's own commit" "the tip of another branch's queue is refused" \
  pull_request "${QUEUE_A}" "$(row release/pr-1-x "${QUEUE_A}")"
assert_exit 1 "is the merge queue's own commit" 'an event it does not know is checked too' \
  workflow_dispatch "${QUEUE_A}" "${QUEUE}"

# Not a pull request's word.
assert_exit 0 'nothing to refuse' "the queue's own run is not refused its own commit" \
  merge_group '' "${QUEUE}"
check 'and no API call is made for it' "$([ -s "${WORK}/calls" ] && echo 0 || echo 1)"
assert_exit 0 'nothing to refuse' 'a push is not refused' push '' "${QUEUE}"

# What it cannot read is refused, and says to re-run.
assert_exit 1 'Re-run this job' 'a failed call is refused' pull_request "${HEAD_A}" '' 1
assert_exit 1 'Re-run this job' 'a call that failed part way is refused' \
  pull_request "${HEAD_A}" "${QUEUE}" 1
assert_exit 1 'Re-run this job' 'an answer that is not rows is refused' \
  pull_request "${HEAD_A}" '{"message":"Not Found"}'
assert_exit 1 'Re-run this job' 'a row with no SHA is refused' \
  pull_request "${HEAD_A}" "$(row main/pr-1-x '')"
assert_exit 1 'Re-run this job' 'a row of another branch is refused' \
  pull_request "${HEAD_A}" "refs/heads/main	${QUEUE_A}"
assert_exit 1 'Re-run this job' 'no head at all is refused' pull_request '' "${QUEUE}"
assert_exit 1 'Re-run this job' 'a short head is refused' pull_request eae287af9 "${QUEUE}"

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
