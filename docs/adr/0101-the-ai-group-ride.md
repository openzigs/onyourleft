# ADR 0101: The AI group ride — a solo ride in a paceline of synthetic riders that coaches the rotation and never drops the rider

- **Status**: **Accepted, 2026-11-26**, by the owner, 2026-11-26, on its pull request (#3326):
  "Accept all 20". **The owner's four rulings of 2026-11-26** (D-0) were never open. **Q1 to Q20**
  in *What the owner has not decided* are accepted as proposed; each row's status reads accepted.
  The cue sentences and sounds stay drafts for the owner's approval when #3305 and #3306 are built
  (Q16). **Nothing is built by this ADR**: #3298 to #3310 build Phase 1
- **Date**: 2026-11-26
- **Deciders**: **the owner**, whose rulings of 2026-11-26 are quoted in Context. **The author**
  drafted the rest for the owner's approval; a point that rests on an open question says
  *proposed* and names the question
- **Issue**: [#3297](https://github.com/openzigs/onyourleft/issues/3297), Phase 0 of the epic
  [#3296](https://github.com/openzigs/onyourleft/issues/3296), whose sub-issues #3298 to #3310 are
  Phase 1 and #3311 to #3315 are one placeholder each for Phases 2 to 6
- **Number**: **0101**. On 2026-11-26 `main` (`292aa3a0e`) holds no `docs/adr/` file numbered above
  0099. `docs/agents/conventions.md` §7 gave 0100 as the next free number, and that was one claim
  out of date: the open pull request
  [#3261](https://github.com/openzigs/onyourleft/pull/3261) adds an ADR numbered 0100 for #3245.
  0098 is claimed by the open pull request
  [#2966](https://github.com/openzigs/onyourleft/pull/2966). Checked again before writing, as #3297
  asks: no other open pull request adds an ADR file numbered 0095 or above, and no open issue but
  #3297 claims 0101. The next free number is then **0102**
- **Supersedes**: **nothing**, Proposed or Accepted. No earlier ADR's decision is reversed for the
  mode it was written for, so no earlier ADR gains an `## Amendments` entry in this pull request
  (D-8 lists each statement that was checked and why it still holds)
- **Extends, follows and departs from**, by decision number (D-8):
  - **extends** [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md) **D-5** and
    [ADR 0066](0066-the-bot-pacer-and-the-riders-own-ghost-give-a-draft-in-a-solo-ride.md) **D-1**:
    in a group ride the synthetic riders **take** a draft as well as give one;
  - **follows** [ADR 0067](0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) **D-3**
    (one draft model for every rider, the bots included) for a new mode;
  - **departs from** ADR 0067 **D-1.2** (no bot's power moves with the rider's gap) for a ride
    that is not a race, and **is wider than**
    [ADR 0083](0083-the-device-decides-the-ai-pacers-intent-and-the-model-writes-the-line.md)
    **D-1**'s envelope for this mode only. Ruling 3 decides the substance; Q13 asks the owner to
    confirm the reading
- **Relates to**: [ADR 0007](0007-patent-posture.md) D1 and D4,
  [ADR 0009](0009-clean-room-posture.md) R1, [ADR 0013](0013-adr-amendments.md) D-3,
  [ADR 0028](0028-racing-fairness.md) D-7.2,
  [ADR 0030](0030-what-the-app-may-say-about-a-body.md),
  [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) D-6.3 and D-8,
  [ADR 0072](0072-a-model-directs-the-bot-pacer-during-a-ride.md) D-4, D-6 and D-9,
  [ADR 0082](0082-the-ai-pacer-paces-the-terrain-with-the-rider-on-its-wheel.md) D-1,
  [ADR 0088](0088-junction-choice-is-a-discrete-press-that-cannot-reach-the-trainer.md) D-5, and
  spikes [0005](../spikes/0005-live-racing-patent-read.md),
  [0030](../spikes/0030-lap-race-expression-line-and-patent-read.md) and
  [0032](../spikes/0032-energy-budget-pacing-of-lap-race-bots-patent-read.md)

---

## Context

### What the mode is for

A rider who has never sat on a wheel should be able to learn, at home, how a paceline works: hold a
wheel, take a turn on the front at the group's speed, pull off, drift back, get back on. Then go
and do it outdoors. The epic #3296 states the idea in the owner's plain words: the rider picks an
average speed and a route they can already ride, a small group of synthetic riders forms a line
with the rider in it, the group takes turns on the front, the ride says when the rider's turn is
near, when it has come and when it is over, and nobody leaves a rider who falls behind.

### What the owner ruled, quoted so it is not argued again

**Owner rulings, 2026-11-26**, as #3297 and the epic #3296 record them. The maintainer's
[lane note of that day](https://github.com/openzigs/onyourleft/issues/3297#issuecomment-7205067098)
on #3297 says the ADR states them *"as rulings and every other open question as a proposal for the
owner to accept"*. The words below are #3297's.

> 1. **The target speed is a true ride average.** The group speeds up on flats and descents to make
>    the stated average over the whole route. It still holds steadier effort on climbs, and it
>    makes up the time elsewhere. This replaces the research's flat-label recommendation.
> 2. **Instructions are a HUD line plus distinct sounds per cue kind.** No spoken voice in these
>    phases; a spoken coach is a later, unfiled idea.
> 3. **No-drop.** A sweep bot drops back to pace the rider, and the group eases and regroups for as
>    long as needed, with no lower limit. The rider's own physics is never tethered.
> 4. **The patent-risk acceptance is extended to group-ride bots and a waiting group**, on the same
>    footing as the pacer and the bots (no patent limit on bot strategy). Trainer safety still
>    holds: nothing in the mode writes to the trainer, and a `group-ride-cannot-reach-trainer` gate
>    is required.

#3297 adds what ruling 4 covers by name, because three earlier acceptances each stopped short of
it: *"(a) the rider drafting group-ride bots and those bots drafting each other (ADR 0038 D-7, ADR
0066 D-4 and ADR 0067 D-3.8 each accepted drafting risk for one case only); (b) a group that waits
for the rider (accepted for one pacer in ADR 0072 D-9); (c) 'no rule on strategy' for group-ride
bots (ADR 0067 D-0 is scoped to lap-race bots)."*

### Why an ADR, and why before any code

- **A new kind of synthetic rider drafts in a solo ride.** ADR 0066 D-1.1 has the pacer and the
  ghost give a draft and take none. ADR 0067 D-3 has lap-race bots give and take one, in a race. A
  group ride needs bots that give and take one in a ride that is not a race.
- **A group that slows for the rider** is what ADR 0067 D-1.2 keeps out of a race and what ADR 0083
  D-1 bounds at 20 % for one pacer. Ruling 3 has no lower limit.
- **The patent-risk acceptance had to be extended in terms**, and an acceptance is recorded where a
  reader will look for it (ADR 0038 D-7, ADR 0066 D-4, ADR 0067 D-3.8 and ADR 0072 D-9 each did
  the same).
- **Thirteen Phase 1 issues wait on figures and rules** that should be stated once: the climbing
  cap, the floor, the waiting rule, the cue list, what may reach the trainer (nothing).

### What exists today (read at `main` `292aa3a0e`, 2026-11-26)

The mode is mostly a new arrangement of parts that exist. The epic's reuse map lists them; the ones
this ADR's decisions turn on were opened for it:

| Need | What exists |
|---|---|
| The draft model | `packages/physics/src/draft.ts`: a factor per rider from odometer distances only, single file, `DRAFT_REACH_METRES` = 30, `MAXIMUM_DRAFT_DEPTH` = 5 (ADR 0038 D-3) |
| The rider drafting a synthetic rider in a solo ride | `apps/web/src/game/solo-draft.ts` (ADR 0066) |
| Bots that draft each other and the rider | the solo lap race (ADR 0067 D-3) |
| A reserve with room-portable arithmetic | `packages/domain/src/lap-race/wbal.ts` (ADR 0067 D-2, D-5.2) |
| Waiting for the rider by rule | `packages/domain/src/pacer/device-rule.ts` §`pacerRuleDecision` (ADR 0083 D-1) |
| Climbs ahead | `packages/domain/src/route/course-ahead.ts`: 3 % or steeper for 200 m |
| The gradient response | `packages/domain/src/pacer/pacing.ts` §`pacingFactor` |
| Three discrete drawn lanes | `apps/web/src/game/lanes.ts`, 0.4 s a change; a drawing, never physics (ADR 0060 D-6.3) |
| The announcer | `apps/web/src/game/hud/announce.ts`: one sentence per 3 s by rank; a lower one is dropped, not queued. **There is no text-to-speech in the app** |
| Non-speech sound | `apps/web/src/game/audio-cues.ts`: synthesised, behind a port, this project's own design |
| The trainer gates | `draft-cannot-reach-trainer.test.tsx`, `solo-draft-cannot-reach-trainer.test.tsx`, `lap-race/lap-race-cannot-reach-trainer.test.ts` and `model-pacer-wiring.test.tsx` under `apps/web/src/game/`, on the shared `cannot-reach-trainer-testing.ts` |

### What was read, and what was not

**Read for this ADR by its author, 2026-11-26**, in this repository at `292aa3a0e`: the decisions of
the ADRs cited above, in the parts cited; spike 0032 §4.4; spike 0030 §6 and §10; spike 0005's
search notes on drafting; `pacing.ts`; the announcer's rank table and the audio module's header;
issue [#92](https://github.com/openzigs/onyourleft/issues/92) and the body of its pull request
#196; and the epic #3296 with its Phase 1 sub-issues.

**Read by the research pass of 2026-11-26, and not re-read for this ADR.** #3297 names them: club
and federation paceline guides (USA Cycling's club tool kit, BikeWalk NC, Boulder Cycling Club),
coaching articles (TrainerRoad, CTS, GCN), Blocken et al. 2018 on drag in a line of riders (the
paper ADR 0038 D-3 already uses, read first-hand there), and Sigrist et al. 2013 on augmented
feedback in motor learning. **The research summary is not in this repository**, and #3297 records
no address or fetch date for the web pages, so no figure in this ADR is offered as sourced from
them. Every figure the mode adds is marked *proposed* and is a feel parameter to tune in the
harness (#3309) and on the owner's ride.

**Not read at all**: any patent claim, first-hand, by the research or by this author. D-7 says what
each row of its risk note rests on.

### Where the gradient figures come from

The epic's list of unconfirmed points says the pacer's +10 % and −20 % *"happen to match figures
reported for another platform's pace bots; how they were derived here was not checked"*, and asks
this ADR to record the derivation under the clean-room posture (ADR 0009). It was checked:

1. **The two envelope figures and the bot's fixed 75 kg came to this project as a description of
   how another indoor platform's pace bots are documented to behave.** Issue #92 (opened
   2026-09-03) lists them under *"Documented mechanics"* in its Context and puts the envelope in
   its third acceptance criterion. The match is therefore not a coincidence, and #92 never said it
   was.
2. **Everything inside the envelope is this project's own.** `pacing.ts` (first written in #196,
   2026-09-08) ramps in a straight line to +10 % at **8 %** and to −20 % at **−6 %**, holds there,
   and is continuous at zero. Its own comments flag both reference grades as *"a feel parameter,
   not a measured constant"* and say the shape was *"chosen to be the simplest thing that satisfies
   the envelope"*. #196's body says the same.
3. **What was taken is a fact about behaviour, and nothing else.** ADR 0009's *What is not
   protected* names product concepts and methods of operation, and R1's table lists *"the fact
   that a device behaves a certain way, once observed or documented"* among the facts that may be
   taken, against code, tables, fixtures and prose, which may not. A platform's bot is not a
   device; the author reads that row as covering documented behaviour in general. No code, table,
   text, name or sound of that platform is in `pacing.ts` or in this ADR. ⚠️ This is the author's
   reading of ADR 0009, not a legal opinion.
4. **What could not be confirmed.** #92 gives no address and no date for the document its author
   read, so this ADR cannot say which publication stated the figures or that it stated them
   accurately. `pacing.ts` already calls the envelope *"published"* on #92's word alone.
5. **What the group ride adds is its own.** The proposed +5 % climbing cap (Q2) is a new figure
   with no outside source, chosen because the draft is worth less at climbing speed. The −20 %
   downhill floor is the existing one, reused as it stands.

---

## Decision

**How to read this section.** **D-0 is the owner's and is decided.** D-1 to D-9 are the author's
draft and take effect only when the owner accepts this ADR. A sentence that rests on one of the
twenty open questions says *proposed* and names it (Q1 to Q20, in *What the owner has not
decided*). **None of those twenty is decided here.**

### D-0 — The owner's rulings (2026-11-26)

1. **The target speed is a true ride average.** The group speeds up on flats and descents to make
   the stated average over the whole route. It still holds steadier effort on climbs, and it makes
   up the time elsewhere.
2. **Instructions are a HUD line plus distinct sounds per cue kind.** No spoken voice in these
   phases.
3. **No-drop.** A sweep bot drops back to pace the rider, and the group eases and regroups for as
   long as needed, with no lower limit. The rider's own physics is never tethered.
4. **The patent-risk acceptance is extended to group-ride bots and a waiting group**, on the same
   footing as the pacer and the bots. Trainer safety still holds: nothing in the mode writes to the
   trainer, and a `group-ride-cannot-reach-trainer` gate is required.

### D-1 — What a group ride is

1. **A solo ride on any route the rider can already ride**, with a group of synthetic riders in a
   single line and the rider in it. Where the choice lives is *proposed* (Q9).
2. **Rule-based throughout.** Every decision of the group and every sentence the rider is shown is
   written in this repository. **No instance, no model, no network**: the mode works offline, and
   `apps/web/src/privacy/no-network.test.ts` stays green unmodified through Phases 0 to 4
   (CLAUDE.md §1 invariant (a); [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3).
3. **A bot is never a recorded ride** (ADR 0007 D4): a strength, a rule, the course and a seed.
4. **Not a race.** There is no finish order, no ranking and no standing, and nothing is compared
   with another person.
5. **What it is not offered beside** is *proposed*: a workout in ERG (Q7), and a ride with the
   draft switched off (Q8).

### D-2 — The target speed (ruling 1)

1. **The number the rider picks is the group's average speed over the whole route**, shown in the
   rider's display units ([ADR 0020](0020-display-units.md)).
2. **The plan solves once, at the start, from the course only**: the front rider's base power whose
   simulated time over the route equals distance divided by the target speed (#3298). A target the
   bots cannot make on that route is refused with the highest average they can make, never
   approximated.
3. **On climbs the group holds steadier effort.** It starts from `pacingFactor` and caps the uphill
   lift lower than the solo pacer's; it eases before a climb, as ADR 0082 D-1 has the pacer do, and
   is steady over the top. The cap, *proposed* (Q2), is **+5 %** against the pacer's +10 % at +8 %.
4. **So the group rides faster than the stated number on flats and descents**, and that is where
   the time comes back. The front rider keeps pedalling downhill: the floor is the existing −20 %
   (`PACING_FACTOR_FLOOR`), never zero (*proposed*, Q2).
5. **A time ledger corrects drift during the ride** inside a bounded band (#3298 proposes ±5 % of
   base power): planned elapsed time at this odometer against the group's own.
6. **Where rulings 1 and 3 meet**, *proposed* (Q1): time the group spends waiting or regrouping for
   the rider is **not** chased back, because chasing it would drop the rider again. The ride page
   then shows the stated average beside the average actually ridden.
7. **The HUD shows two speeds**: the ride's average target and **the group's speed now**. The cue
   on the front asks the rider to hold the group's speed now, never the average.
8. **None of these numbers is ever a target sent to the trainer** (D-6).

### D-3 — The group and the rotation

1. **One pure, seeded function in `packages/domain`**, stepped once per decision window, holds the
   order of the line, the line's state and one role per rider (#3299). The states and roles are the
   epic's: `forming`, `steady`, `changing`, `latching`, `waiting`, `regrouping`; and `on-front`,
   `second-wheel`, `in-line`, `last-wheel`, `drifting-back`, `latching`, `gapped`, `off-the-back`,
   `off-the-front`, `sitting-in`.
2. **One draft model for every rider, the bots included.** Each rider's factor is ADR 0038 D-3's,
   from odometer distances only, the same call a room and the lap race make (ADR 0067 D-3.1). A
   bot on the front has no shelter and a bot in the line has it, which is what makes a turn on the
   front cost something.
3. **Physics stays single file.** No lateral position enters the draft model or the physics (ADR
   0038 D-3.4), so a rider drawn to one side while drifting back is simply somewhere in the
   odometer order, and there is **no new `physicsVersion`** in Phases 1 to 3. The side a rider is
   drawn on is a drawing (ADR 0060 D-6.3). Echelons are *proposed* for later, behind their own ADR
   and a new `physicsVersion` (Q18).
4. **Size and make-up**, *proposed* (Q3): 3 to 7 bots, default 5, with a spread of strength.
   Stronger bots pull longer and weaker ones shorter, **all at the same speed**. With eight in the
   line the last rider has more riders ahead than `MAXIMUM_DRAFT_DEPTH` counts, and the model
   already holds that.
5. **A bot arriving on the front does not lift**: its speed in its first window on the front is the
   group's speed in the window before.
6. **The rider's pull**, *proposed* (Q4): 30 s by default with a visible countdown, and the rider
   may end it early at any time.
7. **Pulling off**, *proposed* (Q5, Q6): a discrete press toward one fixed side, stated on the
   ride. A rider who does not press and fades is passed by the line anyway; easing alone does not
   count as pulling off. **The rider never has to press anything to stay in the group**: holding a
   wheel and doing nothing else is a valid ride, and a rider may choose to sit in and skip pulls.
8. **The rider off the front**, *proposed* (Q11): the group does not chase. One cue, and the front
   bot holds its pace.
9. **Room portability**, *proposed* (Q15): the Phase 1 modules keep to ADR 0067 D-5.2's arithmetic
   (`+ − × ÷`, comparisons, `Math.min`, `Math.max`, `Math.sqrt`) from the first build.

### D-4 — No-drop (ruling 3)

1. **`gapped`** (off the wheel, inside the 30 m draft reach): the last bot becomes the **sweep**
   and eases to sit just ahead of the rider, so there is a wheel to take. The rest of the line does
   not ease yet.
2. **`off-the-back`** (beyond the reach): the line is `waiting` and **the whole group eases**, by a
   share that grows with the gap. **There is no floor**: the group slows to whatever the rider can
   do.
3. **Over a climb** the group rides its own steadier effort, is `regrouping` over the top until the
   rider is back, and holds a short settle time before the pace resumes.
4. **The rider who stops pedalling**, *proposed* (Q10): the group stops and waits with them, and
   the existing auto-pause governs. It does not roll on.
5. **The rider's physics is never tethered.** The rule changes only what the bots do. No rubber
   band, and no change to the rider's speed to keep them in the group: what the screen shows is
   what the legs did.
6. **How this sits beside the race rule and the pacer's envelope**, *proposed* (Q13): a group ride
   is not a race, so its bots may ease for the rider. That departs from ADR 0067 D-1.2 for a
   non-race and is wider than ADR 0083 D-1's 20 % for this mode only. Neither ADR changes for the
   mode it was written for.

### D-5 — Cues: a HUD line and a sound per kind (ruling 2)

Folding the cue list, the rank and the rate limits into this ADR, and not a second one, is
*proposed* (Q20).

1. **A cue is a kind, chosen by a pure function** in `packages/domain` from the rotation's facts
   (#3302), at most one at a time. The sentence is `apps/web`'s (#3305) and the sound is
   `apps/web`'s (#3306).
2. **Every sentence below is the build's draft, for the owner's approval** (*proposed*, Q16), and
   so is each sound's shape, which the owner judges by ear on a moving ride (#3306). The notes are
   synthesised, as `audio-cues.ts` already does; **no audio file, no recorded voice and no speech
   synthesis** is added.

   | Kind | When | Draft sentence | Draft sound |
   |---|---|---|---|
   | `next-up` | the rider becomes `second-wheel` | *"You are next on the front."* | one short note |
   | `your-pull` | the rider becomes `on-front` | *"Your pull. Hold the group's speed, no faster."* | two notes, rising |
   | `pull-off` | the pull timer ends | *"Pull off now."* | two notes, falling |
   | `ease` | the rider becomes `drifting-back` | *"Ease a little and let the line pass."* | one long low note |
   | `last-wheel` | the last rider is one length from level | *"The last wheel is coming. Slot in behind it."* | three quick notes at one pitch |
   | `back-in-line` | the rider is `in-line` after a pull | *"Back in the line. Recover."* | two slow notes at one pitch |
   | `climb` | 300 m before a climb | *"Climb ahead. The group holds a steady effort and the speed will drop."* | three notes, rising |
   | `regroup` | `regrouping` or `waiting` begins | *"The group is easing until you are back."* | three notes, falling |

   Corrections, said only when the rider is out of a band for a dwell time, and sharing **one**
   sound between them (a short low pair):

   | Kind | When (figures are #3302's, *proposed*) | Draft sentence |
   |---|---|---|
   | `close-gap` | a gap over 2 m for 4 s while `in-line` | *"A gap has opened. Close it smoothly."* |
   | `surging` | on the front and over the group's speed by 2 km/h for 5 s | *"You are above the group's speed. Ease back to it."* |
   | `past-front` | ahead of the front rider when not on a pull, for 3 s | *"You are past the front. Ease and drop back into the line."* |
   | `eased-too-much` | more than 5 m behind the last wheel while `latching` | *"You have drifted past the last wheel. Come back to it smoothly."* |
   | `shorter-pull` | **after** a pull, never during it | *"Next time, try a shorter pull."* |

   `shorter-pull` needs the rider's own recent average. The research did not read how one reaches
   the game during a ride; if nothing on the device provides one, the kind is left out of Phase 1
   and never approximated from a guess (#3302).
3. **A sound is never the only carrier.** Every sounded kind has its sentence, and a rider with
   sounds off loses nothing. No two kinds share a note sequence. The pull countdown has no sound
   and is never announced.
4. **Cues never urge more effort.** No kind tells the rider to push harder and no cue carries a
   power for the rider to reach. A gap is closed *"smoothly"*; in no-drop the group comes back
   instead.
5. **The announcer.** A cue's sentence goes to the HUD line and to the announcer's live region,
   where the rider's own screen reader may speak it. The group ride takes **one new rank, below
   every safety and workout item**: below everything down to the heart-rate hold (rank 5d of
   `announce.ts`'s table as read today) and above the periodic readings (ranks 6 to 8). Its exact
   place among the ride events between them is #3305's. A lower-ranked sentence is dropped, not
   queued, as today. **The announcer already says a climb ahead, at rank 5**, which outranks the
   group's `climb` cue: where both are due in one window the group's sentence is dropped from the
   live region and stays on the HUD line, and #3305 says whether the two should be one sentence.
   A cue's sound plays when the cue is selected and is not held or dropped by that window, the
   rule `audio-cues.ts` already states for the interval sound.
6. **Rate limits** (figures *proposed*, #3302's): at most one correction every 20 s; events are
   exempt, so a limit never delays `pull-off` or `last-wheel`; the same correction is not said more
   than twice in a row, after which it is a quiet mark on the role strip and a count for the
   debrief; nothing is said during a hard effort beyond the cue that started it.
7. **Coaching level**, *proposed* (Q17): one level in Phase 1, every event and corrections on, rate
   limited. Three levels and fading are Phase 2.
8. **What the debrief may say** (#3310): counts and durations only. Pulls taken, time on the front,
   time in the draft, time with the group, corrections counted, and the stated average beside the
   average ridden (Q1). No judgement of the rider's body, no medical wording, no praise for effort
   and no urging to push harder next time. The ride keeps the existing drafted mark, *proposed*
   (Q14).
9. **The words.** Plain cycling words (*"pull"*, *"pull off"*, *"last wheel"*) are ordinary
   vocabulary. No other product's names or wording are used (ADR 0009). *Proposed* (Q12): the group
   has a pace and no leader; no string calls a bot a leader, an instructor or a coach, and nothing
   is called a class.

### D-6 — What does not move: the trainer, and the rest of the safety rules

These restate existing decisions for this mode. A change that makes one false is a change to an
ADR, not a review note.

1. **Nothing in the group ride writes to the trainer.** Not a bot, the rotation, a role, a cue, a
   sound, a draft, a wait or a press. The only writes are those any ride makes: the road's grade at
   the rider's own odometer, through the existing gradient session and its bounds (ADR 0072 D-6.1,
   ADR 0066 D-7).
2. **Pulling on the front adds no resistance.** The rider on the front loses the draft in the
   simulation, so the same watts give less speed. The trainer feels nothing.
3. **No ERG target is ever derived from the group.** *"Hold the group's speed"* is words on a
   screen.
4. **A draft changes when a grade arrives, never what is sent** (ADR 0067 D-3.3).
5. **The pull-off press and the sit-in choice are discrete presses that cannot reach the trainer**,
   each with its own test, in the manner of ADR 0088 D-5.
6. **A new gate, `group-ride-cannot-reach-trainer`** (ruling 4; #3303 creates it, #3308 completes
   it), compares a worst-case group ride write for write with the same ride at the same draft
   factors without the group. The existing gates stay green **unmodified**.
7. **The rider's physics is never tethered** (ruling 3; D-4.5).
8. **Cues never urge more effort** (D-5.4).
9. **No medical wording and no body claims** in any cue or debrief line (ADR 0030; ADR 0072
   D-4.2's list).
10. **No coordinate and no place name** in any cue, HUD line or debrief
    ([ADR 0004](0004-privacy-and-location.md) D; `hud/lap-race-no-place.test.tsx` is the model).
11. **Sensor loss.** With no power reading, cues and sounds stop and the group waits. Silence is the
    answer to *"I do not know"*, as `audio-cues.ts` has it.
12. **No bot's pace reads the rider's heart rate.**
13. **Bots are never a recorded ride** (ADR 0007 D4; D-1.3).
14. **Determinism** (ADR 0067 D-6.2 and D-6.3): seeded, no clock, no `Math.random`, decisions per
    decision window and never per tick.
15. **Licence** (CLAUDE.md §3): rules, rotation, plan and cue selection in `packages/domain` and
    `packages/physics` (`Apache-2.0`, platform-free); the ride-facts field in `packages/store`
    (`Apache-2.0`); wiring, drawing, HUD, sounds and the gate in `apps/web`
    (`AGPL-3.0-or-later`). No new dependency.

### D-7 — The patent-risk acceptance (ruling 4), and the risks found

**This is not a freedom-to-operate opinion** (ADR 0007 D1), and it must not be quoted as one. It is
a risk decision the owner made, and a short note of what was found, not an opinion on any of it.

**What the owner accepted on 2026-11-26**, on the same footing as the pacer and the bots:

1. **The rider drafting group-ride bots, and those bots drafting each other.** ADR 0038 D-7 covers
   live riders in a room, ADR 0066 D-4 the solo pacer and the rider's own ghost, and ADR 0067 D-3.8
   lap-race bots and the rider behind them. Each says it covers its own case and nothing more.
   Those three stay as written; this is a further acceptance beside them.
2. **A group that waits for the rider.** ADR 0072 D-9 accepted it for one pacer.
3. **No rule on strategy for group-ride bots.** ADR 0067 D-0 set the patent-based limit aside for
   lap-race bots only; ruling 4 does the same for group-ride bots.

**Trainer safety is not relaxed by this acceptance, in any part.** Ruling 4 says so in terms, and
D-6 holds every trainer rule as it stood. An acceptance of patent risk is about what a bot may do
on the screen; it has never been, and is not here, permission for anything to reach a trainer
write.

**The risks found.** No claim was read first-hand in the research or for this ADR. Each row says
what it rests on. **No claim text is reproduced here**, and none should be added without ADR 0007
D7's citation and date.

| # | Risk | What it rests on | Bearing on this mode |
|---|---|---|---|
| 1 | **A partner that slows when the user lags**: the *virtual fitness partner* family, US 12,499,637 and US 12,118,684 | Spike 0032 §4.4, which read claim 1 of each first-hand on its own date and charted it against a course-only plan. Not re-read here | A no-drop group that waits is that behaviour: the element spike 0032 found absent from a course-only bot is present in this mode. Accepted for the pacer in ADR 0072 D-9; extended to a group by ruling 4 |
| 2 | **Drafting**, accepted case by case | ADR 0038 D-7, ADR 0066 D-4, ADR 0067 D-3.8; spike 0005 §1.4 found no granted US patent claiming a drafting model in a virtual cycling environment and recorded that as **not established** | Group-ride bots are now covered by ruling 4 |
| 3 | **A leader plus instructions in a room** | ADR 0028 D-7.2 (*"No instructor, and nobody leading a session"*), from spike 0005 | Out of scope until Phase 5, which needs its own ADR. The solo mode has no room, and Q12 keeps its words clear anyway |
| 4 | **A synthesised coach voice with model-written cues**: a pending application | Press summaries only, as ADR 0048 D-13 records. The claims were not read | A rule-written cue with no synthesised voice is further from it. It comes closer if speech or a model-written cue is ever added (Phase 6) |
| 5 | **A competitor whose speed depends on the user's heart rate**: US 6,902,513 | A search excerpt only. Its status was **not checked** | Designed around in any case: no bot's pace reads heart rate (D-6.12) |
| 6 | **Automatic shifting or resistance to keep up with a group**: US 11,986,700 | A search excerpt only | The mode must not shift or set resistance for the rider, which D-6.1 forbids anyway |
| 7 | **A continuous steer** | Spike 0030 §6 and §10, whose reading rests on discrete lanes | Pulling off is a discrete press on discrete lanes (Q5). A continuous or drag-scaled steer needs that spike's reading re-run first |
| 8 | **Not searched** | — | Pending applications for any assignee, and any non-US right |
| 9 | **Expression** | ADR 0009 | Other platforms' names and wording for these features are not used (D-5.9) |

**Nothing was found that claims automated paceline rotation instructions on a trainer platform.**
That is weak evidence: absence in a keyword search is not clearance.

**What the acceptance leaves standing**: no bot replays a recorded ride, from this rider or any
other (ADR 0007 D4); there is no ranking and no comparison against another person; and when
[#1234](https://github.com/openzigs/onyourleft/issues/1234)'s opinion arrives it is read against
this ADR too, and the owner decides again if it says to. #1234 is not a gate for this epic.

### D-8 — Its relation to earlier ADRs, and why none is amended

**No earlier ADR's body is edited, and none gains an `## Amendments` entry here.** ADR 0013 D-3
gives an amendment one job, a statement of fact that has become false. Each statement this mode
comes near was read, and each still holds:

| Statement | Why it still holds |
|---|---|
| ADR 0038 D-5's *"Out"* bullet (no drafting of the bot pacer or any ghost) | Already superseded for the pacer and the ghost by ADR 0066 and for lap-race bots by ADR 0067, with its pointers. It says nothing of a group-ride bot, which did not exist |
| ADR 0066 D-1.1, *"Only the rider takes a draft. The pacer and the ghost give one and never take one"* | Still true of the pacer and the ghost. A group-ride bot is neither |
| ADR 0066 D-1.5, a ride with neither a pacer nor a ghost is unchanged | Still true of every ride that exists. Nothing is built by this ADR, and the build's own pull request says so again if it is no longer true then |
| ADR 0038 D-7, ADR 0066 D-4, ADR 0067 D-3.8 and ADR 0072 D-9, each acceptance's scope | Each is a record of what was accepted on its date, and stays one. Ruling 4 is a further acceptance beside them, as ADR 0066 D-4 said of itself beside ADR 0038 D-7 |
| ADR 0067 D-0 and D-1.2, for lap-race bots | Unchanged for lap-race bots. A group ride is not a lap race |
| ADR 0083 D-1.3, the pacer eases by at most 20 % | Unchanged for the pacer |

**When the owner accepts this ADR**, the accepting commit may add a dated pointer to ADR 0066 and
ADR 0067, as accepting commits have before, if a reader of either would by then be misled. That is
a judgement for that commit, not this one.

### D-9 — Order against other work

1. **#2517 lands first**, *proposed* (Q19). It rewrites the wheel-holding and pack-layout code that
   #3300 and #3304 build on. Phase 0 and the pure rules (#3298, #3299, #3302) do not touch that
   code and need not wait.
2. **#2598 is coordinated with Phases 3 and 4**, which touch the same drawing code.
3. **#2583's ledger** is reused by #3298 if it has merged, and #3298's pull request says so if not.

---

## Consequences

### What this enables

- Thirteen Phase 1 issues can be built against one statement of the speed rule, the no-drop rule,
  the cue list and the trainer rule.
- A rider with no instance, offline, can learn a rotation at home. Nothing found in the research
  coaches one, which is weak evidence that nobody does.
- The patent-risk acceptance for a waiting, drafting group is on record where the next reader will
  look for it.

### What this costs, stated plainly

- **The group rides faster than the number on the screen on every flat and descent**, because
  ruling 1 makes that number a ride average. A rider who picked a speed they can hold on the flat
  has picked a ride that is harder than that on the flat. The HUD's second number, the group's
  speed now, is the honest answer, and the setup should say so in words.
- **The stated average may not be made.** With no lower limit (ruling 3) and waiting time not
  chased back (Q1), a rider who needs the group to wait finishes below the stated average. The ride
  page shows both numbers.
- **One more surface that must not reach the trainer**, and a gate to keep. Every later phase
  inherits it.
- **The risk in D-7 is accepted without counsel**, and row 1 is the nearest of them: the mode has
  the behaviour spike 0032 found absent from the lap-race bots.
- **Twenty answers are owed** before the first Phase 1 issue should merge, and several figures are
  feel parameters that only a ride can settle.
- **A press is not how a rider pulls off outdoors.** The mode teaches the timing and the order of a
  rotation, and it cannot teach the bike handling.

### Constraints this places on other work

| Issue | What binds it |
|---|---|
| #3298 | D-2: a true ride average, the climbing cap and the floor (Q2), waiting time not chased (Q1), an unreachable target refused |
| #3299 | D-3: one seeded function per decision window, no lateral input, no lift on arriving at the front, the rider never has to press |
| #3300 | D-3.2, D-3.3: one draft model and one physics for every rider; builds on #2517 (Q19) |
| #3301 | D-4: the sweep, no floor, the regroup, the rider's physics never tethered |
| #3302 | D-5.1, D-5.4, D-5.6: kinds and facts only, none urging effort, the rate limits |
| #3303 | D-1, D-6.6: no network, the first case of the gate, the drafted mark (Q14), the setup's place (Q9) and what it is not offered beside (Q7, Q8) |
| #3304 | D-3.3: the side a rider is drawn on is a drawing and never an input to the draft |
| #3305 | D-5.2, D-5.5, D-5.9: one sentence per kind, the owner's approval of each (Q16), one new rank |
| #3306 | D-5.2, D-5.3: synthesised, distinct, never the only carrier, silent on sensor loss |
| #3307 | D-3.7, D-6.5: a discrete press (Q5) to one fixed side (Q6) that cannot reach the trainer |
| #3308 | D-6.1 to D-6.6: the gate complete, and the existing gates unmodified |
| #3309 | The feel parameters marked *proposed* are tuned here, and on the owner's ride |
| #3310 | D-5.8: counts and durations only; both averages (Q1) |

### Not decided here

- **Phases 2 to 6.** Drop and soft-drop rides, coaching levels and a walkthrough (#3311); a double
  paceline (#3312); crosswind and echelons, which need their own ADR and a new `physicsVersion`
  (#3313, Q18); humans from a room, which needs ADRs that reopen ADR 0060 D-8, ADR 0067 D-5.1 and
  ADR 0028 D-7.2 (#3314); and a model-written line (#3315).
- **A spoken coach.** Ruling 2 leaves it a later, unfiled idea.
- **Whether a drafted group ride's mark travels in a FIT export**, which ADR 0066 D-5.4 left open
  for every drafted ride.

---

## What the owner has not decided

⚠️ **Twenty questions, each with a proposed answer. Every one is awaiting the owner, and none is
decided by this ADR.** Each proposed answer is the research's recommendation unless it is marked as
the planner's. The owner accepts or changes each on this ADR's pull request, and the answers are
recorded here when the ADR is accepted.

| # | Question | Proposed answer | Where | Status |
|---|---|---|---|---|
| **Q1** | Where rulings 1 and 3 meet: must time lost while the group waits be made up? | **No.** Time spent waiting or regrouping for the rider is not chased back, since chasing would drop the rider again. The ride page shows the stated average beside the average actually ridden. *The planner's proposal, following from rulings 1 and 3* | D-2.6 | Accepted by the owner, 2026-11-26 |
| **Q2** | How much steadier on climbs? | The group's uphill lift is capped lower than the solo pacer's: +5 % against the pacer's +10 % at +8 %. The front rider keeps pedalling downhill (the existing −20 % floor). Feel parameters, tuned in the harness | D-2.3, D-2.4 | Accepted by the owner, 2026-11-26 |
| **Q3** | Group size and make-up? | 3 to 7 bots, default 5 (a line of six with the rider, the size the research reports its sources give for a single paceline). A spread of strength: stronger bots pull longer, weaker shorter, **all at the same speed** | D-3.4 | Accepted by the owner, 2026-11-26 |
| **Q4** | How long is the rider's pull? | 30 s by default with a visible countdown; the rider may end it early at any time | D-3.6 | Accepted by the owner, 2026-11-26 |
| **Q5** | How does the rider pull off? | A discrete press (the lane key, a HUD button or a gamepad button). If the rider does not press and fades, the line comes round anyway. Easing alone does not count as pulling off | D-3.7 | Accepted by the owner, 2026-11-26 |
| **Q6** | Which side? | One fixed side in Phase 1, stated on the ride. Following the wind waits for Phase 4 | D-3.7 | Accepted by the owner, 2026-11-26 |
| **Q7** | Is it offered beside a workout in ERG? | Not in the first build: in ERG the rider cannot freely vary power, so a rotation makes little sense | D-1.5 | Accepted by the owner, 2026-11-26 |
| **Q8** | Is it offered with the draft switched off (#2967)? | No, and the setup says why | D-1.5 | Accepted by the owner, 2026-11-26 |
| **Q9** | Where does it live? | A choice in *Your ride* beside *"Ride against a pacer"*. *The planner's choice; the research offered this or a card in the Games tab and recommended neither* | D-1.1 | Accepted by the owner, 2026-11-26 |
| **Q10** | What does the group do when the rider stops pedalling? | It stops and waits with them, and the existing auto-pause governs. It does not roll on. *Follows ruling 3; the research proposed a bounded wait* | D-4.4 | Accepted by the owner, 2026-11-26 |
| **Q11** | What does the group do when the rider goes off the front? | It does not chase. One cue, and the front bot holds its pace | D-3.8 | Accepted by the owner, 2026-11-26 |
| **Q12** | May anything be called a leader? | No. The group has a pace and no leader. No string calls a bot a leader, an instructor or a coach, and nothing is called a class (ADR 0028 D-7.2 is about rooms, and the solo mode keeps clear of its vocabulary anyway) | D-5.9 | Accepted by the owner, 2026-11-26 |
| **Q13** | Does a group ride follow the race rule or the pacer rule on capacity? | The pacer's: a group ride is not a race, so its bots may ease for the rider (a departure from ADR 0067 D-1.2 for a non-race, and a wider envelope than ADR 0083 D-1 for this mode only) | D-4.6 | Accepted by the owner, 2026-11-26 |
| **Q14** | Is a group ride marked as drafted? | Yes, like any solo ride in which the rider sat in a draft (ADR 0066 D-5), with the same effect on *"Your best"* and segments | D-5.8 | Accepted by the owner, 2026-11-26 |
| **Q15** | Are the Phase 1 modules written room-portable? | Yes: they keep to the arithmetic limits of ADR 0067 D-5.2 from the first build, so a room could run the same code in Phase 5. It costs little | D-3.9 | Accepted by the owner, 2026-11-26 |
| **Q16** | Who approves the cue wording? | The owner. The sentences are the build's draft and go to the owner for approval, as every new sentence has | D-5.2 | Accepted by the owner, 2026-11-26 |
| **Q17** | How much coaching in Phase 1? | One level (every event, corrections on, rate limited). Three levels and fading are Phase 2 | D-5.7 | Accepted by the owner, 2026-11-26 |
| **Q18** | When do echelons come? | Later, behind their own ADR and a new `physicsVersion` (ADR 0038 D-3.4) | D-3.3 | Accepted by the owner, 2026-11-26 |
| **Q19** | In what order against #2517 and #2598? | #2517 lands first and the group ride's wheel-holding and drawing build on it; #2598 is coordinated with Phases 3 and 4 | D-9 | Accepted by the owner, 2026-11-26 |
| **Q20** | Are the cue list and rate limits folded into this ADR? | Yes: one ADR, with the cue kinds, the announcer rank (below safety and workout items), the rate limits and what the debrief may say | D-5 | Accepted by the owner, 2026-11-26 |

---

## What would make this ADR wrong

- **The flats are too fast for a learner.** Ruling 1 puts the group above the stated number on
  every flat. If the owner's ride shows a first-time rider cannot hold the wheel there, the answer
  is a different reading of the target, which is the owner's ruling to change and not a tuning
  matter.
- **The group never makes its average for the riders the mode is for.** Then the two numbers on the
  ride page are a standing reminder of a promise not kept, and Q1's answer should be looked at
  again.
- **The cues cannot be told apart by ear on a moving ride**, or a sentence arrives later than the
  second it is needed in. Ruling 2 rests on a sound per kind being enough without a voice.
- **The drawn line and the odometer line disagree enough to confuse.** Odometer gaps are wheel gaps
  and drawn gaps add a bike length a row, so a rider drifting back travels much further on the
  screen than in the physics. The epic records this as an inference; #3304 measures it.
- **#92's figures turn out to have come from something other than a published description** of
  another platform's behaviour. Then *Where the gradient figures come from* is wrong at its first
  step and ADR 0009 R1 has to be read again against the real source.
- **#1234's opinion, or any reading of a claim first-hand, puts the waiting group nearer than D-7
  row 1 says.** The owner decides again.
- **Anyone reads D-7 as clearance.** It is a risk decision and a note of search excerpts and
  earlier spikes, written by an engineer on one day.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-11-27** — **D-3.2's *"Each rider's factor is ADR 0038 D-3's"* is no longer the whole of
  what a bot rides at.** The physics has no brake: a power is at least zero. Down a steep descent a
  sheltered bot that coasts is faster than the front that pedals, and it would roll through the
  wheel ahead. So a group-ride bot that its wheel rule asks for **less than zero watts** pedals
  nothing and **sits up**: it rides at a drag multiplier above its draft factor, by the share of
  the open air's extra drag that the missing watts are, and **never past 1**, so never at more
  drag than riding alone, and never below its factor, so never with more shelter than the model
  offers. The factor itself is still ADR 0038 D-3's, from the one call for every rider, and it is
  what the ride reports for each member; the draft model, its inputs and `physicsVersion` are
  unchanged (D-3.3 holds as written). The rule is the bots' alone: the rider is ridden at the
  model's factor and nothing here changes their speed (D-4.5). Accepted by the owner, 2026-11-27,
  on [#3347](https://github.com/openzigs/onyourleft/pull/3347): *"Decision 1 is accepted."* Built
  in `packages/domain/src/group-ride/step.ts`. (#3300)
- **2026-11-27** — **D-4.1's *"The rest of the line does not ease yet"* and D-4.2's waiting are no
  longer the whole of no-drop, and D-2.6 covers more than waiting.** Built as D-4 states it, a
  line released from a wait rode away at the plan's pace and waited again: a scripted rider at a
  quarter of the group's power spent the ride in a cycle of about a minute and was beyond the
  draft's reach each time. The owner ruled on
  [#3359](https://github.com/openzigs/onyourleft/pull/3359#issuecomment-7228951594): *"after the
  first wait, the group slows to the rider's sustained pace (a memory of what the rider can
  hold), so the rider stays on a wheel. This replaces the repeating ride-away-and-wait cycle …
  The wait and regroup still apply to a one-off gap. The group's plan speed recovers if the
  rider's pace rises."* So:
  1. **The rider's pace is remembered from the first wait or regroup**: what they can hold, as a
     share of the plan's speed, seeded with their speed in that wait. A rider who has stopped
     does not move it.
  2. **From then on the line is asked a 5 % margin over that pace**, never above the plan's
     speed, and **gives the speed back as the rider comes off the wheel**, all of it at 2 s of the
     rider's own speed (and never nearer than 5 m). So after the first wait the line does ease
     for a rider who is merely off the wheel, which D-4.1 said it did not. Before the first wait
     D-4.1 holds as written.
  3. **It recovers for as long as the rider keeps up, at any gap inside the 5 m wheel band.** A
     rider with the line rides the line's own speed, so their speed says nothing of what they can
     hold, and a pace fed on it would feed on itself. So the pace reads whether the rider keeps
     their gap: keeping it, the pace rises by the margin over about 20 s; losing ground, it comes
     down half as fast again; off the wheel, it follows the rider's own speed. The line rides the
     plan again once they hold it.
  4. **A one-off gap still ends in a wait or a regroup** (D-4.2, D-4.3), with no floor in either.
  5. **D-2.6 reaches the paced line too: the eased pace is the rider's ride.** A tick in which the
     line is held or paced is not booked as riding time, nor is one after it until the front is
     back at 98 % of the plan's speed, nor is a rider's own pull under that speed. The ledger is
     then exactly as late when the group rides the plan again as it was before, so a dropped
     rider is never chased by the ledger's 5 % band. The ride page still shows the stated average
     beside the average ridden.

  Every figure is a feel parameter for the harness (#3309) and the owner's ride. The rule is the
  bots' alone: it hands the rider a standing and nothing else, and nothing here changes their
  speed (D-4.5); nothing reaches a trainer (D-6.1). Built in
  `packages/domain/src/group-ride/no-drop.ts` and `step.ts`. (#3301)
- **2026-11-28** — **Accepted by the owner on 2026-11-28. On a loop, D-2.1's *"average speed
  over the whole route"* is the average over each lap, and the group rides until the rider ends
  the ride.** ADR 0101 does not mention loops. As
  first built, the plan covered one pass of the route and clamped the odometer to it, so from a
  loop's second lap the group rode the last cell's speed and the D-2.5 ledger stopped. #3364
  therefore offered no group on a loop. #3369 now has the plan **read at the odometer mod the
  lap's length**, so on every lap the power and speed follow the road as they do on the first.
  **Each lap before the current one adds a whole lap's planned time** (`distance ÷ target`). The
  ledger therefore keeps advancing lap after lap, and D-2.5 and D-2.6 hold as written. A loop's
  number of laps is open-ended, so the plan is still solved once for one lap (D-2.2): the
  target is the group's average over every lap, and so over any whole number of laps. A
  target the group cannot make on one lap is refused just as on a route with a finish. Two
  questions were put to the owner, each with a recommended answer:
  1. **Is "the average over each lap" what D-2.1 means on a loop?** *Recommended: yes.* The
     only other reading is the average over a number of laps that the rider names in advance.
     That needs a laps control that the group ride does not have, and it ends the group at a
     lap count that a free ride on a loop does not have either.
  2. **Should a group on a loop ever end by itself?** *Recommended: no.* It rides until the
     rider ends the ride, like a free ride on a loop. On a route with a finish it still ends at
     the finish.

  The owner accepted both recommended answers on 2026-11-28, on pull request #3403:

  > **Owner ruling (2026-11-28):** on a loop, the group holds the target average **over each
  > lap**, and it **rides until the rider ends the ride**. On a route with a finish it still
  > ends at the finish.

  Nothing here reaches a trainer (D-6.1). Built in `packages/domain/src/group-ride/plan.ts`;
  the `loop` reason is gone from `apps/web/src/game/group-ride/choice.ts`
  §`groupRideUnavailable`. (#3369)
- **2026-11-28** — **Proposed, for the owner: D-3's line is not the only line a group ride
  rides, nor D-3.7's pull the only pull.** #3425 adds a **first-ride walkthrough**: one slow
  rotation, each step said on the cue line *before* the change it names, offered on the setup the
  first time the group ride is switched on on a device, with *Skip*, and from the setup at any
  time after; never forced. Its line is **three bots** with the rider on the last wheel, at
  **85 % of the speed suggested from the rider's own rides** (#3423), or **22 km/h** with none,
  held inside the speeds the plan can make on the route (D-2.2's refusal is never shown for it:
  the speed is brought 1 % inside the most or the least instead). The rider's pull is **15 s**,
  set at the start through `RotationSetup.riderPullMs`, so the rotation's rules are unchanged and
  a line set up without one is exactly the line before (`GROUP_RIDE_CODE_VERSION` is 3). The
  script reads the line after the rules decide and hands nothing back: no step waits for a press,
  and a rider who never presses is brought round by the fade rule and the steps follow. Its seven
  sentences and the one that ends it when the rider sits in are drafts under Q16, in
  `apps/web/src/game/hud/group-ride-hud.ts` §`GROUP_RIDE_WALKTHROUGH_TEXT`; the ordinary cues
  are not shown while it runs, and after it the ride has every cue (#3422's *Learn*). The
  questions, each with a recommendation:
  1. **When is it offered?** *Recommended:* on a device's first group ride, with *Skip*, and from
     the setup at any time; never forced. Skipping or riding it to its end is kept as seen.
  2. **How slow, and how long a pull?** *Recommended:* 85 % of the suggested speed (22 km/h with
     none), three bots, a 15 s pull.
  3. **The seven sentences**, drafts listed in #3425's pull request. *Recommended:* as drafted.
  4. **Does sitting in mark it seen?** *Recommended: no.* Only *Skip* and its end do, so a rider
     who stopped part-way is offered it again next time, with *Skip*.
  5. **The 15 s pull for the rest of the ride.** *Recommended:* keep it for the ride, because it
     is set once at the start; changing it mid-ride would be a rule the line itself changes.
  6. **The speed after it.** *Recommended:* the chosen speed, as the issue asks, once #3424's
     re-plan for the road left is on `main`; until then the ride keeps the walkthrough's speed.

  Nothing here reaches a trainer (D-6.1); `group-ride-cannot-reach-trainer.test.tsx` rides it.
  Built in `packages/domain/src/group-ride/rotation.ts` and
  `apps/web/src/game/group-ride/walkthrough.ts`. (#3425)
- **2026-11-28** — **Accepted by the owner on 2026-11-28. The 2026-11-27 entry's items 1 to 3
  are no longer the whole of how the pace is read for a rider who follows at a distance.**
  Built as that entry states it, a rider who follows more than 5 m behind the wheel slowed the
  group to a standstill once the pace was remembered (#3444): off the wheel the pace followed
  the rider's own speed, which for a rider who keeps their distance is the line's own, and the
  give for the whole of that gap took the rest. So:
  1. **A rider whose gap's two-minute mean is past the 5 m wheel band follows at a distance of
     their own.** Keeping it, the pace moves as it does for a rider on the wheel (item 3):
     it rises by the margin while the line is eased. Losing ground there with a pace that has
     the plan's speed, it comes down as on the wheel and no lower than the plan's. Any other
     gapped rider still has the pace follow their own speed, so a rider who cannot hold the
     line, whose gap grows, still has the group slow to them (ruling 3).
  2. **For that rider, with the plan's pace, the give is for how far they are behind their own
     distance, not for the distance** (item 2), and is never whole nearer than that distance
     again behind it.
  3. **While the line holds, the pace is left as it is**: the held line rides under the rider's
     own speed, so that speed is the line's doing. The first wait or regroup still seeds it
     (item 1), against the plan's speed where the rider is, and a regroup does not seed it for
     a rider keeping a distance of their own.

  Three questions were put to the owner, each with a recommended answer:
  1. **Is 5 m, the wheel band, the line between "on a wheel" and "a distance of their own"?**
     *Recommended: yes*, as `gapped` already draws it there; the harness rode 6 m and 12 m
     followers within 3.3 % of the asked average on all three fixture courses.
  2. **Should a held line leave the pace alone?** *Recommended: yes*; `group-no-drop.test.ts`
     holds every one of its criteria with it.
  3. **Is a rider whose gap wanders out to 15 m and back every two minutes served well enough at
     12.5 % under the asked average on the rolling course?** *Recommended: yes for now*, marked
     at 20 %; before this it stalled there.

  The owner accepted all three recommended answers on 2026-11-28, on pull request #3467:

  > **Owner ruling (2026-11-28):** all three recommended answers are accepted:
  >
  > 1. 5 m, the wheel band, separates 'on a wheel' from 'following at a distance of their own'.
  > 2. A held line leaves the pace alone.
  > 3. A wanderer out to 15 m at up to 12.5 % under the asked average on rollers is acceptable
  >    for now.

  Every figure is a feel parameter for the harness (#3309) and the owner's ride. The rule is
  the bots' alone and changes nothing of the rider's speed (D-4.5); nothing reaches a trainer
  (D-6.1). Built in `packages/domain/src/group-ride/no-drop.ts` and `step.ts`. (#3444)
- **2026-11-28** — **Proposed, for the owner (#3422). D-5.7's Phase 2: three coaching levels and a
  fade, and how *Quiet* keeps D-5.3 true.** Built as a selection over the closed cue lists and a
  scale on the bands, with no new rule: `learn` (every event, corrections on: Phase 1's one level,
  window for window), `remind` (only `pull-off`, `last-wheel`, `your-pull` and `regroup`, with the
  gap, surge and latch bands 1.5 times wider) and `quiet` (`remind`'s events, no correction and no
  mark). In `learn`, after three clean rotations the level becomes `remind` and a new event,
  `coaching-fades`, is said once; a rotation is clean when it held the rider's own pull and no
  correction was selected in it. The fade is never undone in the ride and never goes to `quiet`, and
  a switch (*Fade the coaching*, on by default) turns it off. The ride keeps the level chosen and the
  instant of any fade; a ride kept before reads as `learn` with no fade. Four questions are put to
  the owner, each with the answer built:
  1. **Quiet and D-5.3** (*"a sound is never the only carrier"*): *recommended*, Quiet draws no cue
     line, and the role strip is the visible carrier: its place field is labelled with the rider's
     role, or with a short word for the cue while the cue line would have shown it, changing on the
     frame the cue is offered to the announcer (where #3306 requests its sound). Every cue is still
     offered to the announcer. So D-5.3 holds as written.
  2. **When Learn fades**: *recommended*, after 3 clean rotations, to Remind only, said once; on by
     default, with a switch.
  3. **The default level**: *recommended*, Learn on a device that has kept no group ride, then the
     level last chosen.
  4. **What Remind keeps**: *recommended*, `pull-off`, `last-wheel`, `your-pull` and `regroup`, with
     bands 1.5 times wider; `past-front` has no band to widen and `shorter-pull` is a share of the
     rider's threshold, so both are as in Learn.

  Every new sentence and strip word is a draft for the owner's approval (Q16). Nothing here reaches a
  trainer (D-6.1): `group-ride-cannot-reach-trainer.test.tsx` rides each level and records the same
  writes. Built in `packages/domain/src/group-ride/cues.ts`, `apps/web/src/game/group-ride/choice.ts`
  and `apps/web/src/game/hud/group-ride-hud.ts`. (#3422)
- **2026-11-28** — **D-3.7's and Q6's *"one fixed side"* is no longer the whole of the pull-off
  side, and Q18's echelons are answered.** [ADR 0103](0103-crosswind-and-echelons-no-new-physics-version-now.md),
  accepted by the owner on 2026-11-28 on
  [#3463](https://github.com/openzigs/onyourleft/pull/3463#issuecomment-7248504641), decides in its
  D-7 that the side follows the wind: **to windward at a crosswind component of at least 1 m/s**,
  chosen once per rotation decision window and held for a whole turn, and the fixed side otherwise.
  It waits for the bots to ride the ride's air (#3458), and #3431 builds it; until then the fixed
  side is what a ride does. On Q18, ADR 0103 D-1 answers *not now*: `PHYSICS_VERSION` stays 2, so
  D-3.3 holds as written for Phase 4 too, #3430 is parked, and ADR 0103 D-2 says what reopens it.
  The press is unchanged and still cannot reach the trainer (D-6.5). (#3429)
- **2026-11-29** — **D-3.5's *"a bot arriving on the front does not lift"* no longer holds the new
  front in the shelter of a rider who has pulled off and not eased.** Owner ruling of 2026-11-29 on
  [#3500](https://github.com/openzigs/onyourleft/issues/3500): *the new front comes past anyway*.
  The rider presses, then keeps their power. If they are still aside and ahead of the last wheel
  10 s into the change (`ROTATION_RIDER_GRACE_MS`), the new front rides the rotation's catch-up
  margin (`ROTATION_CATCH_UP_SHARE`, 12 %) and leads the line past them. A rider who rides more than
  that margin above the line's speed cannot be passed, so the change is bounded in time instead:
  30 s after it began (`ROTATION_RIDER_CHANGE_MOST_MS`) a rider still aside is counted off the front
  and takes the last seat, the new front stays on it, and the line is steady again, at any power
  the rider rides. A rider who eases as asked is behind the line long before that, so the line holds its speed for them as
  D-3.5 says. The `ease` cue is said again every 6 s (`CUE_EASE_REPEAT_MS`) while the rider is
  still drifting back, at the one level that says it (Learn). The rider's physics is never touched
  (D-4.5), and nothing reaches a trainer (D-6.1). (#3500)
- **2026-11-29** — **D-3.7's *"A rider who does not press and fades is passed by the line anyway"*
  is no longer the only way round for a rider who stays on the front.** Owner ruling of 2026-11-29 on
  [#3499](https://github.com/openzigs/onyourleft/issues/3499): *the next rider comes through*. About
  15 s (`ROTATION_RIDER_THROUGH_MS`) after the second ask, a rider still on the front who has
  neither pressed nor faded is passed by the member on their wheel. That member takes the front and
  a pull of its own, and the rider drops in on the seat behind it, where the road has them, not at
  the back. A bend or a climb holds this, as it holds every change. The new event cue
  `coming-through` is said at every coaching level, and its sentence, *"The next rider is coming
  through. Drop in behind them."* (Quiet: *"Coming through"*), was approved by the owner on
  2026-11-29 (Q16). Beside it, **D-3.8's *"the group does not chase"* covers a rider who surges on
  their own pull**: after 5 s more than 2 km/h over the group's speed
  (`ROTATION_FRONT_FOLLOW_MPS`), the bot on their wheel holds the group's speed, so the line holds
  the plan and the rider gaps off the front. The rider's physics is never touched (D-4.5), the draft
  model is unchanged (D-3.2, D-3.3), and nothing reaches a trainer (D-6.1). (#3499)
- **2026-11-30** — **Accepted by the owner on 2026-11-30 (#3443). The 2026-11-29 entry's *"A bend
  or a climb holds this, as it holds every change"* no longer covers the asks.** The owner's
  ruling: on a climb, a rider whose pull's time is up is **told to pull off, as on the level**
  (the `pull-off` cue); no amendment keeping them on the front is wanted. So the asks (the
  `pull-off` cue and the ask after it) are made on a climb or a bend as on the level. What is
  still held to the crest or the end of the bend is the bots' own changes and the rider's
  coming-through (#3499), as that entry states. Built in
  `packages/domain/src/group-ride/rotation.ts`. (#3443)
- **2026-12-01** — **D-3.8's and Q11's *"the rider off the front"* now means a real break, and a
  rider's seat follows the road.** The owner ruled on
  [#3498](https://github.com/openzigs/onyourleft/issues/3498#issuecomment-7265656191) after the
  tablet ride of 2026-11-29. In that ride a rider was never given the front, and was flipped
  ahead and back dozens of times.
  1. **The seat follows the road.** A rider in a rotating line who rides past the member ahead
     takes that seat. Past the front, they have the front and their pull begins, out of the order
     the line set off in.
  2. **Off the front is a real break.** The rider must be clear of every bot by a bike length and
     the wheel band (2.75 m) for 3 s, 1 m further clear than when first clear, and riding 2 km/h
     faster than the nearest bot. Each break re-seats them at the back once, and they are held
     there until they are behind the line's last bot.
  3. **A bot that pulls off latches onto the last bot of the line that holds together, or onto
     the rider when the rider is that line's last wheel.** It never latches onto a rider who is
     off its back or up the road of it, and never passes them.
  4. **A hand-over completes.** The member who comes through a rider who overstays (#3499) is
     marked as coming past them until it is up the road of them, and their seat does not follow
     the road past it until then. A rider who takes the front by the road while a change finishes
     has their pull timed from that window.

  **Q11 holds again once #3499's dwell is past.** A rider who attacks from inside the line becomes
  the front by the road, and the bot on their wheel follows them by the wheel rule until they have
  surged for #3499's 5 s dwell; then it holds the group's speed. At 420 W, the fastest bot is up to 1.96 m/s over
  the group's speed (37.1 km/h) and back within 0.5 m/s of it by 14.5 s, the rider 158 m clear at
  60 s; without #3499's hold it is up to 3.43 m/s over (42.4 km/h) until 33.5 s. A rider who starts
  clear of the line is still not chased. `group-no-drop.test.ts` holds the line from 20 s on, and
  keeps the chase inside the dwell written red. Every figure is *proposed* for the harness and the owner's ride. Built in `packages/domain/src/group-ride/`
  `no-drop.ts`, `rotation.ts` and `step.ts`, `GROUP_RIDE_CODE_VERSION` 10. The rules' line keeps its odometer
  spacing, so D-3.2's draft inputs are unchanged; spacing it as drawn is #3537. (#3498)

  **Two further owner rulings of 2026-11-30**, recorded on
  [#3538](https://github.com/openzigs/onyourleft/pull/3538):
  - **A steady effort over the group's speed is followed; only a real jump in power is a
    surge.** #3499's no-chase hold now begins only when the rider is over the group's speed by
    the 2 km/h band *and* their power is a fifth or more over their own 30 s average, held for
    #3499's 5 s dwell; past the dwell it holds while they stay over the band. A rider at a steady
    200 W above the group's speed on the flat has the line with them. With no power reading the
    surge is read on speed alone, as #3499 had it. The power is read only for this; the rider's
    physics is not touched (D-4.5) and nothing reaches a trainer (D-6.1). A rider who lifts on
    their own pull, behind whom the line holds the plan, gaps off the front on it and is not on a
    break; one who reached the front already surging rode there on an attack, and a break is timed
    for them as for anyone.
  - **The sweep tows a rider on its wheel back up to the line.** This redefines #3301's sweep
    (D-4.2), which sat at the rider's speed: a rider who sat on its wheel held its speed, the two
    went down together, and the line rode away to the reach. A rider inside the wheel band behind
    the sweep, no slower than it, and within 5 % of the line's speed is taken up to the line 5 %
    over their own speed, never past the wheel of the bot ahead of it, and never while the line
    holds for them. One who drops out of the band ends the tow, and is offered no other for 60 s.

- **2026-12-01** — **D-2.6's and Q1's *"time the group spends waiting or regrouping for the rider
  is not chased back"* now holds only for a rider who has stopped, and D-4's waiting has a
  threshold.** The owner ruled on [#3593](https://github.com/openzigs/onyourleft/issues/3593)
  after the tablet ride of 2026-12-01, in which a group set to 20 mph rode 12 to 16 mph on level
  road at a steady effort and its speed swung by 8 mph within seconds: *"the group speed swings
  too much on flats; they do not seem to be doing the average, or over the average to keep the
  average."* The diagnosis on that issue reproduced it in the harness (#3309) and names four
  causes; this entry records what replaced each.
  1. **The line waits past 15 m, and inside it only eases for a gap that keeps opening.** The
     2026-11-27 entry's item 2 (*"a line paced to the rider gives speed back as the rider comes
     off the wheel"*) is withdrawn: it took a quarter of the line's speed at 5 m off the wheel
     and all of it at 16 m. Now the line waits at once when the rider is more than 15 m (about
     50 ft) behind the wheel. Inside 15 m a steady gap, or one that is closing, is left alone;
     only a gap that has kept opening for 5 s eases the line, and by at most 8 % (a *soft wait*).
     A wait ends once the rider has been back inside the 5 m wheel band for 3 s. D-4.4 is
     unchanged: a rider who stops has a stopped group.
  2. **The pace is a cruise share, cut in steps, and a climb never sets it.** The 2026-11-27
     entry's item 1 (*"the first wait seeds the rider's pace with their speed over the plan's"*)
     is withdrawn for level road: read on a climb it was the rider's power to weight (0.70 in the
     diagnosis's ride), and the line was then asked 15 mph on level road where the same rider
     holds 21 mph in the draft. The cruise share is cut by 4 % at a real loss on level road and
     comes back by 1 % a minute with the line at its pace; a hold that has regrouped over a
     crest cuts nothing. On road steeper than 1.5 % a separate climbing share is still read from
     the rider's own speed, where the draft is worth little.
  3. **The speed asked of the line changes slowly**: by at most 3 % of the plan's speed a second
     down and 2 % a second up, so no hold beginning or ending is a step in the group's speed.
     Not for a rider who stops.
  4. **A wait is made up on level road, within a bound. This reverses D-2.6 and Q1's answer for a
     rider who is riding.** Time the line spends waiting or regrouping for a rider who is riding
     is booked as riding time, so the group is late by it. A late group lifts its front by up to
     18 % of the base power (about +5.5 % of speed: 20.35 to 21.5 mph at a 20 mph target, which
     the weakest rider of the diagnosis, 150 W, held in the draft), whole at 60 s late and in
     proportion under it, **only on road flatter than 1 %, and only while the rider is on a
     wheel at the plan's pace**: it comes on over 20 s and goes within 5 s. **A full stop is
     never made up**, nor is time ridden at a pace cut for the rider. D-2.3's climbing cap
     (+5 %) and D-2.4's floor are unchanged, and nothing brakes a bot on a descent (#3406
     stands). **Only the lift above D-2.5's ±5 % band is gated this way.** Booked wait time also
     makes the group late for D-2.5's own band, which is not gated: on any grade, and from the
     tick a wait releases, that band lifts the front by up to 5 % of base power, as it always has
     for a late group. So a climb is not unchanged after a wait: it is lifted within D-2.3's cap.
     D-5.8's ride page still shows both averages.
  5. **The rider on the front: nothing changes.** The diagnosis proposed a tighter fade (0.3 m/s
     under the group's speed for 2 s, where it is 1.5 km/h for 5 s) and a bot that holds 98 % of
     the speed asked behind a fading rider. **Neither is built.** A bot cannot hold a speed
     behind a slower rider without riding through them, and with the tighter fade the harness
     had a bot through the steady 150 W rider on level road: both against the 2026-12-01 entry
     above (#3498, *"no bot rides through a rider who holds their place"*), which stands where
     the two meet. So the line still rides the speed of a rider on the front for the 5 s of
     their fade.
  6. **Off the front ends when the line has the rider back**: behind its front bot for 5 s, and
     not only behind its last bot. The seat then follows the road, as the entry above has it.

  **Choices the maintainer made inside those rulings**, each a feel parameter for the owner's
  ride. A gap is *opening* when it grows by more than 0.1 m/s. A soft wait also ends once the
  gap has not opened for 10 s, and any other wait once a rider inside 15 m has not closed on
  the line for 5 s, so a rider who keeps a distance of their own (#3444) is not slowed to a
  standstill. A *real loss* is a wait past 15 m for a rider who had been in a seat behind a
  wheel for 10 s, or one that begins within 30 s of the last loss's end; a soft wait is one
  only where it repeats a loss so and has run 10 s, and then cuts no lower than 92 %. So a
  rider who eases for a few seconds once a minute cuts nothing, and a line that has just come past a
  rider, or regrouped for them, cuts nothing. A further two: the rise of the speed asked does
  not bind while the line holds for a rider coming back to it, nor its fall over a crest, where
  a regrouping line stops pedalling at once as it always has (#3421); and the climbing share
  comes back only for a rider within 2 m of the wheel. The bots are sized over the lifted front
  (1.2 × 1.18 of the base power), which also leaves *Faster* room above the starting target.

  **Measured** on the diagnosis's ride (seven bots, a soft drop, 20 mph, one 700 m climb at 4 %
  and its descent, then 14 km level, a rider of 83 kg with their bicycle at a steady 150 W): on
  the level road after the climb the front averaged 20.5 mph where it had averaged 19.4, was
  under 19 mph for 1.5 % of it where it had been for 23 %, and changed by at most 1.7 mph in any
  10 s where it had changed by 4.3; the whole ride averaged 19.4 mph where it had averaged
  18.7, short of the 19.5 the diagnosis aimed at, which it reached only with item 5's fade. `apps/web/tools/group-ride-harness/holds-target.flat.test.ts` holds those numbers.
  Nothing here sets, moves or reads a trainer target (D-6.1), and the rider's physics is not
  touched (D-4.5). Every figure is *proposed* for the harness and the owner's ride. Built in
  `packages/domain/src/group-ride/` `no-drop.ts`, `plan.ts`, `rotation.ts` and `step.ts`,
  `GROUP_RIDE_CODE_VERSION` 11. (#3593)

- **2026-12-01** — **What the rider is told of a wait, and how a line sets off.** After the
  tablet ride of 2026-12-01 on the entry above's build, the owner ruled on
  [#3593](https://github.com/openzigs/onyourleft/issues/3593): *the soft ease is silent*. The
  ride's kept record (a soft drop, seven bots, 22 mph) gave four more findings, recorded here
  with what was built for each.
  1. **A soft wait shows nothing and says nothing (the owner's ruling).** The strip's *Waiting
     for you* and the `regroup` cue are for a real wait only: a regroup over a crest, a rider
     who has stopped, and a wait for a rider who is, or in that hold has been, more than 15 m
     off the wheel. The ease of at most 8 % for a gap that keeps opening inside 15 m is the
     same ease as before and is not shown. A soft wait that passes 15 m is told of from that
     window. The pacing of a wait is unchanged by this item.
  2. **The line sets off with the rider.** On the ride the line was asked the plan's speed for
     the road from the first tick (28.5 mph, the plan's own speed on the descent the route
     began with), the rider was gapped at 2 s and off the back at 8 s, and the line then waited
     down to 8.7 mph. A ride now begins as a stop ends, *setting off*: with the rider within
     1 m of the wheel the line is asked its pace; further off, less in proportion, down to the
     rider's own speed 4 m off the wheel and beyond; and never less than its pace in proportion
     to the time since the set-off began, whole at 30 s. It ends once the rider is within
     0.5 m/s of the line's pace, past 15 m (a wait like any other), or at 30 s. No hold that
     ran in a set-off cuts the cruise share, and a set-off is not booked as riding time, as a
     stop is not (the entry above, item 4). Not on a drop ride, and not for a rider aside
     after a pull. *The figures are the maintainer's choice, for the owner's ride.*
  3. **A rider on the front is never asked less than they ride.** A climbing share cut for the
     rider on an earlier climb was applied to the line while the rider was on its front on
     the next rise, riding faster than it: the line was asked 12.9 mph, the rider rode away,
     and was counted off the front. With the rider on the front the line's pace is now at
     least the rider's own speed, and never over the plan's.
  4. **The strip's gap is read to the line, not to the sweep.** The bot that drops back to sit
     with a rider off the wheel is not the line the rider is waited for by, and *Waiting for
     you* beside *gap 3 ft* was the gap to that bot. The gap is now read to the bot no-drop
     measures the rider from.
  5. **Not changed.** The plan's own speed for the road (25 to 28 mph on the ride's descents
     at a 22 mph target, D-2.2's even effort) is not an overshoot of the make-up, which lifts
     the front on level road only. A wait still ends 3 s after the rider is back inside the
     5 m wheel band, which is what the record shows where the line is `waiting` with the rider
     in it. Pausing is [#3621](https://github.com/openzigs/onyourleft/issues/3621)'s.

  **Measured** (seven bots, a soft drop, 22 mph, level road, a rider of the game's default mass
  from rest at a steady 180 W): before, the rider was gapped at 7 s, the line waited from 11 s
  to 36 s with the rider up to 20 m behind it, and the cruise share was cut to 96 %; now, in
  the first 45 s, the line never waits, the rider is never more than 6.2 m off the wheel and
  is first gapped at 37 s, after the set-off, at a pace 180 W does not hold alone, and no
  share is cut. At 240 W the rider is never more than 2.3 m off the wheel; at 120 W, which
  does not reach the pace, the line waits from the set-off's end as the entry above has it.
  `pnpm run group-ride:harness`: 145 of 145 gated marks hold, 9 written red
  (`presses-holds hilly no-pass-through` holds again and is off the list).
  Nothing here sets, moves or reads a trainer target (D-6.1), and the rider's physics is not
  touched (D-4.5). Built in `packages/domain/src/group-ride/` `no-drop.ts`, `cues.ts` and
  `step.ts`, and `apps/web/src/game/group-ride/ride-group.ts`, `GROUP_RIDE_CODE_VERSION` 12.
  (#3593)
- **2026-12-01** — **The speed asked changes smoothly over a change of grade, at a start and
  after the rider's pull; a drop ride leaves with the rider; and a rider carried clear of the
  line made no break.** Eight sample rides were simulated on the entry above's build before the
  owner rode it (seven bots, 22 mph, a rolling road of 2 % and 3 % rollers; steady 180 W and
  200 W, coasting, a weak rider, a turn on the front, an attack, a drop ride, two followers).
  The owner's decision of 2026-12-01 on
  [#3593](https://github.com/openzigs/onyourleft/issues/3593) sent three findings back, with
  these rulings standing: *no braking on descents (#3406), only an ease; climbs ride as the plan
  says; no swing on level road, 2 mph in 10 s at most.* What was built, and the choices made
  inside the rulings (each the maintainer's, for the owner's ride):
  1. **The plan's speed is carried into a slower road.** D-2's plan gives a steady speed for
     each stretch, so the speed asked stepped where the grade did: 26.8 mph to 18.2 mph at the
     foot of a 2 % climb after a 2 % descent. A line held to that sat up, and lost 8 mph in
     9 s. Now the speed asked falls as a rider in the wind at the plan's power loses it to the
     road, by 1 % of the plan's speed a second at least, until it is the plan's steady speed.
     Only a fall is carried: over a crest the plan's speed is asked at once as before, since a
     front under the speed asked rides the plan's power and nothing sits up. Where a pace cut
     for the rider comes in on the same road, the two falls do not add outside a hold: the
     greater is the fall. A climb's own speed is unchanged.
  2. **A rider carried clear of the line made no break** (the 2026-12-01 entry on D-3.8 and
     Q11, above, narrowed). On the sample rides a rider at a fixed power read *Ahead*, and was
     told they were past the front, three ways: rolling past a line that had braked to a
     climb's speed at its foot, passing a line that was still getting back up to its pace
     over a crest, and rolling off its front down a descent in its shelter. None is a break.
     With a power reading, a break is ridden at a lift in the rider's power: a jump of a
     fifth over their own recent average, as the rotation already reads a surge, or a power a
     fifth over what the plan has the front ride there. A rider clear of the line who has
     made no lift since they were clear, nor in the 10 s before, was carried there. With no
     reading, one who in every window since they were clear has been under the line's pace
     or losing more than 0.05 m/s a second. A rider carried clear is the line's front, and
     takes it by the road; a real break is timed and counted as before.
  3. **The front after the rider's pull stays near the speed asked** (the 2026-11-29 entry on
     D-3.5 and the come-past of #3500, changed). A rider whose pull sagged left the line under
     its pace; the new front rode only the plan's power, did not pass them in their 10 s
     grace, and then came past at up to 12 % over the speed asked: 23.8 mph against 22.6 for 7
     to 10 s after every pull of a 200 W rider. Now, with the rider aside, a front under the
     speed asked rides up to it, gaining 0.08 m/s a second at most (under 2 mph in 10 s) and
     never over it; and it comes past a rider who has not eased at **2 %** over the speed
     asked. **The cost, for the owner's ride:** 2 % does not pass a rider who holds the
     line's speed in its shelter, and no margin under the target and 5.5 % does. Such a rider,
     within 3 % of the front's speed 5 s after their grace, is counted off then (15 s into
     the change, where it was 30 s) and seated by the road, which is usually the front again.
     A rider who eases as they are asked is passed in seconds, as before.
  4. **A set-off's ease is bounded.** The speed asked of a line setting off moved at once
     with the rider's gap. It falls now by 2.5 m/s a second at most toward what keeps the
     line on the rider, measured from the speed the front is riding where the line is asked
     more than that. A rise is still asked at once: a front under the speed asked rides the
     plan's power and gains no faster than that gives it, and the rotation reads the speed
     asked once a window, so a rise let in a little a tick reached the bots a window late
     and the rider rode through the line. A rider who stops still has the line at their
     speed at once, and the tick the hold a stop began ends, the line is asked its pace
     again.
  5. **A drop ride leaves with the rider** (D-4's drop ride, #3420, changed). It left at its
     whole pace from the first tick, and a rider at 180 W was dropped in 32 s. It sets off
     now as a no-drop line does, from the ride's start only, stands with a rider who has not
     started, and that set-off is not booked. Its rules are the ride's from the window the
     set-off ends: a later stop is not waited for.
  6. **A climbing share already read also goes**, at the 1 % a minute it comes back, for a
     rider gapped on the climb with no hold. With item 1 a rider who cannot hold the line
     into a climb is waited for at its foot, while the hill is still taking their speed, so
     the share read there is a little over what they hold.
  **Measured** (`apps/web/tools/group-ride-harness/sample-rides.rolling.test.ts`, the same
  rides as committed cases): at 180 W and 200 W the rider is never *Ahead* and never told they
  are past the front (19 s and 73 s before); the front's most on level road is 23.0 mph at
  200 W (23.9); the most the front changes in 10 s on any road is 6.9 mph and 7.0 mph (9.4 and
  9.3), what a 3 % climb takes from a rider at the plan's power; the attack is still counted
  from its first seconds; and on a drop ride the rider is on a wheel at 30 s (43 m behind).
  **Harness:** five marks are written red in `marks.ts` with their reasons, the 150 W and
  180 W riders' long turn over a climb and the 150 W rider's one flip on the rolling course,
  and a bot past the rider who presses and holds the group's speed aside on the hilly and
  rolling courses, which item 3's cost brings; one comes off (the screen rider's flips on the
  hilly course). Nothing here sets, moves or reads a trainer target (D-6.1), and the rider's
  physics is not touched (D-4.5). Built in `packages/domain/src/group-ride/` `step.ts`,
  `no-drop.ts` and `rotation.ts`, `GROUP_RIDE_CODE_VERSION` 13. (#3593)
- **2026-12-01** — **The entry above, bounded by its review.** The review of the entry above's
  build found two of its rules without a bound, and they are bounded here before any ride is
  kept under version 13, so the version is unchanged. Each narrows the entry above; nothing
  else in it is changed.
  1. **Item 5, a drop ride's set-off: a stop after the rider has ridden is not stood with.** As
     built, any stop inside the set-off's 30 s began it again, so a rider who rode for five
     seconds and then stopped had the line stand with them for as long as they stood, unbooked.
     The set-off is begun again only for a rider who has **not yet ridden in it**. Once they
     have, a stop ends it, the line rides its plan, and riding again begins no other.
  2. **Item 2, a rider carried clear: only so far, and a lift is one that is held.** As built,
     with a power reading a rider who made no lift was carried clear without limit: at a steady
     power the line could not match, at a power raised too slowly to be a lift, or as a light
     rider on a climb (the plan's power is a 75 kg bot's), they rode 180 m up the road and
     were still its front. A rider is carried clear only while they are **no more than 15 m
     further clear than when they were first clear**, with a reading or without one; the
     sample rides' riders were carried 7 to 10 m and came back. Past it the break is timed and
     counted as before. And a lift is a reading over the mark in **two decision windows
     running**, so that one high reading from a power meter is none.
  3. **Item 6, the climbing share for a gapped rider: a floor.** It goes no lower than 8 %, a
     soft wait's ease, under the rider's own speed over the plan's where they are: under
     their speed so that they come back, and by no more than that.
  The come-past at 2 % and its count-off at 15 s (item 3's cost) are as the entry above has
  them, waiting for the owner's ruling; the bot that rides through a rider counted off while
  still up the road is [#3629](https://github.com/openzigs/onyourleft/issues/3629). Built in
  `packages/domain/src/group-ride/no-drop.ts`, `GROUP_RIDE_CODE_VERSION` 13. (#3593)
- **2026-12-02** — **D-3.3's *"where they are drawn is a drawing only"* holds, and the drawing
  now follows the rules through a change of the rider's place; and D-5's cues tell the rider
  where to be.** The owner's ruling of 2026-12-01 (*"if I am supposed to be in a different
  position than I am, it should say"*) and tablet ride of 2026-12-02: three times the rider was
  told *Your pull* with three or four riders drawn ahead of them, the strip read *In line 4 of
  8* and *5 of 8*, and Draft read 1 % for the whole pull.
  **The cause.** The rules place the line a wheel gap a rider along the road (0.65 m of
  odometer each, D-3.2), and the screen draws it a bicycle and a wheel gap a rider (2.4 m). The
  rider's seat follows the road (the entry of 2026-11-30), so a steady effort a little over the
  wheel's need gained a seat for every 0.65 m and had the front by the rules, in the wind, in
  some 40 s. The drawing owed them a bike length for each seat, and in the line's lane nothing
  can be drawn through the rider: the bots they had passed stayed drawn ahead for the whole of
  the pull. The draft was the road's, as D-3.2 has it; the picture was not.
  **What is changed, none of it a rule of the line:**
  1. **The rider is drawn out of the line's lane while the line is drawn past them**, one lane
     to the right, the side nobody pulls off to, and back across once the line has drawn them a
     bike length of room, as a rider who has pulled off comes back. The line is drawn back a
     row at 1.2 m/s, so it moves as one, and a pass the rules have seated is drawn at once. A
     drawing only, as D-3.3 has it: nothing reads it back.
  2. **Three cues say where to be** (D-5.2's list grows by three; sentences for the owner's
     approval, Q16). `move-up` and `drop-back`, corrections, for a rider on a wheel whose
     place on the road has not been their seat for 3 s, at most once for a seat and under
     every limit a correction has; and `hold-place`, an event, once for a pull-off whose bot
     has stayed beside the rider, or beside the wheel ahead of them, for 3 s. In their seat,
     and inside the 3 s, nothing is said. No cue carries a number (D-5.4), so the seat itself
     is on the strip.
  3. **The strip reads the rider's seat where it is not the place shown**: *Your place 4 of 8*
     under *In line 5 of 8*, in place of the gap or the pull's countdown, and the back of the
     line for a rider who has pulled off. The place is still the road's as it is drawn (#3501).
  **The maintainer's choices, for the owner to rule on:** the side (right); that the rider's
  lane moves without a key, as it does when they pull off; that `move-up` is never said on the
  front, where the line comes past a rider who fades or has been asked to pull off; and the
  three sentences.
  **What is not changed, and is still wrong:** how fast the rules let a rider move through the
  line. A rider still gains a seat for every 0.65 m, 3.7 times faster than a line of real
  length allows; the picture now shows it as it happens. Riding the line at its real length,
  or leaving a rider no free shelter inside the wheel gap, is a change to D-3.2 and to the
  entry of 2026-11-30 and is the owner's to rule on:
  [#3633](https://github.com/openzigs/onyourleft/issues/3633).
  **Measured** (`apps/web/tools/group-ride-harness/sample-rides.rolling.test.ts`): at a steady
  180 W and 200 W the strip showed the pull with riders of the line drawn ahead for 53 s and
  55 s in one spell; now for 3 s at most. **A harness gate went red with it**, and is
  written red in `marks.ts`: `never-ahead` for the rider who steers by the screen, on the
  rolling course, 149 s off the front where it was 0. That rider comes back to a waiting line
  faster than it rides. The picture had kept the bots they had passed drawn ahead, so they
  braked behind a wheel the rules did not have there, and rode the course off the back
  (cohesion 0.066, 3 952 s beyond the reach, one pull). Drawn as the rules have it they are
  with the line (cohesion 0.601, five pulls), take its front, and ride off it as that rider
  does on the hilly course ([#3543](https://github.com/openzigs/onyourleft/issues/3543)). Nothing here sets, moves or reads a trainer target
  (D-6.1), no bot rides differently, and the rider's physics is not touched (D-4.5). Built in
  `apps/web/src/game/group-ride/ride-group.ts`, `apps/web/src/game/lap-race/pack-layout.ts`
  and `packages/domain/src/group-ride/cues.ts`, `GROUP_RIDE_CODE_VERSION` 14. (#3622)
- **2026-12-02** — **D-4.4's and D-6.11's *"the group waits"* is no longer what a paused ride
  does: pausing the ride freezes the whole group.** The owner's ruling of 2026-12-01, from a
  tablet ride: *pausing the ride freezes the whole group ride, the bots included; nothing
  moves until the rider resumes.* D-4.4 and D-6.11 had the caller say the rider has stopped
  while the recording under the ride is paused or the power reading is not live, and the line
  then waited, at a speed with no lower limit. A rider who paused saw the others ride on,
  slow and wait as if the ride was still going.
  1. **A paused ride is not stepped.** While the recording under the ride is paused, by the
     rider or by the recorder's auto-pause, the group's clock, every bot's place and speed, the
     rotation's timers (the pull, the dwells), the cue selector's clock and limits, the
     ledger and the plan's place in it, and the log all stand still. Nothing is said and
     nothing is booked for the time.
  2. **On resume it carries on from the tick it stopped at**, with no catch-up and no wait:
     a ride paused for a minute is, tick for tick, the ride that was not paused. Only where
     the rider is has moved, if they rolled on while it was paused, and the line reads them
     from there.
  3. **A power reading that is not live, with the ride not paused, is as it was**: the caller
     says the rider has stopped, the line waits, and no cue is selected (D-6.11). That is now
     all the caller says it for.
  4. **The drawing**: a paused group is drawn standing, each bot where the last tick left it.
  5. **The rider has no draft from a paused group** (the review of the build): a group that
     stands shelters nobody who is still rolling.
  **The maintainer's choices, for the owner to rule on.** (a) The pause is the recording's,
  as D-4.4 read it: the rider's own pause and the recorder's auto-pause alike. (b) A cue on
  the line when the ride is paused stays there through it, its shown time being the group's
  clock. (c) The rules still take the word that a rider has stopped with a live reading (a
  wait the rider is told of, the entry of 2026-12-01); the game no longer says it, so in
  the game a line that waits and says so is one whose rider is more than 15 m off the wheel,
  or a regroup over a crest.
  Nothing here sets, moves or reads a trainer target (D-6.1), and the rider's physics is not
  touched (D-4.5). Built in `apps/web/src/game/group-ride/ride-group.ts`
  (`GroupRideSessionStep.paused`) and `GameView.tsx`, `GROUP_RIDE_CODE_VERSION` 15. (#3621)
- **2026-12-02** — **The entry of 2026-12-01 on what the rider is told of a wait, narrowed: the
  line is *waiting for you* only while the rider is off the back.** The owner's tablet ride of
  2026-12-02, on a no-drop ride: the *Group* field read *Waiting for you* with the rider on the
  wheel, a gap of two feet, "In line 6 of 8". *"I understand that the group is waiting on me
  and will slow if I do not show the correct power to hold the speed. It is confusing
  though."* A hold outlasts the rider's return: a wait until they have sat inside the 1 m
  wheel band for 3 s or have stopped closing for 5 s, and a regroup for 10 s after they are
  inside the reach. Through that the strip said the line was waiting for a rider who was
  on it.
  1. ***Waiting for you*, on the strip, only while the line is waiting for the rider**: a hold
     they are told of, with them `gapped`, `off-the-back` or `dropped`, or stopped. A rider who
     has stopped is waited for wherever they are in the line, as the entry of 2026-12-01 has
     it. Once the strip has said it, it says it until the rider is inside 3.5 m of the wheel
     or the hold ends, so a rider who sits at the edge of the 5 m band does not read the one
     and then the other every second (the review of the build).
  2. **With the line, on a wheel or on its front, while it is still held for them: *Riding at
     your pace***, under the group's speed, in place of the average chosen. The speed is
     shown, as it is whenever the line rides.
  3. **The cue already follows this, and is not changed**: *The group is waiting for you* is
     said once, in the window a hold the rider is told of begins, and every such hold begins
     with the rider off the wheel behind the line (past 15 m, or `gapped` or `off-the-back`
     over a crest) or stopped. It was the strip that went on saying it. A rider back on the
     wheel and off it again while the line still holds is not told a second time; the strip
     says it again, which is silent.
  **The maintainer's choices, for the owner to rule on:** the words *Riding at your pace* (the
  issue's own suggestion); that the rider's 5 m band and not the 1 m wheel band is "on the
  wheel" here, as it is for the rider's role; and that a stopped rider on the wheel still
  reads *Waiting for you*.
  No rule of the line is changed: when it holds, how fast, and when the hold ends are as they
  were. Nothing here sets, moves or reads a trainer target (D-6.1). Built in
  `packages/domain/src/group-ride/no-drop.ts` (`noDropWaitingForRider`, `noDropPacedToRider`)
  and `apps/web/src/game/` `group-ride/ride-group.ts` and `hud/group-ride-hud.ts`. What a ride
  keeps is unchanged, so `GROUP_RIDE_CODE_VERSION` is not raised for it. (#3632)
- **2026-12-03** — **A paused ride holds the rider too: item 2 of the entry of 2026-12-02 is
  narrowed.** From the owner's tablet ride of 2026-12-03 on that entry's build: paused with
  the HUD's *Pause* at seat 5 of 8, three feet off the wheel, and resumed thirty seconds
  later first on the road with the whole line behind and no draft. The group had been held
  and the rider had not. The HUD's *Pause* stops the game's loop, and the first frame after
  *Resume* owed the rider's simulation the whole pause: it rode up to ten seconds of it at
  the rider's power in that one frame (its bound on a stall), while the group was still
  held, because the recording under the ride resumes some frames after the press. The same
  was owed at an auto-pause, more slowly: the rider's simulation went on coasting through a
  line that stood.
  1. **While a group ride is paused the rider stands with the group.** The rider's
     simulation runs no step while the recording under the ride is paused, by the rider or
     by the recorder's auto-pause: their place on the road and their speed are held. So
     item 2's *"only where the rider is has moved, if they rolled on while it was paused"*
     no longer happens in the game; the session still reads the rider it is handed.
  2. **None of the HUD's *Pause* is ridden on a group ride.** At *Resume* the time the loop
     was stopped is passed with nobody riding it, and the first frame rides one frame, from
     the speed the rider had. On a ride with no recording under it too.
  3. **The ride's own clock is the wall clock still**: it counts the pause, as on every
     ride. The group's clock does not, as on 2026-12-02.
  **The maintainer's choices, for the owner to rule on.** (a) Every ride with no group
  resumes as it did: its first frame after *Resume* still rides up to ten seconds of the
  pause at once, the bot or the race beside it riding the same. Whether that should go the
  same way is the owner's. (b) A group ride begun over a recording that is already paused
  (a recovered ride, or one paused on the Ride screen) stands still, rider and group, until
  that recording is resumed on the Ride screen, and nothing on the game's screen says why.
  Before this entry the group alone stood for the whole ride. A notice needs wording.
  D-4.5 holds as it is worded: the group reads the rider and writes nothing of theirs; it is
  the game that does not step them. Nothing here sets, moves or reads a trainer target
  (D-6.1): the grade sent is the grade of the road where the rider stands. Built in
  `apps/web/src/game/simulation.ts` (`skipTo`) and `GameView.tsx`; no rule of the line is
  changed, so `GROUP_RIDE_CODE_VERSION` stays 15. (#3621)
- **2026-12-03** — **A group ride standing under the rider's own pause says so, and offers the
  resume.** The owner's ruling of 2026-12-03 on choice (b) of the entry above: *a group ride
  started over an already-paused recording shows a notice, with a Resume control, following
  the room ride's recording-paused notice; it is not shown during an auto-pause, which
  pedalling clears.*
  1. **Which pause.** The rider's own: one they made with *Pause* on the Ride screen before
     the game, which only a resume ends. The recorder's automatic pause is not said: the
     rider's pedalling ends it. A recovered ride comes back under an automatic pause, so it
     too sets off at the first pedal stroke and is not said.
  2. **What is shown.** On the HUD's notices, *Ride paused: Resume it to set off.*, and under
     it a button, *Resume ride*, at the ride's control size. Said once through the HUD's one
     live region as it appears. Pressing it resumes the recording, as the Ride screen's
     *Resume* does: it is the rider's own press, so #516 (a pause is never resumed for the
     rider) holds.
  3. **When it is not shown.** While the HUD's own *Pause* holds the ride, whose *Resume* is in
     view; through the frames a resume pressed in the game takes to answer; and on a ride
     with no group, which is not held by a paused recording.
  4. **The speed shown** (the re-review's finding): while the rider stands with a held group
     the HUD reads no speed. The simulation keeps the speed they had and rides on from it.
  **Draft wording, for the owner:** the three strings in item 2
  (`hud/group-ride-hud.ts` §`GROUP_RIDE_PAUSED_TEXT`). Solo rides after *Pause* and *Resume*
  (choice (a) above) are the owner's separate issue and are not changed here. Nothing here
  sets, moves or reads a trainer target (D-6.1). Built in `GameView.tsx`,
  `game/trainer-port.ts` (`recordingPausedByRider`) and `ride/controller.ts`
  (`pausedByRider`). (#3621)
- **2026-12-03** — **D-3.5's rider's pull has a length the rider sets while they ride, and
  D-3.7's inputs grow by one.** *Proposed, for the owner's ruling on the five questions below.*
  The owner's request on the tablet ride of 2026-12-02: *"should be able to dynamically set
  pull length while riding"*. Until now the rider's pull was 30 s (15 s on the first ride), the
  pull-off was asked for at it and once more 10 s later, and the next rider came through 15 s
  after that; the rider could only end a pull (*Pull off left*) or take none (*Sit in*).
  **What is changed:**
  1. **The rider's pull is as long as they choose, from 10 s to 2 min in steps of 10 s.** Two
     buttons on the ride screen, either side of the length now (*Pull length 30 s*), under
     *Sit in*: *Shorter pull* and *Longer pull*, each the ride-time 48 px, reached by the tab
     order, and unavailable (and saying so) at its end of the range. A pad steps it too: the
     D-pad's up and the right shoulder longer, its down and the left shoulder shorter, and the
     Android shell's numbered buttons 6 and 5. Under the touch lock a tap is refused, as a tap
     on *Pause* is, and a pad still steps it.
  2. **It takes effect on the pull running.** On the front, the pull's end moves: the strip's
     countdown, the pull-off ask, its one repeat and the next rider coming through are all
     measured from the new end. A longer pull whose new end is still to come is asked for
     afresh there, whatever was asked at the old end. A shorter one whose new end is already
     past ends now: it is asked for at once, and the 10 s and the 15 s are counted from then,
     so a rider is never brought round the second they shorten it. Where the pull is over
     already and its asks are under way, nothing moves. Off the front, it is the length of
     the rider's next pull.
  3. **No bot's pull is changed** (D-3.4): a bot's is drawn when it reaches the front, from its
     own strength, its reserve and the line's seed.
  4. **The new length is said**, *Pull length 40 seconds.*, through the HUD's one live region at
     the cue's rank (D-5.5): several presses inside the announcer's window are one sentence,
     the length they ended on, and a cue selected after it is said in its place. It is the
     rider's own choice read
     back, not a cue: it is not on the cue line and has no sound. D-5.4's "no cue carries a
     number" is about a figure for the rider to reach, and is kept.
  5. **The ride keeps each change** with its ride time and its length
     (`GroupRideFact.presses`, `pull-length`), so a replay hands the line the lengths it was
     ridden with. `GROUP_RIDE_CODE_VERSION` is 16 (15 is #3635's): a ride on which no length
     is changed is ridden as under 14.
  It reaches no trainer (D-6.5): a press is an input to the rotation and to nothing else, and
  `group-ride-cannot-reach-trainer.test.tsx` presses it through a ride and holds every write
  to the same ride's without a group.
  **For the owner to rule on:**
  1. **On a phone the control is not drawn.** A third row under *Pull off left* and *Sit in*
     does not fit: measured, the actions panel ran 24 px below an 844×390 stage and 31 px
     or more below 736×360, losing both of the control's own buttons, and stood over the rider at
     360×800 and 360×752; and beside the pair there is no room in a panel 256 px wide. The
     trainer line already gave way there to the pair (#3496). On a phone a pad still steps
     the length; a rider with no pad rides at 30 s, as before. On the tablet it is drawn.
     **Recommended:** accept it for now, and take question 2.
  2. **A default in the setup is not built.** The issue has it as optional. It is what would
     give a phone's rider the choice by touch, before the ride, and spare every rider the same
     presses each ride. **Recommended:** a follow-up issue: a *Your pull* stepper beside the
     group's size, kept on the device with the rest of the choice.
  3. **The range and the step**, 10 s to 2 min by 10 s, the issue's own example.
     **Recommended:** as built.
  4. **The pad's buttons**, above. None is read by anything else on a group ride.
     **Recommended:** as built, until the owner has ridden with a pad.
  5. **The wording:** *Pull length*, *Shorter pull*, *Longer pull*, *30 s*, and *Pull length 40
     seconds.* **Recommended:** as built.
  Built in `packages/domain/src/group-ride/rotation.ts` (`RotationView.riderPullMs`),
  `apps/web/src/game/group-ride/rider-input.ts` and `ride-group.ts`, and
  `apps/web/src/game/hud/GroupRideControls.tsx`. (#3631)
- **2026-12-03** — **D-3.6's strip says how far off the rider's turn on the front is, and D-5's
  cues say when the line has moved up and when the turn is about to begin.** *Proposed, for the
  owner's ruling on the three questions below.* The owner's tablet ride of 2026-12-03, with the
  entry above installed: *"How do I know where I am supposed to be in line. I can see where I
  am but I don't know when I should be moving up."* In a rotating line the rider holds the
  wheel ahead and the line moves up under them each time the front pulls off, so *In line N of
  8* counts down by itself; nothing said when their turn was coming.
  **What is added, none of it a rule of the line:**
  1. **The strip's look-ahead.** Under the place, for a rider on a wheel with a turn coming:
     *Front in 2 riders · ~50 s*, and *You're next · ~20 s* with one rider ahead. The count is
     the members ahead of the rider in the line's order. The time is what is left of the pull
     running and, for each bot after it, the pull the rotation plans for it (D-3.4: its
     strength and what is left of its reserve now), without the ±10 % it is drawn with when it
     reaches the front; so it is an estimate, drawn to the nearest five seconds, and to the
     nearest minute from two minutes. A tired bot pulls off early and the reading falls with
     it. It never reads nought or less: a pull that is overdue (a bend, a climb, a line that
     waits) has nothing left, and with under three seconds to count the time is not drawn. It
     is hidden while the rider pulls (the pull's own countdown is the reading, D-3.6), for a
     rider who sits in (no turn is coming), for one off the line, beside *Waiting for you* and
     on a drop ride's warning. A screen reader hears it in words, *Front in 2 riders, about 50
     seconds*, in the place's own definition. **It is not a live region** (D-5.3): no second
     of it reaches the announcer.
  2. **`line-up`, a new event** (D-5.2's list grows by one): in the window the front pulls
     off and the rider, on a wheel, becomes **third** in the line: *Line moving up: you are
     third.* It is the last change before the one that makes them next, so it is said once a
     turn. The other changes that move the rider up are on the strip and are not said (the
     coordinator's decision of 2026-12-03: said for every change, the clean rider's fixture
     ride measured 2.67 cues a minute against D-5's stated ceiling of 2.5, and the owner had
     found the sounds busy; said for this one it measures 2.13, where it was 1.87). Not for a
     rider who sits in; not for a seat gained along the road with the same front, which is
     `move-up`'s and the strip's (the entry of 2026-12-02). `learn` only, as `next-up` is, and
     never during a hard effort.
  3. **`next-up` is said about ten seconds before the rider's turn**, once a turn, where it
     was said the moment they reached the second wheel, a whole pull (some 30 s) before it. A
     rider who reaches the second wheel with less than ten seconds of the pull ahead left is
     told at once. Its sentence is D-5.2's draft, unchanged: *You are next on the front.*
  **D-5.4, "no cue carries a number", is kept.** `line-up` is said at one place only, so its
  sentence names that place in a word and the cue carries nothing but its kind; and the
  ceiling of 2.5 cues a minute is as it was.
  **For the owner to rule on:**
  1. **The wording.** *Front in N riders · ~X s*, *You're next · ~X s*, *Line moving up: you
     are third.* (the issue drafted *"Line moving up: you're 4th."*, said for each change; a
     word keeps every cue free of digits), and *You are next on the front.* kept as it was
     (the issue drafted *"You're next on the front"*). **Recommended:** as built.
  2. **The levels.** Both cues are `learn`'s. A rider at `remind` or `quiet` has the strip's
     look-ahead and `your-pull`, and no ten-second warning. **Recommended:** as built, until
     the owner has ridden it; adding `next-up` to `remind` is one line.
  3. **The gap gives way to the look-ahead.** The strip's detail holds one phrase. On a wheel
     and within the 2 m band of `close-gap`, it is now the look-ahead where it was *Gap 0.6
     m*; past the band it is the gap, as before. **Recommended:** as built.
  **The version is raised, to 17** (15 is #3635's and 16 is #3631's; the coordinator's
  decision of 2026-12-03 on the review of PR 3673). Nothing the line decides or a bot rides is
  changed, no input to the rules is added, and the look-ahead is read from the rotation and
  written nowhere. But a replay must say the cues the ride was ridden with, which is why 8 was
  raised (#3501): `next-up` is said some 20 s later than it was, `line-up` is new, and a
  correction kept with the ride (`GroupRideFact.corrections`) is kept a window later where
  one of them is said in the window it would have been.
  **`line-up` is not said in a line of fewer than six** (five bots and the rider): in a
  smaller one the rider is third one or two pulls after their own, so it would be said every
  turn, on the smallest groups and on the first ride's line of three bots. Measured on the
  ceiling test's road with three bots: 2.93 cues a minute with it, 2.5 without. And
  `next-up` is once for the pull it announces the end of, so a role that flickers off the
  second wheel and back in those ten seconds does not say it twice; and the look-ahead
  counts nothing for a bot that is tired already, which pulls off in its first window.
  Built in `packages/domain/src/group-ride/turn-ahead.ts` and `cues.ts`, and
  `apps/web/src/game/hud/group-ride-hud.ts`, `GROUP_RIDE_CODE_VERSION` 17. (#3655)
- **2026-12-09** — **D-2.1's *"over the whole route"* and D-2.2's *"the plan solves once, at the
  start"* are no longer the whole of the target: the rider changes it while they ride.**
  Accepted by the owner on 2026-11-28, with every recommendation of the Phase 2 issues (#3296:
  #3424's questions, the average for the rest of the ride and for each lap on a loop, a step of
  1 km/h or 1 mph in the rider's units, two buttons beside *Pull off* and no key). Its wording
  (*Slower*, *Faster*, the two sentences below, and the debrief's *Target average from {m:ss}*)
  was approved on PR #3468 on 2026-12-01.
  **What is changed:**
  1. **Two buttons, *Slower* and *Faster*, under the pull length,** each the ride-time 48 px and
     reached by the tab order after *Longer pull*. A press moves the group's target one step in
     the rider's display units (ADR 0020): one km/h, or one mph. A held key is one press.
  2. **A press solves the plan again, for the road left** (D-2.2 at the press): from the front
     rider's odometer to the finish, or for the whole lap on a loop, at the new target and on the
     same make-up headroom the start's plan had (1.2 × 1.18 of the base power, the entry of
     2026-12-01). The new target is the group's average **over the road left**, not over the whole
     route: the time already ridden is not chased up or given back. The solve runs off the frame,
     on the plan's worker (#3614); the line rides the old plan until the answer comes. Measured on
     a 40 km road, a solve of the road left at its middle took 860 ms. Taking its answer on the
     frame took 10 to 11 ms while the route's cells were made again for each plan; they are made
     once a route since the review of PR #4050, and the take is now under 0.4 ms.
  3. **D-2.5's ledger restarts at the press**: the planned time at the front's odometer on the new
     plan, plus the group's own time since the press. So the band corrects drift from the press
     on, never toward the old target.
  4. **A target the group cannot make on the road left is refused, with the target unchanged**
     (D-2.2's refusal), and the HUD says so: *The group is at its fastest: it cannot average more
     on the road ahead.* or *The group is at its slowest: it cannot average less on the road
     ahead.* A press toward what the group can make, from past it, is taken to the edge of what it
     can make, once. Quick presses whose last step is past the edge (two *Faster* inside one solve,
     the first reachable) take the last whole step inside it, and then say the sentence: the
     reachable step is not lost with the refused one (the review of PR #4050). The sentence is
     cleared at the next press (the owner's tablet ride on PR #3468 found it left standing after a
     later *Faster* was taken). A press still waiting at the finish is dropped, never taken.
  5. **A press is kept with the ride** (`GroupRidePress` `slower`/`faster`): when it was pressed,
     the target it set and when its plan was taken, so a replay takes the same plan on the same
     frame. The debrief lists each target with the minute it was set from.
  6. **Not on a phone's ride screen**, as the pull length is not (#3631), **nor on a tablet
     upright**, where the fourth row stood the actions panel over the leaning rider (measured at
     800×1280 by the browser gate): the row is not drawn there. On a tablet on its side it is.
     *Proposed* for the owner's ruling.
  The ride's code version is raised to 18. Nothing here sets, moves or reads a trainer target
  (D-6.1, D-2.8): `group-ride-cannot-reach-trainer.test.tsx` presses *Slower* and *Faster* through
  a ride and compares it write for write with the same power at the same draft factors with no
  group. Built in `packages/domain/src/group-ride/plan.ts` and `step.ts`,
  `apps/web/src/game/group-ride/ride-group.ts` and `plan-solve.ts`,
  `apps/web/src/game/hud/GroupRideControls.tsx`, `GROUP_RIDE_CODE_VERSION` 18. (#3424)
- **2026-12-09** — **D-3.5's rider's pull can be chosen before the ride, in the setup.**
  *Proposed, for the owner's ruling on the wording below.* This is question 2 of the entry of
  2026-12-03 on the pull's length (#3631), the follow-up recommended there. On a phone the ride
  draws no pull-length control, so until now a rider with no pad rode every pull at 30 s. Every
  other rider had to press for their length at the start of each ride.
  **What is added:**
  1. **The setup offers *Your pull on the front*** beside the group's size: a native select of
     the ride control's range and step, 10 s to 2 min by 10 s, each length written as that
     control writes it (*30 s*). It is 30 s unless chosen. It is a 48 px target, reached by the
     tab order and by touch at every viewport the chooser is measured at (the browser gate's
     #3700 cases). It is described by one sentence: *How long each of your turns on the front
     lasts. You can change it while you ride.*
  2. **It is kept on the device** with the rest of the group ride's setup. A kept value that is
     not a length the setup offers reads as 30 s.
  3. **The ride starts at it.** The line is set up with it (`RotationSetup.riderPullMs`), as the
     first ride's 15 s already was, so the strip's countdown and the pull-off ask on the rider's
     first pull are at it. The ride's own control changes it from there, as before. **The
     first-ride walkthrough keeps its own 15 s** whatever the setup holds.
  4. **The ride keeps it** (`GroupRideFact.riderPullSeconds`, left out at 30 s and on a
     walkthrough), so a replay sets the line up as it was. `GROUP_RIDE_CODE_VERSION` is 24. A
     ride set up at 30 s is ridden as under 23.
  Like the ride's control, it reaches no trainer (D-6.5): it is an input to the rotation and to
  nothing else.
  **For the owner to rule on:**
  1. **The wording:** *Your pull on the front*, its description above, and the lengths as
     *10 s* to *120 s*. **Recommended:** as built.
  Built in `apps/web/src/game/group-ride/choice.ts`, `ride-group.ts`, `StageChooser.tsx` and
  `GameView.tsx`, and `packages/store` (`GroupRideFact.riderPullSeconds`). (#3700)
  **2026-12-09, the owner's ruling:** *Your pull on the front* and the lengths *10 s* to *120 s*
  are **approved as built**. The description is **two sentences on a tablet or desktop**, where
  the ride draws its pull-length control, and **only** *How long each of your turns on the front
  lasts.* **on a phone**, where it does not: `theme.css` hides *You can change it while you ride*
  under the same media query that hides that control (§"#3631"), so it is neither shown nor read
  there. (#3700)
- **2026-12-09** — **D-3.2's *"a wheel gap"* is now the open road between the wheels, on a line
  at its real length; and the entry of 2026-12-02's move lane is retired.** That entry's
  **cause** still holds: the rules placed the line 0.65 m of odometer a rider, the screen 2.4 m,
  and a steady rider gained a seat in the rules 3.7 times faster than the screen could show it
  (#3633, found by #3622). The owner ruled on 2026-12-09: the real length (option A, a 1.75 m bike
  and a 0.65 m gap, 2.4 m a rider), and the shelter of an overlapped wheel fades with the overlap
  (option b).
  **What is changed:**
  1. **An odometer is the front wheel, and a place is a bike and a wheel gap**
     (`packages/domain/src/group-ride/spacing.ts`, `GROUP_LINE_SPACING_METRES` 2.4 m,
     `GROUP_BIKE_LENGTH_METRES` 1.75 m). Every distance a band, the wheel rule, no-drop or a cue
     reads from one rider to the next is **open road between the wheels** (`groupWheelGapM`,
     the odometer difference less a bike length). The cue distances keep their values and are
     read as open road (item 5). The bots start 2.4 m apart, hold the wheel at the
     line's spacing, and the sweep rides one place ahead of the rider (item 1).
  2. **D-3.2's draft is one call of the one model, through one wrapper** (item 3):
     `groupDraftFactors` hands the model each rider at the open road behind the one ahead. A
     front wheel that overlaps the wheel ahead has its shelter fade in a straight line, all of it
     touching and none of it level (option b). A rider aside stays in the line's draft (item 7), in
     proportion to where their front wheel is between two riders of the line, and changes nobody's
     shelter. The draft model and the physics version are unchanged; only the group ride
     subtracts the bike length.
  3. **A seat is gained front wheel to front wheel** (item 4), as before 0.05 m past
     (`no-drop.ts` §`NO_DROP_PASS_METRES`). So a steady 180 W rider takes at least as long to
     gain each place in the rules as on the screen (`group-ride-harness/ride.test.ts`).
  4. **Off the front is clear of every bot by 3.4 m** (item 6), the line's spacing and the wheel
     band (`NO_DROP_BREAK_CLEAR_METRES`; it was 2.75 m).
  5. **The front waits for an easing rider to come back past the line's length**
     (`rotation.ts` §`riderComePastFromMs`): the grace, or the time a rider who eases as asked
     takes to come back past the line at half the ease share, whichever is longer, and
     no later than 25 s into the change (`ROTATION_RIDER_COME_PAST_LATEST_MS`; the rider is
     counted off at 30 s). A change takes about 25 s with seven bots, not 3 s. A rider beside the
     last wheel is seated behind it once the change has had its most, not held aside. So the rider's turn on the front runs on through
     it, and the pull-off is asked in `steady` later than it was. The ease cue repeats every 15 s
     (`CUE_EASE_REPEAT_MS`; 6 s), so a rider who eases as asked hears it once.
  6. **`hold-place` on the front is said only for a bot whose wheels overlap the rider's**, a
     bike length up the road of them at most. Further up the road, the new front is still behind
     its wheel, and a clean rider is told nothing.
  7. **The drawing is the road.** The pack layout draws each member at its odometer in single
     file. No row is stepped back, and the entry of 2026-12-02's item 1, the rider drawn one lane
     to the right while the line is drawn past them (`GROUP_MOVE_LANE`), is retired: with one
     length for both lines nothing is drawn through the rider. A bot of the line that overlaps them
     in their lane is laid out a place beside them, and none for a rider beside the line.
  **What was measured, and what is still red.** The harness's `pulls-from-the-front` for the
  150 W rider on the rolling course, written red against #3633, holds: 2 against 3. The marks the
  real length put below are written red against the issues that own them:
  - #4113: `follows-12m`'s three courses; a re-seat level with the line on a descent, steady and
    screen, hilly; and the 200 W rider's hilly `pulls-from-the-front`.
  - #4114: a waiting line that splits on a descent and stops on the next climb, where the screen
    rider's rolling ride never reached the front. The entry of 2026-12-10 repairs it on this
    branch and takes that mark off.
  - #3610: the 150 W rider's rolling `brought-round`.
  - #3481: `sweep-wheel-6m` on the flat.
  - #3536: the 150 W rider's hilly `no-flicker`.
  On the screen rider's rolling ride, `never-ahead` and `no-pass-through` read green at first only
  because that rider was stopped behind the split line of #4114, with nobody to pass. With the
  entry of 2026-12-10 the ride reaches the front: `never-ahead` holds (0), and `no-pass-through`
  is 1, written red against #4113.
  `holds-target.flat.test.ts`'s bounds are re-read, each with what it measured, because a
  150 W rider's turn on the front is longer.
  Nothing here sets, moves or reads a trainer target (D-6.1):
  `group-ride-cannot-reach-trainer.test.tsx` rides every stage again at the real length. Built
  in:
  - `packages/domain/src/group-ride/spacing.ts`, `step.ts`, `rotation.ts`, `no-drop.ts` and
    `cues.ts`;
  - `apps/web/src/game/lap-race/pack-layout.ts` and `apps/web/src/game/group-ride/ride-group.ts`;
  - `GROUP_RIDE_CODE_VERSION` 25.

  (#3633)
- **2026-12-10** — **The entry of 2026-11-27 on D-3.2 (a bot sits up and does not brake) and the
  #3406 brake: a bot seated behind the rider brakes too, on any road, inside its wheel gap; and a
  bot more than the reach up the road of its wheel eases back to it on a climb, rolls on off
  one, and does not stop.** *Accepted by the owner on 2026-12-10.* It began as a maintainer decision of an unattended run,
  and it extends owner Decision 1 (#3347, *"sit up, don't brake"*) and #3406; the owner accepted
  it on the pull request. Found on the entry of 2026-12-09's branch
  (#4114): the screen rider, gapped on a descent, braked; the bots seated behind them pedalled
  nothing, could not brake, and rolled on past them. Seated on the rider's wheel and 100 m up the
  road of it, they then held back for it on the next climb by the wheel rule alone, which asked
  for nothing there, and stopped in the road. The rider braked behind a stopped bot to the end of
  the ride.
  **What it changes, as built:**
  1. **Behind the rider, a bot brakes.** A bot seated behind a rider who is in the line and not
     on its front, behind its wheel and inside the wheel gap (`BOT_TACTIC_WHEEL_GAP_METRES`, 0.65 m of open road), that its wheel
     rule asks for less than nothing takes what sitting up cannot off its speed, as a held line
     does down a descent (#3406), on any road and whatever the line holds for. Beside its wheel,
     a bot the rider has just passed, it does not: braking there seated the rider a tick before
     the screen drew the place (#3633's acceptance test). Further back than the gap, the wheel
     rule and sitting up have it, as before: braking there slowed a 150 W rider's whole ride
     under `holds-target.flat.test.ts`'s bound. Behind a rider on the front, who sets the
     line's pace, it does not either: there it held the line behind a rider pulling away from
     rest, and the change after it came late (`group-no-drop.test.ts`, the five-minute stop). It sits up first, as the entry
     of 2026-11-27 has it; the brake is only the rest. The line ahead of the rider is unchanged:
     it never brakes for a rider who is riding, so a wait does not fall under the plan (#3593).
     Q11 is why: a bot may not ride through a rider who holds their place.
  2. **Up the road of its wheel, a bot eases back to it on a climb and rolls on off one.** A bot more than the reach
     (`NO_DROP_REACH_METRES`, 30 m of open road) up the road of its wheel, on a climb, rides at
     least what holds the speed a bot aside drifts back at (the speed asked or the front's speed
     less the ease share, the lower), and does not stand in the road for a wheel that is behind
     it. Inside the reach the wheel rule has it, as before: a floor for any bot past its wheel's
     front wheel slowed the same 150 W ride under that bound. Off a climb it sits up and rolls
     on at no less than walking pace (`GROUP_LEAST_ROLLING_MPS`, 1 m/s) or its wheel's speed,
     the lower, and the line comes up to it. Held at the drift speed there, the line closed on
     it at only the ease share of its speed: in both sweep-wheel riders' hilly rides a bot
     seated behind the rider rolled 1.3 km up the road down a descent while the rider stood,
     and was still about 700 m up it at the finish, the nearest member ahead of the rider
     (694.7 and 713.2 m, against 57.4 and 9.7 m on a climb only). Held at nothing, a bot that
     had crested ahead of a rider crawling up the climb behind it stood in the road on the
     level until the rider came: in #4116's cycle 4 review, a rider crawling at 1.5 m/s up a
     6 % climb, and a bot seated behind them 300 m up the road past the crest, stood still
     for 49.5 s of the first two minutes on the level and 94 s on a −0.3 % false flat, and was
     still stopped at the end of them. Held at 2 m/s whatever its wheel rode, it rolled away
     from a wheel crawling slower than that, and the 12 m sweep-wheel rider finished 679 m
     behind a bot on the rolling course: hence its wheel's speed bounds it.
  **What was measured.** The screen rider's rolling ride reaches the front (1 against at least
  1) and finishes with the group; its `WRITTEN_RED` entry against #4114 is taken off, and its
  `never-ahead` holds (0). Its `no-pass-through` is 1, a bot level with the rider on a climb a
  centimetre ahead a tick later, and is written red against #4113 with the other two rides of
  that defect. No gated mark of the harness is below its pass mark. Bounding the floor to a
  climb moved, ungated, only the four sweep-wheel rides (#3481, already crawling) and the
  screen rider's hilly ride: the sweep-wheel riders' hilly crawl is 2342 and 3208 s against
  2277 and 3208 s before this entry, and the screen rider's hilly `no-pass-through`, written
  red against #4113, is 2 against 1. The least rolling speed off a climb moved, ungated, only
  three sweep-wheel rides, all crawling (#3481): their finish-behind is 6.8 m (6 m hilly),
  40.0 m (12 m hilly) and 122.9 m (12 m rolling), against 57.4, 9.7 and 28.5 m. Those are
  one moment of a line that stops and sets off again for a rider crawling under 1 m/s: in
  the last ten minutes of the 12 m hilly ride the nearest member ahead of the rider is
  anywhere from 4 to 137 m without it, and the 12 m rolling ride's nearest member ahead at
  its finish is on the wheel rule at 5.3 m/s, not held at the least. Their crawl is 1907, 3440 and
  2986 s against 2342, 3208 and 3054 s. Nothing here sets, moves or
  reads a trainer target (D-6.1). Built in `packages/domain/src/group-ride/step.ts`;
  `GROUP_RIDE_CODE_VERSION` stays 25, the entry of 2026-12-09's. (#4114)
- **2026-12-10** — **D-5.6's *"nothing is said during a hard effort beyond the cue that started
  it"* is no longer the whole rule: `regroup` is said on a climb.** The owner ruled on
  [#3445](https://github.com/openzigs/onyourleft/issues/3445) on 2026-11-30: **yes**, `regroup`
  is said on a climb, as a time-critical event beside `pull-off` and `last-wheel` (the
  recommended answer). Until now a climb, from its `climb` cue to its crest, dropped every event
  but those two and a drop ride's `drop-warning` and `dropped`. So a wait that began on a climb,
  where a rider is most likely to be dropped, was never said, and when the line went on from
  `waiting` to `regrouping` over the top the hold was the same one, so it was not said there
  either. The rider heard no sentence and no sound for the whole wait.
  **What is changed:**
  1. `regroup` is one of the time-critical events (`cues.ts` §`CUE_TIME_CRITICAL`): said in
     the window a wait the rider is told of begins, on a climb as on the level, at every
     coaching level, with its sentence and its sound. It is still said once a hold, and never
     for a soft wait or a set-off (the entries of 2026-12-01).
  2. **Every other event a climb holds back is dropped, not deferred**, and the module now
     states it as a rule: it is not queued for the crest, where it would be said late, about a
     moment already past (#3501's rule). This applies to `ease`, `back-in-line`, `next-up`,
     `your-pull` and the rest. No correction is said on a climb, as before.
  Nothing a bot rides is changed, and nothing here sets, moves or reads a trainer target
  (D-6.1). Built in `packages/domain/src/group-ride/cues.ts`, `GROUP_RIDE_CODE_VERSION` 26
  (25 is #3633's). (#3445)
- **2026-12-10** — **The walkthrough's entry of 2026-11-28, Q6 and the hand-off to Learn, are
  built; and each walkthrough line has a sound.** That entry left three things for later, because
  each needed work that was not on `main` yet ([#3486](https://github.com/openzigs/onyourleft/issues/3486)):
  #3424's re-plan for the road left, #3422's levels and #3306's sounds. All three are on `main`
  now, and the owner accepted the Phase 2 recommendations (#3296), Q6's among them.
  **What is changed:**
  1. **The speed after it (Q6).** A walkthrough ridden to its end hands the ride to the speed the
     rider chose in the setup. It is asked in the window the walkthrough ends, for the road left
     from the rider's odometer, and solved and taken exactly as a *Faster* press is (the entry of
     2026-12-09). The ride keeps it as a press of its own, `chosen-speed`, with the target it set
     and when it was taken. The debrief lists it among the targets set. If the setup holds no
     speed the group can ride, or the group cannot make that speed on the road left, the ride
     keeps the walkthrough's speed and says nothing, and *Faster* is still offered. **A rider who
     sat in keeps the walkthrough's speed.** #3425's requirement 5 is about "one complete
     rotation", and a rider who sat in has not ridden one.
  2. **The hand-off to Learn.** The walkthrough's ride is coached at `learn` and its choice names
     it, with the rider's own *Fade the coaching*. This replaces leaving `learn` to a default with
     the fade off, so after it the ride carries on at Learn whatever level the setup holds. That
     is #3425's "used for one rotation and then handed to Learn" and its third acceptance
     criterion. Q5's 15 s pull stays for the ride, as recommended.
  3. **A sound per walkthrough line.** Each step plays the sound of the cue that names the same
     change once the walkthrough is over: *your turn is coming* is `next-up`'s, *on the front*
     `your-pull`'s, *pull off now* `pull-off`'s, *ease* `ease`'s, *the last wheel is coming*
     `last-wheel`'s and *you did it* `back-in-line`'s. *Hold the wheel* is `hold-place`'s, and
     the sentence that ends it when the rider sits in is the coaching fade's. So the walkthrough
     teaches the sounds the ride goes on to use, and adds no new note sequence (D-5.2 gives sounds
     to cue kinds). Each sound plays once, on the frame its line is offered to the announcer, as a
     cue's does.
  **For the owner to rule on:**
  1. **The pairing of the eight lines with those sounds.** *Recommended:* as built. It is a
     draft for the owner's ear, like every sound in the table.
  Nothing here sets, moves or reads a trainer target (D-6.1): the speed is the group's, re-planned
  as a press's is. `GROUP_RIDE_CODE_VERSION` is 27 (25 is #3633's and 26 is #3445's). Built in
  `apps/web/src/game/group-ride/choice.ts` and `ride-group.ts`, `apps/web/src/game/audio-cues.ts`
  and `GameView.tsx`, and `packages/store` (`GroupRidePress` `chosen-speed`). (#3486)
- **2026-12-29** — **The choice is above *Ride*, and says where a group is not offered**
  ([#5057](https://github.com/openzigs/onyourleft/issues/5057)). **Accepted by the maintainer,
  2026-12-29**, with the words and the pictures of its pull request (#5080). Q9 put the
  choice in *Your ride* beside *Ride against a pacer*. On an upright phone that was about 1200 px
  under the fold, below *Ride* and every route card, so a rider who did not already know of the
  group did not meet it.
  **What is changed:**
  1. **The place (Q9).** The two switches, still side by side, are the first controls on the
     chooser, above *Ride*. A trainer that was not released is still said ahead of them. Each one's
     settings stay in *Your ride*, drawn while its switch is on. A line under the two says that
     turning one on turns the other off, and afterwards which replaced which.
  2. **A famous road (ADR 0112) and each of its segments offer the group.** This is D-1.1's "any
     route the rider can already ride" and ADR 0112 D-8.1, applied; the code left them out.
  3. **Where there is no group, the chooser says so and why**: a built-in circuit, the open world
     and a Delivery level.
  4. **One lap race or Delivery round leaves the kept group on.** It turns the group off for that
     ride, says so, and the next visit opens with the group again, as it does with a kept pacer.
  **What the maintainer ruled, 2026-12-29:**
  1. **The new place: as built**, above *Ride*. It replaces Q9's answer.
  2. **A built-in circuit, solo: not here.** A later issue, which supersedes ADR 0064 D-8.1, offers
     the pacer and the group on one. The plan can ride a loop, but ADR 0064 D-8.1 makes a circuit a
     race against bots and nothing else. The ruling of 2026-12-20, *"All courses should allow group
     rides"*, was about a room's course (ADR 0115).
  Nothing here sets, moves or reads a trainer target (D-6.1), and nothing a bot rides is changed.
  Built in `apps/web/src/game/StageChooser.tsx` and `apps/web/src/game/pacer-preference.ts`. (#5057)
