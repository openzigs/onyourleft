#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/web-affected.sh -- #3767.
#
# The filter decides whether a pull request runs the Vitest shards and the
# browser gate, so the case worth spending on is the skip it must not give: a
# change that can affect what they test read as one that cannot. The rule is
# pinned path by path, one class at a time, each kind of path it names and each
# it leaves out. The derived cases hold that every file a test reads by a
# literal path, and every script a web shard runs, is inside it. The git cases
# run the script for real against a throwaway repository: a pull request is
# read against the base it merges into, and every other event runs.
#
# Run: bash scripts/web-affected.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FILTER="${SCRIPT_DIR}/web-affected.sh"

pass=0
fail=0

ok() {
  pass=$((pass + 1))
  printf 'ok   %s\n' "$1"
}
not_ok() {
  fail=$((fail + 1))
  printf 'FAIL %s\n%s\n' "$1" "$2"
}

# assert_classify <expected true|false> <path> [<path> ...]
assert_classify() {
  local expected="$1" got
  shift
  got="$(printf '%s\n' "$@" | bash "${FILTER}" --classify)"
  if [ "${got}" = "${expected}" ]; then
    ok "$* -> ${expected}"
  else
    not_ok "$* -> ${expected}" "     got: ${got}"
  fi
}

# --- The rule, one path class at a time ---------------------------------------

# What they test.
assert_classify true apps/web/src/main.tsx
assert_classify true apps/web/browser/game.browser.spec.ts
assert_classify true apps/web/playwright.config.ts
assert_classify true apps/web/CLAUDE.md
assert_classify true apps/mobile/src/android/data-safety.ts
assert_classify true apps/mobile/README.md
assert_classify true apps/mobile/ios/App/App/Info.plist
assert_classify true packages/sensors/src/index.ts
assert_classify true packages/domain/package.json
assert_classify true packages/CLAUDE.md

# The instance: its source runs (its tests are `tests-2`'s, and the browser gate
# starts it), and so do its tools and its manifest.
assert_classify true apps/instance/src/server.ts
assert_classify true apps/instance/src/routes.ts
assert_classify true apps/instance/tools/migrate.ts
assert_classify true apps/instance/package.json
assert_classify true apps/instance/Dockerfile
# Its deploy files skip -- except the home deploy, which its tests read.
assert_classify false apps/instance/deploy/vps/bootstrap.sh
assert_classify true apps/instance/deploy/home/compose.yaml
assert_classify true apps/instance/deploy/image-exceptions.txt
assert_classify true apps/instance/deploy/instance.vex.json
assert_classify true apps/instance/deploy/home/deploy.sh
assert_classify true apps/instance/deploy/home/instance.env.example
assert_classify true apps/instance/deploy/home/tailscale/serve-funnel.json
# The VPS deploy's files vps-compose.test.ts reads (#3729), and not the rest.
assert_classify true apps/instance/deploy/vps/compose.yaml
assert_classify true apps/instance/deploy/vps/caddy/Caddyfile
assert_classify true apps/instance/deploy/vps/instance.env.example
assert_classify false apps/instance/deploy/vps/smoke.sh
assert_classify true apps/instance/deploy/vps/restic.compose.yaml
assert_classify true apps/instance/deploy/vps/restic/Dockerfile
assert_classify false apps/instance/deploy/vps/restic.sh
# The restore drill, whose DRILL_HOST drill-room.test.ts reads (#3885).
assert_classify true apps/instance/deploy/vps/restore-drill.sh
# And the alerting files vps-alerting.test.ts reads (#3732), and not the rest.
assert_classify true apps/instance/deploy/alerting/rules.yaml
assert_classify true apps/instance/deploy/vps/alloy/config.alloy
assert_classify true apps/instance/deploy/vps/host-metrics.sh
assert_classify false apps/instance/deploy/vps/login-push.sh
# And every VPS suite: nightly-split.test.ts lists them from the directory and
# fails on one the `vps` shard does not run (#3879).
assert_classify true apps/instance/deploy/vps/check.test.sh
assert_classify true apps/instance/deploy/vps/restore-drill.test.sh
assert_classify true apps/instance/deploy/vps/alerting.test.sh
assert_classify true apps/instance/deploy/vps/a-new-suite.test.sh

