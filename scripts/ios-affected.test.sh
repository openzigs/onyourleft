#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/ios-affected.sh -- #3615.
#
# The filter decides whether the required check builds the iOS app, so the
# case worth spending on is the skip it must not give: a change to the native
# project or the install read as one that asks for no build. The rule is pinned
# path by path, each kind of path it names and each it leaves out, and since
# #4676 the derived case holds, for every workspace package the app is built
# from, that its manifest asks for the build and its source does not. The
# git cases run the script for real against a throwaway repository, one per
# event, and the ones that cannot read their base must build.
#
# Run: bash scripts/ios-affected.test.sh

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
FILTER="${SCRIPT_DIR}/ios-affected.sh"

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

# --- The rule, path by path ---------------------------------------------------

# What asks for the build: each kind of path the rule names.
assert_classify true apps/mobile/ios/App/App/Info.plist
assert_classify true apps/mobile/ios/App/App.xcodeproj/project.pbxproj
assert_classify true apps/mobile/capacitor.config.ts
assert_classify true apps/mobile/tools/ios-ci.mjs
assert_classify true apps/mobile/package.json
# The `Built product` step reads its export-compliance answer.
assert_classify true apps/mobile/RELEASE.md
assert_classify true apps/web/package.json
assert_classify true packages/domain/package.json
assert_classify true package.json
assert_classify true pnpm-lock.yaml
assert_classify true pnpm-workspace.yaml
assert_classify true .npmrc
assert_classify true .nvmrc
assert_classify true .github/workflows/rules.yml
assert_classify true .github/workflows/ios-release.yml
assert_classify true scripts/ios-affected.sh

# What does not: web code first, which the app is built from and which the
# nightly build covers instead since #4676.
assert_classify false apps/web/src/main.tsx
assert_classify false apps/web/index.html
assert_classify false apps/web/vite.config.ts
assert_classify false apps/web/public/licences/third-party.txt
assert_classify false apps/web/browser/ride.browser.spec.ts
assert_classify false packages/sensors/src/index.ts
assert_classify false packages/sensors/vitest.config.ts
assert_classify false tsconfig.json
assert_classify false tsconfig.base.json
assert_classify false ASSETS.toml
assert_classify false apps/instance/package.json
assert_classify false docs/agents/ci.md
assert_classify false docs/adr/0018-capacitor-for-native.md
assert_classify false apps/instance/src/server.ts
assert_classify false apps/instance/Dockerfile
assert_classify false README.md
assert_classify false CLAUDE.md
assert_classify false apps/web/CLAUDE.md
assert_classify false apps/web/src/game/README.md
assert_classify false packages/CLAUDE.md
assert_classify false packages/sensors/README.md
assert_classify false .github/workflows/nightly.yml
assert_classify false .github/workflows/release.yml
assert_classify false .github/ISSUE_TEMPLATE/bug.yml
assert_classify false scripts/check-repo-rules.sh
assert_classify false scripts/ios-affected.test.sh
assert_classify false eslint.config.js
assert_classify false vitest.config.ts
assert_classify false .prettierrc.json
assert_classify false LICENSE

# A prefix is a directory, not the start of a name.
assert_classify false apps/mobile-notes.txt
assert_classify false apps/webby/package.json
assert_classify false apps/web/package.json.bak
assert_classify false packages/package.jsonc
assert_classify false packages.txt
assert_classify false docs/apps/mobile/x.ts
assert_classify false .github/workflows/rules.yml.bak

# One affecting path among many is enough, wherever it is in the list.
assert_classify true docs/a.md apps/web/src/x.ts apps/mobile/ios/x.swift
assert_classify true pnpm-lock.yaml apps/web/src/x.ts docs/a.md
assert_classify false docs/a.md apps/web/src/x.ts packages/domain/src/x.ts README.md
# Nothing changed is nothing that can affect it.
assert_classify false ''

