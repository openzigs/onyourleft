# Commands

Part of the agent instructions. The root [`CLAUDE.md`](../../CLAUDE.md) is the index; this file
carries §4 "Commands" and §4a, moved out of it verbatim on 2026-10-05 so that it is read when it is needed
rather than loaded into every session. **Read it when you need a command beyond the handful in the root, want to know what a check prints or enforces (the rule tables: LIC, ADR, SPIKE, REL, XML, SH, ASSET, ENV, DOC, DEP), or the stack table.**

It has the same authority as the root file. Where the text below says "this file" or
"CLAUDE.md", it means the root index and the files under `docs/agents/` together; a bare
"§4c" is found through the topic map in the root.

---

## 4. Commands

⚠️ Until #1170 the root's §4 opened with the paragraph below; the commands it introduces are the
code block that stayed in the root:

Every command, what it prints and what it enforces is [`docs/agents/commands.md`](commands.md) §4a — **read it
literally**: a command listed there has been run, and nothing else may be quoted as if it had. What
CI runs is [`docs/agents/ci.md`](ci.md) §4c. The ones nearly every change needs (Node 26 from `.nvmrc`,
pnpm 11 from `packageManager` through `corepack enable pnpm`):

**Read this section literally.** Commands are split into ones that work **today** and ones that do
not exist yet. A documented command nobody has run is the most expensive kind of wrong, because every
downstream issue's acceptance criteria depend on these.

### 4a. Works today — executed and observed to succeed on 2026-09-05

**Bare clone — bash and coreutils only, no install, no network:**

```bash
# Enforce the repository rules that are checkable by path.
# Exits 0 clean; exits 1 listing each violation by rule id.
bash scripts/check-repo-rules.sh

# Test the checker itself. Fixture-driven; 218 cases, printed by the run on
# 2026-09-29. ⚠️ This said 115 until #357, 168 until #416, 182 until #378,
# 195 until #493 and 206 until #864, and has been stale every single time somebody quoted it —
# the number is what the suite prints, so read the run rather than this line.
bash scripts/check-repo-rules.test.sh

# The hosted-secret paths REL003 refuses (#3738), at the points that see a path
# before CI does. `staged` and `pre-push` are what the tracked hooks in
# .githooks/ run, and they also run REL004's content rule over the staged copy
# and each pushed commit's files: turn them on once per clone with the line
# below. `range` is what CI runs over every commit of a pull request, paths
# only (section 4c "Secret paths added in the range -- #3738"). Exits 0 clean,
# 1 on a finding, 2 when the check could not run. Its cases are in
# check-repo-rules.test.sh.
git config core.hooksPath .githooks
bash scripts/check-secret-paths.sh range origin/main HEAD

# Verify the licence texts are byte-identical to the canonical ones, by
# reproducing the two SHA-256 digests recorded in docs/adr/0001-licence.md.
# The digests are read out of the ADR rather than duplicated in the script, and
# a required digest that is missing fails — checking nothing is not a pass.
bash scripts/check-licence-hashes.sh

# Test that checker. Fixture-driven; 16 cases.
bash scripts/check-licence-hashes.test.sh

# Every environment variable the code reads is listed in .env.example.
# Exits 1 naming the file and the variable. A missing .env.example also fails —
# a template that is not there documents nothing.
bash scripts/check-env-example.sh

# Test that checker. Fixture-driven; 23 cases on 2026-10-03 (22 until #1075's
# review added the `bash -e` case) — the count is what the run prints.
bash scripts/check-env-example.test.sh

# Every relative link in the documentation points at something. RELATIVE ONLY —
# an https:// target is not checked and must not be, because that needs the
# network and would turn a bare-clone gate into one that fails on an aeroplane.
# A dead external link is a real problem and is not this script's.
bash scripts/check-doc-links.sh

# Test that checker. Fixture-driven; 28 cases.
bash scripts/check-doc-links.test.sh

# REL004's patterns over a pull request's text (#3726): a public address, a
# ping URL, an ntfy topic, a tailnet name, a Grafana stack, a B2 or Resend key,
# the project's hostname. JSON escapes are undone first; a finding names the
# line and the kind, never the value. Exit 0 clean, 1 found, 2 nothing checked
# (empty stdin, a NUL byte or UTF-16 on stdin, or a pattern library that did not
# load or failed). Read the title, `reviews` and `commits` too: each is as
# public as the body. Inline review comments are not in `gh pr view`; they come
# from the REST endpoint below, body only (a comment's `diff_hunk` quotes the
# diff, which REL004 reads).
gh pr view N --json title,body,comments,reviews,commits | bash scripts/check-pr-text.sh
gh api repos/openzigs/onyourleft/pulls/N/comments --jq '.[].body' | bash scripts/check-pr-text.sh

# Its suite: synthetic text only, from scripts/deploy-values.cases.sh, the
# table REL004's fixtures use too. Part of `check:repo`.
bash scripts/check-pr-text.test.sh

# The hosted box's bootstrap and security checklist (#3728), and their suites:
# fake commands on PATH, a directory standing in for `/`, synthetic fixtures.
# No box and no network. CI's `vps` shard runs both suites and shellchecks
# the scripts. How to run the two scripts for real: docs/self-hosting/vps.md.
bash apps/instance/deploy/vps/bootstrap.test.sh
bash apps/instance/deploy/vps/check.test.sh   # every case; CI runs --part host, stack, cap, backup and outside side by side

# The hosted box's alerting (#3732): the PAM login push, the daily check,
# host-metrics.sh and alerting.sh, with a fake `curl` that records what would
# leave the box. CI's `vps` shard runs it. The alert rules and Alloy's
# configuration are held by apps/instance/src/vps-alerting.test.ts, and the
# instance's /metrics labels by apps/instance/src/metrics-labels.test.ts.
bash apps/instance/deploy/vps/alerting.test.sh

# The PAM login hook against a hostile ~/.pam_environment on a real Ubuntu
# 24.04 sshd and sudo (#3840's security review): LD_PRELOAD, BASH_ENV, PATH
# and the old test seam planted by the ops user, then a login and a sudo.
# Needs Docker and the network (apt); not in CI. Run it on any change to
# login-push.sh or to the PAM line alerting.sh writes.
bash apps/instance/deploy/vps/login-push.drill.sh

# The VPS compose stack proved through real requests (#3729): Docker and
# Compose 2.24+, about six minutes, PASS/FAIL lines only. Not in CI: it
# builds the instance image and runs the whole stack. Its compose and
# Caddyfile lines are held in CI by apps/instance/src/vps-compose.test.ts.
bash apps/instance/deploy/vps/smoke.sh

# The hosted deploy's suite (#3730): the real deploy.sh in a fixture repository,
# with tags signed by two throwaway OpenPGP keys it makes, real git and gpg, and
# a fake `docker`. Each refused tag (a `v*` product release, a name outside
# `hosted-v<major>.<minor>.<patch>`, lightweight, unsigned, another key, off
# `main`) builds nothing; a good one is built, CVE-scanned, started, recorded
# and rolled back. The tag already deployed builds nothing and runs the steps
# after the record again, each failed last step finished by that retry and the
# shortcut held after the signature checks; a second run while one holds the
# lock stops at once, and no git or docker call is handed the lock. The
# pre-deploy snapshot is taken whenever an image is recorded, with the running
# commit's compose file; a refused deploy puts the clone back on the running
# commit; --rollback verifies the previous tag again, from the clone (#3854). It also holds .github/workflows/ to calling no VPS deploy
# and naming no SSH key, tailnet key or provider token. Needs gpg. CI's
# `vps` shard runs it. The deploy itself runs only on the box, by the owner:
# docs/self-hosting/vps.md section 6.
bash apps/instance/deploy/vps/deploy.test.sh

# The owner's one-command release's suite (#3849): the real oyl-release.sh in a
# fixture repository, real git and gpg with two throwaway keys, and a fake
# `ssh`. Each refusal (changed clone, not on main, behind or ahead of origin,
# an existing tag, a `v*` or malformed version, no host alias, a clone path
# that is not plain, a wrong-key tag) pushes nothing and reaches no box; a
# good run pushes exactly one `hosted-v*` tag, even with push.followTags set,
# and runs exactly `deploy.sh <tag>`, with its exit code. It covers
# `--deploy` (a tag on origin, verified here, never signed or pushed again)
# a dropped connection, which must not stop deploy.sh on a stand-in box, and
# the box's lines printed with every control byte dropped.
# It also holds the signature check and the tag-name check to be deploy.sh's,
# character for character. Needs gpg. CI's `vps` shard runs it. The release
# itself runs only on the owner's computer: docs/self-hosting/vps.md section 6.4.
bash apps/instance/deploy/vps/oyl-release.test.sh

# Both vps suites again with the hosted box's own git, Ubuntu 24.04's package
# (#3871): newer gits accept options 2.43 does not. Fetches the package from
# Ubuntu's archive with an apt configuration of its own (no root) and puts it
# first on PATH; needs an Ubuntu host (CI's runner, or a container). With
# WITH_BOX_GIT_CACHE naming a directory it keeps the version
# scripts/with-box-git.pin pins there and reuses it, verified against the
# archive's signed index, or against the pin when the archive cannot be read
# (#3884); CI's `vps` shard caches that directory.
bash scripts/with-box-git.sh bash -c "bash apps/instance/deploy/vps/deploy.test.sh && bash apps/instance/deploy/vps/oyl-release.test.sh"

# The wrapper's own suite (#3884): fake apt and dpkg, a tar standing in for the
# .deb, no network and no root. A cache hit with a matching hash (archive up
# and down), a tampered cached file (refused), a miss with the archive down
# (fails), a pin the signed index contradicts (fails), a newer archive version
# (used, not cached). Runs anywhere with bash and sha256sum; CI's `checks`
# shard runs it.
bash scripts/with-box-git.test.sh

# The off-box backup and its restore drill (#3731), and their suites: restic.sh
# with real git over a fixture repository and fake `docker`, `curl` and
# `systemctl`; restore-drill.sh with a fake `docker` that keeps the drill's
# volumes as files, so a leftover one is seen. No B2, no network. CI's
# `vps` shard runs both. The scripts themselves run only on the box and on
# the owner's throwaway drill machine: docs/self-hosting/vps.md section 8;
# but scan-instance-image.yml runs `restic.sh build` to scan the image it
# makes (#5099). OYL_TEST_RESTIC=<a restic 0.20 binary> runs both suites'
# real-restic cases, which that workflow does with the one it built.
bash apps/instance/deploy/vps/restic.test.sh
bash apps/instance/deploy/vps/restore-drill.test.sh

# The secrets rotation table in docs/self-hosting/vps-runbooks.md against the
# secret files every file under the VPS deploy folder reads and every `*_FILE`
# constant in apps/instance/src names, derived from them (#3733, #3883). CI's
# `vps` shard runs it.
bash apps/instance/deploy/vps/runbooks.test.sh

# Run several commands at once and fail if ANY of them fails (#651). Not a
# check: it is how CI runs the checks, in one step of its `checks` shard — see §4c. Every
# line is labelled with its command as it arrives, each process is waited on by
# itself, and a failing command's whole output is printed again at the end.
# No commands at all is exit 2, not a pass. Bash only, so it runs on a bare
# clone, and any §4a command can be handed to it as a string. With `WARN_PAST_S`
# set it says the step's seconds, and past that many files a warning (#4800):
bash scripts/run-concurrently.sh 'lint' 'pnpm run lint' 'typecheck' 'pnpm run typecheck'

# Its own suite. Fixture-driven; 43 cases, most of them a failure the runner
# must NOT swallow — in every position, ending before and after a success —
# plus a rendezvous that fails if the commands were quietly run one at a time.
bash scripts/run-concurrently.test.sh

# The required check's verdict (#1285, §4c §"Shards"). CI's work is four jobs
# side by side since #1362 and a fifth, named `Repository rules`, that runs this over
# their results: anything but `success` fails (SHARD001) — `failure`,
# `cancelled` and, the one that matters, `skipped`, which GitHub would
# otherwise count as a pass — and so does no result at all (SHARD002). It
# reads the workflow's `toJSON(needs)` from NEEDS. Bash only. Not a check to
# run before pushing: there is nothing for it to read outside a workflow run.
# SKIP_ALLOWED (#3615) names the shards whose `skipped` passes: `rules.yml` sets
# it to `ios` only when the change filter succeeded and said `ios=false`, and
# (#4676) adds the ten Vitest and browser shards only on a pull request, which
# never runs them, when that filter succeeded. NEVER_ACQUIRED (#3924) names the
# shards whose `abandoned` (no runner took the job) passes: `rules.yml` sets it
# from never-acquired.sh.
NEEDS='{"checks":{"result":"success","outputs":{}}}' bash scripts/check-shard-results.sh

# Its own suite. 44 cases, most of them a pass it must not give.
bash scripts/check-shard-results.test.sh

# Did GitHub ever give the `ios` shard a runner (#3924, §4c §"The iOS shard")?
# On a merge-queue run whose `ios` was abandoned it lists the run attempt's
# jobs with `gh api` and writes `shards=ios` when that job has runner id 0 and
# no step; on any other event or result it calls nothing and writes `shards=`.
# Bash and `gh` only. Its suite stubs `gh`.
bash scripts/never-acquired.test.sh

# Did the merge queue already pass this commit (#4676, §4c §"After a merge")?
# after-merge.yml runs it on a push to `main` and calls rules.yml unless it
# writes `proved=true`. Bash and `gh` only. Its suite stubs `gh`.
bash scripts/queue-proved.test.sh

# Is a pull request's head a merge-queue commit (#4676, §4c)? The last step of
# the `Repository rules` job; it fails when it is, or when it cannot tell. Bash
# and `gh` only. Its suite stubs `gh`.
bash scripts/not-queue-commit.test.sh

# The iOS change filter (#3615, #4676, §4c §"The iOS shard"): does this change
# ask for the iOS build? Paths on stdin, `true` or `false` out. In CI it reads the diff
# itself and writes `ios=` for the `ios` shard's `if:`. Bash and git only.
git -c core.quotePath=false diff --no-renames --name-only origin/main...HEAD | bash scripts/ios-affected.sh --classify
bash scripts/ios-affected.test.sh

# The same two digests, printed for reading by eye.
shasum -a 256 LICENSE LICENSES/Apache-2.0.txt
```

