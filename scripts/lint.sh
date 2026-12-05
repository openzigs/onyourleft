#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# lint.sh — `pnpm run lint`: ESLint over the whole tree, one workspace project
# per process. #2272.
#
# One `eslint .` held every project's TypeScript program at once — the project
# service keeps each one it opens — and on 2026-11-06 it ran out of its 4 GB
# heap in the Checks job (run 42263160979). Each project's program now lives
# and dies in a process of its own, so the peak is the largest single project's
# rather than the sum of all of them. The rules are the same rules, from the
# same eslint.config.js, over the same files: only the process boundary moved.
#
# The processes are:
#   one for each directory under apps/ and packages/ (the workspace projects,
#   pnpm-workspace.yaml) — apps/web in several, see slices_of below (#3741) — and
#   one for everything else, which is `eslint .` told to ignore exactly those
#   directories, so a file outside every project is still linted, and linted
#   once.
# eslint.config.js's own ignores apply to every one of them: naming a directory
# on the command line does not lift a global ignore.
#
# They run ONE AFTER ANOTHER, never side by side: concurrent processes would add
# their heaps up again. Every one runs even after one fails, so a run reports
# every problem at once, and the exit status is the highest any of them
# returned (1 for a problem, 2 for ESLint's own failure), so nothing is
# swallowed. Each prints a header and, through scripts/lint-memory.mjs, its peak
# heap beside its heap limit, to stderr — so the margin is in every CI log and
# `--format json` on stdout stays one array per process.
#
# Usage: scripts/lint.sh [ESLINT OPTION ...]
#        Every argument is passed to each ESLint process, e.g. `--fix`. Run it
#        from the workspace root; `eslint` must be on PATH, as `pnpm run` puts it.

set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--import=\"${script_dir}/lint-memory.mjs\""

worst=0

# lint LABEL ESLINT_ARGUMENT ... — one ESLint process, its header and its
# status folded into `worst`.
lint() {
  local label="$1" start="$SECONDS" status
  shift
  printf 'lint: %s\n' "$label" >&2
  eslint "$@"
  status=$?
  printf 'lint: %s exit %d, %d s\n' "$label" "$status" "$((SECONDS - start))" >&2
  ((status > worst)) && worst=$status
  return 0
}

# slices_of PROJECT — the slices PROJECT is linted in, one per line, each line the
# space-separated paths (directories with a trailing slash, or globs ESLint
# expands itself) that one process takes. A project that is not listed here is
# one process. A slice takes what its paths name EXCEPT what an earlier slice
# named, and the last process of a project takes everything else in it, so no
# file can fall between the processes or be linted by two of them, and a file
# added tomorrow is linted by the last one until someone names it here.
#
# apps/web (#3741): one tsconfig.json, so one TypeScript program however the
# files are split, and every process pays for loading it: about 1.6 GB before it
# lints a file. Slicing is therefore by how many files a process lints, and the
# readings that chose these lines are in docs/agents/ci.md §4c "Lint, a project
# per process". Re-measure (the `lint-memory:` line) before moving one.
slices_of() {
  case $1 in
    apps/web)
      printf '%s\n' \
        'apps/web/src/game/[a-o]*.ts apps/web/src/game/[a-o]*.tsx' \
        'apps/web/src/game/[p-z]*.ts apps/web/src/game/[p-z]*.tsx' \
        'apps/web/src/game/ apps/web/src/views/' \
        'apps/web/browser/ apps/web/src/camera/' \
        'apps/web/tools/ apps/web/src/ride/ apps/web/src/design/ apps/web/src/shell/' \
        'apps/web/src/detail/ apps/web/src/instance/ apps/web/src/demo/ apps/web/src/workout/ apps/web/src/transfer/ apps/web/src/routing/ apps/web/src/ride-analysis/ apps/web/src/a11y/ apps/web/src/support/ apps/web/src/workouts/'
      ;;
  esac
}

# lint_project PROJECT [ESLINT OPTION ...] — PROJECT in as many processes as
# slices_of names, plus the one that takes the rest of it.
lint_project() {
  local project="$1" slice path label n=0 total
  local -a slices=() paths=() taken=()
  shift
  while IFS= read -r slice; do
    [[ -n $slice ]] && slices+=("$slice")
  done < <(slices_of "$project")
  total=$((${#slices[@]} + 1))
  for slice in ${slices[@]+"${slices[@]}"}; do
    n=$((n + 1))
    # read, not an unquoted expansion: the globs are ESLint's to expand.
    IFS=' ' read -r -a paths <<<"$slice"
    lint "${project} slice ${n} of ${total}" --no-error-on-unmatched-pattern \
      ${taken[@]+"${taken[@]}"} "$@" "${paths[@]}"
    for path in "${paths[@]}"; do taken+=(--ignore-pattern "$path"); done
  done
  if ((n == 0)); then
    label="$project"
  else
    label="${project} slice ${total} of ${total}"
  fi
  # --no-error-on-unmatched-pattern: a project with nothing to lint passes,
  # as it does under `eslint .`.
  lint "$label" --no-error-on-unmatched-pattern ${taken[@]+"${taken[@]}"} "$@" "$project"
}

projects=()
for dir in apps/*/ packages/*/; do
  [[ -d $dir ]] && projects+=("${dir%/}")
done

rest=()
for project in ${projects[@]+"${projects[@]}"}; do
  lint_project "$project" "$@"
  rest+=(--ignore-pattern "${project}/")
done
lint 'everything outside apps/* and packages/*' ${rest[@]+"${rest[@]}"} "$@" .

exit "$worst"
