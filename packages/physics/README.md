# `@onyourleft/physics`

The cycling power/speed model of **Martin et al. 1998**, as separately testable terms.

Power in, speed out. This is the feedback loop the whole product rests on — you push, the number
moves, the world moves, the hill arrives, the resistance changes — and it is pure computation: no
rendering, no BLE, no platform API, no clock.

**Apache-2.0**, because it is under `packages/`. See [CLAUDE.md §3](../../CLAUDE.md).

---

## 1. The source, and why it is a paper and not a game

The model is

> Martin, J.C., Milliken, D.L., Cobb, J.E., McFadden, K.L. & Coggan, A.R. (1998). **Validation of a
> Mathematical Model for Road Cycling Power.** *Journal of Applied Biomechanics* **14**(3), 276–291.
> PubMed 28121252.

It was validated against SRM measurements over 38 road trials and accounted for over 97 % of the
variation in cycling power, with a standard error of **2.7 W**. Every equation number cited in this
package's source is that paper's.

**The target is deliberately not Zwift.** Zwift does not publish its constants and encrypted its
client/server traffic in July 2022, so everything the community has is black-box testing — and
Zwift Insider's own validation against two independent outdoor calculators found it consistently
1–4 km/h optimistic, worst case 2.96 km/h at 150 W on a 50 kg rider. A model fitted to Zwift
inherits Zwift's optimism, and a virtual ride that does not match the road is the thing this package
exists to avoid.

### Nothing here was copied from prior art

[docs/agents/scope-and-ip.md §6](../../docs/agents/scope-and-ip.md) draws the line and this is the package where it bites:

> Facts are not copyrightable: a physical constant or an equation from a published paper carries no
> such restriction. **An implementation of it does.**

Every mature prior-art cycling-physics implementation is GPL-2.0 (GoldenCheetah), GPL-3.0
(qdomyos-zwift), AGPL-3.0 (Auuki) or CC BY-NC-4.0 (OpenTrainer, which is not open source under the
OSD at all). `packages/` admits **none** of them, with no exemption. So this package was written from
the paper: the equations are cited by number, every constant records the sentence it came from, and
a reviewer can check any term against Martin without opening anyone else's source.

`@glandais/virtual-cyclist` (MIT) was named in #88 as a candidate. It is **not** a dependency and
was not consulted. This package has **no runtime dependency but `@onyourleft/domain`**, which is
where every unit in the program is defined.

---

## 2. Provenance of every number

Modelled on [`packages/fit/README.md`](../fit/README.md) §3, which records where each protocol
number came from and flags the ones resting on weaker evidence rather than presenting them all as
equally settled. The flagged ones here are marked ⚠️.

| Symbol | Field | Default | Where it comes from |
|---|---|---|---|
| `c_d · A` | `dragCoefficient` × `frontalAreaSquareMetres` | 0.264 m² | Model Application: "a hypothetical subject who had the average characteristics of our subjects (drag area = 0.264 m², mass = 71.9 kg)". ⚠️ **The split into 0.88 × 0.30 is not the paper's** — see below |
| `F_w` | `spokeDragAreaSquareMetres` | 0.0044 m² | Appendix I, the `(0.2565 + 0.0044)` in the aerodynamic power line. Equation 3 models it as the incremental drag area of the spokes, measured by spinning a suspended wheel |
| `μ` (`C_RR`) | `rollingResistanceCoefficient` | 0.0032 | "Kyle (1988) reported C_RR values ranging from 0.0027 to 0.0040 for 10 high-pressure clincher bicycle tires on smooth asphalt … we used the average of those 10 values (C_RR = 0.0032)" |
| `β₀` | `bearingFrictionConstantNewtons` | 0.091 N | Equation 7, `P_WB = V_G (91 + 8.7 V_G) 10⁻³`, divided through by `V_G`. Traces to Dahn, Mai, Poland & Jenkins (1991), measured torque `T = 0.015 + 0.00005 N` N·m |
| `β₁` | `bearingFrictionPerMetrePerSecondNewtonSeconds` | 0.0087 N·s/m | Equation 7, likewise |
| `ζ` | `drivetrainLossFraction` | 0.024 | Appendix I divides by `E_C = 0.976`. ⚠️ **The Results section says 97.698 %** — see below |
| `I` | `wheelMomentOfInertiaKilogramSquareMetres` | 0.14 kg·m² | Equation 12: "I is the moment of inertia of the two wheels (approximately 0.14 kg · m²)" |
| `r` | `wheelRadiusMetres` | 0.311 m | Appendix I, the `0.14/0.311²` in the kinetic energy line |
| `g` | `GRAVITY_METRES_PER_SECOND_SQUARED` | 9.81 m/s² | Equation 5: "g is the acceleration of gravity (9.81 m/s²)". Deliberately not 9.80665 — see `constants.ts` |
| `p₀`, `T₀`, `L`, `M`, `R*`, `g₀` | `air.ts` | — | ISO 2533:1975, the International Standard Atmosphere. Used as a set, including its `R* = 8.31432` rather than the 2019 CODATA value |