**The workspace — needs Node 26 and pnpm 11, and the first run needs the network.**
Executed in this order on a clean clone on 2026-09-03, from nothing installed to green:

```bash
# Node 26 (LTS since 2026-10-28), read from .nvmrc so the runner and you cannot disagree.
# With nvm: `nvm install` then `nvm use`. Any other version manager is fine;
# what matters is that `node --version` reports v26.
nvm install && nvm use

# pnpm 11, from the `packageManager` field in package.json rather than a global
# install, so the version is the one the lockfile was written by. ⚠️ Corepack no
# longer ships with Node (since v25; #1597), so it is installed from npm first,
# at the version CI pins (.github/workflows/rules.yml). The first `pnpm` command
# after `corepack enable` downloads that exact version,
# and in an interactive terminal corepack asks before it does — answer yes, or
# set COREPACK_ENABLE_DOWNLOAD_PROMPT=0. CI sets neither because corepack does
# not prompt when CI=true.
npm install --global --ignore-scripts corepack@0.36.0
corepack enable pnpm

# Install. --frozen-lockfile is what CI runs: it fails rather than quietly
# resolving something the committed lockfile does not describe.
pnpm install --frozen-lockfile

# Prettier. `format:check` reports and exits 1; `format` rewrites.
pnpm run format:check
pnpm run format

# ESLint 10 + typescript-eslint, type-aware. Also enforces the SPDX header and
# the package boundaries — see §3 and §4d. Since #2272 it is scripts/lint.sh:
# one ESLint process per directory under apps/ and packages/ (`apps/web` in seven,
# #3741: `slices_of` in the script), then one for the rest of the tree, one after
# another, because a single `eslint .` holds every project's TypeScript program at
# once and ran out of its 4 GB heap in CI. Same
# config, same files, same rules. Each process prints `lint-memory: peak heap N
# MB of a M MB limit` to stderr; any argument reaches every process
# (`pnpm run lint --fix`). ci.md §4c "Lint, a project per process" has the readings.
pnpm run lint

# Its suite. Fixture-driven: a problem in every place a file can be is
# reported once and fails the run, whichever process it is in.
bash scripts/lint.test.sh

# tsc --noEmit, per package, because each package is allowed a different
# platform surface. Runs the root config too.
pnpm run typecheck

# Vitest, run-once. Never `vitest` on its own: watch mode does not belong in a
# gate, and a watching process in an agent session never exits.
pnpm run test

# The same run with a coverage report. There is no percentage threshold and you
# must not add one — see §5. ⚠️ Since #852 it is NOT the whole suite: it
# `--exclude`s the heaviest files, which the next command runs, and — since
# #1076 — every `.a11y.test.` file, which `test:a11y` runs (so CI runs them
# once, not twice). The a11y exclude is a glob in SINGLE quotes, because the
# script goes through `sh`; `check:test-split` reads a whole single-quoted word.
# ⚠️ Since #1280 CI runs this NIGHTLY (`.github/workflows/nightly.yml`), which
# publishes the table and the HTML artefact; the required job runs the next
# command instead. No pull request's run summary has a coverage table.
pnpm run test:coverage

# The same report as CI takes it since #5173 (§4c §"Six coverage jobs and one
# beside them"): six parts on six runners, then one merge. The first four are
# `apps/web/src/game/`, divided by the first letter of each name so that each
# holds about a quarter of its measured time, the fifth every other `apps/web`
# file but its `tools/` and `browser/`, and the sixth those and every file
# outside `apps/web`; each writes a Vitest blob
# (its results and its coverage) to `coverage-blobs/coverage-<n>.json`, and
# `test:coverage:merge` reads every blob there and writes the one report to
# `coverage/`, as `test:coverage` does, exiting non-zero if a part had a red
# case. Divided by PATH, not `--project`: a project filter keeps only that
# project's own files in the report. `check:test-split` fails a part of any
# other shape, a part over no file, and a file in no part or in two — a new
# package is one, until it is named in the sixth. Locally `test:coverage` is
# the whole of them, and of the next command's files.
pnpm run test:coverage:shard-1
pnpm run test:coverage:shard-2
pnpm run test:coverage:shard-3
pnpm run test:coverage:shard-4
pnpm run test:coverage:shard-5
pnpm run test:coverage:shard-6
pnpm run test:coverage:merge

# The heaviest files CI leaves out of those parts and runs whole, with no
# coverage, in the nightly job `beside` (#5173): files whose every covered line
# another file covers too (coverage.md). A file here is named by its whole path
# and is `--exclude`d from its part; `check:test-split` (rule 7) fails a file in
# both or in neither.
pnpm run test:coverage:beside

# The required job's Vitest run since #1280 (the owner's ruling, 2026-10-12):
# `test:coverage` with no `--coverage`, the same files, 106–133 s less on the
# slower runner. `check:test-split` fails the two if their excludes differ.
pnpm run test:required

# The same run as CI runs it since #2154, in four parts since #3548 (§4c
# §"Four Vitest shards"; three since #3019): each is `test:required` with a
# `--project` filter and, for the three parts of `web`, a path filter or an
# exclude. The first is `web`'s files under `src/game/` but those directly in
# it named `l` to `z`, which are the fourth; the second every other project,
# the third the rest of `web`, one per job. `check:test-split` fails a part
# that is not that shape, a part over no file, and a file in no part or in
# two; a NEW Vitest project is in the second part without an edit. Locally
# `test:required` is the whole of all four.
pnpm run test:required:shard-1
pnpm run test:required:shard-2
pnpm run test:required:shard-3
pnpm run test:required:shard-4

# The files `test:coverage` excludes, with NO coverage (#852): the #545
# near-field rides and the FIT decode fuzz, which V8's instrumentation slowed
# about three times. They gate exactly as before; the coverage report stops
# counting what they alone execute (§5). `pnpm run test` still runs everything.
# ⚠️ Since #866 CI runs this NIGHTLY (`.github/workflows/nightly.yml`), not in
# `Repository rules`, so a break in either file is found the next morning.
# ⚠️ Since #1076 it also runs `apps/web/src/game/realistic-textures.test.ts`,
# the opt-in realistic world's texture checks (the owner's ruling, 2026-10-03).
pnpm run test:uninstrumented

# What stops those lists coming apart (#852). Reads the scripts out of
# package.json, asks `vitest list` what the whole suite and each run selects,
# and fails on a file in NO run (CI would never run it) or in two. ⚠️ Since
# #1076 there are THREE runs — `test:required` (`test:coverage` until #1280),
# `test:uninstrumented` and `test:a11y` — and a reviewer who remembers "both
# halves" is reading the old file. ⚠️ Since #1280 it also fails a
# `test:coverage` that is not `test:required` with `--coverage` after `run`:
# the nightly report is of the files the required job runs. ⚠️ An
# `--exclude` glob is matched against each Vitest PROJECT's root, not the
# repository's, which is why it compares selections rather than globs. ⚠️
# Since #2285 it also holds the coverage run's halves (its rule 6), so it asks
# `vitest list` eight times: about 8 s, and still runs no test.
pnpm run check:test-split

# Its own suite. Fixture-driven; 103 cases on 2026-11-06 (80 before #2285, 60 before #2154, 51 before #1280, 33 before #1076, 25 before #864, 32 before its review) — the count is what the
# run prints. Needs Node, so not in `check:repo`.
bash scripts/check-test-split.test.sh

# The accessibility gate (#48): every route in apps/web is rendered into a DOM
# and audited, and the design tokens are checked for WCAG 2.2 AA contrast. This
# is a SUBSET of `pnpm run test` — the same files, run under a name that says
# what broke. Unlike coverage it DOES gate: criterion 4 of #48 is that a
# violation fails the build. See §4e. ⚠️ Since #1076 it is the ONLY CI run of
# these files: `test:required` and `test:coverage` exclude them, so they are
# not in the report.
pnpm run test:a11y

# The two Vitest files that pin the shape of rules.yml, nightly.yml and
# after-merge.yml (#4676). A copy: `test` runs them too. CI's `lint` job runs
# this on every pull request, which runs no other Vitest file. Seconds.
pnpm run test:workflows

# What proves that gate selects every accessibility test there is (#142). Runs
# `vitest list` with the same selector `test:a11y` uses — read out of
# package.json, never copied — and compares it against the files on disk. Needs
# Node and an install, so it is NOT part of `check:repo`.
pnpm run check:a11y-suite

# Its own suite. Fixture-driven; 27 cases. Needs Node, so also not in
# `check:repo`.
bash scripts/check-a11y-suite.test.sh

# The wiring gate (#278). Walks the module graph from the page Vite builds and
# reports what the client's own seams — apps/web/src/game/, apps/web/src/ride/
# and every *-port.ts — cannot reach. This is the gate for the defect every
# other one here is blind to: a correct, unit-tested, typechecked unit wired to
# nothing. Needs Node and an install (it parses with the TypeScript compiler's
# own parser), so it is NOT part of `check:repo`. See §4j.
pnpm run check:wiring

