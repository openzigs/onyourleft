// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page the RIDE SCREEN half of the browser gate drives — #422.
 *
 * ⚠️ Not `ride.html`. That page is the trainer GAME's stage; this is
 * `views/RideView.tsx`, the screen at `#/` where a ride is recorded, a trainer
 * is given control and a structured workout is started. The two are different
 * routes, and #422's comment is that the defect everybody had measured on the
 * first was worse on the second.
 *
 * It renders the **real** `shell/AppShell.tsx` at the **real** ride route,
 * under the **real** `design/theme.css`, and hands it the repository's own test
 * doubles for the three things that screen reads — a ride controller, the
 * workout library and the athlete's threshold. Nothing about the geometry is
 * this file's.
 *
 * ## What it exists to catch
 *
 * Measured on the owner's Pixel Tablet in landscape on 2026-09-20: the Ride
 * screen was cut off at `RideControls`, with **`WorkoutPanel` entirely below
 * the fold** — so structured workouts were invisible. The owner, trying to
 * answer #372's open safety question (does ERG release when a workout ends?),
 * started a recording believing it was a workout. The wire showed Request
 * Control, 103 seconds of nothing, then Stop: zero ERG targets. **A layout
 * defect produced a false answer to a safety question**, and it looked like a
 * clean pass.
 *
 * The cause was `.oyl-main`'s `max-width: var(--oyl-measure)` — a prose reading
 * measure applied to a control surface — and no gate measured any ride screen
 * at a landscape-tablet viewport.
 *
 * ## The fixture is the state with the MOST on the screen
 *
 * Mid-ride, with a trainer that has granted control and holds a target (so
 * `TrainerPanel` shows its whole form), a saved workout and a threshold (so
 * `WorkoutPanel` lists it **with the control that starts it**, which is the
 * control the owner could not see), and a paired sensor. A page that fits idle
 * and overflows mid-ride is the failure this would otherwise miss.
 *
 * ⚠️ **"The most" is about which panels are open, not about how long a list
 * is, and this header used to read as though it were both.** The library here
 * holds ONE saved workout. `WorkoutPanel` lists the whole library, so a rider
 * with ten has nine more start controls below wherever this one landed. That
 * is a list that scrolls, by design — what the gate covers is that the panel,
 * and the **first** control in it, are on the screen, which is what tells a
 * rider structured workouts exist at all. Do not read a green run as "every
 * workout is reachable without scrolling".
 *
 * ## The control
 *
 * ⚠️ `window.__oylRideView.constrain()` puts the page back the way #422 found
 * it — it swaps `oyl-main--instruments` for `oyl-main--prose` on the live
 * `main`, and takes `oyl-ride` off the wrapper so the three groups are one
 * column again. Those two classes are the whole of what #422 changed — and the spec
 * requires the control that starts a workout to be **below the fold again** at the
 * tablet viewport. Without it, "every control is on screen" is equally true of
 * a page that rendered no controls.
 *
 * ## What this page does NOT prove
 *
 * That the screen looks right, or that a thumb on a real tablet reaches any of
 * it. And nothing about Bluetooth: the controller is a stub, so *pressing* a
 * control here does nothing at all.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

import {
  beatsPerMinute,
  CADENCE_WORKOUTS,
  expandWorkout,
  kilocalories,
  metres,
  RAMP_TEST,
  seconds,
  tailorWorkout,
  TEST_OVER_REASON,
  thresholdShare,
  TWENTY_MINUTE_TEST,
  unixSeconds,
  watts,
  type WorkoutRescue,
} from '@onyourleft/domain';
import {
  activityId,
  athleteId,
  workoutId,
  type AthleteRecord,
  type WorkoutRecord,
} from '@onyourleft/store';

import { stubAnalysis } from '../src/analysis/testing';
import { scriptedSidePairing } from '../src/camera/testing';
import { stubActivity } from '../src/detail/testing';
import { RIDE_NOTIFICATION_REFUSED, type RideSnapshot } from '../src/ride/controller';
import { idleSnapshot, ridingSnapshot, stubRideController } from '../src/ride/testing';
import { RIDE_READINGS_STORAGE_KEY } from '../src/ride/reading-choice';
import type { SendRidePort } from '../src/send-ride/send-ride-port';
import { AppShell } from '../src/shell/AppShell';
import { viewGroupsLoaded } from './views-loaded';
import type { CapabilityProbe } from '../src/support/bluetooth-support';
import { workoutRescueText } from '../src/workout/rescue-text';
import type { WorkoutBlock } from '@onyourleft/domain';
import type { WorkoutHold } from '../src/workout/hold-text';
import { replanSentence } from '../src/workout/replan-text';
import { raiseRefusedText } from '../src/workout/session';
import { withTraceSample, type WorkoutTraceSample } from '../src/workout/workout-graph';
import { workoutStub } from '../src/workouts/testing';

// The shipping stylesheet, which is the whole point — see this file's header.
import '../src/design/theme.css';
import '../src/design/tailwind.css';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };
const ATHLETE = athleteId('harness');
const PATIENCE_MS = 10_000;

/**
 * `rideview.html?replans=available` — #1244, #1245: the state in which the
 * workout chooser shows the per-ride switch, *Re-plan during the ride*, with
 * #1245's whole disclosure under it. A re-plan can be offered only to a rider
 * who is signed in to an instance (the stub controller says so) and has set
 * their own threshold heart rate as well as power (the rider below has), so
 * this is the only state that puts the switch on the page.
 *
 * ⚠️ Not the default, on purpose: every other case of this page measures the
 * chooser a rider with no instance sees, which is most riders, and nine more
 * sentences under it would change what those cases have always measured.
 */
const REPLANS_AVAILABLE =
  new URLSearchParams(window.location.search).get('replans') === 'available';

/**
 * `rideview.html?threshold=none` — #3682: a rider with no threshold power, so
 * the chooser refuses every workout. With `&from=150` the address offers the
 * ramp test from a starting point of 150 W, which is the one *Ride* then.
 */
const NO_THRESHOLD = new URLSearchParams(window.location.search).get('threshold') === 'none';
const STARTING_POINT = new URLSearchParams(window.location.search).get('from');
/**
 * `rideview.html?ride=idle&sent=saved` — #3667: the saved workout sent here by
 * *Ride it* on Workouts, so the idle screen shows it as the ready-to-ride card.
 */
const SENT_SAVED = new URLSearchParams(window.location.search).get('sent') === 'saved';

const RIDER: AthleteRecord = {
  id: ATHLETE,
  displayName: 'Harness',
  createdAt: unixSeconds(1),
  ...(NO_THRESHOLD ? {} : { thresholdPower: watts(250) }),
  ...(REPLANS_AVAILABLE ? { thresholdHeartRate: beatsPerMinute(170) } : {}),
};

/**
 * `rideview.html?workouts=many` — #1244's review: a rider with a LIBRARY, so
 * the re-plan switch, which follows the list, is far below the fold. Twelve
 * workouts, the first of them {@link WORKOUT}, so every case that looks for
 * its *Ride* still finds it first.
 */
const MANY_WORKOUTS = new URLSearchParams(window.location.search).get('workouts') === 'many';

/**
 * `rideview.html?workouts=fault` — #1329: the saved workouts read once, and a
 * second read that FAILED, so *"Your saved workouts could not be read on this
 * device…"* stands in the chooser with the list still under it. With the
 * re-plan switch above the list (`?replans=available`) the warning is between
 * the two. `WorkoutPanel` reads the library again whenever it is handed a new
 * port and keeps what it had when that read fails; {@link run} hands it one.
 */
const WORKOUTS_FAULT = new URLSearchParams(window.location.search).get('workouts') === 'fault';

const WORKOUT: WorkoutRecord = {
  id: workoutId('sweet-spot'),
  createdBy: ATHLETE,
  name: 'Sweet spot, three by twelve',
  workout: {
    name: 'Sweet spot, three by twelve',
    blocks: [{ kind: 'steady', seconds: seconds(720), target: thresholdShare(0.9) }],
  },
  createdAt: unixSeconds(1),
  updatedAt: unixSeconds(1),
};

/**
 * `rideview.html?workout=eased` — #605: a workout RUNNING, with the stall
 * rescue holding its target at the trainer's floor. `?workout=running` is the
 * same workout with no rescue, which is the apparatus's control: the notice
 * this page is asked to measure must be ABSENT there.
 *
 * ⚠️ **Through the stub controller's snapshot, not the real controller**, for
 * the reason the rest of this page is: the geometry is what is measured, and
 * `WorkoutPanel` renders the notice from `RideWorkoutSnapshot.rescue` exactly
 * as it does from the real one (`controller.ts` §`rescue`). What the real
 * player puts there is `ride-announcer.a11y.test.tsx`'s and
 * `workout/session.test.ts`'s to assert, not a layout gate's.
 *
 * ⚠️ **The floor, with "Pedalling has stopped"**, because of the rescue's
 * producible sentences it is the longest WHOLE one — only the floor adds the
 * two-step way back — and the whole one is what a rider who opens *How the
 * target comes back* reads. The longest HEADLINE is the spiralling relief's
 * (84 characters against 78), which is six characters on a line that wraps
 * at about 60, so it is the whole sentence that binds.
 */
const WORKOUT_STATE = new URLSearchParams(window.location.search).get('workout');

/**
 * `rideview.html?workout=hold` — #1240: a workout running a heart-rate hold,
 * so its notice (the range, the target and one sentence) stands in the
 * running workout's section. Through the stub's snapshot, for
 * {@link WORKOUT_STATE}'s reason: `ride/controller.test.ts` §"#1240" drives
 * the real controller; this page measures where the notice lands.
 *
 * ⚠️ **The longest sentence `workout/hold-text.ts` can produce** — a range
 * above the rider's threshold heart rate — because the one that binds a fold
 * is the one that wraps furthest.
 */
const HOLD: WorkoutHold = {
  reason: 'ineligible',
  off: 'range',
  range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
  target: 125,
};

const HOLD_WORKOUT = {
  name: 'Endurance hold',
  workout: {
    name: 'Endurance hold',
    blocks: [
      {
        kind: 'heart-rate-hold' as const,
        seconds: seconds(1800),
        range: HOLD.range,
        startShare: thresholdShare(0.5),
        ceilingShare: thresholdShare(0.8),
      },
    ],
  },
};

/**
 * `rideview.html?workout=replan` — #1244: a workout running with an accepted
 * re-plan waiting for the next block, so its sentence and *Keep the plan*
 * stand in the running workout's section and the graph draws what the move
 * replaced as a dotted outline. Through the stub's snapshot, for
 * {@link WORKOUT_STATE}'s reason: `ride/controller.test.ts` §"#1244" drives
 * the real controller; this page measures where the control lands.
 *
 * ⚠️ **The longest sentence `workout/replan-text.ts` can produce** — a hold's
 * range moved, for the longest reason — because the one that binds a fold is
 * the one that wraps furthest. The picture is a different move (the third
 * block shortened by two minutes): the sentence is chosen for its length and
 * the plan for its outline, and this page measures both.
 */
const REPLAN_SENTENCE = replanSentence(
  { kind: 'move-hold-range', block: 2, bpm: -5 },
  'heart-rate-high',
  2,
);

const replanBlocks = (third: number) => [
  { kind: 'steady' as const, seconds: seconds(300), target: thresholdShare(0.6) },
  { kind: 'steady' as const, seconds: seconds(600), target: thresholdShare(0.9) },
  { kind: 'steady' as const, seconds: seconds(third), target: thresholdShare(0.8) },
  { kind: 'steady' as const, seconds: seconds(300), target: thresholdShare(0.5) },
];
const REPLAN_LOADED = expandWorkout({ name: 'Tempo', blocks: replanBlocks(600) });
const REPLAN_REVISED = expandWorkout({ name: 'Tempo', blocks: replanBlocks(480) });

