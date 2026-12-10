#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/check-pr-text.sh (#3726). Synthetic text only: the cases are
# scripts/deploy-values.cases.sh, the table check-repo-rules.test.sh proves
# REL004 with, piped in on stdin here.
#
# Run: bash scripts/check-pr-text.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECKER="${SCRIPT_DIR}/check-pr-text.sh"

# shellcheck source=scripts/deploy-values.sh
. "${SCRIPT_DIR}/deploy-values.sh"
# shellcheck source=scripts/deploy-values.cases.sh
. "${SCRIPT_DIR}/deploy-values.cases.sh"

pass=0
fail=0

# A case name is printed in the public CI log, so one that names a host under
# the project's domain fails, and is not printed (#3978).
ok() {
  if _dv_name_names_host "$1"; then
    not_ok "a case name names a host under the project's domain (#3978); write it with _dv_case_name"
    return
  fi
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}

not_ok() {
  fail=$((fail + 1))
  if _dv_name_names_host "$1"; then
    printf 'FAIL a case name names a host under the project'"'"'s domain (#3978); write it with _dv_case_name\n'
    return
  fi
  printf 'FAIL %s\n%s\n' "$1" "${2:-}"
}

# run_checker <stdin text>: sets `out` (stdout and stderr) and `status`.
out=""
status=0
run_checker() {
  out="$(printf '%s\n' "$1" | bash "${CHECKER}" 2>&1)"
  status=$?
}

# Every kind has a red case and a near-miss case, so a kind added to the
# library without both cannot pass here.
for kind in "${DEPLOY_VALUE_KINDS[@]}"; do
  reds=0
  misses=0
  for entry in "${DEPLOY_VALUE_RED[@]}"; do
    [ "${entry%%|*}" = "${kind}" ] && reds=$((reds + 1))
  done
  for entry in "${DEPLOY_VALUE_NEAR_MISS[@]}"; do
    [ "${entry%%|*}" = "${kind}" ] && misses=$((misses + 1))
  done
  if [ "${reds}" -gt 0 ] && [ "${misses}" -gt 0 ]; then
    ok "the case table has a red and a near-miss for ${kind}"
  else
    not_ok "the case table has a red and a near-miss for ${kind}" "     ${reds} red, ${misses} near-miss"
  fi
done

# Each red case: exit 1, a line naming the kind, and never the value. The
# value asserted absent is the case's TOKEN, the secret part itself (the
# topic, the UUID, the label, the key), not the whole URL around it: a message
# that printed only what the pattern matched must go red here too.
for entry in "${DEPLOY_VALUE_RED[@]}"; do
  kind="${entry%%|*}"
  rest="${entry#*|}"
  token="${rest%%|*}"
  text="${rest#*|}"
  name="$(_dv_case_name "${text}")"
  name="${name:0:48}"
  run_checker "${text}"
  if [ "${status}" -eq 1 ] \
    && grep -qF -- "line 1: $(deploy_value_describe "${kind}")" <<< "${out}" \
    && ! grep -qF -- "${token}" <<< "${out}"; then
    ok "refuses ${kind}: ${name}"
  else
    not_ok "refuses ${kind}: ${name}" "     exit ${status}
${out}"
  fi
done

# Each near-miss: clean, exit 0.
for entry in "${DEPLOY_VALUE_NEAR_MISS[@]}"; do
  kind="${entry%%|*}"
  text="${entry#*|}"
  name="$(_dv_case_name "${text}")"
  name="${name:0:48}"
  run_checker "${text}"
  if [ "${status}" -eq 0 ]; then
    ok "passes a ${kind} near miss: ${name}"
  else
    not_ok "passes a ${kind} near miss: ${name}" "     exit ${status}
${out}"
  fi
done

# The documented way in is `gh pr view N --json body,comments,reviews`, whose
# JSON puts a value at the start of a line right after the `n` of `\n`. A Resend key
# needs a boundary before `re_`, so without the decoding this is missed.
json_text="$(printf '{"body":"Setup notes\\n%s","comments":[{"body":"see \\u003chere\\u003e"}]}' \
  "${_dv_resend_key}")"
run_checker "${json_text}"
if [ "${status}" -eq 1 ] && grep -qF -- "line 2: $(deploy_value_describe resend)" <<< "${out}"; then
  ok "decodes gh's JSON: a key after an escaped newline is found, on line 2"
else
  not_ok "decodes gh's JSON: a key after an escaped newline is found, on line 2" "     exit ${status}
${out}"
fi