# Its own suite. Fixture-driven; the count is what the run prints and it ages —
# 115 as of #447, 86 as of #406, and the line below said 81 until then.
#
# ⚠️ Since #406 the fixture builder **reads `WATCHED_PREFIXES` out of the
# checker** rather than naming the directories itself, which is the move
# `check-a11y-suite.mjs` already makes about `test:a11y`'s selector. It used to
# `mkdir` the two by name, so adding a third prefix turned all 83 cases red at
# once — a prefix naming no directory is a hard failure, by design. The
# derivation is resolved once at the top and hard-fails if it reads nothing,
# because an `exit` inside a process substitution exits the subshell.
#
# 81 assertions over 36 throwaway trees before that, five of
# them #278's five defects taken from the tree as it actually was — and two of
# those green on purpose, because they are limits this gate states rather than
# findings it makes. Three more cover the two ways this gate could check nothing
# and say so cheerfully: a renamed watched directory, an empty watched set, and
# a reasonless `@unwired` on the one path that silences a whole file. ⚠️ Since
# #363 it also reproduces **#362** from the tree as it was — a trainer command
# nothing calls — and pins every entry of the trainer-command seam as
# load-bearing, because deleting one of the five used to leave the suite green.
bash scripts/check-wiring.test.sh

# The generated-artefact gate (#299). `cap sync` writes two files this
# repository commits -- apps/mobile/android/capacitor.settings.gradle and
# app/capacitor.build.gradle -- and pnpm's store path carries the PEER version
# as well as the package's own, so any Capacitor bump invalidates the first.
# This regenerates them with `cap update android` and fails if either changes.
# Since #1757 an iOS leg does the same with `cap update ios` for the one file it
# writes that is committed, apps/mobile/ios/App/CapApp-SPM/Package.swift (§4k).
# It runs `pnpm install --frozen-lockfile` itself first and treats a non-zero
# exit as its own failure, because `cap update` faithfully encodes whatever
# node_modules holds -- see §4k. Needs an install, so it is NOT part of
# `check:repo`. It does NOT need a build, and ⚠️ that is not obvious -- see §4k.
# About half a second.
pnpm run check:capacitor

# Its own suite. Fixture-driven; 91 assertions over 26 throwaway projects, two
# of them the drift that actually happened -- #276/#277's 8.5.1 path and #298's
# own artefact, each reproduced from the tree as it was -- and three iOS drifts
# read from scripts/check-capacitor-generated.fixtures/ios/ (#1757). Needs Node
# and pnpm, so also not in `check:repo`.
bash scripts/check-capacitor-generated.test.sh

# The cost model (#54). Recomputes every figure in docs/cost-model.md from the
# inputs stated in docs/cost-model.md, and fails when the two disagree. The
# defect it catches is arithmetic that was true on the day somebody typed it, in
# a document whose inputs move -- two of them moved while it was being written.
# `--print` emits the tables the model computes, which is what to paste in after
# a rate is re-read rather than editing cells until the build goes green.
# Needs Node but no install; it is NOT part of `check:repo` all the same,
# because that is the bash-and-coreutils set. See section 4l.
pnpm run check:cost-model
node scripts/check-cost-model.mjs --print

# Its own suite. Fixture-driven; 51 assertions over throwaway documents, one per
# rule, plus the vacuous pass -- a document whose tables parse and are never
# compared against anything. Needs Node, so also not in `check:repo`.
bash scripts/check-cost-model.test.sh

# The app's versionCode (#5101). Fails when build.gradle has a code that a `v*`
# tag of another version used, or that VERSION_CODES keeps for another version,
# or a pair with no row there.
# Reads the tags from `origin` in a throwaway clone, so it needs the network and
# git, no install, and no tags here; not seeing them is a failure.
node apps/mobile/tools/version-codes.mjs

# The store fixture of an app version (#5171): apps/web/tools/old-store/<tag>.json,
# written by that tag's own code from made-up data, and opened with today's code
# by old-store.test.ts. It installs the tag in a temporary folder and lists every
# field that tag's store types have, which the test holds content.ts to filling.
# Two runs differ in the keys and signatures alone.
bash apps/web/tools/old-store/make.sh v0.10.0

# Commit identity (#3205). Fails when a commit in the range carries a private
# term in its author or committer name or email, a trailer, or its message,
# and names only the SHA and the field. The list is never in the repository:
# CI passes the PRIVATE_TERMS secret; locally, point PRIVATE_TERMS_FILE at your
# copy. With no list it skips (REQUIRE_PRIVATE_TERMS=true makes that a
# failure). No --base: the last 50 commits. CI runs it before the install,
# after fetching the history (section 4c "Commit identity -- #3205").
PRIVATE_TERMS_FILE=/path/to/list node scripts/check-commit-identity.mjs --base origin/main --head HEAD

# Its own suite: throwaway git repositories and invented terms, one case per
# field, the match rules, the 50-commit fallback, and no list. Needs Node and
# git, so not in `check:repo`.
bash scripts/check-commit-identity.test.sh

# tsc --noEmit followed by `vite build`, for apps/web. A green typecheck is not
# a green build: the bundler resolves imports the typechecker only reads types
# from, so run this before claiming a change compiles.
pnpm run build

# The copy of the app that opens in a browser (#5059, ADR 0123): the product
# build in the mode `web-app`, into `apps/web/web-app/dist/` with the host's
# `_headers`. The browser gate builds it itself; `web-app-release.yml` builds
# a release's, by hand. `web-app:carry-over` adds an earlier build's files to a later one.
pnpm --filter @onyourleft/web run build:web-app
pnpm --filter @onyourleft/web run web-app:carry-over -- --from <earlier> --into <later>

# The browser gate (#63). Builds `apps/web/` AND `apps/web/browser/` and drives
# them in a real headless Chromium through Playwright. ⚠️ **Two builds and two
# preview servers since #408**: an offline claim about the PRODUCT cannot be
# measured against the harness, so `playwright.config.ts` serves `dist` on 4320
# beside `browser/dist` on 4319, and since #1648 `demo/dist` on 4321. ⚠️ SIX CI jobs since #4797 (five since #2376) — the shards
# `browser-1` to `browser-6`, which the job named `Repository rules` waits for
# (§4c §"Six browser shards — #4797") — and each runs its own spec files of
# this command, as `test:browser:shard-1` to `-6` below; this is the whole. ⚠️ Two Playwright PROJECTS
# since #651 — `chromium`, and `game` LAST — in one run and one browser; §4c
# says why the game spec is last and why it is not split further. ⚠️ Since
# #1128 they are TWO runs in this one command: `chromium` on three workers,
# then `game` alone, each with its own stop (§4c §"23m50s of 25 — #1128").
# A failed build ends it before either run. CI runs it under
# `timeout --verbose --kill-after=10s 825s` (§4c, `GATE_STEP_MS`).
# This is the ONLY place in the
# repository where a browser runs: jsdom implements no WebGL, so MapLibre
# cannot be constructed in the Vitest suite at all, and three things are
# checkable nowhere else — that MapLibre initialises against the style we
# build, that `addProtocol` takes effect in a real engine, and **which hosts
# the map actually contacts**. That last one is #63's third criterion in its
# literal form and the assertion `styleOrigins` cannot make, because a request
# a dependency issues on its own initiative is in no style at all.
#
# Since #266 it also runs the HUD page, which is here for a DIFFERENT reason
# than WebGL: jsdom performs no layout, so nothing in the Vitest suite can say
# whether a value fits its grid track. And since #408 it runs the PRODUCT with
# the network off, which is a third reason again: jsdom has no service worker,
# no Cache Storage and no network stack to switch off. See §4f.
#
# Needs the pinned browser present. In a container that already has one (
# `PLAYWRIGHT_BROWSERS_PATH` set, revision matching) it runs as-is; on a bare
# machine or a CI runner, install it first with the line below.
pnpm run test:browser

# ⚠️ Since #866 `test:browser` runs the `chromium` and `game` projects ONLY.
# The describes tagged `@nightly` — a reviewed list in
# `apps/web/browser/nightly.ts`: the opt-in realistic world, the reflow walk's
# DARK palette (#1076; its light twin stays here), and since #1137 four layout
# and motion describes of the default world (#941's card-shape margins, #1072's
# carry, #945's cross-fade, #1014's two-column sections; each one's
# accessibility or safety half stays here) —
# run in the `nightly` project, one worker, from `.github/workflows/nightly.yml`,
# which is NOT a required check. This is that run. On the runner, with #1137's
# four describes in it: 431 s of browser checks in an 8 m 47 s (527 s) nightly
# job on an EPYC 7763 (run 37288924707); the "about 1.3 minutes on a Mac" this
# line said predates #1076 and #1137 and is not re-measured.
# `nightly-split.test.ts` (in `pnpm run test`) fails a tag the list does not
# name and a test in both runs or in neither.
pnpm run test:browser:nightly

# The nightly checks as CI runs them, in five jobs (#1675, #1698, §4c §"Four
# nightly browser shards"): the first `game.browser.spec.ts`, alone since
# #4701, then `realistic.browser.spec.ts`; `realistic-trees.browser.spec.ts`
# with, since #1626, `realistic-wreath.browser.spec.ts`, since #3286,
# `realistic-field-life.browser.spec.ts` and, since #4701, the five other
# default-world files;
# `realistic-town.browser.spec.ts`; and `realistic-mapped.browser.spec.ts`
# with, since #1815, `realistic-delivery.browser.spec.ts` — a job each, on one
# worker under the same
# 840 s stop. `nightly-split.test.ts` holds every nightly spec in exactly one,
# and each shard's realistic loads inside 60 % of the stop.
pnpm run test:browser:nightly:shard-1
pnpm run test:browser:nightly:shard-2
pnpm run test:browser:nightly:shard-3
pnpm run test:browser:nightly:shard-4
pnpm run test:browser:nightly:shard-5

# The browser gate as CI runs it, in six parts (#4797, §4c §"Six browser
# shards"; five since #2376): each builds both pages and runs the `chromium`
# project over the spec files it names, on the whole gate's workers and stop;
# the third runs the `game` project after its part. Together they are
# `test:browser`, every spec in exactly one, which `nightly-split.test.ts`
# holds: a NEW spec file goes into one of these lists in the same pull request
# (§4c says which), or that test is red. Each run ends with the share of its
# stop it used, and warns from 80 % (`browser/near-stop-reporter.ts`, #4797);
# what to do then is §4c's "When a run warns", for the `game` run too (#4808).
pnpm run test:browser:shard-1
pnpm run test:browser:shard-2
pnpm run test:browser:shard-3
pnpm run test:browser:shard-4
pnpm run test:browser:shard-5
pnpm run test:browser:shard-6

# The same gate with its HOSTED block turned on (#63). Renders the same harness
# page against a real PMTiles archive over the internet and prints #63's eighth
# measurement -- time to first painted tile on a cold cache. Unset, that block
# is SKIPPED and the gate is exactly what the line above runs: CI sets nothing,
# because a gate that needs somebody else's CDN fails on an aeroplane.
# ⚠️ Set but malformed is an ERROR rather than a skip.
# `apps/web/browser/hosted-archive.ts` argues the trade; the figures it produced
# on 2026-09-16 are in `docs/spikes/0004-cold-load-first-painted-tile.md`.
OYL_HOSTED_BASEMAP_URL=https://…/basemap.pmtiles pnpm run test:browser

# Fetch the browser the lockfile pins. @playwright/test 1.66.0 ships Chromium
# revision 1259 and this fetches exactly that, so the browser is as
# reproducible as the toolchain. `--only-shell` because the gate runs headless
# with no `channel`, which launches the headless shell and never the full
# Chromium. No `--with-deps` since #2207: CI's runner image already has every
# shared library it needs, and apt's mirror is what timed the step out. On a
# bare Linux machine without them, add `--with-deps` once (it uses sudo). Skip
# it where a matching browser is already installed.
pnpm --filter @onyourleft/web exec playwright install --only-shell chromium

