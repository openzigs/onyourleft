#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ios-affected.sh — can this change affect the iOS app? #3615.
#
# `.github/workflows/rules.yml`'s `ios` shard builds the app for the iOS
# Simulator on the one standard macOS runner label, and on 2026-12-01 that pool
# left the job unassigned until GitHub gave up on it, again and again, turning
# the required check red on changes that could not touch the app (#3615). The
# owner's decision on #3615: the shard runs only when a change CAN affect the
# iOS app, and when it is skipped the required check still passes. The nightly
# workflow and ios-release.yml build the app every time, whatever changed.
#
# This is the decision. It writes `ios=true` or `ios=false` to $GITHUB_OUTPUT,
# and one line saying why to stdout and to $GITHUB_STEP_SUMMARY.
#
# ⚠️ It fails towards building. Anything it cannot read -- an event it does
# not know, a base commit it cannot fetch, a diff that errors -- is `ios=true`
# with the reason, never a skip. A skip is earned only by a diff that was read
# and holds no path below.
#
# The rule: a change can affect the iOS app when it changes any of
#
#   apps/mobile/**          the Capacitor project, the native project under
#                           ios/ and the CI tool the shard runs (tools/), its
#                           Markdown included: the `Built product` step reads
#                           apps/mobile/RELEASE.md's export-compliance answer
#   apps/web/**             the app IS the web build, copied in by `cap sync`
#                           -- except its Markdown, which no build reads
#   packages/**             every workspace package is a dependency of
#                           apps/web or apps/mobile (ios-affected.test.sh
#                           derives that) -- except its Markdown
#   package.json  pnpm-lock.yaml  pnpm-workspace.yaml  .npmrc  .nvmrc
#                           what the install resolves, its policies and the
#                           Node the job sets up
#   tsconfig.json  tsconfig.base.json
#                           what apps/web's tsconfig extends, which Vite reads
#   ASSETS.toml             imported raw into the web build's credits page
#   .github/workflows/rules.yml  .github/workflows/ios-release.yml
#                           the job itself, and the release build beside it
#   scripts/ios-affected.sh this rule: a change to it is seen to build
#
# and cannot when it changes only what is outside that: docs/, apps/instance/
# (apps/web imports nothing from it), the other workflows, the repository's
# checkers under scripts/, Markdown outside apps/mobile/, and the lint, format
# and test configuration at the root.
#
# Every path of the diff is read with `--no-renames`, so a file moved out of
# apps/web/ counts as the deletion there that it is.
#
# Usage:
#   EVENT=<github.event_name> QUEUE_BASE=<merge_group.base_sha> \
#   PUSH_BASE=<event.before> scripts/ios-affected.sh
#       pull_request  the checkout is the test merge, so the base is HEAD^1:
#                     the target branch as merged with
#       merge_group   QUEUE_BASE, the queue's base: every entry ahead counts
#       push          PUSH_BASE, the commit `main` was on before the push
#       anything else builds
#   scripts/ios-affected.sh --classify   (paths on stdin; prints true/false)
# Exit: 0 when it decided, either way. Non-zero only on a usage error.

set -uo pipefail

# affects <path> -- 0 when a change to the path can affect the iOS app.
affects() {
  case "$1" in
    apps/mobile/*) return 0 ;;
    apps/web/*.md | packages/*.md) return 1 ;;
    apps/web/* | packages/*) return 0 ;;
    package.json | pnpm-lock.yaml | pnpm-workspace.yaml | .npmrc | .nvmrc) return 0 ;;
    tsconfig.json | tsconfig.base.json | ASSETS.toml) return 0 ;;
    .github/workflows/rules.yml | .github/workflows/ios-release.yml) return 0 ;;
    scripts/ios-affected.sh) return 0 ;;
    *) return 1 ;;
  esac
}

# classify -- paths on stdin; prints the first that affects the app, if any.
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
  echo "usage: EVENT=… [QUEUE_BASE=…] [PUSH_BASE=…] $0  |  $0 --classify" >&2
  exit 2
fi

# decide <true|false> <why>
decide() {
  printf 'ios=%s\n' "$1" >> "${GITHUB_OUTPUT:-/dev/null}"
  local line
  if [ "$1" = true ]; then
    line="iOS simulator build: runs. $2"
  else
    line="iOS simulator build: SKIPPED. $2 The required check passes without it; the nightly run and ios-release.yml build the app whatever changed (#3615)."
  fi
  printf '%s\n' "${line}"
  printf '%s\n' "${line}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 0
}

case "${EVENT:-}" in
  pull_request) base='HEAD^1' ;;
  merge_group) base="${QUEUE_BASE:-}" ;;
  push) base="${PUSH_BASE:-}" ;;
  *) decide true "The event '${EVENT:-(none)}' is not one this filter reads, so it builds." ;;
esac

if [ -z "${base}" ] || [ -z "${base//0/}" ]; then
  decide true "The ${EVENT} event names no base commit ('${base}'), so every path counts."
fi

if ! git cat-file -e "${base}^{commit}" 2> /dev/null; then
  git fetch --no-tags --quiet --depth=1 --filter=blob:none origin "${base}" 2> /dev/null || true
fi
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
  decide true "${count} paths changed against ${base}, among them ${hit}, which can affect the iOS app."
fi
decide false "${count} paths changed against ${base} and none can affect the iOS app (scripts/ios-affected.sh names the paths that can)."
