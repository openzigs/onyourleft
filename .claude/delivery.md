# Delivery pipeline constraints

Read by every agent that `/delivery:orchestrate` and `/delivery:plan-epic` dispatch. It adds to
[`CLAUDE.md`](../CLAUDE.md) and the files its map names; it repeats none of them, and where the two
disagree `CLAUDE.md` wins. It is not loaded into ordinary sessions, which is why these rules are
here and not there.

## Owner-only criteria

Some acceptance criteria can only be met by the owner. They are **gates on the merge, not defects in
the code**:

- "Owner screenshots before merge", or the owner's approval of draft wording.
- A check on the owner's tablet, phone, trainer or PC: a moving-ride frame check, a device session.
- The owner's acceptance of an ADR, an amendment, a new asset source or a budget change.
- Anything an issue words as "the owner confirms", "owner ruling" or "owner's call".

**Implementer.** Do everything up to the gate, so that the owner only has to look:

- Take the screenshots yourself, in the product's own renderer, at the sizes the issue names (the
  tablet is 1280×800), and say in the PR body where each file is. The CLI cannot attach images.
- Write draft wording in full and list every new sentence in the PR body.
- Write the ADR or amendment as Proposed, with the questions for the owner numbered and a
  recommendation for each.
- List what is still owed under a heading **"Waiting on the owner"** in the PR body. Do not claim an
  owner-only criterion as met, and do not leave it out.

**Reviewer.** An owner-only criterion that is still open is **never a blocking finding**. Report it
under "Waiting on the owner", outside the findings list, and recommend on the code alone. A review
whose only objection is an owner-only criterion says "merge with follow-ups — 0 blocking findings;
waiting on the owner for …". It is blocking only when the implementer could have done their half and
did not: no screenshots taken, wording not listed, the questions not written down.

**Nobody dispatched by a workflow merges.** The session that ran the workflow asks the owner.

## Hosted checklist

Applies to a hosted deploy change: the scope is stated once, in `docs/agents/instance.md`, "Which
changes these rules cover" (it excludes `docs/self-hosting/home-machine.md`, and includes logging,
request handling, error reporting or a new dependency in `apps/instance/src/`, and the hosted gates and
rule texts themselves). The rules are in the same
file, "Hosted deploy rules", and in short in `apps/instance/CLAUDE.md`; the owner ruled on 2026-12-04
that every agent adheres to them.

- **Implementer:** apply the checklist and list it, ticked, in the PR body under **"Hosted checklist"**:
  host-neutral templates only; nothing from the real deployment (addresses, tailnet names, account and
  key IDs, ping URLs, ntfy topics, contact points, bucket names, the ACME account URI, raw check or drill
  output, the setup log, drill athlete keys); secrets only in `OYL_INSTANCE_SECRETS_DIR` and `.env`
  holds none; MCP credentials go in user-scope config, never `.mcp.json`; no IP address in any log;
  no request-capturing error tracker, fail2ban or CrowdSec; no workflow gains a deploy credential of any
  kind (secret, variable, OIDC trust, deploy key, self-hosted runner, webhook, an image the box pulls), a
  deploy step or a hostname; deploys build only owner-signed tags, verified on the box with no bypass,
  and no agent creates or moves a tag; evidence is PASS/FAIL lines and timings only, with synthetic
  fixtures. No agent session runs on the hosted box once the first invite is sent. Once
  `scripts/check-pr-text.sh` is on `main` (#3737), run it over the PR's title, body, comments and
  commit messages before asking for review.
- **Reviewer:** check the checklist against the diff and the PR body. Any item failed is a
  **blocking** finding. A leaked value is blocking even if the PR is otherwise sound: say to delete it
  (not edit it) and rotate the secret, and never quote it: name the file, line and kind. Once
  `scripts/check-pr-text.sh` is on `main`, run it over your review before you post it.
- **Both:** the PR also needs a **Fable 5.2 security review of its final head before merge** (owner
  ruling 2026-12-04); a push after the review needs it again.
  It is an owner-arranged gate: list it under "Waiting on the owner" and never claim it. For the
  reviewer it is not a blocking finding.

## The machine and the checkout

- **Node 26.** `.nvmrc` says 26 and `engines` refuses anything else. If `node --version` is not 26,
  put a Node 26 on `PATH` first (with nvm: `~/.nvm/versions/node/v26.*/bin`). Do not work round the
  engines check.
- **Work in your own git worktree**, created from `origin/main` or the branch the lane comment
  names. The main checkout is shared by every lane and may be on another branch: never switch it,
  stash in it or commit in it. Create the worktree with `git worktree add … || exit 1`, so that a
  failed add cannot leave the next command running in the main checkout.
- **Name scratch files for your issue** (`pr-body-2794.md`, never `pr-body.md`). Lanes share a
  scratch directory, and a shared name has overwritten another lane's PR body before.
- **Pass the number to `gh pr edit`.** Without one it edits whichever PR the current branch has.
- **Fetch a PR head with a force refspec** (`+refs/pull/N/head:refs/remotes/pr/N`). Worktrees share
  refs, and a stale one has shipped an old build.

## Before you say a PR is ready

- **No per-case test timeout, in any form** (#1688). Grep your own added lines for `timeout`,
  `testTimeout`, `hookTimeout`, `test.slow` and a trailing numeric argument to `it`/`test`
  (`}, 120_000);`) before you push. A file that already has old ones does not license a new one:
  share a `beforeAll` load or test the pure function instead. A child process's own kill bound
  (`spawnSync(…, { timeout })`) and a WebAuthn `timeout` option are not test timeouts.
- **A failed job with every test file passing** is usually an unhandled rejection after teardown or
  a runner limit. Read the log's end before you call it a flake; re-run a known flake once, and name
  its issue in your report.
- **The mutation list** (`CLAUDE.md` §5) goes in the PR body: each mutation and what went red. A
  mutation that stayed green is reported as such, with what you did about it.
- **Check the closing reference after opening**: `gh pr view N --json closingIssuesReferences`. A
  closing verb beside a number in prose links that issue too.

## Stacked pull requests

- A PR whose base is not `main` **cannot link a closing keyword**. Say so in the body, and say that
  the reference must be checked again once the PR is retargeted to `main`.
- State the base branch and what it carries in the first lines of the body, so a reviewer reads the
  right diff.
- Do not rewrite another lane's branch. If your base moved, merge it into yours.

## ADR numbers

Most merge conflicts between lanes are the ADR records, not code.

- Before taking a number, read `docs/agents/adr-numbering.md` on `main` **and** every open PR
  (`gh pr list --search "ADR in:title"`): a number claimed by an open PR is taken.
- A new ADR touches three records: `docs/agents/adr-numbering.md`, `docs/agents/conventions.md` and
  `docs/architecture.md`. Change the fewest lines you can in each, and keep one "next free number"
  statement per file.
- When merging `main` into your branch, keep both sides' entries. Never edit an accepted ADR's body:
  a dated entry under `## Amendments` is the only change it takes.

## Reporting

- **Report once, at the end.** Do not hand back while CI is running to say that it is running. If
  you must stop before CI finishes, say exactly which checks are pending and that nobody is watching
  them.
- Lead with the state: the PR number, whether CI is green, what is not done. Quote a command as run
  only if you ran it, with what it printed.
- If the permission system refused an action, say what you were trying to do and stop. Do not ask
  another agent to do it for you.
