# ADR 0103: Crosswind and echelons — no new physics version now, and the pull-off side follows the wind

- **Status**: **Accepted, 2026-11-28**, by the owner, on its pull request
  ([#3463](https://github.com/openzigs/onyourleft/pull/3463#issuecomment-7248504641)): *"ADR 0103 is **accepted** as proposed: no new physics version now, echelons
  parked (#3430 parked, #3431 narrowed to the pull-off side), the bots' still air (#3458) fixed
  first, and D-2's reopening conditions. Mark the ADR Accepted."* **Q1 to Q8** in *What the owner
  has decided* are accepted as recommended; each row's status reads accepted. **Nothing is built by
  this ADR**
- **Date**: 2026-11-28
- **Deciders**: **the owner**, on Q1 to Q8. **The author** drafted the rest from
  [spike 0043](../spikes/0043-crosswind-and-lateral-position-in-the-draft-model.md)
- **Issue**: [#3429](https://github.com/openzigs/onyourleft/issues/3429), Phase 4 of the AI group
  ride epic [#3296](https://github.com/openzigs/onyourleft/issues/3296), from the placeholder
  [#3313](https://github.com/openzigs/onyourleft/issues/3313). It is the ADR that
  [ADR 0101](0101-the-ai-group-ride.md) Q18 named: echelons *"later, behind their own ADR and a new
  `physicsVersion`"*
- **Rests on**: [spike 0043](../spikes/0043-crosswind-and-lateral-position-in-the-draft-model.md)
  ([#3428](https://github.com/openzigs/onyourleft/issues/3428)), read 2026-11-28. Every figure below
  is the spike's and carries its source, or is marked a **feel parameter**
- **Number**: **0103.** On 2026-11-28 `main` (`160e92a97`) holds no `docs/adr/` file numbered above
  0101, and `docs/agents/conventions.md` §7 gives 0102 as the next free number, which was one claim
  out of date: the open pull request [#3459](https://github.com/openzigs/onyourleft/pull/3459) adds an
  ADR numbered 0102 for #3436. 0098 is still claimed by the open pull request
  [#2966](https://github.com/openzigs/onyourleft/pull/2966). Checked again before opening: no other
  open pull request adds an ADR file numbered 0103 or above. The next free number is then **0104**
- **Supersedes**: **nothing.** The owner answered Q1 as recommended, so no earlier decision is
  reversed: [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md) **D-3.4** and ADR 0101
  **D-3.3** are **kept**, and D-7 below **extends** ADR 0101 **D-3.7** as its Q6 anticipated. If the
  owner answers Q1 *go* instead, D-3 below would **supersede ADR 0038 D-3.4 for solo rides by name**,
  and **supersede ADR 0101 D-3.3** where it says there is no new `physicsVersion` and no lateral
  position in the physics, for Phase 4 on; ADR 0101 D-3.3 stays true for Phases 1 to 3, which is
  what it was written for. **No earlier ADR's body is edited.** The accepting commit appended one
  dated `## Amendments` pointer to ADR 0101 for D-7, and none to ADR 0038, because Q1 is not *go*
  (D-11)
- **Relates to**: [ADR 0007](0007-patent-posture.md) D1 and D7,
  [ADR 0009](0009-clean-room-posture.md), [ADR 0013](0013-adr-amendments.md),
  [ADR 0028](0028-racing-fairness.md) D-2 rule 5, ADR 0038 D-1, D-2 and D-3,
  [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) D-6.3,
  [ADR 0067](0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) D-3 and D-5.2,
  [ADR 0088](0088-junction-choice-is-a-discrete-press-that-cannot-reach-the-trainer.md) D-5, ADR 0101
  D-0 (ruling 3), D-3, D-6, D-7 and Q6, Q18, and
  [spike 0030](../spikes/0030-lap-race-expression-line-and-patent-read.md) §6

> ## ⚠️ What this ADR decides, in one paragraph (accepted 2026-11-28)
>
> **No new `PHYSICS_VERSION` now.** The draft model stays ADR 0038 D-3's, on odometer distances
> only, for every ride. The spike found a first-hand source for the shelter's width in still air
> and **none** good enough for what a crosswind does to it, and a model that the group ride, as
> sized, would feel only in strong winds. **The pull-off side follows the wind**, which needs no
> physics version: to windward when there is a crosswind, Phase 1's fixed side otherwise. D-3 sets
> out the model a *go* would build, so that #3430 is ready either way, and D-2 says what reopens it.

---

## Context

### What ADR 0101 left to this ADR

ADR 0101 D-3.3 keeps the group ride's physics in single file, with **no new `physicsVersion` in
Phases 1 to 3**, and Q18, accepted 2026-11-26, puts echelons *"later, behind their own ADR and a new
`physicsVersion` (ADR 0038 D-3.4)"*. Q6, accepted the same day, gave the pull-off press *"One fixed
side in Phase 1"* and said *"Following the wind waits for Phase 4"*. ADR 0038 D-3.4 is the statement
any echelon model departs from: *"Adding lateral position is a new `physicsVersion`, not an
amendment"*, needing *"a lateral position the **room** holds"* and *"a source for the width of the
wake"*.

### What the spike found (spike 0043, read 2026-11-28)

| Finding | Source, as the spike read it | §|
|---|---|---|
| The shelter behind one rider falls away sideways as `exp(−B · (Y / X)²)`, **B = 1.04 ± 0.3**, valid for 0.1 m ≤ X ≤ 1 m and │Y│ ≤ 0.3 m, two riders in time-trial posture, in still air; R² 0.28 | Spoelstra et al. 2021, J. Wind Eng. Ind. Aerodyn. 219, 104797, **first-hand**, the text in full | 2.1 |
| The same paper measures the wake's half-width growing at about 0.04 m per metre, about 1 m wide at 6 m | The same, §4.2, first-hand | 2.1 |
| A crosswind takes shelter from a single-file line; an echelon pays only beyond about 30° of yaw; at 50° the guttered rider has 3.4 times the drag of the most sheltered; at 30° the guttered rider's drag doubles from a 10 cm to a 1 m gap | Kraemer et al. 2021, SN Appl. Sci. 3, 279, **first-hand, the running text only**: 1/32 scale, preliminary, its tables and figures not read | 2.2 |
| **How far a crosswind moves the shelter**: no source read | — | 2.2, 3.2 |
| A model exists that is room-portable and gives `fieldDraftFactors`' factors **bit for bit** at zero crosswind | The spike's own arithmetic | 3.4 |
| With a derived echelon slot on a 5.8 m road, a group ride of 4 to 8 riders overflows into the gutter only above about 45° of yaw at 1 m gaps, or 60° at 0.5 m | Arithmetic on the spike's model | 5 |
| A bump to 3 leaves every room stored at 2 unopenable, under `room-plan.ts` §`planFor` | Read on `main` | 6.2 |
| **The group ride's bots ride still air** (`group-ride.ts` §`groupRidePhysics`), while the rider's ride takes the typed wind | Read on `main`, not run; filed as #3458 | 6.1 |
| Two granted US patents read through Google Patents; neither found on point as read | §7, **not a freedom-to-operate opinion** | 7 |

### Why an ADR at all, for a no

Because ADR 0101 Q18 is accepted and says echelons come *behind their own ADR*. A *no* that lived only
in a spike would leave Q18 reading as a promise, and #3430 and #3431 as work waiting on nothing. The
pull-off side (D-7) is a change to ADR 0101 D-3.7's fixed side, which also wants its decision written
down.

---

## Decision

### D-0 — What is decided

**The owner accepted every decision below on 2026-11-28** ([#3463](https://github.com/openzigs/onyourleft/pull/3463#issuecomment-7248504641)), each with its question's
recommended answer. The words *proposed* and *recommended* below record what was put to the owner;
D-3, D-5 and D-6 stay the model a *go* would build, inert while D-1 holds. ADR 0101's four rulings of 2026-11-26 (its D-0) are not reopened by any of it, and
**ruling 3 holds under every answer: in a no-drop ride the group does not leave the rider.**

### D-1 — No new physics version now (Q1)

1. **`PHYSICS_VERSION` stays 2** (`packages/physics/src/riding.ts`).
2. **The draft model stays ADR 0038 D-3's**, for every ride: odometer distances only, no lateral
   argument, no crosswind term. `fieldDraftFactors` is unchanged, and so is every caller of it: the
   rider's own simulation, the pacer and the ghost, the lap race, the group ride and the room.
3. **ADR 0038 D-3.4 is kept, for solo rides and rooms alike**, and **ADR 0101 D-3.3 is kept**: the
   group ride's physics is single file, and the side a rider is drawn on is a drawing.
4. **#3430 is parked, not closed**: it stays open, labelled as waiting on D-2's conditions, so that
   the next reader finds the model D-3 sets out. **#3431 is narrowed** to D-7's pull-off side; its
   echelon formation and cues wait with #3430 (Q2).
5. **The bots' still air is fixed first, whatever the answer** (Q7,
   [#3458](https://github.com/openzigs/onyourleft/issues/3458)): a group ride that offers a wind
   gives the bots the ride's air, headwind included, before anything else in Phase 4 is built.

### D-2 — What reopens D-1

Any one of the spike's three (§8.3), each recorded on #3430 when it happens:

1. **A crosswind source read first-hand** that gives shelter against lateral offset and yaw: Beaumont
   et al. 2023 in full, Kraemer et al. 2021's tables and figures read from the PDF, or a full-scale
   or CFD study found later. If one supports D-3's two feel parameters (the displacement `g · t` and
   the width `L`), they become sourced values.
2. **A field large enough to fill the road**: the lap race (#2598) or a room's group ride (Phase 5,
   #3432), where 12 to 20 riders overflow 5.8 m from about 30° of yaw at 1 m gaps.
3. **The owner's word that the gutter is wanted anyway**, as a feel parameter, knowing the two pieces
   D-3 marks are not sourced.

Reopening is a new ADR or an amendment of this one's status by the owner, never a live edit of the
model.

### D-3 — The model a *go* would build (Q1, Q4, Q5)

**Inert unless the owner answers Q1 *go* or D-2 reopens it.** Written in full so that #3430 starts
from a decided shape rather than from the spike.

**D-3.1 — Inputs.** Beside each rider's odometer distance: a **lateral position `y`** in metres,
positive to leeward, from D-5's derived slot; and a **crosswind ratio `t`**, the tangent of the
yaw angle the line rides at, `t = C / (v + H)` (`C` the wind across the road, `H` the headwind
`route/wind.ts` resolves today, `v` the line's ground speed). **`t = 0` exactly when `C = 0`**, and
`t` is the table's last column when `C ≠ 0` and `v + H ≤ 0`. The trigonometry stays in
`route/wind.ts`, where the headwind's cosine already is; the draft function takes `t` as a number.

**D-3.2 — The factor.** With `a_i` and `b_i` exactly what `fieldDraftFactors` computes today (ADR
0038 D-3.1, D-3.2 and D-3.6, unchanged, the chain and its depth included):

> `k_i = (a_i + (1 − a_i) · (1 − s(ρ_i))) × (b_i + (1 − b_i) · (1 − s(ρ'_i)))`,
> `ρ_i = (y_i − y_ahead − g_i · t) / L`

where `y_ahead` is the lateral position of the wheel D-3.6 puts the rider on, `g_i` their own gap
to it, and `ρ'_i` the same miss for the rider behind. With nobody ahead the first bracket is absent,
as `factorAt` returns `behind` alone today. `s` is a piecewise-linear table over `│ρ│`, `│ρ│` taken by
a comparison.

**D-3.3 — The figures, each with its standing.**

| Figure | Value | Standing |
|---|---|---|
| The in-line factors `a`, `b` | ADR 0038 D-3.1 and D-3.2's tables, unchanged | **Sourced**: Blocken et al. 2018, Figs. 9–13, read first-hand by ADR 0038's author on 2026-09-29 |
| The lateral shape `s(ρ)` | `exp(−1.04 · ρ²)` at │ρ│ = 0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3: **1**, 0.937, 0.771, 0.557, 0.353, 0.197, 0.096, 0.016, **0**; 0 beyond | **Sourced to │ρ│ ≤ 0.6** (│Y│ ≤ 0.3 m): Spoelstra et al. 2021 §4.4.1, B = 1.04, read first-hand 2026-11-28 (spike 0043 §2.1). **Beyond 0.3 m it is the fit extrapolated: a feel parameter** |
| The width `L` | **0.5 m**, a constant | **Feel parameter**: Spoelstra's shape evaluated at X = 0.5 m, the middle of its range, chosen over `X` itself because the same paper measures a slowly growing wake and because only a constant agrees in direction with Kraemer et al.'s gap finding (spike 0043 §3.2, §3.5) |
| The displacement `g · t` | the wake carried sideways by the yawed air | **Feel parameter**: a kinematic assumption; no source read measures it (spike 0043 §3.2) |
| The road's width | **5.8 m** | **Feel parameter**: a drawing constant, `racing-line.ts` §`LINE_LIMIT_METRES` either side (D-6) |
| The tailwind clamp | `t` at the table's last column when `v + H ≤ 0` and `C ≠ 0` | **Feel parameter**: the author's choice |

**D-3.4 — The reduction, which #3430's test holds factor for factor.** For every field of odometer
distances `D`, with every `y_i = 0` and every `t_i = 0`:

> `fieldDraftFactorsV3(D, 0⃗, 0⃗)[i]` is `fieldDraftFactors(D)[i]` for every `i`, compared with
> `Object.is`.

It holds because `ρ_i` is `+0`, `s(+0) = 1` from the table's first column, and
`a + (1 − a) · (1 − 1)` is `a + (+0)`, which is `a`. The test names `t = −0` and `C = 0` with
`v + H ≤ 0` as its two edge cases (spike 0043 §3.4). Every existing vector in `agreement.test.ts`
stays green **unmodified**.

**D-3.5 — Arithmetic.** ADR 0067 D-5.2's list and nothing else: `+ − × ÷`, comparisons,
`Math.min`, `Math.max`, `Math.sqrt`. The draft module names no `Math` member at all, as
`draft.test.ts` requires of `draft.ts` today.

**D-3.6 — What it leaves out.** The isolated rider's drag at yaw, shelter growing with yaw, side
force and gusts (spike 0043 §3.6). `route/wind.ts`'s statement that *"a yaw-dependent drag area is a
different model with coefficients this project has no provenance for"* stays true.

**D-3.7 — `PHYSICS_VERSION` 2 → 3, and what reads it** (Q3):

| Reader | What a 3 does to it |
|---|---|
| **A saved ride** | **Nothing.** A saved activity is its recorded streams, no saved solo ride records a `physicsVersion`, and nothing re-simulates one (spike 0043 §6.2) |
| **A replay** | **Nothing.** The rider's ghost integrates recorded speed (`ghost-source.ts`), never re-running the physics over recorded power |
| **The protocol handshake** (`packages/protocol`'s `hello`) | A room refuses a client of the other version, as it does at every bump. Clients and instances upgrade together |
| **A stored room** (`room-plan.ts` §`planFor`) | Refused unless `planFor` admits 2 and 3 as one answer for a room; recommended (Q3), because a room passes no wind and no lateral position, so D-3.4 makes the two equal |
| **`agreement.test.ts`** | Its vectors kept unmodified (D-3.4); new vectors pin the crosswind term beside `PHYSICS_VERSION` |

### D-4 — Rooms keep version 2's answer until a room ADR says otherwise (Q3)

Under either answer to Q1, **a room's draft is ADR 0038 D-3's**: `apps/instance/src/room/core/room.ts`
calls `fieldDraftFactors` over the riders' distances, holds no wind and no lateral position, and the
room protocol is unchanged. A crosswind or a lateral position in a room is for the room ADR of Phase 5
([#3432](https://github.com/openzigs/onyourleft/issues/3432)), which would have to say where a room's
wind comes from.

### D-5 — Lateral position, if built: a derived slot, never a steer (Q4)

1. **Each rider's `y` is a pure function of the odometer order, `t` and the road's width.** The front
   rider sits at the windward edge, and each following place sits `g · t` further to leeward than
   the place ahead, clamped at the leeward edge. At `t = 0` every slot is `0`.
2. **No new input and nothing new on the wire.** A room holds the distances already.
3. **No continuous steer** (ADR 0101 D-7 row 7, spike 0030 §6). The rider's only press stays the
   pull-off (ADR 0101 D-3.7), a discrete press.
4. **The three lanes stay a drawing** (ADR 0060 D-6.3). They are 1.75 m apart, wider than the
   shelter, so they could not express an echelon anyway (spike 0043 §4).

### D-6 — Road width, and who gets no shelter, if built (Q5)

1. **The echelon is 5.8 m wide**: the three drawn lanes and the road's edge, `racing-line.ts`
   §`LINE_LIMIT_METRES` (2.9 m) either side of the centre. A drawing constant; routes carry no width,
   and a width from the map would change under the rider for a reason they cannot see.
2. **A rider whose slot is clamped is guttered**: they ride at the leeward edge with the shelter
   D-3.3's table gives their miss, which in a strong wind is little or none.
3. **No-drop holds** (ADR 0101 D-0, ruling 3, and D-4): a guttered rider pays in watts in the
   simulation, and the group's no-drop rules wait for them as they do for any rider who falls back.
   The rider's physics is never tethered (ADR 0101 D-6.7).

### D-7 — The pull-off side follows the wind (Q2)

**Under either answer to Q1**, because it needs no physics version.

1. **To windward when there is a crosswind**: the side the wind comes from, so that the rider
   drifting back shelters the line coming up. Phase 1's one fixed side (ADR 0101 D-3.7, Q6) is kept
   for a ride with no crosswind. ⚠️ **A convention, not a figure**: spike 0043 §6.3 found it in
   coaching articles through search excerpts, not read first-hand.
2. **"A crosswind" means a crosswind component of at least 1 m/s** across the road at the line's
   heading. ⚠️ **Feel parameter**: the author's choice, so that a breeze almost along the road does not
   flip the side.
3. **The side is chosen once per rotation decision window**, never per tick (ADR 0101 D-6.14), and
   **held for a whole turn on the front**: a bend under a rider mid-pull does not move the side they
   were told. A new side is named on the ride before the next pull, as D-3.7 states the fixed one.
4. **The press stays a discrete press that cannot reach the trainer**, with its own test in the
   manner of ADR 0088 D-5 (ADR 0101 D-6.5). Only the side it moves to changes.
5. **It waits for D-1.5**: the side follows the air the bots ride, so the bots must ride the ride's
   air first.

### D-8 — A crosswind changes the simulation only

**A crosswind never reaches the trainer as resistance**, under either answer. It changes no grade,
no ERG target and no write. The only writes stay those any ride makes: the road's grade at the rider's
own odometer through the existing gradient session and its bounds (ADR 0101 D-6.1). So:

1. **`group-ride-cannot-reach-trainer` gains a crosswind case before D-7 merges**: the same worst-case
   group ride with and without a crosswind, compared write for write, with the existing cases left
   **unmodified**.
2. **If D-3 is ever built**, the gate gains a case at the crosswind model's own factors before the
   model merges, and the same comparison: a draft changes when a grade arrives, never what is sent
   (ADR 0067 D-3.3, ADR 0101 D-6.4).

### D-9 — The lap race (Q6)

**One model, in `packages/physics`, if one is ever built.** The lap race's adoption is a separate
issue under [#2598](https://github.com/openzigs/onyourleft/issues/2598), which names an echelon in a
crosswind for its bots, and is not in the same version unless that issue's ADR says so. Under D-1 the
lap race keeps ADR 0038 D-3's draft, as now.

### D-10 — The patent note (ADR 0007), from spike 0043 §7

**This is not a freedom-to-operate opinion** (ADR 0007 D1), and it must not be quoted as one.

| Document | What spike 0043 found, as read through Google Patents on 2026-11-28 | Bearing |
|---|---|---|
| US 12,343,613 B2, a stationary-trainer simulation, **Active** | Its one independent claim needs a **body-worn motion sensor** whose body-position data sets a wind-resistance parameter | D-3 reads no body-worn sensor, and nothing in the draft reads the side camera. As read, not on point |
| US 6,382,021 B1, an apparent wind indicator | **Expired**; a physical vane on a bicycle | Not on point |
| US 6,865,936 B1 and US 7,047,804 B1, the same family | Seen, not read | — |

**No claim text is reproduced**, here or in the spike. Google Patents carries no column numbers, so
ADR 0007 D7's column is not given: reading claim 1 of US 12,343,613 from the USPTO print copy is owed
by whoever writes #3430's pull request, if D-3 is ever built. **Not searched**: pending applications,
non-US rights, and any assignee's portfolio by name. **Found nothing** claiming a crosswind or
echelon drafting model in a virtual cycling environment, which is weak evidence (spike 0005 §1.4;
ADR 0101 D-7 row 2).

**The patent-risk acceptance**: ADR 0101 D-7 item 1 covers *"the rider drafting group-ride bots, and
those bots drafting each other"*. Whether it covers a lateral or crosswind term in that draft is the
owner's to say if D-3 is ever built (Q8). D-7's pull-off side is not a draft model and needs no new
acceptance.

### D-11 — Its relation to earlier ADRs

**No earlier ADR's body is edited.** Each statement this ADR comes near, with the owner's answer to
Q1 (no *go*, 2026-11-28) in the *Under D-1* column:

| Statement | Under D-1 (recommended) | Under a *go* |
|---|---|---|
| ADR 0038 D-3.4, *"Lateral offset is not an input in version 1"* and *"Adding lateral position is a new `physicsVersion`"* | **Kept** for every ride | **Superseded for solo rides** by D-3; kept for rooms (D-4) |
| ADR 0101 D-3.3, *"no new `physicsVersion` in Phases 1 to 3"* | **Kept**, and true for Phase 4 too | Kept for Phases 1 to 3; superseded for Phase 4 on by D-3 |
| ADR 0101 D-3.7 and Q6, *"one fixed side"* | **Extended** by D-7 for a ride with a crosswind, as Q6 anticipated | The same |
| ADR 0101 Q18, echelons *"behind their own ADR and a new `physicsVersion`"* | Answered: this is the ADR, and it says not now | Answered: D-3 |
| ADR 0038 D-1, a draft is a multiplier on `C_D·A` and nothing else | **Kept** | **Kept**: D-3's `k` is still that multiplier |

**The accepting commit (2026-11-28) appended a dated pointer to ADR 0101's `## Amendments` for
D-7.** The answer to Q1 is not *go*, so ADR 0038 gained none for D-3.4; a later *go* (D-2) adds it.

---

## Consequences

### What this enables

- **#3431's pull-off side** can be built now, with no physics version, once the bots ride the ride's
  air (D-1.5, D-7).
- **#3430** has a decided shape, a reduction its test can hold and a list of what is sourced and what
  is not, if it is ever reopened (D-2, D-3).
- **Rooms and the lap race are untouched** (D-4, D-9).

### What this costs, stated plainly

- **No echelon a rider can feel.** In a group ride with a crosswind the line stays single file in the
  physics: a rider straight behind another is sheltered as in still air, which the spike's only
  crosswind source says is generous above about 30° of yaw. That is ADR 0038 D-3.4's existing cost,
  kept.
- **Q18's promise is answered with a no for now**, and #3430 stays open with nothing to do until D-2.
- **A side that changes with the wind** is one more thing for the rider to read on the ride. D-7.3
  holds it for a whole turn so that it never changes under a press.

### Constraints this places on other work

| Issue | What it must do |
|---|---|
| #3430 | Parked under D-1. If reopened: D-3 as written, D-3.4's test first, D-8.2's gate case before merge, D-10's claim read before merge |
| #3431 | Narrowed to D-7: the pull-off side, its HUD wording and its press test; D-8.1's gate case before merge. No echelon formation or echelon cues while D-1 stands |
| #3458, the bots' air (Q7) | Before #3431: a group ride that offers a wind gives its bots the ride's air |
| #3432 | Decides any wind and any lateral position in a room (D-4) |
| #2598 | Decides the lap race's adoption separately (D-9) |

### Not decided here

A yaw-dependent drag area for any rider, a side force, gusts or a weather source (D-3.6; `CLAUDE.md`
§1 invariant (a)); a continuous steer (spike 0030); anything in a room (#3432).

---

## What the owner has decided

Each row was a question for the owner, with the author's recommendation. **The owner accepted every
recommended answer on 2026-11-28** ([#3463](https://github.com/openzigs/onyourleft/pull/3463#issuecomment-7248504641)).

| # | Question | Recommended answer | Decision | Status |
|---|---|---|---|---|
| **Q1** | Is echelon riding worth a new physics version now? | **No.** Record the no; park #3430 with D-2's three reasons to reopen. The spike found a first-hand source for the shelter's width in still air and none good enough for a crosswind, and a group ride of 4 to 8 riders would feel the model only above about 45° of yaw | D-1, D-2 | Accepted by the owner, 2026-11-28 |
| **Q2** | Should the pull-off side follow the wind now, without the model, and #3431 be narrowed to it? | **Yes**: to windward at a crosswind of at least 1 m/s, the fixed side otherwise, held for a whole turn; the echelon formation and its cues wait with #3430 | D-7, D-1.4 | Accepted by the owner, 2026-11-28 |
| **Q3** | Rooms on version 2's answer until Phase 5? And if a 3 is ever built, may a room stored at 2 open on a 3 build? | **Yes and yes**: rooms only, the room protocol unchanged; `planFor` admits 2 and 3 as one answer for a room, held by D-3.4's reduction against the stored vectors | D-4, D-3.7 | Accepted by the owner, 2026-11-28 |
| **Q4** | If built, lateral position as lanes, a steered offset, or a derived slot? | **A derived slot**: no new input, no continuous steer, nothing new on the wire | D-5 | Accepted by the owner, 2026-11-28 |
| **Q5** | If built, road width and who gets no shelter? | **5.8 m**, the three drawn lanes and the road's edge, a drawing constant. The riders who do not fit ride guttered at the leeward edge with the table's shelter, and the group still does not leave them | D-6 | Accepted by the owner, 2026-11-28 |
| **Q6** | The lap race too? | **The model once, in `packages/physics`**; the lap race's adoption a separate issue under #2598 | D-9 | Accepted by the owner, 2026-11-28 |
| **Q7** | Should the group ride's bots ride the ride's air, headwind included, before Phase 4 goes on? | **Yes, first**: if a group ride offers a wind today, the bots and the rider ride different air, whatever Q1's answer | D-1.5 | Accepted by the owner, 2026-11-28 |
| **Q8** | If D-3 is ever built, does ADR 0101 D-7 item 1's patent-risk acceptance cover a lateral or crosswind term in the group ride's draft? | **The owner's call**, asked when D-3 is reopened rather than now, with D-10's claim read done first | D-10 | Accepted by the owner, 2026-11-28 |

---

## What would make this ADR wrong

- **A first-hand crosswind source that contradicts the single-file loss** spike 0043 §3.5 checks
  against, or that gives shelter against lateral offset and yaw. Then D-1's main reason is gone and
  D-2.1 reopens it.
- **A group ride larger than ADR 0101 D-3.4's 3 to 7 bots**, or the same model wanted for a larger
  field. Then the gutter is common and D-2.2 reopens it.
- **D-3.4's reduction failing in a test**: a model that does not give today's factors bit for bit at
  zero crosswind is not D-3, and #3430 must not merge it.
- **The windward convention being wrong for this game**: if the owner's rides show the side confusing
  more than it helps, D-7 is reversed by a new ADR, not a review note.