/**
 * Which moment of a re-plan this page shows, by `?workout=`:
 *
 * - `replan` — a move WAITING: its sentence, *Keep the plan*, the outline.
 * - `replan-applied` — its block has begun: no sentence, the outline stays.
 * - `replan-kept` — the rider pressed *Keep the plan*: *"The plan stays as it
 *   was."*, the loaded plan, no outline.
 * - `replan-discarded` — a pause or a lost trainer dropped it: its one
 *   sentence (`replan-text.ts` §`REPLAN_DISCARDED`), the loaded plan, no
 *   outline.
 * - `replan-on` — re-plans on and nothing waiting, which is most of a
 *   workout: *Switch re-plans off* beside *End workout*, and nothing else.
 * - `replan-off` — the rider switched them off: the line that says so in
 *   place of the control.
 *
 * ⚠️ Every one of these but `replan-off` shows *Switch re-plans off*: a
 * workout with re-plans on always does (#1244's review).
 */
const REPLAN_STATE: 'waiting' | 'applied' | 'kept' | 'discarded' | 'on' | 'off' | undefined =
  WORKOUT_STATE === 'replan-on'
    ? 'on'
    : WORKOUT_STATE === 'replan-off'
      ? 'off'
      : WORKOUT_STATE === 'replan'
        ? 'waiting'
        : WORKOUT_STATE === 'replan-applied'
          ? 'applied'
          : WORKOUT_STATE === 'replan-kept'
            ? 'kept'
            : WORKOUT_STATE === 'replan-discarded'
              ? 'discarded'
              : undefined;

/**
 * #1307: the last five minutes the running workout's graph draws, full to its
 * window and ending at the stub's `elapsedSeconds` (312). Fixed numbers, so
 * two loads measure one picture.
 */
function graphTrace(target: number): readonly WorkoutTraceSample[] {
  return Array.from({ length: 300 }, (_, index) => ({
    at: 13 + index,
    target,
    power: Math.max(0, target + Math.round(8 * Math.sin(index / 9))),
    heartRate: undefined,
    range: undefined,
  }));
}

/**
 * #1307, second pass — three states the first pass had no fixture for, so
 * nothing drew them and nothing gated them. Each is a whole stub workout:
 * the plan, where the rider is in it, what the trainer holds and the last
 * five minutes, all fixed numbers.
 *
 * - `?workout=holding`: a heart-rate hold that IS running, with a heart-rate
 *   trace and its range — the three-lane drawing. (`?workout=hold` is #1240's
 *   hold that is OFF, the longest notice; it has no range to draw.)
 * - `?workout=raised`: a 30 % block (75 W) on a trainer whose minimum is
 *   100 W — #1297: the plan lane's dashed outline and shaded step.
 * - `?workout=stepped`: intervals, so the confirmed target in the third lane
 *   is steps and the rider's power follows each one late.
 */
interface GraphFixture {
  readonly name: string;
  readonly blocks: readonly WorkoutBlock[];
  readonly elapsedSeconds: number;
  readonly holdingWatts: number | undefined;
  readonly nowRiding: string | undefined;
  readonly hold?: WorkoutHold;
  /** The confirmed target at a second of the workout; `undefined` where none is known. */
  readonly target: (at: number) => number | undefined;
  readonly heartRate?: (at: number) => number;
  /** As the real controller sets each — `ride/controller.ts` §`RideWorkoutSnapshot`. */
  readonly status?: 'running' | 'paused' | 'finished';
  readonly done?: NonNullable<RideSnapshot['workout']>['done'];
  readonly hasControl?: boolean;
  /** Why control went — `TrainerSnapshot.lost`, which draws *Control lost*. */
  readonly lost?: RideSnapshot['trainer']['lost'];
  readonly refused?: boolean;
  readonly fault?: string;
  readonly raisedFromWatts?: number;
  /** A hold that ran in the window but is not the snapshot's `hold` now (a pause). */
  readonly range?: WorkoutHold['range'];
  /** The readings now, where they are not the newest sample's (a pause). */
  readonly live?: { readonly power: number | undefined; readonly heartRate: number | undefined };
}

const RUNNING_HOLD: WorkoutHold = {
  reason: 'lowered',
  range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
  target: 119,
};

const GRAPH_FIXTURES: Readonly<Record<string, GraphFixture>> = {
  holding: {
    name: 'Endurance hold',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
      {
        kind: 'heart-rate-hold',
        seconds: seconds(1800),
        range: RUNNING_HOLD.range,
        startShare: thresholdShare(0.5),
        ceilingShare: thresholdShare(0.8),
      },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.4) },
    ],
    elapsedSeconds: 1200,
    holdingWatts: RUNNING_HOLD.target,
    nowRiding: '30 min holding 130–140 bpm',
    hold: RUNNING_HOLD,
    // Raised while heart rate is under the range, then lowered as it goes over.
    target: (at) =>
      at < 1020 ? 125 + Math.floor((at - 900) / 30) * 3 : 137 - Math.floor((at - 1020) / 30) * 3,
    heartRate: (at) => Math.round(127 + 16 * Math.sin(((at - 900) / 300) * 2.2) + Math.sin(at / 7)),
  },
  raised: {
    name: 'Easy spin',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(900), target: thresholdShare(0.3) },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.6) },
    ],
    elapsedSeconds: 780,
    holdingWatts: 100,
    // The session's own word for it, as the controller hands it on (#1305).
    raisedFromWatts: 75,
    nowRiding: '15 min at 30%',
    target: (at) => (at <= 600 ? 150 : 100),
  },
  /*
   * #1307's third review — four states in which the graph must not state a
   * target the trainer does not hold. Each is the snapshot the real
   * controller was seen to produce (`ride/controller.test.ts` §"#1307").
   *
   * - `?workout=paused`: paused in a 90 % block. The pause eased the trainer
   *   to its 50 W minimum; the newest sample is from before the ease.
   * - `?workout=paused-hold`: the same inside a heart-rate hold, where the
   *   snapshot carries no `hold` while paused.
   * - `?workout=refused`: a first block of 30 % (75 W) on a trainer whose
   *   minimum is 150 W: no target was sent for it (#1305).
   * - `?workout=lost`: control lost in a 60 % block, and the workout has run
   *   on into a 100 % one. 150 W is only the last write.
   * - `?workout=control-taken`: the moment control goes, as the controller
   *   hands it over (#4699): the reason it went, and the workout PAUSED. The
   *   *Control lost* notice stands in the Trainer group, and the card has its
   *   *Paused* line and its *Next* line, so it is taller than
   *   `lost`, which has neither.
   */
  paused: {
    name: 'Sweet spot, three by twelve',
    blocks: [{ kind: 'steady', seconds: seconds(720), target: thresholdShare(0.9) }],
    elapsedSeconds: 312,
    status: 'paused',
    holdingWatts: 50,
    live: { power: 0, heartRate: undefined },
    nowRiding: '12 min at 90%',
    target: () => 225,
  },
  'paused-hold': {
    name: 'Endurance hold',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
      {
        kind: 'heart-rate-hold',
        seconds: seconds(1800),
        range: RUNNING_HOLD.range,
        startShare: thresholdShare(0.5),
        ceilingShare: thresholdShare(0.8),
      },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.4) },
    ],
    elapsedSeconds: 1200,
    status: 'paused',
    holdingWatts: 50,
    range: RUNNING_HOLD.range,
    live: { power: 0, heartRate: 124 },
    nowRiding: '30 min holding 130–140 bpm',
    target: (at) =>
      at < 1020 ? 125 + Math.floor((at - 900) / 30) * 3 : 137 - Math.floor((at - 1020) / 30) * 3,
    heartRate: (at) => Math.round(127 + 16 * Math.sin(((at - 900) / 300) * 2.2) + Math.sin(at / 7)),
  },
  refused: {
    name: 'Easy spin',
    blocks: [
      { kind: 'steady', seconds: seconds(900), target: thresholdShare(0.3) },
      { kind: 'steady', seconds: seconds(900), target: thresholdShare(0.8) },
    ],
    elapsedSeconds: 312,
    holdingWatts: undefined,
    refused: true,
    fault: raiseRefusedText(watts(150)),
    nowRiding: '15 min at 30%',
    target: () => undefined,
  },
  lost: {
    name: 'Two blocks',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(900), target: thresholdShare(1) },
    ],
    elapsedSeconds: 780,
    holdingWatts: 150,
    hasControl: false,
    nowRiding: '15 min at 100%',
    // Control went at 560 s: no confirmed target since.
    target: (at) => (at < 560 ? 150 : undefined),
  },
  'control-taken': {
    name: 'Two blocks',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(900), target: thresholdShare(1) },
    ],
    elapsedSeconds: 312,
    status: 'paused',
    holdingWatts: 150,
    hasControl: false,
    lost: 'permission-lost',
    nowRiding: '10 min at 60%',
    target: () => 150,
  },
  stepped: {
    name: 'Two-minute efforts',
    blocks: [
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.6) },
      {
        kind: 'intervals',
        repeats: 5,
        hardSeconds: seconds(120),
        hardTarget: thresholdShare(1.05),
        easySeconds: seconds(120),
        easyTarget: thresholdShare(0.55),
      },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
    ],
    elapsedSeconds: 830,
    holdingWatts: 263,
    nowRiding: '2 min at 105%',
    // Hard from 300 s, two minutes on and two off; the write lands a second late.
    target: (at) => (Math.floor((at - 301) / 120) % 2 === 0 ? 263 : 138),
  },
  /*
   * #3664: `stepped` 7 s before its third effort ends (900 s): the Now card's
   * countdown, "Next in 0:07" and the same next step `stepped` names, so the
   * two cards can be measured against each other.
   */
  countdown: {
    name: 'Two-minute efforts',
    blocks: [
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.6) },
      {
        kind: 'intervals',
        repeats: 5,
        hardSeconds: seconds(120),
        hardTarget: thresholdShare(1.05),
        easySeconds: seconds(120),
        easyTarget: thresholdShare(0.55),
      },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
    ],
    elapsedSeconds: 893,
    holdingWatts: 263,
    nowRiding: '2 min at 105%',
    target: (at) => (Math.floor((at - 301) / 120) % 2 === 0 ? 263 : 138),
  },
  /*
   * #3669: `stepped` ridden to its end, after *Skip warm-up* and with the set
   * eased once. The counts are the block log's, whose blocks are the plan's
   * three and not its twelve steps (`ride/controller.test.ts` §"#3669").
   */
  finished: {
    name: 'Two-minute efforts',
    blocks: [
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.6) },
      {
        kind: 'intervals',
        repeats: 5,
        hardSeconds: seconds(120),
        hardTarget: thresholdShare(1.05),
        easySeconds: seconds(120),
        easyTarget: thresholdShare(0.55),
      },
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
    ],
    elapsedSeconds: 1800,
    status: 'finished',
    done: { ridden: 2, cutShort: 0, skipped: 1, eased: 1, of: 3 },
    // What the release wrote: the floor, then the Stop.
    holdingWatts: 0,
    nowRiding: undefined,
    target: () => 125,
  },
  /*
   * #3658: the widest the Now card's two readings can be — a four-digit
   * confirmed target and a block with more than an hour left (`1:39:59`) —
   * for the reflow cases, as `?readings=widest` is the live cards'.
   */
  widest: {
    name: 'Long steady',
    blocks: [
      { kind: 'steady', seconds: seconds(6000), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5) },
    ],
    elapsedSeconds: 1,
    holdingWatts: 1888,
    nowRiding: '100 min at 60%',
    target: () => 1888,
  },
};

/**
 * `rideview.html?workout=…&power=N` — #3659: the rider's last three seconds
 * at N W, so the target gauge can be drawn under, in, over and past either
 * end of its bar from one fixture. Absent, the fixture's own power.
 */
const POWER_PARAMETER = new URLSearchParams(window.location.search).get('power');
const POWER_NOW = POWER_PARAMETER === null ? undefined : Number(POWER_PARAMETER);