# The install and the root configuration.
assert_classify true package.json
assert_classify true pnpm-lock.yaml
assert_classify true pnpm-workspace.yaml
assert_classify true .npmrc
assert_classify true .nvmrc
assert_classify true tsconfig.json
assert_classify true tsconfig.base.json
assert_classify true eslint.config.js
assert_classify true vitest.config.ts
assert_classify true vite.config.ts
assert_classify true playwright.config.ts

# Every workflow: the suite reads several, and rules.yml is the job.
assert_classify true .github/workflows/rules.yml
assert_classify true .github/workflows/nightly.yml
assert_classify true .github/workflows/release.yml
assert_classify true .github/workflows/instance-image.yml
# The rest of .github/ is read by nothing that runs, but Dependabot's file,
# which vps-compose.test.ts reads (#3729).
assert_classify false .github/ISSUE_TEMPLATE/bug.yml
assert_classify false .github/pull_request_template.md
assert_classify true .github/dependabot.yml

# Root files the suite reads.
assert_classify true ASSETS.toml
assert_classify true README.md
assert_classify true COPYRIGHT
assert_classify true LICENSE
assert_classify true LICENSES/Apache-2.0.txt
assert_classify true .env.example
# Root files it does not.
assert_classify false CLAUDE.md
assert_classify false CONTRIBUTING.md
assert_classify false SECURITY.md
assert_classify false .prettierrc.json
assert_classify false .prettierignore
assert_classify false .spdx-exempt
assert_classify false .gitignore

# Documents: a docs-only pull request skips...
assert_classify false docs/agents/conventions.md
assert_classify false docs/agents/instance.md
assert_classify false docs/adr/0101-a-new-decision.md
assert_classify false docs/self-hosting/vps-runbooks.md
# security-txt.preflight.test.ts reads these two (#3899).
assert_classify true docs/self-hosting/vps.md
assert_classify true apps/instance/deploy/vps/lib.sh
assert_classify false docs/agents/conventions.md docs/adr/0100-route-street-names.md
# ... unless it changes one a test reads: every one directly under docs/, which
# the privacy suite scans, and each one named below it.
assert_classify true docs/privacy-policy.md
assert_classify true docs/architecture.md
assert_classify true docs/a-new-top-level-page.md
assert_classify true docs/agents/ci.md
assert_classify true docs/adr/0049-open-asset-sources-for-the-realistic-world.md
assert_classify true docs/self-hosting/home-machine.md
assert_classify true docs/moderation/terms-of-service.md
# Directly under docs/ but not Markdown: nothing scans it.
assert_classify false docs/diagram.svg

# Scripts: a scripts-only pull request skips...
assert_classify false scripts/check-pr-text.sh
assert_classify false scripts/check-shard-results.sh
assert_classify false scripts/ios-affected.sh
assert_classify false scripts/ios-affected.test.sh
assert_classify false scripts/web-affected.test.sh
assert_classify false scripts/check-pr-text.sh scripts/check-pr-text.test.sh
# ... unless it changes one a test reads or a web shard runs, or this rule.
assert_classify true scripts/check-repo-rules.sh
assert_classify true scripts/check-wiring.mjs
assert_classify true scripts/check-a11y-suite.mjs
assert_classify true scripts/web-affected.sh