# --- Derived: the manifest of every package the app is built from -------------
#
# Read from the manifests, not written down here: a workspace package that
# apps/web or apps/mobile comes to depend on, outside packages/, would be a
# manifest of the install that the rule left out.
derived=0
for manifest in apps/web/package.json apps/mobile/package.json; do
  while IFS= read -r name; do
    [ -n "${name}" ] || continue
    dir=''
    for candidate in "${ROOT}"/packages/*/package.json "${ROOT}"/apps/*/package.json; do
      if grep -qF "\"name\": \"${name}\"" "${candidate}"; then
        dir="${candidate#"${ROOT}/"}"
        dir="${dir%/package.json}"
      fi
    done
    derived=$((derived + 1))
    if [ -z "${dir}" ]; then
      not_ok "${manifest}: ${name} is in the workspace" '     no package.json names it'
    else
      assert_classify true "${dir}/package.json"
      # apps/web depends on apps/mobile too, where every path counts.
      [ "${dir}" = apps/mobile ] || assert_classify false "${dir}/src/index.ts"
    fi
  done < <(grep -oE '"@onyourleft/[a-z0-9-]+": "workspace:' "${ROOT}/${manifest}" | cut -d'"' -f2)
done
# Non-vacuity: the manifests were read.
if [ "${derived}" -ge 5 ]; then
  ok "read ${derived} workspace dependencies from the two manifests"
else
  not_ok 'the manifests name workspace dependencies' "     read only ${derived}"