function fixtureWorkout(fixture: GraphFixture): NonNullable<RideSnapshot['workout']> {
  const timeline = expandWorkout({ name: fixture.name, blocks: fixture.blocks });
  const from = Math.max(1, fixture.elapsedSeconds - 299);
  // With no target to ride to, the rider holds a steady 150 W.
  const ridden = (at: number): number => fixture.target(at) ?? 150;
  let power = ridden(from);
  const trace: WorkoutTraceSample[] = [];
  const range = fixture.hold?.range ?? fixture.range;
  for (let at = from; at <= fixture.elapsedSeconds; at += 1) {
    const target = fixture.target(at);
    // The rider closes a sixth of the gap to the target each second.
    power += (ridden(at) - power) / 6;
    trace.push({
      at,
      target,
      power: Math.round(power + 7 * Math.sin(at / 5)),
      heartRate: fixture.heartRate?.(at),
      range,
      // A hold that is running asked for exactly what the trainer confirmed.
      asked: range === undefined ? undefined : target,
    });
  }
  if (POWER_NOW !== undefined && Number.isFinite(POWER_NOW)) {
    for (const index of [trace.length - 3, trace.length - 2, trace.length - 1]) {
      const sample = trace[index];
      if (sample !== undefined) trace[index] = { ...sample, power: POWER_NOW };
    }
  }
  const last = trace.at(-1);
  return {
    name: fixture.name,
    status: fixture.status ?? 'running',
    elapsedSeconds: fixture.elapsedSeconds,
    totalSeconds: timeline.totalSeconds,
    holdingWatts: fixture.holdingWatts,
    raisedFromWatts: fixture.raisedFromWatts,
    nowRiding: fixture.nowRiding,
    fault: fixture.fault,
    rescue: undefined,
    hold: fixture.hold,
    timeline,
    thresholdWatts: 250,
    trace,
    // Live, as the controller's snapshot is — and the tiles are set from these.
    hasControl: fixture.hasControl ?? true,
    live: fixture.live ?? { power: last?.power, heartRate: last?.heartRate },
    refused: fixture.refused ?? false,
    done: fixture.done,
  };
}

const GRAPH_FIXTURE = WORKOUT_STATE === null ? undefined : GRAPH_FIXTURES[WORKOUT_STATE];

/**
 * `rideview.html?workout=…&tick` — #3660: the graph's snapshot moves as a
 * ride's does. The controller hands over a new snapshot four times a second
 * — a power or heart-rate notification, the same values in a new object —
 * and once a second the workout's clock moves on and the trace takes a
 * sample. `rideview.browser.spec.ts` §"#3660" reads that the plan's bands are
 * not written again on a tick while the now line moves.
 */
const TICKING =
  GRAPH_FIXTURE !== undefined && new URLSearchParams(window.location.search).has('tick');

/** Notifications a second, as a trainer's and a heart-rate strap's arrive. */
const TICK_NOTIFICATIONS_A_SECOND = 4;

function tick(set: (next: Partial<RideSnapshot>) => void): void {
  const first = snapshot().workout;
  if (first === undefined || first === null) return;
  let workout = first;
  let notification = 0;
  window.setInterval(() => {
    notification += 1;
    if (notification % TICK_NOTIFICATIONS_A_SECOND === 0) {
      const at = workout.elapsedSeconds + 1;
      const last = workout.trace?.at(-1);
      workout = {
        ...workout,
        elapsedSeconds: at,
        trace: withTraceSample(workout.trace ?? [], {
          at,
          target: last?.target,
          power: last?.power,
          heartRate: last?.heartRate,
          range: last?.range,
        }),
      };
    } else {
      workout = { ...workout };
    }
    set({ workout });
  }, 1000 / TICK_NOTIFICATIONS_A_SECOND);
}

const FLOOR: WorkoutRescue = {
  kind: 'floor',
  reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
};

/**
 * `rideview.html?keepalive=failed` — #647: the platform refused to keep the
 * ride alive, so `RideView` shows *"Keep the screen on: your ride may stop
 * without it."* beside the Live group's heading. Through the stub's
 * snapshot for the reason {@link WORKOUT_STATE} is: this page measures where
 * the sentence lands; `ride/keep-alive-notice.a11y.test.tsx` §"the Ride
 * screen — #647" drives the real controller with a refusing port and reads the
 * same sentence off the screen.
 */
const KEEP_ALIVE_FAILED = new URLSearchParams(window.location.search).get('keepalive') === 'failed';

/**
 * `rideview.html?ride=idle` and `?ride=armed` — #669 (and `?ride=paused`,
 * #1430: a paused ride with no stop armed, for the row Lap, Resume, Stop). The ride-time controls
 * that the fullest state does not render: *Start recording* and *Ask the
 * trainer for control* before a ride (a trainer paired, control not yet
 * granted), and *Resume* and the end-of-ride question's *Keep riding*, *Save
 * ride* and *Discard ride* (#2349) on a paused ride with its stop armed. `ride-targets.browser.spec.ts` measures them; the
 * geometry cases in `rideview.browser.spec.ts` never ask for either.
 */
const RIDE_STATE = new URLSearchParams(window.location.search).get('ride');

/**
 * #692 — the standing notices this screen can hold during a ride, each on
 * its own query so a case can stand one alone or every one at once:
 *
 *   `?notification=refused`  #526's *No notification* — Android only, for the
 *                            rest of the ride, and until #692 ABOVE *Pause*
 *   `?storage=full`          the recorder's *Device full*, the longer of its
 *                            two sentences
 *   `?side=lost`             #551's lost side-camera link, with its own
 *                            control, *Stop side camera*, through the
 *                            scripted pairing the unit tests use
 *   `?lap=ended`             #1318's notice for a lap taken by hand, with
 *                            the widest figures one can state
 *
 * Through the stub's snapshot for the reason {@link WORKOUT_STATE} is: this
 * page measures where the sentences land, not who raises them.
 */
const QUERY = new URLSearchParams(window.location.search);
const NOTIFICATION_REFUSED = QUERY.get('notification') === 'refused';
const STORAGE_FULL = QUERY.get('storage') === 'full';
const LAP_ENDED = QUERY.get('lap') === 'ended';
/**
 * #1318: the widest lap notice — a two-digit lap, an hour's time, a three-digit
 * distance, a four-digit power and a three-digit heart rate.
 */
const WIDEST_LAP = {
  number: 12,
  lap: {
    startedAt: unixSeconds(1_800_000_000),
    elapsedTime: seconds(37_425),
    movingTime: seconds(37_425),
    distance: metres(123_456),
    averagePower: watts(1_234),
    maxPower: watts(1_888),
    averageHeartRate: beatsPerMinute(188),
    maxHeartRate: beatsPerMinute(199),
  },
};
const SIDE = QUERY.get('side');
const SIDE_PAIRING =
  SIDE === 'filming' || SIDE === 'lost' ? scriptedSidePairing({ phone: SIDE }) : undefined;

/**
 * `rideview.html?erg=held` — #740 (#655's review, N1): a HAND-SET target the
 * stall rescue has eased to the floor, with the rider's next *Set* held — the
 * *Eased* notice and the *Held* line both standing in the trainer group, above
 * the ERG form whose *End ERG* the Eased sentence itself names. No fixture
 * rendered a manual rescue before: `?workout=eased` is a workout's, where this
 * form is absent. The words are the real `rescueSentence` and `heldSentence`,
 * rendered by `TrainerPanel` from the snapshot as the real controller fills
 * it (`controller.test.ts` §"#655" asserts that half).
 */
const ERG_HELD = QUERY.get('erg') === 'held';

/**
 * `rideview.html?erg=none` — #4715: control lost on a trainer that reports it
 * takes no power target, with a target it may still be holding, so the *No ERG*
 * notice stands under *Ask the trainer for control*. With
 * `&workout=control-taken`, the same mid-workout.
 */
const NO_ERG = QUERY.get('erg') === 'none';
/**
 * `rideview.html?erg=may-hold` — #4726: the same on a trainer that DOES take a
 * power target, so the *ERG, optional* sentence, "The trainer may still be
 * holding 150 W — this app can no longer tell.", stands under the button
 * where the notice did. With `&workout=control-taken`, the same mid-workout.
 */
const MAY_HOLD = QUERY.get('erg') === 'may-hold';
const LOST_WITH_A_TARGET = {
  hasControl: false,
  lost: 'permission-lost',
  target: { kind: 'unknown', attempted: watts(150) },
} as const;
const NO_ERG_TRAINER = { ...LOST_WITH_A_TARGET, canSetPower: false } as const;

/**
 * `rideview.html?sensors=none` — #1012: a ride RECORDING with nothing paired,
 * so the Live group shows the one sensor banner where the readings go. The
 * trainer is unpaired too — a paired trainer IS a paired sensor — so the
 * trainer group says so and offers no control. With `&ride=idle` it is the
 * same screen before a ride (#1029).
 */
const NO_SENSORS = QUERY.get('sensors') === 'none';

/**
 * `rideview.html?readings=widest` — #1012: every reading live at the widest it
 * can plausibly be — four digits of power, three of cadence and heart rate,
 * and a speed just under 100 km/h — so "every reading fits its card" is about
 * the numbers a sprint produces rather than the fixture's 248 W.
 */
const WIDEST_READINGS = QUERY.get('readings') === 'widest';

/**
 * `rideview.html?zoom=on` — #1433: the Ride screen opened with the rider's
 * *Zoom* on, as this device stored it. ⚠️ Written, or removed, on EVERY load:
 * a page shared between cases keeps its origin's storage, and a zoom left
 * behind by one case would zoom the next one's readings.
 */
const ZOOMED = QUERY.get('zoom') === 'on';

/**
 * `rideview.html?vendor=also` — #4589: a trainer that also carries its
 * manufacturer's own control point, as many do, so the sentence about it
 * (`TrainerPanel.tsx` §`VENDOR_ALSO_PRESENT`) is wherever the screen puts it.
 */
const VENDOR_ALSO = QUERY.get('vendor') === 'also';

/**
 * `&track=open-world` — #5287: that ride was an open-world one, the one kind this
 * app records with positions. Its rider has no privacy zone, so the card has the
 * line that says the whole ride goes into the file.
 */
const OPEN_WORLD_TRACK = QUERY.get('track') === 'open-world';

/**
 * `rideview.html?ride=saved` — #1042: a ride stopped and SAVED, with its
 * result card at its fullest — a heart rate as well as power, hours of
 * elapsed time, and the longest of the game's outcome sentences — so "the
 * card fits above the fold" is about the tallest card there is.
 *
 * ⚠️ The elapsed time is `10:23:45` since #1083, the widest duration a fact
 * shows short of a day: it was `3:25:45` (12 345 s), and the card's facts
 * were sized from a Mac's `10:23:45` that nothing here had ever drawn. Since
 * #1437's review the card states the MOVING time, so that is the `10:23:45`.
 */
const SAVED_RIDE = {
  activityId: activityId('harness-ride'),
  movingTime: seconds(37_425),
  elapsedTime: seconds(37_425),
  distance: metres(123_456),
  averagePower: watts(1_234),
  averageHeartRate: beatsPerMinute(188),
  // #2433: a five-digit estimate, at its fullest. A ten-hour ride at 1234 W
  // is about 46 MJ of work, which at the assumed efficiency is 55 000 kcal.
  calories: { energy: kilocalories(55_123), basis: 'power' as const },
  // #5287: an open-world ride is ridden against no ghost, so it has no outcome.
  gameOutcome: OPEN_WORLD_TRACK ? undefined : ('not-beaten' as const),
};

/**
 * #5064: *Send to Strava* on that card, for its place on the screen. This page
 * never presses it: `send-ride/SendRide.test.tsx` does.
 */
const SEND_RIDE: SendRidePort = {
  athleteId: ATHLETE,
  store: {
    getActivity: () =>
      Promise.resolve(stubActivity({ athleteId: ATHLETE, hasPosition: OPEN_WORLD_TRACK })),
    getStreamSet: () => Promise.resolve(undefined),
    listLaps: () => Promise.resolve([]),
    listPrivacyZones: () => Promise.resolve([]),
    getTrimKey: () => Promise.resolve(undefined),
    putTrimKey: () => Promise.resolve(),
  },
  save: () => Promise.resolve('cancelled'),
  rideInProgress: () => false,
  openPage: () => undefined,
};

/**
 * `rideview.html?workout=cadence` — #2302: a low-cadence strength drill from
 * the built-in library, forty seconds into its first effort, so the running
 * workout's section carries the stretch's advisory cue — "Cadence cue: 60–65
 * rpm" — under "Now:". Through the stub's snapshot, for {@link WORKOUT_STATE}'s
 * reason: `workout/cadence-cue.store.test.tsx` drives the real controller from
 * the real store; this page measures where the line lands, in each palette.
 */
