#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/lint.sh (#2272).
#
# Splitting one `eslint .` into a process per project is a gate removed twice
# over if it is done carelessly: a file that falls between the processes is
# never linted, and a process whose failure is swallowed is a red lint that
# reports green. Both look exactly like a clean run. So most cases put one
# problem in one place — inside each kind of project, outside every project,
# in the first process and in the last — and require the runner to report it,
# once, and to exit non-zero. The rest pin that eslint.config.js's ignores still
# hold, that ESLint's own failure is not a pass, that options reach every
# process, and that every process carries the memory reporter.
#
# #3741 split apps/web into several processes, which is the same gate removed
# twice over in a new place: the slices are listed in lint.sh, so a file that
# neither a slice nor the last process of apps/web takes is never linted, and a
# file two of them take is linted twice. The apps/web cases put a problem in
# each slice, and in the places only the remainder can reach, and require it
# reported once.
#
# #3878 runs the processes in lanes (LINT_LANES), side by side, and the same two
# failures are worth cases there: the lane cases at the end.
#
# Each case lints a fixture workspace with the repository's own ESLint and a
# config that imports nothing, so no type information and no plugin is needed.
#
# Run: bash scripts/lint.test.sh   (after `pnpm install`)

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINT="${SCRIPT_DIR}/lint.sh"
BIN="$(cd "${SCRIPT_DIR}/.." && pwd)/node_modules/.bin"

if [[ ! -x ${BIN}/eslint ]]; then
  printf 'lint.test.sh: %s/eslint is missing; run pnpm install first\n' "$BIN" >&2
  exit 2
fi

pass=0
fail=0
out=""
status=0
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

CLEAN='export const value = 1;'
BAD='debugger;'

# fresh — an empty fixture workspace with every kind of place a file can be:
# two apps, a package, the root, and a directory that is no project.
fresh() {
  rm -rf "${work:?}/ws"
  mkdir -p "$work/ws/apps/one" "$work/ws/apps/two" "$work/ws/packages/three" "$work/ws/scripts"
  cat >"$work/ws/eslint.config.js" <<'EOF'
export default [
  { ignores: ['**/dist/**'] },
  { files: ['**/*.ts', '**/*.tsx'] },
  { rules: { 'no-debugger': 'error', 'no-console': 'warn' } },
];
EOF
  put apps/one/a.js "$CLEAN"
  put apps/two/b.js "$CLEAN"
  put packages/three/c.js "$CLEAN"
  put root.js "$CLEAN"
  put scripts/tool.mjs "$CLEAN"
}

# put PATH CONTENT — write one fixture file.
put() {
  mkdir -p "$(dirname "$work/ws/$1")"
  printf '%s\n' "$2" >"$work/ws/$1"
}

# LANES — LINT_LANES for `run`; one lane unless a case sets it (#3878).
LANES=1

run() {
  out="$(cd "$work/ws" && PATH="${BIN}:${PATH}" LINT_LANES="$LANES" bash "$LINT" "$@" 2>&1)"
  status=$?
}

ok() {
  printf 'ok   %s\n' "$1"
  pass=$((pass + 1))
}

not_ok() {
  printf 'FAIL %s\n' "$1"
  printf '     status %s, output:\n' "$status"
  printf '%s\n' "$out" | sed 's/^/     | /'
  fail=$((fail + 1))
}

expect_status() {
  if [[ $status -eq $1 ]]; then ok "$2"; else not_ok "$2 (expected exit $1)"; fi
}

expect_output() {
  if grep -qF -- "$1" <<<"$out"; then ok "$2"; else not_ok "$2 (expected: $1)"; fi
}

# expect_count N PATTERN DESCRIPTION — PATTERN (an extended regex) matches
# exactly N lines of the output.
expect_count() {
  local seen
  seen="$(grep -cE -- "$2" <<<"$out")"
  if [[ $seen -eq $1 ]]; then ok "$3"; else not_ok "$3 (expected $1 line(s) matching $2, saw $seen)"; fi
}

# expect_reported_once FILE DESCRIPTION — the stylish formatter names a file
# with a problem on a line of its own, once per process that linted it.
expect_reported_once() {
  expect_count 1 "/ws/$1\$" "$2"
}

# --- a clean tree ----------------------------------------------------------------

fresh
run
expect_status 0 'a clean tree exits 0'
expect_output 'lint: apps/one exit 0' 'apps/one is linted in a process of its own'
expect_output 'lint: apps/two exit 0' 'apps/two is linted in a process of its own'
expect_output 'lint: packages/three exit 0' 'packages/three is linted in a process of its own'
expect_output 'lint: everything outside apps/* and packages/* exit 0' 'the rest of the tree is linted'
expect_count 4 '^lint-memory: peak heap [0-9]+ MB of a [0-9]+ MB limit, peak RSS [0-9]+ MB$' \
  'every one of the four processes reports its peak heap'