fi
# And every package under packages/, whoever depends on it.
for dir in "${ROOT}"/packages/*/; do
  rel="${dir#"${ROOT}/"}"
  assert_classify true "${rel}package.json"
done

# --- The decision, against a real repository ---------------------------------

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
REPO="${WORK}/repo"

g() { git -C "${REPO}" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false "$@"; }
commit_file() { # commit_file <path> -- prints the new commit
  mkdir -p "${REPO}/$(dirname "$1")"
  printf '%s\n' "$RANDOM" >> "${REPO}/$1"
  g add -- "$1" && g commit --quiet -m "change $1" && g rev-parse HEAD
}

git init --quiet -b main "${REPO}"
base="$(commit_file docs/start.md)"

# run_filter <name> <expected ios=> <expected words in the line> [VAR=value ...]
run_filter() {
  local name="$1" expected="$2" needle="$3" out status
  shift 3
  : > "${WORK}/output"
  : > "${WORK}/summary"
  out="$(cd "${REPO}" && env -u EVENT -u QUEUE_BASE -u PUSH_BASE \
    GITHUB_OUTPUT="${WORK}/output" GITHUB_STEP_SUMMARY="${WORK}/summary" "$@" \
    bash "${FILTER}" 2>&1)"
  status=$?
  if [ "${status}" -eq 0 ] \
     && [ "$(cat "${WORK}/output")" = "ios=${expected}" ] \
     && grep -qF -- "${needle}" <<< "${out}" \
     && [ "$(cat "${WORK}/summary")" = "${out}" ]; then
    ok "${name}"
  else
    not_ok "${name}" "     expected exit 0, ios=${expected} and '${needle}' in the line and the summary
     got exit ${status}, output '$(cat "${WORK}/output")':
${out}"
  fi
}

# push: against the commit main was on before.
commit_file docs/agents/ci.md > /dev/null
commit_file apps/instance/src/server.ts > /dev/null
run_filter 'a push of docs and the instance alone skips, and says so' false \
  'SKIPPED. 2 paths changed' EVENT=push PUSH_BASE="${base}"

before_web="$(g rev-parse HEAD)"
commit_file apps/web/src/main.tsx > /dev/null
commit_file packages/sensors/src/index.ts > /dev/null
run_filter 'a push of apps/web and packages source alone skips (#4676)' false \
  'SKIPPED. 2 paths changed' EVENT=push PUSH_BASE="${before_web}"

before_mobile="$(g rev-parse HEAD)"
commit_file apps/mobile/src/main.ts > /dev/null
run_filter 'a push that changes apps/mobile builds, naming the path' true \
  'among them apps/mobile/src/main.ts' EVENT=push PUSH_BASE="${before_mobile}"

# A move out of the project is a deletion in it.
moved_from="$(g rev-parse HEAD)"
mkdir -p "${REPO}/docs/old"
g mv apps/mobile/src/main.ts docs/old/main.ts && g commit --quiet -m move
run_filter 'a file moved out of apps/mobile builds: the deletion counts' true \
  'among them apps/mobile/src/main.ts' EVENT=push PUSH_BASE="${moved_from}"

# A path git would quote (non-ASCII bytes) must still be read, not skipped.
quoted_from="$(g rev-parse HEAD)"
commit_file 'apps/mobile/src/caf'$'\303\251''.ts' > /dev/null
run_filter 'a push that adds a non-ASCII path under apps/mobile builds' true \
  'among them apps/mobile/src/caf' EVENT=push PUSH_BASE="${quoted_from}"

# merge_group: against the commit the entry is queued on, whatever number of
# commits its own change has. An entry ahead of it is in that base.
queue_base="$(g rev-parse HEAD)"
commit_file pnpm-lock.yaml > /dev/null
commit_file docs/only-this-entry.md > /dev/null
run_filter 'a queue entry builds when any commit since its base changed the lockfile' true \
  'among them pnpm-lock.yaml' EVENT=merge_group QUEUE_BASE="${queue_base}"
queue_base="$(g rev-parse HEAD)"
commit_file apps/web/src/other.ts > /dev/null
run_filter 'a queue entry of apps/web source alone skips (#4676)' false \
  'SKIPPED. 1 paths changed' EVENT=merge_group QUEUE_BASE="${queue_base}"

# pull_request: the checkout is the test merge, whose first parent is the base.
target="$(g rev-parse HEAD)"
g checkout --quiet -b topic
commit_file docs/topic.md > /dev/null
g checkout --quiet main
commit_file apps/mobile/ios/App/App/Info.plist > /dev/null
g merge --quiet --no-ff --no-edit topic
run_filter 'a pull request is read against the base it merges into, not its own history' false \
  "against HEAD^1" EVENT=pull_request PUSH_BASE="${target}"
g checkout --quiet topic
commit_file apps/mobile/capacitor.config.ts > /dev/null
g checkout --quiet main
g merge --quiet --no-ff --no-edit topic
run_filter 'a pull request that changes apps/mobile builds' true \
  'among them apps/mobile/capacitor.config.ts' EVENT=pull_request
g checkout --quiet topic
commit_file apps/web/src/topic.ts > /dev/null
g checkout --quiet main
g merge --quiet --no-ff --no-edit topic
run_filter 'a pull request of apps/web source alone skips (#4676)' false \
  'SKIPPED. 1 paths changed against HEAD^1' EVENT=pull_request

# Fails towards building: what it cannot read is never a skip.
run_filter 'a push with no base (a new branch) builds' true \
  'names no base commit' EVENT=push PUSH_BASE=0000000000000000000000000000000000000000
run_filter 'a push with an empty base builds' true 'names no base commit' EVENT=push PUSH_BASE=
run_filter 'a base that cannot be fetched builds' true 'could not be read' \
  EVENT=merge_group QUEUE_BASE=1234567890abcdef1234567890abcdef12345678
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
run_filter 'a diff that cannot be read builds' true 'The diff against' \
  EVENT=push PUSH_BASE="$(cd "${REPO}" && git rev-parse HEAD~1)" PATH="${WORK}/faildiff:${PATH}"
run_filter 'the nightly schedule builds' true "'schedule' is not one" EVENT=schedule
run_filter 'no event at all builds' true "'(none)' is not one"

# A usage error is not a decision.
if bash "${FILTER}" --nonsense > /dev/null 2>&1; then
  not_ok 'an unknown argument is refused' '     it exited 0'
else
  ok 'an unknown argument is refused'
fi

printf '\n%s passed, %s failed\n' "${pass}" "${fail}"
[ "${fail}" -eq 0 ]
