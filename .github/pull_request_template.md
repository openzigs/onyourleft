<!--
Two things in this template have cost this repository real incidents. They are
the two with a ⚠️. Everything else is ordinary.
-->

## What this changes

<!-- One paragraph. What a reviewer needs before they read the diff. -->

## Issue

<!--
⚠️ THE CLOSING KEYWORD MUST BE RIGHT WHEN THE PULL REQUEST IS OPENED.

GitHub creates the issue link at open time and **editing this body afterwards
does not remove it** — nor does overriding the squash message on merge. An issue
linked by `Closes #N` that was later softened to `Refs #N` still closes, and the
close event carries no commit id, which is the only outward tell. This cost #42,
#43 and #31, each closed against an explicit written decision not to.

Use `Refs #N` when any acceptance criterion is deferred, needs hardware nobody
in the loop has, or is otherwise not discharged by this pull request.

Prose counts too: #29 was closed by a `Resolves #29` inside an ADR table cell.
-->

Closes #
<!-- or: Refs # -->

## Mutations

<!--
⚠️ THIS IS THE GATE. docs/agents/quality-gate.md §5: there is no coverage percentage in this
repository and you must not add one — the mutation list is what stands in for
it. For each meaningful test: break the implementation, watch the test go red,
restore it, and record what went red here.

A mutation that comes back GREEN is a finding. Report it and fix it; do not
drop it from the list.

  M1  <what you broke>                        RED (<n> tests)
  M2  <what you broke>                        GREEN -> RED, see below
-->

| Mutation | Result |
| --- | --- |
|  |  |

## Gate

<!-- Tick what you actually ran. An unticked box is more useful than a wrong tick. -->

- [ ] `pnpm run check:repo`
- [ ] `pnpm run format:check`
- [ ] `pnpm run lint`
- [ ] `pnpm run typecheck`
- [ ] `pnpm run test`
- [ ] `pnpm run build`
- [ ] `pnpm run check:licences` (if any dependency changed)
- [ ] `pnpm run test:browser` (if `apps/web/src/map/` or the harness changed)

## Hosted checklist

<!--
Only for a hosted deploy change. Which changes those are is stated once, in docs/agents/instance.md,
"Which changes these rules cover" (docs/self-hosting/home-machine.md is not one). Delete the section
otherwise. Rules: docs/agents/instance.md, "Hosted deploy rules". Tick what is true.
-->

- [ ] Host-neutral templates only; no value from the real deployment is in the diff or this body
- [ ] No address, tailnet name, account or key ID, ping URL, ntfy topic, contact point, bucket name or
      ACME account URI; no raw check or drill output, setup log or drill athlete key
- [ ] Secrets only in `OYL_INSTANCE_SECRETS_DIR`; `.env` holds none; MCP credentials go in user-scope
      config, never `.mcp.json`
- [ ] No IP address in any log; no request-capturing error tracker, fail2ban or CrowdSec
- [ ] No workflow gains a deploy credential of any kind (secret, variable, OIDC trust, deploy key,
      self-hosted runner, webhook, an image the box pulls), a deploy step or a hostname
- [ ] Deploys build only owner-signed tags, verified on the box with no bypass; no agent created or
      moved a tag
- [ ] Evidence is PASS/FAIL lines and timings only; fixtures are synthetic
- [ ] No agent session ran on the hosted box after the first invite was sent
- [ ] Fable 5.2 security review of the final head before merge: listed under "Waiting on the owner",
      not claimed

## What is NOT discharged

<!--
Anything an acceptance criterion asks for that this pull request does not
deliver, and what would settle it. "Nothing" is a fine answer. A criterion
reported as met when nothing checked it is worse than one reported as open.
-->
