# Contributing to On Your Left

## Licensing of contributions

This project uses two licences, split along a deliberate boundary:

| What | Licence | Why |
|---|---|---|
| The application — instance server, web app, deployed product | `AGPL-3.0-or-later` | Nobody can run a closed hosted fork of this service |
| The reusable leaf packages — domain types, FIT/GPX/TCX codec, BLE sensor layer | `Apache-2.0` | Others can adopt them freely, and they carry an express patent grant |

Anything **not** explicitly marked Apache-2.0 is AGPL-3.0-or-later.

⚠️ **A contribution under `apps/` is made under `AGPL-3.0-or-later` *together with* the additional
permission in [`COPYRIGHT`](COPYRIGHT)** — a GNU AGPL §7 permission to convey store executables
through the Apple App Store and Google Play. Your `Signed-off-by:` line covers it. This is not a
courtesy notice: §7 says a permission reaches later material only if *its contributor* places it
there, and an AGPL app whose contributors had not could be removed from a store on any one
contributor's notice, which is what happened to VLC in 2011.
[ADR 0025](docs/adr/0025-app-store-additional-permission.md) has the reasoning. It changes nothing
about your source, which stays AGPL, and nothing about `packages/`, which is Apache-2.0.

**The boundary is a path.** Everything under `packages/` is Apache-2.0 and everything under
`apps/` is AGPL-3.0-or-later, without exception — so the directory your change lands in
answers the licence question, and you do not have to ask. This is stricter than ADR 0001
requires, deliberately: a path cannot be silently mis-declared the way a manifest field can.
Each package still carries its own `LICENSE` **and** a matching manifest declaration; the path
rule backs those up rather than replacing them.

Run `bash scripts/check-repo-rules.sh` to check it locally. It needs no install. CI runs the same
script on every pull request, so it is faster to run it yourself than to find out from a red build.

**Turn on the repository's hooks once per clone:**

```bash
git config core.hooksPath .githooks
```

They refuse a commit or a push that adds a credential file: an `.mcp.json`, an SSH or TLS private key,
an env file, a deploy's `secrets/` (the list is `scripts/hosted-secret-paths.txt`). They also refuse a
real deployment value (a public address, a ping URL, a key) in the hosted templates, which is rule
`REL004`. CI refuses the same things, but a pushed commit is public and permanent, so the hook is the
check that comes in time.

Setting `core.hooksPath` **replaces** `.git/hooks`: git then runs no hook of your own from there. To
keep one, put it in your own directory with a line that also runs `.githooks/`'s, and point
`core.hooksPath` at that. Until a clone turns the hooks on, `bash scripts/check-repo-rules.sh` says
so in a note. A branch cut before the hooks existed has no `.githooks/` and runs none, whatever the
setting; CI's checks still read it.

Full reasoning: [`docs/adr/0001-licence.md`](docs/adr/0001-licence.md) and
[`docs/adr/0005-tech-stack.md`](docs/adr/0005-tech-stack.md).

**The name and the logo are not licensed by any of this.** The owner's logo, wordmark and icon are
CC-BY-4.0 as art (`ASSETS.toml`), and CC BY 4.0 §2(b)(2) grants no trademark rights; a fork may say
it is based on On Your Left and may not pass itself off as it. [`TRADEMARKS.md`](TRADEMARKS.md) is
the policy.

## Sign your commits (DCO)

Every commit must be signed off under the
[Developer Certificate of Origin 1.1](https://developercertificate.org/):

```bash
git commit -s -m "feat: your change"
```

That appends a line like:

```
Signed-off-by: Your Name <your.email@example.com>
```

By signing off you certify the DCO — in short, that you wrote the contribution or
otherwise have the right to submit it under the project's licence, and that you
understand the contribution and the sign-off are public and permanent.

**There is no CLA.** You keep your copyright. Nobody — including the maintainers —
can take your contribution proprietary later, because relicensing this project would
require unanimous consent from every contributor. That is intentional; see ADR 0001.

## Source file headers

Every source file carries an SPDX identifier as its first line, matching the package
it lives in:

```
// SPDX-License-Identifier: AGPL-3.0-or-later
```

```
// SPDX-License-Identifier: Apache-2.0
```

This is linted in CI, so a missing or mismatched header fails the build rather than
being caught in review.

## Adding a dependency

Check the dependency's licence against the package it lands in **before** adding it:

- A **GPL** or **AGPL** dependency can only be used by the AGPL application, never by
  an Apache-2.0 leaf package.
- A **permissive** dependency (MIT, BSD, Apache-2.0, ISC) is fine anywhere.
- Anything **non-open-source** — including Garmin's FIT SDK — needs a decision recorded
  as an ADR first. See #58 for why this is not theoretical.

## Before opening a pull request

- Tests pass, and you have watched each new test fail before making it pass.
- `bash scripts/check-repo-rules.sh` and `bash scripts/check-licence-hashes.sh` are clean. CI runs
  both on every pull request, along with their own test suites and `shellcheck scripts/*.sh`.
- The linter is clean on the files you changed.
- Your commits are signed off.
- The PR references the issue it resolves.
