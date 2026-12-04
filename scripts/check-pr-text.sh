#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# check-pr-text.sh -- REL004's patterns over text on stdin (#3726).
#
# check-repo-rules.sh rule REL004 refuses a real deployment value (a public
# address, a ping URL, a tailnet name, a key, the project's hostname) in the
# hosted deploy and the self-hosting guide. A pull request's body and its
# comments and reviews are as public as a commit and as permanent in practice,
# and no rule reads them, so a reviewer pipes them through this:
#
#   gh pr view N --json body,comments,reviews | bash scripts/check-pr-text.sh
#   gh api repos/openzigs/onyourleft/pulls/N/comments --jq '.[].body' | bash scripts/check-pr-text.sh
#
# Name `reviews` as well as `comments`: a review's body is public too, and it is
# a likely place for a pasted value. Inline review comments are not in
# `gh pr view` at all; the second line reads them from the REST endpoint, body
# only: each comment's `diff_hunk` quotes the diff, which REL004 already reads.
#
# The patterns are scripts/deploy-values.sh, the file REL004 reads: one list.
#
# JSON escapes are undone first (`\n`, `\t`, `\r`, `\"`, `\uXXXX`), because in
# `gh`'s JSON a value at the start of a line is glued to the `n` of the `\n`
# before it, which hides a pattern that needs a boundary there. A line number
# is therefore a line of the DECODED text.
#
# A finding names the line and the kind, never the value: the output is the
# kind of thing that gets pasted into a review comment.
#
# Exit: 0 clean, 1 if any value was found, 2 if stdin held nothing -- a failed
# `gh` upstream of the pipe is an empty stdin, and that must not read as clean.

set -uo pipefail

# shellcheck source=scripts/deploy-values.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/deploy-values.sh"

text="$(mktemp)"
trap 'rm -f "${text}"' EXIT

awk '{
  gsub(/\\[nrt]/, "\n")
  gsub(/\\u[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]/, " ")
  gsub(/\\["\\\/]/, " ")
  print
}' > "${text}"

if ! grep -q '[^[:space:]]' "${text}"; then
  printf 'check-pr-text: no text on stdin; nothing was checked\n' >&2
  exit 2
fi

found=0
while IFS=$'\t' read -r line kind; do
  [ -n "${line}" ] || continue
  printf 'check-pr-text: line %s: %s; edit it out of the pull request and treat a real value as leaked (#3726)\n' \
    "${line}" "$(deploy_value_describe "${kind}")"
  found=$((found + 1))
done < <(deploy_value_findings "${text}" | LC_ALL=C sort -n -k1,1)

if [ "${found}" -gt 0 ]; then
  printf '\n%s deployment value(s) found. See scripts/deploy-values.sh.\n' "${found}" >&2
  exit 1
fi

printf 'check-pr-text: clean (%s line(s) read)\n' "$(wc -l < "${text}" | tr -d ' ')"
