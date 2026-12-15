# ADR 0107: Quaternius CC0 kits are admitted for the animals in the fields

- **Status**: **Accepted, 2026-11-29**, by the owner
  ([comment](https://github.com/openzigs/onyourleft/pull/3527#issuecomment-7266368070)), as written,
  with D-4's questions answered as recommended: Q1, D-1's *For* column is a scope; Q2, the new use
  is the animals in the mapped fields only; Q3, accept. It writes down a ruling the owner made on
  #3384 (quoted in Context). **No model is added by this ADR**: the cow and the sheep it covers are
  already in the repository, from pull request
  [#3384](https://github.com/openzigs/onyourleft/pull/3384) (#3286, merged 2026-11-29)
- **Date**: 2026-11-29
- **Deciders**: **the owner**, who made the ruling on #3384 and answers D-4. **The author** wrote
  the wording and marks each point the ruling did not state as *the author's proposal*
- **Issue**: [#3475](https://github.com/openzigs/onyourleft/issues/3475), a follow-up of #3384's
  review. Refs [#3286](https://github.com/openzigs/onyourleft/issues/3286)
- **Number**: **0107**. Written as 0107 on 2026-11-29, when `main` (`6aec5e416`) held no
  `docs/adr/` file numbered above 0106 and the three numbering records gave 0107 as the next free
  number. The owner's acceptance ruled it renumbered to 0108, on the understanding that the pull
  request [#3528](https://github.com/openzigs/onyourleft/pull/3528) (#3523, new installs start in
  the realistic world) kept 0107; #3528 had already moved itself to 0108 and merged as
  [ADR 0108](0108-new-installs-start-in-the-realistic-world.md), so this ADR keeps the 0107 it was
  written with. 0098 is still claimed by [#2966](https://github.com/openzigs/onyourleft/pull/2966)
  and 0104 by [#3464](https://github.com/openzigs/onyourleft/pull/3464). The next free number is
  **0109**
- **Supersedes, in part**: [ADR 0099](0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md)
  **D-1**, the *For* cell of its first row (*"Quaternius, a kit whose own page states CC0"*), and
  nothing else in it. D-1 below adds one use to that cell
- **Leaves standing**: the rest of ADR 0099 D-1, including its second row and its heading's *"two
  rows are added to the list, and nothing else"*: no row is added here; ADR 0099 D-2 to D-7 whole,
  the budget rule (D-4) among them; ADR 0099's dated amendment of 2026-11-28, which recorded the
  same ruling and is not edited (ADR 0013); [ADR 0049](0049-open-asset-sources-for-the-realistic-world.md)
  D-2, D-10's **Out** table and D-11
- **Changes no licence rule**: the row stays `CC0-1.0`, which ADR 0015, ADR 0023 and `ASSET004`
  already admit under `apps/`

## Context

ADR 0099 D-1 added a row to ADR 0049 D-10's **In** table for *"Quaternius, a kit whose own page
states CC0"*. Its *For* column reads *"urban building pieces (#3251) and railway track pieces
(#3253), per kit, each kit named in the pull request that takes it"*.

On pull request #3384 (#3286, life in the mapped fields) the owner ruled on 2026-11-28
([comment](https://github.com/openzigs/onyourleft/pull/3384#issuecomment-7243004760)):

> **Replace the blocky cows, sheep and plain 8-sided bales with real CC0 low-poly models** from an
> approved source (ADR 0099, for example a Quaternius CC0 animal pack), credited in `ASSETS.toml`.

The owner approved the result the same day
([comment](https://github.com/openzigs/onyourleft/pull/3384#issuecomment-7247732323)): *"the v2
look (real CC0 Quaternius cows and sheep, round bales, gates) is **approved** from the v2
screenshots"*.

The kit taken under that ruling is Quaternius's **Farm Animal Pack**. Its own page,
`https://quaternius.com/packs/farmanimal.html`, read on 2026-11-28, states *"License CC0"* with a
link to the CC0 1.0 deed. Its cow and sheep are `apps/web/public/realistic/field_life.glb`. The
page is in `sources.ts` §`QUATERNIUS_KIT_PAGES`, and the archive, taken through the pack's itch.io
page, is pinned by its digest in `inputs.lock.json`. The round bale beside them is not the pack's:
the pipeline makes it.

#3384 recorded the ruling as a dated amendment to ADR 0099. Its review (review 6100872418, a
medium finding the owner was to settle) pointed out that [ADR 0013](0013-adr-amendments.md) D-3
says an amendment records a fact and never a decision: *"The moment a correction would change what
a reader should do, it is a decision."* If D-1's *For* column is a scope, then widening it to
animals changes what a later lane may take, and that is a new ADR. This is that ADR.

## Decision

### D-1 — The Quaternius row is for field animals as well

*The owner's ruling of 2026-11-28, worded by the author.* ADR 0099 D-1's first row reads, from
acceptance:

| Source | Licence | Decided by | For |
|---|---|---|---|
| **Quaternius, a kit whose own page states CC0** | `CC0-1.0` | ADR 0099 D-1, ADR 0107 D-1 | urban building pieces (#3251), railway track pieces (#3253) **and the animals in the mapped fields (#3286)**, per kit, each kit named in the pull request that takes it |

- **The first kit taken for it is the Farm Animal Pack**, named in #3384, with its page read on
  2026-11-28. A later kit is named in the pull request that takes it, and its own page is read on
  the day, as the row already requires.
- *The author's proposal*: **"the animals in the mapped fields"** means the animals #3286 draws in
  a field: livestock standing, grazing or lying in a mapped meadow or pasture. It does not cover a
  rider, a person, a pet on a street or a wild animal. Each of those would be a new use, and a new
  ADR (D-4 Q2).

### D-2 — What the row still owes

Nothing in the row's rules changes for an animal:

- **CC0 on the kit's own page, read on the day. Never a kit under QAL.**
- **No archive address is admitted.** An adoption adds the page it downloaded from, or pins an
  archive the owner placed (ADR 0049 D-11). The Farm Animal Pack's archive came through
  `https://quaternius.itch.io/`, which the row already lists since #3334.
- **ADR 0099 D-4's budget holds.** The field life holds `realistic-budget.ts`' `animal`,
  `animal-far` and `bale` ceilings, and none was raised for it.
- **ADR 0099 D-5's provenance holds.** The animals have their `ASSETS.toml` row, which records who
  downloaded the archive, since it was not the owner.

### D-3 — Its relation to earlier ADRs

- ADR 0099's own amendment of 2026-11-28 stays as it is. It is accurate, and an ADR's body and its
  amendments are never edited (ADR 0013). From acceptance it is read with this ADR.
- On acceptance, ADR 0099 gains one dated `## Amendments` entry pointing here. It is not added while
  this ADR is Proposed, because it would say something that is not yet true.
- ADR 0049 gains nothing. ADR 0099 added the row to its D-10 table, and the row's name, licence and
  place in the table are unchanged.
- `sources.ts`' row keeps `decidedBy: 'ADR 0099 D-1'`: the field there names the decision that
  admits the source, and that is still ADR 0099's. Nothing in the pipeline changes.

### D-4 — Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| Q1 | Is ADR 0099 D-1's *For* column a scope, so that a new use needs an ADR, as #3384's review read it? | **Yes.** It is the reading ADR 0013 D-3 asks for when unsure, and it costs one short ADR a use |
| Q2 | Is the new use *"the animals in the mapped fields"*, as D-1 bounds it, or any animal from a Quaternius CC0 kit? | **The animals in the mapped fields.** That is what the ruling asked for. A wider use can be decided when a lane needs one |
| Q3 | Accept this ADR as written? | **Yes**, with Q1 and Q2 as recommended |

### D-5 — What acceptance changes

1. The Status line reads **Accepted**, with the date and the comment that accepted it.
2. ADR 0099 gains one dated `## Amendments` entry: *"D-1's first row is superseded in part by ADR
   0107, which adds the animals in the mapped fields to its For column."*
3. `docs/agents/adr-numbering.md`, `docs/agents/conventions.md` and `docs/architecture.md` change
   *Proposed* to *Accepted* for 0107.

## Consequences

### What this enables

- The cow and the sheep already in `field_life.glb` stand on a decision, not on an amendment's
  reading of one.
- A later field-life lane may take another Quaternius CC0 kit for animals in a field, a horse or a
  pig, by reading its page on the day and naming it in its pull request, with no new ADR.

### What this costs, stated plainly

- One more ADR to read beside ADR 0099. The rows' rules are in ADR 0099, and this one adds a use.
- Until acceptance, the animals in the repository stand on the owner's ruling and ADR 0099's
  amendment alone.

### What would make this ADR wrong

- The owner reads ADR 0099 D-1's *For* column as a description of expected uses, not a scope (Q1).
  Then the amendment was enough, and this ADR is withdrawn before acceptance.
- The Farm Animal Pack's page stops stating CC0. The pipeline's fetch reads the page and refuses
  the pack, and the animals would have to come from elsewhere.

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-14** — **D-1's For cell is superseded in part by
  [ADR 0113](0113-the-animals-in-the-fields-may-stand-on-open-rural-ground-no-land-use-maps.md),
  which reads the animals in the fields as a mapped meadow, grassland or farmland and open rural
  ground no land use maps.** ADR 0113 was accepted by the owner on 2026-12-14 on pull request
  [#4372](https://github.com/openzigs/onyourleft/pull/4372) (#4366). The row's licence, its other
  uses, D-1's exclusion of a rider, a person, a pet on a street and a wild animal, and D-2's rules
  are unchanged.