# A prefix is a directory, not the start of a name, and a name is the whole
# name.
assert_classify false apps/webby/src/x.ts
assert_classify false apps/mobile-notes.txt
assert_classify false packages.txt
assert_classify false docs/apps/web/x.ts
assert_classify false apps/instance/deploy/homework/x.sh
assert_classify false scripts/web-affected.sh.bak
assert_classify false docs/agents/ci.md.orig
assert_classify false docs/adr/0049-open-asset-sources-for-the-realistic-world.md.bak
assert_classify false .github/workflows-old/rules.yml
assert_classify false nested/package.json
assert_classify false nested/README.md
# A root pattern is a root file: a case pattern's `*` matches a slash too.
assert_classify false tsconfig.d/notes.json
assert_classify false eslint.config.d/x.js

# One affecting path among many is enough, wherever it is in the list.
assert_classify true docs/a/b.md scripts/check-pr-text.sh apps/instance/src/x.ts
assert_classify true pnpm-lock.yaml docs/a/b.md
assert_classify false docs/agents/conventions.md scripts/check-pr-text.sh apps/instance/deploy/vps/check.sh
# Nothing changed is nothing that can affect them.
assert_classify false ''

# --- Derived: every package and every file a test reads is inside the rule ----
#
# Read from the tree, not written down here.

# Every workspace package and app, whoever depends on it.
for dir in "${ROOT}"/packages/*/ "${ROOT}"/apps/*/; do
  rel="${dir#"${ROOT}/"}"
  if [ "$(printf '%s\n' "${rel}package.json" | bash "${FILTER}" --classify)" = true ]; then
    ok "${rel} can affect the web shards"
  else
    not_ok "${rel} can affect the web shards" '     the rule leaves it out'
  fi
done

# Every file a test or a browser spec reads by a literal path. Three forms,
# from the test sources with their comment lines dropped (an ADR linked from a
# doc comment is not read):
#   '../../../../docs/privacy-policy.md'   resolved against the test's
#                                          directory, and from the root
#   'docs', 'agents', 'ci.md'              join() segments from the root
#   'scripts/check-wiring.mjs'             a path from the root
# A directory a test reads (no-network.test.ts lists docs/) stands for each
# file directly in it. A path that does not exist is not a read.
normalize() { # normalize <path> -- a/b/../c is a/c; prints nothing outside the root
  local IFS=/ part out=()
  for part in $1; do
    case "${part}" in
      '' | .) ;;
      ..)
        [ "${#out[@]}" -gt 0 ] || return 0
        unset 'out[${#out[@]}-1]'
        ;;
      *) out+=("${part}") ;;
    esac
  done
  printf '%s\n' "${out[*]}"
}

SOURCES="$(mktemp)"
READS="$(mktemp)"
trap 'rm -f "${SOURCES}" "${READS}"' EXIT
git -C "${ROOT}" ls-files -- 'apps/*' 'packages/*' \
  | grep -E '(\.(test|spec)\.(ts|tsx|mts|mjs|js)$|^apps/web/browser/.*\.(ts|tsx|mts|mjs|js)$)' > "${SOURCES}"