function cadenceWorkout(): NonNullable<RideSnapshot['workout']> {
  const template = CADENCE_WORKOUTS.find((each) => each.id === 'cadence-low-strength-5min');
  if (template === undefined) throw new Error('no low-cadence drill in the library');
  const timeline = expandWorkout(tailorWorkout(template, { repeats: 2 }));
  const elapsed = 700;
  const segment = timeline.segments.find(
    (each) => each.startsAt <= elapsed && elapsed < each.endsAt,
  );
  return {
    name: template.name,
    status: 'running',
    elapsedSeconds: elapsed,
    totalSeconds: timeline.totalSeconds,
    holdingWatts: 213,
    nowRiding: '5 min at 85%',
    cadence: segment?.cadence,
    fault: undefined,
    rescue: undefined,
    timeline,
    thresholdWatts: 250,
    trace: graphTrace(213),
  };
}

/**
 * `rideview.html?ride=saved&test=ramp` — #2307: the saved ride was a ramp
 * test, so the result card is followed by `ride/ThresholdOffer.tsx` with an
 * estimate to answer. The owner's ruling of 2026-11-07 (f) is measured on it:
 * its two answers, *Set* and *Keep*, the same width on a phone.
 *
 * #3687: `test=at-least`, a ramp ridden to its top; `test=refused`, a ramp
 * that ended in its first minutes from a starting point of 160 W, so the
 * offer is "No estimate this time" with its way on.
 */
const SAVED_TEST_KIND = QUERY.get('test');
const SAVED_TEST =
  SAVED_TEST_KIND === 'ramp'
    ? {
        thresholdTest: {
          test: 'ramp' as const,
          estimate: {
            kind: 'estimate' as const,
            thresholdPower: watts(269),
            basis: watts(359),
            windowSeconds: 60,
            multiplier: 0.75,
            range: { low: watts(251), high: watts(288) },
            caveats: [],
            presentSeconds: 60,
          },
        },
      }
    : SAVED_TEST_KIND === 'at-least'
      ? {
          thresholdTest: {
            test: 'ramp' as const,
            estimate: {
              kind: 'at-least' as const,
              thresholdPower: watts(375),
              basis: watts(500),
              windowSeconds: 60,
              multiplier: 0.75,
              range: { low: watts(350), high: undefined },
              caveats: [],
              presentSeconds: 60,
            },
          },
        }
      : SAVED_TEST_KIND === 'refused'
        ? {
            thresholdTest: {
              test: 'ramp' as const,
              estimate: {
                kind: 'refused' as const,
                why: 'effort-too-short' as const,
                riddenSeconds: 120,
                reason: 'An estimate needs at least three steps of the ramp.',
              },
              against: { watts: 160, by: 'starting-point' as const },
            },
          }
        : {};

function snapshot(): RideSnapshot {
  const base = ridingSnapshot();
  const riding = {
    ...base,
    trainer: {
      ...base.trainer,
      ...(VENDOR_ALSO
        ? {
            controlChoice: {
              kind: 'fitness-machine' as const,
              service: '00001826-0000-1000-8000-00805f9b34fb',
              controlPoint: '00002ad9-0000-1000-8000-00805f9b34fb',
              vendorAlsoPresent: true,
            },
          }
        : {}),
      ...(NO_ERG ? NO_ERG_TRAINER : MAY_HOLD ? LOST_WITH_A_TARGET : {}),
    },
    keepAliveFailed: KEEP_ALIVE_FAILED,
    notificationNotice: NOTIFICATION_REFUSED ? RIDE_NOTIFICATION_REFUSED : undefined,
    storage: STORAGE_FULL ? ('quota-exceeded' as const) : ('ok' as const),
    manualLap: { available: true, last: LAP_ENDED ? WIDEST_LAP : undefined },
    // #2076: the ride's distance, at a three-digit figure, so the clock row
    // (`RideView.tsx` §`RideClock`), where it is drawn, is laid out and
    // measured at its widest.
    totals: { distance: metres(123_456), climbed: undefined, averagePower: undefined },
  };
  if (WIDEST_READINGS) {
    const at = unixSeconds(1_800_000_000);
    return {
      ...riding,
      metrics: [
        { id: 'power', state: { kind: 'live', value: 1888, at } },
        { id: 'cadence', state: { kind: 'live', value: 188, at } },
        { id: 'heartRate', state: { kind: 'live', value: 188, at } },
        { id: 'speed', state: { kind: 'live', value: 27.7, at } },
      ],
    };
  }
  if (NO_SENSORS) {
    const nothing = idleSnapshot();
    // #1029: `&ride=idle` is the same screen before a ride — the one where the
    // other ways to ride are offered under the Live and Sensors groups.
    return RIDE_STATE === 'idle'
      ? nothing
      : { ...riding, sensors: [], metrics: nothing.metrics, trainer: nothing.trainer };
  }
  if (ERG_HELD) {
    return {
      ...riding,
      trainer: {
        ...riding.trainer,
        ergRescue: {
          target: watts(250),
          holding: 'floor',
          reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
          pending: watts(180),
        },
        ergHeld: { target: watts(180), press: 1 },
      },
    };
  }
  if (RIDE_STATE === 'idle') {
    return {
      ...riding,
      phase: 'idle',
      elapsedSeconds: 0,
      movingSeconds: 0,
      sampleCount: 0,
      totals: undefined,
      trainer: { ...riding.trainer, hasControl: false, target: { kind: 'none' } },
    };
  }
  if (RIDE_STATE === 'saved') {
    return {
      ...riding,
      phase: 'stopped',
      saveState: 'saved',
      savedActivityId: SAVED_RIDE.activityId,
      savedRide: { ...SAVED_RIDE, ...SAVED_TEST },
      // #3626: the controller holds an estimate to answer apart from the card.
      thresholdOffer:
        SAVED_TEST.thresholdTest === undefined ||
        SAVED_TEST.thresholdTest.estimate.kind === 'refused'
          ? undefined
          : {
              activityId: SAVED_RIDE.activityId,
              offer: SAVED_TEST.thresholdTest,
              answered: false,
            },
    };
  }
  if (RIDE_STATE === 'armed') {
    return { ...riding, phase: 'paused', stopArmed: true };
  }
  // #1430: a paused ride, its stop not armed — Lap, Resume, Stop.
  if (RIDE_STATE === 'paused') {
    return { ...riding, phase: 'paused' };
  }
  if (WORKOUT_STATE === 'hold') {
    return {
      ...riding,
      workout: {
        name: HOLD_WORKOUT.name,
        status: 'running',
        elapsedSeconds: 312,
        totalSeconds: 1800,
        holdingWatts: HOLD.target,
        nowRiding: '30 min holding 130–140 bpm',
        fault: undefined,
        rescue: undefined,
        hold: HOLD,
        timeline: expandWorkout(HOLD_WORKOUT.workout),
        thresholdWatts: 250,
        trace: graphTrace(HOLD.target),
      },
    };
  }
  if (REPLAN_STATE !== undefined) {
    // As the controller hands each over. While a move WAITS the plan is
    // already the revised one, with what it replaced from the next block on.
    // Once it has been APPLIED both stay, with nothing waiting. KEPT and
    // DISCARDED are the loaded plan again, with no outline: the move never
    // reached the plan.
    const revised = REPLAN_STATE === 'waiting' || REPLAN_STATE === 'applied';
    const timeline = revised ? REPLAN_REVISED : REPLAN_LOADED;
    const applied = REPLAN_STATE === 'applied';
    return {
      ...riding,
      workout: {
        name: 'Tempo',
        status: 'running',
        // Applied: 12 seconds into the block the move shortened.
        elapsedSeconds: applied ? 912 : 312,
        totalSeconds: timeline.totalSeconds,
        holdingWatts: applied ? 200 : 225,
        nowRiding: applied ? '8 min at 80%' : '10 min at 90%',
        fault: undefined,
        rescue: undefined,
        timeline,
        ...(revised
          ? { replaced: REPLAN_LOADED.segments.filter((segment) => segment.block >= 2) }
          : {}),
        replan: {
          waiting:
            REPLAN_STATE === 'waiting' ? { revision: 1, sentence: REPLAN_SENTENCE } : undefined,
          kept: REPLAN_STATE === 'kept',
          notice: undefined,
          discarded: REPLAN_STATE === 'discarded' ? 1 : undefined,
          off: REPLAN_STATE === 'off',
        },
        thresholdWatts: 250,
        trace: graphTrace(applied ? 200 : 225),
      },
    };
  }
  if (GRAPH_FIXTURE !== undefined) {
    const workout = fixtureWorkout(GRAPH_FIXTURE);
    // The tiles say what the graph's newest sample says, so a screenshot of
    // this state does not show two powers or a strap that is and is not there.
    const at = unixSeconds(1_800_000_000);
    return {
      ...riding,
      // The panel's "Holding … W." line reads the trainer's own control.
      trainer:
        workout.hasControl === false
          ? {
              ...riding.trainer,
              hasControl: false,
              lost: GRAPH_FIXTURE.lost,
              target: NO_ERG || MAY_HOLD ? LOST_WITH_A_TARGET.target : { kind: 'none' },
            }
          : workout.status === 'finished'
            ? // As the controller says it once the end of the workout let go.
              {
                ...riding.trainer,
                target: { kind: 'unknown', attempted: watts(0) },
                easedOffTo: watts(0),
              }
            : riding.trainer,
      metrics: riding.metrics.map((metric) => {
        const value =
          metric.id === 'power'
            ? workout.live?.power
            : metric.id === 'heartRate'
              ? workout.live?.heartRate
              : undefined;
        return value === undefined ? metric : { id: metric.id, state: { kind: 'live', value, at } };
      }),
      workout,
    };
  }
  if (WORKOUT_STATE === 'cadence') {
    return { ...riding, workout: cadenceWorkout() };
  }
  if (WORKOUT_STATE === 'ramp-test') {
    return { ...riding, workout: rampTestWorkout() };
  }
  if (WORKOUT_STATE === 'ramp-cool-down') {
    return { ...riding, workout: rampCoolDownWorkout() };
  }
  if (WORKOUT_STATE === 'twenty-test' || WORKOUT_STATE === 'twenty-test-cue') {
    return { ...riding, workout: twentyTestWorkout(WORKOUT_STATE === 'twenty-test-cue') };
  }
  if (WORKOUT_STATE !== 'eased' && WORKOUT_STATE !== 'running') {
    return riding;
  }
  return {
    ...riding,
    workout: {
      name: WORKOUT.name,
      status: 'running',
      elapsedSeconds: 312,
      totalSeconds: 720,
      holdingWatts: WORKOUT_STATE === 'eased' ? 0 : 225,
      nowRiding: '12 min at 90%',
      fault: undefined,
      rescue: WORKOUT_STATE === 'eased' ? FLOOR : undefined,
      timeline: expandWorkout(WORKOUT.workout),
      thresholdWatts: 250,
      trace: graphTrace(WORKOUT_STATE === 'eased' ? 0 : 225),
      // #3619: a trainer that can ride a flat road offers the ERG switch on
      // the controls row, so every fold measured here is measured with it.
      ergSwitch: 'on',
    },
  };
}

/**
 * `rideview.html?workout=ramp-test` — #3681: the ramp test in its fifth step,
 * so the protocol sentence (`workout/test-protocol-text.ts`) stands above
 * *"Now: …"* in the running workout's section. Against 237 W, whose sentence
 * says "about", the longer of the two the effort can say. Through the stub's
 * snapshot, for {@link WORKOUT_STATE}'s reason: which stage the sentence is
 * chosen by is `ride/test-protocol.test.tsx`'s to assert.
 */
function rampTestWorkout(): NonNullable<RideSnapshot['workout']> {
  const workout = tailorWorkout(RAMP_TEST.template, {});
  return {
    name: workout.name,
    status: 'running',
    elapsedSeconds: 480 + 4 * 60 + 30,
    totalSeconds: 480 + 24 * 60 + 600,
    holdingWatts: 199,
    nowRiding: '1 min at 84%',
    fault: undefined,
    rescue: undefined,
    timeline: expandWorkout(workout),
    thresholdWatts: 237,
    test: { kind: 'ramp', stage: 'effort', endedBy: undefined, over: undefined },
    trace: graphTrace(199),
  };
}