### ⚠️ The drag-area split is this package's, not the paper's

`0.88 × 0.30 = 0.264` exactly, and 0.264 is Martin's. **Neither factor is.** Martin measures the
product in a wind tunnel (`C_D A = 2 F_D / ρ V_a²`, Equation 1) and reports only the product, which
is what every source of a drag area does. Splitting at all is a concession to #88's acceptance
criterion, which names `c_d` and `A` as separate tunables. **Only the product is ever read.** Tune
it with `withDragArea(0.264)` and treat a single factor as meaningless.

### ⚠️ The trainer game does not ride the paper's rider, and these defaults are not it

Added by [#365](https://github.com/openzigs/onyourleft/issues/365). **Nothing in the table above
moved and nothing in it may**: `MARTIN_1998_COEFFICIENTS` reproduces its source, `DEFAULT_COEFFICIENTS`
aliases it, and `martin-1998.test.ts` reproduces the paper's own worked example against both. That
reproduction is what this package is for.

What #365 found is that the *game* had never chosen a rider. `apps/web/src/game/rider.ts`
§`rideConditionsFor` set a mass and an air density and left `RideConditions.coefficients`
`undefined`, so every ride in the trainer game fell through to these defaults — which describe
experienced cyclists in a **time-trial position** on a **track** on **20 mm clinchers at nine
atmospheres**, and are the fast end of Kyle's `C_RR` range on asphalt chosen to be smooth. Measured
from the committed constants at 80 kg total, 150 W on the flat gave 32.4 km/h (20.1 mph) against
about 28.6 km/h (17.8 mph) for a rider on the hoods: roughly 2.3 mph optimistic, which a rider
reported from a live session before anyone looked.

| | Here (Martin) | `apps/web/src/game/rider.ts` |
|---|---|---|
| `c_d · A` | 0.264 m² | 0.42 / **0.36** / 0.31 m², chosen by the rider: sitting up, on the hoods, in the drops |
| `C_RR` | 0.0032 | 0.005 — a road bike on ordinary tarmac rather than ten high-pressure clinchers on smooth asphalt |

Two things follow, and both are decisions rather than details. The game sets its drag area through
**`withDragArea`** and never by editing `dragCoefficient` or `frontalAreaSquareMetres` alone, for the
reason stated above this line: the split is invented and a single factor is meaningless. And the
game's numbers are **defaults and not measurements** — a class figure for a hand position is not a
rider, because frontal area scales with body size — which is exactly the status this table's own
⚠️ rows carry, one layer up. `apps/web/src/game/rider.ts` is where they are written down and
argued.

### ⚠️ The paper states its chain efficiency twice, and the two disagree

Results says "the efficiency of the chain drive system (E_C) was 97.698 %". Appendix I computes
`P_TOT = 208.2/0.976 = 213.3 W`. The default is `1 − 0.976`, the Appendix's, because the Appendix is
the worked example the test suite reproduces and 97.698 % would put that reproduction 0.4 W off the
published answer. The two differ by 0.2 % of total power; if you are tuning for a rider rather than
for the paper, neither is more right than the other.

### The draft model (#786, ADR 0038) — `draft.ts`

A multiplier `k` on a rider's `C_D·A` that the **caller** applies (`ridingConditions`' `dragFactor`),
from distance along the route alone. The integrator does not call it, so with `k = 1` every number
above is untouched and `martin-1998.test.ts` did not change. Only `+ − × ÷`: `draft.test.ts` reads
the source and fails on any `Math` member or `**`.

