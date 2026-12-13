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
# By default they run ONE AFTER ANOTHER. Each process keeps its own heap limit,
# so the per-process peak never grows, but concurrent processes add up on the
# machine. LINT_LANES=N runs at most N at once (#3878): the main shell starts
# the next queued process whenever fewer than N are running, so a slow one does
# not hold up the queue. CI's `lint` shard runs two lanes on its four CPUs and
# 16 GB, where two of the largest processes (about 3.4 GB peak RSS each) fit
# side by side. Locally, one lane unless you ask for more.
#
# The main shell alone decides what runs and alone prints: the processes share
# no lock and no claim. #3878's first version had each lane claim the next
# process with `mkdir` and print under a `mkdir` lock, and on the Ubuntu 26.04
# runner two lanes both got through the same `mkdir`, twice (run 48505093638
# attempt 2: two blocks interleaved; run 48515469429: one process run by both
# lanes). Neither showed in 300 runs on macOS. Nothing here leans on `mkdir`,
# or any other tool, being exclusive.
#
# Every one runs even after one fails, so a run reports every problem at once,
# and the exit status is the highest any of them returned (1 for a problem, 2
# for ESLint's own failure), so nothing is swallowed. Each prints a header and,
# through scripts/lint-memory.mjs, its peak heap beside its heap limit, to
# stderr — so the margin is in every CI log and `--format json` on stdout stays
# one array per process. A process's output is held in files until it ends,
# then printed whole (the header, its stdout, its stderr) and in queue order,
# so two processes never interleave their lines.
#
# Usage: [LINT_LANES=N] scripts/lint.sh [ESLINT OPTION ...]
#        Every argument is passed to each ESLint process, e.g. `--fix`. Run it
#        from the workspace root; `eslint` must be on PATH, as `pnpm run` puts it.

set -uo pipefail

lanes="${LINT_LANES:-1}"
if [[ ! $lanes =~ ^[1-9][0-9]*$ ]]; then
  printf 'lint.sh: LINT_LANES must be a whole number from 1, not "%s"\n' "$lanes" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--import=\"${script_dir}/lint-memory.mjs\""

queue="$(mktemp -d)"
trap 'rm -rf "$queue"' EXIT
count=0

# lint LABEL ESLINT_ARGUMENT ... — queue one ESLint process: its label, and its
# arguments NUL-separated, so any argument survives as it was given.
lint() {
  printf '%s' "$1" >"${queue}/${count}.label"
  shift
  printf '%s\0' "$@" >"${queue}/${count}.args"
  count=$((count + 1))
}

# run_one N — run queued process N into files, printing nothing: its stdout, its
# stderr ending in its exit line, and last its status, written whole by a
# rename. The main shell starts it in the background and prints it.
run_one() {
  local n="$1" label arg start status
  local -a args=()
  label="$(cat "${queue}/${n}.label")"
  while IFS= read -r -d '' arg; do args+=("$arg"); done <"${queue}/${n}.args"
  start="$SECONDS"
  eslint ${args[@]+"${args[@]}"} >"${queue}/${n}.out" 2>"${queue}/${n}.err"
  status=$?
  printf 'lint: %s exit %d, %d s\n' "$label" "$status" "$((SECONDS - start))" >>"${queue}/${n}.err"
  printf '%s\n' "$status" >"${queue}/${n}.status-part"
  mv "${queue}/${n}.status-part" "${queue}/${n}.status"
}

# print_one N — print queued process N whole: its header, its stdout, then its
# stderr, as far as it got (a process whose shell was killed has no exit line).
print_one() {
  printf 'lint: %s\n' "$(cat "${queue}/${1}.label")" >&2
  [[ -e ${queue}/${1}.out ]] && cat "${queue}/${1}.out"
  [[ -e ${queue}/${1}.err ]] && cat "${queue}/${1}.err" >&2
  return 0
}

# ended N — whether started process N is over: its status is written, or its
# shell is gone without writing one (killed).
ended() {
  [[ -e ${queue}/${1}.status ]] || ! kill -0 "${pid_of[$1]}" 2>/dev/null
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

# Print each process's block in queue order once it has ended, and while
# waiting for it start the next queued ones, so that `lanes` run whenever that
# many are left. A process before N has ended already, so only N onwards can
# be running.
pid_of=()
started=0
for ((n = 0; n < count; n++)); do
  while :; do
    running=0
    for ((m = n; m < started; m++)); do
      ended "$m" || running=$((running + 1))
    done
    while ((running < lanes && started < count)); do
      run_one "$started" &
      pid_of[started]=$!
      started=$((started + 1))
      running=$((running + 1))
    done
    ended "$n" && break
    sleep 0.1
  done
  print_one "$n"
done
wait

# The highest status any process returned. A process with no status never
# finished (its shell was killed): that is ESLint's own kind of failure, 2, and
# never a pass.
worst=0
for ((n = 0; n < count; n++)); do
  status="$(cat "${queue}/${n}.status" 2>/dev/null)"
  [[ $status =~ ^[0-9]+$ ]] || status=2
  ((status > worst)) && worst=$status
done
exit "$worst"