# --- one problem, in each place a file can be -------------------------------------

for file in apps/one/a.js apps/two/b.js packages/three/c.js root.js scripts/tool.mjs apps/loose.js packages/loose.js; do
  fresh
  put "$file" "$BAD"
  run
  expect_status 1 "a problem in ${file} fails the run"
  expect_reported_once "$file" "${file} is reported, and only once"
done

# --- a failure is not swallowed by what runs after it ---------------------------

fresh
put apps/one/a.js "$BAD"
run
expect_status 1 'a problem in the FIRST process fails the run although every later one is clean'
expect_output 'lint: everything outside apps/* and packages/* exit 0' \
  'the processes after a failing one still run'

fresh
put root.js "$BAD"
run
expect_status 1 'a problem in the LAST process fails the run'

# --- every file once, when every file has a problem ------------------------------

fresh
for file in apps/one/a.js apps/two/b.js packages/three/c.js root.js scripts/tool.mjs; do
  put "$file" "$BAD"
done
run
expect_status 1 'problems everywhere fail the run'
expect_count 5 '^.*/ws/.*\.m?js$' 'five files with a problem are reported five times: none is linted twice'

# --- what eslint.config.js ignores stays ignored ---------------------------------

fresh
put packages/three/dist/bundle.js "$BAD"
put dist/bundle.js "$BAD"
run
expect_status 0 'a problem in an ignored directory, inside a project or outside one, is still ignored'

# --- a project with nothing to lint ---------------------------------------------

fresh
mkdir -p "$work/ws/packages/docs-only"
printf '# notes\n' >"$work/ws/packages/docs-only/README.md"
run
expect_status 0 'a project with no file to lint passes, as it does under eslint .'

fresh
put packages/built/dist/bundle.js "$BAD"
run
expect_status 0 'a project whose every file is ignored passes, as it does under eslint .'

# --- apps/web is linted in several processes (#3741) -------------------------------

# WEB_FILES — one file in each place lint.sh's slices_of takes for apps/web, in
# the order of its slices, and the places that fall through to a later process:
# a game file no earlier slice's glob names, and a file in no slice's path.
WEB_SLICE_COUNT=7
WEB_FILES=(
  apps/web/src/game/alpha.ts # slice 1: game/[a-o]*.ts
  apps/web/src/game/Beta.tsx # slice 3 (game/): no glob of slice 1 or 2 matches a capital
  apps/web/src/game/zeta.tsx # slice 2: game/[p-z]*.tsx
  apps/web/src/game/hud/panel.ts # slice 3: game/, below the files slices 1 and 2 take
  apps/web/src/game/alpha.test.ts # slice 1 again: the glob is the extension, not the name
  apps/web/src/views/page.ts # slice 3: views/
  apps/web/browser/harness.ts # slice 4
  apps/web/src/camera/rig.ts # slice 4
  apps/web/tools/make.ts # slice 5
  apps/web/src/ride/screen.ts # slice 5
  apps/web/src/detail/card.ts # slice 6
  apps/web/src/workouts/list.ts # slice 6
  apps/web/src/brand/logo.ts # slice 7: named by no slice
  apps/web/vite.config.ts # slice 7: in the project, in no directory
  apps/web/src/game/loose.js # slice 3: the game globs are .ts and .tsx only
)

fresh_web() {
  fresh
  local file
  for file in "${WEB_FILES[@]}"; do
    put "$file" "$CLEAN"
  done
}

fresh_web
run
expect_status 0 'a clean tree with apps/web exits 0'
for n in 1 2 3 4 5 6 7; do
  expect_output "lint: apps/web slice ${n} of ${WEB_SLICE_COUNT} exit 0" "apps/web slice ${n} is linted in a process of its own"
done
expect_count 0 '^lint: apps/web exit' 'apps/web is not also linted as one process'
expect_count 11 '^lint-memory: peak heap [0-9]+ MB of a [0-9]+ MB limit, peak RSS [0-9]+ MB$' \
  'seven processes for apps/web and four for the rest each report their peak heap'

for file in "${WEB_FILES[@]}"; do
  fresh_web
  put "$file" "$BAD"
  run
  expect_status 1 "a problem in ${file} fails the run"
  expect_reported_once "$file" "${file} is reported, and only once"
done

fresh_web
for file in "${WEB_FILES[@]}"; do
  put "$file" "$BAD"
