# ADR 0104: Bots and a group line in a room — the room runs the line, each device writes its own cues, and nothing a room sends reaches a trainer

- **Status**: **Accepted, 2026-11-28**, by the owner, on its pull request
  ([#3464](https://github.com/openzigs/onyourleft/pull/3464#issuecomment-7248542946)): *"The ADR is **accepted with these answers**"*, an answer to each of Q1 to Q12.
  **Ten answers are the recommendations. Two depart from them**: **Q2**, *"a human ride leader is
  allowed"*, which D-3.6 to D-3.9 and D-8 are rewritten for, and **Q4**, *"drop rides are allowed
  in rooms too"*, which D-4 is rewritten for. *What the owner decided* records every answer in the
  owner's words. **Nothing is built by this ADR**: #3433 (the protocol), #3434 (the room) and #3435
  (the client) build Phase 5, and each is revised to this ADR first
- **Date**: 2026-11-28
- **Deciders**: **the owner**. The author drafted every decision for the owner's approval and
  recommends an answer to each question
- **Issue**: [#3432](https://github.com/openzigs/onyourleft/issues/3432), Phase 5 of the epic
  [#3296](https://github.com/openzigs/onyourleft/issues/3296), split from the placeholder
  [#3314](https://github.com/openzigs/onyourleft/issues/3314). It blocks #3433, #3434 and #3435
- **Number**: **0104**. On 2026-11-28 `main` (`160e92a97`) holds no `docs/adr/` file numbered
  above 0101, and `docs/agents/conventions.md` §7 gave 0102 as the next free number. Checked
  against the open pull requests, as `.claude/delivery.md` asks: the open pull request #3459
  (opened 22:20Z) adds `0102-optional-model-touches-in-the-ai-group-ride.md` and #3463 (22:31Z)
  adds a file numbered 0103, so **0102 and 0103 are claimed and skipped**, and this record takes
  0104. The other open pull requests that add or change ADR files touch 0054, 0096, 0098, 0100 and
  0101, and no open issue names 0104. 0098 is still claimed by the open pull request #2966. The
  next free number is then **0105**
- **Supersedes, in part, since its acceptance on 2026-11-28** (D-8 has the table and the exact
  pointers, appended as dated `## Amendments` entries to ADR 0060, 0067, 0028 and 0038):
  - **the owner's acceptance of 2026-09-28**, its clause *"no bot pacer in rooms"* (quoted in
    [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md)'s Context), for a room of kind
    `ride` with a group line only (Q1);
  - [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) **D-8** and its
    **D-14 Q3** (*"Not now: no bots in rooms"*), for the same rooms only (Q1);
  - [ADR 0067](0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) **D-5.1** (*"No
    bots in rooms"*), for the same rooms only (Q1). **D-5.2 is kept** and is what lets a room run
    the solo rules;
  - [ADR 0028](0028-racing-fairness.md) **D-7.2** (*"No instructor, and nobody leading a
    session"*), **in part, for a group-ride room with a leader** (Q2): one person in the room may
    lead the line, setting its pace and its order (D-3.6 to D-3.9). D-7.2 is kept for every other
    room, and in a led room for everything but the line's pace and order: nobody instructs, and no
    words of one rider reach another through the app
- **Keeps, by name**: ADR 0028 D-7.1 and D-7.3 to D-7.6, and D-7.7 as ADR 0051 left it;
  [ADR 0051](0051-live-race-standings.md)
  D-3 (a group ride has no list, no names and no standings); ADR 0038 D-4 (the room computes every
  draft); [ADR 0101](0101-the-ai-group-ride.md) D-6, restated for a room in D-6 below; and
  [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3's four invariants and D-7
- **Extends**: **owner ruling 4 of 2026-11-26** (ADR 0101 D-0.4), the patent-risk acceptance for
  group-ride bots and a waiting group, **to a room, for D-7 rows 1 and 2**, on the owner's answer to
  Q3. **Rows 3 (a human leader) and 4 (the class element) go to
  [#1234](https://github.com/openzigs/onyourleft/issues/1234)'s counsel brief**, and by the owner's
  second ruling (2026-11-29, 02:39Z) the build and merge of #3434 and #3435 does not wait for the
  opinion: the owner accepts that risk
- **Relates to**: [ADR 0007](0007-patent-posture.md) D1, D4 and D7,
  [ADR 0004](0004-privacy-and-location.md) D, [ADR 0009](0009-clean-room-posture.md),
  [ADR 0013](0013-adr-amendments.md) D-3, ADR 0028 D-2,
  [ADR 0037](0037-instance-runtime-hosting-and-transport.md), ADR 0038 D-7, ADR 0051 D-6,
  ADR 0060 D-2, ADR 0067 D-6, ADR 0101 D-3, D-4, D-5 and D-7, and spikes
  [0005](../spikes/0005-live-racing-patent-read.md),
  [0017](../spikes/0017-voice-chat-for-rooms.md) and
  [0032](../spikes/0032-energy-budget-pacing-of-lap-race-bots-patent-read.md)

---

## Context

### What Phase 5 is

The solo group ride (ADR 0101, accepted 2026-11-26) puts one rider in a paceline of bots that
coaches the rotation and never drops them. Phase 5 puts **several people from one room** in that
line, with bots filling it. It is the one phase of the epic that needs an instance, because a room
is the only place where several riders' positions are known together.

### Why an ADR, and why before any code

Phase 5 contradicts three recorded decisions as they are written, and comes near a fourth:

1. **No bot pacer in rooms.** The owner's acceptance of 2026-09-28 on
   [#16](https://github.com/openzigs/onyourleft/issues/16#issuecomment-5880031406), quoted in full
   in ADR 0038's Context, lists *"no bot pacer in rooms"* among the planner's recommendations it
   accepts. (#3314 calls it Q18. The comment itself lists the clauses without numbers, so this ADR
   names it by its words and its date.)
2. **No bots in rooms.** ADR 0060 D-8 files no bots-in-rooms work and puts the question to the
   owner as its D-14 Q3. The owner answered *"Not now: no bots in rooms"* on 2026-10-30. ADR 0067
   D-5.1 kept that for lap-race bots on 2026-11-11.
3. **"No instructor, and nobody leading a session."** ADR 0028 D-7.2, one of the patent
   constraints taken from spike 0005 §6 recommendation 2. A line in which the room decides who goes
   to the front, and every device then tells its rider what to do, comes nearer to *leading a
   session* than anything a room does today. ADR 0101 D-7 row 3 kept the solo mode clear of it by
   having no room. **The owner has since allowed a human ride leader** (Q2, 2026-11-28), which
   brings that element into a led room in so many words: D-7 row 3.
4. **Owner ruling 4 of 2026-11-26** extends the patent-risk acceptance to *"group-ride bots and a
   waiting group"*. It was made for the solo mode, and ADR 0101 records it there. The owner extended
   it to a room on 2026-11-28 for D-7 rows 1 and 2, and sent rows 3 and 4 to counsel (Q3).

### What exists today (read at `main` `160e92a97`, 2026-11-28)

| Need | What exists |
|---|---|
| Rooms | `apps/instance/src/room/core/room.ts`, shared by the Node host (`src/room/node/`) and the Durable Object (`src/room/durable-object/`). `packages/protocol/src/messages.ts` §`RoomKind` is `'race' \| 'ride'` |
| A group ride in a room | A room of kind `ride`: no finish order, no standings and no names (ADR 0051 D-3). `settings.ts` already refuses *"a lap race is a race, never a group ride"* |
| The draft in a room | The room computes every rider's factor from its own positions with `fieldDraftFactors` and corrects the clients (ADR 0038 D-4); the frame carries each rider's `draftPercent` |
| What a client sends | Power and cadence, never a position, and no rider id: the room attaches the id from the connection (`messages.ts`' header). A lap race's client sends inputs, never outcomes (ADR 0060 D-5.4) |
| Rider ids on the wire | Room-local numbers (`FrameRider.riderId`), never an athlete id |
| Room settings that last | Persisted on `room_course` and read on every open: drafting (migration 0024) and a lap race's laps, items and seed (migration 0037), each with a tested `down`. **A lap race's seed is never sent to a client** |
| The rotation, no-drop and cues | `packages/domain/src/group-ride/`: `rotation.ts`, `no-drop.ts`, `cues.ts`, `step.ts` (`stepGroupRide`), and `roles.ts` §`LINE_PHASES` and §`RIDER_ROLES`. Room-portable arithmetic (ADR 0101 D-3.9, Q15; ADR 0067 D-5.2), no clock and no `Math.random`, held by their tests. **A line holds exactly one rider today**: `errors.ts`' `line-invalid` names *"holds more than one rider"* |
| The rider on the front | `rotation.ts`: a pull of `ROTATION_RIDER_PULL_MS` (30 s), asked again `ROTATION_RIDER_GRACE_MS` (10 s) later and never again; the rider is brought round only by a press or a fade (`ROTATION_FADE_DWELL_MS`, 5 s under the group's speed by 1.5 km/h). **A strong rider who never presses keeps the front** |
| The line's size | `ROTATION_LINE_LEAST` = 2, `ROTATION_LINE_MOST` = 8 |
| The saved ride | `packages/store/src/records.ts` §`GroupRideFact`: rules version, seed, start, target speed, number of bots, the rider's own log of phase and role, and their presses |
| Voice in rooms | `apps/instance/src/voice/room-voice.ts` and `apps/web/src/game/room-voice.ts`: **a Discord voice channel per private room, opened by a link, in another app** (spike 0017 option A). The app carries no voice audio and cannot hear whether anyone speaks |
| Audio focus | **Unknown.** Whether Android's WebView takes audio focus for Web Audio output, and so may pause or duck another app, is the open spike [#2060](https://github.com/openzigs/onyourleft/issues/2060) |
| The trainer gates | `group-ride/group-ride-cannot-reach-trainer.test.tsx` and `group-ride/group-ride-imports-cannot-reach-trainer.test.ts` (ADR 0101 D-6.6, #3303 and #3308), `room-end-cannot-reach-trainer.test.tsx` (#2612), `draft-cannot-reach-trainer.test.tsx`, and the lap race's room path in `room-lap-race-wiring.test.tsx` (#1911) beside `lap-race/lap-race-cannot-reach-trainer.test.ts`, all under `apps/web/src/game/` |

### What was read, and what was not

**Read for this ADR by its author, 2026-11-28**, in this repository at `160e92a97`: the decisions
named above, in the parts cited; the owner's comment of 2026-09-28 on #16, first-hand; ADR 0101 in
full, its amendments included; **spike 0005 re-read**, as #3432 asks, in §1.1 (the design it
charted), §1.4 (what it did not read), §3.1 to §3.3 (its charts), §4 (what a live race lacks and
has, and the two thin margins) and §6 (its recommendation); ADR 0051 D-3 and D-6; ADR 0007 D1, D4
and D7; the modules in the table above; and #3433, #3434, #3435 and #2060.

**Not read**: any patent claim, first-hand. Every patent row in D-7 rests on spike 0005, read by
its author on 2026-09-22, or on spike 0032, as each row says.

---

## Decision

**How to read this section.** The author drafted every decision; **the owner accepted them on
2026-11-28** ([#3464](https://github.com/openzigs/onyourleft/pull/3464#issuecomment-7248542946)) with the answers to Q1 to Q12 recorded in *What the owner decided*. A
sentence that rests on an answer names its question. Where the owner's answer departed from the
recommendation (Q2 and Q4), the decision is written to the answer.

### D-1 — What a group line in a room is

1. **A room of kind `ride` with a group line**: the solo mode's paceline (ADR 0101 D-1, D-3), with
   the room's humans in it and bots filling it to a size the room's creator sets (Q5).
2. **A setting the creator chooses when the room is made, off by default and fixed for the room's
   life**, as drafting (#787) and a lap race (#1909) are. With it the creator chooses **the drop
   rule** (no-drop by default, drop or soft drop: D-4, Q4) and **whether the line has a ride leader**
   (off by default: D-3.6, Q2). All of it is told to every rider before they join (the welcome's
   `roomConfig`).
3. **Only a room of kind `ride`.** A room race and a lap race stay **riders only** (Q1),
   and the room refuses a race with a line as `settings.ts` refuses a lap race that calls itself a
   group ride.
4. **Not a race.** No finish order, no ranking, no standings, no names and no W/kg, as ADR 0051 D-3
   has it for every group ride today.
5. **A bot is never a recorded ride** (ADR 0007 D4): a strength, a rule, the course and the room's
   seed.
6. **No lone bot pacer in a room.** The bots are the line's. The solo bot pacer (#92) is not
   offered in a room, and nothing here files it.

### D-2 — Who computes what

1. **The room runs the line.** One `stepGroupRide` on the room's own tick, in the room core both
   hosts share, from the room's own positions, with the same draft call it already makes for every
   rider (ADR 0038 D-4), the bots included. **The room runs the same rules as the solo mode, not a
   copy**: #3434's test compares the room's line log with the solo mode's for one human and the
   same seed, course and trace.
2. **The rules accept several humans**, which is a change to `packages/domain` (today's
   `line-invalid` refuses a second rider). That change is its own small pull request first, held
   to the Phase 1 tests **unchanged** for one rider (#3434).
3. **Each device writes its own rider's cues** from the room's line state and its own rider's
   power, with the same `stepCues` the solo mode uses. **No rider's instruction is sent to another
   rider, and no cue is sent by the room.** The room's message carries the line's state and nothing
   per rider: no cue kind, no sentence, no correction and no gap (#3433, #3435). **A ride leader's
   choices reach the others only as the line's state** (its pace and its order, D-3.7), never as a
   sentence, a cue or anything addressed to one rider.
4. **The line's state rides in the frame**, as one optional part of it (for #3433):
   the tick, the phase, the order front first by room rider number, one role per member, the
   member aside, the group's speed and, in a led room, the leader's room rider number. In the frame and not a message of its own, because the
   roles must match the positions of the same tick. **The line's seed stays the room's**, as a lap
   race's does (migration 0037): no client steps the rules, so none needs it.
5. **The rules version travels in the welcome** (`roomConfig`), so a client can tell whether it
   reads the rules the room runs. A client on other rules does not show the line's cues: it leaves
   the room and says why, as a protocol mismatch is said today.
6. **Bots appear in the frame's `riders`** under room rider numbers from the room's own range, with
   a flag that says *bot*, and a number is never reused for a human. A bot's number is never an
   athlete id, as no room rider number is.
7. **A rider's presses are inputs, never outcomes** (ADR 0060 D-5.4's rule): a client sends
   `pull-off`, `sit-in` and `sit-out` as a rider input, and the room decides what each does. A
   pull-off from a rider who is not on the front is taken as the solo rule takes one, which is not
   at all. **A leader's pace and order are inputs too** (D-3.7): the room takes them only from the
   connection it holds as the leader's, by the rider number it attached itself, and an input from
   any other connection changes nothing.

### D-3 — The line with several humans

1. **The rotation is the solo mode's** (ADR 0101 D-3), with every human a member like the solo
   rider. A human's pull is `ROTATION_RIDER_PULL_MS` with a visible countdown, and a human may end
   it early at any time.
2. **A human on the front who does not pull off** (Q6): the pull-off is asked at 30 s
   and once more at 40 s, as in the solo mode, and **at 40 s the line comes round** as though the
   human had pressed. In the solo mode the rule is unchanged: a rider who never presses and never
   fades keeps the front there. In a room, keeping it would deny every other human their turn.
3. **A human who keeps going after the line comes round is ahead of the line**, and the solo rule
   for a rider off the front holds (ADR 0101 D-3.8, Q11): the line does not chase, one cue on that
   rider's device, and the front bot holds its pace. **No human's physics is moved** to keep a line.
4. **A human may sit in** (ADR 0101 D-3.7). The bot behind them pulls through in their place.
   **With no bot left to pull and every human sitting in** (Q11), the line keeps no
   rotation: whoever is on the front stays there until they press or fade, and no device says a
   pull is due. Sitting in is a role every member can see, as their place on the road already is.
5. **Bots fill the line and give way** (Q5): a human who joins takes a bot's place, and
   the bot that leaves is the one at the back of the line within one decision window. A human who
   leaves is replaced by a bot at the back. The order stays whole throughout.

#### The ride leader (Q2, the owner's answer of 2026-11-28)

6. **Who may lead.** A room whose creator turned the leader on when making it has **one ride leader
   at a time, and the leader is always a person in the room**: never a bot, never the room's rule,
   and never someone outside the room. The first leader is **the creator**; if the creator is not
   in the room when the line forms, it is the human who has been in the room longest. A room made
   without a leader has none for its life, and the room's rule sets the pace (the creator's target
   speed) and the order, as D-2.1 says. *The author's choice*: a leader as a setting, off by
   default, and the creator first, so that a room nobody asked to be led is not led.
7. **What the leader may set: the line's pace and its order, and nothing else.**
   - **The pace**: the line's target speed, within the bounds the room accepts for a target speed
     when it is made, by the same discrete step down or up the solo mode's *Slower* and *Faster*
     use (#3424). A change takes effect at the next decision window and through the plan, never as
     a jump in any bot's speed. **In a no-drop room the line still waits for the slowest human with
     no lower limit** (D-4.1): the leader's pace is the speed the line rides when nobody is being
     waited for, never a reason to stop waiting.
   - **The order**: the order in which the members take the front, front first, applied from the
     next pull-off and never to the pull under way. Bots take their places; **no human is moved**,
     and a human the order puts next is asked by their own device's cue, from the line's state, as
     any human is (D-2.3). The come-round at 40 s (D-3.2), sitting in (D-3.4) and a human ahead of
     the line (D-3.3) hold whatever order the leader sets.
   - **What the leader cannot set**: any rider's power, resistance or ERG target, the leader's own
     included (D-6); the drop rule, the line's size or whether it is led, which are fixed when the
     room is made (D-1.2); who is in the room; and any word another rider is shown. **The leader
     sends no sentence and no cue to anyone**, and nothing the leader sets is shown as a rank, a
     score or a standing (D-7 row 5, ADR 0051 D-3).
8. **How leadership passes.** When the leader leaves, at the point where the room no longer counts
   them as a member (the same point at which D-4.6 stops waiting for them), **leadership passes at
   once to the human who has been in the room longest**, by the order in which the room admitted
   them, and every device shows who leads from the line's state. A leader who comes back does not
   take it back. **The pace and order the last leader set stay** until the new leader changes them.
   With no human left, there is no line to lead. *The author's choice*: the longest-present human,
   because it needs no vote and no message from anyone, and the room already knows it.
9. **No standings, still.** A led line has no finish order, no ranking, no names list and no W/kg
   (ADR 0051 D-3, D-1.4 here). The leader is shown as the one who sets the pace and the order, and
   as nothing else.

### D-4 — No-drop with several humans

1. **No-drop is the default, and in it the line waits for the slowest human** (Q4), with **no
   lower limit** (ADR 0101 D-0.3 and its amendment of 2026-11-27), and is paced to **the slowest
   remembered pace** among the humans it has waited for.
2. **Only bots ease.** The room changes what its bots do and nothing else. It never moves a human,
   never changes a human's speed and never tethers anybody's physics (ADR 0101 D-4.5). Every other
   human's device shows the `regroup` cue from the line's phase; whether that human eases is theirs.
3. **A human who rides away from a waiting line is off the front** (D-3.3). The line does not
   chase them and does not leave the slowest human to follow them.
4. **Drop and soft drop are offered in a room** (Q4, the owner's answer of 2026-11-28, which
   departs from the recommendation). The creator chooses one of the three when the room is made,
   and it is fixed for the room's life (D-1.2); **no-drop stays the default**. The room runs the
   solo mode's drop rules, not a copy (D-2.1), so **a room offers drop and soft drop only once
   Phase 2 has built them for the solo mode** (#3311):
   - **drop**: the line holds its pace (the leader's, or the creator's target) whatever any human
     does. A human who falls off is warned once with a countdown, as the solo drop ride warns, and
     is then dropped: the line no longer waits for them, their own device carries on as the solo
     drop ride does, with the line shown up the road, and catching it back gives them their place
     again. Being dropped is information, never a penalty, and no other rider is told who was
     dropped beyond the roles the line's state already carries;
   - **soft drop**: the drop rule on climbs, and a regroup after each climb that waits for every
     human, the slowest included, with no lower limit, as no-drop waits.
   In every mode **only bots ease** (D-4.2) and **no human's physics is tethered**.
5. **A line with no bot** (Q10): a line of as many humans as its size has no sweep and
   no bot to ease, so no-drop is the phase and each device's `regroup` cue, and nothing else. The
   setup says so in words before the room is made.
6. **The rider who stops pedalling**: as ADR 0101 D-4.4, the line waits, and that rider's own
   auto-pause governs that rider's recording. A human who leaves the room is no longer waited for.

### D-5 — Cues beside voice chat

1. **What "voice on" means here.** Voice in a room is a Discord channel in another app (spike
   0017 option A, `room-voice.ts`). **The app cannot hear speech and cannot tell whether the rider
   is in the call.** So "voice on" is a fact the device does know: **the room's welcome carries a
   voice link** (`Welcome.voiceInvite`), and the rule holds for the whole ride in that room.
2. **The rule** (Q7): with voice on, **the HUD line is unchanged**, every event cue
   still plays its sound **at a lower level** (a share of the cue level, a feel parameter the owner
   sets by ear on #3435's ride), **corrections play no sound** (their sentences stay on the HUD
   line, as every sounded kind's does: ADR 0101 D-5.3), and **no cue ever mutes, pauses or ducks a
   voice**.
3. **The last clause is not yet in the app's power to promise.** If the WebView takes audio focus
   for Web Audio output, a cue sound could pause or duck Discord. That is #2060's open measurement.
   **#3435 does not merge until #2060 has measured it on a device** (Q12); if a cue does
   take focus, cue sounds are off in a voice room until that is fixed, and the HUD line carries
   every cue.
4. **The announcer is unchanged** (ADR 0101 D-5.5): its sentences reach the rider's own screen
   reader through the live region, and nothing here changes their rank.

### D-6 — The trainer, restated for a room in ADR 0101 D-6's words

These restate ADR 0101 D-6 and ADR 0060 D-2 for a room's group line. A change that makes one false
is a change to an ADR, not a review note.

1. **Nothing in a room's group line writes to any rider's trainer.** Not a bot, the rotation, a
   role, a cue, a sound, a draft, a wait, a press, **or anything the room sends**. The only writes
   are those any room ride makes: the road's grade at the rider's own odometer, through the
   existing gradient session and its bounds (ADR 0072 D-6.1, ADR 0066 D-7).
2. **Pulling on the front adds no resistance.** The rider on the front loses the draft in the
   simulation, so the same watts give less speed. The trainer feels nothing.
3. **No ERG target is ever derived from the group.** *"Hold the group's speed"* is words on a
   screen.
4. **A draft changes when a grade arrives, never what is sent** (ADR 0067 D-3.3).
5. **The pull-off press and the sit-in choice are discrete presses that cannot reach the trainer**,
   each with its own test, in the manner of ADR 0088 D-5. In a room they are also messages to the
   room, and the room's answer reaches the line's state and nothing else. **So are a leader's pace
   and order** (D-3.7): a leader's step up or down is the line's speed, never a power, a resistance
   or an ERG target for anyone, the leader included.
6. **Nothing a room sends can set resistance or an ERG target on any rider's trainer.** No room
   message has a field for a cue, a power target, a resistance or an ERG target (#3433's schema
   test), and the modules that read the line's state import nothing that can reach the trainer.
   A room is untrusted input: it may be hostile or broken, and the rule holds either way.
7. **The rider's physics is never tethered** (D-4.2), **cues never urge more effort** (ADR 0101
   D-5.4), **no medical wording and no body claims** (ADR 0101 D-6.9), **no bot's pace reads any
   rider's heart rate** (ADR 0101 D-6.12), and with no power reading a device's cues and sounds
   stop (ADR 0101 D-6.11).
8. **The existing gates stay green unmodified**: `group-ride-cannot-reach-trainer.test.tsx`,
   `group-ride-imports-cannot-reach-trainer.test.ts`, `room-end-cannot-reach-trainer.test.tsx`,
   `draft-cannot-reach-trainer.test.tsx`, `room-lap-race-wiring.test.tsx` and
   `lap-race/lap-race-cannot-reach-trainer.test.ts`. New cases are added beside them, never by
   changing an existing case.

**The gate cases #3434 must add** (in `apps/instance`, which holds no trainer, so these keep the
room's half of D-6.5 and D-6.6):

- **G-1** — Over a scripted group-line ride with three humans, a fade, a wait, presses and a human
  joining and leaving, **every message the room sends decodes under `@onyourleft/protocol`'s
  decoder**, and **none carries a cue kind, a sentence, a power target, a resistance or an ERG
  target**. Mutating the room to add any such field turns it red.
- **G-2** — **A room race and a lap race refuse a group line** in their settings, and a lap race's
  frames carry no line part; so the lap race's room path stays riders only.
- **G-3** — **A press is an input**: a `pull-off` from a human not on the front changes nothing in
  the line, and a press changes no human's position on any tick.
- **G-9** — **Only the leader leads**: a pace or order input from a connection that is not the
  leader's changes nothing in the line, a leader's input changes no human's position on any tick,
  and when the leader leaves, leadership passes to the longest-present human within the same tick.
  Mutating the room's sender check turns it red.

**The gate cases #3435 must add** (in `apps/web`, on the shared `cannot-reach-trainer-testing.ts`
and the #44 simulator's FTMS control point, read back as octets as the existing gates read them):

- **G-4** — **A worst-case room group-line ride sends the same trainer writes, write for write and
  in order, as the same room ride with no line at the same draft factors**: pulls taken and ended
  by a press, sit-in toggled, gapped, off the back, a wait to a stop, a regroup over a climb, a
  bot giving way to a human mid-ride, a leader stepping the pace up and down and reordering the
  line, and, in a drop room, a human dropped and catching back on. It is a new room case, not a change to
  `group-ride-cannot-reach-trainer.test.tsx`.
- **G-5** — **In an ERG workout in a room with a line forced on**, the same bytes at the same
  frames with and without the line, the release at the end included (ADR 0101 D-6.3's case, in a
  room).
- **G-6** — **A hostile line part**: a frame whose line part carries an extra field named for a
  target power, a resistance or an ERG target, an unknown role or a member not in the room is
  refused by the decoder, and the trainer's writes are those of the same ride without it.
- **G-7** — **Ending a room mid-line**, the rider on the front and the line waiting, writes nothing
  to the trainer on the close: a new case beside #2612's in `room-end-cannot-reach-trainer.test.tsx`.
- **G-8** — **The static gate reaches the room client's line modules**: every new module that reads
  the line's state is a root of the group ride's import walk, and a test is red for a seam module
  imported by one of them, as `group-ride-imports-cannot-reach-trainer.test.ts` is for the solo
  modules. Its existing cases are not changed.

### D-7 — The patent risk in a room

**This is not a freedom-to-operate opinion** (ADR 0007 D1), and it must not be quoted as one. It is
a note of what earlier readings found and where a room changes the picture. The owner decided Q3
on 2026-11-28: **ruling 4's acceptance reaches a room for rows 1 and 2, and rows 3 and 4 go to
#1234's counsel brief.** **No claim text is reproduced here, and no claim was read first-hand for this
ADR.** Each row says what it rests on. A statement about what a patent claims is not made here
beyond pointing at the dated reading that made it (ADR 0007 D7).

| # | Risk | What it rests on | Bearing on a room's group line |
|---|---|---|---|
| 1 | **A partner that slows when the user lags** | Spike 0032 §4.4, read first-hand on its own date; ADR 0101 D-7 row 1. Not re-read here | The line that waits for the slowest human is that behaviour, among several people, and soft drop's regroup is too. **Ruling 4's acceptance extended to a room** (Q3, 2026-11-28) |
| 2 | **Drafting** | ADR 0038 D-7 (live riders in a room), ADR 0066 D-4, ADR 0067 D-3.8, ADR 0101 D-7 item 1; spike 0005 §1.4 found no granted US patent claiming a drafting model in a virtual cycling environment and recorded that as **not established** | Humans drafting humans in a room is ADR 0038 D-7's. Humans drafting bots, and bots drafting humans, in a room, is new. **Ruling 4's acceptance extended to a room** (Q3, 2026-11-28) |
| 3 | **An instructor leading a session** | Spike 0005 §4's *Lacks* table, read 2026-09-22: the element appears in four of the patents it read, and in each of its charts it sits beside other elements the spike found absent by construction (a recorded or archived class, a synchronising signal, a broadcast) | **Now present in a led room, not designed around.** Since the owner's answer to Q2, a person in the room may lead the line, setting its pace and its order (D-3.6 to D-3.9): that is the *leading* half of the element in so many words, and the maintainer flagged it as spike 0005's *instructor leading a session* when the owner ruled. What stays absent: no class is recorded, archived, offered or selected, no synchronising signal, no broadcast, no video or audio of the leader is carried or served, the leader sends no sentence or cue to anyone, and nobody is called an instructor or a coach (D-9.1; ADR 0028 D-7.1 and D-7.3 to D-7.6 kept). **Whether those absences still carry the distance is not this note's to say.** **It goes to counsel in #1234's brief** (Q3), and by the owner's second ruling the build and merge of #3434 and #3435 do not wait for the opinion: the owner accepts that risk. A room made without a leader keeps the row as ADR 0101 left it |
| 4 | **A cycling class offered and delivered from a server** | Spike 0005 §3.1 and §4's first thin margin: against the claim it found closest, the spike found the whole distance carried by one element, a class offered, selected and delivered as video and audio from a server, and warned that a design drifting toward serving course content erodes it | **This is the row a room's line moves most**, and a leader moves it further. A timed, structured session whose order the instance or a leader decides is nearer to a class than a free group ride is. What keeps the distance: no class is offered or selected, the course is still the rider's own route, no video and no audio is served, and every sentence is written on the rider's own device. **It goes to counsel in #1234's brief** (Q3), with row 3 |
| 5 | **A dynamically updating ranked list** | Spike 0005 §4's second thin margin; ADR 0051 D-6 | The line's order is not a ranking: it rotates by turns, carries no number but a role, and is the road order the frame already carries. No standings, no names, no W/kg (ADR 0051 D-3 kept) |
| 6 | **A synchronising signal embedded in content** | Spike 0005 §3.2 and §4 | The line's state is not embedded in content and starts or ends no collection of anyone's readings. ADR 0028 D-7.3 kept |
| 7 | **A competitor whose speed depends on the user's heart rate**; **automatic shifting or resistance to keep up with a group** | ADR 0101 D-7 rows 5 and 6, search excerpts only | Designed around as in the solo mode: no bot reads any heart rate, and nothing sets resistance (D-6) |
| 8 | **A synthesised coach voice** | ADR 0101 D-7 row 4, press summaries only | Voice chat in a room is people talking to each other in Discord. The cues are no voice at all (ruling 2). Unchanged |
| 9 | **Not searched** | — | Pending applications for any assignee, anything filed or granted since 2026-09-22, and any non-US right |

**Trainer safety is not relaxed by the answer to Q3.** An acceptance of patent risk is about what a
bot may do on a screen; it has never been, and is not here, permission for anything to reach a
trainer write (D-6).

**What the answer leaves standing**: no bot replays a recorded ride (ADR 0007 D4); no ghost enters
a room (ADR 0028 D-7.4); there is no ranking and no comparison against another person; and when
#1234's counsel opinion arrives (ADR 0051 D-6 put spike 0005 §5 Question B to it, by about
2027-01-15) it is read against this ADR, rows 3 and 4 above all. **The owner's second ruling, of
2026-11-29, answers whether #3434 and #3435 wait for that opinion: they do not.** The owner
approved the leader design of D-3.6 to D-3.9, said to build and merge #3434 and #3435 now, and
accepted the risk; the brief still goes to counsel.

### D-8 — Each earlier decision by name, and what happens to it

| Decision | Supersede, extend or keep | Why |
|---|---|---|
| **The owner's acceptance of 2026-09-28**, *"no bot pacer in rooms"* | **Superseded in part** (Q1): for a room of kind `ride` with a group line only. Kept for every race room, the lap race and any lone bot pacer (D-1.6) | The line's bots pace the line; nothing else in a room is a bot |
| **The same acceptance**, *"no keep-together in the first group ride"* | **Kept as written, and read as spent** (Q9) | It was about the first group ride, which shipped without one. A group line keeps together by its bots and by each device's cue; a plain group ride still has no keep-together |
| **ADR 0060 D-8 and D-14 Q3**, *"no bots in rooms"* | **Superseded in part** (Q1): for a room of kind `ride` with a group line only. A room race and a lap race stay riders only | D-8 was written for the lap race and asked whether bots might fill a small room; this answers that for a group ride and keeps the answer for races |
| **ADR 0067 D-5.1**, *"No bots in rooms"* | **Superseded in part** (Q1), as ADR 0060 D-8. **D-5.2 kept**, and is now load-bearing: the room runs the solo modules because they keep to it | D-5.2 was written so that *"a later room ADR does not reopen the model"*, and this one does not |
| **ADR 0028 D-7.2**, *"No instructor, and nobody leading a session"* | **Superseded in part for a group-ride room with a leader** (Q2, the owner's words): one person in the room may lead the line, setting its pace and its order (D-3.6 to D-3.9). **Kept** for every other room, for a group-line room made without a leader (where the room's rule sets the order and roles), and in a led room for everything but the pace and the order: nobody instructs, no words of one rider reach another through the app, nobody is called an instructor or a coach | The owner allowed a human ride leader on 2026-11-28. D-7 row 3 is now present and goes to counsel (Q3). There are no standings (D-3.9), and each device writes its own cues (D-2.3) |
| **Owner ruling 4 of 2026-11-26** (ADR 0101 D-0.4) | **Extended to a room for D-7 rows 1 and 2** (Q3). Rows 3 and 4 go to #1234's counsel brief, and the owner's second ruling (2026-11-29) accepts the risk of building and merging #3434 and #3435 before its opinion | The owner's answer to Q3, 2026-11-28 |
| **ADR 0101's Phase 2 drop and soft drop** (its *Not decided here*, #3311) | **Extended to a room** (Q4): offered in a room once Phase 2 builds them for the solo mode, no-drop the default | The owner's answer to Q4, 2026-11-28 |
| **ADR 0051 D-3**, a group ride has no list, no names and no standings | **Kept.** Its reasoning (*"ordering it would make one rider its leader"*) is met by D-7 row 5: the line's order is a rotation, not a ranking | A list of riders by rank would still be refused in a group ride |
| **ADR 0038 D-4**, the room computes every draft | **Kept**, and extended to bots: every bot's factor comes from the same room call | One draft model for every rider (ADR 0067 D-3, ADR 0101 D-3.2) |
| **ADR 0028 D-7.1, D-7.3 to D-7.6** | **Kept** | D-7 rows 4 to 6 |
| **ADR 0101** | **Extended to a room.** D-6 restated in D-6 above; D-3.8, D-4 and D-5 apply to each human. Its solo rules are unchanged: the 40 s come-round (D-3.2 here) and a ride leader (D-3.6) are a room's only, and its Q12 (*no string calls a bot a leader*) holds for every bot | ADR 0101's *Not decided here* left humans from a room to this phase |
| **ADR 0036 D-3 and D-7** | **Kept** | D-10 |

**No earlier ADR's body is edited** (ADR 0013). **The accepting commit (2026-11-28) appended one
dated entry to the `## Amendments` section of each of these**, pointing here, with the answers as
the owner gave them:

- **ADR 0060**: D-8 and D-14 Q3 are superseded for a room of kind `ride` with a group line; a room
  race and the lap race stay riders only.
- **ADR 0067**: D-5.1 is superseded the same way; D-5.2 is unchanged.
- **ADR 0028**: D-7.2 is superseded in part for a group-ride room with a leader, where one person
  may set the line's pace and order; it is kept otherwise, and D-7.1 and D-7.3 to D-7.6 are
  unchanged.
- **ADR 0038**: D-5's *"there is no bot pacer in rooms"* is no longer true of a group-line room;
  D-4 now covers bots.

### D-9 — Words, privacy and the saved ride

1. **The words** (ADR 0101 D-5.9, Q12): no string calls a bot or the room a leader, and **no
   string calls anyone an instructor or a coach, or anything a class or a session**. In a led room
   the one person who leads may be called **the ride leader**, and nothing else is; in a room made
   without a leader, the group has a pace and no leader, as in the solo mode. *The author's
   choice*, following the owner's own words for Q2.
2. **No location beyond what a room already shares** (ADR 0004 D): the line's part of the frame
   carries room rider numbers, phases, roles and a speed, and no coordinate, no distance the frame
   does not already carry, and no place name. A decode error about it names the field and the
   constraint and never a value that could be a coordinate.
3. **Cross-room and cross-rider exposure**: the line's state is sent only to the members of its
   own room, and every read by rider number or athlete id also filters on the room and its
   membership. #3434 proves it with a two-room fixture whose filter, mutated, turns the test red.
4. **The saved ride** (Q8): marked drafted (ADR 0101 Q14), with a `GroupRideFact` that
   carries a room marker, this rider's own log and presses, and **no other rider's id or number and
   no room id**. It carries no seed, because the seed is the room's (D-2.4), and it is not offered
   as a replay, because replaying it would need the other riders' traces, which the device does not
   have and must not keep.
5. **The debrief** says counts and durations of this rider's own ride only (ADR 0101 D-5.8).

### D-10 — The rider with no instance, and no paid service

1. **The solo mode stays complete with no instance** (CLAUDE.md §1 invariant (a); ADR 0036 D-3).
   Nothing in Phases 0 to 4 starts to need one, and `apps/web/src/privacy/no-network.test.ts`
   stays green **unmodified**: the room's traffic goes through the one module it admits (#777).
2. **No paid service is a prerequisite** (ADR 0036 D-7). The line runs in the room core that the
   self-hosted Node host runs; nothing requires the Durable Object host or any hosted service.
3. **A persisted setting gets a migration** (`docs/agents/instance.md`): the line's size and target
   speed are written on `room_course` when the room is made and read on every open, the drafting
   and lap-race precedent, and so are the drop rule (D-4.4) and whether the line is led (D-3.6).
   Who leads is the room's live state and is not persisted with any athlete id. The migration takes the next number under
   `apps/instance/src/store/migrations/` when #3434 is built, adds the columns as NULL for every room
   without a line with a CHECK that holds them together, is run by `node src/operator/cli.ts
   migrate`, and has a `down` that drops them, round-tripped on a real `node:sqlite` store in a
   test.
4. **Licence** (CLAUDE.md §3): the rules in `packages/domain` and `packages/physics`, the wire
   format in `packages/protocol` (`Apache-2.0`); the room in `apps/instance` and the client in
   `apps/web` (`AGPL-3.0-or-later`). No new dependency.

---

## Consequences

### What this enables

- #3433, #3434 and #3435 can be built against one statement of who computes what, what the room
  may send, the no-drop rule with several humans, the voice rule and the trainer gate cases.
- People in one room can learn a rotation together, with bots filling the gaps. A room may have a
  ride leader who sets the pace and the order; nobody else's words reach another rider through the
  app.
- A room can be a drop ride or a soft drop, once Phase 2 has built them, as well as no-drop.

### What this costs, stated plainly

- **No-drop is weaker with people in the line.** The room can ease its bots and nothing else. A
  strong human who does not ease rides away from a waiting line, and a line of humans only has no
  sweep at all (D-4.5).
- **In a no-drop room the slowest human sets the pace for everybody**, with no lower limit (Q4),
  whatever pace a leader sets. A room of mixed riders may spend much of its ride waiting; a drop
  room is the creator's other choice.
- **A strong human loses the front at 40 s** in a room (D-3.2), which the solo rider does not.
- **The voice rule cannot be fully promised until #2060 is measured** (D-5.3), and a room ride
  with voice on is quieter than one without.
- **A room's line is the nearest this project has come to a class** (D-7 row 4), and **a led
  line brings in the *instructor leading a session* element** (D-7 row 3). Both go to counsel;
  until the opinion, neither is a risk cleared. Rows 1 and 2 are a risk accepted, not a risk
  cleared.
- **Drop and soft drop in a room wait for Phase 2** (#3311): the room runs the solo rules, so it
  cannot offer them before the solo mode has them.
- **One more surface that must not reach a trainer**, nine new gate cases, and one more migration
  to keep.

### Constraints this places on other work

| Issue | What binds it |
|---|---|
| #3433 | D-2.4 to D-2.7: the line part of the frame with the leader's room number in a led room, the rules version, the drop rule and whether the line is led in the welcome, bots flagged under room numbers, presses and a leader's pace and order as inputs, no seed on the wire, nothing per rider; D-6.6 and D-9.2 |
| #3434 | D-2.1, D-2.2, D-3, D-4, D-9.3, D-10.3: the same rules, several humans as a domain change first, the 40 s come-round, give way from the back, the ride leader (who leads, the pace and order only from the leader's connection, the hand-over to the longest-present human), no-drop waiting for the slowest by default, drop and soft drop once #3311 has built them, only bots ease, the two-room fixture, the migration; gate cases G-1 to G-3 and G-9 |
| #3435 | D-2.3, D-3.7, D-5, D-9.1, D-9.4: cues on the device only, the leader's pace step and order controls and who leads shown from the line's state, the drop rule chosen at setup, the voice rule and #2060 first, the saved ride with a room marker and no other rider; gate cases G-4 to G-8; the existing gates unmodified (D-6.8); `no-network.test.ts` unmodified (D-10.1) |

### Not decided here

- **A double paceline, crosswind and echelons in a room** (#3312, #3313): each needs the solo
  phase's decision first.
- **A model-written line in a room** (#3315).
- **Bots in a race room or the lap race's room**, which stay riders only (Q1). A later ADR may
  revisit it.
- **A public room with a line.** A public room owes ADR 0028 D-6's moderation and identity
  prerequisites as any public room does, and nothing here changes them.

---

## What the owner decided

**Twelve questions, each put with a recommended answer, all answered by the owner on 2026-11-28**
on this ADR's pull request ([#3464](https://github.com/openzigs/onyourleft/pull/3464#issuecomment-7248542946)). Q1 to Q8 are #3432's, restated with their evidence; Q9
to Q12 were found in writing it. The *Owner's answer* column quotes or closely restates the
owner's comment. **Q2 and Q4 depart from the recommendation**, and the decisions above follow the
answers.

| # | Question | Recommended answer | Evidence | Where | Owner's answer (2026-11-28) |
|---|---|---|---|---|---|
| **Q1** | Bots in a room? | **Supersede** *"no bot pacer in rooms"* (2026-09-28), ADR 0060 D-8 and ADR 0067 D-5.1 **for a room of kind `ride` with a group line only**. Race rooms and the lap race stay riders only | ADR 0060 D-8 asked exactly this and was answered *"Not now"*; ADR 0067 D-5.2 was written so a room could run the rules later | D-1, D-8 | **Accepted as recommended**: *"yes: bots in rooms of kind `ride` with a group line only. Race rooms and the lap race stay riders only."* |
| **Q2** | ADR 0028 D-7.2, *"nobody leading a session"*? | **Keep it for people.** No human leads, nothing is called a leader or instructor (ADR 0101 Q12), there are no standings, and each device writes its own cues from the line's state. Supersede it only so far that the room's rule runs the bots and the rotation | Spike 0005 re-read: D-7 row 3 | D-2, D-8, D-9.1 | **Changed**: *"a human ride leader is allowed"* (this departs from the recommendation). *"A person in the room may lead: set the line's pace and order."* The maintainer flagged it as spike 0005's *instructor leading a session* element, so it goes to the counsel brief with Q3, and *"ADR 0028 D-7.2 is superseded in part for a group-ride room with a leader."* D-3.6 to D-3.9, D-7 row 3, D-8 and D-9.1 are written to it |
| **Q3** | Does ruling 4's patent-risk acceptance reach a room? | **The owner's decision.** Recommended: decide now whether to extend it to rows 1 and 2 of D-7 in a room (a waiting line and bots that draft and are drafted), and **add row 4 (the class element) to #1234's counsel brief**, so the opinion expected about 2027-01-15 reads the room's line. Whether #3434 and #3435 may merge before that opinion is the owner's (answered by the second ruling, below); #3433 builds a message format only and ships nothing on its own | ADR 0101 D-7 row 3 is the one row the solo mode stayed clear of; spike 0005 §4's first thin margin is the class element | D-7 | **Accepted, with row 3 added**: *"extend ruling 4's patent-risk acceptance to rooms (D-7 rows 1 and 2), and add rows 3 (a human leader) and 4 (the class element) to #1234's counsel brief."* The owner's second ruling (2026-11-29, 02:39Z): *"build and merge #3434/#3435 now, without waiting for #1234's opinion. The owner accepts the risk; the brief still goes to counsel."* The leader design of D-3.6 to D-3.9 is approved (D-7) |
| **Q4** | No-drop with several humans? | The line **waits for the slowest human, with no lower limit**, and is paced to the slowest remembered pace. **Drop and soft drop are not offered in a room** in the first build | Ruling 3 and ADR 0101's amendment of 2026-11-27 | D-4 | **Changed**: *"drop rides are allowed in rooms too"* (this departs from the recommendation). *"No-drop stays the default, and the line waits for the slowest human with no lower limit. Drop and soft drop are offered in a room."* D-4.1 and D-4.4 are written to it |
| **Q5** | Line size, and bots giving way? | The room's creator sets **a line of 4 to 8**. Bots fill it and **leave from the back** as humans join. A room with that many humans has no bots, and **the room's capacity is the line's size**, so a further human is refused as `room-full` | `ROTATION_LINE_MOST` = 8; a room otherwise holds up to 100 | D-1.1, D-3.5 | **Accepted as recommended**: *"4–8, set by the creator. Bots give way from the back, and the room is full at the line's size."* |
| **Q6** | A human on the front who does not pull off? | **The solo grace**, 30 s and then 10 s (`ROTATION_RIDER_PULL_MS`, `ROTATION_RIDER_GRACE_MS`), **and then the line comes round**, as the fade rule does today. In a room only: the solo rule is unchanged | `rotation.ts`: today a strong solo rider who never presses keeps the front | D-3.2 | **Accepted as recommended**: *"the solo grace (30 s, then 10 s), then the line comes round, in rooms only."* |
| **Q7** | Cues beside voice chat? | With voice on (the room's welcome carries a voice link), **the HUD line is unchanged, event sounds play quieter, corrections are silent, and no cue ever mutes or ducks a voice** | Voice is Discord in another app; the app cannot hear speech (spike 0017) | D-5 | **Accepted as recommended**: *"with voice on: the HUD unchanged, event sounds quieter, corrections silent, and nothing ducks a voice."* |
| **Q8** | The saved ride? | **Marked drafted** (ADR 0101 Q14), with a `GroupRideFact` that keeps **a room marker and no other rider's id**, no room id and no seed, and is not offered as a replay | `records.ts` §`GroupRideFact` | D-9.4 | **Accepted as recommended**: *"marked drafted, with a room marker and no other rider's id; not a replay."* |
| **Q9** | Is *"no keep-together in the first group ride"* (2026-09-28) read as spent? | **Yes.** It was about the first group ride, which shipped. A plain group ride still has no keep-together; a group line keeps together by its bots | The 2026-09-28 comment on #16 | D-8 | **Accepted as recommended**: *"spent."* |
| **Q10** | A line of humans only, with no bot? | **Allowed**, and the setup says in words that with no bot no-drop is the cue alone. *The author's.* The alternative is to keep one bot as the sweep whatever the number of humans, which lowers the line's human capacity by one | D-4.2: the room eases only bots | D-4.5 | **Accepted as recommended**: *"a humans-only line is allowed; the setup says no-drop is cue-only."* |
| **Q11** | Every human sitting in, and no bot to pull? | **No rotation then**: whoever is on the front stays until they press or fade, and no device says a pull is due. *The author's* | `rotation.ts`: a rider who sits in is never put on the front | D-3.4 | **Accepted as recommended**: *"no rotation when nobody can pull."* |
| **Q12** | Must #2060's audio-focus measurement come before #3435 merges? | **Yes.** Q7's *"no cue ever mutes or ducks a voice"* cannot be promised until it is known whether the WebView takes audio focus. If it does, cue sounds are off in a voice room until that is fixed. *The author's* | #2060 is open | D-5.3 | **Accepted as recommended**: *"measure audio focus (#2060) before #3435 merges."* |

---

## What would make this ADR wrong

- **The room cannot run the solo rules exactly.** #3434's comparison of the room's line log with
  the solo mode's is the test. If they differ, the room runs a copy, and D-2.1 is false.
- **A room ride with a waiting line feels like being held back by a stranger.** Then Q4's answer is
  a product question to put again, not a tuning matter.
- **The line's order is read as a ranking**, by a rider or by counsel. Then D-7 row 5 and ADR 0051
  D-3's reasoning have to be read again.
- **#1234's opinion, or any first-hand reading of a claim, finds a led line, or any line, too
  near a class or a session led by somebody** (D-7 rows 3 and 4). The owner decides again, and the
  ride leader is the first thing to reconsider.
- **A leader's pace is felt as being told what to do by a stranger**, or leadership passing to
  the longest-present human surprises the room. Then D-3.6 and D-3.8 are product questions to put
  again.
- **#2060 finds that a cue takes audio focus** and that cannot be avoided. Then D-5.2's last clause
  holds only with cue sounds off in a voice room.
- **Anyone reads D-7 as clearance.** It is a note of earlier spikes, re-read by an engineer on one
  day.

---

## Amendments

Appended under [ADR 0013](0013-adr-amendments.md). Nothing above this line has been edited.

- **2026-12-20** — **D-7 row 4's statement that in a room *"the course is still the rider's own
  route"* is no longer always true.** By [ADR 0115](0115-every-built-in-course-may-be-a-rooms-course.md)
  ([#4590](https://github.com/openzigs/onyourleft/issues/4590)), **Accepted** by the owner on that date, on their ruling of the same day: *"All courses should allow group rides."* A room's course may be a course the app ships,
  named to the instance by its id. The rest of what row 4 says keeps the distance still holds: no
  class is offered or selected, no video and no audio is served, and no course content is served
  from an instance. Row 4 is a note of risk and stays one; ADR 0115 D-7 clears nothing. Nothing
  else in this ADR changes. This entry is a pointer.
- **2026-12-30** — **D-1.6, and D-8's rows *"no bot pacer in rooms"* and *"no keep-together in the first
  group ride"*, are superseded in part by [ADR 0128](0128-upcoming-group-rides-and-races-and-results-a-rider-opts-in-to.md)**
  ([#5111](https://github.com/openzigs/onyourleft/issues/5111)), **Accepted** by the maintainer on that date, for a ride with a pacer alone: it may have one
  marked bot with no line, and may keep its riders near it by a bounded factor on how fast the road passes,
  which is offered to nobody before it has been ridden on a real trainer. **A room with a line is
  unchanged, D-4.2 included, and so is a ride with neither.** **Nothing of it is built yet, so what the app and an instance do today is unchanged.** This entry only
  points there; nothing else in this ADR changes.