# One awk over every source: a file's code joined to one line, so a join()
# written over several lines reads as one. Prints `rel<TAB><dir><TAB><literal>`
# for a relative literal and `root<TAB><path>` for a path from the root.
# shellcheck disable=SC2016 # an awk program, not a shell expansion
(cd "${ROOT}" && LC_ALL=C xargs awk '
  function scan(buf, dir,   s, t) {
    s = buf
    while (match(s, rel)) {
      t = substr(s, RSTART + 1, RLENGTH - 2)
      print "rel\t" dir "\t" t
      s = substr(s, RSTART + RLENGTH)
    }
    s = buf
    while (match(s, seg)) {
      t = substr(s, RSTART, RLENGTH)
      gsub(/\047[[:blank:]]*,[[:blank:]]*\047/, "/", t)
      gsub(/\047/, "", t)
      print "root\t" t
      s = substr(s, RSTART + RLENGTH)
    }
    s = buf
    while (match(s, top)) {
      print "root\t" substr(s, RSTART + 1, RLENGTH - 2)
      s = substr(s, RSTART + RLENGTH)
    }
  }
  BEGIN {
    q = "[\047\"`]"
    nq = "[^\047\"`$ ]"
    rel = q "(\\.\\./)+" nq "+" q
    seg = "\047(docs|scripts|\\.github|LICENSES|README\\.md|COPYRIGHT|ASSETS\\.toml|LICENSE|\\.env\\.example)\047([[:blank:]]*,[[:blank:]]*\047[^\047$]+\047)*"
    top = q "(docs|scripts|\\.github|LICENSES)/" nq "+" q
  }
  FNR == 1 && NR > 1 { scan(buf, dir); buf = "" }
  FNR == 1 { dir = FILENAME; sub(/\/[^\/]*$/, "", dir) }
  /^[[:blank:]]*(\*|\/\/|\/\*)/ { next }
  { buf = buf " " $0 }
  END { if (NR > 0) scan(buf, dir) }
' < "${SOURCES}") | sort -u > "${READS}"

# Each read, resolved, as paths from the root that exist; a directory as the
# files directly in it.
resolved="$(
  cd "${ROOT}" || exit 1
  while IFS=$'\t' read -r kind a b; do
    if [ "${kind}" = rel ]; then
      rest="${b}"
      while [ "${rest#../}" != "${rest}" ]; do rest="${rest#../}"; done
      candidates=("$(normalize "${a}/${b}")" "$(normalize "${rest}")")
    else
      candidates=("$(normalize "${a}")")
    fi
    for path in "${candidates[@]}"; do
      [ -n "${path}" ] || continue
      if [ -f "${path}" ]; then
        printf '%s\n' "${path}"
      elif [ -d "${path}" ]; then
        git ls-files -- "${path}" | grep -E "^${path}/[^/]+$" || true
      fi
    done
  done < "${READS}" | sort -u
)"

derived=0
outside=0
while IFS= read -r path; do
  [ -n "${path}" ] || continue
  derived=$((derived + 1))
  case "${path}" in apps/web/* | apps/mobile/* | packages/*) continue ;; esac
  outside=$((outside + 1))
  if [ "$(printf '%s\n' "${path}" | bash "${FILTER}" --classify)" = true ]; then
    ok "a test reads ${path}, and the rule has it"
  else
    not_ok "a test reads ${path}, and the rule has it" \
      "     the rule leaves it out: add it to DOCS_READ or SCRIPTS_READ in scripts/web-affected.sh (read by: $(cd "${ROOT}" && xargs grep -lF -- "${path##*/}" < "${SOURCES}" 2> /dev/null | head -3 | tr '\n' ' '))"
  fi
done <<< "${resolved}"
# Non-vacuity: the scan read each form it claims to. Today these are found by
# one form alone: docs/agents/ci.md by join() segments (nightly-split.test.ts),
# compose.yaml by a relative literal (home-compose.test.ts) and ADR 0028 by a
# path from the root (racing-ceilings.test.ts).
for expected in docs/privacy-policy.md docs/agents/ci.md docs/architecture.md \
  apps/instance/deploy/home/compose.yaml scripts/check-repo-rules.sh \
  .github/workflows/rules.yml docs/adr/0028-racing-fairness.md; do
  if grep -qxF "${expected}" <<< "${resolved}"; then
    ok "the scan finds that a test reads ${expected}"
  else
    not_ok "the scan finds that a test reads ${expected}" '     it did not: the scan is reading less than it claims'
  fi
done
if [ "${outside}" -ge 20 ]; then
  ok "read ${derived} paths the tests name, ${outside} of them outside apps/web, apps/mobile and packages"
else
  not_ok 'the tests name paths outside the apps they test' "     read only ${outside}"
fi

