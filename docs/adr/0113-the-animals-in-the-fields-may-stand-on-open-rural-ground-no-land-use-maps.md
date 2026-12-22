# ADR 0113: The animals in the fields may stand on open rural ground no land use maps

- **Status**: **Accepted, 2026-12-14**, by the owner, as written, in pull request
  [#4372](https://github.com/openzigs/onyourleft/pull/4372) for #4366, with D-4's questions answered as
  recommended: Q1, yes, open ground no land use maps needs this ADR; Q2, yes, mapped `farmland` is
  a mapped field; Q3, yes, the use widens to the animals in the fields, mapped or inferred; Q4,
  accept. It was **Proposed, 2026-12-14**, earlier the same day
- **Date**: 2026-12-14
- **Deciders**: **the owner**, who answers D-4. **The author** wrote the wording and the numbers,
  and marks each point no ruling states as *the author's proposal*
- **Issue**: [#4366](https://github.com/openzigs/onyourleft/issues/4366). Refs
  [#3286](https://github.com/openzigs/onyourleft/issues/3286) and
  [#3475](https://github.com/openzigs/onyourleft/issues/3475)
- **Number**: **0113**. On 2026-12-14, `main` (`3371dce06`) holds ADRs up to 0112, and the three
  numbering records give 0113 as the next free number. **0111 is claimed** by the open pull request
  [#4323](https://github.com/openzigs/onyourleft/pull/4323) ([#3604](https://github.com/openzigs/onyourleft/issues/3604)).
  No open issue or pull request names 0113
- **Supersedes, in part**: [ADR 0107](0107-quaternius-cc0-kits-are-admitted-for-the-animals-in-the-fields.md)
  **D-1**, the words *"the animals in the mapped fields (#3286)"* in the *For* cell of the
  Quaternius row, and the author's reading of them under that table. Nothing else in it
- **Leaves standing**: the rest of ADR 0107, D-2's rules whole (CC0 on the kit's own page, read on the
  day; no archive address; ADR 0099 D-4's budget; ADR 0099 D-5's provenance); ADR 0107 D-1's
  exclusion of a rider, a person, a pet on a street and a wild animal; and
  [ADR 0099](0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md)
  as ADR 0107 left it

## Context

ADR 0107 admitted Quaternius CC0 kits for *"the animals in the mapped fields"*, and its author's
reading bounded that to *"livestock standing, grazing or lying in a mapped meadow or pasture"*.
Its D-4 Q2 recommended that bound and said *"a wider use can be decided when a lane needs one"*.
The owner accepted it as recommended, so the *For* column is a scope, and a new use is a new ADR.

#4366 is that lane. The animals are drawn only on a mapped `meadow` or `grassland` (`field-life.ts`).
The project's own survey of the US archive the app reads
([spike 0031](../spikes/0031-land-use-kinds-and-urban-density-in-our-archive.md)) found no land-use
polygon at all on the two rural corridors it sampled, and meadow and grassland on 0.1 % of a village
corridor. On a US rural route there is nothing to stand an animal on, and the owner has never seen
one. #4366 asks for two things:

1. herds on mapped `farmland` as well, since US pasture is often tagged that way; and
2. where a corridor maps no land use, herds on the open rural ground the land mask infers
   (`land-class.ts`).

The first is a mapped field and inside ADR 0107's words, though not inside its author's example of
*"a mapped meadow or pasture"*. The second is not a mapped field at all. Both are put to the owner
here so that acceptance covers both.

## Decision

### D-1 — The Quaternius row is for the animals in the fields, mapped or inferred

From acceptance, the *For* cell of the Quaternius row reads:

| Source | Licence | Decided by | For |
|---|---|---|---|
| **Quaternius, a kit whose own page states CC0** | `CC0-1.0` | ADR 0099 D-1, ADR 0107 D-1, ADR 0113 D-1 | urban building pieces (#3251), railway track pieces (#3253) **and the animals in the fields (#3286, #4366): a mapped meadow, grassland or farmland, and open rural ground no land use maps**, per kit, each kit named in the pull request that takes it |

- *The author's proposal*: **"open rural ground no land use maps"** means ground the corridor's
  land mask reads as `other` (covered, and not inferred built-up from the streets) and that lies in
  no mapped land-use polygon of any kind, at least 100 m from built-up land, mapped or inferred, with
  at most 12 mapped footprints within 200 m. The mask also reads `other` inside a polygon whose kind
  its class table does not name, such as a `stadium`, so the polygon test is a rule of its own. Those
  four are #4366's engineering, in `field-life.ts`, and a later lane may tune them without an ADR,
  as long as the ground stays open and rural.
- The animals are still livestock in a field: cows and sheep, standing or grazing. A rider, a
  person, a pet on a street or a wild animal is still a new use and a new ADR, as ADR 0107 D-1 says.

### D-2 — Nothing else changes

- **No model is added.** The cow and the sheep are the Farm Animal Pack's, already in the
  repository since [#3384](https://github.com/openzigs/onyourleft/pull/3384).
- **ADR 0099 D-4's budget holds.** A frame still carries at most 30 animals, 6 of them at the near
  level, in one draw call (`field-life.ts` §`FIELD_ANIMALS_MAX`, `realistic-budget.ts`
  §`REALISTIC_FIELD_LIFE_DRAW_CALLS`). No ceiling is raised.
- **The procedural world still has none.** A ride with no corridor has no mask, so nothing reads
  `other`, and the views the realistic ceilings are held at build no field life.

### D-3 — Its relation to earlier ADRs

- ADR 0107's body is not edited (ADR 0013). On acceptance it gains one dated `## Amendments` entry:
  *"D-1's For cell is superseded in part by ADR 0113, which reads the animals in the fields as a
  mapped meadow, grassland or farmland and open rural ground no land use maps."* It is not added
  while this ADR is Proposed, because it would say something that is not yet true.
- ADR 0099 gains nothing: ADR 0107 is its pointer, and this ADR changes nothing of ADR 0099 that
  ADR 0107 did not already.
- `sources.ts`' row keeps `decidedBy: 'ADR 0099 D-1'`, as ADR 0107 D-3 kept it: it names the decision
  that admits the source, which is unchanged.

### D-4 — Questions for the owner

| # | Question | Recommendation | The owner's answer, 2026-12-14 |
|---|---|---|---|
| Q1 | Do herds standing on open ground no land use maps need this ADR, being outside *"the animals in the mapped fields"* as ADR 0107 bounds it? | **Yes.** It is the reading ADR 0107 Q1 accepted: the *For* column is a scope | **Yes**, as recommended |
| Q2 | Is mapped `farmland` inside *"the mapped fields"*, so that herds there need no ruling beyond this one? | **Yes.** It is a mapped field; it is asked so that acceptance settles it | **Yes**, as recommended |
| Q3 | Widen the use to the animals in the fields, mapped or inferred, as D-1 words it? | **Yes.** Without it no US rural route shows an animal (spike 0031) | **Yes**, as recommended |
| Q4 | Accept this ADR as written? | **Yes**, with Q1 to Q3 as recommended | **Yes**: accepted as written |

## Consequences

- On a US rural route with no land use mapped, herds graze the open ground beside the road at
  0.12 of the cells, against 0.4 on a mapped meadow: a mapped meadow's share times the 29 % of US
  land that is grassland pasture and range (USDA ERS, *Major Land Uses*, 2017).
- A gridded suburb with no land use has none, because the mask infers it built-up; a suburb mapped as
  footprints and nothing else has none, because of the footprint count.
- Every rule a herd on a mapped field keeps, a herd on open ground keeps too: inside its ground by
  4 m, 25 m from the ridden road, 10 m from every mapped street and path, and, new with #4366 for
  both, 10 m from every mapped footprint.
- If the owner answers Q3 no, #4366's farmland half can ship alone and the open-ground half is
  removed from its pull request before it merges.
