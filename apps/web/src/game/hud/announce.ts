// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The announcer's pure core: at most ONE sentence, or nothing — #396.
 *
 * ## The defect it exists to prevent
 *
 * A live region bound to a value that changes at 60 fps produces speech that
 * never stops and never finishes a sentence. The fix is not a politer role; it
 * is that **most calls produce nothing at all**. This function is called as
 * often as its caller likes and answers `undefined` unless something is worth
 * a sentence AND the window since the last sentence has passed.
 *
 * ## What it says, and in what order — #395's decision, binding here
 *
 * {@link PRIORITY} is the order, and it is an ORDER — never an `aria-live`
 * politeness, because TalkBack ignores politeness (Roselli, 2026-01-14:
 * every region assertive on one Android, every one polite on another). One
 * sentence per {@link ANNOUNCE_WINDOW_SECONDS}. A higher item waiting in the
 * window pre-empts a lower one; a lower one is **dropped, not queued** — a
 * queue that grows is the continuous-speech failure itself.
 *
 * | rank | what | trigger | evidence (#395) | spoken with announcements OFF? |
 * |---|---|---|---|---|
 * | 1 | the trainer is not doing what the ride says | event | safety | **yes** — #394 |
 * | 2 | a workout fault | event | safety | **yes** — #394 |
 * | 2′ | a workout has the trainer: the Ride screen's safety notice, once as a workout starts | event (#3837) | Owner decision D4 | **yes** — #3837 |
 * | 3 | the workout block, as it changes | event (#394) | safety | **yes** — #394 |
 * | 4 | the next workout block, ahead of it | event (#398) | safety | no |
 * | 5 | a climb or a descent ahead | event (#399) | attested | no |
 * | 5a | the side camera's link lost | event (#551) | ADR 0033 D-5 | **yes** — #551 |
 * | 5a′ | the room's connection lost | event (#782) | ruling Q3/Q6 | **yes** — #782 |
 * | 5a″ | a race's end, then its countdown and its start | event (#785; solo since #2546) | the room's own word | the end **yes** — #785; the countdown and the start no — #2546 |
 * | 5a‴ | a rider joined or left the room | event (#784) | #784's criterion | no |
 * | 5a⁗ | this ride is not being recorded: its recording could not start | event (#2381) | the owner's ruling of 2026-11-08 | **yes** — #2381 |
 * | 5b | the ride may stop if the screen goes off | event (#647) | #524 | no |
 * | 5c | a *Set* the stall rescue held, answered | event (#655) | #445's press answer | no — the form's own `live` answer says it instead |
 * | 5c′ | an open-world ride's next junction: its ways and default, a choice made, and the lock | event (#2898) | ADR 0088 D-3 | **yes** — #2898, the module note says why |
 * | 5d | the heart-rate hold, as its sentence changes | event (#1240) | ADR 0048 D-12 | no |
 * | 5d″ | a threshold test's time cue, as it is due | event (#3685) | ADR 0048's amendment of 2026-12-03 (#3676 Q3) | no |
 * | 5d′ | a group ride's cue, as it is selected | event (#3305) | ADR 0101 D-5.5 | no |
 * | 5e | a lap of the course, as it ends | event (#1312) | #1312's criterion | no |
 * | 5f | into and out of a room's draft | event (#787) | #327's indicator criteria | no — and only with the draft indicator on |
 * | 5g | a standing obstacle ahead on a level (#2362), a Delivery round's end, a crash, a miss and a delivery, in that order | event (#1812) | ADR 0059, DL2; ADR 0065 D-10.9 | the obstacle ahead **yes** (#2362, the owner's ruling of 2026-11-08); the other four no (2026-10-28) |
 * | 5h | a lap race's finish, a hit, a lap, an item and a place, in that order | event (#1904) | ADR 0060 | no |
 * | 5i | the AI pacer's line of feedback, screened, as it arrives | event (#2712) | ADR 0072 D-4 | no |
 * | 5j | a light ride notice — a riding streak — while it is on the HUD | event (#2388) | #2388's criterion | no — its notice is then a polite status message of its own |
 * | 6 | power off an acknowledged target | ≥ 10 % for ≥ 5 s | attested | no |
 * | 7 | distance to go | a distance tick | attested | no |
 * | 8 | power | a time cadence | attested | no |
 *
 * ⚠️ **Every rank has a production source since #445, and a reviewer who
 * remembers a note here saying ranks 1, 2 and 4 had none is reading the old
 * file.** That note was true until #445 (PR #444's review), and by #446 it was
 * also wrong about which rank it meant: rank 4 was the climb by then, which
 * `GameView` feeds (#447). The sources now:
 *
 * | kind | fed by | from |
 * |---|---|---|
 * | `trainer-lost` | `ride/RideAnnouncer.tsx` | `TrainerSnapshot.lost` ("Control lost") and `.releaseFault` ("Not released") |
 * | `trainer-lost` | `GameView` | the road notice at the start of a ride, and a refused gradient write — which is how control lost ARRIVES in the game (`GameView` §`trainer`) |
 * | `workout-fault` | `ride/RideAnnouncer.tsx` | `RideWorkoutSnapshot.fault`, and `.rescue` as "Eased: …" (#585) |
 * | `workout-fault` | `GameView` | a running workout's stall rescue, through `GameTrainerPort.workoutRescue` (#585) |
 * | `interval-now` | `ride/RideAnnouncer.tsx` | `RideWorkoutSnapshot.nowRiding`, as it changes, and the workout finishing (#3669) |
 * | `interval-ahead` | `ride/RideAnnouncer.tsx` | `ride/lookahead.ts` |
 * | `climb-ahead` | `GameView` | `hud/climb-ahead.ts` |
 * | `side-camera-lost` | `GameView` and `ride/RideAnnouncer.tsx` | `ride/side-camera.ts` §`sideCameraLostEvent` |
 * | `room-lost` | `GameView` | `net/room-port.ts` §`RoomConnection.status` going to `lost` (#782) |
 * | `room-race` | `GameView` | `game/room-ride.ts` §`raceEvent`, from `RoomConnection.race` (#785): its end |
 * | `race-start` | `GameView` | `game/room-ride.ts` §`raceEvent`, from `RoomConnection.race` (#785) or a solo lap race's countdown (#2546): its countdown and "Go" |
 * | `room-rider` | `GameView` | `game/room-ride.ts` §`riderEvents`, from the room's frames (#784) |
 * | `not-recording` | `GameView` | `GameTrainerPort.recordGameRide` answering `false` or throwing at the press of *Ride* (#2381) |
 * | `screen-off-risk` | `GameView` and `ride/RideAnnouncer.tsx` | `RideSnapshot.keepAliveFailed` (#647) |
 * | `erg-held` | `ride/RideAnnouncer.tsx` | `TrainerSnapshot.ergHeld` (#655) |
 * | `junction` | `GameView`, on an open-world ride (#3013) | `hud/junction-text.ts` §`junctionEvent` (#2898) |
 * | `hold-changed` | `ride/RideAnnouncer.tsx` and `GameView` | `RideWorkoutSnapshot.hold`, through `workout/hold-text.ts` §`holdAnnouncement` (#1240) |
 * | `plan-changed` | `ride/RideAnnouncer.tsx` and `GameView` | `RideWorkoutSnapshot.replan`, through `workout/replan-text.ts` §`planChangeAnnouncement` (#1244) |
 * | `test-cue` | `ride/RideAnnouncer.tsx` | `RideWorkoutSnapshot.test`, through `workout/test-guidance.ts` §`shownCue` (#3685) |
 * | `lap-ended` | `GameView` | `hud/lap-text.ts` §`lapSummary`, over the laps `GameTrainerPort.courseLine` answers (#1312) |
 * | `room-draft` | `GameView` | `game/room-ride.ts` §`draftEvent`, from the room's own frame for this rider (#787) |
 * | `delivery-*` | `GameView`, on a ride running a round (#1816) | `hud/delivery-announce.ts` §`deliveryEvents` (#1812) |
 * | `group-ride-cue` | `GameView`, on a ride with a group (#3303) | `hud/group-ride-hud.ts` §`groupRideCueEvent`, from `group-ride/ride-group.ts`'s cue (#3305) |
 * | `lap-race-*` | nothing yet: #1906 runs a race inside a game ride | `hud/lap-race-announce.ts` §`lapRaceEvents` (#1904) |
 * | `pacer-say` | `GameView` | `game/model-pacer.ts` §`ModelPacer.frame`'s `arrived`: the AI pacer's screened line (#2712) |
 * | `ride-notice` | `GameView` | `hud/ride-notice.ts` §`streakNotice`, over `GamePort.rideStreak` (#2388) |
 * | readings | `GameView` | `fields.ts` §`hudReadings` |
 *
 * ⚠️ **Rank 1 is broader than its name**, and the name was kept rather than
 * churned through every test: it is *the machine under the rider is not doing
 * what this screen says*. On the Ride screen that is control lost and a
 * release the trainer did not acknowledge; in the game it is the road notice
 * and a refused gradient write. They share a rank because they share what a
 * rider must do about them — stop trusting the resistance — and none of them
 * is ever competing with another in the same second.
 *
 * ⚠️ **Rank 3 is new with #445, and #395 placed it without naming it.** Its
 * "interval change" row was one row; there are two sentences, and they are
 * ordered by time: the block that has changed under the rider's legs NOW
 * outranks the one coming in ten seconds. Until #445 the change was written
 * straight into the region, beside the throttle rather than through it, which
 * is the same two-writers defect the rest of this change removes.
 *
 * ⚠️ **Rank 5 is #399's, and #395 did not place it** — its table decided the
 * climb was in and left its rank to the issue that built it. It goes below
 * the interval (a workout block is resistance the trainer is about to apply,
 * #398's safety event) and above every READING, because it is an event that
 * is true for a few seconds of road: a climb said after a routine power
 * sentence has had its window is a climb the rider is already on. In a
 * gradient ride it is also the one warning that the trainer's resistance is
 * about to rise under the rider's legs.
 *
 * ⚠️ **Rank 5a is #551's, and #395 did not place it** — #395 predates the
 * side camera. It goes BELOW the climb and above every reading. Below the
 * climb, because a climb is resistance arriving under the rider's legs in the
 * next few seconds and a lost camera link is a camera: nothing about it
 * touches the machine the rider is on. Above every reading, because it is an
 * event with a clock on it — the phone stops by itself within 30 seconds
 * (ADR 0033 D-5) — and a routine power sentence holding it up would be
 * spending that clock. It is numbered 5a rather than renumbering 6 to 8,
 * because those numbers are quoted in #395 and in the pull requests since.
 *
 * ⚠️ **Rank 5a′ is #782's**: the room's connection went — the tunnel's idle
 * close, an edge restart, a phone changing network (ruling Q3/Q6: routine,
 * not an edge case). The ride goes on recording on this device and the
 * connection comes back by itself; what the rider must be TOLD is that the
 * other riders on the road have stopped moving because the room is gone, not
 * because they stopped — which is the silent freeze #782 forbids. Below the
 * side camera, which has a 30-second clock on it; above every reading. Said
 * once when it goes, and in {@link ALWAYS_SPOKEN} for the side camera's
 * reason: the notice on the HUD is a status a rider who cannot see the frozen
 * riders would otherwise never get. A rank of its own, numbered 5a′ for 5a's
 * reason.
 *
 * ⚠️ **Ranks 5a″ and 5a‴ are #785's and #784's.** A race's countdown, its
 * "go" and its end are the room's word on what the rider is doing — held on
 * the line, riding, done. Its end is in {@link ALWAYS_SPOKEN}, for the
 * room-lost reason. ⚠️ **Its countdown and its "go" were too until #2546**,
 * for the reason that a rider who cannot see the notice would otherwise pedal
 * against a start line nothing tells them has lifted; the owner's ruling of
 * 2026-11-12 on #2546 is that announcements off is silence for them, solo and
 * in a room, and the *Race* notice still counts down. So they are their own
 * kind, `race-start`, ranked just below the end. A rider joining or
 * leaving the room is #784's "announced by the HUD's live region when
 * announcements are on": the lowest room event, and never with them off —
 * nothing about it changes what the rider must do. Below the room's lost
 * connection both, and above every reading.
 *
 * ⚠️ **Rank 5a⁗ is #2381's**: the press of *Ride* starts a recording by
 * default (the owner's ruling of 2026-11-08), and this one could not start,
 * so the ride the rider is on will not be saved. Said ONCE, at the start of
 * the ride, offered on every frame until it comes back as `kind` (#647's
 * "owed" rule) and never on the road notice's frame. Below every room event,
 * which is about other riders moving now; above #647's, which is about a
 * recording that may stop — this one never started. ⚠️ **In
 * {@link ALWAYS_SPOKEN}**, for the room-lost reason: the HUD's notice is a
 * status (SC 4.1.3), and with announcements off — the default — a rider who
 * cannot see it would learn only at the end that nothing was recorded.
 *
 * ⚠️ **Rank 5b is #647's**: the platform refused to keep the ride alive, so
 * it may stop if the screen goes off. BELOW the side camera, because that has
 * a 30-second clock on it and this has none — the ride is not lost until the
 * screen goes off, and the rider can see the notice before that. Above every
 * reading, because it is a fact about the whole recording. Said ONCE, when it
 * appears (and once at the start of a game ride it stands over, the road
 * notice's rule), never per window while it persists. ⚠️ **"Once" means
 * SPOKEN once, since #693's review**: this core drops a lower event behind a
 * higher one, so its two callers offer it on every call until it comes back
 * as `kind` — offered once, a climb in the same window made it never. ⚠️ **Not in
 * {@link ALWAYS_SPOKEN}**: #647 asks for it "when announcements are on", and
 * nothing about it is the machine under the rider. A rider with announcements
 * off reads it on both screens, where it is never put away.
 *
 * ⚠️ **Rank 5c is #655's**: a *Set* the rider pressed on the Ride screen's ERG
 * form while the stall rescue held the machine, answered — *"Held: your new
 * target of N W will be set once your cadence has held steady …"*. It is the
 * answer to the rider's OWN press, which #445 keeps out of this region and on
 * the form as a `live` message; with announcements ON it comes here instead,
 * so a rider who chose this region hears the answer in its order and never
 * twice. It is the LOWEST event, on purpose: an answer the rider is waiting
 * for must not cost a safety sentence its place — a lower event arriving
 * behind a higher one is dropped — so it never displaces one, and its caller
 * offers it on every call until it comes back as `kind` (#647's "owed" rule)
 * so it is never lost either. What it costs is a window's wait behind
 * anything already said. Only the Ride screen feeds it: the ERG form is
 * nowhere else, and a gradient ends a hand-set target (`ride/controller.ts`
 * §`simulationControl`). ⚠️ **Not in {@link ALWAYS_SPOKEN}**: with
 * announcements off the form speaks it, and this region says nothing new.
 *
 * ⚠️ **Rank 5d″ is #3685's**: a threshold test's time cue — "Five minutes
 * left.", "Half a step done." — on the terms of the owner's ruling on #3676
 * question 3 (ADR 0048's amendment of 2026-12-03): facts about the test only,
 * from a fixed list (`workout/test-guidance.ts` §`TEST_CUES`), at most one a
 * minute, ranked below every safety kind, with announcements ON only, and
 * shown on the screen too. BELOW the heart-rate hold and an accepted re-plan,
 * which say what the trainer is being told; a test has neither (#3677), so
 * they never meet. Above a group ride's cue, a lap and every reading. **Offered
 * once and never owed**: a cue a block change or a safety sentence took the
 * window from is dropped, not queued, and stays on the screen's cue line.
 * ⚠️ **Not in {@link ALWAYS_SPOKEN}**: the ruling says ON only.
 *
 * ⚠️ **Rank 5d′ is #3305's**: an AI group ride's cue (ADR 0101 D-5.5), one
 * rank for every kind — "You are next on the front", "Pull off now". BELOW
 * every safety and workout sentence, down to an accepted re-plan: nothing a
 * cue says is the machine under the rider (nothing in the mode writes to the
 * trainer, D-6.1). Above a lap, the room's draft, every game's sentences and
 * every reading: a cue is a thing to do in the next second or two, and a
 * lap's figures cost nothing a window late. A ride runs one mode, so it never
 * meets a round's, a race's or the pacer's. **Offered once and never owed**:
 * a cue a higher sentence took the window from is dropped, not queued
 * (D-5.5), and it stays on the HUD's cue line. So the group's `climb` cue
 * gives way to rank 5's climb ahead in the same window, and they stay two
 * sentences: the group's adds what the group will do. **The pull's countdown
 * is never offered**: it is a field on the strip (D-5.3). ⚠️ **Not in
 * {@link ALWAYS_SPOKEN}**, on the owner's Delivery and lap-race rulings
 * applied to this mode: the cues follow the rider's announcement setting, and
 * every one is on the HUD line whatever it is. Proposed in #3305's pull
 * request, for the owner; reversing it is the membership of one array.
 *
 * ⚠️ **Rank 5e is #1312's**: a lap of the course has ended, and this is its
 * time and averages and how it compares. The LOWEST event — nothing about a
 * lap is the machine under the rider or a thing to act on, so it never costs
 * a fault, a block or a climb its place — and above every reading, because it
 * is true of one moment: a lap said after a routine power sentence has had
 * its window is a lap the rider is a hundred metres into the next of. A lower
 * event behind a higher one is dropped, so `GameView` offers it on every call
 * for as long as its notice is on the HUD, until it comes back as `kind`
 * (#647's "owed" rule): said ONCE, and never after the notice has gone.
 * ⚠️ **Not in {@link ALWAYS_SPOKEN}** (#1316's third pass; the first pass had
 * it there). A lap's summary is a reading about the ride, like #647's and
 * #1240's sentences beside it, not a fault or a thing to act on — so it
 * respects the rider's announcements setting, and with announcements off it
 * is shown and not said. The case for the other answer: the notice is gone
 * after a few seconds, which makes it a status message (SC 4.1.3), and this
 * region is the only thing on the stage that speaks. The owner has not ruled;
 * reversing this is one entry in that array and its line in
 * `announce.test.ts`.
 *
 * ⚠️ **Rank 5f is #787's**: the rider has gone into a room's draft, or out
 * of it — #327's *"spoken 'in the draft' / 'out of the draft' transition, off
 * by default"*. A transition, never the percentage on a cadence: a share of
 * drag moves with every metre of gap, and a sentence each time it did would be
 * the continuous speech #396 exists to prevent. The lowest of a ride's own
 * events, below a lap — only a Delivery round's (rank 5g) sit below it:
 * nothing about a draft is the machine under the rider (the trainer is sent
 * the rider's own road whatever the draft, ADR 0038 D-4), and it is true for as
 * long as the rider holds the wheel, so a window's wait costs nothing. Dropped,
 * not queued, behind anything higher (#327's "same priority rules — dropped
 * rather than queued"). ⚠️ **Not in {@link ALWAYS_SPOKEN}**, and offered by
 * `GameView` only when the draft indicator is on (`game/draft-preference.ts`,
 * on by default) and announcements are on (off by default): two switches.
 *
 * ⚠️ **Rank 5g is #1812's**: a Delivery round (ADR 0059) — its end, a crash,
 * a missed house and a delivered one, ranked in that order among themselves.
 * BELOW every other event: a Delivery ride is a game laid over a ride, and
 * nothing it says is the machine under the rider (the trainer is sent the
 * road's grade and nothing else, DL5), the recording, or the ride's own
 * figures, so it never costs one of those its place. Delivery is solo (DL9),
 * so it never competes with a room's events at all. Above every reading,
 * because each is true of one moment. Among the four: the round's end first,
 * because it is the round's last word and must never be dropped; then a
 * crash, which costs the round a point and nothing else (ADR 0059 D-2: no
 * slow-down, and nothing is felt, because the trainer is sent the same); then
 * a miss before a delivery, because a missed house drops out of the next
 * round (DL2). Since #2362, a standing obstacle ahead on a level comes before
 * all four: it is the one a rider has seconds to act on, it is withdrawn once
 * passed, and a round's end never falls while one is ahead (no obstacle is
 * placed past the round's last house). A lower event behind a higher one is dropped by this core, so
 * the caller offers each on every call until it comes back as `kind`, the
 * "owed" rule of #647 — `hud/delivery-announce.ts` holds it, one sentence per
 * kind at most, so what is owed never grows into a queue. ⚠️ **Not in
 * {@link ALWAYS_SPOKEN}**, none of the four: they follow the rider's
 * announcement setting, said only when announcements are on. That is the
 * owner's ruling of 2026-10-28 on #1812 ("Only when announcements on"), which
 * reversed this PR's first cut. It decides nothing about #1316's `lap-ended`.
 * ⚠️ **The obstacle ahead IS in it** (#2362): the owner's ruling of 2026-11-08
 * on PR #2378 says a hazard is always said, whatever the setting, because ADR
 * 0065 D-10.9 allows no warning carried by sight alone. ⚠️ **So with
 * announcements off, a hazard sentence can hold the one window ahead of
 * "Control lost"** (#2395): a safety sentence higher in {@link PRIORITY} still
 * takes the slot from a hazard sentence that is waiting for it, because a
 * waiting event gives way to any higher one, but a hazard sentence already
 * said is not taken back, so "Control lost" can be up to
 * {@link ANNOUNCE_WINDOW_SECONDS} late behind it. The same holds for the house
 * to skip (#2365). Taking the window from a sentence already said would be
 * two sentences at once, which is what #396 exists to prevent.
 *
 * ⚠️ **Rank 5h is #1904's**: a solo lap race (ADR 0060) — its finish, a hit
 * taken, a lap done, an item gained and a change of place, ranked in that
 * order among themselves. BELOW every other event, Delivery's included, for
 * Delivery's reason: a lap race is a game laid over a ride, nothing it says
 * is the machine under the rider (no game event reaches the trainer, ADR 0060
 * D-2), and a ride runs one mode, so it never competes with a round. Among
 * the five: the finish first, the race's last word; a hit next, because it is
 * true of this second and explains a place lost in it; then a lap, an item
 * and the place, which a window's wait costs least. **The place is rate-limited
 * on top of the window** (`lap-race-announce.ts` §`PLACE_ANNOUNCE_SECONDS`):
 * a close race changes places every second, and a sentence each time would be
 * #396's continuous speech one kind at a time. The caller offers each on every
 * call until it comes back as `kind`, Delivery's "owed" rule, one sentence
 * per kind at most. ⚠️ **Not in {@link ALWAYS_SPOKEN}**, none of the five,
 * on the owner's Delivery ruling of 2026-10-28 applied to this mode: they
 * follow the rider's announcement setting. A ruling for this mode is the
 * owner's, and reversing it is the membership of one array.
 *
 * ## ⚠️ Some kinds are spoken with announcements OFF — {@link ALWAYS_SPOKEN}
 *
 * #395's table says the safety rows are *"on when announcements are on"*, and
 * this module departs from that cell on purpose. Those three sentences were
 * #394's status messages before #395 existed: each was its own `live` region
 * and was spoken to every rider with a screen reader, whatever they had
 * chosen, because SC 4.1.3 asks for exactly that. Moving them into the one
 * region (#445) is a change to HOW they are spoken; gating them behind a
 * switch that is off by default would have been a change to WHETHER, and would
 * have silenced "Control lost" for every rider who never opened Settings. The
 * owner may reverse this: it is the membership of one array.
 *
 * ⚠️ **The fourth is #551's `side-camera-lost`, for the same reason.** On the
 * Camera screen the phone's state is a status message (`views/
 * SideCameraControl.tsx` §`PhoneState`, `role="status"`), spoken to every
 * rider with a screen reader whatever they chose, as SC 4.1.3 asks. The same
 * fact on the ride going through a switch that is off by default would have
 * made it silent for exactly the rider who cannot see the line.
 *
 * #3837's `workout-control`, for #394's reason: the Ride screen's notice that
 * a workout is setting the trainer's resistance is a safety sentence on the
 * screen, so its one announcement does not wait for a setting that is off by
 * default.
 *
 * **Not announceable in this cut**, each for #395's reason: cadence and heart
 * rate (inferred only — nothing attested asks for them), the pacer and ghost
 * gaps (inferred; and when they are added the word describes the PACER, #255),
 * speed and wind (not attested; wind cannot change mid-ride, #335). The
 * position is never read at all: no field here is a coordinate, and ADR 0004
 * decision D binds every layer that formats one into a string.
 *
 * ## Pure, and it must stay pure
 *
 * It reads no clock and schedules nothing — `now` is a parameter, on the
 * caller's clock — and `eslint.config.js` makes a `Date`, a timer or
 * `speechSynthesis` in this file an error. It keeps no module state: the
 * carry-over is RETURNED, and the caller threads it back, so a second ride
 * cannot inherit the first one's last sentence.
 *
 * ⚠️ **No text-to-speech.** `window.speechSynthesis` is not supported in the
 * Android WebView (Chromium bug 40417848): a reader built on it works in a
 * desktop browser and is silent in the shipped app. The sentence goes into a
 * live region, and the rider's own screen reader speaks it.
 */

import type { AnnouncementPreference } from './announce-preference';
import { NO_READING, type HudReading } from './fields';

/** One sentence per this many seconds, at most. #395's window. */
export const ANNOUNCE_WINDOW_SECONDS = 3;
/** How far off an acknowledged target power must be to be worth a sentence. */
export const OFF_TARGET_SHARE = 0.1;
/** …and for how long, so a surge out of a corner is not one. */
export const OFF_TARGET_SECONDS = 5;

/** Something that happened, as opposed to a reading that is always there. */
export type AnnouncementEvent =
  | { readonly kind: 'trainer-lost'; readonly text: string }
  | { readonly kind: 'workout-fault'; readonly text: string }
  | { readonly kind: 'workout-control'; readonly text: string }
  | { readonly kind: 'interval-now'; readonly text: string }
  | { readonly kind: 'interval-ahead'; readonly text: string }
  | { readonly kind: 'climb-ahead'; readonly text: string }
  | { readonly kind: 'side-camera-lost'; readonly text: string }
  | { readonly kind: 'room-lost'; readonly text: string }
  | { readonly kind: 'room-race'; readonly text: string }
  | { readonly kind: 'race-start'; readonly text: string }
  | { readonly kind: 'room-rider'; readonly text: string }
  | { readonly kind: 'not-recording'; readonly text: string }
  | { readonly kind: 'screen-off-risk'; readonly text: string }
  | { readonly kind: 'erg-held'; readonly text: string }
  | { readonly kind: 'junction'; readonly text: string }
  | { readonly kind: 'hold-changed'; readonly text: string }
  | { readonly kind: 'plan-changed'; readonly text: string }
  | { readonly kind: 'test-cue'; readonly text: string }
  | { readonly kind: 'group-ride-cue'; readonly text: string }
  | { readonly kind: 'lap-ended'; readonly text: string }
  | { readonly kind: 'room-draft'; readonly text: string }
  | { readonly kind: 'delivery-obstacle-ahead'; readonly text: string }
  | { readonly kind: 'delivery-skip-house'; readonly text: string }
  | { readonly kind: 'delivery-round-over'; readonly text: string }
  | { readonly kind: 'delivery-crash'; readonly text: string }
  | { readonly kind: 'delivery-missed'; readonly text: string }
  | { readonly kind: 'delivery-delivered'; readonly text: string }
  | { readonly kind: 'lap-race-finish'; readonly text: string }
  | { readonly kind: 'lap-race-hit'; readonly text: string }
  | { readonly kind: 'lap-race-lap'; readonly text: string }
  | { readonly kind: 'lap-race-item'; readonly text: string }
  | { readonly kind: 'lap-race-place'; readonly text: string }
  | { readonly kind: 'pacer-say'; readonly text: string }
  | { readonly kind: 'ride-notice'; readonly text: string };

/** Every kind of sentence, events and readings together. */
export type AnnouncementKind =
  AnnouncementEvent['kind'] | 'power-off-target' | 'distance-tick' | 'power';

/**
 * The priority, as an order: earlier wins. ⚠️ This array IS the decision; a
 * comparator elsewhere would be a second copy of it.
 */
export const PRIORITY: readonly AnnouncementKind[] = [
  'trainer-lost',
  'workout-fault',
  // #3837, Owner decision D4: a workout has the trainer, said once as it
  // starts. Rank 2′: below what the trainer and the workout are doing wrong,
  // above the block, which is never said on a workout's first render anyway.
  'workout-control',
  'interval-now',
  'interval-ahead',
  'climb-ahead',
  'side-camera-lost',
  'room-lost',
  'room-race',
  // #2546: a race's countdown and its "Go", solo or in a room. Rank 5a″, below its end.
  'race-start',
  'room-rider',
  // #2381: this ride's recording could not start. Rank 5a⁗; the module note says why here.
  'not-recording',
  'screen-off-risk',
  'erg-held',
  // #2898: an open-world ride's next junction (ADR 0088 D-3). Rank 5c′: below
  // every fault and status, which say what the machine is doing, and above the
  // workout's own sentences, a lap and every game's, because a junction's
  // choice is final 100 m before it: a sentence a window late is a turn
  // missed. Owed until said, one sentence at a time (`junction-announce.ts`).
  'junction',
  // #1240: the heart-rate hold's sentence, BELOW every trainer and workout
  // fault and below a held *Set* (ADR 0048 D-12). Announcements on only, at
  // most once a minute — `workout/hold-text.ts` §`holdAnnouncement`.
  'hold-changed',
  // #1244: an accepted re-plan's one sentence, below the hold's (ADR 0048
  // D-12). Announcements on only, once for each accepted move, and never in a
  // segment above threshold power — `workout/replan-text.ts`
  // §`planChangeAnnouncement`.
  'plan-changed',
  // #3685: a threshold test's time cue (ADR 0048's amendment of 2026-12-03,
  // #3676 Q3). Rank 5d″: below every safety and workout sentence, the hold's
  // and an accepted re-plan's included, and above a group ride's cue, a lap
  // and every reading. Facts about the test only, at most one a minute,
  // announcements ON only, offered once and never owed: behind a higher
  // sentence it is dropped, not queued. Every cue is on the screen too.
  'test-cue',
  // #3305, ADR 0101 D-5.5: an AI group ride's cue. Rank 5d′: below every
  // safety and workout sentence, above a lap and every reading. Offered once
  // and never owed, so behind a higher sentence it is dropped, not queued.
  'group-ride-cue',
  // #1312: a lap of the course, as it ends. The lowest event, BELOW an
  // accepted re-plan: that sentence is about the workout the trainer is
  // being driven through, and a lap is a figure about the ride. Rank 5e.
  'lap-ended',
  // #787: into or out of a room's draft. The lowest of the ride's events: rank 5f.
  'room-draft',
  // #1812: a Delivery round, below every other event and above every
  // reading. Rank 5g; the module note says why this order among the four.
  // #2362: a standing obstacle ahead on a level, first among them, because it
  // is the one a rider has seconds to act on and is dropped once passed.
  'delivery-obstacle-ahead',
  // #2365: a house ahead that must not get a parcel, next, for the same reason.
  'delivery-skip-house',
  'delivery-round-over',
  'delivery-crash',
  'delivery-missed',
  'delivery-delivered',
  // #1904: a lap race, below a Delivery round's and above every reading.
  // Rank 5h; the module note says why this order among the five.
  'lap-race-finish',
  'lap-race-hit',
  'lap-race-lap',
  'lap-race-item',
  'lap-race-place',
  // #2712, ADR 0072 D-4: the AI pacer's line of feedback, the lowest event:
  // it is encouragement, and every other event says something about the
  // ride. Rank 5i. With announcements on only, as the issue asks.
  'pacer-say',
  // #2388: a light ride notice — a riding streak. Below the pacer's line:
  // nothing about the ride depends on it. Rank 5j. Announcements on only; with
  // them off its notice is a polite status message (`hud/ride-notice.ts`).
  'ride-notice',
  'power-off-target',
  'distance-tick',
  'power',
];

/**
 * The kinds said whether or not the rider turned announcements on — #445.
 * @see the module note §"Some kinds are spoken with announcements OFF". The heading
 * carries no count since #2395's review: it said three, then seven, with ten here.
 */
export const ALWAYS_SPOKEN: readonly AnnouncementKind[] = [
  'trainer-lost',
  'workout-fault',
  // #3837: who sets the resistance under the rider is a safety sentence, so a
  // setting that is off by default must not silence it. Rank 2′.
  'workout-control',
  'interval-now',
  'side-camera-lost',
  // #782: the room gone is a status, for the side camera's reason. @see the module note, rank 5a′
  'room-lost',
  // #785: a race over is the room's word on what the rider is doing. Rank 5a″.
  // #2546: and not its countdown or its "Go" (`race-start`), the owner's ruling of 2026-11-12.
  'room-race',
  // #2381: this ride is not being recorded is a status, for room-lost's reason. Rank 5a⁗.
  'not-recording',
  // #2362: a standing obstacle ahead on a level, ALWAYS said: the owner's ruling of
  // 2026-11-08 on PR #2378, as ADR 0065 D-10.9 requires (no hazard warned by sight alone).
  'delivery-obstacle-ahead',
  // #2365: a house ahead that must not get a parcel, ALWAYS said, for the same
  // reason: ADR 0065 D-10.5 tells it apart in words, never by sight alone.
  'delivery-skip-house',
  // #2898: an open-world junction ahead, a choice made and the lock, ALWAYS
  // said: ADR 0088 D-3 has the prompt announced when it appears and when it
  // locks, and the prompt is a status message (SC 4.1.3), so a setting that is
  // off by default must not silence it. Proposed in #2898's pull request, for
  // the owner; reversing it is the membership of this array.
  'junction',
  // #1812: and no other Delivery kind. The owner's ruling of 2026-10-28: a
  // delivery, a miss, a crash and the round's end follow the setting. Rank 5g.
  // #1904: and no lap-race kind, on that ruling. Rank 5h.
];

/**
 * What the announcer does with announcements off: the {@link ALWAYS_SPOKEN} kinds and
 * nothing else — every reading and every optional event is `'never'`.
 */
function statusOnly(preference: AnnouncementPreference): AnnouncementPreference {
  return {
    ...preference,
    enabled: true,
    powerEverySeconds: 'never',
    distanceEvery: 'never',
    intervalLeadSeconds: 'never',
    climbLeadMetres: 'never',
  };
}

/**
 * The readings a sentence may be built from. Everything else is not announceable.
 *
 * ⚠️ **The moving time (`fields.ts` §`MOVING_TIME_KEY`) is deliberately NOT
 * here — #1111's decision, recorded where it would be reversed.** It is a
 * reading, not an event: it changes every second by exactly a second, so it
 * has no threshold that means anything to cross, and a sentence on a cadence
 * would spend the one window (#396) a climb or a fault may need. A rider who
 * wants it reads the field. Making it speakable is a #395-shaped decision —
 * a rank, a trigger and a "never" setting — not a key added to this list;
 * `announce.test.ts` §"#1111" goes red if it is added on its own.
 */
export const ANNOUNCEABLE_READINGS: readonly string[] = ['power', 'remaining'];

export interface AnnounceInput {
  /** The caller's clock, in seconds. The only time this module knows. */
  readonly now: number;
  /** `hudReadings`' output, as the HUD renders it. */
  readonly readings: readonly HudReading[];
  /**
   * The distance to go in the rider's own unit, with that unit's spoken
   * plural — both from `units/format.ts`. Absent where there is no route.
   */
  readonly remaining?: { readonly value: number; readonly unit: string } | undefined;
  /**
   * The power the trainer has ACKNOWLEDGED holding, in watts, when it is in
   * ERG. Never a target it has only been asked for (#398).
   */
  readonly acknowledgedTarget?: number | undefined;
  readonly events?: readonly AnnouncementEvent[] | undefined;
  readonly preference: AnnouncementPreference;
}

/** What the caller threads back in. Returned, never kept here. */
export interface AnnouncerState {
  readonly lastSpokenAt: number | undefined;
  /** When power was last said — or the baseline the cadence counts from. */
  readonly powerFrom: number | undefined;
  /** The last distance mark counted from, in the rider's unit. */
  readonly distanceMark: number | undefined;
  /** The one event waiting for the window. @see PRIORITY */
  readonly pending: AnnouncementEvent | undefined;
  readonly offTargetSince: number | undefined;
  readonly offTargetSaid: boolean;
}

export const INITIAL_ANNOUNCER: AnnouncerState = {
  lastSpokenAt: undefined,
  powerFrom: undefined,
  distanceMark: undefined,
  pending: undefined,
  offTargetSince: undefined,
  offTargetSaid: false,
};

export interface Announcement {
  /** At most one sentence. `undefined` on most calls, by design. */
  readonly sentence: string | undefined;
  /**
   * What the sentence was about — #400. A non-speech cue plays only on the
   * frame its sentence is said, so a rider with the sound off loses nothing:
   * the cue is never the sole carrier of anything.
   */
  readonly kind: AnnouncementKind | undefined;
  readonly state: AnnouncerState;
}

const rank = (kind: AnnouncementKind): number => PRIORITY.indexOf(kind);

/**
 * The same state with its waiting event taken back, when `stale` says it is no
 * longer true — PR #599's review, N1. Pure, like {@link announce}.
 *
 * An event waits for the window rather than being dropped, because it is
 * safety; the cost is that one which stopped being true while it waited is
 * still said, up to {@link ANNOUNCE_WINDOW_SECONDS} late. The one caller that
 * knows a sentence has gone stale is the one that produced it — a workout's
 * "Eased: …" once the rescue has cleared — so it asks for it back here rather
 * than this module guessing from the text.
 */
export function withdrawPending(
  state: AnnouncerState,
  stale: (event: AnnouncementEvent) => boolean,
): AnnouncerState {
  return state.pending !== undefined && stale(state.pending)
    ? { ...state, pending: undefined }
    : state;
}

/**
 * The spoken form of the power reading. ⚠️ A dropped sensor is "no power
 * reading" — never "zero", never "nought": `fields.ts` §`NO_READING` renders a
 * dash for exactly this, and a sentence that said a number would be the
 * wrong-harness shape in a new place.
 */
export function spokenPower(reading: HudReading | undefined): string {
  if (reading === undefined || reading.stale || reading.value === NO_READING) {
    return 'No power reading';
  }
  return `Power ${reading.value} watts`;
}

/**
 * The distance to go as the announcer hears it — #399: **read off the HUD's own
 * rendered reading**, never recomputed.
 *
 * ⚠️ `fields.ts` §`hudReadings` decides what "To go" means — to the end of
 * THIS lap, through `plan.ts` §`planProgress`, in the rider's own unit — and a
 * spoken form that did its own `totalDistance − odometer` would say "0 to go"
 * for the whole of lap two of a loop (#296) while the screen said 4.2. So this
 * parses the digits the rider can see and nothing else. `undefined` when the
 * field is absent or shows no number.
 */
export function remainingFrom(
  readings: readonly HudReading[],
  unit: string,
): { readonly value: number; readonly unit: string } | undefined {
  const shown = readings.find((reading) => reading.key === 'remaining');
  const value = shown === undefined || shown.stale ? Number.NaN : Number(shown.value);
  return Number.isFinite(value) ? { value, unit } : undefined;
}

/**
 * A distance mark, as a rider hears it: `12`, or `0.5` — never `12.0`. Also
 * how `climb-ahead.ts` says a climb a quarter of a mile or more away (#1440's
 * review), so the two sentences say miles alike.
 */
export function spokenNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/** Advance the announcer to `now`. Pure. @see the module note */
export function announce(state: AnnouncerState, input: AnnounceInput): Announcement {
  const { now } = input;
  // ⚠️ Off is off for every READING and every optional event — nothing said,
  // and no baseline carried into the moment it is switched on — but NOT for
  // the three status kinds #394 already spoke to everyone (#445), nor #551's
  // side camera, which the Camera screen already spoke to everyone.
  const off = !input.preference.enabled;
  const preference = off ? statusOnly(input.preference) : input.preference;

  // Events: keep the highest; a lower one arriving behind it is dropped.
  let pending = state.pending;
  for (const event of input.events ?? []) {
    if (off && !ALWAYS_SPOKEN.includes(event.kind)) continue;
    if (event.kind === 'interval-ahead' && preference.intervalLeadSeconds === 'never') continue;
    if (event.kind === 'climb-ahead' && preference.climbLeadMetres === 'never') continue;
    if (pending === undefined || rank(event.kind) <= rank(pending.kind)) {
      pending = event;
    }
  }

  const candidates: { readonly kind: AnnouncementKind; readonly sentence: string }[] = [];
  if (pending !== undefined) {
    candidates.push({ kind: pending.kind, sentence: pending.text });
  }

  // Only what is announceable is read at all — a reading added to the HUD is
  // not spoken until somebody adds it here, deliberately.
  const readable = input.readings.filter((reading) => ANNOUNCEABLE_READINGS.includes(reading.key));
  const power = readable.find((reading) => reading.key === 'power');

  // Power off an acknowledged target, held for a while. ⚠️ It is the POWER
  // row's second trigger — #395's "a time cadence, or a threshold in ERG" — so
  // the power row's "never" silences it too. Until PR #444's review it did not,
  // and a rider who had switched power off still heard "Power 150 watts, under
  // the 200 watt target"; a reviewer who remembers a test pinning that is
  // reading the old file.
  let offTargetSince = state.offTargetSince;
  let offTargetSaid = state.offTargetSaid;
  const target = input.acknowledgedTarget;
  const watts = power === undefined || power.stale ? Number.NaN : Number(power.value);
  if (
    preference.powerEverySeconds !== 'never' &&
    target !== undefined &&
    target > 0 &&
    Number.isFinite(watts)
  ) {
    if (Math.abs(watts - target) / target >= OFF_TARGET_SHARE) {
      offTargetSince ??= now;
      if (!offTargetSaid && now - offTargetSince >= OFF_TARGET_SECONDS) {
        candidates.push({
          kind: 'power-off-target',
          sentence: `Power ${String(Math.round(watts))} watts, ${
            watts < target ? 'under' : 'over'
          } the ${String(Math.round(target))} watt target`,
        });
      }
    } else {
      offTargetSince = undefined;
      offTargetSaid = false;
    }
  } else {
    offTargetSince = undefined;
    offTargetSaid = false;
  }

  // The distance tick: a mark crossed going DOWN. Going up is a new lap, and a
  // new baseline rather than a sentence.
  let distanceMark = state.distanceMark;
  const every = preference.distanceEvery;
  const remaining = input.remaining;
  if (remaining !== undefined && every !== 'never' && every > 0) {
    const mark = Math.floor(remaining.value / every) * every;
    if (distanceMark !== undefined && mark < distanceMark) {
      candidates.push({
        kind: 'distance-tick',
        sentence: `${spokenNumber(distanceMark)} ${remaining.unit} to go`,
      });
    }
    distanceMark = mark;
  } else {
    distanceMark = undefined;
  }

  // Power on a cadence, counted from the first call rather than said at once.
  let powerFrom = state.powerFrom ?? now;
  const cadence = preference.powerEverySeconds;
  if (cadence !== 'never' && now - powerFrom >= cadence) {
    candidates.push({ kind: 'power', sentence: spokenPower(power) });
  }

  const windowOpen =
    state.lastSpokenAt === undefined || now - state.lastSpokenAt >= ANNOUNCE_WINDOW_SECONDS;
  const chosen = windowOpen
    ? candidates.reduce<(typeof candidates)[number] | undefined>(
        (best, each) => (best === undefined || rank(each.kind) < rank(best.kind) ? each : best),
        undefined,
      )
    : undefined;

  // Readings that wanted to speak and did not are DROPPED: their baselines
  // move on as if they had spoken, so they do not all fire the moment the
  // window opens. An event waits — it is safety — until it is said.
  if (candidates.some((each) => each.kind === 'power')) powerFrom = now;
  if (candidates.some((each) => each.kind === 'power-off-target')) offTargetSaid = true;

  return {
    sentence: chosen?.sentence,
    kind: chosen?.kind,
    state: {
      lastSpokenAt: chosen === undefined ? state.lastSpokenAt : now,
      powerFrom: off ? undefined : powerFrom,
      distanceMark,
      pending: chosen !== undefined && chosen.kind === pending?.kind ? undefined : pending,
      offTargetSince,
      offTargetSaid,
    },
  };
}
