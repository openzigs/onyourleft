#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# queue-proved.sh -- did the merge queue already pass this very commit? #4676.
#
# The queue runs all of .github/workflows/rules.yml on a merge commit, and the
# commit that lands on `main` IS that commit: same SHA, not a copy of it. A
# second full run on the push proved nothing new and held fifteen runners.
# .github/workflows/after-merge.yml runs this on every push to `main`, and runs
# rules.yml again only when this does not write `proved=true`.
#
# It writes `proved=true` only when GitHub lists a run of rules.yml that is ALL
# of: for exactly this SHA, on the `merge_group` event, on a queue ref for
# `main`, `completed`, and concluded `success`.
#
# ⚠️ It reads the RUN's conclusion, not the required check's. A queue run whose
# `ios` no runner took passes the check (scripts/never-acquired.sh, #3924) and
# still concludes `failure`, so the commit is run again here, where the missing
# iOS build then counts.
#
# ⚠️ It fails towards running. A commit pushed past the queue, a run that is
# still going, a failed call and an answer it cannot read are all
# `proved=false`, with the reason.
#
# Usage: SHA=<github.sha> scripts/queue-proved.sh
# It reads GITHUB_REPOSITORY, and `gh` reads GH_TOKEN (the job needs
# `actions: read`).
# Output: `proved=true` or `proved=false` appended to GITHUB_OUTPUT (stdout
# when that is unset); the reason to stdout and to GITHUB_STEP_SUMMARY.
# Exit:  0, whatever it found.

set -uo pipefail

decide() { # decide <true|false> <why>
  printf 'proved=%s\n' "$1" >> "${GITHUB_OUTPUT:-/dev/stdout}"
  local line="The full run is needed: $2"
  [ "$1" = true ] && line="The full run is SKIPPED: $2"
  printf '%s\n' "${line}"
  printf '%s\n' "${line}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
}

sha="${SHA:-}"
if ! [[ "${sha}" =~ ^[0-9a-f]{40}$ ]]; then
  decide false "'${sha}' is not a commit SHA (#4676)."
fi

# One line per run: SHA, event, ref, status, conclusion, id.
if ! rows="$(gh api \
  "repos/${GITHUB_REPOSITORY:-}/actions/workflows/rules.yml/runs?event=merge_group&head_sha=${sha}&per_page=100" \
  --jq '.workflow_runs[] | [.head_sha, .event, .head_branch, .status, .conclusion, .id] | @tsv')"; then
  decide false "the merge queue's runs of ${sha} could not be read (#4676)."
fi

# The query already filters; every field is checked again here, so an answer to
# another question is not read as a yes to this one.
run="$(awk -F '\t' -v sha="${sha}" '
  $1 == sha && $2 == "merge_group" && index($3, "gh-readonly-queue/main/") == 1 &&
    $4 == "completed" && $5 == "success" { print $6; exit }' <<< "${rows}")"

if [ -n "${run}" ]; then
  decide true "merge-queue run ${run} passed all of rules.yml on this commit, ${sha} (#4676)."
fi
decide false "no merge-queue run of ${sha} concluded success (#4676)."