# One package at a time, which is how you check a single package's harness.
# `@onyourleft/sensors`' and `@onyourleft/fit`'s typechecks each run TWO
# programs — see §4d — and both have to pass; the second is the one that
# enforces the platform boundary.
pnpm --filter @onyourleft/domain run test
pnpm --filter @onyourleft/fit run test
pnpm --filter @onyourleft/sensors run test
pnpm --filter @onyourleft/store run test
pnpm --filter @onyourleft/physics run test
pnpm --filter @onyourleft/web run test

# Re-cut the owner's brand art (#965): every app icon (web, Android, iOS), the
# favicon, the wordmark and the logo, from apps/web/tools/brand/sources/. NOT a
# gate and NOT in CI: it needs Python 3.14 with tools/brand/requirements.txt
# installed (any other version is refused); it fetches nothing. `--check`
# writes nothing and compares by KIND of file (the owner's ruling of
# 2026-10-07, #1167): the two lossless WebP logos BYTE FOR BYTE (libwebp 1.6.0
# writes the same bytes on macOS and Linux, so a Pillow bump that moves them is
# meant to go red: re-derive, read the diff, move the digests); the PNGs by
# DECODED PIXELS (Pillow's zlib differs between macOS and Linux, #972) AND with
# no chunk but IHDR/PLTE/tRNS/IDAT/IEND in the made or the committed file, so a
# colour profile, gamma or EXIF block (iCCP, gAMA, sRGB, cHRM, cICP, eXIf) is
# refused by name, and a file it cannot read or decode at all (a broken chunk
# frame, a damaged IDAT stream) is a printed reason, never a traceback (#1178's
# review). `--records` prints the ASSETS.toml rows. CI holds the
# committed pictures to the same chunk lists (`provenance.test.ts`). ⚠️
# `icons:generate` is gone: it drew the icons until #965. Run on 2026-10-07 on
# macOS, `--check` green.
<venv>/bin/python apps/web/tools/brand/derive_brand.py --check

# Its own tests (#1167), with the same interpreter: what `--check` refuses, each
# with a control, and (`test_make_webp_fixtures.py`) the lossy fixtures' chunk
# reader refusing a file that only looks like a WebP. NOT in CI, which has no
# Python with Pillow. 20 cases on 2026-10-07 (11 before #1178's review) — the
# count is what the run prints.
<venv>/bin/python -m unittest discover -s apps/web/tools/brand -p 'test_*.py'

# The WebP reader's fixtures (#1167): pictures drawn from arithmetic under
# apps/web/tools/brand/fixtures/, written by the same pinned Pillow. `--check`
# compares the lossless ones' bytes (the two lossy ones exist to be refused,
# and libwebp's lossy encoder promises no bytes across CPUs, so only their chunk
# layout); `--digests` prints Pillow's RGBA digests, which
# `webp-testing.test.ts` records.
<venv>/bin/python apps/web/tools/brand/make_webp_fixtures.py --check

# The realistic world's asset pipeline (#430, ADR 0026 D-5). NOT a gate and NOT
# in CI: it needs the network and Blender 4.4.3 (set BLENDER to its path; the
# default is the macOS app's), and it refuses any other Blender version.
# `realistic:fetch` downloads the upstream inputs into tools/realistic/build/
# (ignored) and fails unless every one matches inputs.lock.json; `--lock` re-bases
# on new inputs, which then moves every derived ASSETS.toml row. `realistic:process`
# re-makes apps/web/public/realistic/; with `--check` it writes nothing and fails
# unless every committed file is reproduced BYTE FOR BYTE — measured twice running
# on 2026-09-22. `--records` prints the ASSETS.toml entries the pipeline's own
# table produces. `realistic:stage` copies the owner's harness page into a built
# `dist` for a LOCAL debug APK (validation 0002 Part Z) — never a release.
# ⚠️ Since #618 it also needs KTX-Software's `ktx` at v4.4.2 exactly (KTX
# names it; the default is `ktx` on the PATH), a second pinned TOOL that makes
# every KTX2 texture, byte-stable, so `--check` still compares byte for byte.
# `apps/web/tools/realistic/sources.ts` §`PINNED_KTX` says how it was installed.
# ⚠️ Since #1283 a third pinned TOOL makes the generated trees: EZ-Tree 1.1.0, a
# devDependency `pnpm install` brings (§`PINNED_EZ_TREE`), refused at any other
# version, and run under the repository's Node (`.nvmrc`). A tree whose numbers are
# not the digests `generated-trees.ts` records is refused before Blender runs;
# `--geometry` prints what the committed seeds and parameters make today, to
# record after one is changed on purpose, and needs neither Blender nor `ktx`.
pnpm --filter @onyourleft/web run realistic:fetch
pnpm --filter @onyourleft/web run realistic:process --check
pnpm --filter @onyourleft/web run realistic:process --geometry
pnpm --filter @onyourleft/web run realistic:stage

# Regenerate the map's label glyphs (#578) from the committed Roboto v2.138.
# Deterministic, and `--check` writes nothing and fails unless every committed
# range is what it would write. The ordinary suite makes the same comparison
# (`tools/glyphs/generate-glyphs.test.ts`), so this is for after changing the
# generator or the ranges — then update the six ASSETS.toml digests with it.
pnpm --filter @onyourleft/web run glyphs:generate
pnpm --filter @onyourleft/web run glyphs:generate --check

# Subset the display face (#991, ADR 0043 D-5). NOT a gate and NOT in CI: it
# needs a Python with fontTools 4.66.1 and Brotli 1.2.0 exactly (FONTTOOLS_PYTHON
# names it; `tools/fonts/subset-fonts.ts`' header says how to make one), and
# refuses any other. `--check` writes nothing and fails unless the WOFF2s and
# `public/licences/OFL-1.1.txt` are reproduced byte for byte — run on
# 2026-10-02. In CI, `tools/fonts/fonts.test.ts` reads each WOFF2 back instead.
FONTTOOLS_PYTHON=… pnpm --filter @onyourleft/web run fonts:subset --check

# Regenerate the in-game wordmark (#966) from the owner's committed brand
# sheet, `tools/brand/sources/gemini-assets-v2.jpeg`: writes
# `src/game/brand/game-wordmark.png` (1024 × 128 RGBA) with its own baseline
# JPEG decoder and nothing else on the PATH. Deterministic — on a clean tree it
# leaves `git status` clean — and it has no `--check`: the ordinary suite makes
# that comparison pixel for pixel (`tools/brand/game-wordmark.test.ts`), which
# is the CI half. The realistic world's KTX2 of the same picture is
# `realistic:process`'s, not this command's. After changing the script, update
# the PNG's ASSETS.toml digest in the same commit.
pnpm --filter @onyourleft/web run wordmark:generate

# Pictures of a built-in route, before and after its composition (#4645), for
# the person placing what stands beside it. Draws with the shipped renderer on
# this machine's GPU, and reads the route's map from the published archive.
# ⚠️ Never in CI and never into the repository: a picture of a real road is a
# Produced Work of its map (ADR 0112 D-6.4). Options in
# `tools/composition/main.ts`; the recipe is docs/agents/game.md
# §"Composing a built-in route".
pnpm --filter @onyourleft/web run composition:look -- central-park --out /tmp/look
# What 24 places cost to draw, before and after, with seven riders ahead.
pnpm --filter @onyourleft/web run composition:look -- central-park --cost
# How far along the route, and on which side, a table of named places is.
pnpm --filter @onyourleft/web run composition:look -- central-park --places places.csv
# Work out a built-in route's light offline (#4641): rides the route as the app
# draws it, from the published archive, has Blender work out the shade and one
# bounce twice, with the trees in leaf and with them bare (#4846), and writes
# `public/light/<route>/` and `src/game/light-data/<route>.leaf.json` and `.bare.json`.
# ⚠️ Both are committed for the Central Park loop, under the ODbL (ADR 0118, #4846): every
# file has a row in `ASSETS.toml`, to be made again with it. Needs the pinned Blender (`BLENDER` names another place)
# and the network; never in CI. About five minutes for the Central Park loop.
# Run it again when what is planted or built changes. `--metres` stops it early, `--check`
# writes nothing and exits 1 where what it made is not what is on disk. `--stands` needs no
# Blender: it exits 1 where what stands beside the route now is not what the files on disk
# were made for, and with no route it asks that of every route with light, which the nightly
# job does (ci.md §"The stored light's nightly check — #4846"). `tools/light/shipped.test.ts`
# asks the half that needs no map, on every test run, and refuses a set made with `--metres`,
# a bare set that is no more open to the sky than the leaf one, and a stray file. The bake
# itself refuses such a bare set and writes nothing.
pnpm --filter @onyourleft/web run light:bake -- central-park
pnpm --filter @onyourleft/web run light:bake -- central-park --check
pnpm --filter @onyourleft/web run light:bake -- central-park --stands
pnpm --filter @onyourleft/web run light:bake -- --stands

# The figures of every built-in course a room can be on, for an instance's operator who
# plans a group ride (#5128, ADR 0128 D-1.3): its id, length, climb, grade steps and digest,
# and no line, height or place. Written to `apps/web/event-courses.json`, which is committed,
# so each release's tag has its own. Run it when a course or the GPX writer changes: the
# ordinary suite (`tools/event-courses/event-courses.test.ts`) fails while the file is stale,
# and `--check` says the same and writes nothing. Deterministic.
pnpm --filter @onyourleft/web run events:courses
pnpm --filter @onyourleft/web run events:courses --check

# Regenerate the #29 synthetic FIT fixture corpus from its generator. It is
# DETERMINISTIC: running it on a clean tree leaves `git status` clean, which is
# what makes a corpus that is committed and generated the same corpus. It writes
# only under `packages/fit/fixtures/corpus`, and prints the byte budget it is
# inside. Run it after changing the generator, never to "fix" a failing test.
pnpm --filter @onyourleft/fit run fixtures:generate

# Build the six files #138 asks a person to upload to Strava and to a second
# platform: two synthetic rides — one outdoor, one indoor with no position at
# all — each as FIT, GPX and TCX. They are DECODED from the #29 corpus and
# RE-ENCODED by this package, because #138's criterion is about this package's
# output rather than about a fixture. Written to packages/fit/dist, which is
# gitignored: regenerate rather than commit. `docs/validation/0001-trainer-and-
# sensors.md` part C is where the results go, and it says which of the six is
# expected to be refused and why that is the finding rather than a bug.
pnpm --filter @onyourleft/fit run uploads:generate

# The dependency-licence gate (#24 part 2). Every dependency's OWN licence,
# checked against the path its package lands in -- the other half of the
# boundary check-repo-rules.sh performs on the code we write. Reads pnpm's own
# resolution of its own lockfile, so it needs an install and is NOT part of
# `check:repo`. About eight seconds. ADR 0015 classifies the licences; see
# also section 4g.
pnpm run check:licences

# Its own suite. Fixture-driven; 56 cases, every policy branch with a case that
# FAILS as well as one that passes. Needs Node, so also not in `check:repo`.
bash scripts/check-dependency-licences.test.sh

# The third-party notices gate (#664). Admitted is not the same as noticed: the
# check above decides which licences may ship, this one that their notices do.
# Runs its own `pnpm install --frozen-lockfile` (#298's reason, section 4k),
# regenerates apps/web/public/licences/third-party.txt and
# apps/web/src/credits/third-party-contents.txt from the union of every
# workspace package's distributed closure — every package but a SERVER, since
# #767 — and apps/instance/third-party.txt from the instance's own, and fails
# (NOT001-NOT008) when any committed file is not what it writes. About 2 s on a warm install locally and
# 4 s in CI, measured 2026-09-27 (this line said twenty until #676's review
# measured it). `notices:generate`
# is the same run with --write, and is how a dependency bump is repaired: run
# it, then READ the diff. See section 4g.
pnpm run check:notices
pnpm run notices:generate