Since #4591 (ADR 0038's amendment of 2026-12-20) a draft has a **strength** `s` in `[0, 1]`:
`draftAtStrength(k, s)` is `1 − s·(1 − k)`, so `s = 0` is no draft and `s = 1` returns `k` itself,
bit for bit. The caller applies it after the model, as it applies `k`; no number below moved, so
`PHYSICS_VERSION` did not change.

| Coefficient | Value | Where it comes from |
|---|---|---|
| `k_behind`, depth 1, at 0.05 / 0.15 / 0.5 / 1 / 5 m | 0.641 / 0.644 / 0.652 / 0.665 / 0.709 | Blocken, Toparlar, van Druenen & Andrianne 2018, *Aerodynamic drag in cycling team time trials*, J. Wind Eng. Ind. Aerodyn. 182, 128–145, Figs. 9–13, 2-rider rows, rider 2. Read off the figures by ADR 0038's author, 2026-09-29 |
| `k_behind`, depth 2 | 0.517 / 0.522 / 0.536 / 0.556 / 0.631 | the same figures, 3-rider rows, rider 3 |
| `k_behind`, depth 3 | 0.459 / 0.466 / 0.486 / 0.511 / 0.611 | 4-rider rows, rider 4 |
| `k_behind`, depth 4 | 0.436 / 0.443 / 0.466 / 0.493 / 0.605 | 5-rider rows, rider 5 |
| `k_behind`, depth 5 and more | 0.425 / 0.433 / 0.457 / 0.485 / 0.602 | 6-rider rows, rider 6; the paper, §4.3 observation 3: from the 5th rider on, drag is *"very similar"* |
| `k_ahead_of` (the leader) | 0.976 / 0.980 / 0.987 / 0.992 / 0.999 | the same figures, 2-rider rows, rider 1 |
| `LEVEL_METRES` | 0.05 m | ADR 0038 D-2: closer than the paper's *"theoretical minimum distance"*, riders are level and shelter neither way |
| ⚠️ `DRAFT_REACH_METRES` | 30 m | **Unsourced — the author's choice** (ADR 0038 D-3.3). Each row is linear from its 5 m value to 1.000 at 30 m |
| ⚠️ the gap a chain is read at | the rider's own gap to the nearest wheel | **Unsourced — the author's choice** (ADR 0038 D-3.6 step 2): every line the paper measured is evenly spaced |

What the model was held to, as tests (`draft.test.ts` §"the check ADR 0038 D-3 held the table to"):
the 3-rider line's middle rider at 0.05 m (0.626 against 0.617 measured) and at 1 m (0.660 against
0.655), and rider 7 of 9 at 0.15 m (0.424 against 0.407). It errs toward **less** draft, by at most
about 4 %.

#### ⚠️ Blocken et al. 2013 disagrees with this table, for every position