done
run
expect_status 1 'problems in every apps/web slice fail the run'
expect_count "${#WEB_FILES[@]}" '^.*/ws/apps/web/.*\.(ts|tsx|js)$' \
  'every apps/web file with a problem is reported, none of them twice'

fresh_web
put apps/web/src/brand/logo.ts "$BAD"
run
expect_status 1 'a problem in the last apps/web process fails the run although the slices before it are clean'

fresh_web
put apps/web/src/game/alpha.ts "$BAD"
run
expect_status 1 'a problem in the FIRST apps/web slice fails the run'
expect_output "lint: apps/web slice 7 of ${WEB_SLICE_COUNT} exit 0" 'the apps/web processes after a failing one still run'
expect_output 'lint: packages/three exit 0' 'so does every project after apps/web'

fresh_web
put apps/web/src/game/alpha.ts 'console.log(1);'
run --max-warnings 0
expect_status 1 'an option reaches an apps/web slice (--max-warnings 0 fails on its warning)'

fresh_web
put apps/web/dist/bundle.js "$BAD"
put apps/web/src/game/dist/bundle.js "$BAD"
run
expect_status 0 'a problem in an ignored directory inside apps/web is still ignored, in every slice'

fresh
put apps/web/src/brand/logo.ts "$CLEAN"
run
expect_status 0 'an apps/web slice with no file to lint passes, as a project with none does'
expect_output "lint: apps/web slice 1 of ${WEB_SLICE_COUNT} exit 0" 'and every slice still runs'

fresh_web
put apps/loose.js "$BAD"
run
expect_status 1 'a problem in apps/ outside every project still fails the run'
expect_reported_once apps/loose.js 'apps/loose.js is reported, and only once'

# --- ESLint's own failure -------------------------------------------------------

fresh
printf 'export default [ {\n' >"$work/ws/eslint.config.js"
run
expect_status 2 'an ESLint config that does not load fails the run with ESLint'"'"'s own status'

# --- options reach every process -------------------------------------------------

fresh
put packages/three/c.js 'console.log(1);'
run
expect_status 0 'a warning alone passes'
run --max-warnings 0
expect_status 1 'an option reaches a project'"'"'s process (--max-warnings 0 fails on its warning)'

fresh
put root.js 'console.log(1);'
run --max-warnings 0
expect_status 1 'an option reaches the last process too'

# --- NODE_OPTIONS ---------------------------------------------------------------

fresh
out="$(cd "$work/ws" && PATH="${BIN}:${PATH}" NODE_OPTIONS='--max-old-space-size=200' bash "$LINT" 2>&1)"
status=$?
expect_status 0 'a run with NODE_OPTIONS already set passes'
expect_count 4 'of a 2[0-9][0-9] MB limit' \
  'NODE_OPTIONS already set is kept beside the memory reporter, in every process'

# --- lanes (#3878) -----------------------------------------------------------------

# Side by side, the same two failures as one after another are the ones worth
# cases: a file linted by no lane or by two, and a lane's failure that the run
# does not report. So the cases above that put a problem everywhere run again
# in two lanes, as CI runs them, and the rest pin that the lanes really overlap,
# that their output does not interleave, and that a lane that dies is a failure.

# expect_blocks DESCRIPTION — every process's lines are one block: after a
# process's `lint: LABEL` header, the next `lint: ` line is that process's own
# exit line.
expect_blocks() {
  if awk '
    /^lint: / && !/ exit [0-9]+, [0-9]+ s$/ { if (open != "") bad = 1; open = substr($0, 7); next }
    /^lint: / { label = $0; sub(/^lint: /, "", label); sub(/ exit [0-9]+, [0-9]+ s$/, "", label)
                if (label != open) bad = 1; open = "" }
    END { exit (bad || open != "") }' <<<"$out"; then
    ok "$1"
  else
    not_ok "$1"
  fi
}

LANES=2
fresh_web
run
expect_status 0 "${LANES} lanes: a clean tree with apps/web exits 0"
expect_count 11 '^lint-memory: peak heap [0-9]+ MB of a [0-9]+ MB limit, peak RSS [0-9]+ MB$' \
  "${LANES} lanes: every one of the eleven processes runs and reports its peak heap"
expect_blocks "${LANES} lanes: each process's output is printed whole, never interleaved with another's"

fresh_web
for file in "${WEB_FILES[@]}" apps/one/a.js apps/two/b.js packages/three/c.js root.js scripts/tool.mjs apps/loose.js; do
  put "$file" "$BAD"
done
run
expect_status 1 "${LANES} lanes: problems everywhere fail the run"
expect_count "$((${#WEB_FILES[@]} + 6))" '^.*/ws/.*\.(ts|tsx|m?js)$' \
  "${LANES} lanes: every file with a problem is reported, none of them twice"