# Every script a web shard runs through package.json: `pnpm run <name>` in
# the nine shards of rules.yml, and a scripts/ path in that script's entry.
shard_runs="$(awk '
  /^  [a-z0-9-]+:$/ { job = $1; sub(/:$/, "", job) }
  job ~ /^(tests|browser)-[0-9]+$/ && /pnpm run [a-z]/ {
    s = $0
    while (match(s, /pnpm run [a-z0-9:-]+/)) {
      print substr(s, RSTART + 9, RLENGTH - 9)
      s = substr(s, RSTART + RLENGTH)
    }
  }
' "${ROOT}/.github/workflows/rules.yml" | sort -u)"
scripts_run=0
while IFS= read -r name; do
  [ -n "${name}" ] || continue
  entry="$(grep -E "^    \"${name}\": " "${ROOT}/package.json" || true)"
  while IFS= read -r script; do
    [ -n "${script}" ] || continue
    scripts_run=$((scripts_run + 1))
    if [ "$(printf '%s\n' "${script}" | bash "${FILTER}" --classify)" = true ]; then
      ok "pnpm run ${name} runs ${script} in a web shard, and the rule has it"
    else
      not_ok "pnpm run ${name} runs ${script} in a web shard, and the rule has it" \
        '     the rule leaves it out: add it to SCRIPTS_READ in scripts/web-affected.sh'
    fi
  done < <(grep -oE 'scripts/[A-Za-z0-9._-]+' <<< "${entry}")
done <<< "${shard_runs}"
# Non-vacuity: the accessibility suite's check is one today.
if [ "${scripts_run}" -ge 1 ]; then
  ok "read ${scripts_run} scripts the web shards run"
else
  not_ok 'the web shards run a script through package.json' '     read none'
fi

# --- The decision, against a real repository ---------------------------------

WORK="$(mktemp -d)"
trap 'rm -f "${SOURCES}" "${READS}"; rm -rf "${WORK}"' EXIT
REPO="${WORK}/repo"

g() { git -C "${REPO}" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false "$@"; }
commit_file() { # commit_file <path>
  mkdir -p "${REPO}/$(dirname "$1")"
  printf '%s\n' "$RANDOM" >> "${REPO}/$1"
  g add -- "$1" && g commit --quiet -m "change $1"
}

# run_filter <name> <expected web=> <expected words in the line> [VAR=value ...]
run_filter() {
  local name="$1" expected="$2" needle="$3" out status
  shift 3
  : > "${WORK}/output"
  : > "${WORK}/summary"
  out="$(cd "${REPO}" && env -u EVENT \
    GITHUB_OUTPUT="${WORK}/output" GITHUB_STEP_SUMMARY="${WORK}/summary" "$@" \
    bash "${FILTER}" 2>&1)"
  status=$?
  if [ "${status}" -eq 0 ] \
    && [ "$(cat "${WORK}/output")" = "web=${expected}" ] \
    && grep -qF -- "${needle}" <<< "${out}" \
    && [ "$(cat "${WORK}/summary")" = "${out}" ]; then
    ok "${name}"
  else
    not_ok "${name}" "     expected exit 0, web=${expected} and '${needle}' in the line and the summary
     got exit ${status}, output '$(cat "${WORK}/output")':
${out}"
  fi
}

# pr <name> <expected> <needle> <path> [<path> ...] -- a pull request that
# changes the paths, checked out as GitHub does: the test merge into main.
pr() {
  local name="$1" expected="$2" needle="$3" path
  shift 3
  g checkout --quiet main
  g checkout --quiet -B topic
  for path in "$@"; do commit_file "${path}"; done
  g checkout --quiet main
  commit_file "docs/main-moved-on-$RANDOM.md"
  g checkout --quiet --detach main
  g merge --quiet --no-ff --no-edit topic
  run_filter "${name}" "${expected}" "${needle}" EVENT=pull_request
}

git init --quiet -b main "${REPO}"
commit_file docs/start.md
# A change on main that a pull request does not make must not count against it.
commit_file apps/web/src/main.tsx

pr 'a docs-only pull request skips, and says so' false 'SKIPPED. 2 paths changed against HEAD^1' \
  docs/agents/conventions.md docs/adr/0101-a-new-decision.md
