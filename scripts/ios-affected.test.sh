#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Tests for scripts/ios-affected.sh -- #3615.
#
# The filter decides whether the required check builds the iOS app, so the
# case worth spending on is the skip it must not give: a change that can
# affect the app read as one that cannot. The rule is pinned path by path,
# each kind of path it names and each it leaves out, and the derived case
# holds that every workspace package the app is built from is inside it. The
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

# What the app is built from: each kind of path the rule names.
assert_classify true apps/mobile/ios/App/App/Info.plist
assert_classify true apps/mobile/ios/App/App.xcodeproj/project.pbxproj
assert_classify true apps/mobile/capacitor.config.ts
assert_classify true apps/mobile/tools/ios-ci.mjs
assert_classify true apps/mobile/package.json
# The `Built product` step reads its export-compliance answer.
assert_classify true apps/mobile/RELEASE.md
assert_classify true apps/web/src/main.tsx
assert_classify true apps/web/index.html
assert_classify true apps/web/vite.config.ts
assert_classify true apps/web/public/licences/third-party.txt
assert_classify true apps/web/package.json
assert_classify true packages/sensors/src/index.ts
assert_classify true packages/domain/package.json
assert_classify true package.json
assert_classify true pnpm-lock.yaml
assert_classify true pnpm-workspace.yaml
assert_classify true .npmrc
assert_classify true .nvmrc
assert_classify true tsconfig.json
assert_classify true tsconfig.base.json
assert_classify true ASSETS.toml
assert_classify true .github/workflows/rules.yml
assert_classify true .github/workflows/ios-release.yml
assert_classify true scripts/ios-affected.sh

# What it is not built from.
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
assert_classify false apps/webby/src/x.ts
assert_classify false packages.txt
assert_classify false docs/apps/web/x.ts
assert_classify false .github/workflows/rules.yml.bak

# One affecting path among many is enough, wherever it is in the list.
assert_classify true docs/a.md apps/instance/src/x.ts apps/web/src/x.ts
assert_classify true apps/web/src/x.ts docs/a.md
assert_classify false docs/a.md apps/instance/src/x.ts README.md
# Nothing changed is nothing that can affect it.
assert_classify false ''

# --- Derived: every package the app is built from is inside the rule ----------
#
# Read from the manifests, not written down here: a workspace package that
# apps/web or apps/mobile comes to depend on, outside packages/, would be a
# skip the rule did not mean.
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
    elif [ "$(printf '%s\n' "${dir}/src/index.ts" | bash "${FILTER}" --classify)" = true ]; then
      ok "${manifest}: ${name} (${dir}) can affect the iOS app"
    else
      not_ok "${manifest}: ${name} (${dir}) can affect the iOS app" '     the rule leaves it out'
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
  if [ "$(printf '%s\n' "${rel}package.json" | bash "${FILTER}" --classify)" = true ]; then
    ok "${rel} can affect the iOS app"
  else
    not_ok "${rel} can affect the iOS app" '     the rule leaves it out'
  fi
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
run_filter 'a push that changes apps/web builds, naming the path' true \
  'among them apps/web/src/main.tsx' EVENT=push PUSH_BASE="${before_web}"

# A move out of the app is a deletion in it.
moved_from="$(g rev-parse HEAD)"
mkdir -p "${REPO}/docs/old"
g mv apps/web/src/main.tsx docs/old/main.tsx && g commit --quiet -m move
run_filter 'a file moved out of apps/web builds: the deletion counts' true \
  'among them apps/web/src/main.tsx' EVENT=push PUSH_BASE="${moved_from}"

# A path git would quote (non-ASCII bytes) must still be read, not skipped.
quoted_from="$(g rev-parse HEAD)"
commit_file 'apps/web/src/caf'$'\303\251''.ts' > /dev/null
run_filter 'a push that adds a non-ASCII path under apps/web builds' true \
  'among them apps/web/src/caf' EVENT=push PUSH_BASE="${quoted_from}"

# merge_group: against the queue's base, so an entry ahead of this one counts.
queue_base="$(g rev-parse HEAD)"
commit_file packages/sensors/src/index.ts > /dev/null
commit_file docs/only-this-entry.md > /dev/null
run_filter 'a queue entry builds when an entry ahead of it changed a package' true \
  'among them packages/sensors/src/index.ts' EVENT=merge_group QUEUE_BASE="${queue_base}"
queue_base="$(g rev-parse HEAD)"
commit_file README.md > /dev/null
run_filter 'a queue entry of Markdown alone skips' false \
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