/**
 * `rideview.html?workout=ramp-cool-down` — Owner decision D1 (#3833): the
 * ramp's cool-down after *Stop the test* on step 10, the one state that puts
 * *Finish and save ride* and the panel's *Discard ride* on the screen. Its
 * *More* is opened once the page is up, so *Keep riding without the workout*
 * is on it too (`ride-targets.browser.spec.ts` finds every listed control).
 */
function rampCoolDownWorkout(): NonNullable<RideSnapshot['workout']> {
  const ramp = rampTestWorkout();
  return {
    ...ramp,
    elapsedSeconds: 480 + 9 * 60 + 30,
    holdingWatts: undefined,
    nowRiding: 'Cool-down, at your own pace',
    test: { kind: 'ramp', stage: 'cool-down', endedBy: 'done', over: TEST_OVER_REASON },
  };
}

/**
 * `rideview.html?workout=twenty-test-cue` and `?workout=twenty-test` — #3685:
 * the 20-minute test's effort against 250 W, with its pace guide and time
 * left. With `-cue`, 0:05 in, so the cue line holds the longest cue on the
 * list ("Twenty minutes start now, at your pace."); without, 3:20
 * in, where no cue is on the line. `rideview.browser.spec.ts` §"#3685"
 * measures that nothing under the line moves between the two.
 */
function twentyTestWorkout(withCue: boolean): NonNullable<RideSnapshot['workout']> {
  const workout = tailorWorkout(TWENTY_MINUTE_TEST.template, {});
  const timeline = expandWorkout(workout);
  const effort = timeline.segments.find(
    (segment) => segment.endsAt - segment.startsAt === 1200 && segment.from === undefined,
  );
  if (effort === undefined) throw new Error('rideview harness: the 20-minute test has no effort');
  const second = withCue ? 5 : 200;
  return {
    name: workout.name,
    status: 'running',
    elapsedSeconds: effort.startsAt + second,
    totalSeconds: timeline.totalSeconds,
    holdingWatts: 50,
    nowRiding: '20 min free ride',
    fault: undefined,
    rescue: undefined,
    timeline,
    thresholdWatts: 250,
    test: {
      kind: 'twenty-minute',
      stage: 'effort',
      endedBy: undefined,
      over: undefined,
      effort: {
        startsAt: effort.startsAt,
        endsAt: effort.startsAt + 1200,
        power: Array.from({ length: second + 1 }, () => 255),
      },
    },
    trace: graphTrace(50),
  };
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** One control a rider has to be able to press. */
export interface RideViewControl {
  /** Which of the screen's three groups it is in. */
  readonly group: 'live' | 'trainer' | 'sensors';
  /** Its accessible text, for a failure message a person can act on. */
  readonly name: string;
  readonly box: Box;
  /** Whether it is the topmost thing at its own centre. @see ride-harness.tsx */
  readonly onTop: boolean;
}

export interface RideViewMeasurement {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly controls: readonly RideViewControl[];
  /** Each group's own box, so a failure says which column moved. */
  readonly groups: Readonly<Record<'live' | 'trainer' | 'sensors', Box | undefined>>;
  /** The route's `h1`, and the one-line summary the shell puts after it. */
  readonly title: Box | undefined;
  readonly summary: Box | undefined;
  /** `main`'s box and class, so a failure says whether the measure is on. */
  readonly main: Box | undefined;
  /** The primary navigation's box — the rail, on a tablet, since #427. */
  readonly primaryNav: Box | undefined;
  readonly mainClass: string;
  /** How wide the content is allowed to be: `main`'s resolved `max-width`. */
  readonly mainMaxWidth: string;
  readonly scrollY: number;
  /** How far the document COULD scroll: `scrollHeight − innerHeight` (#439). */
  readonly pageOverflow: number;
  /** What `theme.css` resolved a metric card's background to, as a load check. */
  readonly cardBackground: string;
  /** #605: the workout's Eased notice, disclosure included, if there is one. */
  readonly eased: { readonly box: Box; readonly text: string; readonly open: boolean } | undefined;
  /**
   * #647: the keep-the-screen-on notice, if there is one — its box, its
   * words, whether any `<details>` holds it, and whether it is the topmost
   * thing at its own centre.
   */
  readonly keepScreenOn:
    | {
        readonly box: Box;
        readonly text: string;
        readonly inDisclosure: boolean;
        readonly onTop: boolean;
        /**
         * The computed ink of the notice and of its label, and the first
         * painted background behind it — what the light and dark contrast
         * cases read (#647, #654 ruling 2).
         */
        readonly colour: string;
        readonly labelColour: string;
        readonly background: string;
      }
    | undefined;
  /**
   * #1244, #1245: the re-plan switch's disclosure, if the chooser shows one —
   * its box, each sentence it shows in order, where its headline is, whether
   * a `<details>` holds any of it, and whether the switch is checked.
   */
  /**
   * #1329: the trainer card's own text above the chooser, whose gaps and one
   * small sentence the owner ruled trimmed. @see trainerCardShown
   */
  readonly trainerCard: RideViewTrainerCard | undefined;
  /** #1329: the chooser's warning that the saved workouts could not be read. */
  readonly loadFaultLine:
    { readonly box: Box; readonly text: string; readonly onTop: boolean } | undefined;
  /**
   * #1244, restored on #1332: *"Re-plans on"* beside the chooser's heading,
   * shown only while the switch is on.
   */
  readonly replansOnLine: { readonly box: Box; readonly text: string } | undefined;
  /** The chooser heading's own text, which is its accessible name. */
  readonly chooserHeadingName: string | undefined;
  /** #1244: the line that says re-plans were switched off mid-workout. */
  readonly replansOffLine: { readonly box: Box; readonly text: string } | undefined;
  readonly replanDisclosure:
    | {
        readonly box: Box;
        /** The block under the list: the disclosure's other eight sentences. */
        readonly rest: Box;
        readonly sentences: readonly string[];
        readonly headline: Box | undefined;
        /** #1329: the headline's font size, in CSS pixels. */
        readonly headlineFontPixels: number;
        /** #1329: the font size of the sentence under the list that follows it. */
        readonly restFontPixels: number;
        readonly inDisclosure: boolean;
        readonly switchedOn: boolean;
      }
    | undefined;
  /**
   * #692: every standing notice in the live and trainer groups — its label
   * (the words a rider reads first), its box, and whether it is the topmost
   * thing at its own centre. Found by `.oyl-status`, so a notice this page
   * was not written to expect is measured too.
   */
  readonly notices: readonly RideViewNotice[];
  /** #692: the four metric cards' list, which is what moves now instead. */
  readonly metrics: Box | undefined;
  /**
   * #740: the cards on the list's FIRST row — whatever the grid put there —
   * as one box, so the readings a rider looks at first can be held on the
   * screen while a notice stands, which the whole list cannot be.
   */
  readonly metricsTopRow: Box | undefined;
  /** #1012: how many rows the readings are laid out in. */
  readonly metricRows: number;
  /**
   * #1012: every reading's card, the reading inside it, and whether anything
   * in the card is wider than the card — a reading spilling onto the one
   * beside it is #259's failure on this screen.
   */
  readonly readings: readonly RideViewReading[];
  /**
   * #1042: the result card, if one stands — its box, its one link (a link is
   * not in {@link controls}' live group, whose fold assertions predate it),
   * and whether anything inside a fact spills out of it.
   */
  /**
   * #3658: the running workout's Now card, if one stands — its box, how far
   * anything in it is wider than it, and each of its two large readings.
   */
  readonly workoutNow: RideViewWorkoutNow | undefined;
  readonly resultCard:
    | {
        readonly box: Box;
        readonly link: { readonly name: string; readonly box: Box; readonly onTop: boolean };
        readonly spill: number;
        /** #1083: each fact's reading, as drawn — `10:23:45` among them. */
        readonly readings: readonly string[];
        /** #1083: the most lines any fact's reading is laid out on. */
        readonly mostReadingLines: number;
        /**
         * #1083: how far the furthest reading's right edge passes its own
         * fact's `dd` — `reflow-harness.tsx` §`readingFit`'s measure.
         */
        readonly readingSpill: number;
      }
    | undefined;
  /** #1012: the sensor banner, if one stands, and its one link. */
  readonly sensorBanner:
    | {
        readonly box: Box;
        readonly link: { readonly name: string; readonly box: Box; readonly onTop: boolean };
        readonly links: number;
      }
    | undefined;
}

/** One reading on the Ride screen. @see RideViewMeasurement.readings */
export interface RideViewReading {
  readonly label: string;
  readonly card: Box;
  /** The card's right edge less its border and padding: where a reading must end. */
  readonly contentRight: number;
  readonly reading: Box;
  /** `scrollWidth − clientWidth` of the card: above zero, something spilled. */
  readonly spill: number;
  /**
   * #1433: how tall an `8` is drawn in the reading's own computed font, in CSS
   * px — the glyph's ink from its baseline up, measured by the canvas text
   * metrics of the font the page loaded, not the line box around it.
   */
  readonly digitHeight: number;
}

/** #3658: the Now card. @see RideViewMeasurement.workoutNow */
export interface RideViewWorkoutNow {
  readonly box: Box;
  /** `scrollWidth − clientWidth` of the card: above zero, something spilled. */
  readonly spill: number;
  /** The card's right edge less its border and padding: where a value must end. */
  readonly contentRight: number;
  readonly readings: readonly {
    readonly label: string;
    readonly value: string;
    readonly box: Box;
    /** How many lines the value is laid out on: more than one, it wrapped. */
    readonly lines: number;
    /** @see RideViewReading.digitHeight */
    readonly digitHeight: number;
  }[];
}

/** One standing notice. @see RideViewMeasurement.notices */
/**
 * #1329: the trainer card above the workout chooser — the heading, the control
 * sentence, the ERG line, the ERG form and its range sentence — as boxes, so
 * the gaps between them are numbers a case can hold whatever the fonts are.
 */
export interface RideViewTrainerCard {
  /** *Trainer*, the group's `h2`. */
  readonly heading: Box;
  /** *"This app has control of the trainer."* and its like. */
  readonly controlSentence: Box;
  /** ***ERG, optional:** …*, when the trainer can be asked for a target. */
  readonly ergLine: Box | undefined;
  readonly form: Box | undefined;
  /** *"This trainer accepts … W to … W in steps of … W. …"*, under the form. */
  readonly rangeHint:
    | {
        readonly box: Box;
        readonly text: string;
        readonly fontPixels: number;
        /** The document's own font size: 1rem. */
        readonly rootFontPixels: number;
        /** How many lines it is laid out on. */
        readonly lines: number;
        /** Its ink, and the first painted background behind it, as computed. */
        readonly colour: string;
        readonly background: string;
      }
    | undefined;
  /**
   * The row of *Ride a workout*, the chooser's `h3`, with *"Re-plans on"*
   * beside it while the switch is on; and the re-plan switch's whole row.
   */
  readonly chooserHeading: Box | undefined;
  readonly switchRow: Box | undefined;
  /** The list of saved workouts, where the re-plan switch stands above it. */
  readonly chooserList: Box | undefined;
}

export interface RideViewNotice {
  readonly group: 'live' | 'trainer';
  readonly label: string;
  readonly box: Box;
  readonly onTop: boolean;
}

declare global {
  interface Window {
    __oylRideView?: {
      readonly ready: boolean;
      readonly errors: readonly string[];
      readonly measure: () => RideViewMeasurement;
      /** The control. @see this file's header */
      readonly constrain: () => void;
      /** #439's control. @see ride-harness.tsx §restoreFullHeightShell */
      readonly restoreFullHeightShell: () => void;
      /** #605: open *How the target comes back*, as a rider's press does. */
      readonly openEasedDetail: () => void;
      /** #1244: press the re-plan switch. @see pressReplanSwitch */
      readonly pressReplanSwitch: () => void;
      /** #1244's control. @see restOfDisclosureAboveTheList */
      readonly restOfDisclosureAboveTheList: () => void;
      /** #1329's control. @see trainerCardUntrimmed */
      readonly trainerCardUntrimmed: (which?: TrainerCardTrim) => void;
      /** #605's control: the running workout as #585 shipped it. @see restoreAsShipped */
      readonly restoreAsShipped: () => void;
      /** #692's control: the screen as it was laid out before #692. @see asBefore692 */
      readonly asBefore692: () => void;
      /** #740's control: the Held line back above the ERG form. @see heldAboveTheForm */
      readonly heldAboveTheForm: () => void;
      /** #1012's control: four readings to a row at any width. @see crammedReadings */
      readonly crammedReadings: () => void;
      /** #1042's control: the card after the clock. @see cardAfterTheReadings */
      readonly cardAfterTheReadings: () => void;
      /** #1083's control: the card's facts on fixed 5.5rem tracks. @see narrowResultFacts */
      readonly narrowResultFacts: () => void;
      /** #3658's controls. @see nowReadingsAtFactSize @see nowReadingsSideBySide */
      readonly nowReadingsAtFactSize: () => void;
      readonly nowReadingsSideBySide: () => void;
      /** #3658: the reading as `main` drew it. @see nowCardAsBefore */
      readonly nowCardAsBefore: () => void;
    };
  }
}

const errors: string[] = [];

function boxOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function nameOf(element: Element): string {
  if (element instanceof HTMLSelectElement || element instanceof HTMLInputElement) {
    return textOf(element.closest('label') ?? element) || element.tagName.toLowerCase();
  }
  return textOf(element);
}

function measure(): RideViewMeasurement {
  const controls: RideViewControl[] = [];
  const groups: Record<'live' | 'trainer' | 'sensors', Box | undefined> = {
    live: undefined,
    trainer: undefined,
    sensors: undefined,
  };
  for (const group of ['live', 'trainer', 'sensors'] as const) {
    const root = document.querySelector(`.oyl-ride__group--${group}`);
    if (root === null) {
      continue;
    }
    groups[group] = boxOf(root);
    // `summary` since #605: *How the target comes back* is a control a rider
    // presses, so it is held to being on the screen like any other.
    // ⚠️ Since #659 the sensors group's one control is a LINK — pairing
    // moved to Devices and this group says what is connected and links there.
    // Links are counted in that group alone, so the fold assertions on the
    // other two measure exactly what they measured before.
    const selector =
      group === 'sensors'
        ? 'button, select, input, summary, a[href]'
        : 'button, select, input, summary';
    for (const control of root.querySelectorAll(selector)) {
      const box = boxOf(control);
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      controls.push({
        group,
        name: nameOf(control),
        box,
        onTop: hit !== null && (hit === control || control.contains(hit)),
      });
    }
  }
  const main = document.querySelector('main');
  const nav = document.querySelector('nav[aria-label="Primary"]');
  const card = document.querySelector('.oyl-metric');
  const title = document.querySelector('main > .oyl-view-head > h1');
  const summary = document.querySelector('main > .oyl-view-head > h1 + p');
  const metricGrid = document.querySelector('.oyl-ride__group--live .oyl-metric-grid');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    controls,
    groups,
    title: title === null ? undefined : boxOf(title),
    summary: summary === null ? undefined : boxOf(summary),
    main: main === null ? undefined : boxOf(main),
    primaryNav: nav === null ? undefined : boxOf(nav),
    mainClass: main?.className ?? '',
    mainMaxWidth: main === null ? '' : window.getComputedStyle(main).maxWidth,
    scrollY: window.scrollY,
    pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
    cardBackground: card === null ? '' : window.getComputedStyle(card).backgroundColor,
    eased: easedNotice(),
    keepScreenOn: keepScreenOnNotice(),
    replanDisclosure: replanDisclosureShown(),
    trainerCard: trainerCardShown(),
    loadFaultLine: loadFaultShown(),
    chooserHeadingName: (() => {
      const heading = document.querySelector('.oyl-ride__group--trainer .oyl-workout-heading > h3');
      return heading === null ? undefined : textOf(heading);
    })(),
    replansOnLine: lineOf(
      document.querySelector('.oyl-ride__group--trainer [data-oyl-replans-on]'),
    ),
    replansOffLine: lineOf(
      [...document.querySelectorAll('.oyl-ride__group--trainer .oyl-status')].find((each) =>
        textOf(each).includes('Re-plans are off'),
      ) ?? null,
    ),
    notices: standingNotices(),
    metrics: metricGrid === null ? undefined : boxOf(metricGrid),
    metricsTopRow: topRowOf(metricGrid),
    metricRows:
      metricGrid === null
        ? 0
        : new Set(
            [...metricGrid.querySelectorAll(':scope > .oyl-metric')].map((card) =>
              Math.round(card.getBoundingClientRect().top),
            ),
          ).size,
    readings: readingsOf(metricGrid),
    sensorBanner: sensorBannerOf(),
    resultCard: resultCardOf(),
    workoutNow: workoutNowOf(),
  };
}

