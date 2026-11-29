# Spike 0043: lateral position and a crosswind term in the draft model, and what the wake width rests on

- **Date read**: **2026-11-28.** Every source below was fetched that day, and each row of §1 says how
- **Issue**: [#3428](https://github.com/openzigs/onyourleft/issues/3428), Phase 4 of the AI group
  ride epic [#3296](https://github.com/openzigs/onyourleft/issues/3296), from the placeholder
  [#3313](https://github.com/openzigs/onyourleft/issues/3313)
- **Rests on it**: the ADR of [#3429](https://github.com/openzigs/onyourleft/issues/3429), which
  decides; and, only if that ADR says go, the model of
  [#3430](https://github.com/openzigs/onyourleft/issues/3430)
- **Number**: **0043.** `docs/spikes/` on `origin/main` `160e92a97` holds files up to 0042, and no
  open pull request adds a file under `docs/spikes/` on 2026-11-28, so this takes the next free
  number (`SPIKE001`)
- **Read against**: `main` at `160e92a97`. Module names below are that commit's
- **Status of this document**: a **spike write-up**. It records what was read and computed, and it
  decides nothing. Everything for the owner is a numbered question in §9

> ## ⚠️ What this spike found, in one paragraph
>
> **A wake width is sourced first-hand, for still air only. A crosswind shelter figure is not
> sourced well enough to build a model on.** Spoelstra et al. 2021 give a fitted lateral shape for
> the shelter behind one rider, from full-scale riders and earlier full-scale wind-tunnel data, read
> in full. The only crosswind experiment read first-hand (Kraemer et al. 2021) is a 1/32-scale wind
> tunnel study its own authors call preliminary, and only its running text could be read: its tables
> and figures, which hold the lateral and longitudinal positions, were not. How far a crosswind moves
> the shelter is therefore **not sourced**: §3 carries it as a kinematic assumption. A room-portable
> model that gives `main`'s factors **bit for bit** at zero crosswind exists (§3.4), and for the
> group ride as sized (3 to 7 bots) it changes almost nothing a rider could feel: on a 5.8 m road
> the line overflows into the gutter only in winds above about 45° of yaw (§5). **§8 recommends no
> new `PHYSICS_VERSION` now**, and says what would change that answer.

### What this write-up leaves out, on purpose

**No patent claim text** (§7 describes claims in its own words, under
[ADR 0007](../adr/0007-patent-posture.md) D7), **no inventors' names**, no coordinate, place name or
street name, no Garmin FIT SDK text and no load-metric trademark (`CLAUDE.md` §6). **No other
product's draft model was consulted**, as a table or otherwise ([ADR 0009](../adr/0009-clean-room-posture.md)).
Equations and figures from published papers carry no licence restriction (`CLAUDE.md` §6). No code
was written, run or measured for this spike: every number in §3 to §5 is a paper's, or arithmetic on
one that the row shows.

---

## 1. What was read, and how

"First-hand" below means the paper's own text was read, not an abstract, a database record or a
search excerpt. Where a figure or table could not be read, the row says so, and **no number in this
spike comes from a figure or table that was not read**.

| Source | How it was read | Date read | What it is used for |
|---|---|---|---|
| **Spoelstra A, Sciacchitano A, Scarano F, Mahalingesh N.** *On-site drag analysis of drafting cyclists.* J. Wind Eng. Ind. Aerodyn. **219** (2021) 104797. doi:10.1016/j.jweia.2021.104797 | **First-hand, the text in full**: the final published version from the TU Delft repository (CC BY 4.0), its text extracted from the PDF. **Figs. 9, 10, 13, 14 and 15 are images and were not read**; every number used is in the text | 2026-11-28 | §2.1: the lateral shape of the shelter behind one rider in still air, its fitted constants and its range of validity |
| **Kraemer P, Marro M, Correia H, Salizzoni P.** *Preliminary study on crosswind aerodynamics for a group of road race cyclists.* SN Applied Sciences **3** (2021) 279. doi:10.1007/s42452-021-04233-z | **First-hand, the running text only**: the publisher's full-text HTML (CC BY 4.0), read through a fetch tool, with each number below confirmed against a quoted sentence of the text. **Tables 1 and 2 and every figure were not read**: they reached the tool as images or not at all. The open copy on HAL refused the reader with a bot check | 2026-11-28 | §2.2: what a crosswind does to a sheltered and a guttered rider, at the yaw angles its text names |
| **Barry N, Burton D, Sheridan J, Thompson M, Brown NAT.** *Flow field interactions between two tandem cyclists.* Exp. Fluids **57** (2016) 181. doi:10.1007/s00348-016-2273-y | **First-hand**: the author's PDF from Monash University | 2026-11-28 | Only to place Barry et al. 2014 (next row). Its own tests had *"both cyclists… laterally aligned"*, in still water, so it gives no lateral or crosswind figure |
| **Barry N, Sheridan J, Burton D, Brown NAT.** *The effect of spatial position on the aerodynamic interactions between cyclists.* Procedia Eng. **72** (2014) 774–779 | **Not read.** The publisher refused the reader (HTTP 403) and the thesis copy refused it too. **At one remove**, through Spoelstra et al. 2021 §4.4.1, which used its data in the fit: two full-scale models on time-trial bicycles at 18 m/s, 0.1 to 0.7 m apart along the road and 0 to 0.275 m across | 2026-11-28 | Nothing directly. Named because Spoelstra's fit rests on it |
| **Beaumont F, Bogard F, Murer S, Polidori G.** *Fighting crosswinds in cycling: a matter of aerodynamics.* J. Sci. Med. Sport **26** (2023). doi:10.1016/j.jsams.2022.12.003 | **The abstract only, through a sports-literature database record.** The paper was not read | 2026-11-28 | **Nothing. Not sourced.** Recorded as the first paper to read next (§8.3): five riders, a RANS simulation, a 30 km/h rider speed in a 30 km/h wind at 40° |
| **Nedyalkov I, Cunningham A, Lovell A.** *Drag and side force reduction for cyclists in echelon formation.* APS Division of Fluid Dynamics, 70th annual meeting (2017), and the authors' ASME FEDSM2017 paper on a drafting cyclist in a crosswind | **A truncated meeting abstract and a search excerpt.** Neither paper was read | 2026-11-28 | **Nothing. Not sourced.** A search excerpt says 1:11 scale models over yaw and sideways offset; that is not used |
| **Blocken B, Toparlar Y, van Druenen T, Andrianne T.** *Aerodynamic drag in cycling team time trials.* J. Wind Eng. Ind. Aerodyn. **182** (2018) 128–145 | **Not re-read.** [ADR 0038](../adr/0038-drafting-in-the-first-multiplayer-release.md) D-3 read Figs. 9–13 first-hand on 2026-09-29, and `draft.ts` holds the result | — | §3: the in-line factors the new term would leave untouched |
| Coaching articles on which side to pull off in a crosswind | **Search excerpts only** | 2026-11-28 | §6.3: a convention, marked **not sourced** |

**Searched and not found**: a peer-reviewed source, read first-hand, that tabulates a trailing
rider's drag against **both** lateral offset **and** yaw angle at full scale. The Blocken group's
papers that were found (the 2018 peloton and team-time-trial papers) are in still air.

---

## 2. Question 1: a sourced wake width and crosswind shelter

### 2.1 In still air: Spoelstra et al. 2021, read first-hand

Three riders at a nominal 45 km/h on a real track, measured by stereoscopic PIV, in four drafting
configurations, with *"the longitudinal displacement of the drafters varied between 0.32 m and
0.85 m and the lateral displacement varied between ±0.20 m"*. The paper then fits one model to its
own points and to Barry et al. 2014's, its Eq. (5):

> `DR(X, Y) = A · X^(−1/3) · exp(−B · (Y / X)²)`

with `DR` the trailing rider's drag reduction in per cent, `X` the longitudinal separation and `Y`
the lateral one. The separation is *"the distance between the trailing edge of the rear wheel of
the leading cyclist to the leading edge of the front wheel of the trailing one"*, the same wheel gap
`d` that Blocken et al. 2018 and `draft.ts` use.

| What | Value | Where in the paper |
|---|---|---|
| `A` | **35.3 ± 2 m^(1/3)** (95 % interval) | §4.4.1 |
| `B` | **1.04 ± 0.3** (95 % interval) | §4.4.1 |
| Quality of the fit | **RMSE 9.9, R² 0.28**, over 100 points (50 of its own with mirror symmetry, 50 of Barry's) | §4.4.1 |
| Range of validity | **0.1 m ≤ X ≤ 1 m and −0.3 m ≤ Y ≤ 0.3 m**, two riders, time-trial posture | §4.4.1: *"the range of validity of this model with the estimated parameters A and B is limited to this region"*, and *"only valid for two cyclists in time-trial posture"* |
| Measured drag reductions | **27 % to 67 %** for the trailing rider | Abstract, §4.3.2 |
| Which separation matters more | **Lateral**: *"the effect of lateral separation is much stronger than longitudinal separation"* | §4.3.2 |
| How the wake spreads | The wake half-width *"very slowly expands linearly with ∼ 0.04X"* in the near wake; *"at X = 6 m the velocity deficit exhibits approximately 1 m width"* | §4.2 |
| A wake's length scale | *"approximately c = 0.4 m"*, the shoulder width | §4.4 |
| Where the model is weak | It *"overestimates the drag reduction when the longitudinal distance is between 0.1 m and 0.3 m"* | Abstract, §4.4 |

**What this spike takes from it is the lateral shape only**, `exp(−B · ρ²)`, never `A`. `A` is a
second in-line curve, and it disagrees with `draft.ts`'s Blocken table (Eq. (5) at Y = 0 and
X = 0.3 m gives a 52.7 % reduction, so a factor near 0.47, where Blocken's depth-1 row gives about
0.65 at 0.3 m). ADR 0038 D-3.5 already chose Blocken for the in-line curve, and nothing here reopens
that. Taking the shape as a ratio, `DR(X, Y) / DR(X, 0) = exp(−B · (Y/X)²)`, keeps Blocken in line
and lets Spoelstra say only how fast the shelter falls away sideways.

⚠️ **The shape's own variable, `Y / X`, conflicts with the same paper's wake measurement**, and §3.2
says which one this spike follows and why. Read literally, `Y / X` makes the wake 30 times wider at
30 m than at 1 m, while §4.2 measures the half-width growing at about 0.04 m per metre and about 1 m
wide in all at 6 m.

### 2.2 In a crosswind: Kraemer et al. 2021, the running text only

1/32-scale steel models of riders in a 40 × 40 cm wind tunnel at 25 m/s, at a Reynolds number of
about 4.5 × 10⁴ against about 5 × 10⁵ for a real rider. The models are static (no pedalling), coarse
(no spokes) and in one road position. The authors call the study preliminary. Figures from its
running text, each confirmed against a quoted sentence:

| Configuration | Finding | Where |
|---|---|---|
| One rider, yaw swept | *"A drag increase of 11% is measured between 0 and 15"* degrees of yaw; *"At a 90 ° yaw angle the drag coefficient only amounts to 14% of its maximal value"* | §3.1 |
| Two riders, the best sheltered position at each yaw | The sheltered rider's drag, as a share of an isolated rider's in the same wind, *"decreases from 50.3% to 31.2%"* as the yaw grows | §4.2 |
| Two riders, lateral separations tested | *"a real lateral distance between the two riders of 32 cm (Conf. 2), 64 cm (Conf. 3), and 96 cm (Conf. 4 to 9)"*. The longitudinal ones are in Fig. 6, **not read** | §3.2 |
| Echelon of three and one guttered rider, 5° yaw | *"the drag of rider 3 is 65% of the drag referred to a single cyclist"* | §4.3 |
| The same, 50° yaw | The most sheltered rider has *"drag and lateral forces of 29.6% and 20.6% of an isolated rider"*, which are *"3.4 and 4.9 times smaller"* than the guttered rider's | §3.3 |
| When an echelon pays | *"an echelon is worth being adopted under crosswind conditions only beyond a 30 ° yaw angle"* | Abstract |
| The guttered rider's gap | *"the drag on the guttered rider doubles when the gap to the front group increases from 10 cm to 1 m"*, at 30° of yaw | Abstract |
| Yaw against the wind's real angle | Eq. (8); at a rider speed equal to the wind speed, the real angle is twice the yaw | §2 |

**What it does not give**: the echelon's lateral and longitudinal positions (Figs. 8 and 10, not
read), Table 1's figures against the gap (not read), and any width of the sheltered region. One
sentence of §3.3 reads as the reverse of the results around it (rider 4's drag *"25% lower than
that of rider 3"*); it is not used.

**So a crosswind shelter figure is not sourced for a model.** Kraemer et al. bound what a model
should do (a single-file line loses shelter as yaw grows, a guttered rider far from the group is
little better than alone at 50°, the gap matters at 30°) and §3.5 checks the proposed shape against
those three statements. It gives no number a model could take as a coefficient, at full scale or at
a known lateral offset.

### 2.3 What was not found

No full-scale measurement or CFD result read first-hand gives shelter against lateral offset in a
crosswind. Beaumont et al. 2023 may (five riders, CFD); only its abstract was seen, and it is
**not sourced** here.

---

## 3. Question 2: the model's shape

### 3.1 The inputs

For each rider, beside the odometer distance `fieldDraftFactors` takes today:

1. **A lateral position `y` in metres**, positive to leeward. §4 says where it comes from.
2. **A crosswind ratio `t`**, the tangent of the yaw angle of the air the line rides in:
   `t = C / (v + H)`, where `C` is the wind's component across the road (positive blowing to
   leeward, so `t ≥ 0` by the sign of `y`), `H` the headwind component `route/wind.ts` already
   resolves, and `v` the line's ground speed. This is vector addition, not a sourced figure.
   **`t = 0` exactly when `C = 0`**, whatever `H` is, so a pure headwind or tailwind changes
   nothing here. When `C ≠ 0` and `v + H ≤ 0` (a tailwind faster than the line) `t` is taken as the
   table's last column, so that nobody off the line's own axis is sheltered.

The trigonometry stays where the headwind's already is: `route/wind.ts` resolves the wind against
the heading with `Math.cos`, and a crosswind is the same resolution with the other component. **The
draft function takes `t` as a number and names no `Math` member**, so it stays inside ADR 0067
D-5.2's arithmetic; a room, which has no wind, passes `t = 0`.

### 3.2 The lateral term

> `s(ρ)`: the share of a rider's in-line shelter they keep at a lateral miss `ρ`, with
> `ρ = (y − y_ahead − g · t) / L`

- `y_ahead` is the lateral position of the rider whose wheel this one is on (the first place of
  D-3.6's chain, unchanged), and `g` this rider's own gap to them.
- **`g · t` is where the wake has gone**: air moving at yaw `t` past the rider ahead has moved `g · t`
  sideways by the time it reaches a rider `g` behind. ⚠️ **Not sourced: a kinematic assumption.**
  No paper read measures how far a cyclist's wake is displaced in a crosswind. Kraemer et al.'s
  remark that riders must close up to stay in the wake at larger yaw is consistent with it, and that
  is all.
- **`L = 0.5 m`**, a constant. ⚠️ **The author's choice, anchored on a sourced fit**: Spoelstra's
  shape `exp(−B · (Y / X)²)` evaluated at the middle of its range, X = 0.5 m, so that `ρ = Y / 0.5`.
  A constant and not `X` itself, because the same paper measures a wake whose width barely grows in
  the near wake (§2.1), and because only a constant reproduces Kraemer et al.'s finding that the gap
  matters in a crosswind (§3.5); with `Y / X`, a single-file rider's loss would be the same at 0.1 m
  and at 1 m.
- **`s` is a piecewise-linear table** of `exp(−1.04 · ρ²)` (Spoelstra's `B`), computed by the author
  and rounded to three places, over `│ρ│`:

| `│ρ│` | 0 | 0.25 | 0.5 | 0.75 | 1 | 1.25 | 1.5 | 2 | 3 |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| `s` | **1** | 0.937 | 0.771 | 0.557 | 0.353 | 0.197 | 0.096 | 0.016 | **0** |
| lateral miss at `L` = 0.5 m | 0 | 0.125 m | 0.25 m | 0.375 m | 0.5 m | 0.625 m | 0.75 m | 1 m | 1.5 m |

  `s = 0` from `│ρ│ = 3` on. ⚠️ **Only the first three columns are inside the fit's range**
  (│Y│ ≤ 0.3 m). Beyond 0.3 m the table is the fit extrapolated, which is **not sourced**. Half the
  shelter is kept at a lateral miss of about 0.41 m, and none of it past about 1 m, which agrees in
  size with the paper's *"approximately 1 m width"* of the deficit at 6 m and its 0.4 m shoulder
  width.
- `│ρ│` is taken with a comparison (`ρ < 0 ? −ρ : ρ`), not `Math.abs`, to stay inside D-5.2's list.

### 3.3 The factor

For each rider `i`, with `a_i` and `b_i` **exactly what `fieldDraftFactors` computes today**
(`a_i = draftFactor(ownGap_i, depth_i)`, or no factor when nobody is ahead, and
`b_i = leadFactor(gapBehind_i)`, or `1` when nobody is within reach behind):

> `k_i = (a_i + (1 − a_i) · (1 − s(ρ_i))) × (b_i + (1 − b_i) · (1 − s(ρ'_i)))`

where `ρ'_i` is the lateral miss of the rider behind relative to this one, by the same formula. With
nobody ahead the first bracket is absent and `k_i` is the second bracket alone, as `factorAt`
returns `behind` alone today. The chain, its depth and *"the wheel they are on"* are ADR 0038
D-3.6's, unchanged: the lateral term scales a shelter, and never decides whose wheel a rider is on.
⚠️ That has a cost #3430 would have to test: a rider beside another rider ahead, 1.75 m across and
0.5 m up the road, takes that rider as the wheel and gets almost nothing from them, even if a third
rider straight ahead at 3 m would shelter them.

The form `a + (1 − a) · (1 − s)` is chosen for one property: **with `s = 1` it returns `a` to the
bit**, because `1 − 1` is `+0`, `(1 − a) · +0` is `+0` for every `a` in `(0, 1]`, and `a + 0` is
`a`. The tempting `1 − (1 − a) · s` is not, since `1 − (1 − a)` need not round back to `a`.

### 3.4 The reduction at zero crosswind, for #3430 to hold

> **For every field of odometer distances `D` (finite, any order, any size), with every lateral
> position `y_i = 0` and every crosswind ratio `t_i = 0`:**
>
> `fieldDraftFactorsV3(D, 0⃗, 0⃗)[i]` **is** `fieldDraftFactors(D)[i]` **for every `i`, compared
> with `Object.is`.**

Why it holds, step by step: `ρ_i = (0 − 0 − g · 0) / 0.5 = 0 / 0.5 = +0` for every rider, so
`s(ρ_i) = 1` from the table's first column, so each bracket is `a_i` and `b_i` exactly (§3.3), and
`a_i × b_i` is the product `factorAt` returns, in the same order. Two cases #3430's test should name,
because they are where a reduction breaks:

1. **`t = −0`**: a crosswind component of `−0` (a wind exactly along the road, resolved by `Math.cos`
   and `Math.sin` of a bearing) gives `g · −0 = −0` and `0 − 0 − (−0) = +0`. The comparison form of
   `│ρ│` gives `+0` either way, and the table's first column is `1`.
2. **`C = 0` with `v + H ≤ 0`**: §3.1 sets `t = 0` before the division, so a strong tailwind with no
   crosswind is still `main`'s factor.

**Room portability (ADR 0067 D-5.2)**: `+ − × ÷` for `ρ` and the brackets, comparisons for `│ρ│` and
the table's column, the same three-operation interpolation `draft.ts` uses, and nothing else. No
`Math` member. `t` arrives as a number.

### 3.5 Checked against Kraemer et al.'s three statements

Arithmetic on §3.3 with `y = 0` for every rider (a single-file line) and a depth-1 wheel, using
`draft.ts`'s `a` (0.6425 at 0.1 m, 0.652 at 0.5 m, 0.665 at 1 m):

| Yaw | `t` | Gap `g` | `│ρ│` | `s` | `k` (in-line `a`) |
|---|--:|--:|--:|--:|--:|
| 30° | 0.577 | 0.1 m | 0.115 | 0.971 | **0.653** (0.6425) |
| 30° | 0.577 | 0.5 m | 0.577 | 0.705 | **0.755** (0.652) |
| 30° | 0.577 | 1 m | 1.155 | 0.256 | **0.914** (0.665) |
| 50° | 1.192 | 0.5 m | 1.192 | 0.233 | **0.919** (0.652) |

1. *A single-file line loses shelter as the yaw grows*: it does, from 0.652 to 0.919 at 0.5 m between
   0° and 50°.
2. *The guttered rider's drag doubles from 10 cm to 1 m at 30°*: here it rises by **1.40×** (0.653 to
   0.914). The direction agrees and the size does not, which is what a 1/32-scale tunnel and a
   still-air fit would be expected to leave between them. With Spoelstra's `Y / X` in place of a
   constant `L`, `ρ = −t` at every gap and the ratio would be **1.00×**: the reason §3.2 chose `L`.
3. *Little better than alone at 50°*: at 0.5 m, 0.919 against 1, so 8 % shelter left.

None of this is validation. It says the shape does not contradict the one crosswind source read.

### 3.6 What the model leaves out

- **The isolated rider's drag at yaw.** Kraemer et al. measure it rising 11 % from 0° to 15°.
  `route/wind.ts` already records that *"a yaw-dependent drag area is a different model with
  coefficients this project has no provenance for"*, and a 1/32-scale model is not that provenance.
- **Shelter growing with yaw.** Kraemer et al.'s best two-rider position improves from 50.3 % to
  31.2 % of an isolated rider as the yaw grows; this model never shelters a rider more than in still
  air. Not adopted: the figure is a ratio to an isolated rider at the same yaw, whose drag the model
  does not carry either.
- **Side force.** Kraemer et al. find it larger than drag beyond 45°. The physics has no lateral
  force, and nothing here gives it one.
- **Gusts.** `route/wind.ts`'s `Wind` is uniform and constant for the ride, and stays so.

---

## 4. Question 3: lateral position

| Option | What a room would hold and send | What it costs |
|---|---|---|
| **(a) The three drawn lanes** (`apps/web/src/game/lanes.ts`, ADR 0060 D-6.3: −1.75 m, 0 and +1.75 m) | One lane per rider, a new field in a report | **Too coarse to express an echelon.** A lane is 1.75 m, and §3.2's shelter is gone past about 1 m: a rider one lane over is never sheltered, so three lanes give one sheltered column and two unsheltered ones. And the rider would have to steer to shelter, which the group ride has never asked |
| **(b) A bounded offset in metres, steered by the rider** | A lateral position per report, re-simulated | A continuous steer. ADR 0101 D-7 row 7 and `lanes.ts` say it needs spike 0030's reading re-run first. **Out**, as #3428 says |
| **(c) A derived slot**: each rider's `y` a pure function of the odometer order, `t` and the road's width (§5) | **Nothing new.** A room holds the distances already; it would need the wind, which it does not have, and passes `t = 0` | The rider never steers. The echelon forms as the line's order says, so the only physics a rider feels is who overflows into the gutter (§5) |

**Option (c) is the one that fits the rules as they stand**: no new input, no continuous steer, no new
protocol field, and the rider's only press stays the pull-off (ADR 0101 D-3.7). The slot rule: the
front rider sits at the windward edge, each following place `g · t` further to leeward than the
place ahead (its own gap times the crosswind ratio, so `ρ = 0` and full shelter), clamped at the
leeward edge. A rider whose slot is clamped is **guttered**: their `ρ` is the clamped miss, and their
shelter is the table's. At `t = 0` every slot is `0`, so §3.4's reduction is the whole field's.

⚠️ **A derived slot means a single-file line never happens in a crosswind**, so §3.5's single-file
loss is felt only by the guttered. That is the honest reading of option (c): it moves the physics to
the overflow, and §5 shows how rarely a small group overflows.

---

## 5. Question 4: road width, and who gets no shelter

Routes carry no road width (`packages/domain/src/route/`). The candidates:

| Bound | Width | Source |
|---|--:|---|
| The three drawn lanes' centres | 3.5 m | `lanes.ts` §`LANE_OFFSETS_METRES`, ±1.75 m |
| **The racing line's limit either side** | **5.8 m** | `racing-line.ts` §`LINE_LIMIT_METRES`, 2.9 m on `terrain.ts` §`ROAD_WIDTH_METRES`' 7 m road. The drawing constant #3429's question 4 recommends: the three lanes and the road's edge |
| A width from the map | per road | Not checked whether our tiles carry one, and a saved route's file carries none. A map value would vary under the rider for a reason they cannot see |

How many riders fit in the echelon, front rider included, on 5.8 m, by `1 + ⌊5.8 / (g · t)⌋`
(arithmetic, not a measurement):

| Yaw | `t` | at `g` = 0.5 m | at `g` = 1 m |
|---|--:|--:|--:|
| 10° | 0.176 | 66 | 33 |
| 20° | 0.364 | 32 | 16 |
| 30° | 0.577 | 21 | 11 |
| 45° | 1 | 12 | 6 |
| 60° | 1.732 | 7 | 4 |

**And what yaw a typed wind gives** (`t = C / (v + H)`, a wind straight across the road, so `H = 0`):
a 5 m/s wind is 24° at 40 km/h and 31° at 30 km/h; an 8 m/s wind is 36° and 44°. The group ride's
line holds wheels 0.3 to 1 m apart (`packages/domain/src/lap-race/tactics.ts` §`BOT_TACTIC_WHEEL_NEAREST_METRES` and
`BOT_TACTIC_WHEEL_FURTHEST_METRES`, which `group-ride/rotation.ts` takes), and has
4 to 8 riders with the rider (ADR 0101 D-3.4). **So the 5.8 m road overflows only at about 45° of
yaw and 1 m gaps, or 60° at 0.5 m**: a strong wind straight across a slow ride.

**No-drop holds whatever the shelter** (ADR 0101 ruling 3): a guttered rider pays in watts in the
simulation and the group's no-drop rules wait for them as they do now. Nothing here tethers the
rider's physics.

---

## 6. Questions 5 and 6: where the wind comes from, and replay

### 6.1 The wind

**The ride's existing `Wind`, and nothing else**: the rider types a speed and a bearing
(`apps/web/src/game/wind-choice.ts`), `route/wind.ts` validates it, and `simulation.ts` carries it as
a vector resolved against the heading on each tick. No new data source and nothing fetched
(`CLAUDE.md` §1 invariant (a)). A room has no wind and passes `t = 0`.

⚠️ **Read, not run**: `packages/physics/src/group-ride.ts` §`groupRidePhysics` builds the bots'
conditions from `ridingConditions` with no headwind, so **the group ride's bots ride still air**.
Whether the rider's own tick in a group ride takes the typed wind was not traced. Any crosswind
model has to give the bots the ride's air first, headwind included, or the bots and the rider ride
different air. Filed as [#3458](https://github.com/openzigs/onyourleft/issues/3458), a bug if a group ride is found to offer a wind
today. Nothing in this spike changes it.

### 6.2 Replay

**Nothing re-simulates a saved ride, so a version-3 model cannot change a version-2 ride's
numbers.** A saved activity is its recorded streams (`packages/store` §`STREAM_CHANNELS`: power,
heart rate, cadence, speed and the rest), not a power trace to be ridden again, and the rider's own
ghost integrates the recorded **speed** (`apps/web/src/game/ghost-source.ts`), on purpose: re-running
the physics over recorded power *"would produce a different ride"*. No saved solo ride records a
`physicsVersion`. What does carry it:

1. **The protocol's `hello`** (`packages/protocol`): a room refuses a client of another version.
2. **A stored room** (`apps/instance/src/rooms/rooms.ts` writes `physicsVersion` at creation, and
   `room/room-plan.ts` §`planFor` returns no plan for a room *"made for another physics version"*).
   ⚠️ **So a bump to 3 leaves every room stored at 2 unopenable** on the upgraded instance, unless
   `planFor` is told that 2 and 3 compute the same answer for a room. Under §3.4 they do, because a
   room passes `t = 0` and no lateral position. That is a change on the room path, and #3429 decides
   it (§9 Q3).
3. **`agreement.test.ts`**'s vectors, pinned beside `PHYSICS_VERSION`. Under §3.4 every existing
   vector stays green **unmodified** at version 3, which is the replay guarantee for rooms; new
   vectors would pin the crosswind term.

### 6.3 The pull-off side

ADR 0101 Q6 fixed one side in Phase 1 and left *"following the wind"* to Phase 4. In a crosswind the
coaching convention found is **to pull off to windward**, so the rider drifting back shelters the
line coming up. ⚠️ **Not sourced: search excerpts of coaching articles, not read first-hand**, and
it is a convention, not a figure. **It needs no physics version**: it is the sign of `C`, read by
the rotation and the drawing, and it can be built with or without §3's model.

---

## 7. Question 7: prior art and patents

> ⚠️ **Not legal advice and not a freedom-to-operate opinion**, as ADR 0007 D1 and spikes
> [0005](0005-live-racing-patent-read.md), [0030](0030-lap-race-expression-line-and-patent-read.md)
> and [0032](0032-energy-budget-pacing-of-lap-race-bots-patent-read.md) say of themselves. **No
> landscape search was run.** Anyone citing this section as clearance is misusing it.

**What was done, 2026-11-28**: three web searches for crosswind, echelon or lateral drafting in a
virtual cycling environment or on a stationary trainer, and two granted US patents' pages read on
Google Patents through a fetch tool. **Claims are described in this spike's own words, and no claim
text is reproduced.** Google Patents' text carries no column numbers, so ADR 0007 D7's column is not
given for either: the step that would settle it is reading claim 1 from the USPTO print copy, and it
is owed by whoever writes #3430's pull request if the owner says go.

| Document | Status, as Google Patents gave it | What its independent claim needs, in this spike's words | Bearing |
|---|---|---|---|
| **US 12,343,613 B2**, *Simulation technology for use with a stationary bicycle training system*. Assignee: Jetblack Investments Pty Ltd. Priority 2022-05-17, granted 2025-07-01 | **Active**; an anticipated expiry Google itself calls an assumption | Claim 1 is the only independent claim. It needs data from a **body-worn motion sensor**, turned into body-position attributes, that set a wind-resistance parameter of the simulation. A sideways lean on the display is a dependent claim; so is setting trainer resistance | The model in §3 takes odometer order, a derived slot and the typed wind, and reads **no body-worn sensor**. Nothing in the draft reads the side camera either. As read, not on point; that is not clearance |
| **US 6,382,021 B1**, *Apparent wind indicator* | **Expired**: lapsed for an unpaid maintenance fee in 2010, per Google Patents | A **physical vane** in a housing on a bicycle, showing the apparent wind's direction to help a rider find a draft | Not on point: an apparatus, not a simulation |
| US 6,865,936 B1 and US 7,047,804 B1, the same family | **Seen, not read**; status not checked | — | — |

**Found nothing** claiming a crosswind or echelon drafting model in a virtual cycling environment.
That is weak evidence: absence in a few keyword searches is not clearance, and spike 0005 §1.4 and
ADR 0101 D-7 row 2 said the same of drafting. **Not searched**: pending applications of any
assignee, any non-US right, and any assignee's portfolio by name.

**Prior art in code**: none was read. Nothing in this spike came from any implementation, GPL or
otherwise (`docs/agents/scope-and-ip.md`).

---

## 8. Question 8: is it worth a physics version?

### 8.1 What a version 3 would cost

1. **`PHYSICS_VERSION` 2 → 3** (`packages/physics/src/riding.ts`), and every client and instance
   upgraded together, as any bump does.
2. **Every room stored at 2 refused** by `planFor` (§6.2), unless the room path is changed to accept
   both.
3. **New `agreement.test.ts` vectors** for the crosswind term, beside the old ones kept unmodified.
4. **The bots given the ride's air** (§6.1), which the group ride does not do today.
5. **A crosswind case in `group-ride-cannot-reach-trainer`** before the model merges (#3429's item
   7): a crosswind changes the simulation only, never a trainer write.
6. A derived-slot rule and the guttered rider in the drawing.

### 8.2 What it would buy

For the group ride as sized: **the gutter, in strong crosswinds only** (§5). Below about 45° of yaw at
1 m gaps, a derived echelon shelters every rider fully, and the physics is `main`'s to within the
draft table. The visible echelon (riders staggered across the road) and the pull-off side following
the wind (§6.3) are drawing and rotation rules that need no physics version at all.

### 8.3 The recommendation

**No new `PHYSICS_VERSION` now.** By #3429's own test (its owner question 1: go only with a
first-hand sourced wake width and a room-portable model that reduces exactly), this spike finds the
second and **half of the first**: the wake's width in still air is sourced, its displacement and
shelter in a crosswind are not (§2.2, §3.2). And the group ride would feel the model only in winds
few riders would type. Record a no, and keep §3 as the shape a later model starts from.

**What would change the answer**, each a reason to reopen:

1. **A crosswind source read first-hand** that gives shelter against lateral offset and yaw: Beaumont
   et al. 2023 in full, Kraemer et al. 2021's Tables 1 and 2 and Figs. 6 to 11 read from the PDF,
   or the Nedyalkov group's paper. If one supports `g · t` and `L`, the two unsourced pieces of §3.2
   become sourced.
2. **A field large enough to fill the road**: the lap race (#2598) or a room's group ride (Phase 5,
   #3432), where 12 to 20 riders overflow 5.8 m from about 30° of yaw at 1 m gaps, and from 45° at
   0.5 m.
3. **The owner wanting the gutter anyway**, as a feel parameter, knowing §3.2's two pieces are not
   sourced.

---

## 9. Questions for the owner, to be restated in #3429's ADR

| # | Question | Recommended answer | Rests on |
|---|---|---|---|
| **Q1** | Is echelon riding worth a new physics version now? | **No.** Record the no in the ADR; park #3430 and #3431 with §8.3's three reasons to reopen rather than closing them | §8 |
| **Q2** | Should the pull-off side follow the wind? | **Yes, with no physics version**: to windward when the crosswind component is not zero, Phase 1's fixed side otherwise. A convention, marked not sourced | §6.3 |
| **Q3** | If a version 3 is ever built: may a room stored at 2 open on a 3 build? | **Yes**, through `planFor` accepting both, held by §3.4's reduction against the stored vectors; rooms pass no wind and no lateral position until a room ADR (Phase 5, #3432) says otherwise | §6.2 |
| **Q4** | If built: lateral position as lanes, a steered offset, or a derived slot? | **A derived slot** (§4 (c)): no new input, no continuous steer, nothing new on the wire | §4 |
| **Q5** | If built: what bounds the echelon? | **5.8 m, the racing line's limit either side**: the three lanes and the road's edge, a drawing constant. The riders who do not fit ride guttered at the leeward edge with the table's shelter, and the group still does not leave them | §5 |
| **Q6** | If built: the lap race in the same version? | **The model once, in `packages/physics`**; the lap race's adoption a separate issue under #2598 | §8.3 |
| **Q7** | Is the group-ride bots' still air (§6.1) a question for now? | **Yes, checked before anything else here is built** ([#3458](https://github.com/openzigs/onyourleft/issues/3458)): if a group ride offers a wind today, the bots and the rider ride different air, which is a bug whatever Q1's answer is | §6.1 |