# The other escapes `gh` writes: a tab, a `&` (gh escapes `&`, `<` and
# `>`), each glued to a key that needs a boundary before `re_`, and `\/`, which
# must decode to a slash and not split an ntfy URL in two.
for json_case in 'tab|{"body":"key:\t' 'unicode|{"body":"a\u0026'; do
  json_text="$(printf '%s%s"}' "${json_case#*|}" "${_dv_resend_key}")"
  run_checker "${json_text}"
  if [ "${status}" -eq 1 ] && grep -qF -- ": $(deploy_value_describe resend);" <<< "${out}"; then
    ok "decodes gh's JSON: a key after an escaped ${json_case%%|*} is found"
  else
    not_ok "decodes gh's JSON: a key after an escaped ${json_case%%|*} is found" "     exit ${status}
${out}"
  fi
done
run_checker '{"body":"alerts go to https:\/\/ntfy.sh\/oyl-alerts-x7q2"}'
if [ "${status}" -eq 1 ] && grep -qF -- "line 1: $(deploy_value_describe ntfy)" <<< "${out}"; then
  ok "decodes gh's JSON: an escaped slash is a slash"
else
  not_ok "decodes gh's JSON: an escaped slash is a slash" "     exit ${status}
${out}"
fi

# Several findings: every one reported, in line order.
run_checker "$(printf 'clean line\n%s\n%s\n' "${DEPLOY_VALUE_RED[0]##*|}" "${DEPLOY_VALUE_RED[8]##*|}")"
if [ "${status}" -eq 1 ] \
  && [ "$(grep -c '^check-pr-text: line ' <<< "${out}")" -eq 2 ] \
  && [ "$(grep -m1 '^check-pr-text: line ' <<< "${out}" | cut -d' ' -f3)" = '2:' ]; then
  ok "reports every finding, in line order"
else
  not_ok "reports every finding, in line order" "     exit ${status}
${out}"
fi

# An empty stdin is what a failed `gh` upstream of the pipe sends: not clean.
out="$(bash "${CHECKER}" < /dev/null 2>&1)"
status=$?
if [ "${status}" -eq 2 ] && grep -qF 'no text on stdin' <<< "${out}"; then
  ok "an empty stdin exits 2, not clean"
else
  not_ok "an empty stdin exits 2, not clean" "     exit ${status}
${out}"
fi

# Input that is not text cannot be read whole: a NUL byte ends awk's line, and
# UTF-16 puts one beside every ASCII character. Exit 2, never clean, and never
# the value. (#3737)
for nontext in nul utf16; do
  if [ "${nontext}" = nul ]; then
    out="$(printf 'notes\000 and then OYL_PUBLIC_ADDRESS=203.0.114.7\n' | bash "${CHECKER}" 2>&1)"
  else
    out="$(printf 'OYL_PUBLIC_ADDRESS=203.0.114.7\n' | iconv -f UTF-8 -t UTF-16 | bash "${CHECKER}" 2>&1)"
  fi
  status=$?
  if [ "${status}" -eq 2 ] && grep -qF 'holds a NUL byte' <<< "${out}" \
    && ! grep -qF 'clean' <<< "${out}" && ! grep -qF '203.0.114.7' <<< "${out}"; then
    ok "stdin with a NUL byte (${nontext}) exits 2, not clean"
  else
    not_ok "stdin with a NUL byte (${nontext}) exits 2, not clean" "     exit ${status}
${out}"
  fi
done

# A pattern library that does not load, or fails, must not read as clean: a
# copy of the script beside no library, then beside one missing a kind.
scratch="$(mktemp -d)"
cp "${CHECKER}" "${scratch}/check-pr-text.sh"
out="$(printf 'OYL_PUBLIC_ADDRESS=203.0.114.7\n' | bash "${scratch}/check-pr-text.sh" 2>&1)"
status=$?
if [ "${status}" -eq 2 ] && grep -qF 'did not load' <<< "${out}" && ! grep -qF 'clean' <<< "${out}"; then
  ok "a pattern library that does not load exits 2, not clean"
else
  not_ok "a pattern library that does not load exits 2, not clean" "     exit ${status}
${out}"
fi
sed 's/^_dv_resend() {/_dv_resend_renamed() {/' "${SCRIPT_DIR}/deploy-values.sh" > "${scratch}/deploy-values.sh"
out="$(printf 'nothing to find here\n' | bash "${scratch}/check-pr-text.sh" 2>&1)"
status=$?
if [ "${status}" -eq 2 ] && grep -qF 'failed; nothing was checked' <<< "${out}" && ! grep -qF 'clean' <<< "${out}"; then
  ok "a pattern library that fails exits 2, not clean"
else
  not_ok "a pattern library that fails exits 2, not clean" "     exit ${status}
${out}"
fi
rm -rf "${scratch}"

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
