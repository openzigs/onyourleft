# Conventions in full

An agent-instruction topic file. The root [`CLAUDE.md`](../../CLAUDE.md) holds the always-on rules and the map;
this file holds the §7 conventions beyond the root's always-on ones: branches, the closing-keyword history, ADRs and their next free number, spikes, the changelog, and the protected-paths table, moved out of the root verbatim on 2026-10-07 (#1170) so that it is loaded
only when it is needed. **Read it when you open a branch or pull request, write an ADR or a spike, or edit a protected path.**

Same authority as the root. In the text below, "this file" and "CLAUDE.md" mean the root, the
area `CLAUDE.md` files and `docs/agents/` together, and a bare section number such as "§7" is
found through the root's topic map.

---


## 7. Conventions — the full list

- **Branches**: `feature/issue-{number}-{slug}`, from `main`. (Observed convention — `#18` used
  `feature/issue-18-licence`.)
- **A closing keyword must be correct when the pull request is OPENED.** GitHub creates the
  issue link at open time, and **editing the body afterwards does not remove it** — neither
  does overriding the squash commit message with `gh pr merge --body`. An issue linked by an
  `Closes #N` that was later softened to `Refs #N` still closes on merge, and the close event
  carries no commit id, which is the only outward tell. This cost #42, #43 and #31, each of
  which was closed against an explicit, written decision not to close it. If a PR must not
  close an issue — because an acceptance criterion is deferred, or needs hardware nobody in
  the loop has — **write `Refs #N` in the body you open with**. If you discover it too late,
  the honest repair is to file the remainder as its own issue and say on the closed one what
  happened; reopening leaves a mostly-done issue open for something that is really separate
  work. Prose that merely *mentions* a keyword counts too: #29 was closed by `Resolves #29`
  inside an ADR table cell.