pr 'a scripts-only pull request skips' false 'SKIPPED. 1 paths changed' scripts/check-pr-text.sh
pr 'an instance-deploy-only pull request skips' false 'SKIPPED. 2 paths changed' \
  apps/instance/deploy/vps/bootstrap.sh apps/instance/deploy/vps/check.sh
pr 'a pull request that changes apps/instance/src runs: the web tests start the instance' true \
  'among them apps/instance/src/server.ts' docs/a/b.md apps/instance/src/server.ts
pr 'a lockfile change runs' true 'among them pnpm-lock.yaml' pnpm-lock.yaml
pr 'a workflow change runs' true 'among them .github/workflows/rules.yml' .github/workflows/rules.yml
pr 'a change to the home deploy runs: the instance tests read it' true \
  'among them apps/instance/deploy/home/compose.yaml' apps/instance/deploy/home/compose.yaml
pr 'a pull request that changes apps/web runs, naming the path' true \
  'among them apps/web/src/game/x.ts' apps/web/src/game/x.ts

# A move out of apps/web is a deletion in it.
g checkout --quiet main
g checkout --quiet -B topic
mkdir -p "${REPO}/docs/old"
g mv apps/web/src/main.tsx docs/old/main.tsx && g commit --quiet -m move
g checkout --quiet --detach main
g merge --quiet --no-ff --no-edit topic
run_filter 'a file moved out of apps/web runs: the deletion counts' true \
  'among them apps/web/src/main.tsx' EVENT=pull_request

# A path git would quote (non-ASCII bytes) must still be read, not skipped.
pr 'a pull request that adds a non-ASCII path under apps/web runs' true \
  'among them apps/web/src/caf' 'apps/web/src/caf'$'\303\251''.ts'

# Every event but a pull request runs, whatever changed: the merge queue and
# main test everything.
g checkout --quiet main
commit_file docs/only-docs.md
run_filter 'a merge-queue run of docs alone runs' true "'merge_group' is not a pull request" \
  EVENT=merge_group
run_filter 'a push of docs alone runs' true "'push' is not a pull request" EVENT=push
run_filter 'the nightly schedule runs' true "'schedule' is not a pull request" EVENT=schedule
run_filter 'no event at all runs' true "'(none)' is not a pull request"

# Fails towards running: what it cannot read is never a skip.
EMPTY="${WORK}/empty"
git init --quiet -b main "${EMPTY}"
git -C "${EMPTY}" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false \
  commit --quiet --allow-empty -m root
out="$(cd "${EMPTY}" && GITHUB_OUTPUT="${WORK}/output-empty" EVENT=pull_request bash "${FILTER}")"
if [ "$(cat "${WORK}/output-empty")" = 'web=true' ] && grep -qF 'could not be read' <<< "${out}"; then
  ok 'a pull request whose base cannot be read runs'
else
  not_ok 'a pull request whose base cannot be read runs' "     got: $(cat "${WORK}/output-empty"): ${out}"
fi
# A diff that fails is not a skip: a git whose diff errors, every other
# command passed through to the real one.
mkdir -p "${WORK}/faildiff"
real_git="$(command -v git)"
cat > "${WORK}/faildiff/git" << SHIM
#!/usr/bin/env bash
for a in "\$@"; do [ "\$a" = diff ] && exit 128; done
exec "${real_git}" "\$@"
SHIM
chmod +x "${WORK}/faildiff/git"
pr 'a docs pull request skips without the shim' false 'SKIPPED' docs/notes/before-the-shim.md
run_filter 'a diff that cannot be read runs' true 'The diff against' \
  EVENT=pull_request PATH="${WORK}/faildiff:${PATH}"

# A usage error is not a decision.
if bash "${FILTER}" --nonsense > /dev/null 2>&1; then
  not_ok 'an unknown argument is refused' '     it exited 0'
else
  ok 'an unknown argument is refused'
fi

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