/** @see RideViewMeasurement.workoutNow */
function workoutNowOf(): RideViewWorkoutNow | undefined {
  const card = document.querySelector('[data-oyl-workout-now]');
  if (card === null) return undefined;
  const style = window.getComputedStyle(card);
  const box = boxOf(card);
  return {
    box,
    spill: card.scrollWidth - card.clientWidth,
    contentRight: box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
    readings: [...card.querySelectorAll('[data-oyl-workout-now-reading]')].map((reading) => {
      const value = reading.querySelector('.oyl-reading__value');
      return {
        label: reading.getAttribute('data-oyl-workout-now-reading') ?? '',
        value: value === null ? '' : textOf(value),
        box: boxOf(reading.querySelector('.oyl-reading') ?? reading),
        lines: value === null ? 0 : value.getClientRects().length,
        digitHeight: digitHeightOf(value),
      };
    }),
  };
}

/**
 * #3658: the running section's reading as `main` drew it before the Now card
 * — the clock, "Now: …", the cadence cue and the trainer's sentence as plain
 * paragraphs, the clock first — in the card's place. What the spec compares
 * *End workout* against: a card that moved it would leave it somewhere else
 * than this puts it.
 */
function nowCardAsBefore(): void {
  const card = document.querySelector('[data-oyl-workout-now]');
  if (card === null) throw new Error('rideview harness: there is no Now card to put back');
  const lines = [...card.querySelectorAll(':scope > p')]
    .filter((each) => !each.classList.contains('oyl-workout-now__next'))
    .map((each) => textOf(each).replace(/ · block \d+ of \d+$/, ''));
  const clock = lines.pop();
  const paragraphs = [clock, ...lines].map((line) => {
    const paragraph = document.createElement('p');
    paragraph.textContent = line ?? '';
    return paragraph;
  });
  card.replaceWith(...paragraphs);
}

/**
 * #3658's first control: the Now card's readings at a menu fact's size
 * (`xxl`) rather than the metric one — which the spec requires to fall under
 * the 48 px digit. Without it, "the digits are 48 px" is as true of a
 * measurement that returned anything large.
 */
function nowReadingsAtFactSize(): void {
  const style = document.createElement('style');
  style.textContent =
    '.oyl-workout-now .oyl-reading--metric .oyl-reading__value { font-size: var(--oyl-font-size-xxl) !important; }';
  document.head.append(style);
}

/**
 * #3658's second control: the Now card's two readings side by side however
 * narrow the card is — the container query's step taken out. The spec
 * requires a value to pass the card's edge then, at a phone at twice the
 * text size; without it, "nothing overflows" is as true of a card that was
 * never narrow.
 */
function nowReadingsSideBySide(): void {
  const style = document.createElement('style');
  style.textContent =
    '.oyl-workout-now__readings { flex-flow: row nowrap !important; }' +
    ' .oyl-workout-now__reading { flex: 1 1 0 !important; min-width: 0 !important; }';
  document.head.append(style);
}

function resultCardOf(): RideViewMeasurement['resultCard'] {
  const card = document.querySelector('[data-oyl-result-card]');
  const link = card?.querySelector('a[href]');
  if (card === null || card === undefined || link === null || link === undefined) return undefined;
  const box = boxOf(link);
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const spill = Math.max(
    0,
    ...[...card.querySelectorAll('.oyl-result__facts > div')].map(
      (fact) => fact.scrollWidth - fact.clientWidth,
    ),
  );
  const values = [...card.querySelectorAll('.oyl-result__facts .oyl-reading__value')];
  const lines = values.map((value) => value.getClientRects().length);
  const spills = values.map((value) => {
    const fact = value.closest('dd');
    return fact === null
      ? 0
      : value.getBoundingClientRect().right - fact.getBoundingClientRect().right;
  });
  return {
    box: boxOf(card),
    link: { name: textOf(link), box, onTop: hit !== null && (hit === link || link.contains(hit)) },
    spill,
    readings: values.map((value) => (value.textContent ?? '').trim()),
    mostReadingLines: lines.length === 0 ? 0 : Math.max(...lines),
    readingSpill: spills.length === 0 ? 0 : Math.max(...spills),
  };
}

/**
 * #1042's control: the result card where a naive placement would put it —
 * after the readings and the clock, at the END of the Live group — which the
 * spec requires to put *Done* under the floor at the owner's tablet in the
 * shell. Without it, "the card clears the fold" is as true of a card that
 * could go anywhere.
 */
function cardAfterTheReadings(): void {
  const live = document.querySelector('.oyl-ride__group--live');
  const card = live?.querySelector('[data-oyl-result-card]');
  const clock = live?.querySelector('.oyl-ride__clock');
  if (!live || !card || !clock) {
    throw new Error('rideview harness: ?ride=saved did not render its result card and clock');
  }
  clock.after(card);
}

/**
 * #1083's control: the result card's facts on fixed 5.5rem tracks, narrower
 * than a `10:23:45` in the reading's `xxl` on any font measured — which the
 * spec requires to wrap or spill. Without it, "the card's readings fit" is as
 * true of a card whose facts were never measured at a ten-hour ride.
 *
 * ⚠️ Fixed, and 5.5rem, since #2041. It was `minmax(7rem, 1fr)`, whose tracks
 * grew to about 123 px on the 4:3 tablet; set in system-ui a `10:23:45` did
 * not fit that, but the metric type is Barlow (ADR 0063 D-5), whose figures
 * are narrower, and it did. A track that grows is no floor for a control.
 */
function narrowResultFacts(): void {
  const facts = document.querySelector<HTMLElement>('[data-oyl-result-card] .oyl-result__facts');
  if (facts === null) {
    throw new Error('rideview harness: ?ride=saved did not render its result card’s facts');
  }
  facts.style.gridTemplateColumns = 'repeat(auto-fit, 5.5rem)';
}

/** @see RideViewMeasurement.readings */
function readingsOf(grid: Element | null): RideViewReading[] {
  if (grid === null) return [];
  return [...grid.querySelectorAll(':scope > .oyl-metric')].map((card) => {
    const reading = card.querySelector('.oyl-reading');
    const style = window.getComputedStyle(card);
    const box = boxOf(card);
    return {
      label: textOf(card.querySelector('.oyl-metric__label') ?? card),
      card: box,
      contentRight: box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth),
      reading: reading === null ? boxOf(card) : boxOf(reading),
      spill: card.scrollWidth - card.clientWidth,
      digitHeight: digitHeightOf(card.querySelector('.oyl-reading__value')),
    };
  });
}

/** @see RideViewReading.digitHeight */
function digitHeightOf(value: Element | null): number {
  if (value === null) return 0;
  const style = window.getComputedStyle(value);
  const context = document.createElement('canvas').getContext('2d');
  if (context === null) throw new Error('rideview harness: no 2D canvas to measure a digit with');
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return context.measureText('8').actualBoundingBoxAscent;
}

/** @see RideViewMeasurement.sensorBanner */
function sensorBannerOf(): RideViewMeasurement['sensorBanner'] {
  const banner = document.querySelector('[data-oyl-sensor-banner]');
  const links = banner === null ? [] : [...banner.querySelectorAll('a[href]')];
  const link = links[0];
  if (banner === null || link === undefined) return undefined;
  const box = boxOf(link);
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return {
    box: boxOf(banner),
    link: { name: textOf(link), box, onTop: hit !== null && (hit === link || link.contains(hit)) },
    links: links.length,
  };
}

/**
 * #1012's control: all four readings in one row however narrow the Live group
 * is — what the grid would be with the container query's two-to-a-row step
 * taken out. The spec requires a reading to spill out of its card then at a
 * phone; without that, "nothing spills" is as true of a grid that never got
 * narrow.
 */
function crammedReadings(): void {
  const style = document.createElement('style');
  style.textContent =
    '.oyl-metric-grid--live { grid-template-columns: repeat(4, minmax(0, 1fr)) !important; }';
  document.head.append(style);
}

