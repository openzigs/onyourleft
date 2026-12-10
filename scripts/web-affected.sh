#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# web-affected.sh — can this pull request affect what the Vitest suite and the
# browser gate test? #3767.
#
# `.github/workflows/rules.yml` runs the Vitest suite in four shards and the
# browser gate in five, about 40 runner-minutes, on every pull request. A pull
# request that changes only a shell script, a document or a deploy file ran
# them all the same, and added to the queue that was timing merge-queue runs
# out. The owner's request on #3767: on a PULL REQUEST, run those nine shards
# only when the change can affect what they test. The merge queue and every
# push to `main` run them whatever changed, so nothing reaches `main` untested:
# this script says so for every event but `pull_request`, and the workflow's
# `if:` says so again on its own.
#
# This is the decision. It writes `web=true` or `web=false` to $GITHUB_OUTPUT,
# and one line saying why to stdout and to $GITHUB_STEP_SUMMARY.
#
# ⚠️ It fails towards running. Anything it cannot read -- an event other than
# `pull_request`, a base commit it cannot read, a diff that errors -- is
# `web=true` with the reason, never a skip. A skip is earned only by a pull
# request's diff that was read and holds no path below. And the workflow runs
# the shards on any answer but exactly 'false', so an output this did not
# write runs them too.
#
# The rule is wide on purpose. A change can affect those shards when it
# changes any of
#
#   apps/web/**  apps/mobile/**  packages/**
#                           what they test, Markdown included: the suite reads
#                           apps/mobile/README.md and RELEASE.md
#   apps/instance/**        the instance's own tests run in `tests-2`, and the
#                           browser gate starts the instance -- except
#                           apps/instance/deploy/, which no test reads, ...
#   apps/instance/deploy/home/**
#                           ... but for the home deploy, whose compose file,
#                           deploy.sh and env template the instance's tests read
#   apps/instance/deploy/vps/compose.yaml, caddy/Caddyfile, instance.env.example
#                           ... and the VPS deploy's three files that
#                           vps-compose.test.ts reads (#3729), and the two of
#                           the off-box backup it reads too (#3731):
#                           restic.compose.yaml and restic/Dockerfile
#   .github/dependabot.yml  which vps-compose.test.ts reads too (#3729)
#   apps/instance/deploy/alerting/rules.yaml, vps/alloy/config.alloy,
#   vps/host-metrics.sh     ... and the alerting files vps-alerting.test.ts
#                           reads (#3732)
#   apps/instance/deploy/vps/restore-drill.sh
#                           ... and the restore drill, whose DRILL_HOST
#                           drill-room.test.ts holds to the client's (#3885)
#   apps/instance/deploy/vps/*.test.sh
#                           ... and the VPS suites: nightly-split.test.ts
#                           lists them from the directory and fails on one the
#                           `vps` shard does not run (#3879), so a pull
#                           request that adds an unwired suite is red on the
#                           pull request, not first in the merge queue
#   package.json  pnpm-lock.yaml  pnpm-workspace.yaml  .npmrc  .nvmrc
#                           what the install resolves, its policies and Node
#   tsconfig*.json  eslint.config.*  vite.config.*  vitest.config.*
#   vitest.workspace.*  playwright.config.*
#                           the root configuration a test run or a build reads
#   .github/workflows/**    every workflow: the suite reads several of them
#                           (nightly-split.test.ts, the release pipelines'),
#                           and rules.yml is the job itself
#   ASSETS.toml  README.md  COPYRIGHT  LICENSE  LICENSES/**  .env.example
#                           root files the suite reads
#   docs/*.md               every document directly under docs/: the privacy
#                           suite scans each one (no-network.test.ts)
#   the documents below docs/ that a test reads, named one by one in DOCS_READ
#   the scripts a test reads or a web shard runs, named in SCRIPTS_READ, and
#   this script: a change to the rule is seen to run
#
# and cannot when it changes only what is outside that: the rest of docs/
# (the agent guides, most ADRs, the self-hosting guides no test reads), the
# repository's checkers under scripts/, apps/instance/deploy/ outside home/,
# .github/ outside workflows/, and the format and agent files at the root.
#
# ⚠️ DOCS_READ and SCRIPTS_READ are lists, and a list drifts. web-affected.test.sh
# derives the files the suite reads from the test sources and fails on one the
# rule leaves out, so a test that starts to read a document goes red in the
# `checks` shard, which always runs, rather than skipping on the next pull
# request that edits it. That derivation reads literal paths; a test that
# builds one from a variable is outside it, and the merge queue is what still
# runs it.
#
# Every path of the diff is read with `--no-renames`, so a file moved out of
# apps/web/ counts as the deletion there that it is.
#
# Usage:
#   EVENT=<github.event_name> scripts/web-affected.sh
#       pull_request  the checkout is the test merge, so the base is HEAD^1:
#                     the target branch as merged with
#       anything else runs: the merge queue and `main` test every change
#   scripts/web-affected.sh --classify   (paths on stdin; prints true/false)
# Exit: 0 when it decided, either way. Non-zero only on a usage error.

set -uo pipefail

# The documents below docs/ that a test reads (web-affected.test.sh derives
# them, and fails on one missing here). An ADR's body is never edited, but an
# amendment is appended to it, and a test reads the whole file.
DOCS_READ=(
  docs/adr/0026-realistic-game-world.md
  docs/adr/0028-racing-fairness.md
  docs/adr/0029-camera-imagery-as-a-data-class.md
  docs/adr/0033-side-camera-link.md
  docs/adr/0035-model-written-ride-write-ups.md
  docs/adr/0049-open-asset-sources-for-the-realistic-world.md
  docs/adr/0084-a-scan-of-the-instances-code-is-agreed-to-in-place-by-a-narrower-agreement.md
  docs/adr/0085-ggbotnets-psx-style-cars-for-the-realistic-worlds-cars.md
  docs/adr/0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md
  docs/agents/ci.md
  docs/hosted/consumer-health-data.md
  docs/hosted/processing-agreements.md
  docs/hosted/terms-of-service.md
  docs/moderation/terms-of-service.md
  docs/self-hosting/home-machine.md
  docs/self-hosting/vps.md
  docs/validation/0002-android-shell-and-game.md
)

