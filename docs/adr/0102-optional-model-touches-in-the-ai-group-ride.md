# ADR 0102: Optional model touches in the AI group ride — one screened line between rotations, and counts for the write-up

- **Status**: **Accepted, 2026-11-28**, by the owner, on its pull request
  ([#3459](https://github.com/openzigs/onyourleft/pull/3459#issuecomment-7248504833)): *"the Phase 6
  ADR (optional model touches) is **accepted** as proposed. Mark it Accepted. Building waits for
  Phase 2."* **Q1 to Q9** in D-9 are accepted as recommended; each row's status reads accepted.
  **Nothing is built by this ADR**, and nothing is built before Phase 2: #3437 and #3438 build the
  line, #3439 and #3440 the write-up's counts, and each is revised to the accepted ADR first
- **Date**: 2026-11-28
- **Deciders**: **the owner**, who answers D-9. **The author** drafted everything else; a figure or
  rule the author chose is marked *the author's choice* where it is made
- **Issue**: [#3436](https://github.com/openzigs/onyourleft/issues/3436), Phase 6 of the epic
  [#3296](https://github.com/openzigs/onyourleft/issues/3296), split from the placeholder
  [#3315](https://github.com/openzigs/onyourleft/issues/3315) (*"It needs its own ADR extending ADR
  0072 and ADR 0083 to this mode"*)
- **Number**: **0102**. On 2026-11-28 `main` (`160e92a97`) holds no `docs/adr/` file numbered above
  0101, and `docs/agents/conventions.md` §7, `docs/agents/adr-numbering.md` and
  `docs/architecture.md` each give 0102 as the next free number. Checked before writing: no open
  pull request adds an ADR file numbered above 0101 (0098 is claimed by the open pull request
  [#2966](https://github.com/openzigs/onyourleft/pull/2966)),
  and no open issue claims 0102. The next free number is then **0103**
- **Supersedes**: in part, since its acceptance on 2026-11-28,
  [ADR 0101](0101-the-ai-group-ride.md) **D-1.2**'s *"every sentence the rider is shown is written
  in this repository"*, for a group ride the rider has chosen to ride with the line on (D-1), and
  only for the one line D-2 to D-5 bound. D-8 says why the `## Amendments` entry on ADR 0101 waits
  for #3438, which builds the line
- **Extends, by decision number**:
  - [ADR 0072](0072-a-model-directs-the-bot-pacer-during-a-ride.md) **D-4** (the line of feedback,
    its screen and that it is never kept), **D-6** (no model output reaches the trainer) and
    **D-9** (the patent posture), from the pacer to the group ride;
  - [ADR 0083](0083-the-device-decides-the-ai-pacers-intent-and-the-model-writes-the-line.md)
    **D-1** (the device decides, by rule) and **D-2** (the model writes the line and only the line),
    to a mode whose every decision is already the device's;
  - [ADR 0046](0046-ai-analysis-on-the-riders-instance-as-a-tool-calling-agent.md) **D-14**, invariant
    (d) as narrowed for the analysis endpoint, to one new block of counts sent in the write-up job's input;
  - [ADR 0101](0101-the-ai-group-ride.md) **D-5** (cues, the announcer, the rate limits and what the
    debrief may say), which this ADR keeps whole and builds beside, and **D-7** row 4
- **Is stricter than**: [ADR 0077](0077-the-ai-pacers-line-may-name-a-cadence-or-power-target.md)
  **D-1**. A group-ride line may carry no figure at all (D-3)
- **Leaves standing, by name**: every ADR 0101 decision but D-1.2's sentence above, ruling 2's *no
  spoken voice* above all; ADR 0083 D-1 to D-8 for the pacer; ADR 0072 D-3.4's *no coordinate, no
  place name, no rider name, no date, no identifier*; ADR 0036 D-3's four invariants; ADR 0004 D;
  ADR 0007 D4
- **Relates to**: [ADR 0007](0007-patent-posture.md) D1,
  [ADR 0030](0030-what-the-app-may-say-about-a-body.md),
  [ADR 0036](0036-a-self-hostable-instance-server-now.md) D-3 and D-7,
  [ADR 0040](0040-a-history-index-on-the-riders-instance.md) D-2,
  [ADR 0047](0047-end-to-end-encryption-between-the-app-and-its-instance.md) D-7,
  [ADR 0048](0048-workouts-that-change-during-the-ride.md) D-12 and D-13,
  [ADR 0071](0071-model-chosen-lap-race-bot-tactics-during-a-ride.md) D-5 and D-6,
  [ADR 0013](0013-adr-amendments.md) D-3

---

## Context

### What Phase 6 is

The group ride of ADR 0101 is complete without a model: every decision of the line and every
sentence the rider is shown is written in this repository, and it works offline. Phase 6 is two
optional additions for a rider who has an instance with a local model and has agreed to it:

1. **One model-written line between rotations**, through the AI pacer's existing path and screen,
   so the ride says something other than the same rule-written cues.
2. **The group ride's counts in the post-ride write-up**, so the write-up can mention pulls taken
   and time with the group.

### What must hold, stated by the placeholder and the issue

- **An option, never a dependency.** A rider with no instance loses the model's line and the
  write-up's mention, and nothing else (`CLAUDE.md` §1 invariant (a), and its ADR 0046 exception).
  Every time-critical cue stays rule-written on the device.
- **The device decides and the model only writes** (ADR 0083). A failed, late or empty answer costs
  a line, never a cue, a rotation or the pacing.
- **The pacer's line may carry a cadence or power target (ADR 0077). A group-ride line may not.**
  ADR 0101 D-5.4: no cue carries a power, and none urges more effort.
- **The pacer's state carries heart-rate trends** (ADR 0072's amendment for #2760, ADR 0083 D-2.5).
  No bot's pace may read heart rate (ADR 0101 D-6.12); this ADR decides whether the line's prompt
  may (Q4).
- **A model-written line brings ADR 0101 D-7 row 4 closer**: the pending *virtual coach*
  application. No spoken voice is added (owner ruling 2 of 2026-11-26).
- **The write-up facts are a new thing sent.** The write-up of the asked-about ride reads the job's
  input; its tools read synced `ride-summary` items of *other* rides only
  (`apps/instance/src/analysis/tools/reads.ts`), and `GroupRideFact` *"stays on this device: no
  sync rule sends it"* (`packages/store/src/records.ts`). So invariant (d), as ADR 0046 D-14
  narrows it, applies: counts and durations, and no location.

### What exists today (read at `main` `160e92a97`, 2026-11-28)

| Need | What exists |
|---|---|
| The pacer's path | `apps/web/src/instance/pacer-port.ts` → `POST /v1/analysis/pacer/decide` (`apps/instance/src/analysis/tactics-routes.ts`), the prompt in `pacer-prompt.ts` |
| The pacer's screen | `@onyourleft/domain` §`pacerSayProblem` (`pacer/model-pacer.ts`), run on the instance and again on the device |
| The pacer's limits | 80 characters (`MODEL_PACER_SAY_MOST_CHARACTERS`), late past 5 s (`MODEL_PACER_LATE_S`), the last ten lines remembered and the last three sent back (ADR 0083's amendment of 2026-11-20) |
| The consent | `/v1/analysis/tactics/consent`, one consent naming the instance and its local model's address (ADR 0071 D-5, ADR 0072 D-1.3) |
| The model slot | `tactics-hold.ts`: one model ride at a time per instance (ADR 0072 D-8.2) |
| The group's roles and phases | `@onyourleft/domain` §`RIDER_ROLES`, §`LINE_PHASES`, §`isLineRole` (`group-ride/roles.ts`) |
| The cues | `game/hud/group-ride-hud.ts`, at the announcer's rank 5d′; `group-ride-hud.test.tsx` holds the "effort up" word list every cue is read against |
| The debrief's counts | `apps/web/src/detail/group-ride-debrief.ts` §`groupRideDebrief` (#3310): pulls, time on the front, in the draft and with the group, gaps opened and closed, the target and ridden averages |
| The ride's summary | `apps/web/src/ride-analysis/ride-summary.ts`: passages built on the device, with the ride's moving minutes and distance in kilometres |
| The trainer gate | `game/group-ride/group-ride-cannot-reach-trainer.test.tsx` (#3303, completed by #3308) |

### What was read, and what was not

**Read for this ADR, 2026-11-28**: ADR 0072 D-1 to D-9 and its amendments; ADR 0077; ADR 0083 whole;
ADR 0101 whole; ADR 0046 D-14; ADR 0048 D-13's table; the modules in the table above; issues #3315
and #3437 to #3440. **Not read**: any patent claim, first-hand. D-7 says what its note rests on.

---

## Decision

**How to read this section.** D-1 to D-8 are the author's draft. Where a sentence rests on one of
the questions in D-9 it names it. **None of D-9 is decided here.**

### D-1 — An option, off by default, behind the AI pacer's consent

1. **A switch on the group ride's setup**, beside the group's size and average, off by default,
   offered only where this device holds a sealed session to an instance that says it offers this
   rider its local model (the tactics route's `offered`), as the AI pacer's switch is. Draft
   wording, for the owner: *"Let the AI on your server add a short line between your turns"*.
2. **The same consent and the same instance setting as the AI pacer** (Q2): ADR 0071 D-5's consent,
   naming the instance and its local model's address, and the operator's switch for other riders.
   One sentence is added to the consent paragraph, draft wording for the owner: *"On a group ride,
   the AI writes a short line between your turns from your place in the line; it never changes a
   cue, the group or your trainer."*
3. **A rider with no instance, no consent, no network or the switch off rides exactly ADR 0101's
   ride**: the same cues at the same instants, the same group, the same trainer writes. Nothing is
   asked, and `apps/web/src/privacy/no-network.test.ts` stays green **unmodified**: the request goes
   through the one module it admits.
4. **No new paid service** (ADR 0036 D-7): the rider's own instance's local model only (ADR 0071
   D-5.1). No hosted model writes the line.

### D-2 — When the device asks, and what it does with the answer

The device decides everything about the line except its words (ADR 0083 D-1, D-2).

1. **At most one ask per rotation** (Q3). A rotation, here, is the rider's own cycle: from one time
   the rider is back in the line after a pull to the next. So the first line can come only after the
   rider's first pull, and a rider who sits in is asked nothing (Q9). **A ride with 3 bots never
   asks** (D-2.2's last condition, and the costs below); 4 bots gives one window per rotation.
2. **Only while it is quiet.** The device asks only when all of these hold at the decision window:
   - the rider's role is **`in-line`** and the line's phase is **`steady`**;
   - **no event cue** of ADR 0101 D-5.2's first table was selected in the last **10 s** (so the
     `pull-off`, `last-wheel` and `back-in-line` of the rider's own rotation are 10 s behind);
   - **the next change at the front does not make the rider `second-wheel`**, so no `next-up` or
     `your-pull` can be due while an answer is out.
3. **An answer is shown only if it is still quiet when it arrives**: not later than the pacer's late
   limit (`MODEL_PACER_LATE_S`, 5 s, Q3), the rider still `in-line`, the phase still `steady`, and no
   cue selected since the ask. Anything else is dropped, not queued.
4. **It is shown in its own place, never on the cue line**, for 8 s of ride as the pacer's is, and
   **any cue selected while it is shown clears it**. A cue is never delayed, replaced or dropped for
   it. Its label is draft wording, for the owner: *"From the group"*. No string calls it a coach,
   a leader or an instructor (ADR 0101 D-5.9, Q12 there).
5. **The announcer.** It is offered as its own event at the AI pacer's line's rank, **5i**, the
   lowest event, below the group-ride cue (5d′) and with announcements on only. Behind any higher
   sentence it is dropped, not queued. The app synthesises no voice for it (D-7).
6. **No sound.** ADR 0101 D-5.3 gives each cue kind a distinct sound; the line has none, so no sound
   a rider has learned for a cue is ever heard for a model's words.
7. **A failed, late, refused-by-the-screen or empty answer shows nothing** and changes nothing else.
   A refused request (no consent, not offered, busy, a state the instance does not read) ends the
   ride's asks, as it ends the pacer's (ADR 0083 D-6); the group rides on unchanged.
8. **A repeat is no new line**: the device remembers the last ten lines shown, and the pacer's
   repeat rule applies (§`pacerSayRepeats`, ADR 0083's amendment of 2026-11-20). The last three
   shown are sent back with the next ask so the model can vary its words.
9. **Never kept** (ADR 0072 D-4.4): no line is stored, logged or synced. The group ride's log
   (`GroupRideFact`) gains nothing, and `GROUP_RIDE_CODE_VERSION` does not move, because the line
   changes no decision of the group: a saved group ride still replays from its seed and its presses
   alone.
10. **No warm-up route in the first build** (*the author's choice*). A cold model costs the first
    line and nothing else. If the owner's ride shows the first lines lost, a warm-up on ADR 0083
    D-4's pattern is a follow-up.

### D-3 — The line's screen, stricter than the pacer's

**One function in `packages/domain`** (`group-ride/say.ts` §`groupRideSayProblem`, `Apache-2.0`,
platform-free), run on the instance before the answer is returned and **again on the device** on
arrival, as `pacerSayProblem` is. It refuses:

1. **Everything ADR 0072 D-4.2 refuses**, read after the same NFKC and the same removal of invisible
   characters: a control character or line break, markup, code, link or address characters, a
   load-metric trademark (`docs/agents/scope-and-ip.md` §6's list, as words, in any case), medical
   wording (ADR 0048 D-12's nine and ADR 0072 D-4.2's coach's health words), a line with no letter,
   and a line over **80 characters**. The empty line is allowed and says nothing.
2. **No number at all.** ADR 0077's admission of a cadence or power figure **does not apply**: any
   digit of any script, any Unicode number form, a Roman numeral after "zone", and the spelled
   numbers from *zero* and *two* to *twenty*, the tens to *ninety*, *hundred*, *thousand* and
   *dozen* are refused. *One* is admitted, because it is a pronoun far more often than a figure
   (*the author's choice*).
3. **No unit and no body reading**: `rpm`, `bpm`, `watt`, `watts`, `W/kg`, `km`, `km/h`, `kph`, `mph`,
   `percent`, `per cent`, `heart`, `pulse`, `cadence` and `zone`, as words in any case. With no
   number these could only point the rider at a reading the line is not sent (D-4).
4. **No urging of more effort.** The "effort up" list that `group-ride-hud.test.tsx` holds every cue
   to (*harder*, *faster*, *push…*, *chase…*, *catch up*, *keep up*, *speed up* and the rest) moves
   into `packages/domain` as one exported list, read by the screen and by that test, so the cues
   and the line are held to the **same** words. The test's one exception, *"no faster"*, stays.
5. **No rotation instruction** (Q6). The cues own the rotation, so a line that says *"pull off"*,
   *"pull through"*, *"your pull"*, *"your turn"*, *"next up"*, *"you are next"*, *"slot in"*,
   *"last wheel"*, *"drop back"*, *"swing off"*, *"close the gap"* or *"ease"* (any form) is refused.
   A model that does not know the next second could otherwise tell a rider in the line to do what
   only the rotation may.
6. **No place and no name** (Q7): no capital letter but a sentence's first letter, the rule
   `group-ride-hud.test.tsx` holds the cues to. A model sent no place and no name could still invent
   one, and a proper noun is where it would show. So the line cannot say *I*; the prompt asks for
   *we* and *you*.
7. **No leader words**: *leader*, *instructor*, *coach* and *class*, as words in any case (ADR 0101
   D-5.9).

#3437 and #3438 each hold the screen with a test: a table of refused lines, one row per rule above
and one per listed word, and the prompt's worked examples accepted.

### D-4 — What the line's prompt is sent

1. **A closed state, built on the device and read field by field on the instance**, which refuses
   any key it does not name and names the field, never the value (ADR 0072 D-3.4). Each field is a
   count, a whole number of seconds, a word from a closed list or the group's speed:
   - `pulls`: the rider's pulls so far; `lastPullS`: the whole seconds of the last one;
     `lastPullEnded`: `press`, `timer` or `faded` (how it ended);
   - `frontS`, `withGroupS`, `riddenS`: whole seconds on the front, with the group and of the group
     ride, so far;
   - `gapsClosed`: the rider's gaps closed so far (D-6.1's definition);
   - `bots`: the group's size; `groupSpeed`: the group's speed now, metres a second to one decimal;
   - `recentLines`: the last three lines shown (D-2.8), each read again by D-3's screen on the
     instance before any model call.
2. **No heart rate** (Q4), and no power, cadence, W/kg, zone or trend of any reading: the pacer's
   sensor fields are not sent. The line has nothing to coach a body from, which is the point: ADR
   0101 D-6.12 keeps heart rate out of every bot's pace, and a line that cannot read a body cannot
   urge it.
3. **No coordinate, no place name, no rider name, no date, no identifier** (ADR 0072 D-3.4, ADR 0004
   D), and no grade or distance to a climb: the cues already say a climb is ahead.
4. **A story sentence is written on the instance** from those fields, as the pacer's is (ADR 0083
   D-2.6), so there is still no free-text field a device could put a place or a name into.
5. **The answer is `{"say": <a line>}`** and nothing else; a key the schema does not name voids it
   (ADR 0083 D-2.1). The request is Ollama's `/api/chat` with `think: false`, the answer held to the
   schema by `format`, and **no `tools` field** (ADR 0072 D-3.3). The prompt has its own version
   constant (`GROUP_RIDE_PROMPT_VERSION`, first `group-ride-1`), raised with every change to its
   words. It asks for one calm line about the rotation just ridden or the one ahead, in plain
   cycling words, saying why, with no number in any form and nothing D-3 refuses.

### D-5 — The route, the slot and the gates

1. **Its own route**, `POST /v1/analysis/group-ride/say` (*the author's choice*, against a `mode` on
   the pacer's route): the pacer's schema refuses any key it does not name, and a second shape on
   one route would make every pacer reader carry the group's. A device from before this ADR never
   calls it, and an instance from before it does not answer it, which the device reads as a refusal
   (D-2.7). **Update the instance first**, as for every pacer change.
2. **Sealed-only, with no plaintext twin** (ADR 0047 D-7, a row beside the pacer's), owner-scoped,
   rate-limited with the tactics decisions, one call at a time per rider. It answers with ADR 0071's
   codes: `tactics_consent_required` with nothing sent to the model when the consent is missing.
3. **The same model slot and hold** (ADR 0072 D-8.2, `tactics-hold.ts`): a group ride with the line
   on holds the slot from its start to its end, so it excludes another rider's AI race or AI pacer
   ride on the same instance, and write-ups wait while it runs.
4. **Cross-athlete**: the route reads the consent and the slot of the athlete the sealed session
   names, and nothing about any other. #3437 proves it with two athletes.
5. **Before any prompt or schema change, the scoring harness is run** as `docs/agents/game.md`
   requires, three times and the worst taken, to show the pacer's and the bots' scores did not move.
   It has no group-ride score today; #3437 says what it measured for the new prompt (at least how
   many of its lines the screen refuses) and the owner's PC measures its latency before the tablet
   ride.

### D-6 — The counts sent for the write-up

0. **The carrier is the write-up job's input, not the synced ride summary.** The write-up of a ride
   reads the job input the device builds (`ToolContext.input`, from `instance-job.ts`
   `analysisJobRequest`). The read tools leave the asked-about ride out of `recent_rides` and the
   history index (`tools/reads.ts`, `tools.ts` `rideId`), so a block in the synced `ride-summary`
   item would reach only **later** rides' write-ups, never the ride it describes. The block goes in
   the job input, so the write-up of the group ride itself can mention the pulls taken. **The synced
   `ride-summary` item carries no group-ride field**, and a later ride's write-up does not see an
   earlier ride's counts (*the author's choice*, Q5). Putting the block in both is a follow-up the
   owner may ask for.
1. **An optional `groupRide` block in the write-up job's input** (#3439), holding exactly these
   fields (Q5), each a non-negative whole number:

   | Field | What it is | Kind |
   |---|---|---|
   | `pulls` | times the rider's role became `on-front` | count |
   | `frontS` | seconds on the front, in all | duration |
   | `draftS` | seconds on a wheel in the line: `second-wheel`, `in-line`, `last-wheel` or `sitting-in` | duration |
   | `withGroupS` | seconds in any of the line's own roles (§`isLineRole`), the front included | duration |
   | `gapsClosed` | times the rider came back to the line from `gapped` or `off-the-back` | count |
   | `plannedS` | the seconds the stated average would take over the ride's distance | duration |

   **The stated average is sent as a duration**, `plannedS`, so that every field is a count or a
   duration. The average ridden is not sent again: the summary already carries the ride's moving
   minutes and its distance, and the write-up reads the two averages from those and `plannedS`
   (*the author's choice*).
2. **Computed by the debrief's own function** (§`groupRideDebrief`, #3310), not a copy of it, so the
   write-up and the ride page never disagree.
3. **Nothing else of the fact.** No log, no seed, no press, no `startedAt`, no target speed as a
   speed, no position and no time of day. `GroupRideFact` itself still stays on the device, and
   `records.ts`'s sentence stays true.
4. **A ride with no group ride has no block**, and its summary is byte-identical to today's. **A
   ride whose log was cut short (`logCut`) has no block either**: its counts would be too low and
   could not say so.
5. **Sent only when the rider asks their own instance for a write-up**, under the consent that
   job already has (ADR 0046). A rider who does not ask for one sends nothing; sync is not involved.
   The block is added to the sent-fields gate (`sent-fields.test.ts`, `INSTANCE_SENDS`) with the six
   field names, so the disclosure the rider reads names it and a seventh field fails a test. **A
   hosted job (#1796) does not carry it**: the block is for the rider's own instance only, until a
   later ADR says otherwise.
6. **Read field by field on the instance** (#3440): an unknown field, a negative or non-integer
   value, or `frontS` or `draftS` above `withGroupS` drops the **block** whole, never the job,
   and the write-up then has no group ride, never zeros. An instance from before #3440 must not
   refuse a job for carrying the block; #3439 says how it reads one.
7. **How the write-up may word them**: ADR 0101 D-5.8's rules for the debrief, unchanged. Counts
   and durations only; no judgement of the rider's body (ADR 0030), no medical wording, no praise
   for effort and no urging to push harder next time, and no load-metric trademark. The write-up's
   existing screen (ADR 0046 D-11) still reads every word before it renders.
8. **Invariant (d), as ADR 0046 D-14 narrows it**, holds: six numbers, no location, no picture, to
   the rider's own instance in the job input under the consent it already has, read only by the
   read-only tools.

### D-7 — The trainer, and the patent note

1. **Nothing of the line or the counts reaches the trainer** (ADR 0072 D-6, ADR 0101 D-6.1). The
   line is words on a screen; the counts are sent after the ride. #3438 adds a case to the
   `group-ride-cannot-reach-trainer` gate with a model line arriving at every window, and the writes
   match the same ride without it. **The existing gates stay green unmodified.**
2. **The patent note on ADR 0101 D-7 row 4.** **This is not a freedom-to-operate opinion** (ADR 0007
   D1), and it must not be quoted as one. Row 4 is *a synthesised coach voice with model-written
   cues*, a pending application (US 2026/0249138, ADR 0048 D-13's table) known from a press summary
   only; **its claims were not read**, for ADR 0101 or for this ADR, and nothing was searched for
   this ADR. ADR 0101 said a model-written cue would bring it closer. What this ADR adds, stated
   plainly against that row:
   - **a model-written line during a workout-like ride, in a coaching role**, which is nearer the
     row than ADR 0101's rule-written cues;
   - **not a cue**: it never times or orders the rotation (D-3.5), and every cue stays rule-written;
   - **no synthesised voice**: the app speaks nothing. With announcements on, the rider's own screen
     reader may read the line from the live region, as it may read the pacer's line today;
   - **the AI pacer's line is already the same kind of thing**, and its risk was accepted by the
     owner on 2026-11-16 (ADR 0072 D-9). That acceptance names the pacer, and ruling 4 of 2026-11-26
     names group-ride bots and a waiting group. **Neither names a model-written line in the group
     ride**, so Q8 asks the owner to extend the acceptance in terms.
   - **When [#1234](https://github.com/openzigs/onyourleft/issues/1234)'s opinion arrives, it is read
     against this ADR too**, and the owner decides again if it says to.
3. **Row 1 does not move**: the line changes nothing the group does, so the waiting group is exactly
   ADR 0101's. Row 5 does not move: the line reads no heart rate (D-4.2).

### D-8 — Its relation to earlier ADRs

| Statement | What happens to it |
|---|---|
| ADR 0101 D-1.2, *"every sentence the rider is shown is written in this repository"* | **No longer true of a ride with the line on, once #3438 is built** (this ADR was accepted on 2026-11-28). #3438's pull request adds one dated `## Amendments` pointer to ADR 0101; not the accepting commit, because ADR 0013 gives an amendment one job, a statement that has become false, and nothing is built here, so the sentence is still true of every ride on `main`. D-1.2's *"no instance, no model, no network"* stays true of every ride without the line |
| ADR 0101 D-1.2, *"no-network.test.ts stays green unmodified through Phases 0 to 4"* | Still true, and true of Phase 6 too (D-1.3) |
| ADR 0101 D-5 | Unchanged. The line is not a cue: no kind, no sound, its own place, below the cue's rank |
| ADR 0101 D-6.9, D-6.10 and D-6.12 | Unchanged, and held by D-3 and D-4 |
| ADR 0072 D-4, ADR 0077 D-1 | Unchanged for the pacer. D-3 is a separate, stricter function |
| ADR 0083 D-1 to D-8 | Unchanged for the pacer |
| ADR 0046 D-14 | Unchanged; D-6.8 applies it |
| `records.ts`, *"no sync rule sends it"* of `GroupRideFact` | Still true: counts derived from it are sent, never the fact |

### D-9 — Questions for the owner

**The owner accepted every recommendation below as written on 2026-11-28**, on the pull request
[#3459](https://github.com/openzigs/onyourleft/pull/3459#issuecomment-7248504833) (*"accepted as
proposed"*), and said building waits for Phase 2. Q1 to Q5 are #3436's; Q6 to Q9 are the author's.

| # | Question | Recommendation | Where | Status |
|---|---|---|---|---|
| **Q1** | Build Phase 6 at all? | **Yes, after Phase 2**, as an option off by default behind the AI pacer's existing consent | D-1 | Accepted by the owner, 2026-11-28 |
| **Q2** | The same consent as the AI pacer? | **Yes**: the same consent and the same instance setting, with one sentence added that names the group ride (D-1.2's draft) | D-1.2 | Accepted by the owner, 2026-11-28 |
| **Q3** | How often a line? | **At most one per rotation**, only while the rider is `in-line` and at least 10 s from any time-critical event (`pull-off`, `last-wheel`), with no `next-up` or `your-pull` due while it is out. An answer later than the pacer's late limit (5 s) is dropped. **With 3 bots, the minimum ADR 0101 Q3 accepted, no line is ever asked** | D-2.1 to D-2.3 | Accepted by the owner, 2026-11-28 |
| **Q4** | Heart rate in the line's prompt? | **No.** The group-ride state sent is roles, counts, durations and the group's speed only | D-4.1, D-4.2 | Accepted by the owner, 2026-11-28 |
| **Q5** | Which write-up facts? | **Pulls taken, time on the front, time in the draft, time with the group, gaps closed, and the stated average beside the average ridden**, the stated average sent as a duration, **in the write-up job's input** (the ride's own write-up cannot read its synced summary) | D-6.0, D-6.1 | Accepted by the owner, 2026-11-28 |
| **Q6** | May the line give a rotation instruction (*"pull off"*, *"ease"*, *"close the gap"*)? | **No.** The cues own the rotation, and a model does not know the next second | D-3.5 | Accepted by the owner, 2026-11-28 |
| **Q7** | Is a capital letter inside a sentence refused, so no place or name can be shown, at the cost of *I*? | **Yes**: the cues are held to the same rule, and *we* and *you* read well | D-3.6 | Accepted by the owner, 2026-11-28 |
| **Q8** | Does the patent-risk acceptance of 2026-11-16 (the AI pacer) and of 2026-11-26 (ruling 4) extend to a model-written line in the group ride? | **Yes**, on the same footing as the pacer's line, with trainer safety held and no synthesised voice. Not a freedom-to-operate opinion | D-7.2 | Accepted by the owner, 2026-11-28 |
| **Q9** | Is a rider who sits in sent a line? | **Not in the first build**: a rider who sits in has no rotation, and a line on a timer would be the pacer's, not a group's | D-2.1 | Accepted by the owner, 2026-11-28 |

---

## Consequences

### What this enables

- **A group ride that says something new**, for a rider with an instance, without any cue, rotation
  or pacing depending on a model.
- **A write-up that knows the ride was a group ride**, and can say how many turns the rider took and
  how long they stayed with the group.
- **Four build issues against one statement** of the line's timing, screen, state and route, and of
  the counts sent.

### What this costs, stated plainly

- **The screen refuses a lot.** No number, no unit, no rotation word, no capital inside a sentence:
  many lines a model writes will be refused, and each refused line is a silent rotation. The prompt
  has to carry the rules, and #3437's measurement says how often it fails them.
- **A rider sees at most one line per rotation**, so on a big group with long pulls the line is rare.
  That is the point (ADR 0101 D-5.6's restraint), and it may still feel like little for the model's
  cost.
- **It holds the instance's model slot for the whole ride**, so a group ride with the line on keeps
  another rider's AI race or pacer ride off that instance, and write-ups wait.
- **A new block leaves the device** with every write-up job for a group ride: six numbers, no
  location. A rider who asks for a write-up and does not want it sent has no switch for it but not
  asking; #3439 says whether one is needed. **Later rides' write-ups do not see it** (D-6.0).
- **Few lines in a small group.** A line needs the rider `in-line` with no `second-wheel` change
  next. In a 4-rider line (3 bots) only one seat is `in-line`, and the latched member is appended to
  the order, so the next change always makes the rider `second-wheel`: **a ride with 3 bots, the
  minimum ADR 0101 Q3 accepted, never shows a line.** 4 bots gives one window per rotation and 5
  gives two.
- **Row 4 is nearer** than ADR 0101 left it, on no reading of the claims (D-7.2).
- **Not measured**: the prompt's token cost, its latency on the owner's PC, and how many lines the
  screen refuses. #3437 owes the last two before the tablet ride.

### Constraints this places on other work

| Issue | What binds it |
|---|---|
| #3437 | D-3 (the screen, in `packages/domain`, with the effort-up list moved there), D-4 (the state, no heart rate, the request shape), D-5 (the route, sealed-only, the slot, the consent code, cross-athlete, the harness) |
| #3438 | D-1 (the switch, no instance loses only the line, `no-network.test.ts` unmodified), D-2 (when it asks and shows, its own place, rank 5i, no sound, never kept), D-7.1 (the gate's new case) |
| #3439 | D-6.0 to D-6.5 (the job input is the carrier and the summary is untouched; exactly the six fields, from the debrief's function, no block on a cut log or a solo ride; `sent-fields.test.ts` and `INSTANCE_SENDS`; no hosted job) |
| #3440 | D-6.6 to D-6.8 (the job's block read field by field, dropped whole, the debrief's wording rules) |

### Not decided here

- **A spoken coach.** Ruling 2 leaves it a later, unfiled idea, and D-7.2 says it would move row 4
  nearer still.
- **A line for a room** (Phase 5), which needs the ADRs Phase 5 needs first.
- **A warm-up route** for the group-ride prompt (D-2.10).

---

## What would make this ADR wrong

- **A model line arrives at the instant a cue is needed**, on a ride or in a test: then D-2's quiet
  rule is not quiet enough, and the fix is a wider window, not a faster model.
- **Most lines are refused** on the owner's PC: then the screen and the prompt disagree, and either
  the prompt carries the rules better or the owner relaxes one of D-3's rules in a new decision.
- **A line reaches a trainer write, or changes the group**, by any path: then D-7.1 has failed.
- **A count reaches the instance that the ride page does not show**, or a different number for the
  same ride: then D-6.2 has failed.
- **Anyone reads D-7.2 as clearance.** It is a note written by an engineer on one day, on a press
  summary.
