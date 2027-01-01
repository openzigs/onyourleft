// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The live ride screen, with no screen: pairing, live metrics, trainer control
 * and the recording lifecycle, as one observable object.
 *
 * ## Why the screen's logic is not in the component
 *
 * Three of #49's acceptance criteria are about time — a sensor going quiet, a
 * setpoint that has been written and not yet confirmed, a four-hour run at
 * 1 Hz — and one is about four hours of it. A React component is the wrong
 * place to assert any of those: the test would be a DOM query wrapped around an
 * `act()` wrapped around a fake timer, and the four-hour case would be
 * fourteen thousand renders. So the state machine lives here, is driven by
 * `tick(now)` with an injected clock, and `RideView.tsx` is a projection of
 * {@link RideSnapshot} onto markup. `endurance.test.ts` runs four hours of it
 * in about a second.
 *
 * ## The three rules this file exists to keep
 *
 * 1. **A setpoint is requested until the trainer confirms it.** `requested` and
 *    `control.targetPower()` are separate fields and the screen renders them
 *    differently. #43's client already refuses to call a target confirmed
 *    before the machine's indication arrives; what this file adds is that the
 *    *pending* state is visible rather than optimistic. An ERG target shown as
 *    250 W while the trainer is doing something else is worse than showing
 *    nothing.
 * 2. **Control that has been lost is said out loud.** `onControlLost` sets
 *    {@link TrainerSnapshot.lost}, and every path that could quietly clear it
 *    goes through `requestTrainerControl`, which is a thing the rider does —
 *    but one: a ride that ended with its control taken asks for it once to
 *    send its Stop (#4297, §`payOwedStop`), and a grant then clears it. Not
 *    on a reconnect while a game ride is open: its gradient handle would then
 *    write to a machine the rider never asked for, so the Stop is dropped
 *    (#4317). Any other time the Stop goes, and a game is refused the grant
 *    until the rider asks, whether it opened before the machine answered or
 *    after (#4551, #4646, {@link TrainerSnapshot.controlNotAskedFor}).
 *    ⚠️ Since #372 every release — the end of a ride, of a workout, of manual
 *    ERG, of a game ride — goes through ONE function, {@link releaseTrainer},
 *    which eases the machine by what this app last wrote to it (a flat road
 *    after a gradient, walked up to if that gradient was a descent, its floor
 *    after an ERG target) and then sends an FTMS Stop. A release is not a loss and is not reported as
 *    one (no warning, and a workout ends rather than pausing), and nothing
 *    takes control back after one. ⚠️ PR #442 first made that release a Reset,
 *    which revoked control; a reviewer who remembers the screen returning to
 *    *Ask the trainer for control* after every ride is reading the old file.
 *    On the trainer measured, the Reset cleared nothing a Stop did not.
 * 3. **A silent channel reads as unavailable, never as its last number.** The
 *    controller keeps the last reading only to compute *how long ago* it was;
 *    `metrics.ts` is what decides what the screen may say, and it has no
 *    variant that carries a stale value.
 *
 * ## What is deliberately not here
 *
 * **No automatic reconnection in a browser.** Web Bluetooth has no silent
 * reconnect that is shippable in 2026 (docs/agents/web-bluetooth.md §8) and
 * `requestDevice` needs a gesture per device. A dropped sensor becomes a
 * visible state and a button; a controller that retried in a loop would
 * produce a screen that appears to be connecting for ever. ⚠️ **The Android
 * shell is the exception, since #2669**: it hands the controller
 * {@link RideControllerOptions.remembered}, and then a remembered sensor is
 * reconnected when the app opens and when its link drops, on a backoff
 * ({@link RECONNECT_BACKOFF_SECONDS}), and says *Reconnecting…* while it is.
 * A reconnected trainer is asked for nothing (§`reconnect`), with two
 * exceptions: a workout that was riding on it when it dropped carries on once
 * the rider is pedalling again, easing back up (§`carryOnWorkout`); and a
 * ride that ended while it was away sends it the Stop it owes, a Request
 * Control and a Stop and never a target (#4297, §`payOwedStop`) — unless a
 * game ride is open then, when it is dropped and asks nothing (#4317, §`wire`).
 *
 * **No timers.** `tick(now)` is called by whatever owns the clock — a browser
 * interval in `useRideController`, a loop in a test. A controller that set its
 * own interval could not be run for four simulated hours, and could not be torn
 * down deterministically.
 */

import {
  expandWorkout,
  gradePercent,
  type GradePercent,
  holdEligible,
  limitGradeChange,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
  TEST_OVER_REASON,
  MODEL_PACER_CODE_VERSION,
  MODEL_PACER_LOG_MOST,
  type CadenceCue,
  type CalorieRider,
  type HeartRateHoldContext,
  type WorkoutTimeline,
  powerZones,
  seconds,
  unixSeconds,
  type PacerDecisionRecord,
  type PlayerStatus,
  type LapRaceModelRecord,
  type ReplanRecord,
  type Seconds,
  type GeographicPosition,
  type ThresholdTest,
  type ThresholdTestEnd,
  type ThresholdTestKind,
  type TimeInZones,
  type UnixSeconds,
  type Watts,
  type WorkoutBlock,
  type WorkoutRescue,
  type WorkoutSegment,
  STOPPED_CADENCE,
  usableThresholdPower,
} from '@onyourleft/domain';
import {
  deviceProvides,
  ForgetUnconfirmedError,
  isSensorError,
  SensorError,
  type ConnectionState,
  type DeviceId,
  type MeasurementCapability,
  type SensorCapability,
  type SensorDevice,
  type SensorMeasurement,
  type SensorTransport,
  type Unsubscribe,
} from '@onyourleft/sensors';
import type {
  ControlLossReason,
  ProcedureOptions,
  SimulationParameters,
  SupportedPowerRange,
  TargetPower,
  ErgSink,
  TrainerControl,
  TrainerControlChoice,
  TrainerRelease,
} from '@onyourleft/sensors/protocol';
import type {
  ActivityId,
  AthleteId,
  DraftStrengthFact,
  LapId,
  GroupRideFact,
  PacerModelFact,
  RecordedCourseLap,
  RecordingSessionId,
  RideFacts,
  RoomRaceFact,
  RouteId,
  WorkoutRecord,
} from '@onyourleft/store';

import {
  createRecorder,
  type Recorder,
  type RecorderStorageState,
  type RecordingCheckpointStore,
  listRecoverableRecordings,
  recoverRecorder,
} from '../recording/recorder';
import {
  RunningLapPower,
  RunningPowerZoneTime,
  RunningRideTotals,
  type RideTotals,
} from '../recording/totals';
import {
  recoverableRides,
  unreadableRecordings,
  type RecoverableRide,
} from '../recording/recovery';
import {
  rideToSave,
  saveFinishedRide,
  type FinishedRide,
  type RideSaveStore,
} from '../recording/finish';
import {
  blockCounts,
  blockLogFrom,
  logEnd,
  logTick,
  NO_BLOCKS,
  type BlockCounts,
  type BlockLog,
} from '../recording/workout-blocks';
import {
  lapFiguresOf,
  lapSlots,
  recordedStretch,
  riddenLap,
  type CourseLineEvent,
  type LapFigures,
  type LapMark,
} from '../recording/laps';
import type { GhostOutcome } from '../game/ghost-outcome-kind';
import { statedAverageHeartRate, type SavedRide } from './ride-result';
import { noteDraftStrength } from './room-draft-record';
import {
  endSoloDraftRide,
  NO_SOLO_DRAFT,
  noteSoloDraftReading,
  soloDraftFacts,
  type SoloDraftReading,
} from './solo-draft-record';

import {
  metricStateFor,
  METRIC_STALE_AFTER_SECONDS,
  type LatestReading,
  type MetricState,
  type RideMetricId,
} from './metrics';
import type { RiderPresence, RiderPresencePort } from './presence-port';
import type { RideKeepAlivePort } from './keep-alive-port';
import type { RideNotificationPermissionPort } from './notification-permission-port';
import type { TrainerTargetMemory } from './trainer-target-memory';
import type { RememberedSensors } from './remembered-sensors';
import { NO_TRAINER_CONTROL, type OpenTrainer, type TrainerConnection } from './trainer';
import {
  createWorkoutSession,
  FLAT_ROAD,
  FLOOR_EASE_CEILING,
  RELEASE_FLAT_ROAD,
  RELEASE_INCOMPLETE,
  STEP_DOWN_UNCONFIRMED,
  THRESHOLD_NOT_RIDDEN,
  type WorkoutRelease,
  type WorkoutSession,
  type WorkoutSessionState,
} from '../workout/session';
import { TargetHeldBack } from './held-back';
import { answersHeld, createManualErg, type ManualErg, type ManualErgRescue } from './manual-erg';
import {
  controlRefusalWords,
  heldElsewhere,
  pairingFailureWords,
  type PairingStep,
} from './pairing-words';
import { blockText } from '../workouts/library';
import {
  estimateOfSavedTest,
  testFactOf,
  thresholdTestOf,
  thresholdTestRidden,
  type TestRideEstimate,
} from '../workouts/threshold-test-result';
import type { HoldOff, WorkoutHold } from '../workout/hold-text';
import type { RiddenTestStage } from '../workout/test-protocol-text';
import type { ReplanPort } from '../workout/replan-port';
import { warmReplan } from '../workout/replan-job';
import { createReplanSession, type ReplanSession } from '../workout/replan-session';
import type { WaitingReplan } from '../workout/replan-text';
import { withTraceSample, type WorkoutTraceSample } from '../workout/workout-graph';

/** Which channel each metric on the screen reads from. */
const METRIC_CAPABILITY: Readonly<Record<RideMetricId, MeasurementCapability>> = {
  power: 'power',
  cadence: 'cadence',
  heartRate: 'heart-rate',
  speed: 'speed',
};

/** The order the metrics are shown in, largest first. Power leads a ride screen. */
export const RIDE_METRIC_IDS: readonly RideMetricId[] = ['power', 'cadence', 'heartRate', 'speed'];

/**
 * What the athlete is pairing, and what that means to the chooser.
 *
 * One entry per **gesture**, because `requestDevice()` needs one per device and
 * cannot be called programmatically. There is deliberately no "pair everything"
 * role: it cannot exist, and a button that looked like it could would fail on
 * the second device with no explanation.
 *
 * The trainer entry asks for power, cadence *and* speed in one request, which
 * is the revision block's instruction to *"prefer taking power and cadence from
 * the trainer's own FTMS stream over pairing separate sensors"* — one
 * connection out of about three, rather than three. Since #156 it also asks for
 * `trainer-control`, which is a capability a request may name in its own right
 * rather than something the three measurements happen to drag in behind them.
 */
export type PairingRole = 'trainer' | 'heart-rate' | 'power-meter' | 'speed-cadence';

export const PAIRING_ROLE_CAPABILITIES: Readonly<Record<PairingRole, readonly SensorCapability[]>> =
  {
    // ⚠️ `trainer-control` is **named**, not arrived at (#156). FTMS supplies
    // power, cadence and speed, so before it the Fitness Machine Service landed
    // in the origin's grant as a side effect of this list wanting the
    // measurements — and narrowing the list would have removed the ability to
    // control the trainer, surfacing as `capability-unsupported` on a device the
    // athlete deliberately paired as a trainer. It is the grant that makes
    // `openFitnessMachine` reachable at all (#152 refuses an ungranted control
    // point), so it is stated rather than inherited.
    trainer: ['power', 'cadence', 'speed', 'trainer-control'],
    'heart-rate': ['heart-rate'],
    'power-meter': ['power'],
    'speed-cadence': ['speed', 'cadence'],
  };

/** One paired device, as the screen lists it. */
export interface PairedSensor {
  readonly id: DeviceId;
  readonly name: string;
  readonly role: PairingRole;
  readonly capabilities: readonly MeasurementCapability[];
  readonly state: ConnectionState;
  /**
   * What THIS device last read on each channel it supplies, in
   * {@link RIDE_METRIC_IDS} order — #2045, for Home's sensor module.
   *
   * ⚠️ **Not {@link RideSnapshot.metrics}.** That is one reading per channel
   * from whichever device sent it last, so a trainer and a power meter both
   * sending power share one number, and a module that named a device beside
   * it could name the wrong one. These are kept per device, from the same
   * `onMeasurement` call that feeds the recorder, and go stale on the same
   * clock and threshold. A device that is not connected reads `unpaired` on
   * every channel, as a channel nobody supplies does.
   *
   * Optional for the stub snapshots in `testing.ts`, which predate it;
   * `createRideController` always sets it.
   */
  readonly readings?: readonly RideMetric[];
}

/** Everything the screen may say about the trainer. */
export interface TrainerSnapshot {
  /** A trainer is paired. Says nothing about whether it can be controlled. */
  readonly paired: boolean;
  /** The trainer serves a control point and reported a power range. */
  readonly controllable: boolean;
  /**
   * Which control point the machine offers, from everything the link resolved
   * (#370).
   *
   * ⚠️ **Not the same question as {@link controllable}, and that is the whole
   * of what #370 added.** `controllable` is *"this app will drive it"*;
   * this is *"what is there"*. The pair that used to be impossible to tell
   * apart is `vendor-not-implemented` — a real trainer with a real control
   * point this program has decided not to write to — and `none`, which is a
   * heart rate strap. `TrainerPanel` says a different sentence for each.
   *
   * `none` when nothing is paired, and also when the transport could not say.
   * An empty answer is the absence of information rather than a claim.
   */
  readonly controlChoice: TrainerControlChoice;
  /** Target Setting bit 3. `false` hides the ERG control rather than disabling it. */
  readonly canSetPower: boolean;
  /**
   * Target Setting bit 13 — whether the machine accepts Set Indoor Bike
   * Simulation Parameters (#362).
   *
   * ⚠️ **Read by the trainer game and by nothing on this screen**, which is why
   * it sat on `TrainerConnection` unpublished until #362. `game/trainer-port.ts`
   * §`gameTrainerFrom` is the one consumer, and a machine reporting `false` here
   * is never written a gradient — #49's revision block: *"Offering a control the
   * trainer will refuse is worse than not offering it."*
   *
   * `false` also where no trainer is connected, exactly as {@link canSetPower}
   * is: `TrainerConnection.canSimulate` already defaults an **absent** Feature
   * characteristic to `true`, so this is `false` only when a machine said it
   * cannot or there is no machine.
   */
  readonly canSimulate: boolean;
  readonly powerRange: SupportedPowerRange | undefined;
  /** Whether the machine has granted control and has not taken it back. */
  readonly hasControl: boolean;
  /**
   * `true` when {@link hasControl} comes from an owed Stop's own Request
   * Control — #4551, #4646. The game then reads the trainer as one that has
   * granted nothing (`game/trainer-port.ts` §`gameTrainerFrom`) until the
   * rider's own request is granted. ⚠️ Meaningful only with
   * {@link hasControl}: it is also `true` while that request waits for its
   * answer and after a refusal. Optional only so a snapshot written by hand
   * need not say.
   */
  readonly controlNotAskedFor?: boolean;
  /**
   * What #43's client believes the target to be — `none`, `confirmed` or
   * `unknown`. The screen renders `confirmed` and nothing else as a number the
   * trainer is holding.
   */
  readonly target: TargetPower;
  /** Written and not yet answered. Rendered as *requested*, never as active. */
  readonly requested: Watts | undefined;
  /**
   * Set when control was lost, and cleared only by asking for it again: the
   * rider's press, or the end of a ride sending its Stop (#4297).
   */
  readonly lost: ControlLossReason | undefined;
  /**
   * Set when the last release could not be confirmed — the trainer refused or
   * did not answer the Stop (#372). Words a rider can act on: the trainer may
   * still be holding resistance. ⚠️ Its absence is not a claim that the
   * trainer let go: an acknowledged Stop does not clear a target on the
   * trainer measured.
   *
   * ⚠️ A separate field from {@link refusal} because it is a different claim
   * about a different moment: a refusal is about a setpoint the rider asked
   * for, this is about a machine they may be about to step off. Cleared by the
   * next confirmed release and by taking control again.
   *
   * #4297: also set when a ride ended with its control taken and its Stop
   * could not be sent — the trainer was away, or would not give control back.
   */
  readonly releaseFault: string | undefined;
  /**
   * The floor the end of a workout eased the trainer off to, when the trainer
   * confirmed that step-down AND the Stop after it — #2348, the owner's
   * ruling of 2026-11-07. The panel then says the trainer was eased off to its
   * lowest setting and released, instead of "may still be holding N W". ⚠️
   * `undefined` after every other release (End ERG, a game ride, a workout
   * that needed no step-down, an unconfirmed step-down or Stop), and cleared
   * by the next target, gradient, workout or grant of control.
   */
  readonly easedOffTo: Watts | undefined;
  /** Why the last setpoint was refused, for a screen that says more than "failed". */
  readonly refusal: string | undefined;
  /**
   * A hand-set ERG target that the stall rescue has eased — #567. `undefined`
   * while the rider's own target is what is being asked for, and whenever no
   * hand-set target is in force. ⚠️ {@link target} is still what the machine
   * CONFIRMED, which during a rescue is the eased number; this is the other
   * half — what the rider asked for, and why it is not on the machine.
   */
  readonly ergRescue: ManualErgRescue | undefined;
  /**
   * The answer to a *Set* the rescue DEFERRED — #655. {@link ergRescue}'s
   * `pending` says what is waiting; this says that the rider's last press is
   * what put it there, and `press` counts presses, so a second *Set* of the
   * same number is a second answer rather than no change. `undefined` once the
   * rescue hands back (the target is then written, and "held" would be false),
   * and once the pending target is another one.
   *
   * ⚠️ **A statement about the screen's answer and nothing else**: it is set
   * after the manual writer has already decided not to write, and nothing
   * reads it on the way to the trainer.
   */
  readonly ergHeld: { readonly target: Watts; readonly press: number } | undefined;
}

/** A metric and what the screen may say about it. */
export interface RideMetric {
  readonly id: RideMetricId;
  readonly state: MetricState;
}

export type RidePhase = 'idle' | 'recording' | 'paused' | 'stopped';

/**
 * Whether a ride is under way — recording or paused, and in either case not yet
 * saved.
 *
 * A **paused** ride counts. It is unsaved in exactly the way a recording one
 * is, and a rider gets no second chance once the page has gone.
 *
 * Here rather than inlined at each caller because there are now three: the
 * unload guard (#49), the ride session, and since #407 the service worker's
 * update interlock — which must refuse to reload the page over a ride that is
 * merely paused as firmly as over one that is recording.
 */
export function rideInProgress(phase: RidePhase): boolean {
  return phase === 'recording' || phase === 'paused';
}

/**
 * Whether a workout may start `at` seconds into `timeline` — #3616: from
 * nought up to, and not including, its end. The player's own rule
 * (`@onyourleft/domain` §`WorkoutPlayer.start`), asked first so a pick outside
 * the plan is a refusal rather than a throw.
 */
function startsInside(timeline: WorkoutTimeline, at: Seconds): boolean {
  return Number.isFinite(at) && at >= 0 && at < timeline.totalSeconds;
}

/** A threshold test being ridden: which, and where in it the rider is — #3681. */
export interface RideTestSnapshot {
  readonly kind: ThresholdTestKind;
  /**
   * Where the rider is: before the effort, in it, or after it. Since #3677
   * from the test player's own progress, so an effort ended early by a stall
   * or *Stop the test* is the cool-down from that instant.
   */
  readonly stage: RiddenTestStage;
  /** What ended the effort early, when something did — #3677. */
  readonly endedBy: ThresholdTestEnd | undefined;
  /**
   * What the rider is told when a stall or *Stop the test* ended the effort:
   * the domain's `TEST_OVER_REASON`, carried here so a screen says it without
   * importing the test player (the demo may not bundle it, #1645). `undefined`
   * while the effort has not ended early.
   *
   * ⚠️ **The one sentence about the trainer in a test's cool-down — #3832.**
   * Set only once the trainer has CONFIRMED the release — its flat road
   * (#3619) or its floor (#441), @see testOf — and
   * then `TrainerPanel` says it in its target sentence's place, and nothing
   * else on the screen says what the trainer holds. Until then the trainer
   * card's own sentence stands ("Holding 270 W.", "Asked for 50 W — …"),
   * which is true. Before #3832 this was set the moment the effort ended, and
   * the test panel said it beside the trainer card's "Holding 50 W.".
   */
  readonly over: string | undefined;
  /**
   * Where the cool-down begins on the WRITTEN timeline — #3832: the effort's
   * written end. With {@link effort}'s `endsAt` it places a rider whose
   * effort ended early in the cool-down where it is written, so that Now/Next
   * and the lookahead name the cool-down and not the ramp step the written
   * timeline has at that second (`workout/now-next.ts` §`plannedElapsed`).
   * Optional, as {@link effort} is, for a fixture that draws no step.
   */
  readonly coolDownStartsAt?: number | undefined;
  /**
   * The effort on the workout's clock — #3685: where it begins, where it
   * ends (as written, or where a stall or *Stop the test* ended it), and the
   * rider's power through it, one reading a second from its first second,
   * `undefined` for a second with none. Read by `workout/test-guidance.ts`
   * for the time left, the pace guide and the cues. Optional, so a fixture
   * that draws no guidance need not say.
   */
  readonly effort?:
    | {
        readonly startsAt: number;
        readonly endsAt: number;
        readonly power: readonly (number | undefined)[];
      }
    | undefined;
}

/**
 * A structured workout being ridden, as the screen reads it (#14).
 *
 * `undefined` on {@link RideSnapshot} when no workout is loaded, which is the
 * ordinary case: a ride is a ride.
 */
export interface RideWorkoutSnapshot {
  readonly name: string;
  readonly status: PlayerStatus;
  /** How far into the workout, excluding paused time. */
  readonly elapsedSeconds: number;
  readonly totalSeconds: number;
  /** What the trainer last confirmed it holds, after quantisation. */
  readonly holdingWatts: number | undefined;
  /**
   * What the block asks for, when the target offered to the trainer is that
   * ask raised to the trainer's minimum (#1297, #1305). `undefined` otherwise.
   * The session's `raisedFrom`, unchanged.
   */
  readonly raisedFromWatts?: number | undefined;
  /**
   * Whether {@link holdingWatts} is a step of a ramp up to the block's target
   * (#4552), or the floor a pause left and the way back up has yet to begin
   * (#4580), so the graph does not call it a different target. The session's
   * `ramping`, unchanged. Optional, for a fixture with no ramp in it.
   */
  readonly ramping?: boolean | undefined;
  /** The block being ridden, in the words `library.ts` writes. */
  readonly nowRiding: string | undefined;
  /**
   * The advisory cadence cue for the stretch being ridden — an interval's
   * hard or easy half — or `undefined` when it names none (#2302). Shown,
   * and never written: the trainer is told power only.
   */
  readonly cadence?: CadenceCue | undefined;
  /** Why the last workout write could not be made, if any. */
  readonly fault: string | undefined;
  /**
   * The stall rescue holding the workout's target down, with its reason — or
   * `undefined` while the workout's own target stands (#585). The player's
   * `PlayerState.rescue`, except that a relief that lowers nothing carries
   * `reliefAtFloorReason` in place of its own (#1305, `WorkoutSessionState.rescue`);
   * `workout/rescue-text.ts` is the sentence.
   */
  readonly rescue: WorkoutRescue | undefined;
  /**
   * The heart-rate hold running in this block, or `undefined` outside a hold
   * block (#1240). The player's `PlayerState.hold`, with why a hold that is
   * not running is off; `workout/hold-text.ts` is every word about it.
   */
  readonly hold?: WorkoutHold | undefined;
  /**
   * The plan itself, so a screen can look AHEAD in it — #398. The same
   * timeline the session plays; `segmentAt(timeline, elapsed + lead)` is the
   * whole lookahead, with {@link elapsedSeconds} as the one clock.
   */
  readonly timeline: WorkoutTimeline;
  /**
   * The threshold the workout was started with, in watts — #1307. What turns a
   * segment's share into the watts the plan asks for, so the graph can tell a
   * target the trainer holds from the one the plan asked
   * (`workout/workout-graph.ts` §`heldInstead`). Optional, like {@link hold},
   * so a fixture with no graph in it need not say.
   */
  readonly thresholdWatts?: number | undefined;
  /**
   * What {@link thresholdWatts} is — #3682: the rider's own threshold, or a
   * threshold test's starting point from the address, which is never saved as
   * their threshold. A screen that calls the number "your threshold" says
   * "starting point" for the second. Optional, read as `'own'` when absent.
   */
  readonly against?: 'own' | 'starting-point' | undefined;
  /**
   * The threshold test being ridden, when this workout is one — #3681: which
   * test, and which part of it the block being ridden is in, counted by the
   * template's blocks as the estimate counts them. `undefined` for any other
   * workout, which is how a screen knows to say nothing about a test.
   */
  readonly test?: RideTestSnapshot | undefined;
  /**
   * The last few minutes, one sample a second of the workout's own clock —
   * #1307: the target the trainer ACKNOWLEDGED, the rider's power and heart
   * rate where each is live, and a running hold's range. Kept HERE, above the
   * router, so the Ride screen's graph and the game's are drawn from one
   * record and neither loses it when the rider changes screen. Bounded
   * (`workout-graph.ts` §`TRACE_MAX_SAMPLES`), read by the graph only, and it
   * decides no write.
   */
  readonly trace?: readonly WorkoutTraceSample[] | undefined;
  /**
   * What a re-plan replaced, from its boundary on, for the graph to draw
   * beside the plan that stands — #1307's seam, filled by #1244
   * (`workout/replan-session.ts` §`ReplanState.replaced`). `undefined` until a
   * move is accepted. While a move waits it is what THAT move replaces. When
   * the rider keeps the plan, or a pause or a lost trainer discards the move,
   * its outline goes with it — at the same moment as {@link timeline} goes
   * back — and what is left is the outline of the last move that reached the
   * plan, if one did: that plan did change, and stays drawn as changed for
   * the rest of the workout.
   */
  readonly replaced?: readonly WorkoutSegment[] | undefined;
  /**
   * Re-plans during this ride — #1244, ADR 0048 D-7. `undefined` unless the
   * rider switched them on for this workout and they could be set up.
   *
   * ⚠️ While {@link RideReplanSnapshot.waiting} is set, {@link timeline} and
   * {@link totalSeconds} are already the REVISED plan, so the lookahead and
   * the graph show what will be ridden; the block being ridden is the same in
   * both, and the trainer is told nothing of the revision until that block
   * ends (`packages/domain` §`player.ts` §`revise`).
   */
  readonly replan?: RideReplanSnapshot | undefined;
  /**
   * Whether this app has control of the trainer NOW — #1307. With
   * {@link holdingWatts} it is the one source of "what the trainer holds":
   * the two facts the panel's own "Holding … W." line is written from, read
   * live, so the graph cannot state a target from a sample taken before a
   * pause or a lost link. `false`: {@link holdingWatts} is only the last
   * write, and the graph states no target.
   */
  readonly hasControl?: boolean | undefined;
  /**
   * Whether the control client says the trainer acknowledged
   * {@link holdingWatts} and nothing since puts it in doubt (`confirmed`,
   * that very number) — #1313. `false` for the tick or so after control is
   * taken back, when the session's last write is from before the loss and the
   * client knows of no target: the graph states none until the next write
   * lands. @see vouchedHolding
   */
  readonly targetConfirmed?: boolean | undefined;
  /**
   * The rider's power and heart rate NOW, each `undefined` when its reading
   * is not live — #1307. The numbers the graph writes beside its lanes; the
   * trace is what it draws, and is not sampled while the ride is paused.
   */
  readonly live?:
    | {
        readonly power: number | undefined;
        readonly heartRate: number | undefined;
        /** The rider's cadence now, in rpm — #1434's ERG cue. */
        readonly cadence?: number | undefined;
      }
    | undefined;
  /**
   * The rider's mean power through the block being ridden so far, in whole
   * watts — #1434. Live readings only, sampled once a second of the workout's
   * own clock, so a pause adds nothing and a dropped meter is not a zero.
   * `undefined` until the block has one.
   */
  readonly blockAverageWatts?: number | undefined;
  /**
   * Whether no target is being sent for the block being ridden, because it
   * would be a large raise (#1305) — the session's `raiseRefused`, the fact
   * behind the sentence in {@link fault}. So the graph draws no confirmed
   * target for a block the trainer was never sent (#1307).
   */
  readonly refused?: boolean | undefined;
  /**
   * Where a workout whose trainer dropped stands while the Android shell gets
   * the trainer back — #2669, the owner's ruling of 2026-11-16 ("Trainer
   * reconnect workout should carry on"). `undefined` when no trainer of this
   * workout has dropped, in a browser always. `workout/carry-on-text.ts`
   * words each one. @see WorkoutCarryOn
   */
  readonly carryOn?: WorkoutCarryOn | undefined;
  /**
   * The rider's ERG switch — #3619. `undefined` where it is not offered: the
   * workout is not running, or the trainer cannot ride a flat road (Target
   * Setting bit 13 clear) — #49's "offering a control the trainer will refuse
   * is worse than not offering it" — or a flat road may be a step up from a
   * descent the trainer still holds, until it confirms a target above its
   * lowest (any target, where that lowest is over {@link FLOOR_EASE_CEILING}).
   * Otherwise whether ERG is on.
   */
  readonly ergSwitch?: 'on' | 'off' | undefined;
  /**
   * Whether the trainer confirmed the flat road of a free stretch and holds
   * no ERG target (#3619) — a free-ride block, a short hard stretch, or ERG
   * switched off. {@link holdingWatts} is `undefined` while it does.
   */
  readonly flatRoad?: boolean | undefined;
  /**
   * What became of the blocks, from the block log this ride saves (#1319) —
   * #3669. Only once {@link status} is `finished` and the log has closed.
   */
  readonly done?: BlockCounts | undefined;
}

/**
 * A workout carried across a trainer that dropped and came back — #2669.
 *
 * - `reconnecting`: the link is down; the workout is paused where it was, and
 *   nothing is written.
 * - `pedal`: the trainer is back, and still nothing is written, control
 *   included, until the rider is pedalling again.
 * - `refused`: the rider pedalled and the trainer would not give control
 *   back. The workout waits for the rider to take control by hand.
 * - `resumed`: it carries on from the same block and time left, easing up to
 *   the block's target ({@link CARRY_ON_NOTICE_SECONDS} of notice).
 */
export type WorkoutCarryOn = 'reconnecting' | 'pedal' | 'refused' | 'resumed';

/**
 * How long "Trainer reconnected, workout resumed" stays on the screen after a
 * workout carried on — #2669. Longer than the ramp (`CARRY_ON_RAMP_SECONDS`),
 * so the sentence is still there while the resistance comes back. A pick.
 */
export const CARRY_ON_NOTICE_SECONDS = 30;

/**
 * The longest a workout's clock runs between two of its ticks — #3842. The
 * Ride screen ticks once a second; a gap longer than this is the app having
 * been suspended (the power button, another app in front), when nothing ran
 * and nothing was written, and the trainer held the last target. The
 * workout's clock stops for such a gap rather than running on through it, so
 * the first tick back asks for the target the rider was on, never one
 * several steps up. A pick: long enough that a slow tick is not taken for a
 * suspension, and well short of a ramp's one-minute step.
 */
export const WORKOUT_TICK_GAP_SECONDS = 5;

/** Re-plans during the ride, as the screen reads them (#1244). */
export interface RideReplanSnapshot {
  /** An accepted move waiting for the next block: its sentence, and *Keep the plan*. */
  readonly waiting: WaitingReplan | undefined;
  /** The rider pressed *Keep the plan* in the block being ridden. */
  readonly kept: boolean;
  /**
   * One short line after a request that failed: `replan-text.ts`
   * §`REPLAN_UNAVAILABLE`, or §`REPLAN_ACCOUNT_UNCONFIRMED` when the hosted
   * sign-up held the start (#4019).
   */
  readonly notice: string | undefined;
  /**
   * The revision of a waiting move that a pause or a lost trainer discarded
   * in this block (ADR 0048 D-8): the screen says `REPLAN_DISCARDED` and the
   * announcers say it once. Set in the same snapshot in which
   * {@link RideWorkoutSnapshot.timeline} goes back to the plan being ridden.
   */
  readonly discarded?: number | undefined;
  /**
   * The rider switched re-plans off for the rest of this workout
   * ({@link RideController.switchReplansOff}). The screen says so in place
   * of the control that did it, and nothing more is sent.
   */
  readonly off?: boolean | undefined;
}

/** What a rider chose for one workout as they started it. */
export interface WorkoutChoices {
  /**
   * Re-plans during this ride (ADR 0048 D-6 P7): off unless `true`. Off,
   * nothing about the ride is gathered for the instance and nothing is sent.
   */
  readonly replans?: boolean | undefined;
  /**
   * Where in the plan the workout starts, in seconds from its beginning —
   * #3616: a step the rider picked (*Skip warm-up* is the second), or a time
   * into it. Absent is the beginning. The first target written is the one at
   * this point; every block before it is recorded as skipped, and the block it
   * falls in carries the offset (`@onyourleft/store` §`RecordedWorkoutBlock.startOffset`).
   */
  readonly startAt?: Seconds | undefined;
  /**
   * What the number the workout is ridden against is — #3682: the rider's
   * own threshold (absent, the default), or a threshold test's starting
   * point from the Ride screen's address. A starting point counts as an
   * assumed threshold everywhere else (ADR 0048, amendment of 2026-12-03,
   * Q5): no heart-rate hold runs against it and no re-plan is begun on it.
   */
  readonly against?: 'own' | 'starting-point' | undefined;
}

/**
 * The most re-plan decisions one ride keeps (P9): one move in three minutes
 * makes far fewer. The store's `RECORDING_REPLAN_RECORDS_LIMIT` is the same
 * number, so a checkpoint keeps all of them (#1328; a test holds the two equal).
 */
export const RIDE_REPLAN_RECORDS_LIMIT = 200;

/** Everything the view renders, and nothing it has to derive. */
export interface RideSnapshot {
  readonly phase: RidePhase;
  /**
   * Whether the end-of-ride question is open — #49, #2349: the rider pressed
   * *Stop* (or *End ride* in the game) and has not yet answered *Save ride*,
   * *Discard ride* or *Keep riding*. Opening it changes nothing else: the ride
   * records on, and nothing is written to the trainer.
   */
  readonly stopArmed: boolean;
  /**
   * Whether the rider answered *Discard ride* and is being asked once more —
   * #2349. Only ever `true` while {@link stopArmed} is: discarding is the one
   * answer that deletes the device copy (ADR 0036 D-3), so it takes a second
   * press of its own, and {@link RideController.confirmDiscard} refuses
   * without it.
   */
  readonly discardArmed: boolean;
  /**
   * Whether the ride screen's touch lock is on — #1432. Held HERE, above the
   * router, rather than in the screen, so a rider who taps away from the Ride
   * screen and back (a raindrop on the tab bar) comes back to it still locked.
   * Only ever `true` while a ride is in progress: `lockTouch` refuses
   * otherwise, and stopping or starting a new ride turns it off.
   * `design/touch-lock.ts` is what it means on the screen.
   */
  readonly touchLocked: boolean;
  /**
   * When the recording under way started — the session's own `startedAt`, so
   * a ride recovered after a crash says where it began, not where this tab
   * first saw it (#2356: `camera/kept-frame-discard.ts` opens its window
   * here). `undefined` with no recorder.
   */
  readonly startedAt: UnixSeconds | undefined;
  readonly elapsedSeconds: number;
  readonly movingSeconds: number;
  /**
   * The moving time of the course lap in progress, in seconds — #1312: the
   * recorder's own moving time since the rider last crossed the line
   * ({@link RideController.noteCourseLine}), so it stops with the ride's.
   * `undefined` when no lap is open: no game ride on a course, or nothing
   * recording under it.
   */
  readonly courseLapSeconds: number | undefined;
  /**
   * The average power of the course lap in progress — #2263, the HUD's lap
   * splits' *Now* row: the recorder's own power readings since the rider last
   * crossed the line, by the rule the lap's figure is worked out by when it
   * ends (`recording/totals.ts` §`RunningLapPower`). `undefined` when no lap
   * is open, as {@link courseLapSeconds} is, and while the lap has no power
   * reading — a dash, never `0 W`.
   */
  readonly courseLapAveragePower: Watts | undefined;
  /**
   * The ride screen's *Lap* — #1318. `available` exactly when
   * {@link RideController.markLap} would take a lap: a ride recording or
   * paused with no course under it. `last` is the lap it took most recently
   * on this ride, numbered among every lap of the recording (course laps
   * too), as the ride's page will list it — for the screen's notice and its
   * one region. `undefined` until a lap is taken, and again for a new ride.
   */
  readonly manualLap: {
    readonly available: boolean;
    readonly last: { readonly number: number; readonly lap: LapFigures } | undefined;
  };
  readonly sampleCount: number;
  /**
   * The ride so far — how far, how much climbing and what average power —
   * #2076. `recording/totals.ts` §`rideTotals` over the recorder's own series
   * and laps, the function and the source the saved ride's totals are written
   * from, so the HUD's figures and the saved ride's are one answer.
   * `undefined` with no recorder.
   */
  readonly totals: RideTotals | undefined;
  readonly metrics: readonly RideMetric[];
  readonly sensors: readonly PairedSensor[];
  readonly trainer: TrainerSnapshot;
  /** The workout being ridden, or `undefined` — see {@link RideWorkoutSnapshot}. */
  readonly workout: RideWorkoutSnapshot | undefined;
  readonly storage: RecorderStorageState;
  /** Where the finished ride got to. See {@link RideSaveState}. */
  readonly saveState: RideSaveState;
  /**
   * The rider confirmed Stop and the stop is still settling — #548.
   *
   * `phase` is already `stopped`, but the trainer is still being released, the
   * final checkpoint flushed and the ride saved. Until this clears,
   * `saveState` can still hold the PREVIOUS ride's value (a fresh controller,
   * and every ride after {@link RideController.startNewRide}, starts at
   * `unavailable`), so a screen reading `saveState` alone would tell the rider
   * the tab is safe to close before the last write has landed, and offer a
   * new ride that would drop the recorder the stop is writing from.
   */
  readonly stopping: boolean;
  /** What the save failed with, for a screen that wants to say more than "failed". */
  readonly saveError: string | undefined;
  /** The activity a finished ride became, so a screen can link to it. */
  readonly savedActivityId: ActivityId | undefined;
  /**
   * The facts of the ride {@link savedActivityId} names, for the result card —
   * #1042. Set exactly when that is, from the activity the save WROTE, so the
   * card can state nothing the library does not hold. `ride/ride-result.ts`
   * §`rideResultOf` is the one rule for when a card is shown.
   *
   * ⚠️ **Cleared by {@link RideController.dismissResult}** — the card's *Done*
   * (#1049's review). The screen is under the router and this controller is
   * above it, so a dismissal held in the screen's own state came back with the
   * screen: Ride → Activities → Ride showed the card again.
   */
  readonly savedRide: SavedRide | undefined;
  /**
   * The result card for {@link savedRide} has spoken its one polite sentence
   * (#1049's review). A card mounted again — the rider went to another screen
   * and came back — is shown but says nothing, so the save is announced once
   * per ride rather than once per visit. `false` again for every new save.
   */
  readonly resultAnnounced: boolean;
  /**
   * A threshold test's estimate the rider has not put away — the owner's
   * ruling of 2026-12-02 on #3626: no offer is lost to a workout.
   *
   * Set by a save whose test made an estimate, and kept **after**
   * {@link RideController.startNewRide}, so a workout's *Ride* pressed over
   * the saved ride starts a new recording without taking the offer with the
   * card: the screen shows it beside the new ride until it is answered.
   * `answered` once the rider set or kept their threshold
   * ({@link RideController.noteThresholdOfferAnswered}); gone with the
   * card's *Done*, which writes nothing (`ThresholdOffer.tsx`), and replaced
   * by the next save that makes one.
   */
  readonly thresholdOffer: OpenThresholdOffer | undefined;
  /**
   * The ride saved, and its checkpoint could **not** be removed afterwards.
   *
   * A rare pair — a successful multi-write save followed by a failed delete —
   * and its consequence is visible rather than silent: the leftover is offered
   * back on the next visit, and a rider who was not told would read it as a
   * ride that failed to save and press Save again. It is a separate flag from
   * `saveState` because the ride *is* saved; only the tidying is not done.
   */
  readonly leftover: boolean;
  /**
   * Rides this device is still holding — #212.
   *
   * Empty while riding, and never includes the recording in progress. See
   * `recording/recovery.ts` for why a `stopped` one is offered different
   * controls from an interrupted one.
   */
  readonly recoverable: readonly RecoverableRide[];
  /**
   * Recordings this device holds whose header will not read — #1325. Each can
   * only be discarded, through `discardRecovered`. Empty while riding, for
   * {@link recoverable}'s reason.
   */
  readonly unreadableRecordings: readonly RecordingSessionId[];
  /**
   * #1763: the recording this controller is writing, or last wrote until a
   * new ride or a dismissal replaces it; `undefined` before any. The iOS
   * restoration hold names it, so that a relaunch carries on that ride and
   * no other (`shell-ride-controller.ts`).
   */
  readonly recordingSession: RecordingSessionId | undefined;
  /** The last pairing attempt's failure, in words a rider can act on. */
  readonly pairingError: string | undefined;
  /** How many more devices this transport will connect. */
  readonly connectionsRemaining: number;
  /**
   * #526: the rider was asked whether the ride may show a notification, and
   * said no — {@link RIDE_NOTIFICATION_REFUSED}, for the rest of that ride.
   * `undefined` otherwise, which is every ride where nothing was asked.
   */
  readonly notificationNotice: string | undefined;
  /**
   * #647: the platform refused to keep this ride alive — on Android, the
   * recording service did not start — so the ride records but may be stopped
   * if the screen goes off. The Ride screen and the game's HUD show
   * {@link RIDE_MAY_STOP_WITH_SCREEN_OFF} while it is `true`.
   *
   * Raised only by a REFUSAL (a rejected or thrown `keepRideAlive`) on the
   * ride in progress; cleared by the next `keepRideAlive` that resolves on the
   * same ride, and by the ride ending. What asks again is
   * {@link RideController.pair} succeeding and a granted notification (#526) —
   * `syncKeepAlive` says why those two.
   */
  readonly keepAliveFailed: boolean;
}

/**
 * Whether a stopped ride may be put away and a new one begun — #548.
 *
 * Only once the ride that stopped is **somewhere other than this tab's memory**:
 * the last checkpoint landed (`storage === 'ok'`) and the save has finished
 * one of the three ways that leave nothing to protect — `saved`, `empty`
 * (there was no ride to save), or `unavailable` (this build cannot save, and
 * the checkpoint on the device is the ride; it is offered back as one).
 *
 * ⚠️ **Not while `saving` or `failed`, and that is the data-safety half.**
 * Mid-save the recorder is the only thing holding the ride's series, and a
 * failed save is still being explained on the stopped screen; replacing the
 * recorder under either would throw away the one copy a warning is about.
 *
 * ⚠️ **Not while `stopping` either.** Between Stop being confirmed and its
 * save beginning, the phase says `stopped` while `saveState` can still say
 * the previous ride's `unavailable` — see {@link RideSnapshot.stopping}.
 *
 * ⚠️ **A discarded ride (#2349) is allowed whatever its storage says**: the
 * rider asked twice for it to go, so nothing in this tab is being protected.
 *
 * One rule, read by the controller that enforces it and by the screen that
 * decides whether to offer the control. Every input it reads is on the
 * snapshot — `stopping` included, which until #565's review was a flag only
 * the controller could see, so the screen offered the control in exactly the
 * window the controller refused it.
 */
export function canStartNewRide(
  state: Pick<RideSnapshot, 'phase' | 'storage' | 'saveState' | 'stopping'>,
): boolean {
  return (
    state.phase === 'stopped' &&
    !state.stopping &&
    // #2349: a ride the rider DISCARDED leaves nothing in this tab to protect,
    // whatever the storage says — they asked twice for it to go. Its recording
    // is deleted, or (a leftover, whose failed delete is what set `storage`)
    // still on the device and offered back.
    (state.saveState === 'discarded' ||
      (state.storage === 'ok' &&
        (state.saveState === 'saved' ||
          state.saveState === 'empty' ||
          state.saveState === 'unavailable')))
  );
}

/**
 * What a rider who refused the notification permission is told — once, on
 * the ride where they were asked (#526). It leads with the ride still
 * recording, because a rider reading a refusal first reads a lost ride.
 */
export const RIDE_NOTIFICATION_REFUSED =
  'Your ride is still recording. Android will not show its “Recording ride” notification, because notifications are not allowed for On Your Left. You can allow them in the app’s settings.';

/**
 * #647 — what a rider is told while the ride may be stopped with the screen
 * off ({@link RideSnapshot.keepAliveFailed}). The label says what to do and
 * the sentence says why; neither carries a cause or an error, because the
 * rider can act on "keep the screen on" and on nothing else.
 *
 * ⚠️ **A safety sentence, so it is never behind a disclosure** — the owner's
 * ruling on #654's re-review of #647. It is short so that it fits where it is
 * shown: beside the Live heading on the Ride screen and in the HUD's notice cell
 * (`ride-notices.browser.spec.ts` and `rideview.browser.spec.ts` §"#647" measure both).
 *
 * ⚠️ **Shortened for the HUD's notice cell at 360 px** — #693's re-review,
 * B2. It used to be *"your ride may stop if the screen goes off."*, and beside
 * *Eased* (#585) the cell ended 38 px above the leaning rider's box at 360×752
 * in the pinned Chromium on a Mac, under #605's 50 px floor. Neither notice may
 * be put away, so the sentence got shorter: *"it"* is the screen the label has
 * just named. It is ONE line there on a Mac and still TWO on the CI runner,
 * whose fonts are wider — so on the runner the clearance comes from the cell's
 * tighter padding (`theme.css` §"Two notices in the one cell") rather than
 * from the sentence. `ride-notices.browser.spec.ts` §"keep the screen on, beside every
 * notice that stays" publishes the clearance.
 */
export const KEEP_SCREEN_ON_LABEL = 'Keep the screen on';

/** @see KEEP_SCREEN_ON_LABEL */
export const RIDE_MAY_STOP_WITH_SCREEN_OFF = 'your ride may stop without it.';

/**
 * The same, as the ride's one announcement region says it (#647) — the label
 * and the sentence, once, when the notice appears. `game/hud/announce.ts`
 * §`screen-off-risk`.
 */
export const RIDE_MAY_STOP_SPOKEN = `${KEEP_SCREEN_ON_LABEL}: ${RIDE_MAY_STOP_WITH_SCREEN_OFF}`;

/**
 * What a rider who sets an ERG target by hand during a workout is told (#542's
 * review). It names what to do instead.
 *
 * ⚠️ **Since #605 the Ride screen does not offer the form while a workout
 * runs**, and says this sentence in its place (`TrainerPanel.tsx`
 * §`workoutOwnsTarget`) — so a rider reads it before pressing anything rather
 * than after. The refusal in {@link RideController.setTargetPower} stays: a
 * caller that never read the snapshot still cannot reach the machine.
 *
 * ⚠️ **It names no state the workout is in** (#605's re-review). The refusal
 * is shown whenever a workout is LOADED and control is held, and a loaded
 * workout is not always setting anything: it may have finished and not been
 * ended, or be paused after control came back from a lost link. "A workout is
 * setting the trainer's target" was false in both; "End the workout" is true
 * in every one. ⚠️ **And it is this short on purpose**: beside "ERG,
 * optional: Holding N W." it has to stay on ONE line in the upright tablet's
 * 680 px column on the CI runner's fonts. Measured in the pinned Chromium
 * with DejaVu Sans as `system-ui`, in a container that reproduces the
 * runner's published margins to the tenth of a pixel: 585 px, where "A
 * workout is loaded. End the workout to set a target by hand." is 753 px and
 * wraps. That line is what the Eased notice's margin to the fold rests on,
 * and `rideview.browser.spec.ts` §"#605" holds it to one line.
 */
export const MANUAL_ERG_DURING_WORKOUT = 'End the workout to set a target by hand.';

/**
 * What a rider is told when *Forget* on a trainer was refused, because its
 * release did not land and this app still holds control — #659's review.
 */
function notForgottenStillHolding(name: string): string {
  return `${name} was not forgotten: it did not confirm that it let go, so it may still be holding resistance. Try Forget again.`;
}

/**
 * What a rider is told when a device is gone from this app and the browser
 * refused to give up its permission — #659's review. Without it the row says
 * *Not paired* while the browser still lists the device as allowed.
 *
 * ⚠️ **Web Bluetooth only** (#718's review): it is chosen for a refusal that
 * is about a grant, and the Capacitor transport's refusals say `link` —
 * {@link forgottenButMayStillBeConnected} is the shell's. The shell has no
 * browser the rider sees and no site settings.
 */
function forgottenButStillListed(name: string): string {
  return `${name} is forgotten here, but your browser still lists it. To remove it there too, remove it in this site's settings.`;
}

/**
 * What a rider is told when *Forget* removed a device and the browser did not
 * say, within the transport's bound, whether it gave up its permission — #716.
 * "May", because nothing here knows: the browser may yet finish, or may never.
 *
 * ⚠️ **Web Bluetooth only**, for {@link forgottenButStillListed}'s reason.
 */
function forgottenButMayStillBeListed(name: string): string {
  return `${name} is forgotten here. Your browser did not confirm it, so it may still list it. If it does, remove it in this site's settings.`;
}

/**
 * What a rider is told when *Forget* removed a device and Bluetooth did not
 * confirm it let go of the LINK — the Android shell's half of the two
 * sentences above (#718's review). The Capacitor plugin holds no permission
 * this program could give back; what its forget stops is the notifications
 * and the connection, so what is unknown when it refuses or runs out of time
 * is whether the device is still connected. Turning Bluetooth off and on drops
 * every link the phone holds, which is the one thing a rider can do about it.
 * One sentence for a refusal and a time-out: "did not confirm" is true of both.
 */
function forgottenButMayStillBeConnected(name: string): string {
  return `${name} is forgotten here, but Bluetooth did not confirm it let go, so it may still be connected. If it still appears connected, turn Bluetooth off and on.`;
}

/**
 * The half of the two sentences below that says why, and what to do — #718's
 * reviews. ⚠️ **"A trainer's connection", not "this trainer's"**: the wait is
 * global (@see CONTROL_WAITS_FOR_FORGET), so when the late forget belongs to a
 * different trainer the sentence is over-cautious, and it has to stay true
 * then. ⚠️ **No "in a minute"**: if the stack's call never lands — a Web
 * Bluetooth `forget()` that never answers, a plugin whose teardown or
 * disconnect hangs — the wait lasts the session, and a promised minute would
 * be false after the first one. Reloading the page, or closing the app and
 * opening it again, starts a session with no forget in progress; that is the
 * wording `forgottenButStillListening` already uses, and it is true on both
 * transports.
 */
const STILL_FORGETTING =
  "Bluetooth is still finishing forgetting a trainer, and could drop a trainer's connection when it does. Try again in a moment. If this does not clear, reload the page, or close the app and open it again.";

/**
 * What a rider is told when they ask for trainer control while a trainer's
 * forget is in progress, or ran out of time and is still running — #718's
 * review, and since #721 the whole of the forget rather than only its late
 * half. When that
 * call lands it drops the link of whatever pairing of the device is current
 * then (it revokes the grant on Web Bluetooth, and disconnects the plugin id
 * in the Android shell), and a trainer that loses its link while holding a
 * target cannot be sent the Stop that lets it go. So control waits.
 *
 * "A trainer", not a name: on Web Bluetooth a device chosen again after its
 * grant is withdrawn may come back under a new id, so nothing here can say
 * whether the trainer being forgotten is this one. Cleared by itself when the
 * call lands, either way — and never on a timer: a call that never lands holds
 * control back for the rest of the session, which is the safe way to fail
 * (#718's second review), and the sentence says what ends it.
 */
export const CONTROL_WAITS_FOR_FORGET = `Control was not asked for: ${STILL_FORGETTING}`;

/**
 * What a rider is told when they set an ERG target, or start a workout, on a
 * trainer that holds control this program never asked for while a trainer's
 * forget is in progress or still running late — #718's second review, #721.
 * Also the reason a running workout's or a hand-set target's write is refused
 * in that state, which is how the workout's own fault line says it (see
 * `workout/session.ts` §`faultText`). The machine can come
 * to hold control without {@link RideController.requestTrainerControl}: on a
 * `0xFF` Control Permission Lost, `createTrainerControl` sends its own Request
 * Control (`reacquireControl`, on by default), whether or not it ever held
 * control. @see askedForByTheRider
 */
export const TARGET_WAITS_FOR_FORGET = `Nothing was sent to the trainer: ${STILL_FORGETTING}`;

/**
 * Why a game ride's gradient is refused in the same state. Thrown as a
 * {@link TargetHeldBack}, which is what `game/gradient.ts` §`faultText`
 * recognises — by class, not by these words (#724) — before wording it for
 * the road. So this sentence is for a log, and rewording it changes nothing a
 * rider reads.
 */
const GRADIENT_WAITS_FOR_FORGET = 'a trainer is still being forgotten';

/**
 * What a rider is told when a forget that ran out of time finally lands while
 * the same device is paired again — #717.
 *
 * ⚠️ **The decision, recorded here: TELL, not wait.** A forget that lands after
 * #716's bound withdraws the grant (Web Bluetooth) or drops the link (the
 * Android shell) of whatever pairing of the device is current then, so the
 * pairing made after the bound reads *disconnected* and does not come back by
 * itself. #717 offered two answers: make re-pairing wait for the late call, or
 * say so. Waiting is #716's unpairable hang again — a call that never lands
 * would hold the device for the session — and a bound on the wait only moves
 * the same late landing to later. So pairing stays free at the bound (#716),
 * and the rider is told, when the call lands, what it may have done and the
 * one thing that mends it. ⚠️ **"Can", not "did"**: the sentence is said when
 * the call lands, before the link's own event, and a stack may land a forget
 * without dropping a link it no longer tracks — so it claims nothing it cannot
 * see, and "If … reads disconnected" is how the rider checks.
 *
 * Matched by id, or by name for a device listed after the forget began —
 * #722's review; `lateForget` records why not by name alone, and why not by
 * role as well.
 *
 * The trainer half of #717 is moot since #721: a trainer paired again while a
 * forget of a trainer is in progress or late is asked for nothing and sent no
 * setpoint (@see holdsTrainerControlBack), so the link it loses when the call
 * lands carries no resistance of this app's.
 */
export function pairedAgainBeforeForgetLanded(name: string): string {
  return `${name} was paired again before Bluetooth finished forgetting it, and finishing can drop that connection. If ${name} reads disconnected, forget it and pair it again.`;
}

/**
 * What a rider is told when *Forget* removed a device but one of this app's
 * subscriptions to it would not let go — #706. The device is gone from the
 * list and from the transport either way; the sentence is so the rider is not
 * left with a reading that seems to come from nowhere, and knows what clears it.
 * "Close the app and open it again" because the Android shell has no reload
 * control — the wording `camera/usePairingScan.ts` already uses.
 */
function forgottenButStillListening(name: string): string {
  return `${name} is forgotten, but this app could not stop listening to it cleanly. If its readings still appear, reload the page, or close the app and open it again.`;
}

/**
 * What `wire` throws when the entry it is wiring has left the sensor list —
 * #713: Forget was pressed, or the controller disposed, while the pairing was
 * still in progress. `attach` ends such a pairing quietly, and tells it apart
 * by the list rather than by this class, so a connect that FAILED because the
 * device had just been forgotten ends the same way.
 */
class PairingAbandoned extends Error {
  constructor() {
    super('the pairing was abandoned');
  }
}

/**
 * Why a game ride's gradient is refused while its trainer is being let go.
 * Thrown as a {@link TargetHeldBack} since #728 — the app held it back, and
 * the machine refused nothing — so, like {@link GRADIENT_WAITS_FOR_FORGET},
 * this sentence is for a log and the rider reads `game/gradient.ts`'s.
 */
const TRAINER_BEING_FORGOTTEN = 'the trainer is being forgotten';

/**
 * Why a game's gradient is refused once the controller has let go (#695).
 * A {@link TargetHeldBack} since #728, for the same reason as the one above.
 */
const RIDE_CONTROLLER_DISPOSED = 'the ride controller was disposed and writes nothing again';

/**
 * Why a game's gradient is refused once its trainer has been detached — #732.
 * The client the handle wrote through is closed, so the trainer is not
 * connected to this app any more; whether it was let go is `unpair`'s to say,
 * and #729 took that claim out of every sentence here.
 */
const TRAINER_DETACHED = 'the trainer is no longer connected to this app';

/**
 * Why a game's gradient is refused while a workout runs — #4282. The workout
 * owns the control point (@see RideController.simulationControl), and that was
 * checked only when the handle was handed out; a handle taken before a workout
 * began reached the trainer through routing alone.
 */
const WORKOUT_OWNS_THE_TRAINER = 'a workout is driving the trainer';

/**
 * Why a game's gradient is refused on control that was granted for an owed
 * Stop — #4551. For a log: `game/gradient.ts` §`faultText` words the code.
 */
const CONTROL_NOT_ASKED_FOR = 'the rider has not asked for control of the trainer';

/**
 * How many times one ride lets the control client take control back by itself
 * on a `0xFF` Control Permission Lost — #4282.
 *
 * ⚠️ Unbounded, a second app on the trainer's other Bluetooth channel and this
 * one took the machine from each other on every write: each `0xFF` was answered
 * with a Request Control, and the game's next gradient followed it. Two covers
 * a momentary grab by a companion app; after that the loss stays a loss, the
 * screen says so, and taking the machine back is the rider's press
 * ({@link RideController.requestTrainerControl}).
 */
const MAX_AUTOMATIC_REACQUISITIONS_PER_RIDE = 2;

/**
 * How long a release's ease waits for the machine's answer before its Stop
 * goes anyway — @see beginRelease. The procedure timeout is five seconds, and
 * a Stop queued behind an ease the machine does not answer would otherwise
 * wait all of it with the last setpoint still applied.
 */
export const RELEASE_EASE_ANSWER_SECONDS: Seconds = seconds(1);

/**
 * The longest a release walks up from a descent before it stops walking and
 * sends its flat road and its Stop — @see beginRelease. From the steepest
 * grade this app sends, 25 % down, the walk is 13 writes a second apart, so
 * this is reached only when the page's clock is hardly running.
 */
const RELEASE_WALK_LIMIT_SECONDS = 20;

/**
 * The least time between two steps of that walk: one write a second, less the
 * jitter of a one-second browser interval. Held to the whole second, a tick a
 * few milliseconds early would wait for the next one and the walk would take
 * twice as long. The size of a step is bounded by the time that really passed,
 * whatever this is.
 */
const RELEASE_STEP_SECONDS = 0.9 * SIMULATION_SETPOINT_INTERVAL_SECONDS;

/**
 * Why a write that waited for a release's walk is not made: the trainer was
 * let go again before its turn came. For a log; `held-back.ts` words the hold.
 */
const LET_GO_BEFORE_ITS_TURN = 'the trainer was let go before this could be sent';

/**
 * What a finished ride needs to become an activity — #14's fourth criterion,
 * and the "store it" in `CLAUDE.md` §1's description of the milestone.
 *
 * ⚠️ **Grouped rather than three loose options**, so that supplying a store
 * without a way to mint an id is not expressible. A controller half-configured
 * for saving would stop a ride, fail to save it, and have nothing to say.
 *
 * Optional as a whole because the accessibility suite renders this screen on a
 * machine with no IndexedDB worth the name — the same shape every other port
 * here has. A controller without it records and checkpoints exactly as before,
 * and `RideSaveState` is `unavailable` rather than pretending.
 */
export interface RideSavePort {
  readonly store: RideSaveStore;
  /** Generated by the caller, for `newSessionId`'s reason. */
  readonly newActivityId: () => ActivityId;
  /** The same, for each lap of a course the ride completed — #1312. */
  readonly newLapId: () => LapId;
  /** The IANA zone the ride was ridden in. Stored, never inferred later. */
  readonly timeZone: string;
  /**
   * The rider as the heart-rate calorie estimate needs them, read from the
   * athlete row as the ride is saved — #2433, `athlete/calorie-inputs.ts`
   * §`calorieRiderFor`. Read at save, not at start-up, so the inputs a rider
   * set in Settings during the ride are the ones the ride is frozen with.
   * Absent, or a read that fails, and a ride with power still gets its figure.
   */
  readonly calorieRider?: ((startedAt: UnixSeconds) => Promise<CalorieRider>) | undefined;
}

/** A threshold test's estimate still offered to the rider. @see RideSnapshot.thresholdOffer */
export interface OpenThresholdOffer {
  /** The saved ride the test was ridden on. */
  readonly activityId: ActivityId;
  readonly offer: TestRideEstimate;
  /** The rider set or kept their threshold. */
  readonly answered: boolean;
}

/** Where a finished ride got to. */
export type RideSaveState =
  /** Nothing has been stopped yet, or this build cannot save. */
  | 'unavailable'
  | 'saving'
  | 'saved'
  /** Stopped with no samples. Not a failure — see `finish.ts`. */
  | 'empty'
  | 'failed'
  /**
   * #2349: the rider ended the ride with *Discard ride*, confirmed it, and its
   * recording was deleted from this device. Nothing was saved. With
   * {@link RideSnapshot.leftover} set the delete did not go through and the
   * recording is still on the device, offered back like any other.
   */
  | 'discarded';

export interface RideControllerOptions {
  readonly transport: SensorTransport;
  readonly store: RecordingCheckpointStore;
  readonly athleteId: AthleteId;
  /** @see RideSavePort */
  readonly rideSave?: RideSavePort | undefined;
  /** Generated by the caller, so two tabs cannot collide. See `RecorderOptions`. */
  readonly newSessionId: () => RecordingSessionId;
  readonly now: () => UnixSeconds;
  /**
   * The page whose visibility says the app was paused — D3, #3835. While it
   * is hidden (the screen off, the app in the background, the Android shell
   * stopped: Capacitor's WebView follows its activity with `visibilitychange`,
   * `net/foreground-port.ts`) a threshold test's missing seconds are the
   * app's pause, never the sensor's. `main.tsx` hands in `document`.
   *
   * ⚠️ An optional option, as `presence` is: dropping it in `main.tsx` is
   * green in `check:wiring`. Without it a pause is still seen as a gap between
   * the ride's ticks ({@link WORKOUT_TICK_GAP_SECONDS}), but a hidden page
   * that kept ticking is not.
   */
  readonly page?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  /** Omitted, no trainer is controllable and the screen says so. */
  readonly openTrainer?: OpenTrainer | undefined;
  /** @see METRIC_STALE_AFTER_SECONDS */
  readonly staleAfterSeconds?: number;
  /**
   * Whether anybody is on the bike, from the camera — #390.
   *
   * ⚠️ **Advisory, and only to the recorder's own auto-pause.** It is handed to
   * every recorder this controller builds or recovers, where
   * `recording/channels.ts` §`presenceAwareMovement` folds it into the
   * movement predicate. This controller does not pause on it: {@link
   * RideController.pause} stays the rider's press, and the engine's automatic
   * pause stays the only other way a ride stops accumulating.
   *
   * Omitted — no camera on this platform — and every ride is exactly what it
   * was before #390.
   *
   * ⚠️ **It can ease a trainer, and #515 said it could not** (#516). The
   * engine's automatic pause is a pause like any other to {@link tick}: the
   * phase follows it, and a running workout is paused with it, which writes
   * the machine's own Supported Power Range minimum through the ERG writer —
   * `workout/session.ts` §`pause`, #441's ease. So `absent` reaches the
   * trainer as ONE Set Target Power at the floor. That direction is allowed
   * because it is the one a rider who has walked away needs and the one #441
   * already chose for every pause: less resistance, never a Stop, never a
   * Reset, never a request for control. Nothing here raises a target or takes
   * control on the camera's answer — `presence` can only withhold movement
   * (`channels.ts` §`presenceAwareMovement`), so it can cause a pause and
   * never a resume, and the resume that follows a rider's return is the
   * engine's own movement rule putting the WORKOUT's own target back.
   * `controller.test.ts` §"#516" pins what each answer writes, as octets.
   */
  readonly presence?: RiderPresencePort | undefined;
  /**
   * Re-plans during the ride — #1244, ADR 0048. The rider's instance, their
   * typed goals and their saved workouts, behind one port. Absent, a workout
   * started with re-plans switched on rides its loaded plan and asks nothing.
   */
  readonly replan?: ReplanPort | undefined;
  /**
   * Keep the process alive while a ride is active — #524. The Android
   * foreground service; absent in a browser. @see keep-alive-port.ts
   *
   * ⚠️ An optional option, which `check:wiring` (§Limits) cannot see
   * supplied — so the shell's controller is built by
   * `shell-ride-controller.ts`, which always supplies it and is watched.
   */
  readonly keepAlive?: RideKeepAlivePort | undefined;
  /**
   * Whether the keep-alive's notification may be shown, and asking — #526.
   * Android only, beside {@link keepAlive}; asked about only when that is
   * present, because it is that service's notification. @see
   * notification-permission-port.ts and §`askAboutTheNotification`.
   *
   * ⚠️ An optional option, supplied beside {@link keepAlive} by
   * `shell-ride-controller.ts` for the same reason.
   */
  readonly notificationPermission?: RideNotificationPermissionPort | undefined;
  /**
   * The last ERG target each trainer acknowledged, kept on the device with
   * its time so a page reload does not forget it — #1305. @see
   * trainer-target-memory.ts and §`workoutsViewOfTheTarget`.
   *
   * ⚠️ An optional option, as {@link presence} is: dropping it from
   * `main.tsx` is green in `check:wiring`. Absent, the controller remembers
   * only while the page lives, which is what it did before.
   */
  readonly trainerTargets?: TrainerTargetMemory | undefined;
  /**
   * The sensors this phone remembers — #2669, the Android shell's only
   * (`ride/remembered-sensors.ts`). With it, and a transport that can
   * reconnect with no gesture (`traits.canReconnectWithoutUserGesture`), a
   * sensor that paired is remembered, a forgotten one is let go of here too,
   * {@link RideController.restoreRemembered} reconnects them when the app
   * opens, and a link that drops is reconnected on
   * {@link RECONNECT_BACKOFF_SECONDS}.
   *
   * ⚠️ Supplied by `ride/shell-ride-controller.ts`, which REQUIRES it, so a
   * `main.tsx` that stopped passing it is a type error rather than a green
   * `check:wiring`. A browser passes none, and nothing it does changes.
   */
  readonly remembered?: RememberedSensors | undefined;
}

/**
 * How long the controller waits before each try at a dropped or remembered
 * sensor — #2669's "back off between tries". The first is at once on the
 * app's opening and two seconds after a drop; the last is repeated for as
 * long as the sensor stays listed, so a sensor switched off is tried every
 * thirty seconds until it is switched on or forgotten.
 *
 * ⚠️ **A pick, not a measurement.** A sensor that dropped for a moment is back
 * on the first or second try; one that was switched off costs a connect
 * attempt every half-minute, which on Android is a page-scan the radio makes
 * anyway for the rider's other devices.
 */
export const RECONNECT_BACKOFF_SECONDS: readonly number[] = [2, 4, 8, 16, 30];

/**
 * The wait before try number `attempt` (counting from zero). The steering
 * controller's reconnect uses it too (#2672), so both say *Reconnecting…* on
 * the same rhythm.
 */
export function backoffSeconds(attempt: number): number {
  return (
    RECONNECT_BACKOFF_SECONDS[Math.min(attempt, RECONNECT_BACKOFF_SECONDS.length - 1)] ??
    RECONNECT_BACKOFF_SECONDS[0] ??
    0
  );
}

/** What {@link RideController.simulationControl} hands the game. */
export interface GradientControl extends Pick<TrainerControl, 'setSimulationParameters' | 'letGo'> {
  /**
   * The grade a ride's first gradient is walked from: flat, or the descent the
   * trainer may still be holding: from before control or the link was lost, or
   * because it refused or never answered the write that was to end it.
   * `undefined` while a release is still walking up from one, when nothing is to
   * be written yet. Read before the first write, and again if that one failed.
   */
  startsFrom(): GradePercent | undefined;
}

export interface RideController {
  /** Stable between changes, so `useSyncExternalStore` does not loop. */
  getSnapshot(): RideSnapshot;
  subscribe(listener: () => void): Unsubscribe;
  /**
   * How long the ride being recorded has spent in each power zone of
   * `threshold` — #2077's time-in-zone bar. `@onyourleft/domain`
   * §`timeInZones` over the recorder's own power channel, the function and
   * the samples the Analysis screen's zone chart reads a saved ride by.
   * `undefined` with no recorder. The same object until the recording moves
   * on or the threshold changes, as `useSyncExternalStore` requires.
   */
  powerZoneTime(threshold: Watts): TimeInZones | undefined;

  /**
   * Pair one device. **Must be called from a user gesture** — one per device.
   *
   * Never throws: a cancelled chooser is the ordinary outcome of pressing the
   * button and changing your mind, and it lands in
   * {@link RideSnapshot.pairingError} with everything else.
   *
   * A device chosen while its *Forget* is still in progress is refused with a
   * sentence rather than attached, because that forget would revoke it (#712),
   * and the transport record its chooser made is forgotten too, once every
   * forget of that device already in progress is done (#714's review) — so a
   * refused Pair resolves only then.
   *
   * `chooser` `'list'` is the Devices screen's *Can't find your sensor?*
   * (#3604): the platform's own list of scanned devices, where its preferred
   * chooser is Apple's accessory sheet (off since #5031, ADR 0120). Absent, the
   * preferred one.
   */
  pair(role: PairingRole, chooser?: 'list'): Promise<void>;
  /**
   * Forget a paired device — the Devices screen's *Forget* (#659). Recording
   * continues; its channels go unpaired. The transport's `forget`, so the
   * device has to be chosen again to come back.
   *
   * ⚠️ **A trainer this app controls is let go FIRST**, through the one
   * release (#372): a running workout is ended, not paused, and a hand-set
   * target or a game ride's gradient is released with an FTMS Stop. If that
   * Stop does not land and control is still held, the trainer is NOT
   * forgotten and {@link RideSnapshot.pairingError} says why — forgetting it
   * then would leave the machine holding resistance with nothing in this app
   * able to reach it again. Never throws.
   */
  unpair(id: DeviceId): Promise<void>;
  /**
   * Reconnect the sensors this phone remembers, with no chooser — #2669,
   * what the Android shell does as the app opens. Each is listed at once,
   * *Reconnecting…*, and tried on {@link RECONNECT_BACKOFF_SECONDS} until it
   * connects or the rider forgets it. No more are listed than the transport's
   * `maxConcurrentConnections`.
   *
   * Does nothing without {@link RideControllerOptions.remembered}, or on a
   * transport that cannot reconnect with no gesture. ⚠️ A trainer reconnected
   * here is asked for nothing: no control, no target. Never throws.
   */
  restoreRemembered(): Promise<void>;

  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  /**
   * Whether the ride is paused by the rider's own {@link pause}, and not by
   * the engine's automatic pause — #3621. An automatic pause, a recovered
   * ride's included, ends when the rider moves; the rider's own ends only at
   * {@link resume}, so a screen that stands still for a pause says so for
   * this one. `false` with nothing paused.
   */
  pausedByRider(): boolean;
  /**
   * First press of Stop, or of the game's *End ride*: opens the end-of-ride
   * question (#2349) — *Save ride*, *Discard ride* or *Keep riding*. Changes
   * nothing else: the ride records on and the trainer is sent nothing.
   */
  armStop(): void;
  /** *Keep riding*: closes the question, the discard step too. Changes nothing else. */
  cancelStop(): void;
  /**
   * *Discard ride*, the first time — #2349. Asks once more, and changes
   * nothing else. Refused unless the question is open on a ride in progress.
   */
  armDiscard(): void;
  /**
   * *Discard ride*, confirmed — #2349. Ends the ride exactly as
   * {@link confirmStop} does up to the save — the workout ended, the trainer
   * released through the same `stopTrainer`, the recording stopped — and then
   * deletes its recording from this device instead of saving it.
   *
   * ⚠️ **Refused unless {@link armDiscard} happened**, for {@link confirmStop}'s
   * reason: a single press can never lose the device copy.
   *
   * @returns whether the recording is gone. `false` when it was refused, or
   * when the delete did not go through — then the ride is still on this device
   * ({@link RideSnapshot.leftover}) and is offered back, never lost silently.
   */
  confirmDiscard(): Promise<boolean>;
  /** #1432: turn the touch lock on. Refused unless a ride is in progress. */
  lockTouch(): void;
  /**
   * #1432: turn it off. The deliberate release is the screen's
   * (`design/TouchLockButton.tsx`).
   */
  unlockTouch(): void;
  /**
   * *Save ride* — the second press. Stops the recording, checkpoints it and
   * saves it to the rider's activities (`recording/finish.ts`).
   */
  confirmStop(): Promise<void>;
  /**
   * A trainer-game ride ended while this recording was running, and this is
   * how its race against the rider's own best ended — #1042.
   *
   * ⚠️ **The LATCHED answer, from `game/ghost-outcome.ts`, never a reading of
   * the live gap**, and `undefined` for a game ride with no ghost or one not
   * settled. The last SETTLED answer is kept for the recording in progress
   * — an `undefined` never clears one (#1049's review) — and stated on the
   * result card when it is saved. Ignored unless a
   * ride is recording or paused: a game ride with no recording under it is
   * saved nowhere, so there is nothing to attach it to. Decides no write;
   * closes the game ride {@link noteGameRideBegan} opened, whatever the phase
   * (#4317).
   *
   * `drafted` (#2425, ADR 0066 D-5.1): that attempt was ridden in the pacer's
   * or the ghost's draft, latched by the game with the outcome; kept beside
   * the outcome it came with, and with it only.
   */
  noteGameRideEnded(outcome: GhostOutcome | undefined, drafted?: boolean): void;
  /**
   * A game ride has begun — #4317: `GameView` §`begin` calls it once per ride
   * it puts on the stage, and §`teardown`'s {@link noteGameRideEnded} closes
   * it. While one is open a trainer that comes back is not sent the Stop an
   * earlier ride owes (§`wire`): paying it asks the machine for control, and
   * the grant would outlast the Stop, so the game's gradient handle would read
   * as ready and write to a trainer the rider never asked for (rule 2 at the
   * top of the file). A payment already asking when this is called completes,
   * and its grant is kept from the game instead (#4551,
   * {@link TrainerSnapshot.controlNotAskedFor}). Writes nothing.
   */
  noteGameRideBegan(): void;
  /**
   * The game stepped a solo ride with a draft to give — #2451, ADR 0066 D-5.3:
   * its in-draft state and the metres behind it (`GameState.soloDraft`), on
   * every frame. Kept for the recording in progress, so the saved ride says
   * whether it was drafted and when (`solo-draft-record.ts`); ignored for a
   * ride that is not recording, beyond what the next reading is counted from.
   * Decides no write to the trainer.
   */
  noteSoloDraft(reading: SoloDraftReading): void;
  /**
   * The AI pacer logged one ask — #2712, ADR 0072 D-5: kept for the
   * recording in progress, so the saved ride carries the pacer's decision
   * log (`RideFacts.pacerModel`). A record whose `ride.gameRide` is not the
   * last one kept begins a new game ride's log, which replaces it (#2727): a
   * recording keeps its LAST directed game ride's log. Ignored unless a ride is recording or
   * paused. A closed-list record and no text. Decides no write to the trainer.
   *
   * `ride` (#2712's review) is what the log replays with beside it: the
   * pacer's W/kg, the route, the position and the wind. Where the game ride
   * began on the recording's clock is the controller's own, worked out from
   * the first record it keeps: its seconds ridden at arrival are the
   * frame's, so the recording's clock less those is the ride's start.
   */
  notePacerDecision(record: PacerDecisionRecord, ride: PacerRideFacts): void;
  /**
   * Where the rider is on an open-world ride's street — #3059, the owner's
   * ruling of 2026-11-22 that an open-world ride saves its track. Recorded as
   * the `latitude` and `longitude` channels on every frame, the recording
   * keeping the last in each of its slots, and only while a ride is
   * recording: the saved ride
   * then has a position like any recorded track, private by default
   * (`putActivity`, ADR 0004) and trimmed by the rider's zones wherever it is
   * shared (`detail/load.ts` §`loadSharedTrack`). Paused, idle or stopped, it
   * is ignored. Decides no write to the trainer.
   */
  notePosition(position: GeographicPosition): void;
  /**
   * A game ride in a room is starting — #785, the owner's ruling of
   * 2026-10-14: *"a ride in a room always records"*. Makes sure a recording
   * is under it: a recording or paused ride carries on (a paused one stays
   * paused until the rider resumes it, #516), an idle controller starts one, and a stopped ride whose save is
   * done is put away and a new one started. Answers whether a recording is
   * now running. ⚠️ Writes nothing to the trainer: recording is not
   * resistance.
   */
  recordForRoom(): Promise<boolean>;
  /**
   * A game ride in a private race ended, and this is what its room said of
   * the race — #785. Kept by the RECORDER (`Recorder.noteRoomRace`), beside
   * any race before it in this recording, so it goes out on the recording's
   * checkpoint and a ride recovered after the app closed before *Stop* is
   * saved with it (#1360's review, B2, N3); saved as `RideFacts.races`. With
   * no ride in progress it is saved with nothing, for
   * {@link noteGameRideEnded}'s reason.
   */
  noteRoomRace(race: RoomRaceFact): void;
  /**
   * A game ride's race with AI bots ended — #2710, ADR 0071 D-4.4: its seed,
   * version, log and the rider's input, kept by the RECORDER
   * (`Recorder.noteLapRace`) and saved as `RideFacts.lapRaces`. With no ride
   * in progress it is saved with nothing, for {@link noteRoomRace}'s reason.
   */
  noteLapRace(race: LapRaceModelRecord): void;
  /**
   * The game is riding the open world — #3088, the owner's ruling of
   * 2026-11-25: told on every frame of an open-world ride. Marks the
   * recording in progress (`Recorder.noteOpenWorld`), so the saved ride
   * carries `RideFacts.openWorld` and is matched against no segment. Ignored
   * unless a ride is recording or paused. Decides no write to the trainer.
   */
  noteOpenWorld(): void;
  /**
   * The game stepped a group ride, and this is what the ride keeps of it —
   * #3303, ADR 0101: the newest replaces the last, and the saved ride carries
   * it as `RideFacts.groupRide`. Ignored unless a ride is recording or paused.
   * Decides no write to the trainer.
   */
  noteGroupRide(fact: GroupRideFact): void;
  /**
   * The game is riding this route — #4351, ADR 0112 D-8.2: a saved route's
   * id, or a built-in circuit's, level's or preset's. Told on every frame of
   * a game ride on one, so a recording started part-way through the ride is
   * linked too; the newest replaces the last, and the saved ride carries it as
   * `ActivityRecord.routeId`, where `listRouteAttempts` finds it. Ignored
   * unless a ride is recording or paused. Decides no write to the trainer.
   */
  noteRoute(route: RouteId): void;
  /**
   * The game stepped a ride in a room that drafts — #4591, the owner's ruling
   * of 2026-12-20: the draft strength the rider is being ridden at, in whole
   * percent, told on every frame. The lowest and the highest told while a
   * ride is recording are kept, and the saved ride carries them as
   * `RideFacts.draftStrength` (`room-draft-record.ts`). Ignored unless a ride
   * is recording. Decides no write to the trainer.
   */
  noteRoomDraftStrength(percent: number): void;
  /**
   * A game ride on a course left the line, crossed it, or ended part-way
   * round — #1312. The laps of a course belong to the RECORDING: each is
   * marked here on the recorder's own clock, kept by the recorder (and so in
   * its checkpoint, for a ride recovered after a crash), and written with the
   * ride when it is saved — its averages worked out then, from the samples
   * the save writes (`recording/laps.ts`). What is answered here is the same
   * lap worked out as its line is crossed, for the HUD.
   *
   * Answers every lap of this recording so far, the one that just ended last,
   * when this call ended one — and `undefined` otherwise: a `started`, or a
   * line crossed with nothing recording under it (a game ride with no
   * recording is saved nowhere, so it has no laps to state).
   */
  noteCourseLine(event: CourseLineEvent): readonly LapFigures[] | undefined;
  /**
   * The ride screen's *Lap*, on a ride with no course under it — #1318. Ends
   * the lap in progress here, on the recorder's own clock, and begins the
   * next. The first lap began when the recording did, or where the last
   * course under it ended. The lap is kept by the recorder with the course
   * laps, in one list (`recording/laps.ts`), and written with the ride; its
   * distance and climb are the recording's own (`laps.ts` §`recordedStretch`).
   *
   * ⚠️ **No lap while a course is under the ride** — the owner's ruling on
   * #1318: then the laps are the course's. A lap taken by hand is in progress
   * when a game ride on a course begins: it ends there, as if *Lap* had been
   * pressed, and the course's laps follow it. When that game ride ends, the
   * next lap taken by hand begins there.
   *
   * ⚠️ **Once *Lap* has been pressed, *Stop* ends the last lap**, so the
   * laps of the ride cover it from the first lap's start to its end. A ride
   * on which *Lap* was never pressed has no laps: one lap the length of the
   * ride is the ride said twice.
   *
   * Answers whether a lap was taken: not with nothing recording, with a
   * course under the ride, or a second press in the same instant (a lap of
   * no time at all is a double tap, not a lap).
   */
  markLap(): boolean;
  /**
   * *Done* on the result card — #1042. The card is put away for good: the
   * snapshot's `savedRide` is cleared, so no screen mounted later shows it
   * again. Nothing else changes; the ride is saved and stays stopped.
   */
  dismissResult(): void;
  /**
   * The result card has announced the saved ride — #1042. Recorded here, above
   * the router, so a card mounted again does not announce it again.
   */
  noteResultAnnounced(): void;
  /**
   * The rider answered the threshold estimate offered for `activityId` — set
   * it, or kept theirs (the owner's ruling of 2026-12-02 on #3626). Above the
   * router, as {@link noteResultAnnounced} is, so a screen mounted again
   * neither asks again nor holds a saved ride back for an answered offer.
   * @see RideSnapshot.thresholdOffer
   */
  noteThresholdOfferAnswered(activityId: ActivityId): void;
  /**
   * Put a stopped ride away and return to `idle`, ready to record another —
   * #548. Refused (`false`) unless {@link canStartNewRide} holds.
   *
   * The next {@link start} builds a new recorder with a new session id and a
   * fresh clock. **Paired sensors and trainer control are kept**: the rider is
   * still on the same bike. Nothing is written to the trainer here — the ride
   * that stopped already released it through the one release (#372), and
   * starting a new ride is not a reason to touch resistance.
   */
  startNewRide(): Promise<boolean>;

  /**
   * Ride a saved workout against the paired trainer (#14).
   *
   * ⚠️ **Requires control to have been granted already**, and asks for none.
   * The rider's press on a workout's *Ride* is {@link rideWorkout}, which asks
   * for control and then calls this — #3616, the owner's ruling of 2026-12-01.
   * Nothing else may come here without control: a workout that took control
   * on its own, with no press, would be the screen deciding to apply
   * resistance to somebody, which the note at the top of this file rules out
   * for the manual setpoint and rules out here for the same reason.
   *
   * @returns whether the workout started. `false` when there is no controllable
   * trainer, control has not been granted, or `choices.startAt` is not inside
   * the plan; the screen says which.
   */
  startWorkout(
    workout: WorkoutRecord,
    thresholdPower: Watts,
    heartRateHold?: HeartRateHoldContext,
    choices?: WorkoutChoices,
  ): boolean;

  /**
   * **The rider's press on a workout's *Ride*** — #3616, the owner's rulings
   * of 2026-12-01. One press does three things, in this order, and stops at
   * the first that fails:
   *
   * 1. Asks the trainer for control, through {@link requestTrainerControl}
   *    and its holds, when control is not held. Pressing *Ride* beside a
   *    sentence saying the trainer will follow the workout's power is the
   *    rider asking for resistance, as the game's *Ride* has been since #503
   *    (`game/trainer-port.ts` §"Who asks for control"). A refusal starts
   *    nothing and writes no target; the refusal is the snapshot's
   *    `trainer.refusal`, as it is for the Ride screen's own button.
   * 2. Starts the recording when the ride is not recording yet, so the
   *    workout's clock and the recording's begin together. A **stopped**
   *    ride is put away first through {@link startNewRide}, so its saved
   *    banner and result card go and a new recording starts; where
   *    {@link canStartNewRide} refuses — a save failed or still going — the
   *    press does nothing at all, and asks the trainer nothing.
   * 3. {@link startWorkout}, which checks control again.
   *
   * A second press while one is still answering is ignored (`false`), so a
   * double tap asks the machine once and starts one workout.
   *
   * @returns whether the workout started.
   */
  rideWorkout(
    workout: WorkoutRecord,
    thresholdPower: Watts,
    heartRateHold?: HeartRateHoldContext,
    choices?: WorkoutChoices,
  ): Promise<boolean>;

  /**
   * Whether re-plans can be offered for a workout started now: this device
   * is signed in to an instance (#1244). Read live, so a screen asks when it
   * renders the switch.
   */
  replansAvailable(): boolean;

  /**
   * Switch re-plans off for the rest of the workout in progress — #1244's
   * review, ADR 0048 D-7 (*"A per-ride switch turns re-plans off"*). From
   * this call no request leaves for that workout, a job in flight is
   * cancelled, and a move waiting for the next block is dropped. It cannot be
   * switched back on until another workout is started with the switch on.
   * It writes nothing to the trainer. A no-op with no re-plans running.
   */
  switchReplansOff(): void;

  /**
   * *Keep the plan* — #1244, ADR 0048 D-7: drop the accepted re-plan that is
   * waiting for the next block, so the plan being ridden carries on. It
   * writes nothing to the trainer. A no-op when none is waiting.
   */
  keepThePlan(): void;

  /**
   * Re-read the rides this device is still holding — #212. Call it on mount
   * and after anything that could change the list.
   */
  refreshRecoverable(): Promise<void>;
  /** Adopt an interrupted recording, paused, ready to resume. `false` if it is gone. */
  continueRecovered(id: RecordingSessionId): Promise<boolean>;
  /** Save what survived of one, through the same path a finished ride uses. */
  saveRecovered(id: RecordingSessionId): Promise<RideSaveState>;
  /** Remove one from the device. `false` leaves it on screen rather than lying. */
  discardRecovered(id: RecordingSessionId): Promise<boolean>;
  /**
   * End the workout and release the trainer. The recording is untouched —
   * since Owner decision D1 (#3833) the press under *More*, *Keep riding
   * without the workout*.
   */
  endWorkout(): void;
  /**
   * Owner decision D1 (#3833): a workout's one end action — *End workout and
   * save*, and a threshold test's *Finish and save ride* in its cool-down. One
   * press ends the workout, releases the trainer and saves the ride, by the
   * same path as *Save ride* ({@link confirmStop}): the workout, then the
   * trainer, then the recording, then the save. No question is asked: a save
   * loses nothing, and *Discard* is still the one end that asks twice.
   *
   * Refused (nothing changes) unless a workout is loaded on a ride in
   * progress. A ride with no workout keeps Stop and its question (#2349).
   */
  finishAndSave(): Promise<void>;
  /**
   * The rider's ERG switch in a running workout — #3619. Off, the trainer is
   * put on a flat road and no ERG target is written, while the workout's
   * clock, blocks and targets carry on; on again, the block's target is
   * written on the next tick. `false` when it was refused — no workout, or a
   * trainer that cannot ride a flat road ({@link RideWorkoutSnapshot.ergSwitch})
   * — and then nothing changed. Through the session, so the one writer of
   * the workout is the one that obeys it.
   */
  setWorkoutErg(on: boolean): boolean;
  /**
   * *Stop the test* in a threshold test's effort — #3677: the effort ends
   * here, the trainer is released and the cool-down starts
   * (`WorkoutSession.finishEffort`). Changes nothing outside a test's effort.
   */
  finishTestEffort(): void;
  /**
   * Ask the trainer for control — always the rider's act, from one of two
   * presses: *Ask the trainer for control* on the Ride screen, and since #503
   * *Ride* in the trainer game (`game/trainer-port.ts` §`gameTrainerPortOver`,
   * which never asks over a running workout). One path to the control point;
   * a refusal lands on {@link TrainerSnapshot.refusal} for both.
   */
  requestTrainerControl(): Promise<void>;
  /**
   * Set an ERG target by hand.
   *
   * ⚠️ **Refused while a workout is running (#542's review), and nothing is
   * written.** The workout owns the control point for the reason
   * {@link RideController.simulationControl} gives, and since #542 its player
   * writes a target once rather than every second — so a hand-set target sent
   * over the top of it used to be undone within a second by the refresh, and
   * would now stay on the machine for the rest of the block while the workout
   * reported its own target acknowledged. The screen and the trainer would
   * disagree on the channel CLAUDE.md §6 puts in the safety class. The rider
   * is told why on {@link TrainerSnapshot.refusal}: {@link MANUAL_ERG_DURING_WORKOUT}.
   */
  setTargetPower(target: Watts): Promise<void>;
  /**
   * End ERG — release the trainer (#372) through the one release: the
   * machine's floor, then an FTMS Stop. Control is kept. ⚠️ On the trainer
   * measured whatever it holds stays applied after the Stop, so since
   * 2026-12-15 that is the floor rather than the rider's target; setting a new
   * one works.
   *
   * ⚠️ **While a workout is running this ends the workout** (#542's review),
   * whose session releases the trainer through the same one release. A Stop
   * sent underneath a running workout would leave its player believing its
   * target was still on the machine, and since #542 it does not write an
   * acknowledged target again — so the workout would go on reporting a target
   * nothing was holding. Ending ERG and ending the workout are the same act
   * while the workout is what set the ERG target.
   */
  clearTargetPower(): Promise<void>;
  /**
   * The paired trainer, narrowed to the two commands the game may give it (#362).
   *
   * ⚠️ **Its `letGo` is this controller's, not the protocol client's** (#372).
   * It goes through the one release every other path uses, so a game ride that
   * ends is joined with any release already in flight, and an incomplete one is
   * reported on {@link TrainerSnapshot.releaseFault} like every other.
   *
   * ⚠️ **`undefined` says only "there is no controllable trainer".** It says
   * nothing about whether the machine offers simulation mode or has granted
   * control — those are {@link TrainerSnapshot.canSimulate} and
   * {@link TrainerSnapshot.hasControl}, and `game/trainer-port.ts`
   * §`gameTrainerFrom` is the one place all three are read together. Splitting
   * it that way is what lets every refusal branch be reached from a test with
   * no Bluetooth adapter.
   *
   * ⚠️ **Narrowed rather than returning `TrainerControl`**, for the reason
   * `workout/session.ts` narrows `WorkoutTrainer`: `requestControl()` is a
   * thing the rider does, and a method that is not on the returned type cannot
   * be called by a later edit.
   *
   * ⚠️ **`undefined` while a workout is in progress, however controllable the
   * trainer is.** There is exactly one control point on the machine and a
   * running workout already owns it: `RideSession` is mounted above the router
   * (`shell/AppShell.tsx`), so `workoutTick` keeps driving ERG targets while
   * the rider is on the game screen, and handing the game a control here made
   * two writers of one characteristic at about 1 Hz each. Worse than
   * interleaved setpoints, the game's own release was an FTMS **Stop** — after
   * which, per `packages/sensors/protocol`'s
   * `fitness-machine-control.ts`, the machine ignores setpoints until it is
   * started again — so ending a game ride silently stopped the workout's
   * trainer while the workout's clock ran on and every target reported
   * success. That is the same silent failure {@link RideController.startWorkout}
   * refuses to start into; this is the other end of it, and CLAUDE.md §6 puts
   * trainer control in the safety class.
   *
   * The rider is **told** rather than left with a flat-feeling road:
   * {@link RideSnapshot.workout} is what `game/trainer-port.ts`
   * §`gameTrainerFrom` reads to say which of its states this is.
   */
  simulationControl(): GradientControl | undefined;

  /** Advance the clock: staleness, auto-pause and the checkpoint schedule. */
  tick(now: UnixSeconds): Promise<void>;
  /**
   * {@link RideController.tick} at the controller's own clock.
   *
   * What the browser's interval calls, so the view never has to be handed a
   * second clock that could disagree with the one the recorder is stamping
   * samples with.
   */
  tickNow(): Promise<void>;
  /**
   * Something calls {@link RideController.tickNow} each second from now on;
   * returns what to call when it no longer does; gone when the last one is. A release that is walking the
   * trainer up from a descent steps on that clock alone, so without it the
   * walk is finished at once (@see beginRelease): a crash that takes the whole
   * page down stops the clock and lets the trainer go in one pass, in either
   * order.
   */
  clockStarted(): () => void;
  /**
   * Unsubscribe from everything. Does not stop or discard a recording.
   *
   * #695: a trainer this app holds is let go first, through the one release
   * (an FTMS Stop, joined with any already in flight), and a running workout
   * is ended. Returns at once. Readings stop at once and every command finds
   * no trainer from then on; the rest of each sensor is detached when that
   * release settles, whichever way it went, so the Stop reaches the wire
   * before the client is closed. Idempotent.
   */
  dispose(): void;
  /**
   * Hold the platform's keep-alive (#524's foreground service) for a joined
   * room — #782 — and return its release. The room's socket lives in this
   * process, so the screen going off must not end it any more than it may end
   * a recording's sensor links.
   *
   * ⚠️ **One service, counted.** A recording and a room each hold it; it is
   * let go only when neither does, so leaving a room mid-recording does not
   * stop the service a recording is riding on, and stopping the recording
   * does not stop the one a room is. Releasing twice is releasing once.
   */
  keepAliveForRoom(): () => void;
}

interface SensorEntry {
  readonly device: SensorDevice;
  readonly role: PairingRole;
  readonly release: Unsubscribe[];
  /**
   * The measurement subscriptions, apart from {@link release} — #695's
   * review. `dispose` drops these at once, and keeps the connection-state
   * observer and `onControlLost` until its release settles.
   */
  readonly measurements: Unsubscribe[];
  state: ConnectionState;
  trainer: TrainerConnection | undefined;
  /** What the machine offers, whether or not this app will drive it (#370). */
  controlChoice: TrainerControlChoice;
  /**
   * Which pairing this was, counting from one — #722's review. Read by
   * #717's sentence to tell a device listed AFTER a forget began from one
   * that was already listed when it did (@see lateForget).
   */
  readonly pairing: number;
  /**
   * The link is being got back with no chooser — #2669. `at` is when the next
   * try is due on the controller's clock, and `running` is a try in flight.
   * `undefined` for a link that is up, or that nothing is getting back.
   */
  retry: ReconnectTry | undefined;
}

/**
 * What a release writes immediately before its Stop — @see beginRelease in
 * `createRideController`. `floor` is the machine's floor as an ERG target,
 * with a flat road to try when the machine refuses it (`fallbackFlat`);
 * `flat` is a flat road; `over-ceiling` is an ERG ease that was wanted and
 * not written, because the floor the machine reported is above
 * {@link FLOOR_EASE_CEILING}, it takes no flat road, and no higher target is
 * confirmed on it.
 */
type ReleaseEase =
  | {
      readonly kind: 'floor';
      readonly to: Watts;
      readonly floor: Watts;
      readonly fallbackFlat: boolean;
    }
  | { readonly kind: 'flat' }
  | { readonly kind: 'over-ceiling' };

/**
 * What this app last asked a trainer to hold, by device — @see lastSetpoint
 * in `createRideController`: an ERG target at or above the machine's floor, or
 * a gradient.
 */
type LastSetpoint =
  | { readonly kind: 'erg' }
  /** The grade asked for, and when, on the controller's clock. */
  | { readonly kind: 'gradient'; readonly grade: number; readonly at: number };

/** A release walking up from a descent, before its Stop — @see beginRelease. */
interface ReleaseWalk {
  readonly client: TrainerControl;
  /** When the release was asked for, on the controller's clock. */
  begunAt: number;
  /** The grade last asked for, and when: what the next step is walked from. */
  grade: number;
  at: number;
  /** A step is on the wire, unanswered: nothing is offered behind it. */
  stepping: boolean;
  /** Stop walking, and send the release's own ease and its Stop now. */
  readonly finish: () => void;
}

/** One sensor's next try at its link — #2669. @see SensorEntry.retry */
interface ReconnectTry {
  /** How many tries have failed, counting from zero. */
  readonly attempt: number;
  /** When the try is due, on the controller's clock. */
  readonly at: number;
  /** A try is in flight, so a tick does not start a second. */
  running: boolean;
}

export function createRideController(options: RideControllerOptions): RideController {
  const { transport, store, athleteId, newSessionId, now, openTrainer } = options;
  /** #2669: only where the shell remembers AND the transport can reconnect alone. */
  const remembered = transport.traits.canReconnectWithoutUserGesture
    ? options.remembered
    : undefined;
  const staleAfterSeconds = options.staleAfterSeconds ?? METRIC_STALE_AFTER_SECONDS;
  // #390. `undefined` with no camera, which leaves every recorder exactly as it
  // was: `recorder.ts` §`RecorderOptions.presence`. Read afresh on every
  // reading, because the answer moves during a ride.
  const port = options.presence;
  const presence = port === undefined ? undefined : (): RiderPresence => port.riderPresence();

  const listeners = new Set<() => void>();
  /** The listeners whose fault has been logged, so one that always throws does not flood the log. */
  const faultReported = new WeakSet<() => void>();
  const sensors = new Map<DeviceId, SensorEntry>();
  /** How many entries {@link attach} has listed this session. @see SensorEntry.pairing */
  let pairingsMade = 0;
  const latest = new Map<MeasurementCapability, LatestReading>();
  /** The same readings, kept per device — #2045. @see PairedSensor.readings */
  const latestByDevice = new Map<DeviceId, Map<MeasurementCapability, LatestReading>>();

  let recorder: Recorder | undefined;
  let saveState: RideSaveState = 'unavailable';
  let saveError: string | undefined;
  let savedActivityId: ActivityId | undefined;
  /** @see RideSnapshot.savedRide */
  let savedRide: SavedRide | undefined;
  /** @see RideSnapshot.resultAnnounced */
  let resultAnnounced = false;
  /** @see RideSnapshot.thresholdOffer */
  let thresholdOffer: OpenThresholdOffer | undefined;
  /** The last game ride's latched outcome, for this recording. @see RideController.noteGameRideEnded */
  let gameOutcome: GhostOutcome | undefined;
  /**
   * Whether {@link gameOutcome}'s attempt was ridden in a draft — #2425. Set
   * with every settled outcome and read only beside one, so it needs no reset
   * of its own: `gameOutcome`'s is the one that matters.
   */
  let gameOutcomeDrafted = false;
  /** The draft of the ride being recorded — #2451. @see RideController.noteSoloDraft */
  let soloDraft = NO_SOLO_DRAFT;
  /** The group ride of the ride being recorded — #3303. @see RideController.noteGroupRide */
  let groupRide: GroupRideFact | undefined;
  /** The route the game rode in the ride being recorded — #4351. @see RideController.noteRoute */
  let gameRoute: RouteId | undefined;
  /** The draft strength ridden in a room on the ride being recorded — #4591. @see RideController.noteRoomDraftStrength */
  let roomDraftStrength: DraftStrengthFact | undefined;
  /** The AI pacer's log of the ride being recorded — #2712. @see RideController.notePacerDecision */
  let pacerDecisions: PacerDecisionRecord[] = [];
  /**
   * What {@link pacerDecisions} replays with beside it — #2712's review: the
   * game ride's facts, and its start on the recording's clock once known.
   */
  let pacerRide: (PacerRideFacts & { readonly startedAt: UnixSeconds | undefined }) | undefined;
  /**
   * The course laps of this recording as the HUD was told them, in order —
   * each worked out as its line was crossed. What is SAVED is the recorder's
   * `courseLaps`, worked out again from the samples the save writes.
   * @see RideController.noteCourseLine
   */
  let courseLaps: readonly LapFigures[] = [];
  /** Where the course lap in progress began, or `undefined` with none open — #1312. */
  let lapFrom: LapMark | undefined;
  /**
   * A game ride on a course is under the ride — #1318: it left the line, and
   * has not ended or finished a point-to-point course. Followed whether or
   * not anything is recording, so a recording started part-way round a lap
   * offers no *Lap*. @see RideController.markLap
   */
  let courseUnder = false;
  /**
   * Where the next lap taken by hand begins — #1318: the recording's start,
   * the last press, or where the last course under the ride ended.
   * `undefined` with nothing recording, and while a course is under it —
   * which is the ONE thing that keeps a lap from being taken then.
   */
  let manualFrom: LapMark | undefined;
  /** *Lap* was pressed on this recording, so *Stop* ends the last lap. */
  let manualLapsTaken = false;
  /** @see RideSnapshot.manualLap */
  let lastManualLap: { readonly number: number; readonly lap: LapFigures } | undefined;
  /**
   * A structured workout was ridden to its end during this recording — #947.
   * Latched when its session ends ({@link endWorkoutSession}), because the
   * workout is gone by the time the ride is saved; cleared with the game
   * outcome when a new ride starts.
   */
  let workoutFinishedInRide = false;
  /**
   * The threshold test ridden during this recording, if one was — #2307: the
   * test, and its workout, whose blocks among the ride's say where its effort
   * was. Latched when it starts, for {@link workoutFinishedInRide}'s reason,
   * and cleared with it. The latest test wins: a ride holds one result card.
   */
  let testInRide: { readonly test: ThresholdTest; readonly workout: WorkoutInProgress } | undefined;
  /**
   * D3, #3835: the stretches of this recording the app was paused for — the
   * page hidden ({@link RideControllerOptions.page}), or a gap between the
   * ride's ticks longer than {@link WORKOUT_TICK_GAP_SECONDS}. One still
   * open has no `to`. Read once, at the save, by a threshold test's estimate,
   * which says the app paused rather than blaming the sensor. Cleared with
   * {@link testInRide}.
   */
  let appPauses: { readonly from: UnixSeconds; to: UnixSeconds | undefined }[] = [];
  /** The last {@link RideController.tick} of this recording — #3835. */
  let lastRideTickAt: UnixSeconds | undefined;
  /**
   * A workout's *Ride* press is being answered — #3616: control asked for,
   * the recording starting. A second press meanwhile is ignored.
   * @see RideController.rideWorkout
   */
  let workoutPressAnswering = false;
  /**
   * Every re-plan decision made during this recording — #1244, ADR 0048 P9.
   * Collected when a workout's session ends ({@link endWorkoutSession}), for
   * {@link workoutFinishedInRide}'s reason, and cleared with it.
   */
  let replanRecords: readonly ReplanRecord[] = [];
  /**
   * When this device last sent a re-plan request, on the ride's clock (the
   * wall clock, `rideSeconds`) — kept here, above any one workout, so a
   * second workout in the same ride waits out the first one's three minutes.
   *
   * ⚠️ **NOT cleared with {@link replanRecords} when a ride stops** (#1329):
   * until then, stopping and starting a new ride started the count again, so
   * a rider could be asked about twice inside three minutes. It outlives the
   * ride for as long as this controller does; a reload of the page starts it
   * again, and the instance's own 24 an hour still bounds that.
   */
  let replanLastAskedAt: Seconds | undefined;
  /** Set when a ride saved but its checkpoint could not be removed. @see RideSnapshot.leftover */
  let leftover = false;
  let recoverable: readonly RecoverableRide[] = [];
  let unreadable: readonly RecordingSessionId[] = [];
  let phase: RidePhase = 'idle';
  let stopArmed = false;
  /** @see RideSnapshot.discardArmed */
  let discardArmed = false;
  /** @see RideSnapshot.touchLocked */
  let touchLocked = false;
  /**
   * `confirmStop` is between setting `stopped` and its save settling — #548.
   * The phase says `stopped` and `saveState` still holds the LAST ride's value
   * while the trainer is released and the final checkpoint flushed, so without
   * this a new ride pressed in that window would drop the recorder the stop
   * is still writing from. Published as {@link RideSnapshot.stopping}, so the
   * screen reads it through {@link canStartNewRide} too.
   */
  let finishing = false;
  let pairingError: string | undefined;
  let requested: Watts | undefined;
  /** Counts hand-set targets: an older *Set* does not clear a newer one's {@link requested}. */
  let requests = 0;
  let controlLost: ControlLossReason | undefined;
  let workout: WorkoutInProgress | undefined;
  let refusal: string | undefined;
  let releaseFault: string | undefined;
  /** @see TrainerSnapshot.easedOffTo */
  let easedOffTo: Watts | undefined;
  /** The last *Set* the rescue deferred, and how many it has deferred. @see TrainerSnapshot.ergHeld */
  let held: { readonly target: Watts; readonly press: number } | undefined;
  let heldPresses = 0;
  /**
   * The hand-set ERG target and its stall rescue (#567), with the control it
   * was built on — a re-paired trainer is a different control, and a writer
   * over the old one would write to nothing.
   */
  let manual: { readonly client: TrainerControl; readonly erg: ManualErg } | undefined;
  /** The release on the wire, if one is. @see releaseTrainer */
  let releasing: Promise<TrainerRelease> | undefined;
  /**
   * The walk that release is still on, if it is one from a descent: its Stop is
   * not sent yet. Always `undefined` when {@link releasing} is.
   */
  let releaseWalk: ReleaseWalk | undefined;
  /**
   * The release under way, from a walk's first step or its ease until its Stop
   * is ANSWERED, or has failed: longer than {@link releaseWalk}, which is over
   * once the Stop is sent. Nothing else is written until then (@see onceReleased),
   * because a target queued behind an unanswered Stop cannot be taken back, and
   * a release asked for meanwhile joins that Stop and sends none after it.
   */
  let unansweredRelease: Promise<TrainerRelease> | undefined;
  /** Counts releases asked for and writes waiting for one. @see onceReleased */
  let releaseTurn = 0;
  /**
   * Devices whose *Forget* is in progress — #659's review. The trainer's is
   * awaiting its release, so a second press must not start a second one, and
   * the game's gradient handle must stop writing: a gradient landing after the
   * Stop would take the machine straight back into simulation mode. Since #712
   * a device in here is also refused by {@link RideController.pair}, and a
   * failed pairing's own clean-up forget marks it here too.
   *
   * ⚠️ One promise per forget in progress, not one flag per device (#714's
   * review). A device can have two at once — `unpair` and a failed pairing's
   * clean-up, or a refused Pair's — and with a flag the first to finish
   * cleared it while the other still had the transport's record in hand, so a
   * Pair in that window was not refused. Each promise settles when its forget
   * is done, which is also what a refused Pair waits on before it forgets the
   * record its own chooser made. @see startForgetting
   */
  const forgetting = new Map<DeviceId, Set<Promise<void>>>();
  /**
   * The stack calls still running under a trainer's forget that ran out of
   * time — #718's review. While there is one, {@link RideController.requestTrainerControl}
   * asks the machine for nothing.
   *
   * ⚠️ **This is what keeps #716 from leaving resistance on.** Before #716 a
   * forget that never settled kept the device unpairable, which was safe. Now
   * the device can be paired again at the transport's bound while the stack's
   * own call is still running, and when that call lands it drops the link of
   * whatever pairing is current then — `ForgetUnconfirmedError.stillRunning`.
   * A trainer re-paired, put under control and given an ERG target in that
   * window would lose its link with the target on it, and the trainer this
   * program was measured on keeps its target through a Stop and a Reset alike
   * (docs/agents/game.md §4h) — with no link, not even a Stop can be sent. So pairing
   * goes on (#716), and control waits for the call to land, either way.
   *
   * ⚠️ **A set of calls, not a set of device ids.** On Web Bluetooth a device
   * chosen again after its grant is withdrawn may come back under a new id, so
   * an id cannot say whether the trainer being paired is the one still being
   * forgotten. Holding back EVERY trainer's control is the version that cannot
   * guess wrong, and it costs only while a stack is thirty seconds late.
   */
  const lateTrainerForgets = new Set<Promise<void>>();
  /**
   * The forgets IN PROGRESS on a device that is, or offers, a trainer — #721.
   * One promise per forget, from {@link startForgetting} to its end; a forget
   * that runs out of time is in {@link lateTrainerForgets} before it leaves
   * here, so there is no gap between the two.
   *
   * ⚠️ **Why the hold starts when the forget does, and not at #716's bound.**
   * Until #721 control was held back only once a trainer's forget had run out
   * of time, and inside the thirty seconds before that, what kept control off
   * a re-paired trainer was {@link RideController.pair} refusing the device by
   * id (#712). That holds in the Android shell, where an id is the MAC
   * address, and has not been measured on Web Bluetooth, whose id for a device
   * chosen again is the browser's to give. A set of forgets needs no id.
   *
   * ⚠️ **"No gap" is an ORDER, and a test pins it** (#722's review):
   * {@link lateForget} fills {@link lateTrainerForgets} synchronously, inside
   * the forget's `catch`, and the `finally` that calls `startForgetting`'s
   * settle — which empties this set and emits a snapshot — runs after it.
   * Deferring that `add` by even one microtask lets a listener of that
   * snapshot ask for control with nothing held back: controller.test.ts
   * §"a listener of the forget's own snapshot".
   */
  const trainerForgetsInProgress = new Set<Promise<void>>();
  /**
   * How many forgets of a trainer have BEGUN this session — #721. Read across
   * {@link RideController.requestTrainerControl}'s await, so a grant that lands
   * after a forget began is not counted as asked for before it.
   */
  let trainerForgetsBegun = 0;
  /**
   * Whether trainer control is held back — #721. True while any forget of a
   * device that is, or offers, a trainer is in progress, or ran out of time
   * and is still running.
   *
   * While it is: no Request Control is sent to any trainer — the rider's
   * ({@link RideController.requestTrainerControl}) or the control client's
   * own on a `0xFF` (`mayReacquireControl`, handed to `openTrainer`) — and no
   * setpoint goes to a client the rider did not ask for (@see
   * mustWaitForForget). ⚠️ A release is never held back: a Stop that is not
   * sent is resistance left on (docs/agents/game.md §4h, §6).
   */
  const holdsTrainerControlBack = (): boolean =>
    trainerForgetsInProgress.size > 0 || lateTrainerForgets.size > 0;
  /**
   * How many Request Controls the control client has been let send by itself
   * this ride — #4282, @see MAX_AUTOMATIC_REACQUISITIONS_PER_RIDE. Reset when a
   * ride starts ({@link beginTheRidesTrainerControl}); a rider's own press neither
   * spends it nor gives it back.
   */
  let automaticReacquisitions = 0;
  /**
   * The answer `openTrainer` is handed as `mayReacquireControl`, asked on each
   * `0xFF`. Counted only when it says yes, so a `0xFF` held back for a forget
   * (#721) spends none of the ride's allowance.
   */
  const mayReacquireControl = (): boolean => {
    if (holdsTrainerControlBack()) {
      return false;
    }
    // Taken while a release was still walking (@see endTheWalkOnALoss): the
    // Stop it owes asks for control itself, once.
    if (stopOwedTo !== undefined && releasing !== undefined) {
      return false;
    }
    if (automaticReacquisitions >= MAX_AUTOMATIC_REACQUISITIONS_PER_RIDE) {
      return false;
    }
    automaticReacquisitions += 1;
    return true;
  };
  /**
   * The trainer whose control was taken from this app during the ride, after
   * the rider had asked for it — #4297. Reset when a ride starts
   * ({@link beginTheRidesTrainerControl}). A ride that
   * ends with this trainer not holding control owes it a Stop
   * ({@link stopOwedTo}): once the allowance above is spent, nothing else
   * would send one.
   */
  let controlTakenDuringRide: DeviceId | undefined;
  /**
   * The trainer an ended ride could not send its Stop to — #4297, the
   * Maintainer decision of 2026-12-12: a trainer that comes back is never
   * left holding the ride's resistance. Paid by {@link payOwedStop} at the end
   * of the ride when the trainer is there to answer, and otherwise when it
   * comes back to this app ({@link wire}: a reconnect, or a pairing). Dropped
   * when the next ride starts, whose trainer is asked for nothing (rule 2 at
   * the top of the file) — but a payment whose Request Control is already on
   * the wire then still sends its Stop (#4361, @see payOwedStop).
   */
  let stopOwedTo: DeviceId | undefined;
  /**
   * Whether a game ride is open — #4317, from
   * {@link RideController.noteGameRideBegan} to
   * {@link RideController.noteGameRideEnded}. While it is, {@link wire} drops
   * the debt instead of paying it.
   */
  let gameRideOpen = false;
  /**
   * The control clients that hold control only because {@link payOwedStop}
   * asked for it — #4551. FTMS has no way to hand control back but a Reset
   * (rule 2 at the top of the file), so the client goes on holding it after the
   * Stop; what must not follow is a game writing through it. Read by
   * {@link TrainerSnapshot.controlNotAskedFor} and, per write, by {@link RideController.simulationControl}. Taken out by
   * a grant the rider asked for ({@link RideController.requestTrainerControl})
   * and by nothing else.
   *
   * ⚠️ **It belongs to the client and not to a game ride, by design** (#4646).
   * It is set whether or not a game ride is open, for one opened just after the
   * grant is the same machine nobody asked for; and it outlives the game ride
   * it was set in, for the next one is no different. The press on *Ride* asks,
   * and takes it out. It holds back gradients only: a Stop, an ease and a
   * release never read it.
   *
   * ⚠️ Not `!askedForByTheRider.has(client)`: the end of a ride pays through a
   * client the rider DID ask for earlier, before another app took it.
   * A client whose request was refused stays in: control it then takes back by
   * itself on a `0xFF` is not the rider's asking either.
   */
  const grantedForTheOwedStop = new WeakSet<TrainerControl>();
  /**
   * What a ride starts with on the trainer-control side — #4282 and #4297: a
   * fresh allowance of automatic re-acquires, no loss on record and no Stop
   * owed. Called by BOTH ways into a ride, {@link RideController.start} and
   * {@link RideController.continueRecovered}, and by nothing else, so the two
   * cannot drift apart: a recovered ride that kept a loss from before it
   * would end with a Request Control the rider never pressed, taking the
   * machine back from another app (#4316's review).
   *
   * ⚠️ Dropping {@link stopOwedTo} here is the Maintainer decision of
   * 2026-12-12 as written for a new ride: the next ride's trainer is asked for
   * nothing it did not press (rule 2 at the top of the file). Kept, a debt
   * would be paid by {@link wire} in the middle of the ride, which is a
   * Request Control mid-ride. The debt's RELEASE_INCOMPLETE stays on screen.
   */
  const beginTheRidesTrainerControl = (): void => {
    automaticReacquisitions = 0;
    controlTakenDuringRide = undefined;
    stopOwedTo = undefined;
  };
  /**
   * Whether a forgotten device is, or may be, a trainer: paired as one, or
   * offering the control point (#718's second review, finding B — a trainer
   * paired as a power meter is the device a late call disconnects once it is
   * paired again as the trainer).
   */
  const isOrOffersATrainer = (forgotten: {
    readonly device: SensorDevice;
    readonly role: PairingRole;
  }): boolean =>
    forgotten.role === 'trainer' || deviceProvides(forgotten.device, 'trainer-control');
  /**
   * The hold may just have ended: if it has, the sentence that named it goes —
   * the reason is gone. Nothing is asked for the rider; control is a thing the
   * rider does.
   */
  const holdMayHaveEnded = (): void => {
    if (
      !holdsTrainerControlBack() &&
      (refusal === CONTROL_WAITS_FOR_FORGET || refusal === TARGET_WAITS_FOR_FORGET)
    ) {
      refusal = undefined;
    }
  };
  /**
   * The control clients the rider asked for control through
   * {@link RideController.requestTrainerControl}, and got it — #718's second
   * review.
   *
   * ⚠️ **Asking is not the only way a client comes to hold control.**
   * `createTrainerControl` sends its own Request Control on a `0xFF` Control
   * Permission Lost (`reacquireControl`, on by default), whether or not it
   * ever held control. Since #721 that one is held back too while
   * {@link holdsTrainerControlBack} — `ride/trainer.ts` hands the client
   * `mayReacquireControl` — but a client that took control back by itself
   * BEFORE a trainer's forget began still holds it when one does. What must
   * not follow is a raise or a gradient, so every setpoint write goes through
   * {@link mustWaitForForget}; a release never does — a refused Stop is
   * resistance left on.
   *
   * ⚠️ **A client in here goes on writing while a trainer's forget is in
   * progress or late, and that is deliberate.** It was asked for, and granted,
   * before that forget began — #721 made that literally true: a Request
   * Control is refused while one is in progress, and a grant that lands after
   * one began is not added (the {@link trainerForgetsBegun} check) — so it is a
   * different device from the one being forgotten: a device already paired is
   * refused a second pairing ("already paired"), and the device a late forget
   * belongs to was let go and detached before its forget started (Stop →
   * detach → forget). The late call drops that device's link, not this one's.
   * Releasing it pre-emptively would end the rider's workout or game ride for
   * a hazard it does not face — and on the trainer measured a Stop keeps its
   * target anyway (docs/agents/game.md §4h), so it would buy nothing where it is needed.
   *
   * A WeakSet because a client is dropped with its pairing; one re-paired is a
   * new client, which has to be asked for again.
   */
  const askedForByTheRider = new WeakSet<TrainerControl>();
  /**
   * ⚠️ **THE rule for a setpoint write to a trainer while control is held
   * back — #721, and the ONE rule.** Every write that takes a trainer
   * somewhere goes through it, and goes through it **per write**, not once
   * when a workout or a game ride starts: {@link RideController.setTargetPower},
   * {@link RideController.startWorkout}, every target a running workout writes
   * and every one a hand-set target's rescue writes (@see gatedTargets), and
   * every gradient the handle {@link RideController.simulationControl} hands
   * out writes. Until #721 the gradient was checked per write and a running
   * workout's ticks not at all (#718's review), which was safe and was two
   * rules. Per write because a workout and a game ride both outlive the
   * moment a forget can begin.
   *
   * A write must wait when control is held back
   * ({@link holdsTrainerControlBack}), the client is not one the rider asked
   * for ({@link askedForByTheRider}), and it is not an EASE: a target at or
   * below the machine's own reported floor, or below the target the machine
   * has confirmed it holds. ⚠️ **The ease is let through on purpose** — a
   * workout's pause or free ride writes the floor (#441), a stalled rider's
   * rescue writes relief below the target (#567), and refusing either would
   * leave a higher target on the machine under a rider who has stopped, which
   * is the ERG spiral this program exists to prevent. What waits is anything
   * that RAISES: a new target, a workout's next interval above the trainer's
   * minimum (one under it is raised to the floor, #1297, so it passes as an
   * ease, or is not written at all when that could be a large raise, #1305),
   * a rescue's restore.
   * A gradient has no floor and always waits.
   *
   * ⚠️ **"Below the confirmed target" trusts `targetPower()`, and that is
   * safe only because nothing but a CONFIRMED ERG target is trusted** (#722's
   * review). A gradient takes the machine out of ERG, and until #722
   * `setSimulationParameters` left `confirmed 250 W` standing while the
   * machine simulated a hill — so an ERG write of 240 W would have passed
   * here as an ease while RAISING the brake above a gentle grade. The protocol
   * now marks a confirmed target `unknown` the moment a gradient is attempted
   * (`fitness-machine-control.ts` §`setSimulationParameters`), so no
   * comparison below can be made against a figure the machine has left.
   *
   * ⚠️ **`unknown` is not eased against, on purpose.** After a write that
   * timed out, a Stop, a lost link or a gradient, the client says only what it
   * ATTEMPTED; the machine may hold that, the one before it, or a grade. So a
   * rescue's relief above the floor, below the attempted figure, waits along
   * with every raise while the hold lasts. That is conservative, not a hazard:
   * the write that waits would only have lowered a target nobody can confirm,
   * the floor still goes through (it is at or below anything the machine can
   * hold), and it only touches a client the rider did not ask for control of.
   *
   * ⚠️ **A release never comes here**: `releaseTrainer`, `letGo` and `stop`
   * are not setpoints and nothing gates them.
   */
  const mustWaitForForget = (
    client: TrainerControl,
    write: { readonly target: Watts; readonly floor: Watts } | 'workout' | 'gradient',
  ): boolean => {
    if (!holdsTrainerControlBack() || askedForByTheRider.has(client)) {
      return false;
    }
    if (typeof write === 'string' || write.target <= write.floor) {
      return typeof write === 'string';
    }
    const holding = client.targetPower();
    return !(holding.kind === 'confirmed' && write.target < holding.target);
  };
  /**
   * A client's `setTargetPower`, through {@link mustWaitForForget} on every
   * write — #721. What a running workout and a hand-set target's writer hold,
   * so neither can reach the machine around the rule.
   */
  const gatedTargets = (client: TrainerControl, floor: Watts): ErgSink => ({
    turn: () => targetsTurn(client),
    setTargetPower: (target, procedure) =>
      onceReleased(() => writeTarget(client, floor, target, procedure)),
  });
  /** The write of {@link gatedTargets}, waiting for no release: a release's own ease is one. */
  const writeTarget = (
    client: TrainerControl,
    floor: Watts,
    target: Watts,
    procedure?: ProcedureOptions,
  ): Promise<Watts> => {
    if (mustWaitForForget(client, { target, floor })) {
      return Promise.reject(new TargetHeldBack('forget-running', TARGET_WAITS_FOR_FORGET));
    }
    // ⚠️ The device is found NOW, not when the answer lands: a `dispose`
    // empties the sensor map before its release's ease is answered, and
    // the floor it wrote must still be what the device memory holds.
    const id = deviceOf(client);
    return remembering(id, { kind: 'erg' }, () => client.setTargetPower(target, procedure)).then(
      (acknowledged) => {
        if (id !== undefined) {
          lastAcknowledgedTarget.set(id, acknowledged);
          options.trainerTargets?.remember(id, acknowledged, options.now());
        }
        return acknowledged;
      },
    );
  };
  /**
   * Make `write` now — or, while a release is under way, once its Stop has been
   * answered, so that nothing lands between a walk's steps or before a
   * release's second Stop, and no Stop lands on top of what was asked for
   * after it. By then the trainer is eased, on a flat road after a descent,
   * which is where a ride's first gradient is walked from.
   *
   * ⚠️ Whatever `write` checks, it checks when its turn comes and not when it
   * was asked for. And it is not made at all if the trainer has been let go
   * again meanwhile, a newer write is waiting, or the page's clock has gone: a
   * target written after the Stop its rider asked for would take the machine
   * straight back. It waits for the rest of the walk, the ease and the Stop:
   * about 13 seconds from the steepest descent, and at most the walk's limit
   * and the two procedures' timeouts.
   */
  const onceReleased = <T>(write: (stopFailed: unknown) => Promise<T>): Promise<T> => {
    // Newer than whatever is still waiting, even when it need not wait itself.
    releaseTurn += 1;
    if (unansweredRelease === undefined) {
      return write(undefined);
    }
    const turn = releaseTurn;
    const itsTurn = (stopFailed: unknown): Promise<T> =>
      turn === releaseTurn && !clockGone ? write(stopFailed) : Promise.reject(notItsTurn());
    return unansweredRelease.then(
      (release) =>
        itsTurn(
          release.kind === 'incomplete' && isSensorError(release.refusal, 'control-timed-out')
            ? release.refusal
            : undefined,
        ),
      itsTurn,
    );
  };
  const notItsTurn = (): TargetHeldBack => new TargetHeldBack('let-go', LET_GO_BEFORE_ITS_TURN);
  /**
   * When an ERG target may go out: now, or after the Stop of a release under
   * way is answered ({@link onceReleased}). The writer keeps the target until
   * then, so one replaced by a newer target is never written, nor is a
   * workout's once it is paused or its block is over. A target set by hand
   * stands until another is set or the trainer is let go: pausing the ride
   * does not withdraw it.
   *
   * ⚠️ **Not at all where that Stop has no answer** — none came in time, or
   * control went first; one the trainer refused was answered, and with the link
   * gone the client refuses the target itself: the
   * target was asked for seconds before, and the rider is told of the Stop
   * ({@link TrainerSnapshot.releaseFault}) and of the target. A workout asks
   * again on its next tick. Nor with the page's clock gone: nobody is left to
   * ease or end it.
   */
  const targetsTurn = (client: TrainerControl | undefined): Promise<void> | undefined => {
    // Not to a trainer already being let go to be forgotten: it would be taken
    // straight back. The release's own ease is {@link writeTarget}'s.
    if (client !== undefined && leaving.has(client)) {
      return Promise.reject(new TargetHeldBack('forget-running', TARGET_WAITS_FOR_FORGET));
    }
    if (clockGone) {
      return Promise.reject(notItsTurn());
    }
    return unansweredRelease === undefined
      ? undefined
      : onceReleased((stopFailed) =>
          stopFailed === undefined
            ? Promise.resolve()
            : Promise.reject(
                stopFailed instanceof Error
                  ? stopFailed
                  : new Error('the Stop failed', { cause: stopFailed }),
              ),
        );
  };
  /** The device a control client drives, while it is paired. */
  const deviceOf = (client: TrainerControl): DeviceId | undefined =>
    [...sensors.values()].find((entry) => entry.trainer?.control === client)?.device.identity.id;
  /**
   * A gradient this app is about to write, recorded by device before it goes —
   * every `0x11` in the client: a game's gradient, a workout's flat road, and
   * a release's. @see lastSetpoint
   */
  const simulate = (
    client: TrainerControl,
    parameters: SimulationParameters,
    procedure?: ProcedureOptions,
  ): Promise<void> => {
    const setpoint = { kind: 'gradient', grade: parameters.grade, at: options.now() } as const;
    return remembering(deviceOf(client), setpoint, () =>
      client.setSimulationParameters(parameters, procedure),
    );
  };
  /**
   * Record `setpoint` as what `id`'s trainer was last asked to hold, then
   * write it. ⚠️ Recorded on the ATTEMPT, because a write that timed out may
   * be on the machine; and put back as it was when the write FAILS any other
   * way — refused before the wire (no control, out of range, a feature the
   * machine did not claim), by the attribute protocol, or by the machine —
   * because none of those changed what the machine holds. A failed write's
   * record is taken out of the device's list, so what is left on top is the
   * last write that did NOT fail — however many writes, of whichever kinds,
   * were queued and failed after it — or nothing. A record a loss has
   * already forgotten is not in the list, and stays forgotten.
   */
  const remembering = <T>(
    id: DeviceId | undefined,
    setpoint: LastSetpoint,
    write: () => Promise<T>,
  ): Promise<T> => {
    if (id === undefined) {
      return write();
    }
    const record = { setpoint };
    const records = lastSetpoint.get(id) ?? [];
    records.push(record);
    lastSetpoint.set(id, records);
    // Asked to hold something else now: the machine is no longer known to be
    // left as a confirmed release left it, whatever this write comes to.
    easedAndReleased.delete(id);
    /**
     * The write may now be on the machine — it landed, or timed out and is
     * kept as {@link lastSetpointOf} keeps it — so it, and not what was there
     * before, is what the machine is known by. Only while this record is
     * still in the device's current list: a loss after the attempt forgot it.
     */
    const mayBeOnTheMachine = (): void => {
      if (lastSetpoint.get(id) === records && records.includes(record)) {
        unknownSinceLoss.delete(id);
      }
    };
    return write().then(
      (written) => {
        mayBeOnTheMachine();
        // Landed: every record before it is history.
        const at = records.indexOf(record);
        if (at > 0) {
          records.splice(0, at);
        }
        // And what it may have held since a loss: it is on this one now. Not
        // where a loss came after the attempt, which counted this one in.
        if (at !== -1 && lastSetpoint.get(id) === records) {
          heldSinceLoss.delete(id);
          targetSinceLoss.delete(id);
        }
        return written;
      },
      (error: unknown) => {
        if (isSensorError(error, 'control-timed-out')) {
          mayBeOnTheMachine();
        } else {
          const at = records.indexOf(record);
          if (at !== -1) {
            records.splice(at, 1);
          }
        }
        throw error;
      },
    );
  };
  /** What {@link lastSetpoint} says `id`'s trainer was last asked to hold. */
  const lastSetpointOf = (id: DeviceId): LastSetpoint | undefined =>
    lastSetpoint.get(id)?.at(-1)?.setpoint;
  /**
   * The LOWEST grade below flat `id`'s trainer may be holding, or `undefined`
   * when nothing says it is on a descent. A write it never answered may not
   * have landed, and one from before a loss may still be on it
   * ({@link heldSinceLoss}): a walk up from any higher grade would start with
   * the step it is there to avoid.
   */
  const lowestHeldBy = (id: DeviceId): number | undefined => {
    let lowest = heldSinceLoss.get(id) ?? 0;
    for (const { setpoint } of lastSetpoint.get(id) ?? []) {
      if (setpoint.kind === 'gradient' && setpoint.grade < lowest) lowest = setpoint.grade;
    }
    return lowest < 0 ? lowest : undefined;
  };
  /**
   * Whether `id`'s trainer may be holding an ERG target of this app's: one it
   * has not answered counts, and one from before a loss
   * ({@link targetSinceLoss}).
   */
  const mayHoldATarget = (id: DeviceId): boolean =>
    targetSinceLoss.has(id) ||
    (lastSetpoint.get(id) ?? []).some(({ setpoint }) => setpoint.kind === 'erg');
  /**
   * The descent a release has to walk `id`'s trainer up from
   * ({@link lowestHeldBy}), or `undefined` when there is none or the last thing
   * asked of it was no gradient.
   */
  const descentHeldBy = (
    id: DeviceId | undefined,
  ): { readonly grade: number; readonly at: number } | undefined => {
    const last = id === undefined ? undefined : lastSetpointOf(id);
    const grade = id === undefined ? undefined : lowestHeldBy(id);
    return last?.kind !== 'gradient' || grade === undefined ? undefined : { grade, at: last.at };
  };
  /**
   * Forget what `id`'s trainer was asked to hold, because control or the link
   * went (`afterLoss`) or the trainer was let go. After a loss, a release that
   * then has nothing to ease by says the machine may still be holding
   * resistance ({@link unknownSinceLoss}).
   */
  const forgetSetpoint = (id: DeviceId, afterLoss: boolean): void => {
    // Nothing is in doubt where the last thing this app did was an ease and a
    // Stop the machine confirmed: it was left easy and released.
    const had = lastSetpointOf(id) !== undefined && !easedAndReleased.has(id);
    // What it holds is not known from here, except that it may be this.
    const lowest = lowestHeldBy(id);
    if (lowest !== undefined) {
      heldSinceLoss.set(id, lowest);
    }
    if (mayHoldATarget(id)) {
      targetSinceLoss.add(id);
    }
    lastSetpoint.delete(id);
    easedAndReleased.delete(id);
    // Not cleared by a let-go: a trainer let go while its link was down was
    // sent no Stop, and is no better known paired again.
    if (afterLoss && had) {
      unknownSinceLoss.add(id);
    }
  };
  /**
   * Trainers whose last release's ease and Stop were both confirmed, and that
   * have been asked to hold nothing since — dropped on the ATTEMPT
   * ({@link remembering}), because a write in flight when control goes may
   * land on the machine. Forgetting their
   * memory after a loss raises no notice.
   */
  const easedAndReleased = new Set<DeviceId>();
  /**
   * Trainers whose {@link lastSetpoint} was forgotten when control or the link
   * went, and that have been written nothing since: what they hold is not
   * known, and may be what this app wrote before the loss. A release that
   * sends its Stop alone to one says so, in the existing
   * `STEP_DOWN_UNCONFIRMED` words — no new write, no new wording.
   */
  const unknownSinceLoss = new Set<DeviceId>();
  /**
   * The lowest grade below flat each trainer may still hold from before its
   * {@link lastSetpoint} was forgotten. It decides where the next ride's
   * first gradient is walked from (§`startsFrom`), because the trainer
   * measured keeps a grade through a Stop, and a first write walked from flat
   * would put a machine still on −8 % on a road 10 % steeper in one step.
   * Never a write of its own: with nothing written since, a release still
   * sends its Stop alone.
   *
   * ⚠️ **Dropped only by a setpoint the trainer CONFIRMED**: a gradient, which
   * is then what it holds, or an ERG target, which takes it out of simulation.
   * Not by a Stop, a reconnect, a *Forget* and a new pairing, or a new grant of
   * control: none says the machine was reset, and on the one measured even a
   * Reset cleared nothing a Stop did not. A trainer that WAS reset, or that
   * another app has since driven, is walked from too low a grade: an ease of
   * its load and a few seconds more to the road, never a step up.
   *
   * ⚠️ **What it cannot cover**: kept in memory, so an app closed or killed in
   * between starts from flat again; and a first ERG target after it is written
   * at once, as every first target is (owner, 2026-12-19).
   */
  const heldSinceLoss = new Map<DeviceId, number>();
  /**
   * Trainers that may still hold an ERG target from before their
   * {@link lastSetpoint} was forgotten. Beside {@link heldSinceLoss} it says
   * the descent there may have been replaced, so that a workout's ease is
   * written and does not leave the rider on that target. Dropped with it.
   */
  const targetSinceLoss = new Set<DeviceId>();
  /**
   * What this app last asked each trainer to hold — an ERG target or a
   * gradient — by device, recorded when the write is attempted. The release
   * eases by it ({@link releaseEaseFor}): a flat road after a gradient, the
   * floor after an ERG target, and nothing where this app wrote nothing.
   * Recorded on the attempt and put back if the write failed
   * ({@link remembering}).
   *
   * ⚠️ **Forgotten whenever control or the link goes** — another app took the
   * machine, the link dropped (a trainer that slept or was power-cycled comes
   * back holding who knows what), or the trainer was let go to be forgotten
   * or paired again. The owner's ruling of 2026-12-15, after the 2026-12-12
   * decision for #4316: a Stop owed to a trainer that comes back is a Request
   * Control and a Stop, never a target. So the release then sends its Stop
   * alone until this app writes again. Forgotten too when the rider is granted
   * control again: a `0xFF` the client did not report as a loss (one after a
   * release) may sit between the old record and the grant.
   *
   * A list per device, oldest first, of the writes not known to have failed;
   * the last is what counts ({@link lastSetpointOf}, {@link remembering}).
   */
  const lastSetpoint = new Map<DeviceId, { readonly setpoint: LastSetpoint }[]>();
  /**
   * The last ERG target each trainer acknowledged to this app, by device —
   * #1305's review. Every ERG target in the client is written through
   * {@link gatedTargets}, a hand-set one and a workout's alike, so this is
   * all of them.
   *
   * ⚠️ **Why it exists: the control client forgets.** A `0xFF` leaves
   * `targetPower()` saying `none`, and a new pairing builds a new client that
   * says `none` too, while the machine may be holding the 250 W this app wrote
   * a minute ago. A workout started then judged its first block as if the
   * trainer held nothing, refused a 150 W minimum for a 75 W block, and left
   * the 250 W on (@see workoutsViewOfTheTarget).
   *
   * ⚠️ **By device, not by client, and never forgotten while the page
   * lives.** Web Bluetooth has no silent reconnect, so after a dropped link
   * the rider pairs the same trainer again and gets a NEW client: keyed by
   * client, the one case the owner was told about ("after a lost link the
   * trainer is assumed to have kept its target") would be the one this
   * missed. It is only ever read to turn a refusal into a write of the
   * machine's minimum, which is what `main` wrote before #1305, so a stale
   * entry cannot raise a target above that. A different trainer has a
   * different id and starts with nothing. A page reload starts with nothing
   * too, here; since #1305's second pass the device's own copy
   * ({@link RideControllerOptions.trainerTargets}) answers for a trainer this
   * map has not heard from, while that copy is young enough to trust.
   *
   * ⚠️ **"The same trainer has the same id" is true of the simulator and
   * not measured on a browser.** A dropped link keeps the grant, so the id
   * should hold. A FORGET withdraws the grant, and on Web Bluetooth a device
   * chosen again after that may come back under a new id (@see
   * pairedAgainBeforeForgetLanded). Then nothing is found here, the block is
   * refused and the trainer keeps what it held: a trainer no target is known
   * on, which is no worse than before this map existed. There is no fallback
   * by name, on purpose: a name is not an identity, and a wrong match would
   * hand one trainer's target over for another.
   */
  const lastAcknowledgedTarget = new Map<DeviceId, Watts>();
  /**
   * What a workout is told the trainer's ERG target is — #1305. The client's
   * own answer, except where the client says `none` and this app has had a
   * target acknowledged by that trainer: then `unknown`, which is what it is.
   * The machine may hold it still, or may not.
   *
   * Failing this page's own memory, the device's (#1305's second pass): a
   * target that trainer acknowledged before a page reload, if it was at most
   * `REMEMBERED_TARGET_MAX_AGE_SECONDS` ago (`trainer-target-memory.ts`).
   *
   * ⚠️ The workout's view only. The ride screen reads the client's answer
   * unchanged, so it goes on saying no target is set after a `0xFF`.
   */
  const workoutsViewOfTheTarget = (client: TrainerControl, id: DeviceId): TargetPower => {
    const target = client.targetPower();
    const last =
      lastAcknowledgedTarget.get(id) ?? options.trainerTargets?.recall(id, options.now());
    return target.kind === 'none' && last !== undefined
      ? { kind: 'unknown', attempted: last }
      : target;
  };
  /**
   * Note a forget's rejection — #718's review. Holds control back (@see
   * lateTrainerForgets) when the forget ran out of time on something that is,
   * or may be, a trainer: paired as one, or offering the control point. And,
   * whatever the device, tells the rider when the late call lands on a pairing
   * of it made in the meantime — #717, @see pairedAgainBeforeForgetLanded.
   */
  const lateForget = (
    error: unknown,
    forgotten: { readonly device: SensorDevice; readonly role: PairingRole },
    pairingsBefore: number,
  ): void => {
    if (!(error instanceof ForgetUnconfirmedError) || error.stillRunning === undefined) {
      return;
    }
    const call = error.stillRunning;
    const trainer = isOrOffersATrainer(forgotten);
    if (trainer) {
      lateTrainerForgets.add(call);
    }
    void call.then(() => {
      lateTrainerForgets.delete(call);
      holdMayHaveEnded();
      // #717: whatever pairing of this device is current now is the one the
      // call just let go of. By id, or — because Web Bluetooth may give a
      // device chosen again a new id — by name. @see pairedAgainBeforeForgetLanded
      //
      // ⚠️ #722's review: by name ONLY for a device listed after this forget
      // BEGAN. Names are not unique — two straps both advertising "HRM" — and
      // one that was already listed when the forget began cannot be this
      // device paired again: a device is refused a second pairing while it is
      // listed ("already paired"), and the forgotten one had left the list
      // before its forget started. Not narrowed by ROLE as well: a trainer
      // forgotten as a power meter and paired again as the trainer (#718's
      // second review, finding B) is exactly the pairing this sentence is
      // for. What stays possible is a DIFFERENT device of the same name
      // paired inside the window — the sentence's "can" and "If … reads
      // disconnected" are how the rider tells the two apart.
      const { name } = forgotten.device;
      const pairedAgain = [...sensors.values()].some(
        (entry) =>
          entry.device.identity.id === forgotten.device.identity.id ||
          (name !== undefined && entry.pairing > pairingsBefore && entry.device.name === name),
      );
      if (pairedAgain) {
        tell(pairedAgainBeforeForgetLanded(name ?? 'That device'));
      } else {
        changed();
      }
    });
  };
  /**
   * One set per {@link RideController.pair} whose chooser is open — #712.
   * Every device a forget STARTS on while that chooser is open is added to
   * each, so a pairing can tell that a forget overlapped it even when the
   * forget has finished by the time the chooser answers. @see pair
   */
  const choosing = new Set<Set<DeviceId>>();
  /** The control clients being let go before their device is forgotten. */
  const leaving = new Set<TrainerControl>();
  /**
   * The control clients {@link detach} has closed — #732. A game's handle
   * outlives the pairing it was taken from, and a closed client's own error is
   * a `not-connected` the rider would read as a refusal.
   */
  const detached = new WeakSet<TrainerControl>();
  let clock: UnixSeconds = now();
  let snapshot: RideSnapshot | undefined;
  let disposed = false;
  /** The clock was started and has gone — @see RideController.clockStarted. */
  let clockGone = false;
  let clocks = 0;

  /** Whether {@link RideControllerOptions.keepAlive} was last asked to keep. */
  let keptAlive = false;
  /** How many joined rooms hold the keep-alive — #782. @see RideController.keepAliveForRoom */
  let roomHolds = 0;
  /** Bumped on every keep-alive transition, so a late answer cannot restart a stopped ride's service. */
  let keepAliveGeneration = 0;
  /** @see RideSnapshot.notificationNotice */
  let notificationNotice: string | undefined;
  /** @see RideSnapshot.keepAliveFailed */
  let keepAliveFailed = false;

  /**
   * #526 — ask for `POST_NOTIFICATIONS` at most once, BESIDE the first ride's
   * foreground service, never in front of it.
   *
   * **Why this moment.** Not on cold start, because a rider opening the app to
   * look at last week's ride has no reason to be asked about a notification.
   * Not with the Bluetooth request either: that dialog is raised by the BLE
   * plugin inside pairing, which this client does not own, and a rider can
   * record a ride with nothing paired. The first ride that becomes active is
   * the first moment the notification exists and the question explains itself
   * — the rider has just pressed Start (or continued a ride), and Android's
   * dialog asks about notifications from an app that is now recording.
   *
   * ⚠️ **Why beside the service rather than before it.** Android delivers the
   * dialog's answer only once the activity is on screen again. A rider who
   * leaves the dialog up and lets the screen time out, or presses Home, would
   * otherwise ride with the screen off and NO foreground service — which is
   * exactly the ride #524 exists for. So the keep-alive is started first and
   * never waits; the question runs alongside it. When the answer is `granted`
   * on the same ride, the keep-alive is asked for again: the service's
   * `onStartCommand` calls `startForeground` on every start, which posts the
   * notification the first start could not.
   *
   * **Why at most once.** Only a `prompt` is asked about. A refusal leaves
   * Android reporting `prompt-with-rationale` or `denied`, so no later ride
   * asks again; that state, kept by Capacitor across launches, is what makes
   * "once" true rather than anything held here. Within a ride it is asked on
   * the one transition into riding — a pause is not a transition. Below API
   * 33 the plugin answers `granted` and nothing is asked.
   *
   * ⚠️ **Nothing here can stop a ride, or hold its service back.** A rejected
   * call is swallowed; a refusal is told once, in words, on the ride that
   * asked — and only while that same ride is still in progress, so a late
   * answer after a stop cannot leave a notice on the stopped screen, where
   * nothing would ever clear it.
   */
  const askAboutTheNotification = async (
    port: RideNotificationPermissionPort,
    keepAlive: RideKeepAlivePort,
    generation: number,
  ): Promise<void> => {
    // Every way out of a ride — a stop, a dispose — is a keep-alive
    // transition and bumps the generation, so an unchanged one IS "this ride,
    // still in progress". A disposed or stopped check beside it would be
    // implied by it, and untestable as a result.
    const sameRide = (): boolean => generation === keepAliveGeneration;
    try {
      if ((await port.notificationPermission()) !== 'prompt') {
        return;
      }
      const answer = await port.askForNotificationPermission();
      if (!sameRide()) {
        return;
      }
      if (answer === 'granted') {
        // Re-start so the service posts the notification it could not — and,
        // #647, so a service that was refused gets another chance.
        askToKeepAlive(keepAlive, generation);
        return;
      }
      notificationNotice = RIDE_NOTIFICATION_REFUSED;
      changed();
    } catch {
      // Degraded, not lost: the ride records and the service is already started.
    }
  };

  /**
   * Call a keep-alive method and let neither of its failures reach the ride —
   * #524's third criterion. Since #647 only `letRideSleep` comes through here:
   * a refused `keepRideAlive` is recorded by {@link askToKeepAlive} instead.
   * `.catch` on the returned promise is not enough on its own: a port that
   * throws BEFORE it returns a promise would throw out of
   * {@link changed}, which is inside `start()` and `confirmStop()`, and so fail
   * a ride because a notification could not be posted. `controller.test.ts`
   * §"#524" holds both halves.
   */
  const quietly = (call: () => Promise<void>): void => {
    try {
      call().catch(() => undefined);
    } catch {
      // Degraded, not broken: the ride records without the service.
    }
  };

  /**
   * Ask the platform to keep this ride alive, and record whether it would —
   * #647. Until #647 the answer went to {@link quietly} and nowhere else, so a
   * ride running WITHOUT its foreground service looked exactly like one with
   * it, and the rider was not told that turning the screen off might end it.
   *
   * Still never thrown into the ride (#524's third criterion): a refusal is a
   * flag on the snapshot, a sentence on two screens and one announcement, and
   * the ride records either way.
   *
   * ⚠️ **Only an answer for THIS ride moves the flag.** Every way into or out
   * of a ride bumps the generation, so a refusal arriving after the ride
   * stopped cannot put a notice on the next one, and a late success cannot
   * clear a later ride's.
   *
   * ⚠️ **A hang leaves the flag down.** The port's contract is a promise that
   * settles; `RecordingServicePlugin.java` §`start` resolves or rejects
   * synchronously on the main thread, and nothing it does waits on the rider.
   * A promise that never settled would say nothing either way — this does not
   * guess, because a notice that the service failed when it may have started
   * is a false sentence on the one screen a rider trusts mid-ride.
   *
   * ⚠️ **A throw before the promise is a refusal too.** From
   * {@link syncKeepAlive} the flag is raised synchronously and nothing else,
   * because that caller is already inside {@link changed} and a second
   * `changed()` would re-enter it. From anywhere else — the re-ask after a
   * granted notification, the re-ask after a pairing — it goes through
   * `answered`, which publishes it: #693's review found the re-ask after a
   * granted notification raising the flag on a snapshot nobody rebuilt.
   */
  const askToKeepAlive = (
    keepAlive: RideKeepAlivePort,
    generation: number,
    insideChanged = false,
  ): void => {
    const sameRide = (): boolean => generation === keepAliveGeneration;
    const answered = (failed: boolean): void => {
      if (!sameRide() || keepAliveFailed === failed) {
        return;
      }
      keepAliveFailed = failed;
      changed();
    };
    let asked: Promise<void>;
    try {
      asked = keepAlive.keepRideAlive();
    } catch {
      // Degraded, not broken: the ride records without the service.
      if (insideChanged) {
        keepAliveFailed = true;
      } else {
        answered(true);
      }
      return;
    }
    asked.then(
      () => {
        answered(false);
      },
      () => {
        answered(true);
      },
    );
  };

  /**
   * #647: ask again, on this ride, for a service that was refused — called
   * where the refusal's likeliest cause has just gone away. On Android 14+
   * `RecordingServicePlugin.java` refuses the service while the Bluetooth
   * permission is not granted, and a rider may press Start before pairing
   * anything, which is before anything asked for it; a sensor paired since is
   * that permission granted. Nothing is asked when nothing failed, and nothing
   * outside a ride in progress.
   */
  const askAgainIfRefused = (): void => {
    const keepAlive = options.keepAlive;
    if (!keepAliveFailed || !keptAlive || keepAlive === undefined) {
      return;
    }
    askToKeepAlive(keepAlive, keepAliveGeneration);
  };

  /**
   * #524: ask the platform to keep the process alive exactly while a ride is
   * active, and let it go when it is not. Driven from the PHASE, here, rather
   * than from each of `start`, `continueRecovered`, `confirmStop` and `dispose`,
   * so no way into or out of a ride can forget it — every one of them already
   * ends in {@link changed}.
   *
   * ⚠️ Fire and forget, and a rejection is swallowed: a ride recorded without
   * the service is degraded, not broken. `keep-alive-port.ts` says why.
   *
   * ⚠️ **Nothing may be awaited before `keepRideAlive()`** (#531's review). An
   * async step tied to a dialog or to the activity goes quiet exactly when the
   * screen is off, which is the one time the service matters.
   */
  const syncKeepAlive = (): void => {
    // #565's second review: `confirmStop` publishes `stopped` BEFORE it sends
    // the trainer Stop, flushes the last checkpoint and saves. Keyed on the
    // phase alone, that first render let the foreground service go with the
    // ride's last writes still in flight — with the screen off, exactly the
    // writes #524 exists to protect. `finishing` holds it until they land.
    // #782: a joined room holds it too — its socket is in this process.
    const wanted = !disposed && (rideInProgress(phase) || finishing || roomHolds > 0);
    if (wanted === keptAlive || options.keepAlive === undefined) {
      return;
    }
    keptAlive = wanted;
    const generation = ++keepAliveGeneration;
    const keepAlive = options.keepAlive;
    if (!wanted) {
      // #526: told on the ride that asked, and not carried into the next.
      notificationNotice = undefined;
      // #647: the same — a ride that has ended has nothing to keep alive.
      keepAliveFailed = false;
      quietly(() => keepAlive.letRideSleep());
      return;
    }
    askToKeepAlive(keepAlive, generation, true);
    const permission = options.notificationPermission;
    if (permission !== undefined) {
      void askAboutTheNotification(permission, keepAlive, generation);
    }
  };

  /**
   * Tell every listener the snapshot moved. ⚠️ **Never throws**: this is called
   * from the middle of every ending, so each listener is called on its own. A
   * fault stops neither the caller nor the listeners after it, and is reported
   * ({@link reportFault}), the first time for each listener.
   */
  const changed = (): void => {
    syncKeepAlive();
    // The cache is dropped rather than recomputed: nothing has asked for a
    // snapshot yet and building one per measurement would be four allocations
    // a second for four hours with nobody reading three of them.
    snapshot = undefined;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        if (!faultReported.has(listener)) {
          faultReported.add(listener);
          reportFault('a listener to the ride', error);
        }
      }
    }
  };

  const trainerEntry = (): SensorEntry | undefined =>
    [...sensors.values()].find((entry) => entry.trainer !== undefined);

  /**
   * The sensor the athlete paired **as a trainer**, driveable or not.
   *
   * ⚠️ Not {@link trainerEntry}, and the difference is exactly #370. That one
   * selects on `entry.trainer`, which is only set when this app built a control
   * client — so a machine offering nothing but its manufacturer's control point
   * is invisible to it, and `TrainerSnapshot.controlChoice` read through it
   * would be `none` on every device the new message exists for.
   */
  const pairedTrainerEntry = (): SensorEntry | undefined =>
    [...sensors.values()].find((entry) => entry.role === 'trainer');

  const control = (): TrainerControl | undefined => trainerEntry()?.trainer?.control;

  /** @see grantedForTheOwedStop */
  const controlIsForTheOwedStop = (): boolean => {
    const client = control();
    return client !== undefined && grantedForTheOwedStop.has(client);
  };

  /**
   * Stop the hand-set target's writer, for good — #567. Writes nothing: the
   * machine is left to whatever comes next, which is a release, a workout, the
   * game's gradient, or a control point that has already been lost.
   */
  const endManualErg = (): void => {
    // Nor is anything written that is waiting for a release's Stop: whoever
    // calls this lets the trainer go or is about to write to it instead.
    releaseTurn += 1;
    manual?.erg.close();
    manual = undefined;
    // #758 (#655's nit): the answer describes the writer just closed. Kept, it
    // came back on the next rescue whose pending target was the same number.
    held = undefined;
  };

  /** Refuse, and say so, a threshold no workout is ridden against. */
  const refusesThreshold = (thresholdPower: Watts): boolean => {
    if (usableThresholdPower(thresholdPower) !== undefined) {
      return false;
    }
    refusal = THRESHOLD_NOT_RIDDEN;
    changed();
    return true;
  };

  /** The hand-set target's writer over this control, built on first use. */
  const manualErgFor = (client: TrainerControl, connection: TrainerConnection): ManualErg => {
    if (manual?.client !== client) {
      endManualErg();
      manual = {
        client,
        erg: createManualErg({
          // #721: every write through the one rule. @see mustWaitForForget
          control: gatedTargets(client, connection.powerRange.minimum),
          // #441: what an ease writes — the machine's own reported minimum.
          powerFloor: connection.powerRange.minimum,
          onFault: (error) => {
            refusal = describe(error);
          },
          onChange: changed,
        }),
      };
    }
    return manual.erg;
  };

  /**
   * Let the trainer go — **the one release in the client** (#372).
   *
   * Every path that ends a ride, a workout, manual ERG or a game ride reaches
   * the trainer through this, and it sends `TrainerControl.letGo()`: an FTMS
   * Stop. Four callers and one decision, because what #372 found was one
   * decision copied into three places, each correct by its own tests — so the
   * next time hardware says the decision is wrong, it changes in one place.
   * ⚠️ PR #442 first made it a Reset; on the measured trainer that cleared
   * nothing a Stop did not and cost the rider their control.
   *
   * ⚠️ **Joined, not repeated.** Ending a ride ends its workout first and then
   * releases the trainer, and both reach here within the same microtask; one
   * release is one Stop on the wire, not two.
   *
   * ⚠️ **An intended release is told apart from a loss HERE, by the call, not
   * by a reason string.** `letGo()` does not raise `onControlLost`, so the
   * listener in `wire` — which shows "Control lost" and pauses a workout — is
   * never reached from a path that meant to let go. Nothing re-requests
   * control after this either: rule 2 at the top of the file.
   *
   * ⚠️ **Every release eases the trainer FIRST, and it is written here so
   * no way out of a ride can skip it.** A Stop leaves the last setpoint
   * applied on the trainer measured (#372, #2348): a ramp test's top target,
   * a hand-set target after *End ERG*, a game ride's last climb. So before
   * the Stop this writes {@link releaseEaseFor}'s ease, chosen by what this
   * app last asked the machine to hold: a flat road after a gradient, the
   * machine's floor after an ERG target (never above that target, never above
   * {@link FLOOR_EASE_CEILING}), and nothing where this app wrote nothing.
   * `stepDown` is a workout's floor, which its session hands in when it knows
   * the machine holds more (#2348).
   *
   * ⚠️ **After a DESCENT the flat road is not an ease: it is the heavier of the
   * two**, up to 25 % of grade heavier, and this comment once said a release
   * never raises resistance. So where the machine holds less than flat the
   * release first WALKS up, a step on each of the controller's ticks, by the
   * one limit every ride's gradient and the HUD's *Pause* are walked by
   * (`limitGradeChange`, 2 % a second), and only then writes the flat road and
   * the Stop. Never past flat, and never a target power. From flat, a climb or
   * an ERG target nothing is walked and nothing waits.
   *
   * The walk keeps nobody waiting: {@link stopTrainer} does not wait for it, so
   * a ride is recorded and saved at once. A second release joins it, and a
   * gradient or a target asked for meanwhile goes out after its Stop
   * ({@link onceReleased}). ⚠️ **A walk that cannot go on is finished as every
   * release was before there was one, the flat road and the Stop at once**: the
   * page hidden (its timers may never run again), the page's clock gone
   * ({@link RideController.clockStarted}), the controller disposed, a
   * step refused or not answered in {@link RELEASE_EASE_ANSWER_SECONDS}, or
   * {@link RELEASE_WALK_LIMIT_SECONDS} gone. That is a step up for a rider
   * still pedalling, and it is preferred to a Stop alone: on the trainer
   * measured a Stop leaves the descent applied, and the next ride's first
   * gradient would have to walk up from there. So a trainer that takes longer
   * than that second to answer a step still gets the one step every descent
   * ended in before there was a walk. When control or the link goes there is
   * nothing left to write with: the trainer is owed its Stop
   * (§`endTheWalkOnALoss`), and the next ride's first gradient is walked from
   * the lowest grade it may have been left on ({@link heldSinceLoss}).
   *
   * The ease and the Stop are put on the control client's one queue in one
   * synchronous run, in that order, behind whatever is already on it, so
   * nothing can land between them. The ease waits {@link RELEASE_EASE_ANSWER_SECONDS} for
   * its answer, not the procedure timeout, so a machine that does not answer
   * holds the Stop back for about a second, not five. A floor the machine
   * REFUSES, on a machine that takes a flat road, is followed by a flat road
   * and a second Stop, queued together: the machine is left on the flat road
   * rather than on the target the refused floor was to replace.
   *
   * The floor goes through {@link gatedTargets} like every ERG target (an
   * ease to the floor always passes the forget rule), so the device's memory
   * of what the trainer holds is the floor afterwards. A flat road waits for a
   * forget like every gradient (#721), and the release then sends the Stop
   * alone. A release already on the wire is joined and NOT eased: a `0x05`
   * after its Stop would take the machine back into ERG. An ease the trainer
   * did not confirm, or one not written because the floor was over the
   * ceiling, is {@link STEP_DOWN_UNCONFIRMED} on
   * {@link TrainerSnapshot.releaseFault}, ahead of anything the Stop said.
   */
  /** Drop the Stop an ended ride owes, when `client` is the owing trainer's. */
  const clearOwedStop = (client: TrainerControl): void => {
    for (const [id, entry] of sensors) {
      if (id === stopOwedTo && entry.trainer?.control === client) {
        stopOwedTo = undefined;
      }
    }
  };
  const beginRelease = (
    client: TrainerControl,
    stepDown?: { readonly to: Watts; readonly floor: Watts },
  ): {
    readonly stop: Promise<TrainerRelease>;
    /** Whether the trainer confirmed the step-down; `undefined` when none was wanted. */
    readonly steppedDown: Promise<boolean | undefined>;
  } => {
    // A release ends a hand-set target too, and its rescue with it (#567): a
    // stall rescue writing a 0x05 after the Stop would be taking the machine
    // back into ERG after the rider was told it had been let go.
    // And whatever was waiting for its turn after a walk is not written.
    endManualErg();
    if (releasing !== undefined) {
      return { stop: releasing, steppedDown: Promise.resolve(undefined) };
    }
    const descent =
      releaseEaseFor(client, stepDown)?.kind === 'flat'
        ? descentHeldBy(deviceOf(client))
        : undefined;
    if (
      descent === undefined ||
      disposed ||
      clockGone ||
      options.page?.visibilityState === 'hidden'
    ) {
      return easeAndStop(client, stepDown);
    }
    let resolve: (sent: ReturnType<typeof easeAndStop>) => void = () => undefined;
    const sent = new Promise<ReturnType<typeof easeAndStop>>((settle) => {
      resolve = settle;
    });
    const walk: ReleaseWalk = {
      client,
      begunAt: now(),
      grade: descent.grade,
      at: descent.at,
      stepping: false,
      finish: () => {
        if (releaseWalk !== walk) {
          return;
        }
        releaseWalk = undefined;
        // Its own ease is chosen now, by what the machine holds now, and it
        // puts its own promise on `releasing` in place of the walk's.
        resolve(easeAndStop(client, stepDown));
      },
    };
    releaseWalk = walk;
    const stop = sent.then((release) => release.stop);
    const steppedDown = sent.then((release) => release.steppedDown);
    // Every caller handles what it is handed; these are for one that joined.
    releasing = stop;
    nothingElseUntil(stop);
    walkTheRelease(walk.begunAt);
    return { stop, steppedDown };
  };
  /** Hold every other write back until `stop` has settled. @see unansweredRelease */
  const nothingElseUntil = (stop: Promise<TrainerRelease>): void => {
    unansweredRelease = stop;
    const answered = (): void => {
      if (unansweredRelease === stop) {
        unansweredRelease = undefined;
      }
    };
    // Registered first, so a write that waited finds nothing to wait for.
    stop.then(answered, answered);
  };
  /**
   * One step of a release's walk up from a descent — @see beginRelease. Called
   * when the release begins and on every tick; does nothing with no walk, with
   * a step unanswered, or inside a step's second.
   */
  const walkTheRelease = (at: number): void => {
    const walk = releaseWalk;
    if (walk === undefined) {
      return;
    }
    if (at - walk.begunAt > RELEASE_WALK_LIMIT_SECONDS) {
      walk.finish();
      return;
    }
    // A forget holds gradients back now (#721), the last one included: the
    // Stop goes alone, as in every release while one does, and what the
    // trainer may hold is remembered for the next ride (@see lowestHeldBy).
    if (mustWaitForForget(walk.client, 'gradient')) {
      walk.finish();
      return;
    }
    if (at < walk.at) {
      // A clock put back: counted from here, so the walk goes on.
      walk.at = at;
      walk.begunAt = Math.min(walk.begunAt, at);
    }
    if (walk.stepping || at - walk.at < RELEASE_STEP_SECONDS) {
      return;
    }
    const grade = limitGradeChange(walk.grade, 0, at - walk.at);
    // Half the wire's own hundredth of a percent is flat.
    if (grade > -0.005) {
      walk.finish();
      return;
    }
    walk.grade = grade;
    walk.at = at;
    walk.stepping = true;
    simulate(
      walk.client,
      { grade: gradePercent(grade) },
      {
        answerWithinSeconds: RELEASE_EASE_ANSWER_SECONDS,
      },
    ).then(
      () => {
        walk.stepping = false;
      },
      () => {
        walk.finish();
      },
    );
  };
  /**
   * Control or the link went while a release was still walking: nothing more can
   * be written, so the release ends as one whose Stop did not land, and the
   * trainer is owed that Stop as at the end of a ride whose control was taken
   * (#4297, {@link payOwedStop}) — one Request Control and a Stop now, or when
   * the trainer comes back. Never a grade: what it holds is not known then, and
   * the next ride walks up from the lowest it may be ({@link heldSinceLoss}).
   *
   * With a ride still recording, that request is one of the few the app may
   * make by itself in it (#4282), and with none left, or the link down, the
   * Stop waits for the end of the ride, as every mid-ride loss does
   * ({@link controlTakenDuringRide}).
   *
   * ⚠️ **A ride recording then gets no gradient until the rider asks for control
   * again**, although this request was one of the ride's own. Control granted
   * for an owed Stop is kept from every game until the rider asks
   * ({@link grantedForTheOwedStop}, #4551, #4646), and an exception here would
   * be a change to that rule and not to this walk. The trainer has had its
   * Stop, and the first gradient after the press walks up from what it may hold.
   */
  const endTheWalkOnALoss = (
    entry: SensorEntry,
    client: TrainerControl,
    reason: ControlLossReason,
  ): void => {
    const walk = releaseWalk;
    if (walk === undefined || walk.client !== client) {
      return;
    }
    const riding = rideInProgress(phase);
    if (
      riding &&
      (reason === 'link-lost' || automaticReacquisitions >= MAX_AUTOMATIC_REACQUISITIONS_PER_RIDE)
    ) {
      walk.finish();
      return;
    }
    if (riding) {
      automaticReacquisitions += 1;
    }
    stopOwedTo = entry.device.identity.id;
    walk.finish();
    const pay = (): Promise<void> => payOwedStop(entry);
    void releasing?.then(pay, pay);
  };
  /** The release itself: its ease and its Stop, on the wire now — @see beginRelease. */
  const easeAndStop = (
    client: TrainerControl,
    stepDown: { readonly to: Watts; readonly floor: Watts } | undefined,
  ): {
    readonly stop: Promise<TrainerRelease>;
    readonly steppedDown: Promise<boolean | undefined>;
  } => {
    const procedure: ProcedureOptions = { answerWithinSeconds: RELEASE_EASE_ANSWER_SECONDS };
    const flatRoad = (): Promise<boolean> =>
      simulate(client, RELEASE_FLAT_ROAD, procedure).then(
        () => true,
        () => false,
      );
    // ⚠️ Called before `letGo` below, in the same synchronous run: the order
    // of the two calls is the order on the wire.
    const ease = releaseEaseFor(client, stepDown);
    /** `true` written and confirmed, `'refused'` answered no, `false` otherwise. */
    const firstEase: Promise<boolean | 'refused' | undefined> =
      ease === undefined
        ? Promise.resolve(undefined)
        : ease.kind === 'over-ceiling'
          ? Promise.resolve(false)
          : ease.kind === 'flat'
            ? flatRoad()
            : writeTarget(client, ease.floor, ease.to, procedure).then(
                () => true,
                (error: unknown) => (isSensorError(error, 'control-timed-out') ? false : 'refused'),
              );
    /** What the step-down came to: the floor confirmed, not confirmed, or a flat road instead. */
    let floorEased: boolean | undefined;
    // The Stop goes alone because what the machine held was forgotten when
    // control or the link went: it may still hold this app's last setpoint.
    const releasedId = deviceOf(client);
    const unknownHeld =
      ease === undefined && releasedId !== undefined && unknownSinceLoss.has(releasedId);
    const attempt = client.letGo().then(
      async (stopped) => {
        // Settled already: it was ahead of the Stop on the one queue.
        let eased = await firstEase;
        let outcome = stopped;
        let easedBy = ease?.kind;
        if (
          eased === 'refused' &&
          ease?.kind === 'floor' &&
          ease.fallbackFlat &&
          stopped.kind === 'stopped'
        ) {
          // Queued together, in this order, so nothing lands between them.
          const fallback = flatRoad();
          try {
            outcome = await client.letGo();
          } catch (error: unknown) {
            // Control went on the flat road: said as a release that did not
            // land, as the first Stop's would be.
            await fallback;
            releaseFault = `${RELEASE_INCOMPLETE} (${describe(error)})`;
            easedOffTo = undefined;
            requested = undefined;
            throw error;
          }
          eased = await fallback;
          easedBy = 'flat';
        }
        const confirmed = eased === true;
        floorEased = easedBy === 'floor' ? confirmed : confirmed ? undefined : false;
        // A Stop refused is said first, as it was: the notice for a Stop sent
        // alone after a loss is for one the machine took.
        releaseFault =
          ease !== undefined && !confirmed
            ? STEP_DOWN_UNCONFIRMED
            : outcome.kind !== 'stopped'
              ? RELEASE_INCOMPLETE
              : unknownHeld
                ? STEP_DOWN_UNCONFIRMED
                : undefined;
        if (releasedId !== undefined && confirmed && outcome.kind === 'stopped') {
          easedAndReleased.add(releasedId);
        }
        // #2348, the owner's ruling of 2026-11-07: only when both the
        // step-down and the Stop were confirmed may the panel say so.
        easedOffTo =
          confirmed && outcome.kind === 'stopped' && easedBy === 'floor' && ease?.kind === 'floor'
            ? ease.to
            : undefined;
        // A setpoint the rider asked for can no longer be answered.
        requested = undefined;
        // #4297: a Stop that landed pays the debt, whoever sent it — the
        // end of a ride, or the one a Forget sends first. Left in place it
        // would take the machine back on the next reconnect.
        if (outcome.kind === 'stopped') {
          clearOwedStop(client);
        }
        return outcome;
      },
      (error: unknown) => {
        releaseFault = `${RELEASE_INCOMPLETE} (${describe(error)})`;
        easedOffTo = undefined;
        throw error;
      },
    );
    const steppedDown: Promise<boolean | undefined> =
      ease === undefined
        ? Promise.resolve(undefined)
        : attempt.then(
            () => floorEased,
            () => false,
          );
    releasing = attempt;
    // In place of the walk's own, if there was one: that settles some promise
    // steps after this, and a release begun between the two is a new one.
    nothingElseUntil(attempt);
    void attempt
      .finally(() => {
        releasing = undefined;
        changed();
      })
      .catch(() => undefined);
    return { stop: attempt, steppedDown };
  };
  /**
   * What a release writes before its Stop — @see beginRelease. Chosen by what
   * this app last asked the machine to hold ({@link lastSetpoint}), and so
   * that it raises resistance after nothing but a descent, which the release
   * has then walked up from:
   *
   * - **a gradient** (a game ride, a workout's free stretch, ERG switched off):
   *   a flat road. Nothing where the machine takes no gradient: none can
   *   have landed there.
   * - **an ERG target** (hand-set, a workout's): the machine's floor, as #2348
   *   does — at or below that target, so never a raise — with a flat road to
   *   fall back on if the machine refuses it. A floor above
   *   {@link FLOOR_EASE_CEILING} is not trusted as an ease: a flat road
   *   where the machine takes one; otherwise the floor only under a CONFIRMED
   *   higher target, where it is provably a step down (owner, 2026-12-15),
   *   and else nothing and a notice.
   * - **nothing known**: nothing written by this app, a write that failed, or
   *   control or the link gone since. The Stop goes alone.
   *
   * ⚠️ Where a forget holds control back (#721) a flat road waits like every
   * gradient, and the release must not, so it sends the Stop alone.
   */
  const releaseEaseFor = (
    client: TrainerControl,
    stepDown: { readonly to: Watts; readonly floor: Watts } | undefined,
  ): ReleaseEase | undefined => {
    const entry = [...sensors.values()].find((each) => each.trainer?.control === client);
    const connection = entry?.trainer;
    if (entry === undefined || connection === undefined) {
      return undefined;
    }
    const last: LastSetpoint | undefined =
      stepDown === undefined ? lastSetpointOf(entry.device.identity.id) : { kind: 'erg' };
    if (last === undefined) {
      return undefined;
    }
    const floor = stepDown?.to ?? connection.powerRange.minimum;
    const flatAllowed = connection.canSimulate && !mustWaitForForget(client, 'gradient');
    const floorEase = (fallbackFlat: boolean): ReleaseEase => ({
      kind: 'floor',
      to: floor,
      floor: stepDown?.floor ?? floor,
      fallbackFlat,
    });
    if (last.kind === 'gradient') {
      // A gradient cannot have landed on a machine that takes none, so a
      // flat road or nothing.
      return flatAllowed ? { kind: 'flat' } : undefined;
    }
    // At or below every ERG target the machine can have taken: it refuses one
    // under its own floor, and a refused write is not remembered.
    if (floor <= FLOOR_EASE_CEILING) {
      return floorEase(flatAllowed);
    }
    if (flatAllowed) {
      return { kind: 'flat' };
    }
    // The owner's ruling of 2026-12-15: a floor over the ceiling is still
    // written where the machine has CONFIRMED a target above it, because it
    // is then provably a step down. Otherwise the Stop goes alone, and says so.
    const holding = client.targetPower();
    return holding.kind === 'confirmed' && holding.target > floor
      ? floorEase(false)
      : { kind: 'over-ceiling' };
  };
  /** {@link beginRelease} with the ease it chooses itself: every release but a workout's. */
  const releaseTrainer = (client: TrainerControl): Promise<TrainerRelease> =>
    beginRelease(client).stop;

  /** Whether any **connected** sensor supplies this channel. */
  const isPaired = (capability: MeasurementCapability): boolean =>
    [...sensors.values()].some(
      (entry) => entry.state === 'connected' && entry.device.capabilities.has(capability),
    );

  /**
   * Put a sentence on {@link RideSnapshot.pairingError} without overwriting a
   * newer one — #712.
   *
   * Every pairing and every Forget CLEARS the error when it starts, and writes
   * its own only when it finishes, after an `await`. So whatever is there when
   * a sentence lands was written by something that FINISHED in between, and
   * it is kept, with this sentence after it. That is order of finishing, not
   * of pressing: a Pair whose chooser opened before a Forget was pressed can
   * fail after the Forget's sentence landed, and then the older action's
   * sentence comes second. Either way nothing is lost — each sentence names a
   * different thing to do, and the rider reads both. A Forget that finishes
   * cleanly writes nothing, so it cannot clear anybody's error.
   */
  const tell = (sentence: string): void => {
    pairingError = pairingError === undefined ? sentence : `${pairingError} ${sentence}`;
    changed();
  };

  /**
   * A device a forget is starting on — @see forgetting, @see choosing. Returns
   * the function that says this forget is done; calling it twice is harmless.
   */
  const startForgetting = (
    id: DeviceId,
    forgotten: { readonly device: SensorDevice; readonly role: PairingRole },
  ): (() => void) => {
    let settle: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    // #721: trainer control is held back from here, not from #716's bound.
    const trainer = isOrOffersATrainer(forgotten);
    if (trainer) {
      trainerForgetsInProgress.add(pending);
      trainerForgetsBegun += 1;
    }
    let marks = forgetting.get(id);
    if (marks === undefined) {
      marks = new Set();
      forgetting.set(id, marks);
    }
    const own = marks;
    own.add(pending);
    for (const overlapped of choosing) {
      overlapped.add(id);
    }
    return () => {
      settle();
      own.delete(pending);
      if (own.size === 0 && forgetting.get(id) === own) {
        forgetting.delete(id);
      }
      if (trainerForgetsInProgress.delete(pending)) {
        // A forget that ran out of time is in `lateTrainerForgets` by now,
        // so this ends the hold only when nothing of it is still running.
        holdMayHaveEnded();
        changed();
      }
    };
  };

  /** Every forget of `id` in progress now, settled — they never reject. */
  const forgetsInProgress = (id: DeviceId): Promise<unknown> =>
    Promise.all([...(forgetting.get(id) ?? [])]);

  const describe = (error: unknown): string => {
    if (isSensorError(error)) {
      return error.message;
    }
    return error instanceof Error ? error.message : String(error);
  };

  /**
   * The recording's own clock while it records — #2451: where a span in the
   * draft begins and ends, the clock its samples are stamped by. `undefined`
   * while nothing records, paused included: road ridden then is not the
   * saved ride's.
   */
  const draftClock = (): UnixSeconds | undefined =>
    phase === 'recording' ? recorder?.session.timeline : undefined;

  /** Where the recording is now, on its own clock: both halves off the session. */
  const markOf = (current: Recorder): LapMark => ({
    at: current.session.timeline,
    movingTime: current.session.movingTime,
  });

  /**
   * A lap taken by hand from {@link manualFrom} to `to` — #1318: kept as the
   * recorder keeps a course lap, and its figures worked out over the lap's
   * OWN slots (`noteCourseLine`'s reason: never a copy of the whole ride).
   * `undefined` with no lap in progress, or none of any length.
   *
   * ⚠️ **`figures` is worked out only when asked for** (#1318's review): the
   * tick reads `kept` alone, every second, for the recorder's next header,
   * and the lap's averages over every channel each second would be work the
   * size of the lap, thrown away. Only a lap that ends asks for them.
   */
  const handLap = (
    current: Recorder,
    to: LapMark,
    partial: boolean,
  ): { readonly kept: RecordedCourseLap; readonly figures: () => LapFigures } | undefined => {
    const from = manualFrom;
    const startedAt = current.session.startedAt;
    if (from === undefined || startedAt === undefined || !(to.at > from.at)) {
      return undefined;
    }
    const grid = {
      startedAt,
      sampleInterval: current.sampleInterval,
      sampleCount: current.session.sampleCount,
    };
    const slots = lapSlots(grid, from, to);
    const own = current.session.slice(slots.first, slots.end);
    const kept = riddenLap(
      from,
      to,
      recordedStretch({ sampleInterval: current.sampleInterval, channels: own.channels }, partial),
    );
    return {
      kept,
      figures: () =>
        lapFiguresOf(
          { ...grid, sampleCount: own.sampleCount, channels: own.channels },
          kept,
          own.fromIndex,
        ),
    };
  };

  /** End the lap taken by hand that is in progress at `to`, and begin the next there. */
  const endHandLap = (current: Recorder, to: LapMark): boolean => {
    const lap = handLap(current, to, false);
    if (lap === undefined) {
      return false;
    }
    current.noteCourseLap(lap.kept);
    const figures = lap.figures();
    courseLaps = [...courseLaps, figures];
    lastManualLap = { number: current.courseLaps.length, lap: figures };
    manualFrom = to;
    manualLapsTaken = true;
    return true;
  };

  /**
   * The rider the HUD's calorie estimate is worked out with — #2434. Read
   * through the save port's own reader (`RideSavePort.calorieRider`) as the
   * recording starts, resumes or is continued, and set to the rider the save
   * read as it saves, so the HUD's last figure is the saved one. Empty until
   * the read lands, which costs a heart-rate ride its figure for that moment
   * and a ride with power nothing.
   */
  let liveRider: CalorieRider = {};

  /**
   * #2076: the ride's totals, worked out again only when the recording has
   * moved on — a new sample, or a lap kept or advanced — or, since #2434, the
   * rider the calorie estimate is worked out with has been read again. A
   * snapshot is built for every reading and every tick, so this is what holds
   * the totals to once a sample: once a second. Since #2283 each of those
   * folds in the samples since the last one (`RunningRideTotals`), where it
   * copied the whole recording's channels, a cost that grew with the ride.
   */
  let totalsMemo:
    | {
        readonly recorder: Recorder;
        readonly samples: number;
        readonly laps: readonly RecordedCourseLap[];
        readonly open: RecordedCourseLap | undefined;
        readonly rider: CalorieRider;
        readonly running: RunningRideTotals;
        readonly totals: RideTotals;
      }
    | undefined;
  const totalsOf = (current: Recorder | undefined): RideTotals | undefined => {
    if (current === undefined) return undefined;
    const samples = current.session.sampleCount;
    const laps = current.courseLaps;
    const open = current.openCourseLap;
    if (
      totalsMemo?.recorder !== current ||
      totalsMemo.samples !== samples ||
      totalsMemo.laps !== laps ||
      totalsMemo.open !== open ||
      totalsMemo.rider !== liveRider
    ) {
      const ridden = open === undefined ? laps : [...laps, open];
      // The same recording and rider go on with the fold they have; another
      // starts again from the first sample.
      const running =
        totalsMemo?.recorder === current && totalsMemo.rider === liveRider
          ? totalsMemo.running
          : new RunningRideTotals(current.session, current.sampleInterval, liveRider);
      totalsMemo = {
        recorder: current,
        samples,
        laps,
        open,
        rider: liveRider,
        running,
        totals: running.totals(ridden),
      };
    }
    return totalsMemo.totals;
  };

  /**
   * #2077: `powerZoneTime`, worked out again only when the recording or the
   * threshold moves on; since #2283 from the samples since the last time, as
   * {@link totalsMemo} is.
   */
  let zoneTimeMemo:
    | {
        readonly recorder: Recorder;
        readonly samples: number;
        readonly threshold: Watts;
        readonly running: RunningPowerZoneTime;
        readonly time: TimeInZones;
      }
    | undefined;
  const zoneTimeOf = (current: Recorder | undefined, threshold: Watts): TimeInZones | undefined => {
    if (current === undefined) return undefined;
    const samples = current.session.sampleCount;
    if (
      zoneTimeMemo?.recorder !== current ||
      zoneTimeMemo.samples !== samples ||
      zoneTimeMemo.threshold !== threshold
    ) {
      const running =
        zoneTimeMemo?.recorder === current && zoneTimeMemo.threshold === threshold
          ? zoneTimeMemo.running
          : new RunningPowerZoneTime(
              current.session,
              powerZones(threshold),
              current.sampleInterval,
            );
      zoneTimeMemo = { recorder: current, samples, threshold, running, time: running.time() };
    }
    return zoneTimeMemo.time;
  };

  /**
   * #2263: the lap in progress's average power, folded from the samples since
   * the last time (`RunningLapPower`) and worked out again only when the
   * recording has moved on, as {@link totalsMemo} is. A lap begun again, or
   * another recording, is a new fold.
   */
  let lapPowerMemo:
    | {
        readonly recorder: Recorder;
        readonly from: LapMark;
        readonly samples: number;
        readonly end: number;
        readonly running: RunningLapPower;
        readonly average: Watts | undefined;
      }
    | undefined;
  const lapPowerOf = (current: Recorder | undefined): Watts | undefined => {
    const from = lapFrom;
    const startedAt = current?.session.startedAt;
    if (current === undefined || from === undefined || startedAt === undefined) return undefined;
    const samples = current.session.sampleCount;
    // The slots the lap would own were the line crossed now: the rule its
    // figure is worked out by when it ends, so the two are one number.
    const slots = lapSlots(
      { startedAt, sampleInterval: current.sampleInterval, sampleCount: samples },
      from,
      markOf(current),
    );
    if (
      lapPowerMemo?.recorder !== current ||
      lapPowerMemo.from !== from ||
      lapPowerMemo.samples !== samples ||
      lapPowerMemo.end !== slots.end
    ) {
      const running =
        lapPowerMemo?.recorder === current && lapPowerMemo.from === from
          ? lapPowerMemo.running
          : // The lap's first slot, uncapped: a slot not yet kept is still its first.
            new RunningLapPower(
              current.session,
              Math.floor((from.at - startedAt) / current.sampleInterval),
            );
      lapPowerMemo = {
        recorder: current,
        from,
        samples,
        end: slots.end,
        running,
        average: running.average(slots.end),
      };
    }
    return lapPowerMemo.average;
  };

  const buildSnapshot = (): RideSnapshot => {
    const trainer = trainerEntry();
    const paired = pairedTrainerEntry();
    const connection = trainer?.trainer;
    const session = recorder?.session;
    return {
      phase,
      stopArmed,
      discardArmed,
      touchLocked,
      startedAt: session?.startedAt,
      elapsedSeconds: session?.elapsedTime ?? 0,
      movingSeconds: session?.movingTime ?? 0,
      courseLapSeconds:
        lapFrom === undefined || session === undefined
          ? undefined
          : Math.max(0, session.movingTime - lapFrom.movingTime),
      courseLapAveragePower: lapPowerOf(recorder),
      manualLap: {
        available: session !== undefined && rideInProgress(phase) && manualFrom !== undefined,
        last: lastManualLap,
      },
      sampleCount: session?.sampleCount ?? 0,
      totals: totalsOf(recorder),
      metrics: RIDE_METRIC_IDS.map((id) => ({
        id,
        state: metricStateFor(
          latest.get(METRIC_CAPABILITY[id]),
          isPaired(METRIC_CAPABILITY[id]),
          clock,
          staleAfterSeconds,
        ),
      })),
      sensors: [...sensors.values()].map((entry) => ({
        id: entry.device.identity.id,
        // #2133: an empty or whitespace-only advertised name is no name, so
        // the row never reads ": Connected" and "Forget ".
        name:
          entry.device.name === undefined || entry.device.name.trim() === ''
            ? 'Unnamed sensor'
            : entry.device.name,
        role: entry.role,
        capabilities: [...entry.device.capabilities].filter(
          (capability): capability is MeasurementCapability => capability !== 'trainer-control',
        ),
        // #2669: a link being got back reads as that, never as "link lost —
        // forget it and pair it again", which would send the rider to undo
        // the reconnect.
        state:
          entry.retry !== undefined && entry.state !== 'connected' ? 'reconnecting' : entry.state,
        readings: RIDE_METRIC_IDS.filter((metric) =>
          entry.device.capabilities.has(METRIC_CAPABILITY[metric]),
        ).map((metric) => ({
          id: metric,
          state: metricStateFor(
            latestByDevice.get(entry.device.identity.id)?.get(METRIC_CAPABILITY[metric]),
            entry.state === 'connected',
            clock,
            staleAfterSeconds,
          ),
        })),
      })),
      workout: workoutSnapshot(),
      trainer: {
        paired: paired !== undefined,
        controllable: connection !== undefined,
        controlChoice: paired?.controlChoice ?? NO_TRAINER_CONTROL,
        canSetPower: connection?.canSetPower ?? false,
        canSimulate: connection?.canSimulate ?? false,
        powerRange: connection?.powerRange,
        hasControl: control()?.hasControl() ?? false,
        controlNotAskedFor: controlIsForTheOwedStop(),
        target: control()?.targetPower() ?? { kind: 'none' },
        requested,
        lost: controlLost,
        refusal,
        releaseFault,
        easedOffTo,
        ergRescue: manual?.erg.rescue(),
        // #655: only while that press is still what the rescue is holding.
        ergHeld:
          held !== undefined && manual?.erg.rescue()?.pending === held.target ? held : undefined,
      },
      storage: recorder?.storageState ?? 'ok',
      saveState,
      stopping: finishing,
      saveError,
      savedActivityId,
      savedRide,
      resultAnnounced,
      thresholdOffer,
      leftover,
      recoverable,
      unreadableRecordings: unreadable,
      recordingSession: recorder?.sessionId,
      pairingError,
      connectionsRemaining: Math.max(
        0,
        transport.traits.maxConcurrentConnections -
          [...sensors.values()].filter((entry) => entry.state === 'connected').length,
      ),
      notificationNotice,
      keepAliveFailed,
    };
  };

  /**
   * Copy the engine's own state onto the screen's phase — **in both
   * directions**.
   *
   * ⚠️ The engine pauses itself after ten seconds with no movement signal *and
   * ends that pause itself* on the first moving reading
   * (`RecordingSession.observe`). A mirror that only ever wrote `paused` — the
   * shape this had until #49's review — sticks there for the rest of the ride:
   * the recording carries on, moving time climbs, and the screen keeps offering
   * Resume, whose handler the controller refuses because the session is already
   * recording. Pause is unreachable for the same reason, being the other arm of
   * the same branch.
   *
   * A *manual* pause is safe from this: the engine never wakes one, so the
   * mirror reads `paused` back and the phase stays where the rider put it.
   *
   * Written out rather than as `state === 'paused' ? 'paused' : 'recording'` so
   * that no engine state the caller has not thought about can be mapped onto
   * `recording` by falling through.
   */
  const syncPhaseWithEngine = (): void => {
    if (recorder === undefined || (phase !== 'recording' && phase !== 'paused')) {
      return;
    }
    const engine = recorder.session.state;
    if (engine === 'paused' || engine === 'recording') {
      phase = engine;
    }
  };

  // --- Measurements ---------------------------------------------------------

  const onMeasurement = (measurement: SensorMeasurement): void => {
    const reading: LatestReading = { value: valueOf(measurement), at: measurement.at };
    latest.set(measurement.capability, reading);
    // #2045: and against the device that sent it, for Home's sensor module.
    const source = measurement.device.id;
    const mine = latestByDevice.get(source) ?? new Map<MeasurementCapability, LatestReading>();
    mine.set(measurement.capability, reading);
    latestByDevice.set(source, mine);
    // Into the recorder as well as onto the screen, and through the same call:
    // a screen that showed a reading the recorder never saw would be the
    // "wrong layer" defect in its most visible form.
    recorder?.observe(measurement);
    // And into the workout, which needs cadence and nothing else: the ERG
    // spiral rule is a trend over cadence while a target is held. Fed from the
    // same call as the recorder for that call's reason — a workout that eased
    // a target off a reading the recorder never saw would be deciding from a
    // stream nothing else can audit.
    if (measurement.capability === 'cadence') {
      const reading = { at: seconds(measurement.at), cadence: measurement.cadence };
      workout?.session.observeCadence(reading);
      // #567: a hand-set target gets the same rule, from the same stream.
      manual?.erg.observeCadence(reading);
    }
    // #3620: and power, the spiral rule's fallback when no cadence is heard,
    // on the same clock and from the same call. Only a reading that ARRIVED is
    // passed: a trainer gone quiet passes nothing, which the rule reads as
    // silence past the stale limit.
    if (measurement.capability === 'power') {
      workout?.session.observePower({ at: seconds(measurement.at), power: measurement.power });
    }
    // #1240: and heart rate, for the heart-rate hold — from the same call, for
    // the recorder's reason. Only a reading that ARRIVED is passed: a strap
    // that drops passes nothing, which the hold reads as silence and never as
    // a zero (ADR 0048 H7).
    if (measurement.capability === 'heart-rate') {
      workout?.session.observeHeartRate({
        at: seconds(measurement.at),
        bpm: measurement.heartRate,
      });
    }
    // The reading is what wakes an automatic pause, so the phase moves with it
    // rather than on the next tick: for that second the screen would otherwise
    // offer a Resume the controller refuses.
    syncPhaseWithEngine();
    // #2669: after the phase has moved, so a rider pedalling out of an
    // automatic pause carries a held workout on with the same reading.
    if (measurement.capability === 'cadence' && measurement.cadence > STOPPED_CADENCE) {
      void carryOnWorkout();
    }
    changed();
  };

  // --- Pairing --------------------------------------------------------------

  /**
   * Pair `device` as `role`. Resolves `true` when it paired, and `false` when
   * the pairing was abandoned under it (#713) — Forget pressed, or the
   * controller disposed — so `pair` does not go on as though a sensor had
   * paired (#718's review). Rejects with what went wrong otherwise.
   */
  const attach = async (device: SensorDevice, role: PairingRole): Promise<boolean> => {
    const id = device.identity.id;
    const entry: SensorEntry = {
      device,
      role,
      release: [],
      measurements: [],
      state: transport.connectionState(id),
      trainer: undefined,
      controlChoice: NO_TRAINER_CONTROL,
      pairing: (pairingsMade += 1),
      retry: undefined,
    };
    // #2045: a new pairing starts with no reading of its own, so a device
    // forgotten and paired again never shows what it read the last time.
    latestByDevice.delete(id);
    sensors.set(id, entry);
    try {
      await wire(entry);
    } catch (error) {
      if (sensors.get(id) !== entry) {
        // #713: Forget was pressed (or the controller disposed) while this
        // pairing was still wiring. `unpair` has detached the entry, taken the
        // row away and forgotten the device, so there is nothing left to
        // undo but whatever `wire` acquired since — and no pairing error to
        // report: the rider asked for this. A connect or a subscribe that
        // FAILED because the transport had just forgotten the device lands
        // here too, and neither forgets it a second time nor names a fault.
        // ⚠️ And `sensors.delete` is not called: by now the id may belong to
        // a newer pairing of the same device.
        try {
          detach(entry);
        } catch {
          // Every step has run; the entry is unlisted, and nobody asked.
        }
        return false;
      }
      // A connect or a subscribe that failed leaves nothing on screen. Half a
      // sensor — listed, named, and delivering nothing — is the state a rider
      // cannot tell from a working one.
      try {
        detach(entry);
      } catch {
        // #706: an unsubscribe that throws must not skip the removal and the
        // forget below, and must not replace the pairing error — which is
        // what went wrong, and what the rider can act on. `detach` has run
        // every one of its steps by the time it throws.
      }
      sensors.delete(id);
      // And the transport lets go of it too (#659's review). Nothing here
      // holds control yet — that is a separate press — so there is nothing to
      // release. A record left behind would go on counting against the
      // Capacitor transport's connection budget for the rest of the session,
      // and the way back is the chooser either way.
      // #712: marked as being forgotten while it is, for the reason `unpair`
      // marks it — a second Pair choosing it now would be revoked by this.
      const pairingsBefore = pairingsMade;
      const forgotten = startForgetting(id, entry);
      try {
        // #718's review: a trainer whose clean-up forget runs out of time
        // holds control back like one the rider forgot.
        await transport.forget(id).catch((failure: unknown) => {
          lateForget(failure, entry, pairingsBefore);
        });
      } finally {
        forgotten();
      }
      throw error;
    }
    changed();
    return true;
  };

  /**
   * Everything that needs a link. Separated so `attach` can undo all of it.
   *
   * ⚠️ **The entry is listed before this finishes, so Forget can land between
   * any two of its awaits** (#713). `unpair` then detaches the entry and
   * deletes the row, and whatever an await here hands back afterwards — a
   * subscription, a control client and its `onControlLost` — would be pushed
   * onto an entry nothing will ever detach again. So after every await the
   * entry is checked against the list, and one that has left it ends with
   * {@link PairingAbandoned}: `attach` detaches it once more, which lets go of
   * exactly what arrived late, and reports nothing.
   *
   * A control client that arrives late is CLOSED, not released: it has never
   * held control. Control is asked for by a separate press
   * (`requestTrainerControl`, a thing the rider does — rule 2 at the top of
   * the file), which reaches only a LISTED entry's trainer, and opening a
   * client asks for nothing — so it cannot be holding resistance, and a Stop
   * would be a write to a machine this app never told anything. The #713 test
   * reads the control point's writes to hold that.
   */
  const wire = async (entry: SensorEntry): Promise<void> => {
    const id = entry.device.identity.id;
    const stillWanted = (): void => {
      if (sensors.get(id) !== entry) {
        throw new PairingAbandoned();
      }
    };
    entry.release.push(
      transport.observeConnectionState(id, (state) => {
        const previous = entry.state;
        entry.state = state;
        // The link, not the subscription. #43's client ends control permission
        // with the connection (FTMS §4.16.2.1) and cannot know the link went
        // unless it is told, so a target it had confirmed would stay on screen
        // as confirmed for the rest of the ride.
        if (state !== 'connected' && previous === 'connected') {
          entry.trainer?.control.linkLost();
        }
        if (state === 'connected' && previous !== 'connected') {
          entry.trainer?.control.linkRestored();
        }
        // #2669: a link that DROPPED is got back with no chooser, where this
        // platform can. Only from `connected`: a connect that failed is the
        // try's own to reschedule (@see reconnect), and a Forget releases
        // this observer before it lets the link go, so it never lands here.
        if (
          remembered !== undefined &&
          state === 'disconnected' &&
          previous === 'connected' &&
          sensors.get(id) === entry &&
          !disposed
        ) {
          entry.retry ??= { attempt: 0, at: now() + backoffSeconds(0), running: false };
          // And a workout riding on this trainer waits for it, writing nothing.
          if (workoutRidesOn(entry)) {
            holdWorkoutForReconnect();
          }
        }
        changed();
      }),
    );

    await transport.connect(id);
    stillWanted();
    entry.state = transport.connectionState(id);

    for (const capability of entry.device.capabilities) {
      if (capability === 'trainer-control') {
        continue;
      }
      entry.measurements.push(await transport.subscribe(id, capability, onMeasurement));
      stillWanted();
    }

    if (entry.role === 'trainer' && openTrainer !== undefined) {
      // #721: the client's own Request Control on a `0xFF` is held back with
      // the rider's, and #4282: allowed only so many times a ride.
      // @see mayReacquireControl
      const attachment = await openTrainer(id, { mayReacquireControl });
      // ⚠️ Recorded whether or not a connection came back. It is the half that
      // says *"this machine has a control point and this program will not use
      // it"*, which is the one state the screen could not describe before #370.
      entry.controlChoice = attachment.choice;
      const connection = attachment.connection;
      if (connection !== undefined) {
        entry.trainer = connection;
        // A loss belongs to the connection it was reported on; a trainer paired
        // afresh starts with none (#1435).
        controlLost = undefined;
        entry.release.push(
          connection.control.onControlLost((reason) => {
            controlLost = reason;
            // #4297: taken from a trainer whose rider had asked for control.
            // The client reports a loss whether or not it held control, so a
            // trainer the rider never took is not counted. No phase check:
            // a loss while idle or after the ride has stopped does set this,
            // and that is harmless. The only read is
            // `releaseAtTheEndOfTheRide`, at the end of a ride, and every way
            // into a ride (`start` and `continueRecovered`) clears this first
            // through `beginTheRidesTrainerControl`, so such a loss is gone
            // before any read.
            if (askedForByTheRider.has(connection.control)) {
              controlTakenDuringRide = id;
            }
            // Control or the link went: whatever the machine holds from here
            // is not known to be what this app last wrote, so a release eases
            // by nothing until this app writes again (@see lastSetpoint).
            forgetSetpoint(id, true);
            endTheWalkOnALoss(entry, connection.control, reason);
            // ⚠️ The workout pauses and keeps everything, which is #14's
            // "a disconnect preserves rather than loses the session". It is
            // NOT ended: control lost is a thing a rider takes back, and a
            // workout that ended here would make a momentary dropout into a
            // session they have to restart from the beginning.
            // `now()` for `startWorkout`'s reason: a control-loss indication
            // arrives between ticks, so the cached clock is behind it.
            workout?.session.linkLost(rideSeconds(now()));
            // #567: a hand-set target ends with control. Its rescue would only
            // be refused, and the rider sets a target again once control is back.
            endManualErg();
            // The requested setpoint is dropped rather than left pending: the
            // procedure it belonged to has been rejected, and a screen still
            // saying "requested 250 W" would be waiting for an answer that
            // cannot arrive.
            requested = undefined;
            changed();
          }),
        );
      }
      stillWanted();
      // #4297: the trainer an ended ride owes a Stop is back.
      if (stopOwedTo === id) {
        // ⚠️ #4317: dropped, not paid, while a game ride is open. A game ride
        // with no recording under it does not pass through `start`, so nothing
        // else drops the debt; paid, its Request Control would be a machine
        // taken in the middle of a ride whose rider never asked for it. The end
        // of the ride's RELEASE_INCOMPLETE stays on screen, as when the next
        // ride drops it. Here and not in `payOwedStop` (#4551): the end of a
        // ride has said nothing yet, so it always pays or says why not.
        if (gameRideOpen) {
          stopOwedTo = undefined;
        } else {
          void payOwedStop(entry);
        }
      }
    }
  };

  /**
   * One try at getting a listed sensor's link back with no chooser — #2669.
   * Used for a link that dropped and for a sensor remembered from the last
   * time the app was open; either way the entry stays listed, saying
   * *Reconnecting…*, until a try connects or the rider forgets it.
   *
   * ⚠️ **Everything the link had is let go and wired afresh**, through the one
   * {@link wire} a pairing uses: the measurements, and for a trainer a NEW
   * control client from `openTrainer`. That is the trainer-safety half of
   * #2669, and it is the reason this does not keep the old client: a new
   * client has never been granted control, and opening one asks the machine
   * for nothing — Request Control is a separate press
   * (`requestTrainerControl`, rule 2 at the top of the file) — so nothing a
   * reconnect does can write a target, a slope or a resistance. What the
   * trainer is given next comes from the rider, or from a workout the rider
   * starts, through the paths every target takes (`gatedTargets`,
   * `erg-safety.ts`, the remembered target's age in `trainer-target-memory.ts`).
   * `shell-reconnect.test.ts` reads the control point's writes after a reconnect.
   *
   * ⚠️ **A workout running on the dropped trainer is kept, paused, and
   * writes nothing here** — the owner's ruling of 2026-11-16 ("Trainer
   * reconnect workout should carry on"), which reversed this PR's first
   * answer (end it). Its writes were cut off from every client when the link
   * dropped ({@link holdWorkoutForReconnect}, from the connection observer in
   * {@link wire}), before this closes the old one, and it is
   * handed the NEW one only by {@link carryOnWorkout}, once the rider is
   * pedalling and control has been taken again. The ride carries on recording
   * throughout.
   *
   * ⚠️ **And a ride that ended while the trainer was away sends its Stop**
   * (#4297, the Maintainer decision of 2026-12-12): {@link wire} pays
   * {@link stopOwedTo} — one Request Control and the release, no target.
   *
   * A failed try lets go of whatever it acquired and is put back on
   * {@link RECONNECT_BACKOFF_SECONDS}. One the rider forgot meanwhile ends
   * quietly: `unpair` has done the rest.
   */
  const reconnect = async (entry: SensorEntry, retry: ReconnectTry): Promise<void> => {
    const id = entry.device.identity.id;
    // ⚠️ One try per link at a time, and only the try the entry holds. A second
    // caller — `restoreRemembered` walking its list while `tick` has already
    // started this entry's try — would connect again, subscribe again (every
    // reading twice) and open a second trainer client over the first, which
    // is then never closed. A try that has finished has replaced or cleared
    // `entry.retry`, so a stale one is refused here as well.
    if (retry.running || entry.retry !== retry || sensors.get(id) !== entry || disposed) {
      return;
    }
    retry.running = true;
    try {
      detach(entry);
    } catch {
      // #704: every step has run; what is left is the new wiring below.
    }
    try {
      await wire(entry);
    } catch {
      try {
        detach(entry);
      } catch {
        // As above.
      }
      if (sensors.get(id) !== entry || disposed) {
        // Forgotten (or disposed) while the try was running: nothing to report.
        // ⚠️ And nothing to disconnect: the id may already be a NEW pairing
        // of the same device, made after the Forget, whose link this would cut.
        return;
      }
      // A link that came up and then failed to subscribe is let go, so a
      // sensor is never up and delivering nothing between two tries.
      await transport.disconnect(id).catch(() => undefined);
      if (sensors.get(id) !== entry || disposed) {
        return;
      }
      entry.state = 'disconnected';
      entry.retry = {
        attempt: retry.attempt + 1,
        at: now() + backoffSeconds(retry.attempt + 1),
        running: false,
      };
      changed();
      return;
    }
    entry.retry = undefined;
    // #2669: the trainer a held workout was riding on is back. Still nothing
    // is written: the workout waits for the rider to pedal (@see carryOnWorkout).
    if (
      workout?.carryOn?.stage === 'reconnecting' &&
      entry.trainer !== undefined &&
      trainerEntry() === entry
    ) {
      workout.carryOn = { stage: 'pedal' };
    }
    changed();
  };

  /**
   * Whether the running workout writes to `entry`'s trainer connection —
   * #2669. False for a workout already held for a reconnect: it writes to
   * nothing.
   */
  const workoutRidesOn = (entry: SensorEntry): boolean =>
    workout !== undefined &&
    entry.trainer !== undefined &&
    workout.trainer.current === entry.trainer;

  /**
   * Hold the workout while its trainer is got back — #2669. Paused where it
   * was (the player keeps the block and the time left: `player.ts`
   * §`linkLost`), and cut off from every client, so that nothing it asks for
   * — a target, an ease, a release — can reach the old client or the new one.
   * Only {@link carryOnWorkout} gives it a trainer again.
   */
  const holdWorkoutForReconnect = (): void => {
    if (workout === undefined) {
      return;
    }
    // Usually done already, by the old client's `onControlLost`; again here
    // because a client that held no control raises none, and the player must
    // be paused whatever the client said.
    workout.session.linkLost(rideSeconds(now()));
    workout.trainer.current = undefined;
    workout.carryOn = { stage: 'reconnecting' };
    changed();
  };

  /**
   * Carry the held workout on — #2669, the owner's ruling of 2026-11-16,
   * which made it gentle in four ways, all of them here or below:
   *
   * 1. **Pedalling first.** Called on a cadence reading above
   *    `STOPPED_CADENCE` (@see onMeasurement) and on nothing else, so nothing
   *    — not even Request Control — reaches the trainer before the rider is
   *    pedalling on it again. Not while the ride is paused by the rider.
   * 2. **Control through the rider's own path**,
   *    {@link RideController.requestTrainerControl}, with its holds (#718,
   *    #721). The workout had control when it dropped; taking it back is what
   *    carrying on means. A trainer that refuses leaves the workout held
   *    (`refused`), and it is not asked again until the rider takes control
   *    by hand.
   * 3. **A ramp, not a step**: the session's `carryOn`, which caps every
   *    target from the trainer's floor up to the block's over
   *    `CARRY_ON_RAMP_SECONDS`.
   * 4. **Only the workout's own targets.** Nothing here writes a target; the
   *    session does, through the one gated writer. A game ride, a hand-set
   *    target and anything else stay refused while a workout is loaded, as
   *    they always were.
   */
  const carryOnWorkout = async (): Promise<void> => {
    const current = workout;
    const stage = current?.carryOn?.stage;
    if (
      current === undefined ||
      (stage !== 'pedal' && stage !== 'refused') ||
      phase === 'paused' ||
      disposed
    ) {
      return;
    }
    const entry = trainerEntry();
    const connection = entry?.trainer;
    if (entry === undefined || connection === undefined || entry.retry !== undefined) {
      return;
    }
    // A write to the old client still settling would be answered after the
    // session had been handed the new one. It settles in a moment; the next
    // reading tries again.
    if (current.session.state().writing) {
      return;
    }
    const client = connection.control;
    if (!client.hasControl()) {
      if (stage === 'refused') {
        return;
      }
      current.carryOn = { stage: 'asking' };
      changed();
      await controller.requestTrainerControl();
      if (workout !== current || current.carryOn?.stage !== 'asking') {
        return;
      }
      if (entry.trainer !== connection || !client.hasControl()) {
        current.carryOn = { stage: 'refused' };
        changed();
        return;
      }
    }
    current.trainer.current = connection;
    current.carryOn = { stage: 'resumed', at: now() };
    current.session.carryOn(rideSeconds(now()));
    changed();
  };

  /** Every listed sensor whose next try is due by `at`. @see reconnect */
  const reconnectDue = (at: UnixSeconds): void => {
    for (const entry of [...sensors.values()]) {
      const retry = entry.retry;
      if (retry !== undefined && !retry.running && retry.at <= at) {
        void reconnect(entry, retry);
      }
    }
  };

  /**
   * Let a trainer about to be forgotten go, through the ONE release — #659's
   * review, and docs/agents/game.md §4h (#372). Resolves `true` when it may be
   * forgotten: it holds nothing of this app's, or the Stop landed, or control
   * has gone anyway. `false` only when the Stop did not land and control is
   * still held — the machine may be holding resistance, and this app is the
   * only thing that can try again.
   *
   * A workout is ENDED rather than paused: its session's `stop()` releases
   * through {@link releaseTrainer}, and the release below joins that Stop
   * rather than sending a second. A hand-set target and a game ride's
   * gradient are let go by the same call — `releaseTrainer` ends the first,
   * and {@link leaving} refuses the second's further writes.
   *
   * Since #695 `dispose` lets its trainer go through this too, for the same
   * reasons and in the same order; it ignores the answer, because a disposed
   * controller has nobody left to tell.
   */
  const letGoBeforeForgetting = async (entry: SensorEntry): Promise<boolean> => {
    const client = entry.trainer?.control;
    if (client === undefined) {
      return true;
    }
    leaving.add(client);
    try {
      endWorkoutSession();
      if (releasing === undefined && !client.hasControl()) {
        return true;
      }
      let outcome: TrainerRelease | undefined;
      try {
        outcome = await releaseTrainer(client);
      } catch {
        // Recorded on `releaseFault` by `releaseTrainer`.
      }
      return outcome?.kind === 'stopped' || !client.hasControl();
    } finally {
      leaving.delete(client);
    }
  };

  /**
   * Call every one of `releases`, and empty the list, even when one of them
   * throws; the first throw is rethrown once they have all run (#704).
   *
   * ⚠️ `splice(0)` takes them all out of the entry BEFORE the first is called,
   * so a loop that stopped at a throw lost the rest for good: nothing left in
   * the entry could reach them again, and they went on listening.
   */
  const releaseEach = (releases: Unsubscribe[]): void => {
    let failure: { readonly error: unknown } | undefined;
    for (const release of releases.splice(0)) {
      try {
        release();
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure !== undefined) {
      throw failure.error;
    }
  };

  /** Stop listening to a sensor's readings. Idempotent. */
  const unsubscribeMeasurements = (entry: SensorEntry): void => {
    releaseEach(entry.measurements);
  };

  /**
   * Drop every subscription and close the client. Every step runs even when
   * an unsubscribe throws (#704); that throw is rethrown after the client is
   * closed, so a caller that reports it still reports it.
   */
  const detach = (entry: SensorEntry): void => {
    let failure: { readonly error: unknown } | undefined;
    for (const releases of [entry.measurements, entry.release]) {
      try {
        releaseEach(releases);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (manual !== undefined && manual.client === entry.trainer?.control) {
      endManualErg();
    }
    if (entry.trainer !== undefined) {
      detached.add(entry.trainer.control);
      // Let go to be forgotten, or closed: a pairing that follows is a new
      // link, and is eased by nothing it has not been written (@see lastSetpoint).
      forgetSetpoint(entry.device.identity.id, false);
    }
    entry.trainer?.control.close();
    entry.trainer = undefined;
    entry.controlChoice = NO_TRAINER_CONTROL;
    if (failure !== undefined) {
      throw failure.error;
    }
  };

  /**
   * The ride a recorder holds, as the store writes it — one place for a ride
   * finished now, one recovered after a crash, and one a rider discards from
   * the recovery offer (#1431), so the three cannot drift apart.
   */
  const finishedRideOf = (
    port: RideSavePort,
    current: Recorder,
    workoutName: string | undefined,
    outcomeInGame: GhostOutcome | undefined,
    workoutFinished: boolean | undefined,
    replans: readonly ReplanRecord[],
    rider: CalorieRider,
    draft?: Pick<RideFacts, 'drafted' | 'draftSpans'>,
    pacerModel?: PacerModelFact,
    group?: GroupRideFact,
    route?: RouteId,
    draftStrength?: DraftStrengthFact,
  ): FinishedRide | undefined => {
    const series = current.session.series();
    return rideToSave({
      id: port.newActivityId(),
      athleteId: options.athleteId,
      series,
      elapsedTime: current.session.elapsedTime,
      movingTime: current.session.movingTime,
      timeZone: port.timeZone,
      now: now(),
      ...(workoutName === undefined ? {} : { workoutName }),
      // #947: what only this ride knew. A recovered ride passes neither.
      workoutFinished: workoutFinished === true,
      ghostRaced: outcomeInGame !== undefined,
      // #1312. The recorder's own, so a ride finished now and one recovered
      // after a crash are saved with their laps by the one path — and worked
      // out from `series`, the samples this save writes (`recording/laps.ts`).
      laps: { ridden: current.courseLaps, newLapId: port.newLapId },
      // #1244, P9: every re-plan decision made on this ride. None is no key.
      ...(replans.length === 0 ? {} : { replans }),
      // #1328: and how many its checkpoint lost, for a ride recovered from one.
      ...(current.replansDropped === undefined ? {} : { replansDropped: current.replansDropped }),
      // #785: the races this ride was ridden in, as each room said it — the
      // recorder's own, so a ride recovered after a crash keeps them by the
      // one path, as it keeps its laps (#1360's review, B2).
      ...(current.roomRaces.length === 0 ? {} : { races: current.roomRaces }),
      // #2710: the races with AI bots, the recorder's own (memory only).
      ...(current.lapRaces.length === 0 ? {} : { lapRaces: current.lapRaces }),
      // #1319: the recorder's own, so a recovered ride keeps them by this path.
      ...(current.workoutBlocks.length === 0 ? {} : { workoutBlocks: current.workoutBlocks }),
      // #3670: and the threshold they were ridden against, by the same path.
      ...(current.workoutThreshold === undefined
        ? {}
        : { workoutThreshold: current.workoutThreshold }),
      // #1326: the store marks this checkpoint saved in the ride's own
      // transaction, so a crash after the save cannot offer the ride again.
      recordingSession: current.sessionId,
      // #2433: the rider the calorie estimate is frozen with.
      rider,
      // #2451: what only this ride knew of its draft. A recovered ride passes none.
      ...(draft === undefined ? {} : { draft }),
      // #2712: and of its AI pacer. A recovered ride passes none.
      ...(pacerModel === undefined ? {} : { pacerModel }),
      // #3303: and of its group ride. A recovered ride passes none.
      ...(group === undefined ? {} : { groupRide: group }),
      // #4351: and the route the game rode. A recovered ride passes none.
      ...(route === undefined ? {} : { routeId: route }),
      // #4591: and the draft strength it was ridden at in a room. A recovered ride passes none.
      ...(draftStrength === undefined ? {} : { draftStrength }),
      // #3088: the recorder's own, so a recovered ride keeps it by this path.
      ...(current.openWorld ? { openWorld: true } : {}),
    });
  };

  /**
   * The rider the ride's calorie estimate is worked out with — #2433. A port
   * with no reader, a recording with no start, and a read that fails all give
   * none, which costs a heart-rate ride its figure and never costs the save.
   */
  const calorieRiderOf = async (port: RideSavePort, current: Recorder): Promise<CalorieRider> => {
    const startedAt = current.session.startedAt;
    if (port.calorieRider === undefined || startedAt === undefined) {
      return {};
    }
    try {
      return await port.calorieRider(startedAt);
    } catch {
      // A throw before the promise and a rejection after it are the same loss.
      return {};
    }
  };

  /**
   * The rider the save reads (#2433), kept as the HUD's too — #2434 — so the
   * HUD's last *Calories* is worked out with the rider the saved
   * figure was, even when the rider's inputs changed during the ride.
   */
  const savedRider = async (port: RideSavePort, current: Recorder): Promise<CalorieRider> => {
    const rider = await calorieRiderOf(port, current);
    if (recorder === current) {
      liveRider = rider;
    }
    return rider;
  };

  /**
   * Read the rider for the HUD's calorie estimate again — #2434. Never
   * awaited by the transition that asks for it: a slow athlete read must not
   * hold up Start. An answer that lands after the recording has gone is
   * dropped.
   */
  const refreshLiveRider = async (current: Recorder): Promise<void> => {
    const port = options.rideSave;
    if (port === undefined) {
      return;
    }
    const rider = await calorieRiderOf(port, current);
    if (recorder === current && !disposed) {
      liveRider = rider;
      changed();
    }
  };

  /**
   * Turn the finished recording into an activity, then let the checkpoint go.
   *
   * ⚠️ **The discard is last and is conditional, and that ordering is the whole
   * data-safety argument.** Until the activity is on disk the checkpoint is the
   * only copy of the ride — there is no server in this milestone — so a discard
   * that ran first would turn a failed save into a lost ride. A save that fails
   * leaves the checkpoint exactly where it was, which is the recovery path
   * working rather than a duplicate to apologise for.
   *
   * ⚠️ **Never throws.** `confirmStop` awaits it, and a rejection there would
   * leave the ride stopped on screen with nothing saying why.
   */
  const saveTheRide = async (
    current: Recorder | undefined,
    workoutName: string | undefined,
    outcomeInGame: GhostOutcome | undefined,
    workoutFinished?: boolean,
    replans: readonly ReplanRecord[] = [],
  ): Promise<void> => {
    const port = options.rideSave;
    if (port === undefined || current === undefined) {
      return;
    }
    saveState = 'saving';
    saveError = undefined;
    changed();

    const built = finishedRideOf(
      port,
      current,
      workoutName,
      outcomeInGame,
      workoutFinished,
      replans,
      await savedRider(port, current),
      soloDraftFacts(soloDraft, current.session.timeline),
      pacerModelToSave(pacerDecisions, pacerRide),
      groupRide,
      gameRoute,
      roomDraftStrength,
    );
    // #2307: a test's estimate, from the blocks and power this save writes —
    // since #3834 by the read the ride's page makes, from the fact the ride
    // keeps (`estimateOfSavedTest`), so the two show the same number.
    const testFact =
      testInRide === undefined ? undefined : testFactOf(testInRide.test, testInRide.workout);
    const testEstimate =
      testFact === undefined || built === undefined
        ? undefined
        : estimateOfSavedTest(
            testFact,
            {
              blocks: built.activity.rideFacts?.workoutBlocks,
              startedAt: built.streams.startedAt,
              sampleInterval: built.streams.sampleInterval,
              power: built.streams.channels.power,
            },
            // #3835: a gap in the app's pause is never the sensor's.
            appPauses.map((pause) => ({ from: pause.from, to: pause.to ?? now() })),
          );
    // #3834: kept with the ride only where it made a number to set. A refusal
    // keeps no record of the attempt (#3687), and the page offers none.
    const finished =
      built === undefined || testFact === undefined || testEstimate?.estimate.kind === 'refused'
        ? built
        : {
            ...built,
            activity: {
              ...built.activity,
              rideFacts: { ...built.activity.rideFacts, thresholdTest: testFact },
            },
          };
    const outcome = await saveFinishedRide(port.store, finished);

    saveState = outcome.status;
    saveError = outcome.status === 'failed' ? outcome.error.message : undefined;
    savedActivityId = outcome.status === 'saved' ? outcome.id : undefined;
    // #1042: the card's facts are the activity the save WROTE, read off the
    // record rather than recomputed — so the card and the library agree.
    savedRide =
      outcome.status === 'saved' && finished !== undefined
        ? {
            activityId: outcome.id,
            movingTime: finished.activity.movingTime,
            elapsedTime: finished.activity.elapsedTime,
            distance: finished.activity.distance,
            averagePower: finished.activity.averagePower,
            // The figure the ride's page states, from the channel the save
            // wrote (#1049's review: `ride-result.ts` §`statedAverageHeartRate`).
            averageHeartRate: statedAverageHeartRate(finished.streams.channels.heartRate),
            // #2433: the estimate the save WROTE, so the card and the ride's
            // page show the same figure.
            calories: finished.activity.calories,
            gameOutcome: outcomeInGame,
            // #2425: only beside the outcome it was latched with.
            ...(outcomeInGame !== undefined && gameOutcomeDrafted
              ? { gameOutcomeDrafted: true }
              : {}),
            // #2307: a test's estimate, worked out above from what this save wrote.
            ...(testEstimate === undefined ? {} : { thresholdTest: testEstimate }),
          }
        : undefined;
    // The owner's ruling of 2026-12-02 on #3626: an estimate to answer is
    // held apart from the card, so putting the ride away loses no offer. A
    // save with none leaves an earlier unanswered one where it was.
    // #3687: an "at least" is offered too; a refusal never is.
    if (
      savedRide?.thresholdTest !== undefined &&
      savedRide.thresholdTest.estimate.kind !== 'refused'
    ) {
      thresholdOffer = {
        activityId: savedRide.activityId,
        offer: savedRide.thresholdTest,
        answered: false,
      };
    }
    if (outcome.status === 'saved' || outcome.status === 'empty') {
      // ⚠️ **Stamp the link BEFORE the checkpoint goes, and read what the
      // discard answered.** Found by review: `discard()` returns `false` when
      // the delete fails, and ignoring it left a ride that HAD saved sitting on
      // disk as a `stopped` row — which `recovery.ts` reads as "the save
      // failed", offers "Save this ride", and thereby writes a second copy of
      // the same ride under a fresh activity id with nothing deduplicating it.
      // The link is what tells the two apart afterwards. Since #1326 the store
      // has already written it, in the ride's own transaction; `markSaved`
      // keeps the recorder's copy of the header in step, so no later header
      // write can take the link back out.
      if (outcome.status === 'saved') {
        await current.markSaved(outcome.id);
      }
      const gone = await current.discard();
      if (!gone) {
        // The ride IS saved — that is the sentence that matters to a rider, so
        // `saveState` does not become `failed`. What they also need to know is
        // that a leftover will be offered back, and that it is a copy rather
        // than a rescue.
        leftover = true;
      }
    }
    changed();
  };

  /**
   * Re-read what this device is still holding — #212.
   *
   * ⚠️ **A no-op while riding.** The offer is only meaningful on an idle
   * screen, and `recoverableRides` excludes the session in progress anyway;
   * doing both means neither alone is load-bearing.
   */
  const refreshRecoverable = async (): Promise<void> => {
    if (phase === 'recording' || phase === 'paused') {
      return;
    }
    try {
      const listing = await listRecoverableRecordings(store, athleteId);
      // Checked again after the read: *Start a new ride* re-renders the idle
      // screen before this settles, and a rider who presses Start in that gap
      // must not have the offer appear mid-ride (#565's review, item 4). Read
      // through `rideInProgress` because the check above has narrowed `phase`
      // for the compiler, which cannot see the await let it move.
      if (rideInProgress(phase)) {
        return;
      }
      recoverable = recoverableRides(listing.sessions, { excluding: recorder?.sessionId });
      unreadable = unreadableRecordings(listing.unreadable, { excluding: recorder?.sessionId });
    } catch {
      // A store that cannot be read is what "offline" looks like on this
      // device. Offering nothing is honest; throwing out of a refresh the
      // screen calls on mount is not. (One header that will not read is no
      // longer a throw here — #1325: it is in `listing.unreadable`.)
      recoverable = [];
      unreadable = [];
    }
    changed();
  };

  /**
   * Rebuild a recorder from disk, or `undefined` when there is nothing usable.
   *
   * ⚠️ **Catches, and that is the whole point.** `recoverRecording` decodes
   * every chunk and throws `StoreDecodeError` on a corrupt one — and a corrupt
   * recording is still *listed*, because listing reads only the header. Letting
   * the rejection out left such a row impossible to continue, save **or**
   * discard, with no message: a permanent entry in the offer that nothing could
   * clear. Found by review on the #212 work.
   */
  const recoverOne = async (id: RecordingSessionId): Promise<Recorder | undefined> => {
    try {
      const found = await recoverRecorder({ store, athleteId, sessionId: id, presence });
      return found?.recorder;
    } catch {
      return undefined;
    }
  };

  /**
   * Write a ride the rider is discarding from the recovery offer as an
   * activity, then move it straight to Recently deleted — #1431.
   *
   * - `kept`: it is in Recently deleted, and its recording can go.
   * - `nothing`: there is nothing to keep — no samples, a recording that will
   *   not rebuild (which could never be saved either, so it is discarded as
   *   before), or a build with no store to keep it in.
   * - `failed`: the save, or the move, did not go through. The recording must
   *   stay. A save that worked and a move that did not leaves the ride in the
   *   library, and its recording marked saved, so nothing is lost.
   */
  const keepInRecentlyDeleted = async (
    id: RecordingSessionId,
  ): Promise<'kept' | 'nothing' | 'failed'> => {
    const port = options.rideSave;
    const move = port?.store.moveActivityToRecentlyDeleted?.bind(port.store);
    if (port === undefined || move === undefined) {
      return 'nothing';
    }
    const found = await recoverOne(id);
    if (found === undefined) {
      return 'nothing';
    }
    const outcome = await saveFinishedRide(
      port.store,
      // #1328: with the re-plan record its checkpoint carried.
      finishedRideOf(
        port,
        found,
        undefined,
        undefined,
        undefined,
        found.replans,
        await calorieRiderOf(port, found),
      ),
    );
    if (outcome.status === 'empty') {
      return 'nothing';
    }
    if (outcome.status === 'failed') {
      return 'failed';
    }
    const moved = await move(athleteId, outcome.id, now()).catch(() => false);
    return moved ? 'kept' : 'failed';
  };

  // --- The recorder ---------------------------------------------------------

  const recording = (): Recorder => {
    if (recorder === undefined) {
      throw new Error('no recording is in progress');
    }
    return recorder;
  };

  // --- The workout (#14) ----------------------------------------------------

  interface WorkoutInProgress {
    readonly record: WorkoutRecord;
    readonly session: WorkoutSession;
    /** Where in the plan the rider chose to start it — #3616. @see WorkoutChoices.startAt */
    readonly startAt: Seconds;
    /**
     * The trainer connection every write of this workout goes to — #2669.
     * `undefined` while a trainer that dropped is being got back, so nothing
     * the session asks for can reach any machine; a NEW connection once it
     * is back and the workout carries on (@see carryOnWorkout).
     */
    readonly trainer: { current: TrainerConnection | undefined };
    /** Whether a flat road may be written now: `WorkoutTrainer.canRideFlat`, read only. */
    readonly takesAFlatRoad: () => boolean;
    /**
     * Set as {@link endWorkoutSession} ends it, and never cleared: no snapshot
     * shows the workout from then on. Ending its session makes the player
     * `finished` and publishes, as riding to the last second does, so without
     * this a workout the rider ended early was drawn and said as complete — #3669.
     */
    ending?: true;
    /** @see RideWorkoutSnapshot.carryOn. `at` is when it carried on. */
    carryOn:
      | { readonly stage: 'reconnecting' | 'pedal' | 'asking' | 'refused' }
      | { readonly stage: 'resumed'; readonly at: UnixSeconds }
      | undefined;
    /**
     * Re-plans for this workout (#1244): set once the rider's goals and
     * library have been read, and only when they switched re-plans on.
     */
    replan: ReplanSession | undefined;
    /** What the heart-rate hold was given, so the screen can say why one is off (#1240). */
    readonly heartRateHold: HeartRateHoldContext | undefined;
    /** The threshold the session was given, for the graph (#1307). */
    readonly thresholdWatts: number;
    /** #3682: the rider's own threshold, or a test's starting point. */
    readonly against: 'own' | 'starting-point';
    /** The graph's last few minutes (#1307). @see RideWorkoutSnapshot.trace */
    trace: readonly WorkoutTraceSample[];
    /**
     * A threshold test's effort, one reading a second from its first second —
     * #3685: `undefined` for a second with no live reading (a gap is not a
     * zero). Kept beside the trace, which is five minutes long, because the
     * 20-minute test's pace guide is the average over the whole effort. Empty
     * for a workout that is not a test. @see RideTestSnapshot.effort
     */
    effortPower: (number | undefined)[];
    /** This workout's blocks so far, for the ride's page (#1319). @see noteWorkoutBlocks */
    blocks: BlockLog;
    /**
     * How many of the recorder's blocks are earlier workouts', counted when
     * this one first hands its own over. @see noteWorkoutBlocks
     */
    blocksAfter: number | undefined;
    /**
     * The rider's power through the block being ridden so far — #1434: the
     * block's start, and the sum and count of the live readings sampled in
     * it. Kept beside the trace rather than read from it, because the trace
     * is five minutes long and a block may be twenty. @see RideWorkoutSnapshot.blockAverageWatts
     */
    blockPower:
      | {
          readonly startsAt: number;
          readonly sum: number;
          readonly count: number;
          /** The workout's clock at the last reading summed. */
          readonly lastAt: number;
        }
      | undefined;
    /** When {@link workoutTick} last ran — #3842. @see WORKOUT_TICK_GAP_SECONDS */
    lastTickAt: UnixSeconds | undefined;
  }

  /**
   * Keep `log` as `current`'s blocks and hand the recording its blocks: the
   * earlier workouts' as they were, then this one's — #1319. Nothing is
   * handed over while the log has not changed, or with no recording.
   */
  const noteWorkoutBlocks = (current: WorkoutInProgress, log: BlockLog): void => {
    const changedBlocks = log.blocks !== current.blocks.blocks;
    current.blocks = log;
    if (!changedBlocks || recorder === undefined) {
      return;
    }
    if (current.blocksAfter === undefined) {
      current.blocksAfter = recorder.workoutBlocks.length;
      // #3670: the workout's first blocks reach this recording, so does the
      // threshold its targets are sent against. A write to the RECORDING,
      // never to the trainer.
      const threshold = Math.round(current.thresholdWatts);
      if (Number.isSafeInteger(threshold) && threshold > 0) {
        recorder.noteWorkoutThreshold(threshold as Watts);
      }
    }
    recorder.noteWorkoutBlocks([
      ...recorder.workoutBlocks.slice(0, current.blocksAfter),
      ...log.blocks,
    ]);
  };

  /**
   * Hand the recording every re-plan decision made on it so far — #1328: the
   * earlier workouts', then this one's — so a ride recovered after a crash is
   * saved with them. Only when they have changed, and with no recording,
   * nothing: the next call after one starts hands them over.
   */
  const noteReplans = (): void => {
    if (recorder === undefined) {
      return;
    }
    const live = workout?.replan?.records() ?? [];
    const all =
      live.length === 0
        ? replanRecords
        : [...replanRecords, ...live].slice(-RIDE_REPLAN_RECORDS_LIMIT);
    const held = recorder.replans;
    if (all.length !== held.length || all.at(-1) !== held.at(-1) || all[0] !== held[0]) {
      recorder.noteReplans(all);
    }
  };

  /** Whether a heart-rate strap is paired — in any state: a quiet strap is silence, not "none". */
  const heartRateStrapPaired = (): boolean =>
    [...sensors.values()].some((entry) => entry.device.capabilities.has('heart-rate'));

  /**
   * ⚠️ **The workout's clock is the ride's clock**, and that is the join this
   * file exists to make.
   *
   * `createWorkoutPlayer` anchors on whatever instant `start` is given and
   * measures everything from it, so handing it the ride's own `UnixSeconds`
   * makes the workout's elapsed time and the ride's advance from one source.
   * A second clock — a `setInterval` of the workout's own, say — would drift
   * against the one stamping samples, and an hour in the two would disagree
   * about which interval a sample belongs to.
   *
   * The brand is re-entered rather than cast: `Seconds` and `UnixSeconds` are
   * deliberately different types, and what is being said here is "treat this
   * instant as a monotonic reading", which is true and is worth writing down.
   */
  const rideSeconds = (at: UnixSeconds): Seconds => seconds(at);

  /**
   * What a segment points at when the record and the timeline disagree.
   *
   * Unreachable: `expandWorkout` numbers every segment from the block it came
   * from, so the index is always in range. It exists because reading it as
   * `undefined` and rendering nothing would hide a real inconsistency behind an
   * empty line, and a free ride is the block that claims the least.
   */
  const EMPTY_BLOCK: WorkoutBlock = { kind: 'free-ride', seconds: seconds(1) };

  /** What the screen reads about the workout, or `undefined` when none is loaded or it is being ended. */
  const workoutSnapshot = (): RideWorkoutSnapshot | undefined => {
    if (workout === undefined || workout.ending) {
      return undefined;
    }
    const state = workout.session.state();
    const segment = state.player.segment;
    // #1244: a revision waiting for the next block is already the plan a
    // screen shows. The block being ridden is the same in both, so `segment`
    // indexes either. @see RideWorkoutSnapshot.replan
    const plan = workout.session.plan();
    const shown: WorkoutTimeline = plan.waiting ?? plan.riding;
    const replan = workout.replan?.state();
    return {
      name: workout.record.name,
      status: state.player.status,
      elapsedSeconds: state.player.elapsed,
      totalSeconds: shown.totalSeconds,
      timeline: shown,
      holdingWatts: state.holding,
      raisedFromWatts: state.raisedFrom,
      ramping: state.ramping,
      // #1307: the graph's one source for what the trainer holds, and the
      // readings it writes, all live — see each field.
      hasControl: control()?.hasControl() === true,
      targetConfirmed: vouchedHolding(state.holding) !== undefined,
      live: {
        power: liveReading('power', clock),
        heartRate: liveReading('heart-rate', clock),
        cadence: liveReading('cadence', clock),
      },
      blockAverageWatts: blockAverage(workout),
      refused: state.raiseRefused,
      ergSwitch: ergSwitchOf(state),
      flatRoad: state.flatRoad,
      carryOn:
        workout.carryOn === undefined
          ? undefined
          : workout.carryOn.stage === 'asking'
            ? 'pedal'
            : workout.carryOn.stage,
      // The block a rider is in, phrased by the module that phrases them
      // everywhere else — a second wording here would be the ride screen and
      // the library disagreeing about the same block.
      nowRiding:
        segment === undefined
          ? undefined
          : blockText(shown.workout.blocks[segment.block] ?? EMPTY_BLOCK),
      cadence: segment?.cadence,
      done: state.player.status === 'finished' ? blockCounts(workout.blocks) : undefined,
      fault: state.lastFault,
      // #1305's second pass: the session's, which words a relief that lowers
      // nothing as such.
      rescue: state.rescue,
      hold: holdOf(workout, segment),
      thresholdWatts: workout.thresholdWatts,
      against: workout.against,
      test: testOf(workout),
      trace: workout.trace,
      replaced: replan?.replaced,
      replan:
        replan === undefined
          ? undefined
          : {
              waiting: replan.waiting,
              kept: replan.kept,
              notice: replan.notice,
              discarded: replan.discarded,
              off: replan.off,
            },
    };
  };

  /**
   * The ERG switch as offered — #3619, @see RideWorkoutSnapshot.ergSwitch.
   * Switched off, it stays offered on a trainer that has since lost bit 13,
   * so the rider can always switch ERG back on.
   */
  const ergSwitchOf = (state: WorkoutSessionState): 'on' | 'off' | undefined => {
    if (state.player.status !== 'running' && state.player.status !== 'paused') {
      return undefined;
    }
    if (state.ergOff) {
      return 'off';
    }
    // The question *off* is answered by, so it is offered only where it works.
    return workout?.takesAFlatRoad() === true ? 'on' : undefined;
  };

  /**
   * Which threshold test the workout is, where in it the rider is and how its
   * effort ended — #3681, and since #3677 from the test player's own
   * progress: the effort is from its start to where it ended, whether as
   * written or early.
   */
  const testOf = (current: WorkoutInProgress): RideTestSnapshot | undefined => {
    // #3686: the variant ridden, whose blocks the cool-down is counted in.
    const test = thresholdTestRidden(current.record.id, current.against);
    const state = current.session.state();
    if (test === undefined || state.test === undefined) {
      return undefined;
    }
    const { effortStartsAt, effortEndsAt, endedBy } = state.test;
    const elapsed = state.player.elapsed;
    const stage =
      endedBy !== undefined || elapsed >= effortEndsAt
        ? 'cool-down'
        : elapsed >= effortStartsAt
          ? 'effort'
          : 'warm-up';
    // ⚠️ "The trainer has eased off" is true only where the test's cool-down
    // is a free ride. Both built-ins' are, since Owner decision D1 (#3833);
    // a test whose cool-down held a target would make the sentence false.
    const releases = test.template.coolDown[0]?.kind === 'free-ride';
    // #3832: and only once the trainer has confirmed it. Since #3619 the
    // free ride is ridden one of two ways (`session.ts` §"A free ride on a
    // flat road"), and either is the trainer easing off:
    // - the flat road, where the machine takes one: confirmed once the
    //   session says it landed (`flatRoad`). The session clears it on any
    //   later write and on any loss of control (`linkLost`, from
    //   `onControlLost` and `holdWorkoutForReconnect`), so it is never said
    //   of a trainer this app no longer controls;
    // - the ease to the machine's floor (`session.ts` §`ease`), where it does
    //   not or refused the flat road: confirmed when nothing is on the wire,
    //   the cool-down is asking for a release, and the control client vouches
    //   that the trainer holds the floor now.
    // Before that the trainer card's own sentence is the one said.
    const floor = current.trainer.current?.powerRange.minimum;
    const atFloor =
      !state.writing &&
      state.player.intent.kind === 'release' &&
      floor !== undefined &&
      state.holding !== undefined &&
      state.holding <= floor &&
      vouchedHolding(state.holding) !== undefined;
    const released = state.flatRoad || atFloor;
    const over =
      (endedBy === 'stalled' || endedBy === 'done') && releases && released
        ? TEST_OVER_REASON
        : undefined;
    // #3832: the effort's WRITTEN end, where the cool-down is on the timeline
    // the screen draws — blocks counted as the test player counts them.
    const coolDownBlock = test.template.warmUp.length + test.template.mainSet.blocks.length;
    const written = current.session.plan().riding;
    const coolDownStartsAt =
      written.segments.find((segment) => segment.block >= coolDownBlock)?.startsAt ??
      written.totalSeconds;
    return {
      kind: test.kind,
      stage,
      endedBy,
      over,
      coolDownStartsAt,
      // #3685: where the effort is on the workout's clock, and its power.
      effort: { startsAt: effortStartsAt, endsAt: effortEndsAt, power: current.effortPower },
    };
  };

  /**
   * The rider's mean power in the block being ridden, from its start to now,
   * in whole watts — #1434. `undefined` before a live reading has been
   * sampled in it: the sum is dropped in the same tick as the player enters a
   * block (`sampleForGraph`), so it is never another block's.
   */
  const blockAverage = (current: WorkoutInProgress): number | undefined =>
    current.blockPower === undefined
      ? undefined
      : Math.round(current.blockPower.sum / current.blockPower.count);

  /** The player's hold, with why it is off when it is (#1240). */
  const holdOf = (
    current: WorkoutInProgress,
    segment: { readonly hold?: Parameters<typeof holdEligible>[0] | undefined } | undefined,
  ): WorkoutHold | undefined => {
    const hold = current.session.state().player.hold;
    if (hold === undefined) {
      return undefined;
    }
    let off: HoldOff | undefined;
    if (hold.reason === 'ineligible') {
      off =
        current.heartRateHold === undefined
          ? 'thresholds'
          : segment?.hold !== undefined && !holdEligible(segment.hold, current.heartRateHold)
            ? 'range'
            : 'no-strap';
    }
    return { reason: hold.reason, range: hold.range, target: hold.target, off };
  };

  const workoutTick = (at: UnixSeconds): void => {
    if (workout === undefined) {
      return;
    }
    // ⚠️ #3842, trainer control (CLAUDE.md §6). A suspended app runs no tick
    // and writes nothing, so the trainer holds the last target; a clock that
    // ran on through that put the first tick back several steps up a ramp, in
    // one write. The clock stops for the gap instead, so this tick asks for
    // the target the trainer already holds. The session takes off only the
    // part of the gap its clock was running for, so a resume inside it (a
    // paused ride, control taken back) is not wound back.
    const last = workout.lastTickAt;
    if (last !== undefined && at - last > WORKOUT_TICK_GAP_SECONDS) {
      workout.session.suspended(rideSeconds(last), rideSeconds(at));
    }
    workout.lastTickAt = at;
    workout.session.tick(rideSeconds(at));
    sampleForGraph(workout, at);
    logWorkoutBlock(workout);
  };

  /**
   * Where the workout is, block by block, after its tick — #1319: on the
   * recording's own clock and moving time ({@link markOf}), as a lap is.
   * Only while recording: the tick is not run otherwise.
   */
  const logWorkoutBlock = (current: WorkoutInProgress): void => {
    if (recorder === undefined) {
      return;
    }
    const player = current.session.state().player;
    noteWorkoutBlocks(
      current,
      logTick(current.blocks, {
        status: player.status,
        block: player.segment?.block,
        elapsed: player.elapsed,
        timeline: current.session.plan().riding,
        eased: player.rescue !== undefined,
        mark: markOf(recorder),
      }),
    );
  };

  /**
   * `holding` if the trainer is known to hold it NOW: this app has control,
   * and the control client says that very target is `confirmed` — #1313.
   *
   * ⚠️ Control alone is not enough. A workout's `holding` is the session's
   * last acknowledged write, and it outlives a `0xFF`: once control is taken
   * back the client says `none` until the session's next write lands, and
   * for that tick the graph vouched for a target from before the loss.
   */
  const vouchedHolding = (holding: Watts | undefined): Watts | undefined => {
    const client = control();
    if (client?.hasControl() !== true) {
      return undefined;
    }
    const said = client.targetPower();
    return said.kind === 'confirmed' && said.target === holding ? holding : undefined;
  };

  /**
   * A channel's reading if it is live at `at`, by the rule the metric grid
   * shows it under.
   *
   * ⚠️ The SAME rule, link included (#1313). This passed `true` for paired,
   * so for up to {@link METRIC_STALE_AFTER_SECONDS} after a trainer's link
   * dropped the graph said "You 250 W", and drew it, while the grid beside
   * it showed no power at all.
   */
  const liveReading = (capability: MeasurementCapability, at: UnixSeconds): number | undefined => {
    const state = metricStateFor(
      latest.get(capability),
      isPaired(capability),
      at,
      staleAfterSeconds,
    );
    return state.kind === 'live' ? state.value : undefined;
  };

  /**
   * One sample for the workout's graph — #1307. After the session's tick, so
   * it is this second's state; only while the workout is running, so a
   * finished workout adds nothing; and it READS: what the trainer
   * acknowledged, never what was asked, and a reading that is not live as
   * nothing rather than as a zero.
   *
   * ⚠️ The guard's `paused` half is a belt nothing exercises: a paused RIDE
   * does not tick the workout at all, and a workout paused by a lost link is
   * resumed by the tick before this reads it. `controller.test.ts` holds the
   * `finished` half.
   */
  const sampleForGraph = (current: WorkoutInProgress, at: UnixSeconds): void => {
    const state = current.session.state();
    if (state.player.status !== 'running') {
      return;
    }
    const hold = state.player.hold;
    const power = liveReading('power', at);
    // #1434: the block's running sum, dropped when a new block begins and
    // begun on its first live reading — so there is never a sum of nothing. A
    // reading that is not live is not a zero, so it is left out of the mean.
    // A tick at the same instant of the workout's clock adds nothing, so the
    // mean is the trace's one sample a second and not one per tick.
    const segment = state.player.segment;
    const elapsed = state.player.elapsed;
    let summed = current.blockPower;
    if (summed?.startsAt !== segment?.startsAt) {
      summed = undefined;
    }
    if (segment !== undefined && power !== undefined && elapsed > (summed?.lastAt ?? -Infinity)) {
      summed = {
        startsAt: segment.startsAt,
        sum: (summed?.sum ?? 0) + power,
        count: (summed?.count ?? 0) + 1,
        lastAt: elapsed,
      };
    }
    current.blockPower = summed;
    // #3685: a test's effort, one reading a second. The index is the second
    // of the effort, so a second with no reading stays a gap.
    const progress = state.test;
    if (
      progress !== undefined &&
      progress.endedBy === undefined &&
      elapsed >= progress.effortStartsAt &&
      elapsed < progress.effortEndsAt
    ) {
      const second = Math.floor(elapsed - progress.effortStartsAt);
      if (second >= current.effortPower.length) {
        current.effortPower.length = second + 1;
        current.effortPower[second] = power;
      }
    }
    current.trace = withTraceSample(current.trace, {
      at: state.player.elapsed,
      // No control, no confirmed target: `holding` outlives a lost link (the
      // panel says "last set to"), and the graph's lane is the confirmed one.
      // #1313: nor for the tick after control is taken back.
      target: vouchedHolding(state.holding),
      power,
      heartRate: liveReading('heart-rate', at),
      range:
        hold === undefined || hold.reason === 'ineligible'
          ? undefined
          : { low: hold.range.low, high: hold.range.high },
      // What a running hold asked for this second — its own target, before
      // any stall-rescue relief — so the graph can tell a target the hold set
      // from one the trainer holds instead (`workout-graph.ts` §`heldInstead`).
      asked: hold === undefined || hold.reason === 'ineligible' ? undefined : hold.target,
    });
  };

  /**
   * Set re-plans up for a workout that has just started — #1244. The rider's
   * goals and saved workouts are read once, here: the validator bounds every
   * move by the goals, and a swap may only name a workout in that library.
   *
   * ⚠️ **Any failure is no re-plans, and the workout is untouched** (ADR 0048
   * D-9): goals that cannot be read, a library that cannot be listed, no
   * sign-in. The workout was started before this was called and does not
   * wait for it.
   */
  const beginReplans = async (
    current: WorkoutInProgress,
    port: ReplanPort,
    athlete: Parameters<typeof createReplanSession>[0]['athlete'],
    machine: SupportedPowerRange,
  ): Promise<void> => {
    if (!port.replanConnected()) {
      return;
    }
    let goals: Awaited<ReturnType<ReplanPort['replanGoals']>>;
    let library: Awaited<ReturnType<ReplanPort['replanLibrary']>>;
    try {
      [goals, library] = await Promise.all([port.replanGoals(), port.replanLibrary()]);
    } catch {
      return;
    }
    if (goals === 'unreadable') {
      return;
    }
    // ⚠️ `current`, never `workout`: if the rider has started another workout
    // by the time the store answered, this session belongs to the one that
    // was replaced, which nothing ticks any more. It asks for nothing.
    current.replan = createReplanSession({
      loaded: current.record.workout,
      athlete,
      machine: { minimum: machine.minimum, maximum: machine.maximum },
      goals,
      library,
      session: () => port.replanSession(),
      ride: () => {
        const state = current.session.state();
        return {
          // ⚠️ The RIDE's pause as well as the player's. `pause()` sets the
          // phase at once and the workout's player is paused by the next
          // tick; in the second between, an answer would be accepted, shown,
          // and then discarded. A paused ride is paused for P6 from the press.
          status: phase === 'paused' ? 'paused' : state.player.status,
          elapsed: state.player.elapsed,
          rescue: state.player.rescue !== undefined,
          control: control()?.hasControl() === true,
          heartRatePaired: heartRateStrapPaired(),
          power: liveReading('power', clock),
          heartRate: liveReading('heart-rate', clock),
          cadence: liveReading('cadence', clock),
        };
      },
      plan: () => current.session.plan(),
      revise: (timeline) => current.session.revise(timeline),
      keepPlan: () => current.session.keepPlan(),
      clock: () => rideSeconds(now()),
      // #1245's "never more often than every 3 minutes" is said of the ride:
      // the last request's time outlives the workout that sent it.
      asked: {
        last: () => replanLastAskedAt,
        note: (at) => {
          replanLastAskedAt = at;
        },
      },
      onChange: changed,
    });
    // #2841: load the instance's model now, so the first re-plan does not wait
    // for it — for the workout being ridden only, never one already replaced.
    if (workout === current) {
      void warmReplan(() => port.replanSession());
    }
    changed();
  };

  /**
   * End the workout. Its session releases the trainer on the way out, through
   * {@link releaseTrainer} — unless another workout is taking the trainer over,
   * in which case it is `supersede`d: the replacement writes straight on, and a
   * release would mark a trainer the next workout is about to drive.
   */
  const endWorkoutSession = (handover: 'release' | 'replace' = 'release'): void => {
    // Held here, and an ending already under way left to finish: ending the
    // session publishes, and a listener may answer that by ending it again.
    const current = workout;
    if (current === undefined || current.ending) {
      return;
    }
    // #947: read before the session ends, which forgets the player's state.
    if (current.session.state().player.status === 'finished') {
      workoutFinishedInRide = true;
    }
    // #1319: before the session ends too. The block being ridden is cut short
    // and the rest of the plan skipped — as the screen showed it, a revision
    // waiting for the next boundary included.
    // ⚠️ Caught: this is bookkeeping, and it stands before the release.
    if (recorder !== undefined) {
      try {
        const plan = current.session.plan();
        noteWorkoutBlocks(
          current,
          logEnd(current.blocks, plan.waiting ?? plan.riding, markOf(recorder)),
        );
      } catch (error) {
        reportFault("the workout's block log", error);
      }
    }
    // Before the session ends, which publishes. `workout` itself stays until the
    // release is on its way: the guards on other writers read it.
    current.ending = true;
    try {
      if (handover === 'replace') {
        current.session.supersede();
      } else {
        current.session.stop();
      }
      // #1244: AFTER the session has ended, so the release is already on its
      // way and nothing here stands between a Stop and the trainer. A job in
      // flight is cancelled, a waiting move is dropped, and what was decided is
      // kept for the ride (P9).
      if (current.replan !== undefined) {
        current.replan.stop();
        replanRecords = [...replanRecords, ...current.replan.records()].slice(
          -RIDE_REPLAN_RECORDS_LIMIT,
        );
      }
    } catch (error) {
      // The trainer is let go here if the session did not get that far, on a
      // hand-over too: the same one release, joined if it is on its way.
      reportFault('the end of a workout', error);
      const client = current.trainer.current?.control;
      if (client?.hasControl() === true) {
        // Recorded on `releaseFault` by `releaseTrainer`.
        void releaseTrainer(client).catch(() => undefined);
      }
      if (handover === 'replace') {
        throw error;
      }
    } finally {
      // Whatever happened above: a workout left loaded would go on being
      // treated as loaded. Only this one — a listener may have started another
      // while this one ended.
      if (workout === current) {
        workout = undefined;
      }
    }
    noteReplans();
  };

  /**
   * End the ride and save it: *Save ride* ({@link RideController.confirmStop},
   * the question's second press) and, since Owner decision D1 (#3833), a
   * workout's one end action ({@link RideController.finishAndSave}) and a
   * threshold test's cool-down running out. Every guard is its caller's.
   */
  const stopAndSave = async (): Promise<void> => {
    stopArmed = false;
    discardArmed = false;
    // #1432: the lock is for riding. A stopped ride's screen is the result
    // card and *Start a new ride*, which a rider presses off the bike.
    touchLocked = false;
    phase = 'stopped';
    const at = now();
    // The workout first, then the trainer, then the recording.
    //
    // The trainer before the recording IS observable and is asserted:
    // ending a recording while the machine still holds an ERG target leaves
    // a rider pedalling against a resistance nothing on screen is showing
    // any more.
    //
    // ⚠️ The workout before the trainer is **not** observable, and this note
    // is here rather than a contrived test. Both orders end with the machine
    // released — `endWorkoutSession` releases it too — and nothing ticks
    // during the `await`, so no workout write can land in between. It is
    // written this way because the invariant is "no session is running when
    // the trainer is released", and the reverse order holds only as long as
    // that await stays uninterrupted. Mutation-tested: swapping the two
    // leaves the suite green.
    // The name is captured BEFORE the session ends, because ending it clears
    // the workout and a ride named after the session it rode has to read that
    // name while it still exists.
    const ridden = workout?.record.name;
    finishing = true;
    // Published now, not after the first await: the 1 Hz tick and every
    // trainer notification re-render the screen during the release and the
    // flush, and each of those renders must read the ride as still stopping.
    changed();
    try {
      endWorkoutSession();
      await releaseAtTheEndOfTheRide();
      await recording().stop(at);
      // #1318: once *Lap* has been pressed, *Stop* ends the last lap, at the
      // instant the recording ended on its own clock. The header the
      // recorder writes for it is a transaction begun before the save's, on
      // the same store, so it lands first and the save's `savedAs` stands
      // (`controller.test.ts` §"#1318" asks for nothing offered back).
      if (manualLapsTaken) {
        endHandLap(recording(), markOf(recording()));
      }
      changed();
      await saveTheRide(recorder, ridden, gameOutcome, workoutFinishedInRide, replanRecords);
    } catch (error: unknown) {
      // Fail closed (#565's second review). Nothing on today's paths throws
      // here, but if something did before `saveTheRide` set the outcome, the
      // screen would fall back to the previous ride's save state — "Closing
      // the tab is safe now" and a new ride offered over an unsaved
      // recorder. `failed` says neither, and the checkpoint is left for
      // recovery exactly as a refused save leaves it.
      if (saveState !== 'saved') {
        saveState = 'failed';
      }
      throw error;
    } finally {
      finishing = false;
      changed();
    }
  };

  /**
   * D3, #3835: the page hidden opens a stretch the app was paused for, and
   * shown again closes it — only while a ride is recording or paused, which
   * is the only time a threshold test's seconds can be missing.
   */
  const onPageVisibility = (): void => {
    const page = options.page;
    // A hidden page's timers may not run again, so a release still walking up
    // from a descent sends its flat road and its Stop now (@see beginRelease).
    if (page?.visibilityState === 'hidden') {
      releaseWalk?.finish();
    }
    if (page === undefined || (phase !== 'recording' && phase !== 'paused')) {
      return;
    }
    const open = appPauses.at(-1);
    const isOpen = open !== undefined && open.to === undefined;
    if (page.visibilityState === 'hidden') {
      if (!isOpen) appPauses.push({ from: now(), to: undefined });
    } else if (isOpen) {
      open.to = now();
    }
  };
  options.page?.addEventListener('visibilitychange', onPageVisibility);

  const controller: RideController = {
    getSnapshot(): RideSnapshot {
      snapshot ??= buildSnapshot();
      return snapshot;
    },

    powerZoneTime(threshold: Watts): TimeInZones | undefined {
      return zoneTimeOf(recorder, threshold);
    },

    subscribe(listener): Unsubscribe {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async pair(role, chooser): Promise<void> {
      pairingError = undefined;
      changed();
      // Every forget in progress now, and every one that starts before the
      // chooser answers — #712. Read below, where the device is refused.
      const overlapped = new Set(forgetting.keys());
      choosing.add(overlapped);
      // #1435: which half failed decides the sentence — a chooser that closed
      // empty and a link that would not come up are different things to do.
      let step: PairingStep = 'choosing';
      let chosen = 'That device';
      try {
        const device = await transport.discover({
          capabilities: [...PAIRING_ROLE_CAPABILITIES[role]],
          ...(chooser === undefined ? {} : { chooser }),
        });
        step = 'linking';
        chosen = device.name || chosen;
        const id = device.identity.id;
        // ⚠️ #712: REFUSED, not waited for. `unpair` takes the row away
        // before `transport.forget` has finished (#659's order), so the check
        // below does not see it — and a pairing attached now would be revoked
        // under the rider when that forget lands: on Web Bluetooth `forget()`
        // withdraws the origin's grant for the device, and in the Capacitor
        // transport it drops the record the new pairing is using. Waiting for
        // the forget and THEN attaching is no better: the device the chooser
        // just returned is the one whose grant the forget withdraws, and it
        // cannot be asked for again without another press, because
        // `requestDevice()` needs a user gesture per device (docs/agents/web-bluetooth.md §8).
        // So the chooser's answer is dropped and the rider presses Pair again
        // once the forget is done — the only order in which the grant they
        // get is one nothing is about to take away.
        //
        // `overlapped` holds every forget pending when Pair was pressed, and
        // every one that STARTED while the chooser was open — which counts
        // even if it has finished by now: the chooser may have granted the
        // device before the forget withdrew it, and nothing here can tell
        // which came first.
        if (overlapped.has(id)) {
          tell(
            `${device.name ?? 'That sensor'} is still being forgotten. Pair it again in a moment.`,
          );
          // ⚠️ And the transport is told to let go of what the chooser just
          // made (#714's review). Both real transports drop their record at
          // the START of `forget` and then await, so a chooser answering in
          // that window made a NEW record — `register` on Web Bluetooth,
          // `links.set` in the Capacitor transport — which the forget in
          // progress will never see. Left there it holds the grant, and in the
          // Capacitor transport it counts against the connection budget for
          // the rest of the session: #659's review ruled that leftover out in
          // `attach`. Marked first, so a Pair meanwhile is refused too; then
          // after every forget already in progress, so this one is the last
          // word on the record. The rider presses Pair again either way.
          const inProgress = forgetsInProgress(id);
          const pairingsBefore = pairingsMade;
          const forgotten = startForgetting(id, { device, role });
          try {
            await inProgress;
            await transport.forget(id).catch((failure: unknown) => {
              lateForget(failure, { device, role }, pairingsBefore);
            });
          } finally {
            forgotten();
          }
          return;
        }
        if (sensors.has(id)) {
          // The same device chosen twice. `register` in the adapter returns the
          // record that exists, so re-attaching would double every
          // subscription — and the rider would see doubled readings rather than
          // an error.
          tell(`${device.name ?? 'That sensor'} is already paired.`);
          return;
        }
        // #647: a sensor that paired is a Bluetooth permission granted. Only
        // one that DID pair (#718's review): a pairing abandoned by Forget
        // ends here with nothing listed.
        if (await attach(device, role)) {
          askAgainIfRefused();
          // #2669: remembered once it has PAIRED, and not before — a sensor
          // whose link never came up is not one to reconnect to.
          remembered?.remember({ id, name: device.name ?? '', role });
        }
      } catch (error) {
        tell(pairingFailureWords(error, step, chosen, role));
      } finally {
        choosing.delete(overlapped);
      }
    },

    async restoreRemembered(): Promise<void> {
      if (remembered === undefined || disposed) {
        return;
      }
      // #2672: the steering controller is remembered beside the sensors and is
      // its own client's to reconnect (`steering-controller.ts`), never this one's.
      const wanted = remembered
        .list()
        .flatMap(({ id, role }) =>
          role === 'controller' || sensors.has(id) || forgetting.has(id) ? [] : [{ id, role }],
        );
      if (wanted.length === 0) {
        // Nothing to ask the transport for, so the stack is not brought up:
        // a rider who never paired is not asked for Bluetooth at launch.
        return;
      }
      let known: readonly SensorDevice[];
      try {
        known = await transport.knownDevices();
      } catch {
        // Bluetooth off, or a permission withdrawn. The rider pairs by hand;
        // the Devices screen says why that does not work either.
        return;
      }
      // Every one listed first, *Reconnecting…*, so the screen shows them all
      // at once; then tried in turn, which is the order the plugin's own
      // queue would run them in anyway.
      const listed: { readonly entry: SensorEntry; readonly retry: ReconnectTry }[] = [];
      // #3605: the kinds of sensor this phone remembers that retrieval
      // answered nothing for. One sentence per kind, after the loop.
      const unreached = new Set<PairingRole>();
      for (const sensor of wanted) {
        // #2669: the connection budget. A sensor beyond it stays remembered
        // and is not listed, so it never counts against a link in use.
        if (disposed || sensors.size >= transport.traits.maxConcurrentConnections) {
          break;
        }
        if (sensors.has(sensor.id) || forgetting.has(sensor.id)) {
          continue;
        }
        const device = known.find((one) => one.identity.id === sensor.id);
        if (device === undefined) {
          // #3605: a sensor this phone paired, and the stack retrieved nothing
          // for its id — what spike #3602 saw on an iPad while an Android
          // tablet still held the trainer. It stays remembered, unlisted as
          // before; the rider is told why it did not come back.
          unreached.add(sensor.role);
          continue;
        }
        const retry: ReconnectTry = { attempt: 0, at: now(), running: false };
        const entry: SensorEntry = {
          device,
          role: sensor.role,
          release: [],
          measurements: [],
          // A device `knownDevices` has only just handed out has no link yet.
          state: 'disconnected',
          trainer: undefined,
          controlChoice: NO_TRAINER_CONTROL,
          pairing: (pairingsMade += 1),
          retry,
        };
        latestByDevice.delete(sensor.id);
        sensors.set(sensor.id, entry);
        listed.push({ entry, retry });
      }
      // A kind with a sensor listed or already held is not told: an id that
      // retrieval never answers again (a re-pair under a new id, a restored
      // backup) must not contradict the one that came back.
      const present = new Set([...sensors.values()].map((entry) => entry.role));
      for (const role of unreached) {
        if (!present.has(role)) {
          tell(heldElsewhere(role));
        }
      }
      changed();
      for (const { entry, retry } of listed) {
        await reconnect(entry, retry);
      }
    },

    async unpair(id): Promise<void> {
      const entry = sensors.get(id);
      if (entry === undefined || forgetting.has(id)) {
        return;
      }
      const pairingsBefore = pairingsMade;
      const forgotten = startForgetting(id, entry);
      pairingError = undefined;
      // #714's review: said, not only cleared — with a slow Stop, the old
      // error stayed on screen for the whole release.
      changed();
      try {
        // ⚠️ BEFORE `detach`, and that order is the whole fix (#659's
        // review). `detach` unsubscribes `onControlLost` and then closes the
        // client, and `close()` writes nothing — so a Forget that detached
        // first left a running workout's clock advancing against a machine
        // still holding its last ERG target, with no Stop on the wire. On Web
        // Bluetooth the forget then revokes the grant, and the app can no
        // longer reach the machine to let it go at all.
        if (!(await letGoBeforeForgetting(entry))) {
          // #712: after an `await`, so through `tell` — a Pair that failed
          // while the Stop was on the wire keeps its error.
          tell(notForgottenStillHolding(entry.device.name ?? 'The trainer'));
          return;
        }
        // #706: a throw from an unsubscribe is caught, not let out. `detach`
        // has run every step by then; the sensor still leaves the list and
        // the transport, and `unpair` does not reject — the Devices screen
        // calls it with `void`, so a rejection reached the page unhandled and
        // the rider was told nothing.
        let stillListening = false;
        try {
          detach(entry);
        } catch {
          stillListening = true;
        }
        const name = entry.device.name ?? 'That device';
        // The row goes now (#659's order); the sentence waits for `forget`
        // below — #706's review. Set here, `changed()` rendered "is
        // forgotten" while the transport had not let go yet.
        sensors.delete(id);
        // #2669: and this phone stops remembering it, so the next time the
        // app opens it is not reconnected. Here, after the trainer was let
        // go: one that refused to let go is still listed, and still kept.
        remembered?.drop(id);
        changed();
        let refused = false;
        let unconfirmed = false;
        let mayStillBeConnected = false;
        try {
          // #659: FORGET, not disconnect. The Devices screen's control is
          // *Forget*, and a device that was only disconnected stayed in the
          // transport's own records — on Web Bluetooth with the origin's grant
          // still held, and in the Capacitor transport counted against its
          // connection budget for the rest of the session. `forget` drops the
          // link as `disconnect` did and then lets go of the device.
          await transport.forget(id);
        } catch (error) {
          // `forget` resolves for a device that is already gone, so a
          // rejection means the stack refused to let go — or, since #716, did
          // not answer within the transport's bound. Either way the device is
          // gone from this app and the mark below is cleared so it can be
          // paired again; what the rider is told depends on WHAT the stack may
          // still hold (#718's review). A grant is the browser's, and it still
          // lists the device (or may); a link is the Android shell's, and the
          // device may still be connected. An error that names neither is the
          // Web Bluetooth adapter's own refusal to revoke a grant, which is the
          // one kind of rejection `forget` had before either was named.
          lateForget(error, entry, pairingsBefore);
          if (error instanceof ForgetUnconfirmedError && error.holding === 'link') {
            mayStillBeConnected = true;
          } else if (isSensorError(error, 'forget-timed-out')) {
            unconfirmed = true;
          } else {
            refused = true;
          }
        }
        // Both, when both went wrong: each names a different thing to do.
        const said = [
          stillListening ? forgottenButStillListening(name) : undefined,
          refused ? forgottenButStillListed(name) : undefined,
          unconfirmed ? forgottenButMayStillBeListed(name) : undefined,
          mayStillBeConnected ? forgottenButMayStillBeConnected(name) : undefined,
        ].filter((sentence) => sentence !== undefined);
        // #712: through `tell`, so a Pair that failed while `forget` was
        // pending keeps its error; a clean forget writes nothing at all.
        if (said.length > 0) {
          tell(said.join(' '));
        } else {
          changed();
        }
      } finally {
        forgotten();
      }
    },

    async start(): Promise<void> {
      if (phase !== 'idle') {
        return;
      }
      recorder = createRecorder({
        store,
        athleteId,
        sessionId: newSessionId(),
        sampleInterval: seconds(1),
        presence,
      });
      phase = 'recording';
      clock = now();
      liveRider = {};
      // #4282, #4297: a new allowance, and nothing owed from the last ride.
      beginTheRidesTrainerControl();
      const begun = recorder.start(clock);
      // #3616: a workout started before the recording — `startWorkout` with
      // the ride idle — is begun again here, at the chosen point, so its clock
      // and the recording's start together. Its clock used to run from the
      // press, and the first recording tick put the rider as far into the
      // plan as the gap had lasted. Safe to restart: it has written nothing,
      // because a workout is ticked only while the ride records.
      if (workout !== undefined && workout.session.state().player.status === 'running') {
        workout.session.start(rideSeconds(clock), workout.startAt);
        workout.blocks = blockLogFrom(markOf(recorder), workout.startAt);
      }
      await begun;
      // #1318: the first lap taken by hand begins with the recording — or,
      // with a course already under it, where that course ends.
      manualFrom = courseUnder ? undefined : markOf(recorder);
      changed();
      // #2434: once the recording has a start, which the rider's age is at.
      void refreshLiveRider(recorder);
    },

    async pause(): Promise<void> {
      if (phase !== 'recording') {
        return;
      }
      phase = 'paused';
      // The next tick pauses the workout; a target may get its turn before it.
      workout?.session.dropWaitingTarget();
      await recording().pause(now());
      changed();
    },

    pausedByRider(): boolean {
      return phase === 'paused' && recorder?.session.pauseReason === 'manual';
    },

    async resume(): Promise<void> {
      if (phase !== 'paused') {
        return;
      }
      phase = 'recording';
      await recording().resume(now());
      changed();
      // #2434: a rider who paused to set their details in Settings sees the
      // estimate they give from here on.
      void refreshLiveRider(recording());
    },

    noteGameRideBegan(): void {
      gameRideOpen = true;
    },

    noteGameRideEnded(outcome: GhostOutcome | undefined, drafted = false): void {
      // #4317: before the phase test — a game ride with no recording under it
      // is the one this closes.
      gameRideOpen = false;
      // #2451: the game ride's span in the draft ends with it, and the next
      // game ride counts its metres from nought.
      soloDraft = endSoloDraftRide(soloDraft, draftClock());
      if (phase !== 'recording' && phase !== 'paused') {
        return;
      }
      // #1049's review: the last SETTLED answer is kept. A later game ride
      // with no ghost, or one that ended before its race settled, has nothing
      // to say — and must not erase what an earlier one did say.
      if (outcome !== undefined) {
        gameOutcome = outcome;
        gameOutcomeDrafted = drafted;
      }
    },

    noteSoloDraft(reading: SoloDraftReading): void {
      soloDraft = noteSoloDraftReading(soloDraft, reading, draftClock());
    },

    notePacerDecision(record: PacerDecisionRecord, ride: PacerRideFacts): void {
      if (phase !== 'recording' && phase !== 'paused') return;
      // #2727: a new directed game ride is told apart by the number it hands,
      // never by its ask clock — a second ride whose first ask is at the
      // first's last would otherwise be appended to it.
      if (pacerRide !== undefined && ride.gameRide !== pacerRide.gameRide) {
        pacerDecisions = [];
        pacerRide = undefined;
      }
      if (pacerDecisions.length >= MODEL_PACER_LOG_MOST) return;
      pacerDecisions.push(record);
      // The game ride's start: the recording's clock less the seconds ridden
      // this record arrived at, which are the frame's. Kept from the first
      // record that can say it; paused, the recording's clock is not running.
      const clock = draftClock();
      const startedAt =
        pacerRide?.startedAt ??
        (clock === undefined || record.arrivedAtS === null
          ? undefined
          : unixSeconds(Math.max(0, clock - record.arrivedAtS)));
      pacerRide = { ...ride, startedAt };
    },

    notePosition(position: GeographicPosition): void {
      // Idle, paused or stopped, the recording engine refuses the reading itself.
      if (recorder === undefined) return;
      const at = now();
      // Every frame goes in: the session keeps the last reading in each slot.
      // A once-a-second throttle keyed on the wall-clock second left slots
      // empty, because a slot starts at the ride's own fractional start, and
      // an empty slot splits the track (#3059).
      recorder.observeReading({ channel: 'latitude', value: position.latitude, at });
      recorder.observeReading({ channel: 'longitude', value: position.longitude, at });
    },

    async recordForRoom(): Promise<boolean> {
      // A paused ride is a ride in progress and is LEFT paused: only the
      // rider's own Resume resumes one (#516, `one-pauser.test.ts`).
      if (phase === 'recording' || phase === 'paused') return true;
      if (phase === 'stopped' && !(await controller.startNewRide())) return false;
      await controller.start();
      return rideInProgress(phase);
    },

    noteRoomRace(race: RoomRaceFact): void {
      // No phase check: the race goes to the recorder, which only a recording
      // in progress checkpoints and saves. Idle, there is none; stopped, its
      // save has already read its races (`saveTheRide`), and the next ride
      // starts a recorder of its own.
      recorder?.noteRoomRace(race);
    },

    noteLapRace(race: LapRaceModelRecord): void {
      // No phase check, for `noteRoomRace`'s reason.
      recorder?.noteLapRace(race);
    },

    noteOpenWorld(): void {
      // #3088. A phase check, unlike `noteRoomRace`: a stopped recorder's ride
      // is saved or being saved, and a mark landing after its save read the
      // recorder would rewrite the stopped checkpoint for nothing. Idle, there
      // is no recorder.
      if (phase !== 'recording' && phase !== 'paused') return;
      recorder?.noteOpenWorld();
    },

    noteGroupRide(fact: GroupRideFact): void {
      // #3303. A phase check, as `noteOpenWorld` has: a stopped ride is saved
      // or being saved, and idle there is no ride for it to be kept with.
      if (phase !== 'recording' && phase !== 'paused') return;
      groupRide = fact;
    },

    noteRoute(route: RouteId): void {
      // #4351. A phase check, as `noteGroupRide` has.
      if (phase !== 'recording' && phase !== 'paused') return;
      gameRoute = route;
    },

    noteRoomDraftStrength(percent: number): void {
      // #4591. Recording only: road ridden while paused is not the saved ride's.
      if (phase !== 'recording') return;
      roomDraftStrength = noteDraftStrength(roomDraftStrength, percent);
    },

    noteCourseLine(event: CourseLineEvent): readonly LapFigures[] | undefined {
      // #1318: whether a course is under the ride, followed with or without a
      // recording: the game ride has left the line and not yet ended or
      // finished a point-to-point course.
      const wasUnder = courseUnder;
      courseUnder =
        event.kind === 'started' ||
        event.kind === 'progress' ||
        (event.kind === 'lap' && event.again);
      if (recorder !== undefined && rideInProgress(phase) && courseUnder !== wasUnder) {
        const at = markOf(recorder);
        if (courseUnder) {
          // A lap taken by hand is in progress: it ends where the course
          // begins, as if *Lap* had been pressed. The course's laps follow.
          if (manualLapsTaken) {
            endHandLap(recorder, at);
          }
          manualFrom = undefined;
        } else {
          manualFrom = at;
        }
        changed();
      }
      const session = recorder?.session;
      if (session === undefined || (phase !== 'recording' && phase !== 'paused')) {
        // Nothing is being recorded, so there is no lap to state, and none is
        // opened: a recording that starts later begins its first lap at the
        // next line it sees crossed.
        return undefined;
      }
      // ⚠️ Both halves off the SESSION's own clock, never `now()`: its
      // timeline is the instant its moving time is counted to and its samples
      // are slotted by, and it can run a second or two either side of the
      // wall clock (a reading stamped ahead moves it on). A mark with one
      // half from each would give a lap a moving time longer than its elapsed
      // time.
      const mark: LapMark = { at: session.timeline, movingTime: session.movingTime };
      if (event.kind === 'progress') {
        // #1322: kept by the recorder for its next header, so a recording that
        // dies before the line saves this lap as a part lap. Nothing on the
        // screen moves, so nothing is said to have changed.
        if (lapFrom !== undefined) {
          recorder?.noteOpenCourseLap(riddenLap(lapFrom, mark, { ...event, partial: true }));
        }
        return undefined;
      }
      if (event.kind !== 'lap') {
        lapFrom = event.kind === 'started' ? mark : undefined;
        // #1419: a game ride that starts again or ends has no lap in progress
        // from before it — or the next header would still carry one.
        recorder?.noteOpenCourseLap(undefined);
        changed();
        return undefined;
      }
      const from = lapFrom;
      lapFrom = event.again ? mark : undefined;
      if (from === undefined) {
        // The recording began after the rider left the line: what was ridden
        // of that lap before it is not on the record, so it is not a lap.
        // (No lap is open here to clear: progress is noted only with a lap
        // begun, and every way `lapFrom` is emptied clears it — #1419.)
        changed();
        return undefined;
      }
      const startedAt = session.startedAt;
      if (recorder === undefined || startedAt === undefined) {
        return undefined;
      }
      const lap = riddenLap(from, mark, event);
      // Kept by the recorder: checkpointed with its next header, and what the
      // save works the lap's row out from.
      recorder.noteCourseLap(lap);
      // ⚠️ For the HUD, over the lap's OWN slots and not `session.series()`:
      // this runs inside the game's frame callback, and a copy of every
      // channel of a five-hour ride on the frame the line is crossed is
      // 18 000 slots a channel for a lap that has six hundred.
      const grid = {
        startedAt,
        sampleInterval: recorder.sampleInterval,
        sampleCount: session.sampleCount,
      };
      const slots = lapSlots(grid, from, mark);
      const own = session.slice(slots.first, slots.end);
      courseLaps = [
        ...courseLaps,
        lapFiguresOf(
          { ...grid, sampleCount: own.sampleCount, channels: own.channels },
          lap,
          own.fromIndex,
        ),
      ];
      changed();
      return courseLaps;
    },

    markLap(): boolean {
      // No lap begins while a course is under the ride (`manualFrom` is
      // `undefined` then), so none can end: `endHandLap` refuses.
      if (recorder === undefined || !rideInProgress(phase)) {
        return false;
      }
      const taken = endHandLap(recorder, markOf(recorder));
      if (taken) {
        changed();
      }
      return taken;
    },

    dismissResult(): void {
      if (savedRide === undefined) {
        return;
      }
      // *Done* puts the card's offer away with it, writing nothing (#2307).
      if (thresholdOffer?.activityId === savedRide.activityId) {
        thresholdOffer = undefined;
      }
      savedRide = undefined;
      changed();
    },

    noteThresholdOfferAnswered(activityId: ActivityId): void {
      if (thresholdOffer?.activityId !== activityId || thresholdOffer.answered) {
        return;
      }
      thresholdOffer = { ...thresholdOffer, answered: true };
      changed();
    },

    noteResultAnnounced(): void {
      if (savedRide === undefined || resultAnnounced) {
        return;
      }
      resultAnnounced = true;
      changed();
    },

    armStop(): void {
      if (phase !== 'recording' && phase !== 'paused') {
        return;
      }
      stopArmed = true;
      changed();
    },

    cancelStop(): void {
      stopArmed = false;
      discardArmed = false;
      changed();
    },

    armDiscard(): void {
      if (!stopArmed || (phase !== 'recording' && phase !== 'paused')) {
        return;
      }
      discardArmed = true;
      changed();
    },

    async confirmDiscard(): Promise<boolean> {
      if (!discardArmed || (phase !== 'recording' && phase !== 'paused')) {
        // ⚠️ The guard, for `confirmStop`'s reason: one press never deletes.
        return false;
      }
      stopArmed = false;
      discardArmed = false;
      touchLocked = false;
      phase = 'stopped';
      const at = now();
      finishing = true;
      changed();
      let gone: boolean;
      try {
        // The same order as `confirmStop`, and the same release: the workout,
        // then the trainer, then the recording. A discard is still a ride
        // ending under somebody who may be pedalling.
        endWorkoutSession();
        await releaseAtTheEndOfTheRide();
        const current = recording();
        await current.stop(at);
        // Nothing is saved, so there is no activity to wait for: the
        // recording is the ride's only copy, and the rider asked twice for it
        // to go. Snapshots and side-camera reports held for this ride are
        // never written (`camera/snapshot-keeper.ts`, `side-report-keeper.ts`
        // read `discarded`).
        gone = await current.discard();
        saveState = 'discarded';
        saveError = undefined;
        savedActivityId = undefined;
        savedRide = undefined;
        // A delete that did not go through leaves the ride on this device,
        // offered back by `startNewRide` like a save's leftover.
        leftover = !gone;
      } catch (error: unknown) {
        // Fail closed, as `confirmStop` does: whatever threw, the checkpoint
        // is where it was and is offered back. ⚠️ Said as a discard that did
        // not go through (#2349's review), never as a failed SAVE: the rider
        // asked for this ride to be deleted, and "not saved" would answer a
        // question they did not ask.
        saveState = 'discarded';
        saveError = undefined;
        savedActivityId = undefined;
        savedRide = undefined;
        leftover = true;
        throw error;
      } finally {
        finishing = false;
        changed();
      }
      return gone;
    },

    lockTouch(): void {
      if (phase !== 'recording' && phase !== 'paused') {
        return;
      }
      touchLocked = true;
      changed();
    },

    unlockTouch(): void {
      if (!touchLocked) {
        return;
      }
      touchLocked = false;
      changed();
    },

    async confirmStop(): Promise<void> {
      if (!stopArmed || (phase !== 'recording' && phase !== 'paused')) {
        // ⚠️ The guard, not a nicety. Without the `stopArmed` check a single
        // activation of the confirm control — one that a stray Enter on a
        // re-rendered button could produce — ends the ride, and #49's sixth
        // criterion is that a single click cannot.
        return;
      }
      await stopAndSave();
    },

    async finishAndSave(): Promise<void> {
      // D1, #3833: only a workout's end. A ride with no workout keeps #49's
      // two presses; this one saves, and never discards.
      if (workout === undefined || (phase !== 'recording' && phase !== 'paused')) {
        return;
      }
      await stopAndSave();
    },

    async startNewRide(): Promise<boolean> {
      if (
        !canStartNewRide({
          phase,
          stopping: finishing,
          storage: recorder?.storageState ?? 'ok',
          saveState,
        })
      ) {
        return false;
      }
      recorder = undefined;
      phase = 'idle';
      stopArmed = false;
      discardArmed = false;
      saveState = 'unavailable';
      saveError = undefined;
      savedActivityId = undefined;
      savedRide = undefined;
      // #1049's review: forgotten here and only here, for `gameOutcome`'s
      // reason below — a card can only speak for a STOPPED ride, and the next
      // stopped ride is reached only through this.
      resultAnnounced = false;
      // #1042: the ONE place a recording's game outcome is forgotten. A
      // recording only starts from `idle`, and `idle` is reached only through
      // here (or a fresh controller), so `start` needs no second reset — two
      // would each be invisible to the suite.
      gameOutcome = undefined;
      // #1312: and its laps, here and only here, for the same reason.
      courseLaps = [];
      lapFrom = undefined;
      // #1318: the laps taken by hand, likewise. Whether a course is under
      // the ride is the GAME's, and is not reset: `start` reads it.
      manualFrom = undefined;
      manualLapsTaken = false;
      lastManualLap = undefined;
      // #947: the same place, for the same reason.
      workoutFinishedInRide = false;
      // #2451: and the draft ridden on that ride.
      soloDraft = NO_SOLO_DRAFT;
      // #3303: and the group ride of that ride.
      groupRide = undefined;
      // #4351: and the route it rode.
      gameRoute = undefined;
      // #4591: and the draft strength it was ridden at in a room.
      roomDraftStrength = undefined;
      // #2712: and the AI pacer's log of that ride.
      pacerDecisions = [];
      pacerRide = undefined;
      // #2307: and the threshold test ridden on that ride.
      testInRide = undefined;
      // #3835: and the stretches its app was paused for. A page hidden as
      // the ride starts is paused from the start.
      appPauses =
        options.page?.visibilityState === 'hidden' ? [{ from: clock, to: undefined }] : [];
      lastRideTickAt = clock;
      // #1244: and the re-plan decisions that went with that ride.
      replanRecords = [];
      // ⚠️ But not `replanLastAskedAt` (#1329): the three minutes outlive the ride.
      leftover = false;
      clock = now();
      changed();
      // The ride that just stopped is no longer "the one in progress", so a
      // working copy it left behind — the `leftover` case — is offered back
      // now rather than on the next launch. A saved ride's checkpoint is
      // already gone and offers nothing.
      await refreshRecoverable();
      return true;
    },

    /** Re-read the rides this device is still holding — #212. */
    refreshRecoverable,

    /**
     * Adopt an interrupted recording and carry on riding it.
     *
     * ⚠️ It comes back **paused**, with the dead time recorded as an automatic
     * pause — the rider was not pedalling while the tab was gone, so that is
     * not moving time. The screen's Resume control continues into the slots
     * after the gap, and the gap stays a gap.
     */
    async continueRecovered(id: RecordingSessionId): Promise<boolean> {
      if (phase !== 'idle') {
        return false;
      }
      const found = await recoverOne(id);
      if (found === undefined) {
        await refreshRecoverable();
        return false;
      }
      recorder = found;
      // #1328: the re-plan decisions made before the crash are this ride's
      // still, so they are saved with it and the next ones follow them.
      replanRecords = found.replans;
      // #1312: the laps ridden before the crash are this recording's still, so
      // the next one is numbered after them and compared with them. No lap is
      // open: the game ride that was riding one went with the tab.
      const ridden = found.session.series();
      courseLaps = found.courseLaps.map((lap) => lapFiguresOf(ridden, lap));
      lapFrom = undefined;
      // #1318: a lap taken by hand begins where the ride carries on. The lap
      // that was in progress at the crash is closed already (a part lap, by
      // the recorder), so *Stop* adds a last lap only once *Lap* is pressed
      // again.
      manualFrom = courseUnder ? undefined : markOf(found);
      manualLapsTaken = false;
      lastManualLap = undefined;
      // #4297: a recovered ride is a ride, and starts as `start` does — a loss
      // while idle, or from the last ride, is not this ride's.
      beginTheRidesTrainerControl();
      phase = 'paused';
      clock = now();
      saveState = 'unavailable';
      saveError = undefined;
      savedActivityId = undefined;
      savedRide = undefined;
      recoverable = [];
      unreadable = [];
      liveRider = {};
      changed();
      // #2434: the HUD's estimate for the ride carried on.
      void refreshLiveRider(found);
      return true;
    },

    /**
     * Save what survived, without continuing.
     *
     * ⚠️ Goes through **the same `saveTheRide`** a normally finished ride does,
     * which is the point: a recovered ride lands in the library with the same
     * shape, and there are not two ways to save that can drift. It carries no
     * workout name, because nothing on disk records which workout was ridden.
     */
    async saveRecovered(id: RecordingSessionId): Promise<RideSaveState> {
      if (phase !== 'idle') {
        return saveState;
      }
      // ⚠️ **Refuses a recording that is already an activity**, which is the
      // duplicate `savedAs` exists to prevent. `recoverableRides` marks such a
      // row and the screen offers it discard only, so reaching this is a stale
      // list rather than a control a rider can see — and a stale list is
      // exactly what a second tab produces.
      if (recoverable.find((ride) => ride.id === id)?.alreadySaved === true) {
        await refreshRecoverable();
        return 'saved';
      }
      const found = await recoverOne(id);
      if (found === undefined) {
        await refreshRecoverable();
        return 'failed';
      }
      // #1328: the re-plan decisions its checkpoint carried, which are all
      // this ride has — the controller that made them went with the tab.
      await saveTheRide(found, undefined, undefined, undefined, found.replans);
      await refreshRecoverable();
      return saveState;
    },

    /**
     * Throw one away.
     *
     * @returns whether it is gone. A `false` leaves the row on screen rather
     * than showing a rider a list the ride is still in — `Recorder.discard`
     * documents why that distinction is worth returning.
     */
    async discardRecovered(id: RecordingSessionId): Promise<boolean> {
      if (phase !== 'idle') {
        return false;
      }
      // #1431: a ride the rider throws away goes to Recently deleted, where it
      // can be brought back for 30 days, rather than being destroyed. Only a
      // ride that is not already an activity: an `already-saved` row is the
      // working copy of a ride the library holds, and discarding it changes
      // nothing about the ride.
      const offered = recoverable.find((ride) => ride.id === id);
      if (offered !== undefined && !offered.alreadySaved) {
        const kept = await keepInRecentlyDeleted(id);
        if (kept === 'failed') {
          // Nothing is thrown away while the ride is not safely kept: the row
          // stays on screen and the recording stays on disk.
          await refreshRecoverable();
          return false;
        }
      }
      // ⚠️ **Deletes the row directly rather than rebuilding a recorder for
      // it.** Rebuilding decodes every chunk, so a recording corrupt enough to
      // fail that decode could not be thrown away — which is the one thing a
      // rider must always be able to do with it, and exactly the state they
      // would want to clear. Deleting needs the two ids and nothing else.
      const gone = await store.deleteRecordingSession(athleteId, id).catch(() => false);
      await refreshRecoverable();
      return gone;
    },

    startWorkout(
      record: WorkoutRecord,
      thresholdPower: Watts,
      heartRateHold?: HeartRateHoldContext,
      choices?: WorkoutChoices,
    ): boolean {
      // A threshold this app does not ride against starts nothing and writes
      // nothing: every target would be a share of it, and the per-ride
      // ceiling follows it (`usableThresholdPower`, `session.ts`).
      if (refusesThreshold(thresholdPower)) {
        return false;
      }
      const paired = trainerEntry();
      const connection = paired?.trainer;
      const client = connection?.control;
      // ⚠️ Both halves. A trainer that is paired but has not granted control
      // answers every setpoint `0x05 Control Not Permitted`, so starting here
      // would produce a workout that runs its clock and controls nothing —
      // which is the silent failure #14's revision block names.
      if (
        paired === undefined ||
        connection === undefined ||
        client === undefined ||
        !client.hasControl()
      ) {
        return false;
      }
      const trainerId = paired.device.identity.id;
      // #718's second review: control this client took back by itself while
      // a trainer's forget is in progress or late is not control the rider
      // asked for. Checked here for the sentence; every write the workout
      // makes is checked again below (#721).
      if (mustWaitForForget(client, 'workout')) {
        refusal = TARGET_WAITS_FOR_FORGET;
        changed();
        return false;
      }
      const timeline = expandWorkout(record.workout);
      // #3616: a start the plan does not have is refused BEFORE anything is
      // ended or begun, so a bad pick leaves the ride as it was.
      const startAt = choices?.startAt ?? seconds(0);
      if (!startsInside(timeline, startAt)) {
        return false;
      }
      // #3677: a threshold test is ridden from its start, or not at all — a
      // test begun part way in is not the test its estimate assumes.
      // #3686: as it is ridden — the 20-minute test from a starting point is
      // its self-paced variant, and the test player rides that one's blocks.
      const against = choices?.against ?? 'own';
      const test = thresholdTestRidden(record.id, against);
      if (test !== undefined && startAt !== 0) {
        return false;
      }
      // #3677: and with no heart-rate hold, and so no re-plan (which needs one).
      // #3682: nor any workout ridden from a starting point, which counts as
      // an assumed threshold (ADR 0048 H1, D-3).
      const holdContext = test === undefined && against === 'own' ? heartRateHold : undefined;
      endWorkoutSession('replace');
      // #2348: the last workout's "eased off and released" is about to stop being true.
      easedOffTo = undefined;
      // #567: the workout owns the target from here. A hand-set target's rescue
      // left running would be a second writer on one control point.
      endManualErg();
      // #2669: which connection the session writes to, read on every call.
      // Only `holdWorkoutForReconnect` empties it and only `carryOnWorkout`
      // fills it again, with the reconnected trainer's NEW connection.
      const bound: { current: TrainerConnection | undefined } = { current: connection };
      const unbound = (): TargetHeldBack => new TargetHeldBack('disconnected', TRAINER_DETACHED);
      // Whether a flat road, which is one write, would be the whole step up from
      // a descent the trainer may still hold (@see lowestHeldBy). The stretch
      // rides the floor instead, and to its end: that floor takes the trainer
      // off the descent, and a flat road straight after it would be the same
      // step. Over once a target above the floor has landed — or any, where the
      // floor is over `FLOOR_EASE_CEILING`: that one is written only as a
      // block's own target, or to relieve one that may be on the trainer.
      let openedOnADescent = false;
      const mayStepUp = (): boolean => openedOnADescent || lowestHeldBy(trainerId) !== undefined;
      const flatIsAStepUp = (): boolean => {
        openedOnADescent = mayStepUp();
        return openedOnADescent;
      };
      // For the screen, which reads it at any time: asking decides nothing.
      const takesAFlatRoad = (): boolean =>
        bound.current?.canSimulate === true && (releasing !== undefined || !mayStepUp());
      const session = createWorkoutSession({
        timeline,
        thresholdPower,
        // ⚠️ `letGo` is this controller's, so the end of the workout is the
        // same release as every other and is joined with the ride's own.
        control: {
          // #721: per write, through the one rule — @see mustWaitForForget.
          // `stop` and `letGo` are not: a release is never held back.
          turn: () => targetsTurn(bound.current?.control),
          setTargetPower: (target) =>
            bound.current === undefined
              ? Promise.reject(unbound())
              : gatedTargets(bound.current.control, bound.current.powerRange.minimum)
                  .setTargetPower(target)
                  .then((landed) => {
                    // The one this session eases to (`powerFloor`, below), and so
                    // not a reconnected trainer's own where they differ.
                    const minimum = connection.powerRange.minimum;
                    if (target > minimum || minimum > FLOOR_EASE_CEILING) openedOnADescent = false;
                    return landed;
                  }),
          // While a release is still walking up from a descent the Stop it is
          // about to send is this one too. A target of this workout's that was
          // waiting for it is dropped by `endManualErg`, which `startWorkout`
          // calls next: this bare Stop is only ever for a replaced workout.
          stop: () =>
            releaseWalk !== undefined
              ? Promise.resolve()
              : (bound.current?.control.stop() ?? Promise.reject(unbound())),
          // #2348: the step-down, when the session asks for one, is written
          // by the same release, immediately before its Stop.
          letGo: async (stepDownTo): Promise<WorkoutRelease> => {
            const to = bound.current;
            if (to === undefined) {
              // #2669: ended while held for a reconnect. There is no link to
              // release, so nothing is written and no release is begun — a
              // release here would report a Stop that never left.
              throw unbound();
            }
            const release = beginRelease(
              to.control,
              stepDownTo === undefined
                ? undefined
                : { to: stepDownTo, floor: to.powerRange.minimum },
            );
            return { stop: await release.stop, steppedDown: await release.steppedDown };
          },
          // #1305: a read. What the client believes the trainer holds, a
          // hand-set target from before this workout included, and what
          // this app last had acknowledged where the client has forgotten.
          targetPower: () =>
            bound.current === undefined
              ? { kind: 'none' }
              : workoutsViewOfTheTarget(bound.current.control, trainerId),
          // #3619: Target Setting bit 13 of the connection being written to,
          // read live — a reconnect binds a new one.
          // During a release that is asked when the write's turn comes, below.
          canRideFlat: () =>
            bound.current?.canSimulate === true && (releasing !== undefined || !flatIsAStepUp()),
          // #3619: a free stretch's flat road, through the same rule as every
          // workout write (#721) — @see mustWaitForForget. Held back, the
          // session eases to the floor instead, which the rule lets through.
          rideFlat: () =>
            onceReleased(() => {
              const to = bound.current;
              if (to === undefined) {
                return Promise.reject(unbound());
              }
              if (flatIsAStepUp()) {
                return Promise.resolve(false);
              }
              return mustWaitForForget(to.control, 'workout')
                ? Promise.reject(new TargetHeldBack('forget-running', TARGET_WAITS_FOR_FORGET))
                : simulate(to.control, FLAT_ROAD).then(() => true);
            }),
          // Not once an ERG target may have replaced it, even one unanswered or
          // from before a loss: the ease is then written. Where that target
          // never landed it is a step up, judged the lesser harm.
          mayBeOnADescent: () => flatIsAStepUp() && !mayHoldATarget(trainerId),
        },
        // #441: what an ease writes — the machine's own reported minimum.
        powerFloor: connection.powerRange.minimum,
        // #1240: H3's ceiling is never above the machine's own maximum.
        powerCeiling: connection.powerRange.maximum,
        // #4647: so a ramp's step is never rounded up on the wire.
        powerIncrement: connection.powerRange.increment,
        heartRateHold: holdContext,
        heartRateStrap: heartRateStrapPaired,
        // #3620: a trainer gone quiet eases the target when the metric grid
        // stops showing its power, by the same rule.
        staleAfterSeconds,
        onChange: changed,
        // #3677: a threshold test is ridden by the test player, which ends
        // the effort on the first stall verdict or *Stop the test*.
        test,
      });
      const started: WorkoutInProgress = {
        record,
        session,
        startAt,
        trainer: bound,
        takesAFlatRoad,
        carryOn: undefined,
        replan: undefined,
        heartRateHold: holdContext,
        thresholdWatts: thresholdPower,
        against,
        trace: [],
        effortPower: [],
        // #1319: begun while recording, its first block is from now; begun
        // before, from wherever the recording first finds it.
        blocks:
          recorder !== undefined && rideInProgress(phase)
            ? blockLogFrom(markOf(recorder), startAt)
            : NO_BLOCKS,
        blocksAfter: undefined,
        blockPower: undefined,
        lastTickAt: undefined,
      };
      workout = started;
      // An earlier refused start's sentence no longer describes the ride.
      if (refusal === THRESHOLD_NOT_RIDDEN) {
        refusal = undefined;
      }
      // #2307: a threshold test, to estimate from once the ride is saved.
      if (test !== undefined) {
        testInRide = { test, workout: started };
      }
      // #1244, P7: only when the rider switched re-plans on for THIS workout,
      // and only with their own two thresholds (H1): `heartRateHold` is absent
      // without them. Off, the port is not asked for anything.
      if (choices?.replans === true && options.replan !== undefined && holdContext !== undefined) {
        // ⚠️ Caught: anything `beginReplans` throws after its two reads — a
        // plan the session cannot load, a port that throws where it should
        // answer — is "no re-plans for this ride", never an unhandled
        // rejection. The workout started above and does not depend on it.
        beginReplans(
          started,
          options.replan,
          {
            thresholdPower,
            thresholdHeartRate: holdContext.thresholdHeartRate,
            assumed: holdContext.assumed,
          },
          connection.powerRange,
        ).catch(() => {
          started.replan = undefined;
        });
      }
      // ⚠️ `now()`, NOT the cached `clock`. `clock` only moves on a tick, and
      // pairing and requesting control both advance the real clock without one
      // — so anchoring there started every workout already seconds old, and the
      // rider was that far into their first interval before they began. Found
      // by the test that asserts the workout clock is the ride clock.
      // #3616: `startAt` into the plan, where the rider chose to begin.
      session.start(rideSeconds(now()), startAt);
      changed();
      return true;
    },

    async rideWorkout(
      record: WorkoutRecord,
      thresholdPower: Watts,
      heartRateHold?: HeartRateHoldContext,
      choices?: WorkoutChoices,
    ): Promise<boolean> {
      // A second press while the first is still being answered asks nothing.
      if (workoutPressAnswering) {
        return false;
      }
      // Before control is asked for or a recording begun: nothing at all.
      if (refusesThreshold(thresholdPower)) {
        return false;
      }
      const client = control();
      if (client === undefined) {
        return false;
      }
      // The tablet check of 2026-12-02: a ride stopped and saved is put away
      // as *Start a new ride* puts it away (below), so it is checked first.
      // Where that is refused — a save failed or still going, the recorder
      // the only copy — nothing is asked of the trainer for a ride that
      // cannot start, and the stopped ride's warning stays on the screen.
      if (
        phase === 'stopped' &&
        !canStartNewRide({
          phase,
          stopping: finishing,
          storage: recorder?.storageState ?? 'ok',
          saveState,
        })
      ) {
        return false;
      }
      workoutPressAnswering = true;
      try {
        // ⚠️ #3616: the rider's press is what asks — the ONE place a workout
        // asks for control, and only through `requestTrainerControl`, with
        // its holds (#718, #721). Never on mount and never on a tick.
        if (!client.hasControl()) {
          await controller.requestTrainerControl();
          // Re-read rather than trusted: refused, held back for a forget, or
          // the trainer gone while it was asked — each leaves no control, and
          // then nothing is started and nothing is written.
          if (control()?.hasControl() !== true) {
            return false;
          }
        }
        // One press: the recording and the workout begin together — from a
        // stopped ride too, which is put away first, so its banner and result
        // card go and a NEW recording starts (the tablet check of 2026-12-02:
        // `idle` alone left a saved ride stopped and the workout at 0 s).
        if (phase === 'stopped' && !(await controller.startNewRide())) {
          return false;
        }
        if (phase === 'idle') {
          await controller.start();
        }
        return controller.startWorkout(record, thresholdPower, heartRateHold, choices);
      } finally {
        workoutPressAnswering = false;
      }
    },

    endWorkout(): void {
      endWorkoutSession();
      changed();
    },

    setWorkoutErg(on: boolean): boolean {
      // #3619: the session decides, and refuses an off its trainer cannot ride.
      const done = workout?.session.setErg(on) ?? false;
      changed();
      return done;
    },

    finishTestEffort(): void {
      workout?.session.finishEffort(rideSeconds(now()));
      changed();
    },

    replansAvailable(): boolean {
      return options.replan?.replanConnected() === true;
    },

    keepThePlan(): void {
      workout?.replan?.keepThePlan();
      changed();
    },

    switchReplansOff(): void {
      workout?.replan?.switchOff();
      changed();
    },

    async requestTrainerControl(): Promise<void> {
      const client = control();
      if (client === undefined) {
        return;
      }
      // ⚠️ #718's review: nothing is asked of the machine while a trainer's
      // timed-out forget is still running — see {@link lateTrainerForgets}.
      // Pairing is not refused — #716 — only control. ⚠️ This is the one
      // place the RIDER asks for control, and not the only way a client comes
      // to hold it: `createTrainerControl` asks again by itself on a `0xFF`
      // (#718's second review). So the setpoint paths check too — see
      // {@link askedForByTheRider}.
      // #721: in progress as well as late — @see holdsTrainerControlBack.
      if (holdsTrainerControlBack()) {
        refusal = CONTROL_WAITS_FOR_FORGET;
        changed();
        return;
      }
      refusal = undefined;
      changed();
      const begun = trainerForgetsBegun;
      const heldAlready = client.hasControl();
      try {
        await client.requestControl();
        // ⚠️ #721: only AFTER the grant, and only when no trainer's forget
        // began while the machine was answering. A grant that lands after one
        // began cannot say it is a different device from the one being
        // forgotten, so it is control the machine gave and not one the rider
        // asked for before the hold — its setpoints wait with the rest.
        if (trainerForgetsBegun === begun) {
          askedForByTheRider.add(client);
        }
        controlLost = undefined;
        // #4297: nothing is owed to a trainer the rider has taken back — a
        // reconnect must not ask it for control and a Stop they did not press.
        clearOwedStop(client);
        // #4551: and the control it holds is theirs from here, whatever asked first.
        grantedForTheOwedStop.delete(client);
        // What the machine holds now is not known to be this app's last write:
        // a `0xFF` after a release is not reported as a loss, and another app
        // may have written in between (@see lastSetpoint).
        const granted = deviceOf(client);
        if (granted !== undefined && !heldAlready) {
          forgetSetpoint(granted, true);
        }
        // Control is the rider's again; a notice about the last release would
        // now be describing a machine this client is driving.
        releaseFault = undefined;
        easedOffTo = undefined;
      } catch (error) {
        // #1435: a refusal a rider can act on, chosen by its code.
        refusal = controlRefusalWords(error);
      }
      changed();
    },

    async setTargetPower(target): Promise<void> {
      const client = control();
      if (client === undefined) {
        return;
      }
      // ⚠️ The workout owns the target while it exists — see the declaration.
      // Refused here, where the write is, rather than by hiding the form: a
      // caller that never read the snapshot still cannot reach the machine.
      if (workout !== undefined) {
        refusal = MANUAL_ERG_DURING_WORKOUT;
        changed();
        return;
      }
      const connection = trainerEntry()?.trainer;
      if (connection === undefined) {
        return;
      }
      // #718's second review — @see askedForByTheRider. Here, where the write
      // is, like the workout's refusal above; the writer below checks again.
      if (mustWaitForForget(client, { target, floor: connection.powerRange.minimum })) {
        refusal = TARGET_WAITS_FOR_FORGET;
        changed();
        return;
      }
      requested = target;
      requests += 1;
      const request = requests;
      refusal = undefined;
      // #2348: a hand-set target replaces "eased off and released".
      easedOffTo = undefined;
      changed();
      try {
        // #567: through the hand-set target's own ERG writer, so its stall
        // rescue and the rider's target are serialised on one control point.
        // During a rescue the target is `deferred` rather than written — the
        // rescue is the only writer while it lasts (PR #582's third review) —
        // and `ergRescue.pending` is what the screen says about it.
        const outcome = await manualErgFor(client, connection).set(target);
        if (outcome.kind === 'failed') {
          // Let go before its turn came (@see onceReleased): the rider ended
          // it, and nothing was refused.
          if (!(outcome.error instanceof TargetHeldBack && outcome.error.hold === 'let-go')) {
            refusal = describe(outcome.error);
          }
        } else if (answersHeld(outcome)) {
          // #655: the press is answered. Nothing is written here — the writer
          // has already kept it as the pending target. Not a *Set* that was
          // waiting when the rescue began (#740): the rescue's notice names it.
          heldPresses += 1;
          held = { target, press: heldPresses };
        }
      } finally {
        // Cleared whichever way it went. On success the client's own
        // `targetPower()` is now `confirmed` and is what the screen reads; on
        // failure there is nothing outstanding to wait for. A newer *Set* that
        // replaced this one is still waiting, and clears its own.
        if (request === requests) {
          requested = undefined;
        }
        changed();
      }
    },

    simulationControl(): GradientControl | undefined {
      // ⚠️ The workout owns the control point while it exists — see the
      // declaration for what two writers on one characteristic did. Checked
      // here rather than only in `gameTrainerFrom` because this is the method
      // that hands out the object: a caller that never asked the snapshot
      // still cannot get one.
      if (workout !== undefined) {
        return undefined;
      }
      const client = control();
      if (client === undefined) {
        return undefined;
      }
      return {
        setSimulationParameters: (parameters) => {
          const write = (): Promise<void> => {
            // #695: after `dispose`, whose release outlives this call. Checked
            // BEFORE `leaving`, because a dispose lets the trainer go through
            // `letGoBeforeForgetting` too and nothing is being forgotten — the
            // reason has to say what actually happened (#695's review).
            if (disposed) {
              return Promise.reject(new TargetHeldBack('let-go', RIDE_CONTROLLER_DISPOSED));
            }
            // #659's review: the trainer is being let go so it can be
            // forgotten, and a gradient after that Stop would take it back.
            if (leaving.has(client)) {
              return Promise.reject(
                new TargetHeldBack('letting-go-to-forget', TRAINER_BEING_FORGOTTEN),
              );
            }
            // #732: Forget has finished, and the client this handle holds is
            // closed. Unreachable while `GameView` stops its session before
            // Forget can be pressed; typed so that it stays true if it is not.
            if (detached.has(client)) {
              return Promise.reject(new TargetHeldBack('disconnected', TRAINER_DETACHED));
            }
            // #4282: the one-writer rule, per write and not only when the
            // handle was handed out above — a handle the game took before a
            // workout began must not write under it, whatever routes the game.
            if (workout !== undefined) {
              return Promise.reject(
                new TargetHeldBack('workout-running', WORKOUT_OWNS_THE_TRAINER),
              );
            }
            // #718's second review, #721 — @see mustWaitForForget. Per write,
            // like a workout's targets, because the game holds this for the
            // whole ride and a forget can begin during one.
            if (mustWaitForForget(client, 'gradient')) {
              return Promise.reject(
                new TargetHeldBack('forget-running', GRADIENT_WAITS_FOR_FORGET),
              );
            }
            // #4551: as the client itself refuses one it holds no control for,
            // because the rider has asked for none. Per write, for a handle taken
            // before the owed Stop's grant landed.
            if (grantedForTheOwedStop.has(client)) {
              return Promise.reject(new SensorError('control-not-held', CONTROL_NOT_ASKED_FOR));
            }
            // #567: a gradient takes the machine out of ERG, so a hand-set
            // target's rescue writing a 0x05 under a game ride would put it back.
            endManualErg();
            // #2348: a gradient replaces "eased off and released".
            easedOffTo = undefined;
            return simulate(client, parameters);
          };
          // Refused at once, and not when the Stop is answered.
          return leaving.has(client) ? write() : onceReleased(write);
        },
        startsFrom: () => {
          const id = deviceOf(client);
          const lowest = id === undefined ? undefined : lowestHeldBy(id);
          // Not known until the release on the wire has settled what it holds.
          if (releaseWalk !== undefined || (releasing !== undefined && lowest !== undefined)) {
            return undefined;
          }
          return gradePercent(lowest ?? 0);
        },
        letGo: () => releaseTrainer(client),
      };
    },

    async clearTargetPower(): Promise<void> {
      // ⚠️ Ending ERG under a running workout ends the workout, whose session
      // sends the release; `stopTrainer` then joins that Stop rather than
      // sending a second one. @see RideController.clearTargetPower
      endWorkoutSession();
      // #567: the hand-set target's rescue ends in `releaseTrainer`.
      await stopTrainer();
      changed();
    },

    async tick(at): Promise<void> {
      clock = at;
      clockGone = false;
      // Before anything is awaited: a slow store must not hold a step back.
      walkTheRelease(at);
      if (recorder !== undefined && (phase === 'recording' || phase === 'paused')) {
        // D3, #3835: no tick for longer than a slow one is the app suspended,
        // whatever the page said. The controller's own ticks, never the
        // workout's: a ride the engine auto-paused still ticks here.
        if (lastRideTickAt !== undefined && at - lastRideTickAt > WORKOUT_TICK_GAP_SECONDS) {
          appPauses.push({ from: lastRideTickAt, to: at });
        }
        lastRideTickAt = at;
        await recorder.tick(at);
        // The engine may have paused itself — no movement signal for ten
        // seconds — and the screen has to agree with it rather than keep
        // saying "recording". @see syncPhaseWithEngine for why this is not a
        // one-way copy.
        syncPhaseWithEngine();
        // #1318: the lap taken by hand in progress, as far as it has got, for
        // the recorder's next header — as the game says a course lap's
        // (#1322) — so a ride recovered after a crash saves it as a part lap.
        // Only once *Lap* has been pressed: before that the ride has no laps.
        if (manualLapsTaken && recorder !== undefined) {
          const open = handLap(recorder, markOf(recorder), true);
          if (open !== undefined) {
            recorder.noteOpenCourseLap(open.kept);
          }
        }
      }
      // ⚠️ After `syncPhaseWithEngine`, so the workout sees the phase the
      // recorder has just settled on rather than the one before it. A rider
      // who stopped pedalling long enough to auto-pause the recording has
      // stopped riding the workout too, and a workout whose clock ran through
      // that break would put them a minute further into an interval than they
      // are.
      // #2669: a workout held for its trainer's reconnect is neither paused
      // (an ease would be a write) nor resumed (its clock would run on with
      // no trainer) by the ride: only `carryOnWorkout` moves it.
      const held = workout?.carryOn !== undefined && workout.carryOn.stage !== 'resumed';
      if (held) {
        // Nothing: it stays where it was.
      } else if (phase === 'paused') {
        workout?.session.pause(rideSeconds(at));
      } else if (phase === 'recording') {
        // ⚠️ #3616: resumed only while the workout's trainer has control.
        // Control lost (`onControlLost`) pauses it, and this used to resume it
        // on the very next tick: after a permission loss — another app took
        // the trainer, or it was reset — the link is still up, so the clock
        // ran on while every target was refused. It now stays paused, keeping
        // its place, until the rider's *Ask the trainer for control* is
        // granted, whatever took control away.
        if (
          workout?.session.state().player.status === 'paused' &&
          workout.trainer.current?.control.hasControl() === true
        ) {
          workout.session.resume(rideSeconds(at));
        }
        workoutTick(at);
      }
      // #2669: "Trainer reconnected, workout resumed" for a while, then gone.
      if (
        workout?.carryOn?.stage === 'resumed' &&
        at - workout.carryOn.at >= CARRY_ON_NOTICE_SECONDS
      ) {
        workout.carryOn = undefined;
      }
      // #1244: after the workout's own tick, and in every phase — a paused
      // ride is when a job in flight is dropped and a waiting move is seen to
      // have been discarded (ADR 0048 D-8). It sends the trainer nothing.
      workout?.replan?.tick(rideSeconds(at));
      // #1328: and what it decided, for the recorder's next header.
      noteReplans();
      // #567: a hand-set target is judged whatever the ride is doing — a rider
      // can hold ERG without recording, and a paused ride is exactly when
      // somebody stops pedalling. No control check here: losing control, a
      // release and an unpair each end the hand-set target where they happen.
      manual?.erg.tick(rideSeconds(at));
      // #2669: a dropped or remembered sensor whose next try is due. In every
      // phase: a link is got back whether or not anything is recording.
      reconnectDue(at);
      // Unconditionally: staleness is a function of the clock, so a channel
      // goes quiet on the tick whether or not anything is recording.
      changed();
      // Owner decision D1 (#3833): a threshold test's cool-down run out is the
      // end of the ride, and it saves itself — the same save as *Finish and
      // save ride*, so a press before this leaves nothing here to save twice
      // (the workout is gone and the ride stopped). Only while recording: a
      // paused cool-down's clock is stopped, so it cannot run out.
      // ⚠️ #4187: and never over an open end question. A save here would
      // answer *Discard ride* with a kept ride (`confirmDiscard` then finds
      // the ride stopped and returns `false`), and *Stop*'s question with an
      // answer the rider has not given. It waits, the ride recording on, until
      // the question is answered: *Keep riding* closes it and the next tick
      // saves; either end answer ends the ride itself. `stopArmed` alone
      // covers both steps: `discardArmed` is only ever true while it is.
      if (
        phase === 'recording' &&
        !stopArmed &&
        workout !== undefined &&
        thresholdTestOf(workout.record.id) !== undefined &&
        workout.session.state().player.status === 'finished'
      ) {
        // `stopAndSave` fails closed and says so (`saveState`); a tick never
        // rejects.
        await stopAndSave().catch(() => undefined);
      }
    },

    async tickNow(): Promise<void> {
      await controller.tick(now());
    },

    clockStarted(): () => void {
      clockGone = false;
      clocks += 1;
      let running = true;
      return () => {
        if (!running) return;
        running = false;
        clocks -= 1;
        if (clocks > 0) return;
        clockGone = true;
        releaseWalk?.finish();
      };
    },

    keepAliveForRoom(): () => void {
      roomHolds += 1;
      changed();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        roomHolds -= 1;
        changed();
      };
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      // No tick follows, so a release still walking is finished now.
      releaseWalk?.finish();
      // #524: the controller that asked for the service is gone.
      syncKeepAlive();
      // #695: a held trainer is let go through the ONE release BEFORE anything
      // is detached. `detach` closes the client, `close()` writes nothing, and
      // a Stop still queued behind it is refused as "not connected" — so a
      // dispose that detached first sent no Stop, and one that detached while
      // a Stop was already on the wire (Stop pressed, then disposed) cut that
      // one off too. `letGoBeforeForgetting` ends a running workout (whose
      // session releases through `releaseTrainer`), joins a release already in
      // flight rather than sending a second, ends a hand-set target and its
      // rescue (`releaseTrainer` does), sends nothing when nothing is held, and
      // never rejects.
      //
      // ⚠️ Synchronous, fire-and-forget: the release is started here and each
      // sensor is detached only once it SETTLES, so `close()` cannot cut the
      // Stop off.
      //
      // ⚠️ **Detaching late does NOT keep anything else off the wire, and a
      // reader who takes it to is reading it backwards** (#695's review,
      // measured with the Stop's answer held back): a procedure queued behind
      // the Stop runs BEFORE the settled release reaches `detach` and
      // `close()`, so a target, a Request Control or a rescue's 0x05 queued in
      // that window would land after the Stop. What keeps them off is, in
      // order: `sensors.clear()` below, so every controller command from here
      // on finds no trainer (`setTargetPower`, `requestTrainerControl`,
      // `startWorkout`); `releaseTrainer`'s own `endManualErg`, which ends a
      // hand-set target's rescue before the Stop is queued; and `disposed`
      // and `leaving`, which refuse a game's gradient handle — it holds the
      // client itself and never looks in the sensor map.
      const entries = [...sensors.values()];
      const trainer = trainerEntry();
      const released =
        trainer === undefined ? Promise.resolve(true) : letGoBeforeForgetting(trainer);
      sensors.clear();
      listeners.clear();
      options.page?.removeEventListener('visibilitychange', onPageVisibility);
      // The readings stop now (#695's review): a disposed controller must not
      // go on feeding its recorder, moving its phase or announcing changes for
      // up to a procedure timeout per queued write — and a rescue gets no new
      // cadence to judge. The connection-state observer and `onControlLost`
      // stay until the release settles, exactly as for any other release: the
      // first so a link that drops mid-Stop rejects it rather than leaving it
      // waiting, the second so the Stop runs against the same listeners the
      // 0xFF-before-the-answer test pins.
      //
      // Each entry on its own, as the detach below is (#704): a throw here used
      // to leave `dispose` before that chain was attached, so the Stop went
      // out and no sensor was ever detached or closed. `releaseEach` has
      // already called the rest of this entry's unsubscribes by the time the
      // throw arrives, and nobody is left to tell.
      for (const entry of entries) {
        try {
          unsubscribeMeasurements(entry);
        } catch {
          // The next entry still stops listening, and the detach still runs.
        }
      }
      void released
        .catch(() => false)
        .then(() => {
          // Each entry on its own (#695's review): a transport whose
          // unsubscribe throws, or a `close()` that does, must not leave the
          // entries after it attached, nor surface as an unhandled rejection.
          for (const entry of entries) {
            try {
              detach(entry);
            } catch {
              // Nobody is left to tell; the next entry still lets go.
            }
          }
        })
        .catch(() => undefined);
    },
  };

  /**
   * Let the trainer go, best effort, through {@link releaseTrainer} (#372) — an
   * ease, then an FTMS Stop. ⚠️ On the trainer #372 was measured on, what it
   * holds stays applied after the Stop, which is why the ease goes first
   * (@see beginRelease).
   *
   * Failures are swallowed on purpose: this runs while the ride is being
   * stopped, and a rejection here must not leave the recording unstopped.
   * {@link TrainerSnapshot.releaseFault} says what the rider needs to know —
   * that the machine may still be holding resistance.
   *
   * ⚠️ Joins a release already on the wire — the workout's, when a ride with a
   * workout in it stops — rather than sending a second one. That works because
   * `hasControl()` is still `true` while that Stop is queued, so this reaches
   * {@link releaseTrainer}, which returns the one in flight.
   *
   * ⚠️ Waits for the Stop, except behind a walk up from a descent.
   */
  async function stopTrainer(): Promise<void> {
    const client = control();
    if (client === undefined || !client.hasControl()) {
      return;
    }
    const released = releaseTrainer(client);
    if (releaseWalk !== undefined) {
      // Walking up from a descent, for up to about 13 seconds: the ride's end
      // waits for none of it, and what became of it is on `releaseFault`.
      return;
    }
    try {
      await released;
    } catch {
      // Recorded on `releaseFault` by `releaseTrainer`.
    }
  }

  /**
   * {@link stopTrainer} for the end of a ride, which also sends the Stop of a
   * ride whose trainer had control taken from it — #4297.
   *
   * Once the ride's automatic re-acquires are spent (#4282), a trainer another
   * app took stays taken, and {@link stopTrainer} sends nothing to a client
   * without control — so the ride's last gradient or target was left on the
   * machine with no notice. The Maintainer decision of 2026-12-12: ending the
   * ride still sends the Stop. So a trainer named by
   * {@link controlTakenDuringRide} that does not hold control now is owed one
   * ({@link stopOwedTo}), and {@link payOwedStop} asks for control once and
   * sends it, or says the machine may still be holding resistance and sends
   * it when the trainer comes back.
   *
   * ⚠️ Only here. End ERG mid-ride goes through {@link stopTrainer} alone: a
   * Request Control the rider did not press, in the middle of a ride, would
   * be taking the machine back.
   */
  async function releaseAtTheEndOfTheRide(): Promise<void> {
    const entry = trainerEntry();
    if (
      entry === undefined ||
      controlTakenDuringRide !== entry.device.identity.id ||
      control()?.hasControl() === true
    ) {
      await stopTrainer();
      return;
    }
    stopOwedTo = entry.device.identity.id;
    await payOwedStop(entry);
  }

  /**
   * Send the Stop an ended ride owes `entry`'s trainer — #4297, @see
   * stopOwedTo. One Request Control and then the one release,
   * {@link releaseTrainer}; never a target. Never throws.
   *
   * Not sent, and {@link RELEASE_INCOMPLETE} said instead, while the trainer
   * cannot be asked: its link is down, it offers this app no control point,
   * or a trainer's forget holds control back (#721). A Request Control the
   * machine refuses — another app keeps it — is said the same way. The debt
   * stays either way, for the trainer's return.
   *
   * ⚠️ Once its Request Control is sent, the Stop follows a grant whatever
   * happened to the debt meanwhile (#4361): a new ride that starts while the
   * machine answers drops the debt, and the grant then lands in that ride.
   * Only a Forget, another pairing or a dispose stops it. A game ride open
   * when the machine answers does not stop it either: the grant is kept from
   * the game instead, that one and any opened later (#4551, #4646, @see
   * grantedForTheOwedStop).
   */
  async function payOwedStop(entry: SensorEntry): Promise<void> {
    const id = entry.device.identity.id;
    if (stopOwedTo !== id || sensors.get(id) !== entry || disposed) {
      return;
    }
    const client = entry.trainer?.control;
    if (client === undefined || entry.state !== 'connected' || holdsTrainerControlBack()) {
      releaseFault = RELEASE_INCOMPLETE;
      changed();
      return;
    }
    try {
      if (!client.hasControl()) {
        // #4551: before the request, not after the grant, so there is no moment
        // at which the client holds control and the game may use it — and so
        // that a grant the rider asked for first is not marked after it.
        grantedForTheOwedStop.add(client);
        await client.requestControl();
      }
    } catch (error) {
      releaseFault = `${RELEASE_INCOMPLETE} (${describe(error)})`;
      changed();
      return;
    }
    // A Forget or another pairing while the machine answered: this client is
    // not the trainer's any more, and a Forget sends its own release.
    if (entry.trainer?.control !== client || disposed) {
      return;
    }
    // ⚠️ #4361: NOT bailed out of when a new ride began while the machine
    // answered, although that ride dropped the debt. The grant was asked for
    // to send this Stop, and without it this app would hold control of a
    // machine still on whatever another app had set until the ride wrote its
    // own target, which a free ride never does. The client's one queue puts
    // the Stop ahead of anything the new ride writes after it.
    stopOwedTo = undefined;
    // Asked for again and granted: "Control lost" would now be false.
    controlLost = undefined;
    try {
      await releaseTrainer(client);
    } catch {
      // Recorded on `releaseFault` by `releaseTrainer`.
    }
    changed();
  }

  return controller;
}

/**
 * What a directed game ride hands the controller beside each record — #2712's
 * review: what its log replays with (`@onyourleft/store` §`PacerModelFact`)
 * but the start, which the controller works out on the recording's clock.
 */
export type PacerRideFacts = Omit<PacerModelFact, 'version' | 'decisions' | 'startedAt'> & {
  /**
   * Which directed game ride this is — #2727: a number no other directed
   * game ride in the page has had, the same on every record of one. A record
   * with another begins a new ride's log. Never saved: the log is one ride's.
   */
  readonly gameRide: number;
};

/**
 * The pacer's log as it is saved, or `undefined`: none for a ride with no
 * decision, and none for one whose start on the recording's clock was never
 * known — a log that cannot be placed in its recording does not replay, and
 * the store would refuse it.
 */
function pacerModelToSave(
  decisions: readonly PacerDecisionRecord[],
  ride: (PacerRideFacts & { readonly startedAt: UnixSeconds | undefined }) | undefined,
): PacerModelFact | undefined {
  if (decisions.length === 0 || ride?.startedAt === undefined) return undefined;
  return {
    version: MODEL_PACER_CODE_VERSION,
    decisions: [...decisions],
    pacerWPerKg: ride.pacerWPerKg,
    startedAt: ride.startedAt,
    routeId: ride.routeId,
    position: ride.position,
    ...(ride.wind === undefined ? {} : { wind: ride.wind }),
  };
}

/**
 * Log a fault the controller caught and went on from. The error's class and
 * never its message, which can carry any number the code was handed — a
 * coordinate among them (ADR 0004 D; `game/ride-fault.ts` §`rideFaultLog`).
 */
function reportFault(where: string, error: unknown): void {
  const kind = error instanceof Error ? error.name : typeof error;
  console.error(`On Your Left: a fault in ${where} (${kind}) was caught.`);
}

/** The number a measurement carries, whichever capability it is. */
function valueOf(measurement: SensorMeasurement): number {
  switch (measurement.capability) {
    case 'power':
      return measurement.power;
    case 'cadence':
      return measurement.cadence;
    case 'heart-rate':
      return measurement.heartRate;
    case 'speed':
      return measurement.speed;
  }
}

/** The clock a browser supplies. Not used by this module; `main.tsx` passes it in. */
export function browserClock(): UnixSeconds {
  return unixSeconds(Date.now() / 1000);
}