/** The union of the cards whose top is the grid's first row. @see RideViewMeasurement */
function topRowOf(grid: Element | null): Box | undefined {
  const cards = grid === null ? [] : [...grid.querySelectorAll(':scope > .oyl-metric')].map(boxOf);
  if (cards.length === 0) return undefined;
  const top = Math.min(...cards.map((card) => card.top));
  const row = cards.filter((card) => card.top < top + 1);
  const left = Math.min(...row.map((card) => card.left));
  const right = Math.max(...row.map((card) => card.right));
  const bottom = Math.max(...row.map((card) => card.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function standingNotices(): RideViewNotice[] {
  const notices: RideViewNotice[] = [];
  for (const group of ['live', 'trainer'] as const) {
    for (const notice of document.querySelectorAll(`.oyl-ride__group--${group} .oyl-status`)) {
      const box = boxOf(notice);
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      notices.push({
        group,
        label: textOf(notice.querySelector('.oyl-status__label') ?? notice),
        box,
        onTop: hit !== null && (hit === notice || notice.contains(hit)),
      });
    }
  }
  return notices;
}

/**
 * #692's control: the screen as it was laid out before #692, rewritten on the
 * live elements under the same stylesheet — every part of the change, because
 * each is what one orientation or one notice needed:
 *
 *   - in the Live group, the metric cards back ABOVE the ride controls, *No
 *     notification* back above *Pause*, and the clock, the storage notice and
 *     the side camera back in their old order after the controls;
 *   - on a tablet held upright, ONE column again, the trainer group under the
 *     live one, which is what the width-only rule gave an 800 px screen; and
 *   - the metric cards at their old size under a standing notice.
 *
 * The spec requires the lowest ride control to fall under the floor with a
 * standing notice on the page; without that, "every control clears the fold"
 * is just as true of a page that measured nothing.
 */
/**
 * #740's control: the *Held* line back where #655 put it — straight after the
 * *Eased* notice, above the ERG form — on the live elements. The spec requires
 * *End ERG* under the floor then; without it "End ERG clears the fold" is as
 * true of a page whose Held line was never rendered.
 */
function heldAboveTheForm(): void {
  const trainer = document.querySelector('.oyl-ride__group--trainer');
  const labelled = (label: string): Element | undefined =>
    [...(trainer?.querySelectorAll('.oyl-status') ?? [])].find(
      (each) => textOf(each.querySelector('.oyl-status__label') ?? each) === label,
    );
  const eased = labelled('Eased:');
  const held = labelled('Held:');
  if (eased === undefined || held === undefined) {
    throw new Error('rideview harness: ?erg=held did not render its Eased and Held notices');
  }
  eased.after(held);
}

function asBefore692(): void {
  const live = document.querySelector('.oyl-ride__group--live');
  const heading = live?.querySelector('.oyl-ride__heading');
  const grid = live?.querySelector('.oyl-metric-grid');
  const actions = live?.querySelector('.oyl-ride__actions');
  const clock = live?.querySelector('.oyl-ride__clock');
  if (!live || !heading || !grid || !actions || !clock) {
    throw new Error('rideview harness: the Live group is not laid out as #692 left it');
  }
  heading.after(grid);
  const statusLabelled = (label: string): Element | undefined =>
    [...live.querySelectorAll('.oyl-status')].find(
      (each) => textOf(each.querySelector('.oyl-status__label') ?? each) === label,
    );
  const noNotification = statusLabelled('No notification:');
  if (noNotification !== undefined) {
    actions.before(noNotification);
  }
  // Before #692: the controls, the clock, the storage notice, the side camera.
  const storage = statusLabelled('Device full:') ?? statusLabelled('Save failed:');
  const side = live.querySelector('.oyl-ride__side-camera');
  const last = [...live.querySelectorAll('.oyl-ride__actions')].at(-1) ?? actions;
  last.after(clock);
  if (storage !== undefined) {
    clock.after(storage);
  }
  if (side !== null) {
    (storage ?? clock).after(side);
  }
  const style = document.createElement('style');
  // One column upright, and the metric cards at the size they always had —
  // the tightening under a standing notice is #692's too.
  style.textContent = [
    '@media (max-width: 59.99rem) { .oyl-ride { grid-template-columns: minmax(0, 1fr); } }',
    '.oyl-ride__group--live > .oyl-metric-grid { gap: var(--oyl-space-md) !important;',
    '  margin-top: var(--oyl-space-lg) !important; }',
    '.oyl-ride__group--live .oyl-metric { padding: var(--oyl-space-md) !important; }',
    // ⚠️ And the readings as they were before #1012, which is how they were
    // before #692 too: the Live group one column of three on a landscape
    // tablet, the cards `auto-fit` at 10rem (so ONE to a row upright), and
    // the unit on a line of its own under the number. Without this the
    // control measured #1012's one row of readings and stopped failing.
    '@media (min-width: 76rem) { .oyl-ride { grid-template-areas: none !important;',
    '  grid-template-rows: none !important; }',
    '  .oyl-ride > .oyl-ride__group { grid-area: auto !important; } }',
    '.oyl-metric-grid--live { grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)) !important; }',
    '.oyl-metric .oyl-reading__unit { display: block; }',
  ].join('\n');
  document.head.append(style);
}

/** #647's notice, found by its label — the words a rider reads first. */
function lineOf(element: Element | null): { readonly box: Box; readonly text: string } | undefined {
  return element === null ? undefined : { box: boxOf(element), text: textOf(element) };
}

function replanDisclosureShown(): RideViewMeasurement['replanDisclosure'] {
  // #1329: two blocks, the headline above the list and the rest under it.
  const blocks = [
    ...document.querySelectorAll('.oyl-ride__group--trainer [data-oyl-replan-disclosure]'),
  ];
  const first = blocks[0];
  const last = blocks.at(-1);
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const paragraphs = blocks.flatMap((block) => [...block.querySelectorAll('p')]);
  const headline = paragraphs[0];
  const input = document.querySelector<HTMLInputElement>(
    '.oyl-ride__group--trainer input[role="switch"]',
  );
  const from = boxOf(first);
  const to = boxOf(last);
  return {
    box: {
      left: Math.min(from.left, to.left),
      top: from.top,
      right: Math.max(from.right, to.right),
      bottom: to.bottom,
      width: Math.max(from.right, to.right) - Math.min(from.left, to.left),
      height: to.bottom - from.top,
    },
    rest: to,
    sentences: paragraphs.map(textOf),
    headline: headline === undefined ? undefined : boxOf(headline),
    headlineFontPixels: fontPixelsOf(headline),
    restFontPixels: fontPixelsOf(last.querySelector('p') ?? undefined),
    inDisclosure: blocks.some(
      (block) => block.closest('details') !== null || block.querySelector('details') !== null,
    ),
    switchedOn: input?.checked === true,
  };
}

/** #1244: press the re-plan switch, as a rider does. */
function pressReplanSwitch(): void {
  const input = document.querySelector<HTMLInputElement>(
    '.oyl-ride__group--trainer input[role="switch"]',
  );
  if (input === null) {
    throw new Error('rideview harness: no re-plan switch on the page');
  }
  flushSync(() => {
    input.click();
  });
}

function fontPixelsOf(element: Element | undefined): number {
  return element === undefined ? 0 : Number.parseFloat(window.getComputedStyle(element).fontSize);
}

/** The first background that paints behind an element, as `getComputedStyle` spells it. */
function backgroundBehind(element: Element): string {
  for (let each: Element | null = element; each !== null; each = each.parentElement) {
    const colour = window.getComputedStyle(each).backgroundColor;
    if (colour !== 'rgba(0, 0, 0, 0)') return colour;
  }
  return '';
}

function trainerCardShown(): RideViewMeasurement['trainerCard'] {
  const group = document.querySelector('.oyl-ride__group--trainer');
  const heading = group?.querySelector('h2');
  const sentence = group?.querySelector('.oyl-trainer__state');
  if (group === null || group === undefined || !heading || !sentence) {
    return undefined;
  }
  const optional = (selector: string): Box | undefined => {
    const found = group.querySelector(selector);
    return found === null ? undefined : boxOf(found);
  };
  const hint = group.querySelector('form.oyl-trainer__form > p');
  const hintStyle = hint === null ? undefined : window.getComputedStyle(hint);
  const range = document.createRange();
  if (hint !== null) range.selectNodeContents(hint);
  return {
    heading: boxOf(heading),
    controlSentence: boxOf(sentence),
    ergLine: optional('.oyl-trainer__erg'),
    form: optional('form.oyl-trainer__form'),
    rangeHint:
      hint === null || hintStyle === undefined
        ? undefined
        : {
            box: boxOf(hint),
            text: textOf(hint),
            fontPixels: Number.parseFloat(hintStyle.fontSize),
            rootFontPixels: fontPixelsOf(document.documentElement),
            lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size,
            colour: hintStyle.color,
            background: backgroundBehind(hint),
          },
    chooserHeading: optional('.oyl-workout-heading'),
    switchRow: optional('.oyl-workout-replans > label'),
    chooserList: optional('.oyl-workout-replans ~ ul'),
  };
}

/** Which of #1329's trims {@link trainerCardUntrimmed} puts back. */
export type TrainerCardTrim = 'gaps' | 'hint' | 'chooser-heading' | 'headline';

/**
 * #1329's second control: the trainer card as it was BEFORE the owner's
 * ruling trimmed it — the control sentence's 1.25rem either side, a
 * paragraph's 1rem under the ERG line, the range sentence at the body size,
 * the chooser's heading with its 8 px, and the headline at the body's line
 * height. On the live elements, with the values the rules had, as the other
 * controls are. With no argument, all of it; with one, that trim alone.
 */
function trainerCardUntrimmed(which?: TrainerCardTrim): void {
  const group = document.querySelector<HTMLElement>('.oyl-ride__group--trainer');
  const set = (selector: string, styles: Record<string, string>): void => {
    const found = group?.querySelector<HTMLElement>(selector);
    if (found === null || found === undefined) {
      throw new Error(`rideview harness: nothing matches ${selector} to put back`);
    }
    for (const [property, value] of Object.entries(styles)) {
      found.style.setProperty(property, value);
    }
  };
  const all = which === undefined;
  if (all || which === 'gaps') {
    set('.oyl-trainer__state', { 'margin-block': '1em' });
    set('.oyl-trainer__erg', { 'margin-bottom': '1rem' });
  }
  if (all || which === 'hint') {
    set('form.oyl-trainer__form > p', { 'font-size': '1rem', 'line-height': 'inherit' });
  }
  if (all || which === 'chooser-heading') {
    set('.oyl-workout-heading', { 'margin-block-end': 'var(--oyl-space-sm)' });
  }
  if (all || which === 'headline') {
    set('[data-oyl-replan-disclosure="headline"] > p', { 'line-height': 'inherit' });
  }
}

/**
 * #1329's control: the rest of the disclosure ABOVE the list, straight under
 * the headline, which is where reading it in one piece would put it, and
 * which pushes the first *Ride* down the column by eight sentences. On the
 * live elements, as the other controls are.
 */
function restOfDisclosureAboveTheList(): void {
  const rest = document.querySelector(
    '.oyl-ride__group--trainer [data-oyl-replan-disclosure="rest"]',
  );
  const headline = document.querySelector(
    '.oyl-ride__group--trainer [data-oyl-replan-disclosure="headline"]',
  );
  if (rest === null || headline === null) {
    throw new Error('rideview harness: no re-plan disclosure to reorder');
  }
  headline.after(rest);
}

/** #1329: the chooser's warning that the saved workouts could not be read. */
function loadFaultElement(): Element | undefined {
  return [...document.querySelectorAll('.oyl-ride__group--trainer .oyl-status')].find((each) =>
    textOf(each).includes('Your saved workouts could not be read on this device.'),
  );
}

function loadFaultShown(): RideViewMeasurement['loadFaultLine'] {
  const warning = loadFaultElement();
  if (warning === undefined) return undefined;
  const box = boxOf(warning);
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return {
    box,
    text: textOf(warning),
    onTop: hit !== null && (hit === warning || warning.contains(hit)),
  };
}

function keepScreenOnElement(): Element | undefined {
  return [...document.querySelectorAll('.oyl-ride__group--live .oyl-status')].find(
    (each) => textOf(each.querySelector('.oyl-status__label') ?? each) === 'Keep the screen on:',
  );
}

function keepScreenOnNotice(): RideViewMeasurement['keepScreenOn'] {
  const notice = keepScreenOnElement();
  if (notice === undefined) {
    return undefined;
  }
  const box = boxOf(notice);
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return {
    box,
    text: textOf(notice),
    inDisclosure: notice.closest('details') !== null || notice.querySelector('details') !== null,
    onTop: hit !== null && (hit === notice || notice.contains(hit)),
    colour: window.getComputedStyle(notice).color,
    labelColour: window.getComputedStyle(notice.querySelector('.oyl-status__label') ?? notice)
      .color,
    background: backgroundBehind(notice),
  };
}

/** The Eased notice's surface: the status with its disclosure, as laid out. */
function easedElement(): Element | undefined {
  return [...document.querySelectorAll('.oyl-ride__group--trainer .oyl-status')].find(
    (each) => textOf(each.querySelector('.oyl-status__label') ?? each) === 'Eased:',
  );
}

function easedNotice(): RideViewMeasurement['eased'] {
  const notice = easedElement();
  if (notice === undefined) {
    return undefined;
  }
  return {
    box: boxOf(notice),
    text: textOf(notice),
    open: notice.querySelector('details')?.open ?? false,
  };
}

function openEasedDetail(): void {
  const summary = easedElement()?.querySelector('summary');
  if (!(summary instanceof HTMLElement)) {
    throw new Error('rideview harness: the Eased notice has no disclosure to open');
  }
  summary.click();
}

/**
 * #605's control: the running workout's section as #585 shipped it — the
 * WHOLE Eased sentence on the screen, four sentences and no disclosure, and
 * *End workout* LAST, after the three lines of reading. Rewritten on the live
 * elements rather than rendered from a second component, so it is the same
 * surface, in the same column, under the same stylesheet.
 *
 * ⚠️ **What it does NOT put back is the ERG form**, which #605 stopped
 * offering while a workout runs (`TrainerPanel.tsx` §`workoutOwnsTarget`): a
 * form is state a harness cannot fake honestly. That half is proven by the
 * mutation recorded in the pull request — the prop forced to `false` — and by
 * `TrainerPanel.test.tsx` §"#605".
 */
function restoreAsShipped(): void {
  const notice = easedElement();
  const section = notice?.closest('section');
  const end = [...(section?.querySelectorAll('button') ?? [])].find(
    (each) => textOf(each) === 'End workout and save',
  );
  const glyph = notice?.querySelector('.oyl-status__glyph')?.cloneNode(true);
  const label = notice?.querySelector('.oyl-status__label')?.cloneNode(true);
  if (notice === undefined || !section || !end || !glyph || !label) {
    throw new Error('rideview harness: there is no running workout with an Eased notice');
  }
  const long = document.createElement('p');
  long.className = notice.className;
  const body = document.createElement('span');
  body.append(label, workoutRescueText(FLOOR, 'ride-screen'));
  long.append(glyph, body);
  notice.replaceWith(long);
  section.append(end);
}

function constrain(): void {
  const main = document.querySelector('main');
  const ride = document.querySelector('.oyl-ride');
  if (main === null || !main.classList.contains('oyl-main--instruments') || ride === null) {
    throw new Error(
      'rideview harness: the page does not carry the two classes the control removes',
    );
  }
  // Both halves of #422, because the defect was both: a reading measure on the
  // container, and one column inside it. Putting back only the measure leaves
  // two columns in 653 px, which at 1024×768 still fits — measured, and it is
  // why the first version of this control passed over nothing at that viewport.
  main.classList.replace('oyl-main--instruments', 'oyl-main--prose');
  ride.classList.remove('oyl-ride');
}

/** #439's control. @see ride-harness.tsx §restoreFullHeightShell */
function restoreFullHeightShell(): void {
  const style = document.createElement('style');
  style.textContent = '.oyl-shell { min-height: 100vh; }';
  document.head.append(style);
}

async function until<T>(what: string, look: () => T | undefined | null): Promise<T> {
  const deadline = performance.now() + PATIENCE_MS;
  for (;;) {
    const found = look();
    if (found !== undefined && found !== null) {
      return found;
    }
    if (performance.now() > deadline) {
      throw new Error(`rideview harness: gave up waiting for ${what}`);
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  }
}

async function run(): Promise<void> {
  const host = document.querySelector('#shell');
  if (host === null) {
    throw new Error('rideview harness: #shell is missing from rideview.html');
  }
  window.location.hash = SENT_SAVED
    ? `#/ride?workout=saved-${WORKOUT.id}`
    : STARTING_POINT === null
      ? '#/ride'
      : `#/ride?workout=built-in%3Aramp-test&from=${encodeURIComponent(STARTING_POINT)}`;
  if (ZOOMED) {
    localStorage.setItem(RIDE_READINGS_STORAGE_KEY, JSON.stringify({ zoomed: true }));
  } else {
    localStorage.removeItem(RIDE_READINGS_STORAGE_KEY);
  }

  // #674: the view groups first, so every view renders on the render that asks.
  await viewGroupsLoaded();
  const library: readonly WorkoutRecord[] = MANY_WORKOUTS
    ? [
        WORKOUT,
        ...Array.from({ length: 11 }, (_, index) => ({
          ...WORKOUT,
          id: workoutId(`saved-${String(index + 2)}`),
          name: `Saved workout ${String(index + 2)}`,
          workout: { ...WORKOUT.workout, name: `Saved workout ${String(index + 2)}` },
        })),
      ]
    : [WORKOUT];
  const root = createRoot(host);
  const stub = stubRideController(snapshot(), REPLANS_AVAILABLE);
  const { controller } = stub;
  const analysis = stubAnalysis(ATHLETE, [], RIDER);
  const render = (workouts: ReturnType<typeof workoutStub>): void => {
    flushSync(() => {
      root.render(
        <StrictMode>
          <AppShell
            capabilities={NO_BLUETOOTH}
            rideController={controller}
            workouts={workouts}
            analysis={analysis}
            sendRide={SEND_RIDE}
            {...(SIDE_PAIRING === undefined ? {} : { sidePairing: SIDE_PAIRING })}
          />
        </StrictMode>,
      );
    });
  };
  render(workoutStub(ATHLETE, library));

  // ⚠️ The control the owner could not see. It appears only once the workout
  // list AND the threshold have both been read, so waiting for it is what
  // makes the fixture "the state with the most on the screen" rather than
  // whichever state the page happened to be in when the spec looked.
  //
  // #605: with a workout running there is no such control — `WorkoutPanel`
  // shows the running workout instead, so the wait is for *End workout* and,
  // when this page was asked for one, the Eased notice.
  if (NO_SENSORS) {
    await until('the sensor banner', () => document.querySelector('[data-oyl-sensor-banner]'));
  } else if (RIDE_STATE === 'saved') {
    await until('the result card', () => document.querySelector('[data-oyl-result-card]'));
  } else if (RIDE_STATE === 'idle' && (STARTING_POINT !== null || SENT_SAVED)) {
    // D4, #3836: idle with a test in the address, the ready-to-ride card's
    // *Start* is the screen's one primary, and *Start recording* is under
    // *More options*, not drawn until that is opened.
    await until('the ready-to-ride card’s Start', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === 'Start',
      ),
    );
  } else if (RIDE_STATE === 'idle' || RIDE_STATE === 'armed') {
    const awaited = RIDE_STATE === 'idle' ? 'Start recording' : 'Keep riding';
    await until(awaited, () =>
      [...document.querySelectorAll('.oyl-ride__group--live button')].find(
        (each) => textOf(each) === awaited,
      ),
    );
  } else if (WORKOUT_STATE === 'hold') {
    await until('the heart-rate hold', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer .oyl-status')].find(
        (each) => textOf(each.querySelector('.oyl-status__label') ?? each) === 'Heart-rate hold:',
      ),
    );
  } else if (WORKOUT_STATE === 'cadence') {
    await until('the cadence cue', () => document.querySelector('[data-oyl-cadence-cue]'));
  } else if (REPLAN_STATE === 'waiting') {
    await until('Keep the plan', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === 'Keep the plan',
      ),
    );
  } else if (WORKOUT_STATE === 'ramp-cool-down') {
    await until('Finish and save ride', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === 'Finish and save ride',
      ),
    );
    const more = document.querySelector<HTMLDetailsElement>('[data-oyl-workout-more]');
    if (more === null) throw new Error('rideview harness: the cool-down has no More');
    more.open = true;
    await until('Keep riding without the workout', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === 'Keep riding without the workout',
      ),
    );
  } else if (REPLAN_STATE !== undefined) {
    await until('the running workout', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === 'End workout and save',
      ),
    );
  } else if (
    WORKOUT_STATE === 'eased' ||
    WORKOUT_STATE === 'running' ||
    WORKOUT_STATE === 'ramp-test' ||
    WORKOUT_STATE === 'twenty-test' ||
    WORKOUT_STATE === 'twenty-test-cue' ||
    GRAPH_FIXTURE !== undefined
  ) {
    // #3677: a threshold test's one control says *Stop the test* in its place.
    const ends =
      WORKOUT_STATE === 'ramp-test' ||
      WORKOUT_STATE === 'twenty-test' ||
      WORKOUT_STATE === 'twenty-test-cue'
        ? 'Stop the test'
        : 'End workout and save';
    await until('the running workout', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === ends,
      ),
    );
    if (WORKOUT_STATE === 'eased') {
      await until('the Eased notice', easedElement);
    }
  } else if (NO_THRESHOLD && STARTING_POINT === null) {
    // #3682: no threshold and no starting point: the sentence, and no *Ride*.
    await until('the refusal with no threshold', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer p')].find((each) =>
        textOf(each).startsWith('Set your threshold power'),
      ),
    );
  } else {
    // #3682: from a starting point, the offered test is the one to ride.
    const name = STARTING_POINT === null ? WORKOUT.name : 'Ramp test';
    await until('the control that starts a workout', () =>
      [...document.querySelectorAll('.oyl-ride__group--trainer button')].find(
        (each) => textOf(each) === `Ride ${name}`,
      ),
    );
  }
  if (WORKOUTS_FAULT) {
    // The library has been read and listed. A new port whose read fails: the
    // panel keeps the list it had and says the read failed, above it.
    const failing = workoutStub(ATHLETE, library);
    failing.failNextList();
    render(failing);
    await until('the saved-workouts warning', loadFaultElement);
  }
  if (KEEP_ALIVE_FAILED) {
    await until('the keep-the-screen-on notice', keepScreenOnElement);
  }
  // #692: each standing notice this page was asked for, before anything is
  // measured — a margin taken before the side camera's line arrives is a
  // margin over a screen without it.
  if (SIDE_PAIRING !== undefined) {
    await until('the side camera on the Ride screen', () =>
      document.querySelector('.oyl-ride__group--live .oyl-ride__side-camera'),
    );
  }
  await document.fonts.ready;
  if (TICKING) {
    tick((next) => {
      stub.set(next);
    });
  }

  window.__oylRideView = {
    ready: true,
    errors,
    measure,
    constrain,
    restoreFullHeightShell,
    openEasedDetail,
    pressReplanSwitch,
    restOfDisclosureAboveTheList,
    trainerCardUntrimmed,
    restoreAsShipped,
    asBefore692,
    heldAboveTheForm,
    crammedReadings,
    cardAfterTheReadings,
    narrowResultFacts,
    nowReadingsAtFactSize,
    nowReadingsSideBySide,
    nowCardAsBefore,
  };
}

run().catch((error: unknown) => {
  errors.push(error instanceof Error ? error.message : String(error));
  window.__oylRideView = {
    ready: false,
    errors,
    measure,
    constrain,
    restoreFullHeightShell,
    openEasedDetail,
    pressReplanSwitch,
    restOfDisclosureAboveTheList,
    trainerCardUntrimmed,
    restoreAsShipped,
    asBefore692,
    heldAboveTheForm,
    crammedReadings,
    cardAfterTheReadings,
    narrowResultFacts,
    nowReadingsAtFactSize,
    nowReadingsSideBySide,
    nowCardAsBefore,
  };
});
