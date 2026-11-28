# ADR 0104: Bots and a group line in a room — the room runs the line, each device writes its own cues, and nothing a room sends reaches a trainer

- **Status**: **Proposed, 2026-11-28**, for the owner. **Nothing in it is decided until the owner
  accepts it** on its pull request. Every decision below says which owner question (Q1 to Q12, in
  *What the owner has not decided*) it rests on, and each question carries a recommended answer
  **the owner has not given**. **Nothing is built by this ADR**: #3433 (the protocol), #3434 (the
  room) and #3435 (the client) build Phase 5, and each is revised to this ADR once it is accepted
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
- **Supersedes, in part and only once accepted** (D-8 has the table and the exact pointers):
  - **the owner's acceptance of 2026-09-28**, its clause *"no bot pacer in rooms"* (quoted in
    [ADR 0038](0038-drafting-in-the-first-multiplayer-release.md)'s Context), for a room of kind
    `ride` with a group line only (Q1);
  - [ADR 0060](0060-the-lap-race-effort-distance-and-a-bounded-race-offset.md) **D-8** and its
    **D-14 Q3** (*"Not now: no bots in rooms"*), for the same rooms only (Q1);
  - [ADR 0067](0067-lap-race-bots-race-with-a-strategy-that-reads-the-race.md) **D-5.1** (*"No
    bots in rooms"*), for the same rooms only (Q1). **D-5.2 is kept** and is what lets a room run
    the solo rules;
  - [ADR 0028](0028-racing-fairness.md) **D-7.2** (*"No instructor, and nobody leading a
    session"*), **in part**: it is kept for every person, and the room's rule, which is not a
    person, may set the line's order and roles (Q2)
- **Keeps, by name**: ADR 0028 D-7.1 and D-7.3 to D-7.6; [ADR 0051](0051-live-race-standings.md)
  D-3 (a group ride has no list, no names and no standings); ADR 0038 D-4 (the room computes every
  draft); [ADR 0101](0101-the-ai-group-ride.md) D-6, restated for a room in D-6 below; and
  [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3's four invariants and D-7
- **Puts to the owner**: whether **owner ruling 4 of 2026-11-26** (ADR 0101 D-0.4), the
  patent-risk acceptance for group-ride bots and a waiting group, reaches a room (Q3). It is
  **not** assumed here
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
   having no room.
4. **Owner ruling 4 of 2026-11-26** extends the patent-risk acceptance to *"group-ride bots and a
   waiting group"*. It was made for the solo mode, and ADR 0101 records it there. Whether it reaches
   a room is the owner's, and this ADR does not assume it (Q3).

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

**How to read this section.** Every decision is the author's draft. A sentence that rests on an
open question says *proposed* and names it. **None of Q1 to Q12 is decided here.**

### D-1 — What a group line in a room is

1. **A room of kind `ride` with a group line**: the solo mode's paceline (ADR 0101 D-1, D-3), with
   the room's humans in it and bots filling it to a size the room's creator sets (*proposed*, Q5).
2. **A setting the creator chooses when the room is made, off by default and fixed for the room's
   life**, as drafting (#787) and a lap race (#1909) are. It is told to every rider before they
   join (the welcome's `roomConfig`).
3. **Only a room of kind `ride`.** A room race and a lap race stay **riders only** (*proposed*, Q1),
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
   per rider: no cue kind, no sentence, no correction and no gap (#3433, #3435).
4. **The line's state rides in the frame**, as one optional part of it (*proposed* for #3433):
   the tick, the phase, the order front first by room rider number, one role per member, the
   member aside and the group's speed. In the frame and not a message of its own, because the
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
   at all.

### D-3 — The line with several humans

1. **The rotation is the solo mode's** (ADR 0101 D-3), with every human a member like the solo
   rider. A human's pull is `ROTATION_RIDER_PULL_MS` with a visible countdown, and a human may end
   it early at any time.
2. **A human on the front who does not pull off** (*proposed*, Q6): the pull-off is asked at 30 s
   and once more at 40 s, as in the solo mode, and **at 40 s the line comes round** as though the
   human had pressed. In the solo mode the rule is unchanged: a rider who never presses and never
   fades keeps the front there. In a room, keeping it would deny every other human their turn.
3. **A human who keeps going after the line comes round is ahead of the line**, and the solo rule
   for a rider off the front holds (ADR 0101 D-3.8, Q11): the line does not chase, one cue on that
   rider's device, and the front bot holds its pace. **No human's physics is moved** to keep a line.
4. **A human may sit in** (ADR 0101 D-3.7). The bot behind them pulls through in their place.
   **With no bot left to pull and every human sitting in** (*proposed*, Q11), the line keeps no
   rotation: whoever is on the front stays there until they press or fade, and no device says a
   pull is due. Sitting in is a role every member can see, as their place on the road already is.
5. **Bots fill the line and give way** (*proposed*, Q5): a human who joins takes a bot's place, and
   the bot that leaves is the one at the back of the line within one decision window. A human who
   leaves is replaced by a bot at the back. The order stays whole throughout.

### D-4 — No-drop with several humans

1. **The line waits for the slowest human** (*proposed*, Q4), with **no lower limit** (ADR 0101
   D-0.3 and its amendment of 2026-11-27), and is paced to **the slowest remembered pace** among
   the humans it has waited for.
2. **Only bots ease.** The room changes what its bots do and nothing else. It never moves a human,
   never changes a human's speed and never tethers anybody's physics (ADR 0101 D-4.5). Every other
   human's device shows the `regroup` cue from the line's phase; whether that human eases is theirs.
3. **A human who rides away from a waiting line is off the front** (D-3.3). The line does not
   chase them and does not leave the slowest human to follow them.
4. **Drop and soft drop are not offered in a room** in the first build (*proposed*, Q4). ADR 0101
   left them to Phase 2 for the solo mode (#3311).
5. **A line with no bot** (*proposed*, Q10): a line of as many humans as its size has no sweep and
   no bot to ease, so no-drop is the phase and each device's `regroup` cue, and nothing else. The
   setup says so in words before the room is made.
6. **The rider who stops pedalling**: as ADR 0101 D-4.4, the line waits, and that rider's own
   auto-pause governs that rider's recording. A human who leaves the room is no longer waited for.

### D-5 — Cues beside voice chat

1. **What "voice on" means here.** Voice in a room is a Discord channel in another app (spike
   0017 option A, `room-voice.ts`). **The app cannot hear speech and cannot tell whether the rider
   is in the call.** So "voice on" is a fact the device does know: **the room's welcome carries a
   voice link** (`Welcome.voiceInvite`), and the rule holds for the whole ride in that room.
2. **The rule** (*proposed*, Q7): with voice on, **the HUD line is unchanged**, every event cue
   still plays its sound **at a lower level** (a share of the cue level, a feel parameter the owner
   sets by ear on #3435's ride), **corrections play no sound** (their sentences stay on the HUD
   line, as every sounded kind's does: ADR 0101 D-5.3), and **no cue ever mutes, pauses or ducks a
   voice**.
3. **The last clause is not yet in the app's power to promise.** If the WebView takes audio focus
   for Web Audio output, a cue sound could pause or duck Discord. That is #2060's open measurement.
   **#3435 does not merge until #2060 has measured it on a device** (*proposed*, Q12); if a cue does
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
   room, and the room's answer reaches the line's state and nothing else.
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

**The gate cases #3435 must add** (in `apps/web`, on the shared `cannot-reach-trainer-testing.ts`
and the #44 simulator's FTMS control point, read back as octets as the existing gates read them):

- **G-4** — **A worst-case room group-line ride sends the same trainer writes, write for write and
  in order, as the same room ride with no line at the same draft factors**: pulls taken and ended
  by a press, sit-in toggled, gapped, off the back, a wait to a stop, a regroup over a climb, and a
  bot giving way to a human mid-ride. It is a new room case, not a change to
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
a note of what earlier readings found and where a room changes the picture, for the owner's
decision in Q3. **No claim text is reproduced here, and no claim was read first-hand for this
ADR.** Each row says what it rests on. A statement about what a patent claims is not made here
beyond pointing at the dated reading that made it (ADR 0007 D7).

| # | Risk | What it rests on | Bearing on a room's group line |
|---|---|---|---|
| 1 | **A partner that slows when the user lags** | Spike 0032 §4.4, read first-hand on its own date; ADR 0101 D-7 row 1. Not re-read here | The line that waits for the slowest human is that behaviour, among several people. Ruling 4 accepted it for the solo mode; Q3 asks whether it reaches a room |
| 2 | **Drafting** | ADR 0038 D-7 (live riders in a room), ADR 0066 D-4, ADR 0067 D-3.8, ADR 0101 D-7 item 1; spike 0005 §1.4 found no granted US patent claiming a drafting model in a virtual cycling environment and recorded that as **not established** | Humans drafting humans in a room is ADR 0038 D-7's. Humans drafting bots, and bots drafting humans, in a room, is new, and is in Q3 |
| 3 | **An instructor leading a session** | Spike 0005 §4's *Lacks* table, read 2026-09-22: the element appears in four of the patents it read, and in each of its charts it sits beside other elements the spike found absent by construction (a recorded or archived class, a synchronising signal, a broadcast) | The room's rule, not a person, sets the order and the roles. No person leads, no video or voice of the room instructs, and nothing is called a leader, instructor or coach (D-9). The other elements stay absent (ADR 0028 D-7.1 and D-7.3 to D-7.6 kept). The author's reading is that the row's distance rests on those other elements as much as on the word *leading*, which is why ADR 0028 D-7.2 is kept for people and narrowed only for the rule (Q2) |
| 4 | **A cycling class offered and delivered from a server** | Spike 0005 §3.1 and §4's first thin margin: against the claim it found closest, the spike found the whole distance carried by one element, a class offered, selected and delivered as video and audio from a server, and warned that a design drifting toward serving course content erodes it | **This is the row a room's line moves most.** A timed, structured session whose order the instance decides is nearer to a class than a free group ride is. What keeps the distance: no class is offered or selected, the course is still the rider's own route, no video and no audio is served, and every sentence is written on the rider's own device. Q3 recommends that this row go to counsel in #1234's brief |
| 5 | **A dynamically updating ranked list** | Spike 0005 §4's second thin margin; ADR 0051 D-6 | The line's order is not a ranking: it rotates by turns, carries no number but a role, and is the road order the frame already carries. No standings, no names, no W/kg (ADR 0051 D-3 kept) |
| 6 | **A synchronising signal embedded in content** | Spike 0005 §3.2 and §4 | The line's state is not embedded in content and starts or ends no collection of anyone's readings. ADR 0028 D-7.3 kept |
| 7 | **A competitor whose speed depends on the user's heart rate**; **automatic shifting or resistance to keep up with a group** | ADR 0101 D-7 rows 5 and 6, search excerpts only | Designed around as in the solo mode: no bot reads any heart rate, and nothing sets resistance (D-6) |
| 8 | **A synthesised coach voice** | ADR 0101 D-7 row 4, press summaries only | Voice chat in a room is people talking to each other in Discord. The cues are no voice at all (ruling 2). Unchanged |
| 9 | **Not searched** | — | Pending applications for any assignee, anything filed or granted since 2026-09-22, and any non-US right |

**Trainer safety is not relaxed by any answer to Q3.** An acceptance of patent risk is about what a
bot may do on a screen; it has never been, and is not here, permission for anything to reach a
trainer write (D-6).

**What any answer leaves standing**: no bot replays a recorded ride (ADR 0007 D4); no ghost enters a
room (ADR 0028 D-7.4); there is no ranking and no comparison against another person; and when
#1234's counsel opinion arrives (ADR 0051 D-6 put spike 0005 §5 Question B to it, by about
2027-01-15) it is read against this ADR too.

### D-8 — Each earlier decision by name, and what happens to it

| Decision | Supersede, extend or keep | Why |
|---|---|---|
| **The owner's acceptance of 2026-09-28**, *"no bot pacer in rooms"* | **Superseded in part** (Q1): for a room of kind `ride` with a group line only. Kept for every race room, the lap race and any lone bot pacer (D-1.6) | The line's bots pace the line; nothing else in a room is a bot |
| **The same acceptance**, *"no keep-together in the first group ride"* | **Kept as written, and read as spent** (Q9) | It was about the first group ride, which shipped without one. A group line keeps together by its bots and by each device's cue; a plain group ride still has no keep-together |
| **ADR 0060 D-8 and D-14 Q3**, *"no bots in rooms"* | **Superseded in part** (Q1): for a room of kind `ride` with a group line only. A room race and a lap race stay riders only | D-8 was written for the lap race and asked whether bots might fill a small room; this answers that for a group ride and keeps the answer for races |
| **ADR 0067 D-5.1**, *"No bots in rooms"* | **Superseded in part** (Q1), as ADR 0060 D-8. **D-5.2 kept**, and is now load-bearing: the room runs the solo modules because they keep to it | D-5.2 was written so that *"a later room ADR does not reopen the model"*, and this one does not |
| **ADR 0028 D-7.2**, *"No instructor, and nobody leading a session"* | **Kept for every person; superseded in part for the rule** (Q2): the room's rule may set a group line's order and roles | Spike 0005 re-read: D-7 row 3. No person leads, nothing is called a leader or instructor (ADR 0101 Q12), there are no standings, and each device writes its own cues |
| **Owner ruling 4 of 2026-11-26** (ADR 0101 D-0.4) | **Not extended by this ADR.** The owner's, in Q3 | It was made for the solo mode |
| **ADR 0051 D-3**, a group ride has no list, no names and no standings | **Kept.** Its reasoning (*"ordering it would make one rider its leader"*) is met by D-7 row 5: the line's order is a rotation, not a ranking | A list of riders by rank would still be refused in a group ride |
| **ADR 0038 D-4**, the room computes every draft | **Kept**, and extended to bots: every bot's factor comes from the same room call | One draft model for every rider (ADR 0067 D-3, ADR 0101 D-3.2) |
| **ADR 0028 D-7.1, D-7.3 to D-7.6** | **Kept** | D-7 rows 4 to 6 |
| **ADR 0101** | **Extended to a room.** D-6 restated in D-6 above; D-3.8, D-4 and D-5 apply to each human. Its solo rules are unchanged: the 40 s come-round (D-3.2 here) is a room's only | ADR 0101's *Not decided here* left humans from a room to this phase |
| **ADR 0036 D-3 and D-7** | **Kept** | D-10 |

**No earlier ADR's body is edited**, and no `## Amendments` entry is added in this pull request,
because no statement is false until the owner accepts this ADR (ADR 0013 D-3). **When the owner
accepts it**, the accepting commit appends one dated entry to each of these, pointing here, with the
answers as given:

- **ADR 0060**: D-8 and D-14 Q3 are superseded for a room of kind `ride` with a group line; a room
  race and the lap race stay riders only.
- **ADR 0067**: D-5.1 is superseded the same way; D-5.2 is unchanged.
- **ADR 0028**: D-7.2 is kept for every person and narrowed for the room's rule in a group line;
  D-7.1 and D-7.3 to D-7.6 are unchanged.
- **ADR 0038**: D-5's *"there is no bot pacer in rooms"* is no longer true of a group-line room;
  D-4 now covers bots.

If the owner changes an answer, the entries follow the answer as given.

### D-9 — Words, privacy and the saved ride

1. **The words** (ADR 0101 D-5.9, Q12): the group has a pace and no leader. No string calls a bot,
   a human or the room a leader, an instructor or a coach, and nothing is called a class or a
   session.
2. **No location beyond what a room already shares** (ADR 0004 D): the line's part of the frame
   carries room rider numbers, phases, roles and a speed, and no coordinate, no distance the frame
   does not already carry, and no place name. A decode error about it names the field and the
   constraint and never a value that could be a coordinate.
3. **Cross-room and cross-rider exposure**: the line's state is sent only to the members of its
   own room, and every read by rider number or athlete id also filters on the room and its
   membership. #3434 proves it with a two-room fixture whose filter, mutated, turns the test red.
4. **The saved ride** (*proposed*, Q8): marked drafted (ADR 0101 Q14), with a `GroupRideFact` that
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
   and lap-race precedent. The migration takes the next number under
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
- People in one room can learn a rotation together, with bots filling the gaps, without any of them
  being told what to do by another.

### What this costs, stated plainly

- **No-drop is weaker with people in the line.** The room can ease its bots and nothing else. A
  strong human who does not ease rides away from a waiting line, and a line of humans only has no
  sweep at all (D-4.5).
- **The slowest human sets the pace for everybody**, with no lower limit (Q4). A room of mixed
  riders may spend much of its ride waiting.
- **A strong human loses the front at 40 s** in a room (D-3.2), which the solo rider does not.
- **The voice rule cannot be fully promised until #2060 is measured** (D-5.3), and a room ride
  with voice on is quieter than one without.
- **A room's line is the nearest this project has come to a class** (D-7 row 4). If the owner
  extends the acceptance without counsel, that is a risk accepted, not a risk cleared.
- **One more surface that must not reach a trainer**, eight new gate cases, and one more migration
  to keep.

### Constraints this places on other work

| Issue | What binds it |
|---|---|
| #3433 | D-2.4 to D-2.7: the line part of the frame, the rules version in the welcome, bots flagged under room numbers, presses as inputs, no seed on the wire, nothing per rider; D-6.6 and D-9.2 |
| #3434 | D-2.1, D-2.2, D-3, D-4, D-9.3, D-10.3: the same rules, several humans as a domain change first, the 40 s come-round, give way from the back, wait for the slowest, only bots ease, the two-room fixture, the migration; gate cases G-1 to G-3 |
| #3435 | D-2.3, D-5, D-9.4: cues on the device only, the voice rule and #2060 first, the saved ride with a room marker and no other rider; gate cases G-4 to G-8; the existing gates unmodified (D-6.8); `no-network.test.ts` unmodified (D-10.1) |

### Not decided here

- **A double paceline, crosswind and echelons in a room** (#3312, #3313): each needs the solo
  phase's decision first.
- **A model-written line in a room** (#3315).
- **Bots in a race room or the lap race's room**, which stay riders only (Q1). A later ADR may
  revisit it.
- **A public room with a line.** A public room owes ADR 0028 D-6's moderation and identity
  prerequisites as any public room does, and nothing here changes them.

---

## What the owner has not decided

⚠️ **Twelve questions, each with a recommended answer. Every one is awaiting the owner, and none is
decided by this ADR.** Q1 to Q8 are #3432's, restated with their evidence; Q9 to Q12 were found in
writing it. The owner accepts or changes each on this ADR's pull request, and the answers are
recorded here when it is accepted. **This ADR stays Proposed until then.**

| # | Question | Recommended answer | Evidence | Where | Status |
|---|---|---|---|---|---|
| **Q1** | Bots in a room? | **Supersede** *"no bot pacer in rooms"* (2026-09-28), ADR 0060 D-8 and ADR 0067 D-5.1 **for a room of kind `ride` with a group line only**. Race rooms and the lap race stay riders only | ADR 0060 D-8 asked exactly this and was answered *"Not now"*; ADR 0067 D-5.2 was written so a room could run the rules later | D-1, D-8 | Awaiting the owner |
| **Q2** | ADR 0028 D-7.2, *"nobody leading a session"*? | **Keep it for people.** No human leads, nothing is called a leader or instructor (ADR 0101 Q12), there are no standings, and each device writes its own cues from the line's state. Supersede it only so far that the room's rule runs the bots and the rotation | Spike 0005 re-read: D-7 row 3 | D-2, D-8, D-9.1 | Awaiting the owner |
| **Q3** | Does ruling 4's patent-risk acceptance reach a room? | **The owner's decision.** Recommended: decide now whether to extend it to rows 1 and 2 of D-7 in a room (a waiting line and bots that draft and are drafted), and **add row 4 (the class element) to #1234's counsel brief**, so the opinion expected about 2027-01-15 reads the room's line. Whether #3434 and #3435 may merge before that opinion is the owner's; #3433 builds a message format only and ships nothing on its own | ADR 0101 D-7 row 3 is the one row the solo mode stayed clear of; spike 0005 §4's first thin margin is the class element | D-7 | Awaiting the owner |
| **Q4** | No-drop with several humans? | The line **waits for the slowest human, with no lower limit**, and is paced to the slowest remembered pace. **Drop and soft drop are not offered in a room** in the first build | Ruling 3 and ADR 0101's amendment of 2026-11-27 | D-4 | Awaiting the owner |
| **Q5** | Line size, and bots giving way? | The room's creator sets **a line of 4 to 8**. Bots fill it and **leave from the back** as humans join. A room with that many humans has no bots, and **the room's capacity is the line's size**, so a further human is refused as `room-full` | `ROTATION_LINE_MOST` = 8; a room otherwise holds up to 100 | D-1.1, D-3.5 | Awaiting the owner |
| **Q6** | A human on the front who does not pull off? | **The solo grace**, 30 s and then 10 s (`ROTATION_RIDER_PULL_MS`, `ROTATION_RIDER_GRACE_MS`), **and then the line comes round**, as the fade rule does today. In a room only: the solo rule is unchanged | `rotation.ts`: today a strong solo rider who never presses keeps the front | D-3.2 | Awaiting the owner |
| **Q7** | Cues beside voice chat? | With voice on (the room's welcome carries a voice link), **the HUD line is unchanged, event sounds play quieter, corrections are silent, and no cue ever mutes or ducks a voice** | Voice is Discord in another app; the app cannot hear speech (spike 0017) | D-5 | Awaiting the owner |
| **Q8** | The saved ride? | **Marked drafted** (ADR 0101 Q14), with a `GroupRideFact` that keeps **a room marker and no other rider's id**, no room id and no seed, and is not offered as a replay | `records.ts` §`GroupRideFact` | D-9.4 | Awaiting the owner |
| **Q9** | Is *"no keep-together in the first group ride"* (2026-09-28) read as spent? | **Yes.** It was about the first group ride, which shipped. A plain group ride still has no keep-together; a group line keeps together by its bots | The 2026-09-28 comment on #16 | D-8 | Awaiting the owner |
| **Q10** | A line of humans only, with no bot? | **Allowed**, and the setup says in words that with no bot no-drop is the cue alone. *The author's.* The alternative is to keep one bot as the sweep whatever the number of humans, which lowers the line's human capacity by one | D-4.2: the room eases only bots | D-4.5 | Awaiting the owner |
| **Q11** | Every human sitting in, and no bot to pull? | **No rotation then**: whoever is on the front stays until they press or fade, and no device says a pull is due. *The author's* | `rotation.ts`: a rider who sits in is never put on the front | D-3.4 | Awaiting the owner |
| **Q12** | Must #2060's audio-focus measurement come before #3435 merges? | **Yes.** Q7's *"no cue ever mutes or ducks a voice"* cannot be promised until it is known whether the WebView takes audio focus. If it does, cue sounds are off in a voice room until that is fixed. *The author's* | #2060 is open | D-5.3 | Awaiting the owner |

---

## What would make this ADR wrong

- **The room cannot run the solo rules exactly.** #3434's comparison of the room's line log with
  the solo mode's is the test. If they differ, the room runs a copy, and D-2.1 is false.
- **A room ride with a waiting line feels like being held back by a stranger.** Then Q4's answer is
  a product question to put again, not a tuning matter.
- **The line's order is read as a ranking**, by a rider or by counsel. Then D-7 row 5 and ADR 0051
  D-3's reasoning have to be read again.
- **#1234's opinion, or any first-hand reading of a claim, puts the line nearer to a class or a
  session led by somebody than D-7 rows 3 and 4 say.** The owner decides again.
- **#2060 finds that a cue takes audio focus** and that cannot be avoided. Then D-5.2's last clause
  holds only with cue sounds off in a voice room.
- **Anyone reads D-7 as clearance.** It is a note of earlier spikes, re-read by an engineer on one
  day.