# Its own suite. Fixture-driven, with a fake `pnpm` on PATH so the real
# union code is what runs; the count is what the run prints (133 on 2026-09-29,
# with #767's server cases; 96 on 2026-09-27; 68 before #676's review).
# Needs Node, so not in `check:repo`.
bash scripts/check-third-party-notices.test.sh

# What the APK links, from Gradle, written where
# apps/mobile/src/android/native-closure.test.ts reads it (#664). NOT a gate
# and NOT in CI: it needs a JDK and an Android SDK. Without its report that
# test skips loudly, naming this command; with a stale one it fails.
pnpm --filter @onyourleft/mobile run native:closure

# The instance server (#767), run on 2026-09-29. Its tests are the `instance`
# Vitest project, so `pnpm run test` and `test:coverage` already run them (and
# the coverage report lists `apps/instance/src`); these run the package alone.
# Every test that speaks HTTP does it through the real listener on a port the
# operating system chose.
pnpm --filter @onyourleft/instance run test
pnpm --filter @onyourleft/instance run typecheck

# The Durable Object adapter (#781) under a REAL workerd, run on 2026-09-29:
# the conformance script through the adapter under workerd, the tick as a real
# storage alarm that stops once an emptied race finishes, and a lobby evicted
# by the runtime itself (after ~10 s idle) and restored. It bundles
# src/room/durable-object/worker-under-test.ts with rolldown, runs the pinned
# `workerd` binary on 127.0.0.1 with SQLite storage in a temporary directory,
# and needs NO Cloudflare account, token or network. About 35 s, most of it
# waiting on the runtime's own clock. ⚠️ NOT in CI and NOT in `pnpm run test`
# (§4c): `vitest.config.ts` excludes `*.workerd.test.ts`, and
# `src/room/conformance.test.ts` runs there against the reference and the
# adapter under in-memory fakes, with its workerd block reported SKIPPED.
pnpm --filter @onyourleft/instance run test:workerd

# Start the instance on this machine, on 127.0.0.1:8787. ⚠️ It REFUSES to start
# without a commit or a source URL (AGPL-3.0 §13, ADR 0036 D-6), and — since
# #780 — against a database that is not migrated (run `operator migrate`
# below first; the default database is data/instance.sqlite). Accounts and
# rooms need OYL_INSTANCE_ORIGIN; every variable it reads is in .env.example.
# Ctrl-C (SIGTERM) closes every room socket 1001 and writes final results.
# Not a gate, and nothing runs it. Run on 2026-09-29.
OYL_INSTANCE_COMMIT="$(git rev-parse HEAD)" pnpm --filter @onyourleft/instance start

# The operator's commands (#791), run on 2026-09-29 — the same ones the image
# runs (`node src/operator/cli.ts …`): `migrate` (the deploy's step; the
# server never migrates), `backup <dir> [--keep N] [--copy-to <dir>]` (an
# online VACUUM INTO and the blobs), `restore <snapshot> [--force]` (checked
# against the snapshot's manifest), `verify`, and `room-open <id> --kind
# ride|race --length <m>` (until #784/#785), `load-accounts add|erase`
# (#1383, below), and `account-erase [--confirm]` (#1802: one rider's account,
# found by a recovery code read from standard input and never printed; erased
# only with --confirm, as their own erasure does it; its test is
# src/operator/account-erase.test.ts). They act on OYL_INSTANCE_DATABASE
# and OYL_INSTANCE_BLOBS. docs/operating-an-instance.md says what each does.
pnpm --filter @onyourleft/instance run operator migrate

# #807's tunnel measurement, from a machine that is NOT the box: two riders,
# one room, through the public hostname, for 30 minutes — every disconnect,
# every rejoin's time, the longest silence. `--idle-probe` measures the
# tunnel's idle timeout (with OYL_INSTANCE_PING_INTERVAL_MS=0 on the box for
# the run). NOT a gate: it needs the real tunnel. Run locally against the
# image for one minute on 2026-09-29 (no disconnect, 59 frames each).
pnpm --filter @onyourleft/instance run tunnel-soak --url https://… --room … --minutes 30

# #464's race-length load run: N riders (keys from `race-load keys`) race one
# `room-open … --kind race` room through the public hostname to the line, and
# it reports frame lateness, missing ticks, disconnects, rejoins and bytes.
# NOT a gate. ⚠️ The riders must be ticketable: on an `approval` instance a new
# key is a PENDING account and is refused a ticket. Its local test races 3
# riders to a 40 m line (~12 s). #1383: in the instance
# container, `load-accounts add` reads the public keys `race-load keys` printed
# on standard input and makes each an APPROVED throwaway account (`Load N`,
# marked `load_run_at`); `load-accounts erase` erases every marked account
# through a rider's own erasure path and prints how many. Registration stays
# `approval`; no route reaches either; a key any account already holds is
# refused. Its test races 2 such riders on an `approval` instance (~16 s);
# the two `docker exec` lines below have NOT yet been run against the image.
pnpm --filter @onyourleft/instance run race-load ride --url https://… --room … --keys <file>
docker exec -i <container> node src/operator/cli.ts load-accounts add < public-keys.txt
docker exec <container> node src/operator/cli.ts load-accounts erase

# #792's many-rooms load run: rooms of mixed size and kind (`--mix
# 20x5:ride,2x50:race`, or `--rooms N --riders M --kind race|ride`) ridden at
# once from OFF the box through the public address, each room by #464's riders,
# with the instance's /metrics read (operator token, from a file) at 5, 20 and
# 60 minutes and at the end: per-worker tick lateness p50/p99 and memory.
# `plan` prints the `room-open` lines to run ON the box, with a race line no
# rider reaches inside `--minutes`. NOT a gate and not in CI (#771). The box's
# CPU per process, the proxy's CPU and its interface bytes are read on the box
# beside it (#3516). NOT yet run against a deployment: as of 2026-12-10 only its
# local test (`tools/load.test.ts`: a race and a group ride at once, ~4 s).
pnpm --filter @onyourleft/instance run load -- plan --mix 20x5:ride,2x50:race --minutes 60
pnpm --filter @onyourleft/instance run load -- keys --riders <total> --out <file>
pnpm --filter @onyourleft/instance run load -- --mix 20x5:ride,2x50:race --minutes 60 \
  --url https://… --keys <file> --metrics-token-file <file> --metrics-url http://127.0.0.1:<port> --out <file>
# `--metrics-url`: a hosted instance answers /metrics 404 publicly, so forward its port over SSH.

# #3751's report-age model (spike 0047): races of identical riders through the
# shipped room core on a VIRTUAL clock, with a network delay added per rider
# (`--rtt`, one round trip a rider). Prints each rider's report age at the tick
# and every pair's finish gaps. `--delay 300 --delay-on mapped|sent` puts the
# proposed uniform input delay in front of the room, as a model: nothing in the
# room changes. NOT a gate, and it needs no instance and no network. Run on
# 2026-12-05: 1 000 twenty-minute races of four riders took about five minutes
# (295 s) by themselves, and about seven with eight such rows running at once.
pnpm --filter @onyourleft/instance run report-age --rtt 10,100,250 --races 20

# #1235's round-trip measurement (spike 0023): a throwaway device starts an
# analysis job, follows it to its decrypted result and times every leg it can
# see, sealed by default, `--transport plaintext` against an instance with no
# keys as the control. NOT a gate: it needs a running instance with an analysis
# model that admits a new device. Run over loopback on 2026-10-11; ⚠️ never
# yet through the tunnel.
pnpm --filter @onyourleft/instance run replan-round-trip --url https://… --runs 30 --cold-runs 5 --unload 'ollama stop <model>'
# The same, on a HOSTED model and a key of your own (spike 0023 §11):
# `--hosted-url` and `--hosted-model` together. ⚠️ The key is read from
# OYL_MEASURE_HOSTED_KEY and from nowhere else: it is not an argument, an
# option the command does not have (`--hosted-key` too) is refused by name and
# never with its value, and the key is printed nowhere. Set it from a file for
# the one command, as below. Each throwaway account stores it, consents to the
# URL's origin and pushes an empty masking item; when the run ends or throws,
# the key and consent are cleared and read back (`hosted.cleared` in the
# report; exit 3, and a last stderr line saying to revoke the key, when one was
# not). Sealed only; refused with `--unload` (a hosted model has no cold runs).
# ⚠️ "Sealed" is less than the app's: the tool pins no instance and checks no
# key statement (ADR 0047 D-5, D-6), it seals to whatever key `--url` serves.
# So hosted needs an `https:` or loopback `--url`, and over `https:` the key is
# sealed to whoever terminates TLS for that name. Use a key you can revoke. A
# run that is KILLED clears nothing: revoke the key. Run once against a real
# hosted service, through the tunnel, on 2026-10-11 (spike 0023 §11).
OYL_MEASURE_HOSTED_KEY="$(cat key-file)" pnpm --filter @onyourleft/instance run replan-round-trip --url https://… --runs 30 --hosted-url https://… --hosted-model <name>

# Migrate an instance database file by hand (#769): `status`, `latest`, `up`
# (one) or `down` (one), each printing the applied migrations and every table's
# row count afterwards. ⚠️ `down` drops what the newest migration created, rows
# and all. Run on 2026-09-29 against a file holding three athletes' fixture rows.
pnpm --filter @onyourleft/instance run migrate <database file> status

# The blob store's conformance suite against a REAL S3-compatible bucket (#770).
# Unset, those cases SKIP loudly naming the five variables; CI sets none, so it
# is not a gate. Run on 2026-09-29 against SeaweedFS 4.48 with signatures
# enforced (and red with a wrong secret).
OYL_INSTANCE_S3_ENDPOINT=… OYL_INSTANCE_S3_BUCKET=… OYL_INSTANCE_S3_REGION=… \
  OYL_INSTANCE_S3_ACCESS_KEY_ID=… OYL_INSTANCE_S3_SECRET_ACCESS_KEY=… \
  pnpm --filter @onyourleft/instance run test

# Rewrite apps/instance/openapi.json from the route table (#36). The ONLY way
# that file changes: `src/openapi.test.ts` fails when it is not what this
# writes, so a route added without it is a red build. Read the diff after.
pnpm --filter @onyourleft/instance run openapi:generate

# Prove that moving text out of CLAUDE.md into docs/agents/ lost no line
# (AGENTDOC001): every non-blank line of the old file must be in the new set
# (the root CLAUDE.md and docs/agents/*.md) at least as often as it was, with
# Markdown link targets ignored because a moved link is retargeted. NOT a gate
# and NOT in `check:repo`: it needs the OLD file, which a shallow CI checkout
# does not hold, so it is run by hand for a move like 2026-10-05's split.
# Exits 1 naming each old line the new set lacks. Its suite: 8 cases.
git show <commit>:CLAUDE.md > /tmp/old-claude.md
bash scripts/check-agent-docs-conservation.sh /tmp/old-claude.md
bash scripts/check-agent-docs-conservation.test.sh

# Since #1170 the same check takes a whole previous TREE (its CLAUDE.md,
# docs/agents/ and area CLAUDE.md files), always counts the area CLAUDE.md files
# under apps/ and packages/ in the new set, and with --exact also fails a line
# the new set holds MORE often than before (copied rather than moved). #1170's
# own run, against main before it:
mkdir /tmp/old-agents && git archive <commit> CLAUDE.md docs/agents | tar -x -C /tmp/old-agents
bash scripts/check-agent-docs-conservation.sh --exact /tmp/old-agents

# All eight bare-clone script checks in one command.
pnpm run check:repo

# Render coverage per package as Markdown. Reads coverage/coverage-summary.json,
# so it runs AFTER `test:coverage`. Prints; never gates — see §5. Exits non-zero
# only when the report is missing or unparseable, because an empty table reads
# like good news.
node scripts/coverage-summary.mjs