ADR 0038 D-3.5 asked #786 to read the two-rider paper in full. It was read on 2026-09-29 from the
authors' preprint (Blocken B, Defraeye T, Koninckx E, Carmeliet J, Hespel P, *CFD simulations of the
aerodynamic drag of two drafting cyclists*, Computers & Fluids 71 (2013) 435–445,
[urbanphysics.net](https://urbanphysics.net/2013_CAF_BB_TD_EK_JC_PH__Preprint.pdf)). Its Tables 2–4
give the trailing and leading rider's drag reduction **per position**, at d = 0.01, 0.25, 0.5 and 1 m:

| Position (2013) | Trailing reduction at 0.01 / 0.25 / 0.5 / 1 m | Leading reduction, same gaps | Isolated `A·C_D` (body only, CFD) |
|---|---|---|---|
| Upright (UP) | 27.1 / 26.5 / 25.9 / 25.0 % | 0.8 / 0.7 / 0.6 / 0.5 % | 0.213 m² |
| Dropped (DP) | 23.1 / 22.9 / 22.1 / 21.4 % | 1.7 / 1.1 / 0.7 / 0.4 % | 0.173 m² |
| Time trial (TTP) | 13.8 / 13.4 / 12.8 / 11.7 % | 2.6 / 1.7 / 1.2 / 0.6 % | 0.135 m² |

This table's depth-1 row is a **35.9 %** reduction at 0.05 m and **33.5 %** at 1 m. So:

- **The time-trial disagreement ADR 0038 D-3.5 named is real and large**: for the position the 2018
  figures were measured in, 2013 gives the trailing rider **13.8 %** at 0.01 m against 2018's 35.9 % at
  0.05 m — a factor of about 2.6 — and 11.7 % against 33.5 % at 1 m.
- **The road positions a race actually rides are closer to 2018 than the time-trial one is**, but still
  below it: the dropped position is 23.1 → 21.4 %, the upright 27.1 → 25.0 %.
- **The leading-rider effect agrees** in size: 2013's 0.4–2.6 % against 2018's 0.8–2.4 % over the
  same range of gaps.
- **Why they may differ, from 2013's own limitations (§6.1)**: the 2013 simulations are of the
  **body only, without the bicycle** (*"the bicycle accounts for 30-35% of the total drag"*), with
  **stationary legs and wheels**, and of one rider geometry; the paper itself notes its reductions
  (*"max. 30%"*) are smaller than earlier wind-tunnel studies' 37–49 %. It is not established here
  which paper a road race resembles more.

⚠️ **This is ADR 0038's first "what would make this ADR wrong" condition** — *"Blocken 2013's full
paper, read, gives gap-dependent values per position that differ from the 2018 time-trial table by
more than D-3's check tolerates"* — and it is met: D-3's check tolerates about 4 %. Version 1 keeps
the 2018 table because ADR 0038 D-3.5 decides it, and a change of model is a new `physicsVersion`
and a decision for the owner, not for the pull request that read the paper. It is recorded here and
raised on #786 so that decision is taken before races depend on drafting (#787).

### `PHYSICS_VERSION`, and what each one changed

A room refuses a client on another version (ADR 0028 D-2 rule 5, `@onyourleft/protocol`'s hello).
Bump it in the same commit as any change that moves a vector in `agreement.test.ts`.

| Version | Change |
|---|---|
| 1 | #487: the race's coefficient set, moved here from the game |
| 2 | #786: the draft model (ADR 0038). No riding-alone vector moved; a version-1 client drafts nobody |

---

## 3. The model

The force balance, in the form #88 quotes from Dahmen & Saupe:

```
P/v − ζP/v − (m + I/r²)·v̇ − mg·h'(x) − mgμ − (β₀ + β₁v) − ½·c_d·ρ·A·v² = 0
```

One exported function per term, in [`terms.ts`](src/terms.ts), each returning **newtons opposing
forward motion** — positive resists, negative assists:

| Function | Equation | Notes |
|---|---|---|
| `aerodynamicDragForceNewtons` | 1, 3, 4 | Evaluated at the **air** speed, not the ground speed, and it carries `F_w` as well as `c_d A` |
| `rollingResistanceForceNewtons` | 5, 6 | The full `COS[TAN⁻¹(G_R)]`, not the paper's small-grade simplification 6a |
| `gravityForceNewtons` | 8, 9 | **Signed.** The full `SIN[TAN⁻¹(G_R)]`, not 9a |
| `bearingFrictionForceNewtons` | 7 | Rearranged from a power to a force; the test asserts the rearrangement |
| `effectiveMassKilograms` | 12 | `m_T + I/r²` — the rotating mass of the wheels |
| `drivetrainEfficiency` | 14, 15 | `1 − ζ` |

`resistiveForces` evaluates all four forces at once and returns them in a **named-field** record, for
the reason `packages/domain`'s `GeographicPosition` uses named fields: four numbers of the same unit
and similar magnitude in a tuple is a transposition nothing would catch.

### Two terms most implementations get wrong

**Bearing friction and drivetrain loss are separate from rolling resistance.** Folding them into
`C_RR` is the common shortcut, and it is wrong in a way that shows at low speed: rolling resistance
scales with **weight** and bearing friction does not, so a merged model is wrong differently for a
heavy rider than for a light one. Drivetrain loss is a *fraction of the power*, which is a third
shape again.

**Inertia is not optional.** Without `(m + I/r²)·v̇` a sprint accelerates instantly, and experienced
riders identify the feel immediately — Zwift's own Pack Dynamics 4.1.1 notes cite "it feels as though
rider inertia has increased" as a *positive* change. The rotating mass is worth 1.45 kg on top of the
system mass with the paper's numbers: 1.6 % of a 90 kg rider and bike, and all of it in the first
seconds.

---

## 4. The tick, and why it is written the way it is

`advance(state, step, conditions)` in [`simulate.ts`](src/simulate.ts) is the loop a ride runs.
It is **deterministic** and **time-step independent**: a 1 Hz recording tick and a 60 Hz render
tick produce the same distance to within a millimetre over a minute of hard acceleration, which is
asserted rather than claimed.

Two things get that, and both are unusual enough to be worth knowing before changing them.

**The caller's tick is not the integration step.** `advance` divides whatever interval it is given
into equal sub-steps of at most 10 ms. A faster caller is not a more accurate one.

**The drive is integrated in energy and the resistance in force.** Each form has a singular point and
the points are different:

- The drive is `P/v`, infinite at rest. In energy it is `P Δt` — finite everywhere, and *exact*:
  `v = √(2 P t / m_eff)` from a standing start, independent of how `t` was chopped up. The singular
  case is the one the energy form gets exactly right, which is why there is no speed floor, no force
  cap and no special case for the first tick anywhere in this package.
- The resistance is a force, and putting it in the energy equation means multiplying it by the
  speed — which sends it to zero exactly where it matters. That is a fixed point, not a rounding
  error: at `v = 0` no force does any work, so a bicycle standing on a descent stays there forever
  and a coasting rider approaches rest asymptotically without arriving. **Both were observed in this
  package during #88** — the coast settled at 0.00027 m/s and never reached zero, and a stationary
  rider on an 8 % descent never moved — and both are now tests.

The two halves are composed in Strang's arrangement (drive for half a step, resistance for a whole
one at the midpoint speed, drive for the remaining half), which is second-order rather than first.
With the naive ordering the 1 Hz and 60 Hz runs disagreed by 4.6 mm and the tick settled 1.7 × 10⁻⁴
m/s away from the closed-form answer; both are now two orders of magnitude inside tolerance.

## 4a. The bot pacer's rider (#92)

`pacer.ts` is the tick's first consumer with a purpose: **a synthetic rider ahead of you on the
route, riding a chosen w/kg, that will not wait for you.** It is four steps — wrap the bot's odometer
onto the route, read the gradient there, ask `@onyourleft/domain`'s pacing rule for a power, and hand
that to `advance` — and the fourth is an acceptance criterion rather than an implementation detail.

**#92 requires a test that the bot and the rider go through the same code path**, because a bot on
separate maths agrees with the physics on the flat (where the two would be fitted to each other) and
diverges on every gradient, which is precisely where a rider would notice. So `pacer.test.ts` asserts
it three ways, and the third is the one that cannot be faked:

| Assertion | What it would miss on its own |
|---|---|
| the bot's tick equals a rider's `advance` with the same inputs | a second model that happened to agree at the point tested |
| the real `advance` is observed being called, with the bot's 75 kg | a bot that called it and then ignored the answer |
| **`advance` replaced by a sentinel changes the bot's answer** | nothing — this is the one that distinguishes "calls it" from "is moved by it" |

That third assertion is why this file mocks a module, as `lap-race-bot.test.ts` (§4b) does for the same reason. Everything else
here compares numbers, and a number cannot say which function produced it.

⚠️ **Nothing in the bot's inputs is a recorded ride, and that is a design constraint** rather than a
present-tense fact about the code — see ADR 0007 D4, and `packages/domain/README.md` §`pacer/` for
the three places it is checked. There is also **no rider** in any of `advanceBot`'s or
`createBotPacer`'s parameters, so "the bot completes the route without the rider present" is a
property of the signatures before it is a test.

⚠️ **There is no pedal-assist burst on joining**, which #92's Context names as a documented Zwift
mechanic. It is not one of #92's acceptance criteria, and it could not be one of this file's: a
joining burst is a response to *the rider joining*, so implementing it here would put rider state
into bot behaviour, which #92's sixth criterion forbids. It belongs to whichever screen knows a rider
has just joined.

### What it deliberately does not model

- **Reverse.** Speed is clamped at zero, so a rider who runs out of power on a climb stops rather
  than rolling back. That is the safe wrong answer, and `MetresPerSecond` and `Metres` are both
  non-negative in `packages/domain`, so a model with reverse could not report its state at all.
- **Braking, cornering, drafting, gears and cadence.** None is in Martin's model or in #88's scope.
- **Humidity and weather** in the air-density model. Both are documented in `air.ts` rather than
  approximated: a wrong correction is harder to find than an absent one.

## 4b. Bots in a solo lap race (#1900)

`lap-race-bot.ts` races the #92 bot. `stepBotRace` takes each bot's decision from
`@onyourleft/domain` §`strategicBotDecision` (#1959: when to use its held item, which lane, by the
bot's personality and skill, with the memory it handed back last tick), rides its race plan's
power through `advanceBot`'s tick at that power, `pacer.ts` §`advancePlannedBot`, which `index.ts` does not export so that `advanceBot` keeps no parameter for a rider's power (#1960, ADR 0061: `@onyourleft/domain` §`botPlanStep`, from its tier, the
grade under it, the effort distance it has left and its own reserve), and hands the bots' effort distances and decisions to §`stepRace` with
the rider's inputs. A bot's inputs are a tier, the plan, the course and a seed. Its public
signatures take no activity, stream or ghost type, which a type-level test holds. Since #2463 its
power reads the race (ADR 0067 D-0): each tick `stepBotRace` builds each racing bot's
`RaceView` on effort distance and asks `@onyourleft/domain` §`decideTactic`, whose target sets the
level `botPlanStep` shapes to the road, and whose kick opens the sprint. Since #2542 a bot sitting
in or following holds the wheel ahead 0.3 to 1 m back: the view carries what holding it costs, the
power that holds the wheel's speed in the bot's own draft on the road under it (`pacer.ts`
§`botHoldWatts`, through `powerRequired`) plus what the wheel puts into speeding up, and the
target that comes back is ridden as it is. Since #2543 a bot comes round a racer that has lost its
own wheel, and a recovering bot holds a wheel no harder than its recovering target, so a spent bot
slips to the back of a group and off it. Its **capacity** never
reads the race (D-1.2): the plan is built once, at the bot's first tick, and kept on the bot, and
`lap-race-bot.test.ts` replays each bot's W′ balance from its own power on that one capacity,
leading and trailing. No item's offset or drawn lap reaches the view. `lap-race-bot.test.ts` replaces
`advance` with a sentinel, as `pacer.test.ts` does, and requires the bot's race position to move.
The seed is the race's own, and the decision refuses one that is not a safe whole number. Each
bot's speed times the tick's length is passed as how far it will ride, so its puddle look-ahead and
its last call grow with its speed (`packages/domain/src/lap-race/strategy.ts`). A bot's strategy is
chosen apart from its tier and never reaches its capacity: a crafty and a naive bot of one tier
carry one CP, W′ and peak, and the crafty one finishes ahead more often than not (ADR 0067 D-7).

Since #2455 a bot also carries a `BotPace` (`@onyourleft/domain` §`pace.ts`): its ability at or
under its tier and its pacing style off the course, dealt from the race's seed at the start. Its
race plan reads it (`botRacePlan`'s fourth argument), so a field of one tier spreads into a race;
its decisions never do. A bot given no pace rides the even pace at its tier's full power, as a rouleur (#2459, below). `lap-race-bot.test.ts` holds every style to the tier's mean, ceiling and floor, the
tiers to their order on dealt paces, and the lead-or-trail power trace for every style.

Since #2459 a pace's style carries a rider archetype (`@onyourleft/domain` §`archetype.ts`): a power
profile within the tier, its CP share, W′, peak, recovery, climbing and kick, which the race plan's
capacity is set from. `lap-race-bot.test.ts` holds a sprinter to beating a rouleur of its tier in a
flat final 200 m from level, and a climber to beating a sprinter on the hilly loop, each in more than
half of 100 seeds.

Since #2460 the field can draft (ADR 0067 D-3). With `BotRaceStep.draft` on, `stepBotRace` calls
`draft.ts` §`fieldDraftFactors` once a tick over every racer's **effort distance** as the race stood,
the rider's included (`lapRaceDraftFactors`), and rides each bot's plan power through `advance` with
its `C_D·A` times its `k` (`pacer.ts` §`advancePlannedBot`'s `dragFactor`). The power is the plan's
either way: a sheltered bot goes faster for it. Drawn distance, which items move, never enters. With
the switch off, the default, the race is the race before #2460 to the bit. Since #2461 `apps/web`
passes ADR 0066 D-6's switch, and `stepBotRace` hands back the factors it rode the bots at
(`BotRaceTick.draft`), the rider's included: the game rides the rider at that `k` through its own
simulation, so the rider's draft is never a second walk of the field.

---

## 4c. The physics an AI group ride's bots ride through (#3300)

`group-ride.ts` §`groupRidePhysics` is what `@onyourleft/domain` §`stepGroupRide` is handed, because
that package cannot import this one. It adds no physics: the draft is `draft.ts` §`fieldDraftFactors`
unchanged, with no lateral input (ADR 0038 D-3.4, ADR 0101 D-3.3, so no new `PHYSICS_VERSION`); a tick
is `advance`; a holding power is `powerRequired` at a steady speed. Every rider it moves is in the
hoods on the road's rolling resistance in the one air (`ridingConditions`), at the bot's 75 kg unless
a mass is named. `frontSpeed` is the speed model `planGroupRide` solves with: the front rider with the
leading-rider factor of a wheel `BOT_TACTIC_WHEEL_GAP_METRES` behind.

`group-ride.test.ts` rides #3298's fixtures start to finish on it, with a scripted rider
(`group-ride-testing.ts`), and replaces `advance` with a sentinel to hold the bots to the one tick.

## 5. Determinism is enforced in ESLint, not in the typechecker

`tsconfig.json` narrows `lib` to `ES2024` and empties `types`, so `window`, `process`, `fetch` and
`indexedDB` are compile errors here, exactly as in `packages/domain`.

⚠️ **`Date` and `Math.random` are not.** Both are ECMAScript built-ins and are inside
`lib: ["ES2024"]` — the same way `DataView` survives the identical narrowing in `packages/sensors`.
No typechecker in this repository can see either of them. They are banned in
[`eslint.config.js`](../../eslint.config.js)'s `packages/physics` block instead, with
`no-restricted-globals` and `no-restricted-properties`.

That matters more here than it would elsewhere. #88 makes determinism and time-step independence
acceptance criteria, and a model that reads a wall clock instead of taking the elapsed time as a
parameter is precisely the frame-rate coupling those criteria exist against — and it is invisible in
a green suite, because the numbers still look like numbers. **Elapsed time arrives as a `Seconds`.**

Both gates were checked together with a probe file, per [docs/agents/lint-boundaries.md §4d](../../docs/agents/lint-boundaries.md), and the
probe is what the paragraph above rests on: `window`, `process`, `fetch`, `indexedDB`, `node:fs` and
`events` each produced *both* a TypeScript error and a lint error; `Date.now()` and `Math.random()`
produced **only** the lint error.

---

## 6. Using it

```ts
import {
  advance,
  airDensityKilogramsPerCubicMetre,
  powerRequired,
  START_OF_RIDE,
  steadyStateSpeedMetresPerSecond,
  withDragArea,
} from '@onyourleft/physics';
import { altitudeMetres, degreesCelsius, gradePercent, kilograms, seconds, watts } from '@onyourleft/domain';

const conditions = {
  totalMass: kilograms(82),
  airDensityKilogramsPerCubicMetre: airDensityKilogramsPerCubicMetre(
    altitudeMetres(0),
    degreesCelsius(15),
  ),
  coefficients: withDragArea(0.264),
};

// The closed question: what does 250 W get me up a 5 % climb?
steadyStateSpeedMetresPerSecond({ powerWatts: 250, grade: gradePercent(5), ...conditions });

// The ride: where am I a second later?
const next = advance(
  START_OF_RIDE,
  { power: watts(250), grade: gradePercent(5), duration: seconds(1) },
  conditions,
);

// The audit: what did that second cost, term by term?
powerRequired({ groundSpeed: next.speed, grade: gradePercent(5), ...conditions });
```

### What is a branded quantity here, and what is a bare number

Inputs are `@onyourleft/domain` quantities wherever that package has a type for them, because the
inputs are where a unit swap happens. Outputs of the force and power terms are **plain signed
numbers**, and that is deliberate rather than an omission: `Watts` is a non-negative magnitude and
the power a descent requires is negative, so a `Watts` return would throw on the first descent.
`advance` returns branded values because its two fields genuinely cannot be negative.

---

## 7. Testing

```bash
pnpm --filter @onyourleft/physics run test
pnpm --filter @onyourleft/physics run typecheck
```

| File | What it holds |
|---|---|
| `martin-1998.test.ts` | The paper. Appendix I worked term by term to 213.3 W within 0.1 W; the Model Application's 255 W at 11 m/s; the Figure 4 gradient fit |
| `terms.test.ts` | Each term alone — anchors against arithmetic from the paper's constants, and identities that a wrong shape fails |
| `air.test.ts` | The ISO 2533 table: 1.225 kg/m³ at sea level, 1.0066 at 2 000 m |
| `simulate.test.ts` | Determinism, the three tick rates, inertia wired in, and the cases that would put a `NaN` into a ride |
| `ride.test.ts` | A whole ride through the public entry point — the package's first consumer |
| `pacer.test.ts` | The bot: the same code path as the rider, the pacing envelope through the physics, a route completed with no rider present, and the driver's clock rules |

**Published worked examples beat round-tripping your own arithmetic**, which is why
`martin-1998.test.ts` exists and why it is first in that list: an implementation that is
self-consistently wrong round-trips perfectly and satisfies every other file here.

⚠️ **This package still ships with no production consumer.** #88 scoped itself to
`packages/physics`, `apps/web` (#51) was running in parallel, and nothing renders a speed from it
yet. `ride.test.ts` and — since #92 — `pacer.test.ts` are the closest things to first consumers:
between them they establish that the exported surface is sufficient to run a ride and to pace a bot
along a route, and neither can establish that the shape suits a screen. #91 and #94 are the issues
that will find out, and #94 is where the bot's gap finally gets drawn.