- **ADRs**: `docs/adr/NNNN-kebab-case.md`, with **Status, Context, Decision, Consequences** —
  and since [#416](https://github.com/openzigs/onyourleft/issues/416) that is `ADR004` rather than
  prose. ⚠️ A reviewer who remembers this sentence being unenforced is reading the old file:
  deleting an ADR's `- **Status**: Accepted` line used to leave `check-repo-rules.sh` reporting
  clean at exit 0. Numbers are unique and `ADR001` enforces it. Check `docs/architecture.md` for which numbers are taken
  **and which are claimed by open issues** before you pick one. **The next free number is 0134**: 0133 is ADR 0133 (#5122, Accepted); 0132 is ADR 0132 (#5119, Accepted); 0131 is ADR 0131 (#5122, Accepted); 0130 is ADR 0130 (#5121, Accepted); 0129 is ADR 0129 (#5116, Accepted); 0128 is ADR 0128 (#5111, Accepted); 0127 is ADR 0127 (#5106, Accepted); 0126 is ADR 0126 (#5056, Accepted); 0125 is ADR 0125 (#5064, Accepted); 0124 is ADR 0124 (#5060, Accepted); 0123 is ADR 0123 (#5059, Accepted); 0122 is ADR 0122 (#5037, Accepted); 0121 is ADR 0121 (#5034, Accepted); 0120 is ADR 0120 (#5031, Accepted); 0119 is ADR 0119 (#4957, Accepted); 0118 is ADR 0118 (#4641, Accepted); 0117 is ADR 0117 (#4639, Accepted); 0057 is ADR 0057
  (#1748, Accepted), 0058 is ADR 0058 (#1752, Accepted), 0059 is ADR 0059 (#1804), 0060 is ADR 0060 (#1895),
  0061 is ADR 0061 (#1960), 0062 is ADR 0062 (#1557), 0063 is ADR 0063 (#2036), 0064 is ADR
  0064 (#2293), 0065 is ADR 0065 (#2360), 0066 is ADR 0066 (#2424), 0067 is ADR 0067 (#2457), 0068 is ADR 0068 (#2513), 0069 is ADR 0069 (#2640), 0070 is ADR 0070 (#2684), 0071 is ADR 0071 (#2707), 0072 is ADR 0072 (#2712), 0073 is ADR 0073 (#2720), 0074 is ADR 0074 (#2710, in its pull request #2724), 0075 is ADR 0075 (#2600), 0076 is ADR 0076 (#2759), 0077 is ADR 0077 (#2760, in its pull request #2762), 0078 is ADR 0078 (#2777, in its pull request #2793), 0079 is ADR 0079 (#2790), 0080 is ADR 0080 (#2780), 0081 is ADR 0081 (#2836), 0082 is ADR 0082 (#2794, in its pull request #2802), and 0084 is ADR 0084 (#2856, in its pull request #2863). 0086 is ADR 0086 (#2869), which skipped 0081 and 0083 to 0085, written in open pull requests. 0087 to 0090 are ADRs 0087 to 0090, the open-world ADRs of the epic #2880 (0087 #2885, 0088 #2887, 0089 #2888 and 0090 #2884: the owner's reservation of 2026-11-19, with #2884 moved off 0086, which was taken), and 0091 is ADR 0091 (#2886, moved off the 0090 the owner reserved for it, which #2884 took), 0092 is ADR 0092 (#2835, in its pull request #2864), 0093 is ADR 0093 (#3010, Accepted), 0094 is ADR 0094 (#3011, Accepted), 0095 is ADR 0095 (#3034, Accepted), 0096 is ADR 0096 (#3052, Accepted), 0097 is ADR 0097 (#2734, Accepted), 0098 is ADR 0098 (#2891, Accepted, in its pull request #2966), 0099 is ADR 0099 (#3250, Accepted), 0100 is claimed by the open pull request #3261 (#3245), 0101 is ADR 0101 (#3297, Accepted), 0102 is ADR 0102 (#3436, Accepted), and 0103 is ADR 0103 (#3429, Accepted), 0104 is ADR 0104 (#3432, Accepted 2026-11-28, merged 2026-12-09), and 0105 and 0106 are ADRs 0105 and 0106 (#3504, Accepted 2026-11-29, in one pull request), 0107 is ADR 0107 (#3475, Accepted 2026-11-29), 0108 is ADR 0108 (#3523, Accepted 2026-11-29), and 0109 is ADR 0109 (#3903, Accepted 2026-12-07), and 0110 is ADR 0110 (#4004, Accepted 2026-12-09, in its pull request #4044), so the number after 0110 is 0111. 0111 is ADR 0111 (#3604, Accepted 2026-12-22, in its pull request #4323), and 0112 is ADR 0112 (the epic #4334, Accepted 2026-12-13), and 0113 is ADR 0113 (#4366, accepted 2026-12-14), and 0114 is ADR 0114 (#2971, Accepted 2026-12-17), and 0115 is ADR 0115 (#4590, Accepted 2026-12-20), and 0116 is ADR 0116 (#4408, Accepted 2026-12-22), so the next free number is 0117. 0085 is ADR 0085 (#2847, in its pull request #2872).
  Which numbers were taken, by which issue and when, and the reservations, are the record in
  [`docs/agents/adr-numbering.md`](adr-numbering.md); read it before picking one.
- **Spikes**: `docs/spikes/NNNN-kebab-case.md`. A spike write-up is **not an ADR and does not
  decide anything** — it is a dated measurement that an ADR or an issue may then rest on, and it
  ages the way a measurement does. `scripts/check-repo-rules.sh`'s `ADR003` and `ADR004` are scoped
  to `docs/adr/` and do not apply — a spike has no Status and no Decision to be missing. ⚠️ **The
  numbering rules DO apply since [#493](https://github.com/openzigs/onyourleft/issues/493), and a
  reviewer who remembers the whole `ADR00*` family being out is reading the old file**: `SPIKE001`
  and `SPIKE002` are siblings of `ADR001` and `ADR002` rather than a widening of them, because the
  remedy differs. Do not renumber one, and do not edit a finding out of one: if a later run
  contradicts it, that is a second write-up. **A colliding number is resolved by the file that has
  not merged taking the next free one** — which is why `SPIKE001`'s message says that and `ADR001`'s
  does not.
- **Changelog**: there is **no `CHANGELOG.md` and no changelog convention** in this repository. Do
  not add one as a drive-by; if a release needs one, that is its own issue.

### The protected paths, with their reasons

| Path | Why |
|---|---|
| `LICENSE` | Byte-identical AGPL-3.0 text. Editing licence text is itself a licensing problem. SHA-256 recorded in ADR 0001. |
| `LICENSES/Apache-2.0.txt` | Same, for Apache-2.0. |
| `COPYRIGHT` | Copyright is held by "The On Your Left contributors", each retaining their own. ⚠️ Since [ADR 0025](../adr/0025-app-store-additional-permission.md) it also carries the **GNU AGPL §7 additional permission** for the Apple App Store and Google Play. That paragraph is a licence grant in the copyright holders' name: **rewording it is a legal act, not an edit**, and widening it needs every contributor's consent. |
| `docs/adr/*.md` | An ADR is amended by a **new** ADR that supersedes it, not by editing it in place — **with one narrow exception, [ADR 0013](../adr/0013-adr-amendments.md)**: a dated entry may be **appended** to an `## Amendments` section at the end of the file, recording that a statement of fact in the body has become false. The body is still never edited, `Status` does not change, and **reversing a decision still needs a superseding ADR**. Rule `ADR003` checks the shape; it cannot check that the change was an append, so a reviewer reading a `docs/adr/` diff asks the one question that matters — **does any hunk touch a line that already existed?** |