expect_blocks "${LANES} lanes: and the output is still one block per process"

fresh_web
put root.js "$BAD"
run
expect_status 1 "${LANES} lanes: a problem in the LAST process queued fails the run"

fresh_web
put apps/web/src/game/alpha.ts 'console.log(1);'
run --max-warnings 0
expect_status 1 "${LANES} lanes: an option reaches every process (--max-warnings 0 fails on a slice's warning)"

fresh
printf 'export default [ {\n' >"$work/ws/eslint.config.js"
run
expect_status 2 "${LANES} lanes: an ESLint config that does not load fails the run with ESLint's own status"
LANES=1

for bad_lanes in 0 two -1 ''; do
  fresh
  out="$(cd "$work/ws" && PATH="${BIN}:${PATH}" LINT_LANES="$bad_lanes" bash "$LINT" 2>&1)"
  status=$?
  if [[ -z $bad_lanes ]]; then
    expect_status 0 'an empty LINT_LANES is one lane'
  else
    expect_status 2 "LINT_LANES=${bad_lanes} is refused, not run"
    expect_output 'LINT_LANES must be a whole number from 1' "LINT_LANES=${bad_lanes} says why"
  fi
done

# A fake `eslint` first on PATH, for what the real one cannot show: whether two
# processes run at the same time, and what a lane that dies leaves behind.
fake="${work}/fake-bin"
mkdir -p "$fake"
cat >"${fake}/eslint" <<'EOF'
#!/usr/bin/env bash
last="${!#}"
case "$FAKE_ESLINT" in
  # Each process marks itself and waits for a second mark: together they pass,
  # one after another the first waits for a mark nobody makes.
  rendezvous)
    : >"${FAKE_MARKS}/${last//\//_}"
    for _ in $(seq 60); do
      [[ $(find "$FAKE_MARKS" -type f | wc -l) -ge 2 ]] && exit 0
      sleep 0.05
    done
    exit 3
    ;;
  # The first process queued is the slowest: a later one, in the other lane,
  # ends first (#3878).
  slow-first)
    [[ $last == apps/one ]] && sleep 1
    echo "linted ${last}"
    echo "warned ${last}" >&2
    exit 0
    ;;
  # The process for apps/two kills the lane that ran it.
  kill-lane)
    [[ $last == apps/two ]] && kill -9 "$PPID"
    exit 0
    ;;
esac
EOF
chmod +x "${fake}/eslint"

# run_fake MODE LANES — lint.sh with the fake eslint.
run_fake() {
  rm -rf "${work}/marks"
  mkdir -p "${work}/marks"
  out="$(cd "$work/ws" && PATH="${fake}:${PATH}" FAKE_ESLINT="$1" FAKE_MARKS="${work}/marks" \
    LINT_LANES="$2" bash "$LINT" 2>&1)"
  status=$?
}

fresh
run_fake rendezvous 2
expect_status 0 'two lanes run two processes at the same time: the first sees the second'"'"'s mark'
run_fake rendezvous 1
expect_status 3 'one lane runs them one after another: the first waits for a mark nobody makes'

# #3878: the lanes print nothing; the main shell prints each block whole, in
# queue order, so a block is never split by another lane's, even when the
# processes end together or out of order (a print lock shared by the lanes
# let two blocks interleave once on CI).
fresh
run_fake slow-first 2
expect_status 0 'two lanes, the first process the slowest: the run passes'
if [[ $(grep -E '^lint: apps/(one|two)$' <<<"$out" | tr '\n' ' ') == 'lint: apps/one lint: apps/two ' ]]; then
  ok 'and the blocks are printed in queue order, not in the order the processes ended'
else
  not_ok 'and the blocks are printed in queue order, not in the order the processes ended'
fi
slow_block="$(grep -A3 -E '^lint: apps/one$' <<<"$out" | tr '\n' '|')"
if [[ $slow_block =~ ^'lint: apps/one|linted apps/one|warned apps/one|lint: apps/one exit 0, '[0-9]+' s|'$ ]]; then
  ok 'and the slow block is whole: header, stdout, stderr, exit line'
else
  not_ok 'and the slow block is whole: header, stdout, stderr, exit line'
fi
expect_blocks 'and every block is one block'

fresh
run_fake kill-lane 2
expect_status 2 'a lane killed under its process fails the run, with ESLint'"'"'s own status'
expect_output 'lint: everything outside apps/* and packages/* exit 0' 'and the other lane still runs every process left'

printf '\n%d passed, %d failed\n' "$pass" "$fail"
((fail == 0))