# The scripts a test reads, or a web shard runs through package.json (the
# accessibility suite's check in `tests-2`), and this rule.
SCRIPTS_READ=(
  scripts/check-a11y-suite.mjs
  scripts/check-repo-rules.sh
  scripts/check-wiring.mjs
  scripts/web-affected.sh
)

# affects <path> -- 0 when a change to the path can affect the web shards.
affects() {
  local named
  case "$1" in
    apps/web/* | apps/mobile/* | packages/*) return 0 ;;
    apps/instance/deploy/home/*) return 0 ;;
    # A web test reads the image exception list (#3776), so a change to it counts.
    apps/instance/deploy/image-exceptions.txt) return 0 ;;
    # home-compose.test.ts lists apps/instance/deploy/ (#3776), so the derived
    # check counts every file directly in it as read: the scan's VEX (#3934).
    apps/instance/deploy/instance.vex.json) return 0 ;;
    # vps-compose.test.ts reads these (#3729).
    apps/instance/deploy/vps/compose.yaml | apps/instance/deploy/vps/caddy/Caddyfile) return 0 ;;
    apps/instance/deploy/vps/instance.env.example) return 0 ;;
    apps/instance/deploy/vps/restic.compose.yaml | apps/instance/deploy/vps/restic/Dockerfile) return 0 ;;
    # vps-alerting.test.ts reads these (#3732).
    apps/instance/deploy/alerting/rules.yaml | apps/instance/deploy/vps/alloy/config.alloy) return 0 ;;
    apps/instance/deploy/vps/host-metrics.sh) return 0 ;;
    # drill-room.test.ts reads its DRILL_HOST (#3885).
    apps/instance/deploy/vps/restore-drill.sh) return 0 ;;
    # security-txt.preflight.test.ts runs it against the instance's reader (#3899).
    apps/instance/deploy/vps/lib.sh) return 0 ;;
    # nightly-split.test.ts lists the VPS suites from the directory (#3879).
    apps/instance/deploy/vps/*.test.sh) return 0 ;;
    .github/dependabot.yml) return 0 ;;
    apps/instance/deploy/*) return 1 ;;
    apps/instance/*) return 0 ;;
    .github/workflows/*) return 0 ;;
    LICENSES/*) return 0 ;;
    docs/* | scripts/*)
      for named in "${DOCS_READ[@]}" "${SCRIPTS_READ[@]}"; do
        [ "$1" = "${named}" ] && return 0
      done
      # Directly under docs/, and Markdown: the privacy suite scans each one.
      case "$1" in
        docs/*/*) return 1 ;;
        docs/*.md) return 0 ;;
      esac
      return 1
      ;;
    */*) return 1 ;;
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | .npmrc | .nvmrc) return 0 ;;
    tsconfig*.json) return 0 ;;
    eslint.config.* | vite.config.* | vitest.config.* | vitest.workspace.* | playwright.config.*) return 0 ;;
    ASSETS.toml | README.md | COPYRIGHT | LICENSE | .env.example) return 0 ;;
    *) return 1 ;;
  esac
}

# first_affecting -- paths on stdin; prints the first that affects the shards.
first_affecting() {
  local path
  while IFS= read -r path; do
    [ -n "${path}" ] || continue
    if affects "${path}"; then
      printf '%s\n' "${path}"
      return 0
    fi
  done
  return 1
}

if [ "${1:-}" = '--classify' ]; then
  if first_affecting > /dev/null; then echo true; else echo false; fi
  exit 0
fi
if [ "$#" -ne 0 ]; then
  echo "usage: EVENT=… $0  |  $0 --classify" >&2
  exit 2
fi

# decide <true|false> <why>
decide() {
  printf 'web=%s\n' "$1" >> "${GITHUB_OUTPUT:-/dev/null}"
  local line
  if [ "$1" = true ]; then
    line="Web tests and browser gate: run. $2"
  else
    line="Web tests and browser gate: SKIPPED. $2 The required check passes without them; the merge queue and every push to main run them whatever changed (#3767)."
  fi
  printf '%s\n' "${line}"
  printf '%s\n' "${line}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
}

if [ "${EVENT:-}" != 'pull_request' ]; then
  decide true "The event '${EVENT:-(none)}' is not a pull request, and only a pull request may skip them."
fi

base='HEAD^1'
if ! git cat-file -e "${base}^{commit}" 2> /dev/null; then
  decide true "The base commit ${base} could not be read, so every path counts."
fi

# core.quotePath=false: git quotes a path with non-ASCII bytes, a quoted path
# matches no pattern, and that would read as a skip.
if ! changed="$(git -c core.quotePath=false diff --no-renames --name-only "${base}" HEAD)"; then
  decide true "The diff against ${base} could not be read, so every path counts."
fi
count=0
[ -n "${changed}" ] && count="$(grep -c '' <<< "${changed}")"

if hit="$(first_affecting <<< "${changed}")"; then
  decide true "${count} paths changed against ${base}, among them ${hit}, which can affect what they test."
fi
decide false "${count} paths changed against ${base} and none can affect what they test (scripts/web-affected.sh names the paths that can)."
