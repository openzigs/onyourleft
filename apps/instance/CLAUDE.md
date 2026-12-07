# apps/instance — area instructions

Claude Code loads this file whenever a session works on files under `apps/instance/`, on top of the root
[`CLAUDE.md`](../../CLAUDE.md), whose always-on rules still apply. Keep it short: it has an 8 KB budget
(`AGENT003`), and detail belongs in the topic files it points at. Same authority as the root.


## Always here

- Every file is **AGPL-3.0-or-later**: `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- It must not import `apps/web` or `apps/mobile`, and nothing in the client may import it: the client
  reaches an instance over the network through one module (ADR 0036 D-3).
- ADR 0036 D-3's four invariants in the root bind this server above all: the device copy is canonical,
  and the instance never becomes the only place a rider's data is.
- Only `src/store/` may import the SQLite driver or Kysely, and any new runtime dependency needs a row
  in ADR 0037 D-9's table.

## Read before working here

- [`docs/agents/instance.md`](../../docs/agents/instance.md) — the server, store, identity, sync, the history index and the room core.
- [`docs/agents/commands.md`](../../docs/agents/commands.md) §4a — the instance's commands (tests, `test:workerd`, the operator CLI, the image).
- [`docs/agents/ci.md`](../../docs/agents/ci.md) §4c — what CI runs of the instance, and why `test:workerd` is local only.

## Hosted deploy rules

The project runs one public instance (ADR 0105). These bind every agent and PR. A hosted deploy
change also carries the checklist and the review gate; which changes those are (including logging,
request handling, error reporting or a new dependency under `src/`, and the hosted gates and these
rules themselves) is stated once, in
[`docs/agents/instance.md`, "Which changes these rules cover"](../../docs/agents/instance.md#which-changes-these-rules-cover)
(`home-machine.md` is not one of them); the full rules are in the same file, "Hosted deploy rules".

- The deploy is **host-neutral templates**; no value from the real deployment is in the repository.
- **Never in the repo, an issue or a PR:** addresses, tailnet names, account and key IDs, ping URLs,
  ntfy topics, contact points, bucket names, the ACME account URI, raw check or drill output, the setup
  log, drill athlete keys.
- Secrets live only in `OYL_INSTANCE_SECRETS_DIR` on the box and the owner's password manager, except
  restic's `secrets-restic/` (#3731) and Alloy's `secrets-alloy/` (#3732), both owner-accepted 2026-12-06, each
  kept out of the instance's reach and listed in `docs/agents/instance.md` section 3. `.env`
  holds no secret. MCP credentials go in user-scope config, never `.mcp.json`.
- **No IP address is written to any log** (the privacy policy). No request-capturing error tracker, no
  fail2ban or CrowdSec.
- No workflow gains a deploy credential of any kind, a deploy step or a hostname. Deploys build only
  owner-signed tags, verified on the box with no bypass; an agent never creates or moves a tag.
- Evidence in a PR is PASS/FAIL lines and timings only. Fixtures are synthetic.
- A leaked value in an issue or PR comment is deleted, not edited, and the secret is rotated. Never
  repeat the value when reporting it: name the place and the kind.
- Such a PR needs a Fable 5.2 security review of its final head before merge: an owner gate, never
  claimed.
- **No agent session runs on the hosted box once the first invite is sent.** Agents work on it during
  setup only, while it holds no rider data; after that the owner acts by hand. Unsure whether the
  invite was sent: treat it as sent and ask the owner.

## Its row of the packages table

| Package | What it is | Must not depend on |
| --- | --- | --- |
| `apps/instance` | The instance server: HTTP now, rooms later. AGPL-3.0-or-later by path | `apps/web` and `apps/mobile` — and the client must not import it either. Any runtime dependency outside ADR 0037 D-9's table without a row like it |

## The server is `apps/instance`, not `apps/api`

> ⚠️ **This section used to forbid a server.** It said *"There is no server in Phase 1. Do not add
> one, do not scaffold `apps/api`"* — owner decision D6, which ADR 0036 supersedes. A reviewer who
> remembers that sentence is reading the old file, and an issue body that repeats it predates the
> ruling (§8, "Read the issue's revision block first"). **The server is `apps/instance`, not
> `apps/api`**: no package of that name exists or is planned.