# Its tests. Needs Node, so it is deliberately NOT in `check:repo`, which is the
# bare-clone set. 17 cases.
bash scripts/coverage-summary.test.sh
```

**Need a tool installed, or the network** — these work, but not on a bare clone:

```bash
# Requires shellcheck (brew install shellcheck / apt install shellcheck).
# Preinstalled on the standard Ubuntu runner, so CI runs it without installing
# anything — but the runner's shellcheck is older than a typical developer's
# (0.9.0 on ubuntu-24.04), and the two can disagree. CI prints its version.
shellcheck scripts/*.sh

# Requires npm and network access.
# Check whether typed linting has caught up with TypeScript 7 yet (see §8).
npm view typescript-eslint peerDependencies.typescript

# Requires Docker, and the network the first time (the base image is pulled by
# digest). Builds apps/instance/Dockerfile with the tree's commit — from the
# REPOSITORY ROOT since #780, installing the production closure from the
# lockfile inside the build, which needs the npm registry — runs the migrate
# step in the image (IMG006), waits for the image's OWN healthcheck to answer
# /health inside the container, requires /source to name that commit, and
# since #780 requires /ready to be `ready` (IMG007: the store opened, so its
# runtime dependencies are in the image). IMG001-IMG005: since #841 the base
# image must be pinned by digest (IMG005) and is pulled as its own step, so a
# registry that will not serve it is IMG004 -- the registry, named -- rather
# than an IMG001 that reads like a broken Dockerfile. Since #1231 every base
# image must come from the project's GHCR mirror (IMG008), never Docker Hub
# (§4c), and since #3778 from its Docker Hardened Images, ghcr.io/openzigs/dhi/. ⚠️ Since #852 that is
# EVERY `FROM`, in any case, with options such as `--platform=` before the
# image; a stage naming an earlier stage, and `scratch`, are not base images.
# Until then it read the first line beginning `FROM` alone. A base image already
# on the machine is not pulled again. Removes the container and the image
# whatever happens. About 1 s with the base image cached and 2 s without on a
# developer's machine, and 10 to 15 s on the CI runner, measured 2026-09-29.
# In CI since #771 (§4c). Since #3776, for the shell-less Docker Hardened Image
# base: no `RUN` in the final stage (IMG010, read before any pull), and the
# built image runs as `node`, uid 1000, never root (IMG011). Since #3778 the
# build runs as `docker buildx build` with BUILDX_METADATA_PROVENANCE=max and
# --metadata-file, and every image BuildKit's provenance says the build
# resolved -- each FROM, COPY --from=, RUN --mount from= and # syntax= image,
# however the Dockerfile spells it -- must be a pin verify-dhi-pins.sh verifies
# (IMG012, scripts/check-build-provenance.sh, BPV001-005). REL005 reads the
# Dockerfile's text and can drift from BuildKit's parser; this cannot.
bash scripts/check-instance-image.sh
# The provenance reader's suite: jq and a stand-in pin listing, no Docker.
bash scripts/check-build-provenance.test.sh

# The VPS compose files as Docker Compose resolves them (#3729, #3806's second
# security review): the authoritative half of REL005's compose reader. Every
# service's image a pinned ghcr.io/openzigs/dhi/ image or the instance image's
# placeholder, service keys on an allow-list, no `type: image` volume. Needs
# `docker compose` (no daemon: `config` only parses) and jq, and fails without
# them. Its suite runs the real Compose over throwaway trees, about 10 s.
bash scripts/check-compose-images.sh
bash scripts/check-compose-images.test.sh

# Its own suite (#841). A fake `docker`, `curl` and `sleep` go first on PATH,
# the way check-third-party-notices.test.sh fakes `pnpm`, so it needs no Docker
# and waits for nothing; every IMG id has a case that goes red. 71 cases on
# 2026-09-29 (69 with #780 before #864's merge, 62 with #864 alone, 43 before #852) -- the count is what the run prints.
bash scripts/check-instance-image.test.sh

# #2786: every layer of an image, read for a deploy's `.env`, `secrets/` or
# `.deployed`, and its configuration for a secret-named variable
# (LAYER001-003), and since #4112 for a setuid or setgid bit or a file
# capability (LAYER004). The image check above runs it on its own build as IMG009;
# instance-image.yml runs it with --archive on each platform it pushes. Both
# suites are plain bash (the checker adds python3, and gzip or zstd for a compressed layer),
# need no Docker and run in the required `checks` shard.
bash scripts/check-image-layers.sh onyourleft-instance
bash scripts/check-image-layers.test.sh

# #2786: the pull-only release bundle -- the home deployment's compose.yaml with
# the image BY DIGEST, its deploy.sh, instance.env.example, release.image and
# the two serve files in `tailscale/` (#2805), zipped. It makes no bundle from
# an image not named by digest, an image line that moved, a version that is
# not plain, or a missing serve file (BUNDLE001-004). Run by instance-image.yml
# with the digest it pushed, not by hand.
# BUNDLE005 (#2857): it refuses a template whose OYL_INSTANCE_CONTACT_EMAIL is
# not there once and EMPTY, and a bundled file that names an address at the
# project's own domain -- the template is every new server's, and its /legal
# page tells riders to write to whatever is there.
bash scripts/make-instance-bundle.sh ghcr.io/openzigs/onyourleft-instance@sha256:<digest> <version> <outdir>
# #2818: the bundle also holds an EMPTY, owner-only `secrets/`, made and never
# copied, so Docker does not make it owned by root on Linux. The suite extracts
# the zip and reads the folder's mode back.
bash scripts/make-instance-bundle.test.sh

# #5058: puts a tag on an image already in its registry, by copying the index
# alone, and fails if the tag reads back as another digest (TAG001-002). Run by
# instance-image.yml: on GHCR for a release, and on every other run against a
# registry on the runner. By hand it needs skopeo, signed in to the registry.
# Its suite has a fake skopeo and needs no network.
bash scripts/tag-image-digest.sh ghcr.io/openzigs/onyourleft-instance sha256:<digest> <version>
bash scripts/tag-image-digest.test.sh

# Docker Hardened Images (#3776). verify-dhi-image.sh checks an image pinned by
# digest against Docker's DHI key COMMITTED at scripts/dhi/dhi-2.pub (its
# signature, then its SLSA provenance, SBOM and VEX attestations, each signed)
# and prints PASS or FAIL per image (DHI001-006; since #3778, DHI006: the
# signed payload must name dhi/<name> and carry the tag given; since #5156,
# DHI009: a signature that could not be fetched, told apart by cosign's `-d` log
# and tried again twice, where one that does not verify never is); --vex-dir keeps
# the statements of EVERY verified VEX attestation in one <name>.vex.json
# (#3860: DHI publishes one per vulnerability). mirror-dhi-image.sh verifies
# on dhi.io, copies by digest, with only the linux/amd64 provenance, SBOM and
# VEX attestations the verifier checks, to ghcr.io/openzigs/dhi/, writes each
# GHCR referrer list in one put and reads it back (#3855: DHI_COPY_JOBS,
# DHI_COPY_TIMEOUT, DHI_READBACK_TRIES, each checked: DHM006), and verifies the copy
# (DHM001-005); a copy already on GHCR is copied again when its lists differ
# from dhi.io's (#3861); --list prints
# the images it would mirror, asking no registry, for one job per image. Both need a dhi.io login, which only
# mirror-base-image.yml's `dhi` job on main holds, so they are not run by
# hand. scan-image-cves.sh fails on a critical or high CVE with a fix that no
# --vex document clears, printing the counts and, when red, each finding's
# CVE, package and fixed version (CVE001-002, #4039); --project-vex
# passes the project's own apps/instance/deploy/instance.vex.json, refused
# unless every statement is a justified not_affected for a versioned package
# URL (CVE003, #3934) and read once; it reads no .trivyignore, trivy.yaml or
# TRIVY_* variable (#3944); it needs Trivy and
# is run by scan-instance-image.yml. The three suites fake their tools and
# run in the required `checks` shard. verify-dhi-pins.sh (#3778) is the one
# of them that needs no login: it verifies every ghcr.io/openzigs/dhi/ pin
# the Dockerfile and deploy/vps/ name, anonymously, in the required `checks`
# shard (DHP001-003), so a pin is trusted because it verifies, not by its path.
# Needs cosign, regctl and jq; its suite needs none.
bash scripts/verify-dhi-pins.sh
bash scripts/verify-dhi-pins.test.sh
bash scripts/verify-dhi-image.sh [--vex-dir DIR] <registry>/<name>:<tag>@sha256:<digest>...
bash scripts/mirror-dhi-image.sh [--list] [<name>:<tag>[@sha256:<digest>]...]
bash scripts/scan-image-cves.sh [--vex FILE]... [--project-vex FILE]... <image>
bash scripts/verify-dhi-image.test.sh
bash scripts/mirror-dhi-image.test.sh
bash scripts/scan-image-cves.test.sh

# The basemap build's suite (#1557). build.sh itself is run by hand on the
# owner's machine (apps/web/tools/basemap/README.md); its suite fakes `curl`,
# `git`, `java` and `mvn`, downloads nothing and builds no tile, and runs in the
# required `checks` shard.
bash apps/web/tools/basemap/build.test.sh

# The same image by hand. The commit is a REQUIRED build argument: the build
# fails without it, rather than an instance that cannot say which source it
# is. ⚠️ The context is the REPOSITORY ROOT since #780 (`-f`), and the server
# refuses an un-migrated volume, so the migrate step runs first.
docker build --build-arg OYL_INSTANCE_COMMIT="$(git rev-parse HEAD)" -f apps/instance/Dockerfile -t onyourleft-instance .
docker run --rm -v oyl-data:/data onyourleft-instance node src/operator/cli.ts migrate
docker run --rm -v oyl-data:/data -p 127.0.0.1:8787:8787 onyourleft-instance

# #807's deployment and #52's one command, on a machine with Docker Compose and
# a filled-in apps/instance/deploy/home/.env (template: instance.env.example
# there): builds this checkout, snapshots the data, migrates, starts, waits for
# /ready, and rolls itself back if the new build is not ready. `--rollback` by
# hand. docs/self-hosting/home-machine.md is the guide. Performed and timed on
# a Mac with Docker 29.5.3 on 2026-09-29 (deploy 10 s, rollback with a restore
# 9 s); the owner's Windows box is issue #733's. NOT a gate.
bash apps/instance/deploy/home/deploy.sh
# The same script in a release bundle (#2786), with `release.image` beside it:
# pulls that digest and builds nothing, and needs no git. `--image REF` deploys
# REF instead, from either place.
bash deploy.sh
bash deploy.sh --image ghcr.io/openzigs/onyourleft-instance@sha256:<digest>
```

`scripts/check-repo-rules.sh` enforces:

| Rule | Fails when |
|---|---|
| `LIC001` | a source file under `packages/` is missing an SPDX header, or declares one other than `Apache-2.0` |
| `LIC002` | a source file under `apps/` is missing an SPDX header, **or** declares one other than `AGPL-3.0-or-later` |
| `LIC003` | a package manifest declares a licence its path does not permit |
| `LIC004` | a package under `packages/` **or `apps/`** has no `LICENSE` file of its own |
| `LIC006` | an entry in `.spdx-exempt` names a file that is not there, a directory, an absolute or `..` path, or uses glob syntax — see §3a |
| `SCOPE001` | ANT+ is referenced anywhere in a source tree, **or named as a dependency in a `package.json` under `packages/` or `apps/`** (see §6) |
| `WF001` | `pull_request_target` appears in a `.github/workflows/` file (see §8) |
| `ADR001` | two ADRs share a number |
| `ADR002` | an ADR filename is not `NNNN-kebab-case.md` |
| `ADR003` | an ADR's `## Amendments` section is followed by **any** heading, or there are two of them, or an entry does not open with a bold ISO date, or an entry is dated **before the one above it**, or an **unclosed code fence** would hide any of those — see §7 and [ADR 0013](../adr/0013-adr-amendments.md) |
| `ADR004` | an ADR under `docs/adr/` declares no **Status**, **Context**, **Decision** or **Consequences** — §7's sentence, which nothing enforced until [#416](https://github.com/openzigs/onyourleft/issues/416). ⚠️ The matcher is **two spellings and no more**, decided rather than guessed: a level-2 heading whose text is the word (`## Decision` and `## Decision: what was chosen` count, `## Decisions` does not), and — for **Status** alone, because it is metadata rather than prose — a bold label opening a line (`- **Status**:` or `**Status**:`). A rule accepting any line that *contains* the word would pass every ADR here without reading one, since each discusses its own consequences in a sentence. Fences are blanked first, so a quoted example is an example; an **unclosed** fence is `ADR003`'s finding and deliberately not a second, misleading one here |
| `SPIKE001` | two files under `docs/spikes/` declare the same `NNNN` prefix. [#493](https://github.com/openzigs/onyourleft/issues/493). ⚠️ A **new id rather than a widening of `ADR001`**, and the reason is the remedy sentence: `ADR001` tells the reader to renumber the unmerged file, and §7 says of a spike *"Do not renumber one"*. The unmerged file takes the **next free number** and nothing is renumbered — so a collision found after merge has no cheap repair at all, which makes this **strictly worse** than the ADR case `ADR001` exists for. It happened twice, both live on 2026-09-22 (0005 and 0006), and neither was caught by a gate: two differently-named files are two new files and git merges them clean. Both paths are named on one line, for `ADR001`'s own #118 reason |
| `SPIKE002` | a filename under `docs/spikes/` is not `NNNN-kebab-case.md` — `ADR002`'s check applied to the directory §7 gives the same convention. It runs **first** and `continue`s, which is what makes `SPIKE001`'s string packing safe |
| `SPIKE003` | `docs/spikes/` is absent, or holds no write-up. ⚠️ This is what stops the two above passing over nothing: a rule that walks a path which is not there reports clean for ever, which is `LIC006`'s reason applied to a directory and #142's shape applied to a selector — failing closed against *deleting* the directory and **open** against *renaming* it. The directory is therefore **asserted**, as `check-wiring.mjs` asserts `WATCHED_PREFIXES` and as `ASSET005` asserts the manifest is present. Measured 2026-09-23: removing its two `report` calls turns exactly two of the suite's 206 cases red and nothing else; pointing the walk at a suffix nothing uses makes it fire on this repository |
| `REL001` | signing key material is committed anywhere — by name (`.jks`, `.keystore`, `.p12`, `.pfx`, `.key`, `keystore.properties`, and since #1761 iOS's `.mobileprovision` and `.cer`) **or** by content (a `PRIVATE KEY` block in a file with an innocent name, which is how an App Store Connect `.p8` key is caught). `.gitignore` ignores the same names. #95, and the one rule here whose violation cannot be undone by fixing it. ⚠️ Since #229 both halves walk the **same** prune list every other rule walks: it used to keep its own, which excluded `fixtures` and kept `coverage`, so a `.jks` under `packages/fit/fixtures/` was invisible while a PEM beside it was reported |
| `REL002` | any Gradle file under `apps/mobile/android` declares a target API level below **36**, or the project declares none at all. Checked here rather than in Gradle because CI does not build Android — a rule that only fires inside a build nobody runs never fires. ⚠️ Since #95 it reads **every** Gradle file and follows the value rather than the filename: it used to open `variables.gradle`, take the first match and pass silently when that file was absent, so deleting it, overriding the ext property with a literal in `app/build.gradle`, appending a lower value below a compliant one, and AGP's current `targetSdk` spelling were four green regressions |
| `REL003` | a **tracked** file (`git ls-files`, so a `git add -f` past `.gitignore` is caught) matches a hosted-setup secret path in `scripts/hosted-secret-paths.txt`, read by `scripts/hosted-secret-paths.sh` with `.gitignore`'s meaning (a glob with no `/` matches a name at any depth, `**/` the end of a path, `/**/` any number of directories, a trailing `/` a directory, and the last matching line wins): the MCP configs (`.mcp.json` at any depth, `.cursor/` and `.vscode/` `mcp.json`, `.claude.json`), `*.pem`, `*.ppk`, `id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, `*_ed25519`, `*.env`, `.env.*`, every deploy's `secrets` **by prefix** (any file or directory in a deploy whose name starts with it, so `secrets.tar.gz` and `secrets copy 2/` too, #3805; the deploy's lines take `apps*/instance*/deploy*/` as a prefix too, so a copy of a directory above them, `deploy copy/`, `instance-old/` or `apps.1/`, holds nothing they refuse), and **by name at any depth** what a deploy's `secrets/` holds (`instance-secret-key`, `setup-code`, `metrics-token`, `smtp-password`, `discord-bot-token`, `application-key`), `.deployed*`, `known_hosts`, `ssh_config` and the deploy's key `deploy_ed25519.pub`, so a copy of a deploy directory moved elsewhere (`ops/vps.1/`) is refused too (#3805), restic, rclone and B2 credential files, Terraform state and variables, `.dev.vars`, `.netrc`, and since #3726 setup, drill and check logs, `*.token`, `grafana-*.json` exports, the deploy's `*.pub` (refused again below the `!` lines), Caddy's `caddy_data/` and `caddy_config/`, `tailscaled.state` and exported Tailscale policy files. **In any case** (`nocasematch`), **as a backup** (`.bak`, `~`, and since #3761 `.old`, `.rej`, `.tmp`, `.swn`; since #3780 `.backup`, `-old`, ` copy`, a numbered `.1` or `.~1~`, and vim's `.name.un~`), and **as a directory** with everything under it (`id_rsa_keys/`, a copied `secrets.bak/` or `secrets copy/`, #3761); a directory glob matches a directory only, and a `*` in the last part of a glob with a `/` stops at `/` as git's does (#3805). `.gitignore` ignores `*.[0-9]`, `*-old` and `* copy` as files anywhere and as directories only in the deploy tree (#3805), so `docs/v1.2/` stays committable. Only the `!` lines re-allow, and the list's are an allow-list: a deploy's `secrets-docs/` directory (#3805), `*.env.example`, `.mcp.json.example`, the two template names #3724 allowed, and `id_*.pub`; never anything under `secrets/`. **Fails closed**: it is silent only where there is no `.git` (a tarball); a `.git` git cannot read (a corrupt index, a bad `GIT_DIR`, no git), a missing list or matcher, or a list naming nothing is a finding, and so is a path more than 32 directories deep or longer than 4096 characters, which is refused without being matched (#3805: matching time grows with a power of the depth, and with the length of the names). The suite tracks both samples of every line, in upper case and as backups, checks `.gitignore` ignores the same samples and holds the list's globs verbatim and in order, and runs the hooks and the range check below. #3724, #3738 |
| `REL004` | a real deployment value in `apps/instance/deploy/`, `docs/self-hosting/`, `.github/`, `docs/agents/`, `docs/operating-an-instance.md` or a file directly inside `apps/instance/` (the last four since #3737): a public IPv4 or IPv6 address, a healthchecks ping URL with a UUID, an `ntfy.sh/<topic>` URL, a `*.ts.net` name, a `*.grafana.net` stack, a Backblaze key ID or key, a Resend `re_` key, or the project's real hostname; and that hostname anywhere in `apps/`, `packages/` or `scripts/` (source and tests stay host-neutral; an ADR or an issue may name it). **One exception** (#3965, owner ruling 2026-12-08): `apps/web/hosted-instance.card`, the hosted instance's card the app compiles in (#3510), is read for every kind, and the hostname is admitted on its one card line alone, when the file is plain text and that line is, whole, a well-formed `oyl-instance:https://<one lower-case label under the domain>#<52 base32>` card (`-hybrid` optional); the hostname anywhere else in it, or in any other file, still fails. The hooks apply the same exception (`deploy_value_card_line`, `deploy_value_path_findings` in `scripts/deploy-values.sh`). A card path that is not a regular file (a symbolic link, dangling or not, or a directory) is a finding (#3978). **The rule checks the card line's shape and keeps deployment values out of every other line and file; it does not check which host the card names** (owner ruling 2026-12-08, #3978: document, do not pin). What checks that is the release step in `apps/mobile/RELEASE.md` §8 (#3510), which before every release build compares the committed card with the one the live box itself prints, and the app, which refuses a card whose key does not match the instance's loudly (ADR 0047 D-6). Fails closed (#3737): a file in those every-kind paths that holds a NUL byte (UTF-16, a binary) is a finding of its own, every grep reads with `-a` so a stray byte cannot make a file "binary" and skipped, and under `LC_ALL=C` so a byte that is not valid UTF-8 cannot hide a line from macOS's grep (#3978), the walk there prunes only `.git` and `node_modules` (a deploy's `build/` is read), and a pattern library that does not load is a finding. Allowed: RFC 1918, RFC 5737, loopback, link-local, `0.0.0.0/8`, `224.0.0.0/3`, ULA, `2001:db8::/32`, the tailnet range written as exactly `100.64.0.0/10`, Tailscale's MagicDNS resolver `100.100.100.100` (the same on every tailnet), the tile host, and a placeholder (`<…>`, `${…}`, a label starting `your-`, or the label `example`). The one key-shaped item that may be committed is the public release-signing key's **fingerprint**, the trust anchor for `git verify-tag`: no pattern matches one, and a near-miss pins it. The patterns are `scripts/deploy-values.sh`, which `scripts/check-pr-text.sh` reads too; the cases are `scripts/deploy-values.cases.sh`, one red and one near-miss per kind, which both suites read. A finding names the file, line and kind, **never the value**, because the CI log is public. Every path read for every kind is asserted present. #3726, #3737 |
| `XML001` | `--` appears inside an XML comment in a non-generated `.xml` file, which XML 1.0 §2.5 forbids and no parser accepts. #225 — the rule exists because `AndroidManifest.xml` shipped in #87 with three of them and passed every gate here for months, until the first Gradle build ever run failed on it |
| `XML002` | an XML comment is never closed — the `DOC002` failure mode in XML, where the scanner's state sticks, everything after it is silently skipped, and a parser drops every element that follows |
| `XML003` | a `<![CDATA[` section is never closed. #229, and it is the rule that keeps the two above honest: before it, an unclosed CDATA set the scanner's state and nothing cleared it, so **`XML001` and `XML002` went silent for the rest of the file and it reported clean** — `DOC002`'s own failure mode inside the rule written because of `DOC002`. Closure is now decided where a region opens, so the section is reported **and** the scan carries on |
| `XML004` | a processing instruction is never closed with `?>`. The same construct class, and the reason a PI is tracked at all: `Comment` is not a production inside `PIContent`, so `<?php <!-- a -- b --> ?>` is valid XML that #225's first version reported as `XML001`. Tracking it fixes that false positive; `XML004` is what stops the tracking becoming a second way to switch the scanner off |
| `SH001` | a shell script anywhere the walk reaches pipes into `grep -q` (or `--quiet`). [#743](https://github.com/openzigs/onyourleft/issues/743): under `set -o pipefail`, `grep -q` exits at its first match, a producer still writing dies of SIGPIPE, and the pipeline reads a MATCH as "no match". ⚠️ **It is not about the pipe buffer**, which is what this repository believed until #743: on Linux bash's `printf` writes one line per `write(2)`, so any producer of two or more lines can lose the race. The negated form (`! … \| grep -q`) turned a lost race into a silent PASS in about eight fixture assertions. Every pipeline is refused, a one-line producer included, so there is no allowlist to grow; read a here-string instead (`grep -q x <<< "${out}"`). A comment line may name the pipeline. ⚠️ Since [#758](https://github.com/openzigs/onyourleft/issues/758) a pipe that ENDS a line, feeding a `grep -q` that opens the next code line, is refused too; the line-at-a-time pattern alone could not see it |
| `ASSET001` | a committed **binary** exists that `ASSETS.toml` does not name. #339, filed before the first `.glb` exists rather than after. ⚠️ Discovery walks for binaries by **content** — a NUL byte in the first 8000, which is git's own rule — and deliberately **not** by an extension list: a list fails closed against deleting a format and **open** against adding one, which is #142's defect exactly |
| `ASSET002` | `ASSETS.toml` names a path that is not there. A stale entry records the provenance of nothing. A glob lands here rather than being refused as syntax, unlike `.spdx-exempt`: the lookup is string equality, so a pattern truly names no file |
| `ASSET003` | a named file's SHA-256 does not reproduce, or none is recorded. ⚠️ It pins **what is committed**, so a substitution is visible; it does **not** establish that the bytes are the upstream artefact they name, which nothing offline can — `apps/mobile/README.md` §4 still stands on `gradle-wrapper.jar` |
| `ASSET004` | an entry's licence is absent, on **no** list, or not permitted where the file lands. Permissive anywhere; weak (`CC0-1.0` and friends) and — since #357 — attribution-requiring (`CC-BY-4.0`) under `apps/` only; and — since #991, [ADR 0043](../adr/0043-ofl-display-typeface.md) D-1 — `OFL-1.1` for a **font file** (`woff2`, `woff`, `ttf`, `otf`) under `apps/` only; and `ODbL-1.0` for a `.json` file directly in one of the five directories `ASSET_DATABASE_DIRS` names (circuits, Delivery levels, presets, since #4645 compositions and, since #4846, the stored light's indexes), and for a `.light` file or the `LICENCE.txt` directly in a route's own directory under `apps/web/public/light/`. ADR 0015 D-2's distributed-closure table, applied to a committed file. ⚠️ Fails **closed**, and this row used to name `CC-BY-4.0` as an example of that: [ADR 0023](../adr/0023-cc-by-assets-and-attribution.md) ruled on it, so the examples are now GPL, AGPL, `CC-BY-SA-4.0` and **`CC-BY-NC-4.0`**, which is two letters from an admitted one and non-OSI |
| `ASSET005` | `ASSETS.toml` is absent, or does not parse. ⚠️ Five ids where #339 names four, and the fifth is the reason the other four cannot pass vacuously — the same move `LIC006` made for `.spdx-exempt`. An unrecognised key is **refused rather than ignored** (ADR 0017 D-4's choice, for the same reason), and a manifest that does not parse **stops the walk** rather than reporting every entry after the bad line as unnamed |
| `ASSET007` | a **derived** entry — one this repository made from an upstream input rather than committed as the upstream bytes — records its `input`, `inputsha256`, `script` and `tool` together, with `modified`, and the `script` it names is committed. #430, [ADR 0026](../adr/0026-realistic-game-world.md) D-5. ⚠️ The four keys are ACCEPTED on any entry and REQUIRED together, so a derived row cannot be half-recorded; what `ASSET003` pins is still the committed bytes, and what these add is that they can be **made again** — `realistic:process --check`, run by hand because CI has no Blender, and `provenance.test.ts` holding every row to the pipeline's own table |
| `ASSET006` | an entry whose licence **requires attribution** records no `creator`, no `url` or no `modified`. #357, [ADR 0023](../adr/0023-cc-by-assets-and-attribution.md) D-3. ⚠️ It fires on a licence `ASSET004` has just **permitted**, which is what makes it a rule rather than a branch: CC-BY is the only identifier in either set whose obligation is **continuing** — discharged by the shipped app crediting the work every time it ships, not by the manifest row existing — so the data [#358](https://github.com/openzigs/onyourleft/issues/358) generates the credits screen from is checked where the asset enters the tree. Widening a list alone would have satisfied "a CC-BY asset now passes" and left the obligation unchecked, which is this repository's own recurring defect shape |
| `ASSET008` | a **vector or animation file** under `apps/` or `packages/` — an `.svg`, `.lottie` or `.riv` (any case), or a `.json` whose **top-level** object has `"v"`, `"fr"` and `"layers"` (a Lottie document) — is not named in `ASSETS.toml`. [#937](https://github.com/openzigs/onyourleft/issues/937). ⚠️ **The one extension list in the asset rules, on purpose**: `ASSET001` finds binaries by content and is blind to text, and a text file carries no signal that it is somebody else's work, so what can be keyed on is its kind. It fails open against a format it does not name; `.gltf` and `.obj`, which it left undiscovered, are `ASSET009`'s since #3250. It runs **before** the binary sniff, so a binary `.riv` or `.lottie` is one `ASSET008` rather than an `ASSET001`. The Lottie sniff is a brace walk that skips strings, so a `package.json`, or the three names only nested or inside a string, is not one. Walks `repo_files`, so `node_modules`, `dist` and the rest of `GENERATED` are pruned. A named file is then `ASSET002`–`ASSET004`'s like any entry — a named `CC-BY-SA-4.0` SVG is red by `ASSET004`. Art drawn **in code** is a `.tsx` and is not matched |
| `ASSET009` | a **3D model** under `apps/` or `packages/` — a `.glb`, `.gltf`, `.obj`, `.fbx`, `.dae`, `.blend`, `.stl`, `.ply`, `.3ds` or a `.usd` kind, any case — breaks one of three things. It is in a **text** format and `ASSETS.toml` does not name it (a binary one nobody named is still `ASSET001`'s: one file, one finding). Under `apps/`, its row's licence is one `ASSET004` permits and is neither `CC0-1.0` nor `CC-BY-4.0` — a model under MIT passed until then; under `packages/` `ASSET004` already admits a permissive licence alone. Or its row carries no `https` link in `source`, `url` or `input`. [#3250](https://github.com/openzigs/onyourleft/issues/3250), [ADR 0049](../adr/0049-open-asset-sources-for-the-realistic-world.md) D-10 and [ADR 0099](../adr/0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md) D-5. ⚠️ An extension list, as `ASSET008` is, and it fails open the same way; it does not hold a **texture** to the two licences |
| `AGENT001` | a topic file under `docs/agents/` is not linked from the root `CLAUDE.md`. Since 2026-10-05 the root is an index and everything else is in topic files an agent reads when its work reaches that area; a topic file the index does not name is an instruction nobody is sent to read. A mention in prose is not enough — it must be a Markdown link to `docs/agents/<file>`, which is what the topic map writes |
| `AGENT002` | the root `CLAUDE.md` is larger than **48 KiB** (49 152 bytes, about 12 000 tokens). Every agent session, and every subagent it dispatches, loads that file whole on every turn, which is why it was split; new text goes in the topic file whose area it is, with a pointer in the index if every task needs to know it exists |
| `AGENT002` since [#1170](https://github.com/openzigs/onyourleft/issues/1170) | the root `CLAUDE.md` is larger than **15 KiB** (15 360 bytes, about 3 800 tokens). ⚠️ The row above is #1156's 48 KiB, kept verbatim because #1170 moved text and deleted none: the root now holds only the always-on rules, the essential commands and the map |
| `AGENT003` | an **area** `CLAUDE.md` — any `CLAUDE.md` under `apps/` or `packages/`, `node_modules`, `dist` and `coverage` pruned — is larger than **8 KiB** (8 192 bytes). Claude Code loads one whenever a session works beneath it, so it is the root's cost one directory down; the detail goes in the topic file it points at. [#1170](https://github.com/openzigs/onyourleft/issues/1170) |
| `PRESET001` | a built-in preset route file (a `.json` directly in `apps/web/src/game/presets/data/`, the files the app's loader reads) is larger than **512 KiB** (524 288 bytes), or the files together are larger than **2 MiB** (2 097 152 bytes). [#4335](https://github.com/openzigs/onyourleft/issues/4335), [ADR 0112](../adr/0112-preset-routes-on-famous-us-roads-shipped-in-the-app-under-odbl.md) D-2.3, the owner's ruling of 2026-12-13. The size is the raw bytes on disk as committed (`wc -c`), not what a browser is sent compressed. A dotfile is not counted, because Vite's glob skips it, and a `data/` that is itself a link is followed, because the glob follows it. A link among them is counted by what it points at; anything that is not a regular file or a link to one is a finding and is never read, and one that cannot be read is a finding rather than a file of no size. `presets-rule.test.ts` holds the loader's glob to the rule's directory and extension; a tree with no such directory is not checked |

`scripts/check-licence-hashes.sh` enforces one more, separately because it hashes files rather than
reading paths:

| Rule | Fails when |
|---|---|
| `LIC005` | a licence text no longer matches the SHA-256 digest ADR 0001 records for it, **or** ADR 0001 no longer records a digest for one of them, **or** a leaf package's own `LICENSE` is not byte-identical to the canonical text its path requires |

`scripts/check-env-example.sh` enforces one more, separately because it reads code rather than paths:

| Rule | Fails when |
|---|---|
| `ENV001` | a source file under `apps/` or `packages/` reads an environment variable `.env.example` does not list, **or** `.env.example` is missing |

`scripts/check-doc-links.sh` enforces two more, separately because it reads **prose** and then
resolves paths out of it:

| Rule | Fails when |
|---|---|
| `DOC001` | a relative link in a `.md` file points at nothing. Absolute URLs, `mailto:` and bare `#anchor` targets are skipped; a `#fragment` is stripped before the path is resolved, and a link inside a code fence is an example rather than a link |
| `DOC002` | a code fence is never closed. Without it the fence state machine sticks and every link after the fence is skipped **while the file reports clean** — the "rule that cannot fire" shape this repository has now shipped five separate times |

`scripts/check-dependency-licences.mjs` enforces one more, separately because it reads the installed
dependency graph rather than the repository:

| Rule | Fails when |
|---|---|
| `DEP001` | a dependency's own licence is not permitted in the closure and path where it was found — including a licence in none of [ADR 0015](../adr/0015-dependency-licences.md)'s tables, which fails closed |
| `DEP002` | **third-party copyleft in the *distributed* closure of an application.** [ADR 0025](../adr/0025-app-store-additional-permission.md) D-5: an app ships through an app store under an additional permission this project's copyright holders grant (`COPYRIGHT`), and that permission cannot cover anybody else's GPL, LGPL or AGPL code. ⚠️ **Until ADR 0025 this was permitted**, and a reviewer who remembers *"GPL is fine under `apps/`"* is remembering the **build-time** half, which still is. One such dependency is one third party able to have the app removed from a store, which is what a single copyright holder did to VLC in 2011 |

The stack the workspace is built on is decided in ADR 0005 and is not open:

| Concern | Decision |
|---|---|
| Language | TypeScript **6.0.3** — *not* 7.x, see §8 |
| Runtime | Node **26** (Active LTS from 2026-10-28; ADR 0005's amendment of 2026-10-29) |
| Package manager | **pnpm 11** workspaces |
| Web client | React 19 + Vite 8 |
| Styling | `theme.css` over `design/tokens.ts`, and since #950 Tailwind CSS **4.3.3** utilities built from those tokens (`tw:` prefix, no preflight) — [ADR 0042](../adr/0042-tailwind-and-radix-over-the-tokens.md) |
| Headless UI primitives | Radix, one package per primitive, lazily loaded — `@radix-ui/react-alert-dialog` 1.1.23 since #950 (ADR 0042 D-6) |
| Test runner | Vitest 4.1.12 + `@vitest/coverage-v8` |
| Linter / formatter | ESLint 10 + typescript-eslint + Prettier 3 |
| Typechecker | `tsc --noEmit` |
| Local data layer | IndexedDB via **Dexie 4.4.5** |
| Migration tool | **Dexie's own versioned schema** — no separate migrator; see §5 |
| Monorepo task runner | none |

**When you run tests, always use the run-once form.** Vitest defaults to watch mode and a watching
process never belongs in a gate. `pnpm run test` is already the run-once form; `pnpm exec vitest` is
not.
