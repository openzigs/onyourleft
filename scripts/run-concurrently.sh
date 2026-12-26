#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# run-concurrently.sh — run several commands at once, and fail if ANY of them
# fails. #651.
#
# Most of CI's checks are single-threaded, and one after another they leave
# most of a runner idle. So one step of the `checks` shard (docs/agents/ci.md
# §4c) runs them concurrently, and this is the one place that is done. ⚠️ Until
# #1285 `Repository rules` was ONE job and this was the only way it used more
# than one CPU; since then the long halves are shards on runners of their own,
# and this is still how the short ones share theirs.
#
# ⚠️ A concurrent step is a gate removed if its failure can be swallowed, and
# the two ordinary ways of writing one both swallow it: `a & b & wait` exits 0
# whatever `a` and `b` did, and `a | prefix &` reports the PREFIXER's status.
# So each command runs in a subshell with `pipefail`, every process id is
# waited on by itself, and the step exits non-zero when any one of them did.
# Nothing is killed early: a sequential job stops at its first failure, and this
# lets every command finish, so one run reports every failure at once.
#
# Output stays readable in two ways. Every line is printed as it arrives,
# prefixed with its command's label — so a job that is cancelled at its timeout
# still has a log saying how far each command got. And the full output of each
# command that FAILED is printed again at the end, unprefixed and in one piece,
# under its label.
#
# WARN_PAST_S (#4800), when a step sets it: the step's time, which is its
# longest command's, is said on a line of its own, and past that many seconds a
# `::warning` annotation says it on the run's summary page while the run is
# still green. It is apps/web/browser/near-stop-reporter.ts's way (#4797), in
# bash for the shard that installs nothing. It never changes the exit status: a
# slow green step is a reason to make it room, and the job's stop is what fails.
#
# Usage: [WARN_PAST_S=N] scripts/run-concurrently.sh LABEL COMMAND [LABEL COMMAND ...]
#        Each COMMAND is run by `bash -c`, from the current directory.
# Exit:  0 when every command exited 0; 1 when any did not; 2 on a usage error —
#        including no commands at all, because running nothing is not a pass,
#        and a WARN_PAST_S that is not whole seconds.

set -uo pipefail

if (($# == 0 || $# % 2 != 0)); then
  printf 'usage: %s LABEL COMMAND [LABEL COMMAND ...]\n' "${0##*/}" >&2
  printf 'run-concurrently: expected label/command pairs, got %d argument(s)\n' "$#" >&2
  exit 2
fi

if [[ -n ${WARN_PAST_S:-} && ! $WARN_PAST_S =~ ^[1-9][0-9]*$ ]]; then
  printf 'run-concurrently: WARN_PAST_S is not a whole number of seconds: %s\n' "$WARN_PAST_S" >&2
  exit 2
fi

logs="$(mktemp -d)"
trap 'rm -rf "$logs"' EXIT

labels=()
pids=()
started=()

# prefix LABEL — copy stdin to stdout a line at a time, each line labelled. A
# last line with no newline is still printed.
#
# One exception (#3879): a line that is a bare `::warning::` workflow command
# keeps the command at the start of the line, with the label after it, so
# GitHub still shows it as an annotation. Every other workflow command stays
# behind its label, where the runner does not read it.
prefix() {
  local line
  while IFS= read -r line || [[ -n $line ]]; do
    if [[ $line == '::warning::'* ]]; then
      printf '::warning::[%s] %s\n' "$1" "${line#'::warning::'}"
    else
      printf '[%s] %s\n' "$1" "$line"
    fi
  done
}

index=0
while (($# > 0)); do
  label="$1"
  command="$2"
  shift 2
  if [[ -z $label || -z $command ]]; then
    printf 'run-concurrently: an empty label or command (pair %d)\n' "$((index + 1))" >&2
    exit 2
  fi
  labels+=("$label")
  started+=("$SECONDS")
  printf '[%s] $ %s\n' "$label" "$command"
  (
    set -o pipefail
    bash -c "$command" 2>&1 | tee "${logs}/${index}" | prefix "$label"
    status=$?
    printf '%s\n' "$SECONDS" > "${logs}/${index}.end"
    exit "$status"
  ) &
  pids+=("$!")
  index=$((index + 1))
done

statuses=()
for i in "${!pids[@]}"; do
  wait "${pids[$i]}"
  statuses+=("$?")
done

failed=0
longest=0
printf '\nrun-concurrently: %d command(s)\n' "${#labels[@]}"
for i in "${!labels[@]}"; do
  # Whole seconds, from the command starting to its output closing.
  ended="$(cat "${logs}/${i}.end" 2>/dev/null || printf '%s' "$SECONDS")"
  elapsed=$((ended - started[i]))
  if ((elapsed >= longest)); then
    longest=$elapsed
    longest_label="${labels[$i]}"
  fi
  if ((statuses[i] == 0)); then
    printf '  ok      %-44s %4d s\n' "${labels[$i]}" "$elapsed"
  else
    printf '  FAILED  %-44s %4d s  exit %d\n' "${labels[$i]}" "$elapsed" "${statuses[$i]}"
    failed=$((failed + 1))
  fi
done

if [[ -n ${WARN_PAST_S:-} ]]; then
  took="The step took ${longest} s, its longest command '${longest_label}'; it warns past ${WARN_PAST_S} s — #4800."
  if ((longest > WARN_PAST_S)); then
    took+=" Make it room before a slow runner reaches the job's stop (docs/agents/ci.md §4c says how). Do not raise the stop."
    # `CI`, as near-stop-reporter.ts reads it.
    if [[ ${CI:-} == true ]]; then
      # No comma in the title: the runner splits a command's properties on it.
      printf '::warning title=A concurrent step took %d s and warns past %d s::%s\n' "$longest" "$WARN_PAST_S" "$took"
    fi
  fi
  printf '%s\n' "$took"
fi

for i in "${!labels[@]}"; do
  if ((statuses[i] != 0)); then
    printf '\n----- %s: exit %d, its whole output -----\n' "${labels[$i]}" "${statuses[$i]}"
    cat "${logs}/${i}"
  fi
done

if ((failed > 0)); then
  printf '\nrun-concurrently: %d of %d command(s) failed\n' "$failed" "${#labels[@]}" >&2
  exit 1
fi
exit 0
