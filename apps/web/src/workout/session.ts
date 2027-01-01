// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The workout control loop — where #14's player meets a real trainer.
 *
 * `packages/domain`'s player decides and writes nothing;
 * `packages/sensors/protocol`'s `ErgWriter` writes and decides nothing. This
 * file is the third piece, and it is deliberately in `apps/web`: the player
 * lives in a package that may not name a GATT characteristic, the writer lives
 * in one that may not name a workout, and neither may import the other's
 * concern. Joining them is a product decision and this is where product
 * decisions go.
 *
 * ## What a tick does
 *
 * One call, one intent, at most one write offered. The loop does **not** await
 * the write inside the tick: a `setTargetPower` that takes four seconds must
 * not hold up the next second of the ride, and the player already refuses to
 * ask again while one is outstanding. The acknowledgement comes back
 * asynchronously and calls {@link WorkoutPlayer.acknowledge}, which is what
 * releases the next ask.
 *
 * ⚠️ **That is the whole of "sent and acknowledged before the interval is
 * treated as begun"** (#14's second criterion). It is a property of two objects
 * agreeing, not of one of them, which is why it is asserted here against a
 * simulated trainer rather than in either package alone.
 *
 * ## A large rise is ramped, not stepped — #4425
 *
 * The owner's ruling of 2026-12-15: an ERG target more than
 * {@link LARGEST_ERG_STEP_WATTS} above the one the trainer CONFIRMED is
 * written as a ramp over {@link ERG_STEP_RAMP_SECONDS}, one write a tick,
 * ending at the block's target (§`ergStepCap`) — a block change, a Resume from
 * the floor, a relief lifted. ⚠️ **No step of it is more than a fifth of the
 * rise above the last target the trainer CONFIRMED** (#4552): ticks far apart,
 * or a trainer slow to answer, make the ramp longer and never a step larger,
 * and a step the trainer refused or never answered is followed by more steps,
 * however little is left (#4647). A trainer that can no longer be said to hold
 * a target after an ease, a pause or a lost link is written its floor first,
 * and climbs from that ({@link ergStepCap}, `viaFloor`).
 * A fall, a smaller rise and a first target with none confirmed — a workout's
 * first block, the first after a free ride on a flat road (owner, 2026-12-19) —
 * are written at once, and a ramp block's own climb is never split. ⚠️ Not the
 * first after a free ride that cut a carry-on's climb short, or came before it:
 * after a reconnect the climb is still owed (#4647, `viaFloor`).
 * ⚠️ **Only what is written is ramped**: the player's plan, its clock, the
 * target it reports and what the ride records are the block's, and the workout
 * graph waits out the ramp ({@link WorkoutSessionState.ramping}) before it
 * calls the trainer's target a different one (`workout-graph.ts`
 * §`BLOCK_START_GRACE_SECONDS`).
 *
 * ## Easing the trainer, and letting it go — two different commands (#372, #441)
 *
 * ⚠️ **This section has been rewritten twice, and a reviewer who remembers
 * either earlier version is reading an old file** — first `stop()` was "the op
 * code that means what a rider means by *let me ride*", then PR #442 made the
 * end of a workout an FTMS Reset. On the trainer #372 was measured on, an
 * acknowledged `0x08` Stop left a 200 W ERG target applied — as cadence fell
 * from 55 to 46 rpm the power ROSE from 99 W to 175 W — and an acknowledged
 * `0x01` Reset did exactly the same. What that trainer DID obey, to within
 * ±2 W, is a new `0x05` target. So:
 *
 * - **Easing the trainer inside the workout** — a free-ride block, a stalled
 *   rider, the ride paused — writes the machine's **lowest target**:
 *   {@link WorkoutSessionOptions.powerFloor}, the minimum of the Supported
 *   Power Range the trainer itself reported, through the same ERG writer as
 *   every target. Never a hard-coded floor, and never a Stop (#441). ⚠️ The
 *   three are one decision for one reason: in each of them the player has
 *   stopped judging the rider's cadence — a free ride has no target to relieve,
 *   a stalled rider is past relief, a paused player does not tick — so a target
 *   left on the machine there is an ERG loop with **no spiral protection at
 *   all**. The owner's acceptance of a Stop that does not release (#372) is
 *   about the moment after a ride; these are during one.
 * - **The end of the workout** — it finished, or the rider ended it, or the
 *   ride stopped — is {@link TrainerControl.letGo}, the ride controller's one
 *   release, which sends a Stop and keeps control. The owner accepted that the
 *   machine may keep its last target after a workout (#372, 2026-09-21), and
 *   reversed that on 2026-12-15 for every release, not only a workout's.
 * - ⚠️ **So since #2348 the end of a workout steps the trainer down first** —
 *   and since 2026-12-15 every release does, written by the ride controller
 *   by what was last written (a flat road after a free stretch, the floor
 *   after a target), so a `stepDownTo` of `undefined` still eases.
 *   A Stop leaves the last target applied, and the last target of a ramp test
 *   is the highest of the ride, under a rider who is spent: the measured
 *   trainer would have gone on holding 373 W with nothing judging cadence.
 *   {@link WorkoutTrainer.letGo} is handed the floor, and the ride controller
 *   writes it as a `0x05` immediately before the Stop, on the one queue, so
 *   what the Stop leaves applied is the least the machine can be asked to
 *   hold. A step-down the trainer did not confirm is told as
 *   {@link STEP_DOWN_UNCONFIRMED}.
 *
 * ⚠️ **The floor is still a target**, and that is the trade #441 names: FTMS
 * treats 0 W as a target too, and a trainer holding its floor still has the
 * flywheel loaded at that floor. It is the least an ERG machine can be asked to
 * hold — which on the measured trainer is a great deal less than what a Stop
 * left behind. A spiralling rider who is still pedalling is eased to
 * `RELIEF_SHARE` of the target instead (`packages/domain/src/workout/erg-safety.ts`),
 * raised to the floor if that would fall under it — an ease the machine would
 * refuse as out of range would rescue nobody.
 *
 * ## A free ride on a flat road — #3619
 *
 * ⚠️ **The floor is still ERG**, so since #3619 a free stretch is not eased to
 * it where the machine can do better. A trainer holding its floor LOWERS its
 * resistance as the rider pushes harder, so a "free" sprint could not be
 * ridden as a sprint. Where the machine takes Set Indoor Bike Simulation
 * Parameters (Target Setting bit 13, {@link WorkoutTrainer.canRideFlat}), a
 * free stretch is a `0x11` to a flat road ({@link FLAT_ROAD}, grade 0): out of
 * ERG, with resistance that rises with speed. The next ERG stretch writes its
 * `0x05` again. Three things are free stretches:
 *
 * - a free-ride block;
 * - a stretch short and hard enough to be a sprint (`short-hard-block.ts`);
 * - the whole of the workout while the rider has switched ERG off
 *   ({@link WorkoutSession.setErg}). The clock, the blocks and the targets on
 *   screen carry on; only what the trainer is told changes.
 *
 * Where the machine cannot (bit 13 clear), or refuses the flat road, the free
 * stretch is eased to the floor as before (#441), so no ERG target is ever
 * left above the floor while nothing judges cadence. One case writes nothing:
 * the trainer may still be on a descent from before the workout
 * ({@link WorkoutTrainer.mayBeOnADescent}) and its floor is over
 * {@link FLOOR_EASE_CEILING}. A flat road and that floor are both heavier than
 * what it holds, so it keeps that until the first block with a target. A stalled rider and a
 * pause are still eased to the floor, and the end of the workout is unchanged
 * (#2348): a flat road is not a rescue. ⚠️ **The grade cannot come from the
 * workout**: {@link WorkoutTrainer.rideFlat} takes no parameters.
 *
 * ⚠️ **No test here can prove a real trainer eases.** Every assertion is about
 * what is SENT. Validation 0002 Part S is the pedal-through that says whether
 * power falls.
 *
 * ⚠️ **The release is reached through {@link WorkoutSessionOptions.control},
 * not through the writer; the ease goes through the writer.** `ErgWriter`'s
 * sink is deliberately narrowed to `setTargetPower` so it cannot send a Reset
 * by mistake (FTMS §4.16.2.1), and `erg-writer.test.ts` pins that with a
 * `@ts-expect-error`. #441's ease needs nothing more than that one method —
 * which is why it did not widen the sink.
 */

import {
  createThresholdTestPlayer,
  createWorkoutPlayer,
  ergCeiling,
  seconds,
  THRESHOLD_POWER_MAXIMUM,
  usableThresholdPower,
  watts,
  type CadenceReading,
  type HeartRateHoldContext,
  type HeartRateSample,
  type PlayerPlan,
  type PowerReading,
  type PlayerState,
  type Seconds,
  type ThresholdTest,
  type ThresholdTestPlayer,
  type ThresholdTestProgress,
  type Watts,
  type WorkoutPlayer,
  type WorkoutRescue,
  type WorkoutSegment,
  type WorkoutTimeline,
  gradePercent,
} from '@onyourleft/domain';
import {
  createErgWriter,
  type ErgSink,
  type ErgWriter,
  type SimulationParameters,
  type TrainerControl,
  type TrainerRelease,
} from '@onyourleft/sensors/protocol';
import { isSensorError } from '@onyourleft/sensors';
import { TargetHeldBack } from '../ride/held-back';
import { METRIC_STALE_AFTER_SECONDS } from '../ride/metrics';
import { reliefAtFloorReason } from './rescue-text';
import { ridesAsShortHard } from './short-hard-block';

/** How long a cadence history is kept for the ERG rule. */
export const CADENCE_HISTORY_SECONDS = 30;

/**
 * How long a heart-rate history is kept for the hold (#1240). The hold reads
 * at most the last 15 s (H7's fallback), so 30 s is that with room to spare.
 */
export const HEART_RATE_HISTORY_SECONDS = 30;

/**
 * The most a workout's own target is raised to reach the trainer's reported
 * minimum, in watts, when writing that minimum could RAISE what the trainer
 * holds (#1305). Past it the session writes nothing for that target and tells
 * the rider. A minimum at or below a target the trainer may already be
 * holding is written whatever the gap: it can only ease.
 *
 * ⚠️ **A pick, not a measurement** (owner ruling, 2026-10-12). The minimum is
 * what the machine reported at pairing, which is untrusted input (CLAUDE.md
 * §6): a machine that reports a 300 W minimum would otherwise have every
 * block under it written at 300 W. Nothing was measured to arrive at 50.
 */
export const LARGEST_RAISE_WATTS = 50;

/**
 * How long a workout carried on after its trainer reconnected takes to ease
 * back up to the block's target, in seconds — #2669, the owner's ruling of
 * 2026-11-16: "a ramp, not a step". From the trainer's own lowest target
 * ({@link WorkoutSessionOptions.powerFloor}) to the block's, in a straight
 * line, one write a tick (@see WorkoutSession.carryOn). As with
 * {@link ERG_STEP_RAMP_SECONDS} it is also the least number of steps: ticks
 * far apart add to the time and not to the step (#4647).
 *
 * ⚠️ **A pick, not a measurement.** "A few seconds" was the ruling; ten is
 * long enough that a rider who has only just found the pedals again is not
 * met with an interval's full target, and short enough that the interval is
 * still the interval.
 */
export const CARRY_ON_RAMP_SECONDS = 10;

/**
 * The largest rise in ERG target a workout writes in one step, in watts —
 * #4425, the owner's ruling of 2026-12-15: "ramp large ERG jumps over a few
 * seconds". A block whose target is more than this above the target the
 * trainer CONFIRMED is reached by a ramp of {@link ERG_STEP_RAMP_SECONDS};
 * a smaller rise, and every fall, is written at once.
 *
 * ⚠️ **A pick, not a measurement**, and the same number as
 * {@link LARGEST_RAISE_WATTS} on purpose: the most this file already lets a
 * trainer's load go up by in one write it did not ask the rider about.
 */
export const LARGEST_ERG_STEP_WATTS = 50;

/**
 * How long a large rise in ERG target takes, in seconds — #4425. From the
 * target the trainer confirmed to the block's, in a straight line, one write
 * a tick: the first step on the block's first tick, the block's own target on
 * the last (@see LARGEST_ERG_STEP_WATTS). So it is also the least number of
 * steps: a tick that comes late, or a step confirmed late, adds to the time
 * and not to the step (#4552).
 *
 * ⚠️ **A pick, not a measurement.** "A few seconds" was the ruling. Half of
 * {@link CARRY_ON_RAMP_SECONDS}, because this rider is already pedalling
 * against the last block's target, where that one has only just found the
 * pedals; and short enough that a minute's interval is still a minute's.
 */
export const ERG_STEP_RAMP_SECONDS = 5;

/**
 * The one simulation a workout ever writes — #3619: a flat road, grade 0,
 * still air and the client's default rolling and wind resistance, so the
 * resistance rises with the rider's speed as it would outdoors on the flat.
 *
 * ⚠️ **The only grade that can reach a trainer from a workout.** Written by
 * {@link WorkoutTrainer.rideFlat}, which takes no parameters, so nothing a
 * workout file says can put a hill under a rider in an interval.
 */
export const FLAT_ROAD: SimulationParameters = Object.freeze({ grade: gradePercent(0) });

/**
 * The flat road a release writes before its Stop (`ride/controller.ts`
 * §`beginRelease`) — the same road as {@link FLAT_ROAD}, as a different
 * object. ⚠️ **The identity is the point**: `ride/foreground-trainer.ts` lets
 * THIS one through from the background on iOS, because a release is never
 * held, and holds {@link FLAT_ROAD} like every other setpoint, because a
 * workout's free stretch is not a release (D-15, #1764; owner, 2026-12-15).
 */
export const RELEASE_FLAT_ROAD: SimulationParameters = Object.freeze({ grade: gradePercent(0) });

/**
 * The highest reported floor this app will write as an ease — the release's
 * step-down (#2348) and a workout's pause or stalled-rider ease (#441).
 *
 * ⚠️ **The floor is the machine's own Supported Power Range minimum, and the
 * protocol bounds it only by `minimum <= maximum <= 2000 W`.** An ERG target
 * holds power, so its torque rises as cadence falls: a "floor" of 150 W under
 * a rider who has stopped pushing is a load, not an ease. Above this the ease
 * is a flat road where the machine takes one; a release that cannot write one
 * sends its Stop alone and says the machine may still be holding resistance.
 *
 * 100 W is a default for the owner to adjust: the smart trainers this project
 * has seen report a minimum of 0 W, and none it knows of reports one near
 * 100 W. Not checked against a list of real machines.
 */
export const FLOOR_EASE_CEILING: Watts = watts(100);

/**
 * What the session needs from a trainer.
 *
 * `setTargetPower`, `stop` and `letGo` and nothing else that COMMANDS — in
 * particular **not** the bare `reset`, and not `requestControl`, which the
 * ride screen has already done by the time a workout starts. Narrowed for the
 * same reason `ErgSink` is: a method that is not on the type cannot be called
 * by a later edit. `letGo` is here since #372 and is called from exactly one
 * place, {@link createWorkoutSession}'s `finish`, which runs once per session.
 *
 * `targetPower` is a read and sends nothing (#1305): what the control client
 * believes the trainer's ERG target to be, which is how the session knows of
 * a target set BEFORE it existed (a hand-set one on the Ride screen).
 * ⚠️ Required, not optional: left out, every raise would be judged as if the
 * trainer held nothing.
 */
export type WorkoutTrainer = Pick<TrainerControl, 'setTargetPower' | 'stop' | 'targetPower'> & {
  /** When a target may be written, for the writer: @see ErgSink. */
  readonly turn?: ErgSink['turn'];
  /**
   * Let the trainer go at the end of the workout (#372), stepping it down to
   * `stepDownTo` first when that is given (#2348).
   *
   * ⚠️ **The step-down and the Stop are written together, in that order, by
   * the ride controller's one release** (`ride/controller.ts`
   * §`beginRelease`), not here: it is the release that is joined with any
   * other already on the wire, and a `0x05` written after a Stop would take
   * the machine back into ERG after the rider was told it had been let go.
   * Rejects when the Stop could not be sent at all, as `letGo` does.
   */
  letGo(stepDownTo: Watts | undefined): Promise<WorkoutRelease>;
  /**
   * Whether this machine takes Set Indoor Bike Simulation Parameters (FTMS
   * Target Setting bit 13) — #3619. A read, asked on every free stretch,
   * because the trainer may be another connection after a reconnect.
   * `false`: a free stretch is eased to the floor (#441).
   */
  canRideFlat(): boolean;
  /**
   * Put the trainer on a flat road — `0x11` with {@link FLAT_ROAD} — which
   * takes it out of ERG (#3619). Rejects when the machine refused or did not
   * answer; the session then eases it to the floor. Resolves `false` when the
   * app did not send it, because the trainer may still be on a descent
   * ({@link mayBeOnADescent}): nothing was refused, and nothing says so.
   *
   * ⚠️ **No parameters, on purpose**: the grade is {@link FLAT_ROAD}'s, and a
   * method that takes none cannot be handed one by a later edit.
   */
  rideFlat(): Promise<boolean>;
  /**
   * Whether the trainer may still hold a descent from before this workout, with
   * no ERG target sent since that may have replaced it
   * (`ride/controller.ts` §`heldSinceLoss`). A read: it sends nothing.
   */
  mayBeOnADescent(): boolean;
};

/** What the end of a workout achieved, as far as the machine said (#2348). */
export interface WorkoutRelease {
  /** The Stop's own answer. */
  readonly stop: TrainerRelease;
  /**
   * Whether the trainer confirmed the step-down written before the Stop:
   * `false` when it refused or did not answer, so it may still hold the
   * workout's last target; `undefined` when no step-down was written.
   */
  readonly steppedDown: boolean | undefined;
}

export interface WorkoutSessionOptions {
  readonly timeline: WorkoutTimeline;
  readonly thresholdPower: Watts;
  readonly control: WorkoutTrainer;
  /**
   * The lowest ERG target this trainer accepts — the minimum of the Supported
   * Power Range **the machine itself reported** (#441). What an ease writes,
   * and what a workout target under it is raised to (#1297), unless that
   * could raise what the trainer holds and is a raise of more than
   * {@link LARGEST_RAISE_WATTS} (#1305).
   *
   * ⚠️ Required, with no default: a default would be the hard-coded floor
   * #43's criteria forbid, and a floor below the machine's minimum would be
   * refused as out of range — an ease that rescues nobody.
   */
  readonly powerFloor: Watts;
  /**
   * The top of the machine's own Supported Power Range, which H3 puts over a
   * heart-rate hold's ceiling (#1240). Absent, the hold is bounded by its own
   * shares and the ERG writer by the range as always.
   */
  readonly powerCeiling?: Watts | undefined;
  /**
   * The machine's own Minimum Power Increment — #4647. The control client
   * rounds every target to the NEAREST of them, so a ramp's step is rounded
   * down to one here first: rounded up on the wire it would be a larger step
   * than was planned. Absent, 1 W.
   */
  readonly powerIncrement?: Watts | undefined;
  /**
   * What a heart-rate hold needs to know about the rider (#1240). Absent — the
   * rider has not set their own threshold heart rate, or a threshold is
   * assumed — every hold block rides steady at its start share (H1).
   */
  readonly heartRateHold?: HeartRateHoldContext | undefined;
  /**
   * Whether a heart-rate strap is paired, asked on every tick. `false` (or
   * absent) hands the player NO history at all, which is "no strap"; a strap
   * that is paired and quiet hands it an empty or stale one, which is
   * silence — never a zero (ADR 0048 H7).
   */
  readonly heartRateStrap?: (() => boolean) | undefined;
  /**
   * How long with no power reading, once power has been heard, before the
   * trainer counts as gone quiet and an ERG target is eased to the floor —
   * #3620. The ride's own stale limit, so the target is eased when the
   * metric grid stops showing power. Defaults to
   * {@link METRIC_STALE_AFTER_SECONDS}.
   */
  readonly staleAfterSeconds?: number | undefined;
  /** Told what happened, so a screen can re-render. */
  readonly onChange?: ((state: WorkoutSessionState) => void) | undefined;
  /**
   * The threshold test this workout is — #3677. Present, the session rides it
   * with `createThresholdTestPlayer` in place of `createWorkoutPlayer`, so the
   * first stall-rescue verdict in the test's effort, or
   * {@link WorkoutSession.finishEffort}, ends the effort, releases the trainer
   * and starts the cool-down; nothing higher is asked afterwards.
   *
   * ⚠️ **A test refuses three things an ordinary workout has**: a start part
   * way in ({@link WorkoutSession.start} throws for any `at` but nought), a
   * re-plan ({@link WorkoutSession.revise} and `keepPlan` answer `false`) and a
   * heart-rate hold ({@link heartRateHold} is not handed to its player). A test
   * ridden shorter, re-planned or held to a heart rate is not the test its
   * arithmetic assumes (`library/test.ts`).
   */
  readonly test?: ThresholdTest | undefined;
}

export interface WorkoutSessionState {
  readonly player: PlayerState;
  /** What the trainer last confirmed it holds, after quantisation. */
  readonly holding: Watts | undefined;
  /** True between an offered target and its answer. */
  readonly writing: boolean;
  /**
   * What the workout asked for, when the target the trainer holds is that ask
   * raised to the trainer's minimum (#1297). `undefined` whenever the
   * workout's own number was offered, after an ease, a lost link and the end
   * of the workout, and **until the raised target has landed**: while
   * {@link holding} is still some other number this says nothing, so a
   * screen cannot put "this block asks for 75 W" beside "Holding 250 W".
   *
   * So a screen can say why the trainer holds more than the block asks
   * (#1305).
   */
  readonly raisedFrom: Watts | undefined;
  /**
   * Whether the block's own target is NOT being sent, because sending it
   * would be a large raise (#1305) — the fact behind the sentence
   * {@link lastFault} carries then, for a screen that draws rather than says
   * (#1307's graph: no target the trainer was not sent is drawn as confirmed).
   */
  readonly raiseRefused: boolean;
  /**
   * Whether what the trainer holds is a step this session chose on the way up
   * to the block's target — #4552: from the first step the trainer confirms
   * until the target itself is answered. After a {@link WorkoutSession.resume}
   * also from the press, when the trainer is still at the floor the pause
   * eased it to and nothing is written yet, until the first target is answered
   * (#4580, the owner's ruling of 2026-12-19: the way back up after a Resume is
   * like the way up at a block's start). So a graph can wait for as long as
   * the ramp takes, which ticks far apart or a slow trainer make longer than
   * {@link ERG_STEP_RAMP_SECONDS}. `false` as soon as a step is refused or not
   * answered, and after an ease, a free stretch, a lost link or the workout's
   * end: then what the trainer holds is not on its way anywhere.
   */
  readonly ramping: boolean;
  /**
   * The stall rescue in force, as the rider is told it — #585, and #1305's
   * second pass. The player's own (`player.rescue`), except for a relief that
   * cannot lower anything: the block was itself at or under the trainer's
   * minimum, the relief asks for less, and the trainer has acknowledged the
   * minimum. Then the rescue's "it has been eased" would be untrue (the
   * trainer holds the same number it held before), and the reason is
   * {@link reliefAtFloorReason} instead. Screens read this, not the player's.
   */
  readonly rescue: WorkoutRescue | undefined;
  /**
   * How many cadence readings are being kept for the ERG rule.
   *
   * A diagnostic, and the one number that says whether the spiral rule has
   * anything to judge on at all: a trainer with no cadence leaves this at zero
   * for the whole ride, and #14's rule is correctly silent rather than broken.
   * It is also the only place {@link CADENCE_HISTORY_SECONDS} is observable —
   * the retention window cannot change any verdict, because `assessErgCadence`
   * filters its own eight-second window regardless, so without this the bound
   * would be a guard nothing could see.
   */
  readonly cadenceRetained: number;
  /**
   * Where the threshold test is, and how its effort ended — #3677. `undefined`
   * for a workout that is not a test.
   */
  readonly test?: ThresholdTestProgress | undefined;
  /**
   * The last write this session could not complete.
   *
   * Kept rather than thrown: a workout does not end because one setpoint was
   * refused, and the next tick asks again. A screen shows it so a rider is not
   * left wondering why the resistance did not change.
   *
   * ⚠️ Also where a raise the session REFUSED to make is told (#1305): while
   * the block's target is not being sent this is that sentence, in place of
   * an older fault.
   */
  readonly lastFault: string | undefined;
  /**
   * Whether the rider has switched ERG off (#3619, {@link WorkoutSession.setErg}).
   * The workout's clock, blocks and targets carry on; the trainer is on a flat
   * road, or at its floor where it cannot ride one.
   */
  readonly ergOff: boolean;
  /**
   * Whether the trainer confirmed the flat road ({@link FLAT_ROAD}) and has
   * been written no target since — #3619. While it is, {@link holding} is
   * `undefined`: the machine holds no ERG target.
   */
  readonly flatRoad: boolean;
}

/** One target handed to the writer. @see `lastOffered` in {@link createWorkoutSession} */
interface Offered {
  readonly target: Watts;
  /** A step under the block's target, on a ramp up to it (#2669, #4425). */
  readonly ramped: boolean;
  /** The trainer held such a step when this was offered. @see WorkoutSessionState.ramping */
  readonly fromStep: boolean;
  /** What the trainer answered it with, once it has. */
  landed: Watts | undefined;
}

export interface WorkoutSession {
  state(): WorkoutSessionState;
  /**
   * Begin at `now`, `at` seconds into the plan — #3616: where the rider chose
   * to start (`player.ts` §`start`, which refuses an `at` outside the plan).
   * Writes nothing itself: the first target is the next tick's, and it is the
   * target at `at`.
   */
  start(now: Seconds, at?: Seconds): void;
  /** Advance the clock and act. Never rejects. */
  tick(now: Seconds): void;
  /**
   * The rider's *Stop the test* in a threshold test's effort — #3677: the
   * test player's `done(now)`, which ends the effort there, and the release
   * and cool-down that follow, acted on at once. Writes nothing and changes
   * nothing outside a test, outside its effort, or a second time.
   */
  finishEffort(now: Seconds): void;
  /** One cadence reading, for the ERG spiral rule. */
  observeCadence(reading: CadenceReading): void;
  /**
   * One power reading, for the ERG spiral rule's fallback when no cadence is
   * heard (#3620). As with heart rate, a reading that did not arrive is not
   * passed: once power has been heard, a history that goes stale is a
   * trainer gone quiet, which eases the target to the floor.
   */
  observePower(reading: PowerReading): void;
  /**
   * One heart-rate reading, for the hold (#1240). A dropped reading is NOT
   * passed — there is no reading to pass — so a strap that goes quiet leaves
   * a history that goes stale, which the hold reads as silence.
   */
  observeHeartRate(reading: HeartRateSample): void;
  pause(now: Seconds): void;
  resume(now: Seconds): void;
  /**
   * Nothing ticked between `from` and `now`: the app was suspended — #3842.
   * The workout's clock stops at `from` and runs on from `now`. Writes
   * nothing itself, and unlike {@link pause} does not ease the trainer: it
   * held the last target throughout, and the next tick asks for the one at
   * `from` again, which is that target. @see WorkoutPlayer.suspended
   */
  suspended(from: Seconds, now: Seconds): void;
  /** The trainer link dropped. Pauses; loses nothing. */
  linkLost(now: Seconds): void;
  /**
   * Carry on after the trainer came back from a lost link — #2669, the
   * owner's ruling of 2026-11-16. {@link resume}, and then the block's
   * target is NOT written at once: every target is capped by a ramp that
   * rises from the trainer's lowest target to the block's own over
   * {@link CARRY_ON_RAMP_SECONDS}, one write a tick, each acknowledged before
   * the next. A target the block asks for under the ramp is written as it
   * is; an ease and the end of the workout are never held back.
   *
   * ⚠️ Writes nothing itself. The first write is the next tick's, which is
   * why the ride controller calls this only once the rider is pedalling and
   * control has been taken again (`ride/controller.ts` §`carryOnWorkout`).
   */
  carryOn(now: Seconds): void;
  /**
   * The rider's ERG switch — #3619. Off, every stretch is ridden free (the
   * module note §"A free ride on a flat road"): the clock, the block and the
   * targets on screen carry on, and no `0x05` is written. On again, the next
   * tick writes the current block's target.
   *
   * Writes nothing itself; the next tick does. `false` when switching off is
   * refused — the machine cannot ride a flat road (Target Setting bit 13
   * clear), or the workout is over — and then nothing has changed. Switching
   * on is never refused.
   */
  setErg(on: boolean): boolean;
  /**
   * The rider has just paused: a target that still waits for its turn
   * ({@link ErgSink}) is not written meanwhile, before the tick that pauses
   * the workout. Writes nothing; one already on the wire is left to the pause's
   * own ease, and a workout that rides on asks for its target again.
   */
  dropWaitingTarget(): void;
  /** End the workout and release the trainer — see the module note. */
  stop(): void;
  /**
   * End the workout **without** releasing the trainer, because another workout
   * is taking it over on this same control.
   *
   * ⚠️ Not `stop()`. A release is the ride controller's, joined with any other
   * and marking the trainer as let go — which is not true of a trainer the next
   * workout is about to drive. The outgoing session sends a bare Stop and its
   * writer is closed, so a target of its own still in flight cannot land on
   * top of the replacement.
   */
  supersede(): void;
  /**
   * Hand the player a revised plan to read from the end of the block being
   * ridden (#1244, ADR 0048 D-2). It writes nothing: the player asks for the
   * revised block's target at the boundary, through the same writer as every
   * other target. `false` when the player will not take it
   * (`player.ts` §`revise`), and then nothing has changed.
   */
  revise(timeline: WorkoutTimeline): boolean;
  /** Drop a revision still waiting for its boundary: the rider's *Keep the plan*. */
  keepPlan(): boolean;
  /** The plan being ridden and the revision waiting, if any. Sends nothing. */
  plan(): PlayerPlan;
  /** Resolves once no write is outstanding. For tests and for a clean teardown. */
  settled(): Promise<void>;
}

/**
 * @throws {RangeError} with {@link THRESHOLD_NOT_RIDDEN} when `thresholdPower`
 * is not a usable threshold (`usableThresholdPower`: finite, above zero, and
 * at most `THRESHOLD_POWER_MAXIMUM`). Thrown before anything is built, so no
 * target of such a workout reaches the trainer. The ride controller checks
 * first and refuses with the same words, so a rider never meets the throw.
 */
export function createWorkoutSession(options: WorkoutSessionOptions): WorkoutSession {
  const { thresholdPower, control, powerFloor, onChange } = options;
  if (usableThresholdPower(thresholdPower) === undefined) {
    throw new RangeError(THRESHOLD_NOT_RIDDEN);
  }

  const trainerRange =
    options.powerCeiling === undefined
      ? undefined
      : { minimum: powerFloor, maximum: options.powerCeiling };
  // #3677: a test is ridden by the test player, with no heart-rate hold.
  const test =
    options.test === undefined
      ? undefined
      : createThresholdTestPlayer({ test: options.test, thresholdPower, trainerRange });
  const player: WorkoutPlayer =
    test === undefined
      ? createWorkoutPlayer({
          timeline: options.timeline,
          thresholdPower,
          heartRateHold: options.heartRateHold,
          trainerRange,
        })
      : asWorkoutPlayer(test);
  // Every target of this ride, an ease and a hold's included, is bounded by
  // a multiple of the threshold before it reaches the wire, not only by the
  // device's 2000 W cap (`erg-writer.ts` §"A per-ride ceiling"). The ceiling
  // follows the threshold, so it does not make an implausible threshold
  // safe; that is refused above, before anything is built.
  const ceiling = ergCeiling(thresholdPower, powerFloor);
  const writer: ErgWriter = createErgWriter(control, { ceiling });

  let cadence: CadenceReading[] = [];
  let heartRate: HeartRateSample[] = [];
  /** #3620: kept as cadence is, and handed over only once any has arrived. */
  let power: PowerReading[] = [];
  let powerHeard = false;
  const silentAfter = seconds(options.staleAfterSeconds ?? METRIC_STALE_AFTER_SECONDS);
  let lastFault: string | undefined;
  /**
   * A target of this workout was held back while the iOS app was in the
   * background — #1764. Cleared by the next one to land, which says so.
   */
  let missedInBackground = false;
  /**
   * Whether the trainer has been eased to its floor since this session last
   * set a target.
   *
   * ⚠️ **Starts `false`, meaning "assume it is holding something".** The
   * session does not know what the ride screen did before it — #49's own ERG
   * control may have left a target on the machine — so a workout that opens
   * with a free-ride block must release rather than assume there is nothing to
   * release. Getting this the optimistic way round leaves a rider pedalling
   * against somebody else's setpoint for the length of the block, and trainer
   * control is a safety question before it is a feature (CLAUDE.md §6).
   */
  let released = false;
  /** Whether {@link finish} has run. A release is sent once per session, ever. */
  let finished = false;
  /**
   * The floor the end of the workout stepped the trainer down to, once the
   * trainer confirmed it (#2348) — what {@link WorkoutSessionState.holding}
   * says from then on. The step-down is not the writer's, so without this a
   * finished workout went on saying it held its last block's target.
   */
  let steppedDownTo: Watts | undefined;

  /**
   * Whether the target the workout asks for now was NOT written, because
   * the floor is more than {@link LARGEST_RAISE_WATTS} above it and writing
   * the floor could raise what the trainer holds (#1305). Decided again on
   * every tick that asks, and dropped by anything else the session does to
   * the trainer.
   */
  let raiseRefused = false;
  /**
   * The rider has resumed and no target has been answered since — #4580. Ended
   * by any answer, a refusal included, by an ease or a free stretch, after
   * which the floor is where the trainer is meant to be, and by a lost link or
   * the workout's end, after which no target is on its way.
   * @see WorkoutSessionState.ramping
   */
  let resuming = false;
  /** @see WorkoutSessionState.raisedFrom */
  let raisedFrom: Watts | undefined;
  /**
   * Whether the block's own target, before any stall relief, is at or under
   * the floor (#1305's second pass). A relief asks for less than the block,
   * so on such a block it is raised to the same floor and lowers nothing.
   * Decided on every write the player asks for, and read only while a relief
   * is in force, which always begins with such a write.
   * @see WorkoutSessionState.rescue
   */
  let blockAtFloor = false;

  /**
   * The next target is reached by way of the floor — #4647: set by an ease, a
   * lost link and a carry-on, after which the last target the trainer
   * confirmed says nothing of what it holds now. While the client cannot say
   * either, the floor is written, and the climb starts only once it is
   * answered. Dropped as soon as the client confirms a target.
   *
   * `carryOn` (#2669) asks for the floor whatever the client says, and for the
   * longer climb after it ({@link CARRY_ON_RAMP_SECONDS}). ⚠️ It is owed until
   * that climb has reached its target: a free stretch, an ease or control lost
   * part way leaves it standing ({@link carryOnOwed}). `refused`: the
   * machine answered that it will not take its own reported minimum, so the
   * climb starts from that number without it — asking again for ever would
   * leave the rider without the workout. An answer that never came is not
   * that, and the floor is asked for again.
   *
   * ⚠️ Not after a free stretch on a flat road with no carry-on owed, nor at a
   * workout's start: those are written at once (owner, 2026-12-19).
   */
  let viaFloor: { readonly carryOn: boolean; refused: boolean } | undefined;

  /** Whether a carry-on's climb has yet to begin, or to reach its target. */
  const carryOnOwed = (): boolean => viaFloor?.carryOn === true || ergStep?.carryOn === true;

  /**
   * How many of {@link ease}'s floors are offered and not answered — #4647.
   * Until one is, the client goes on saying `confirmed` for the target held
   * before it, and a step planned from that would be queued behind the floor
   * and land on it: 25 W, then 400 W. A count, because a second pause's
   * floor waits behind the first's, and the first may be refused.
   * Nothing else can be on the wire then: the player asks for no target while
   * its last one is unanswered, unless an ease made it forget that one.
   */
  let floorsUnanswered = 0;

  const increment = options.powerIncrement ?? 1;
  /** `target` on the machine's own grid, by `round`: `Math.round` is the client's. */
  const onGrid = (target: number, round: (steps: number) => number): Watts =>
    watts(powerFloor + round((target - powerFloor) / increment) * increment);

  /** @see WorkoutSessionState.ergOff */
  let ergOff = false;
  /**
   * Whether the last running tick rode free (#3619): a free-ride block, a short
   * hard stretch, or ERG switched off. While it is, no stall rescue is told —
   * nothing it would ease is on the machine.
   */
  let ridingFree = false;
  /**
   * The flat road (#3619): `'asked'` from the moment it is decided until the
   * trainer answers, `'landed'` once it confirmed it, `undefined` while the
   * trainer is not known to be on one — and again as soon as anything else is
   * written. Guards the flat road as `released` guards the floor: one `0x11`
   * a free stretch, not one a second.
   */
  let flat: 'asked' | 'landed' | undefined;
  /**
   * Which flat-road ask is current. Moved by anything that writes, or ends,
   * after it: an ask still waiting for the writer to go idle is then dropped,
   * so a flat road can never land on top of a target written after it.
   */
  let flatAsks = 0;
  /** The flat road's write, for {@link WorkoutSession.settled}. Never rejects. */
  let flatWrite: Promise<void> = Promise.resolve();
  /**
   * The machine refused the flat road in this free stretch, so it is eased to
   * the floor for the rest of it rather than asked again every second. Cleared
   * by the next target written, which ends the stretch.
   */
  let flatRefused = false;

  /** Forget the flat road: something else is being written, or nothing will be. */
  const leaveFlat = (): void => {
    flat = undefined;
    flatAsks += 1;
  };

  /** @see WorkoutSessionState.rescue */
  const rescueAsTold = (rescue: WorkoutRescue | undefined): WorkoutRescue | undefined =>
    ridingFree
      ? undefined
      : rescue?.kind === 'relief' && blockAtFloor && writer.lastWritten() === powerFloor
        ? { ...rescue, reason: reliefAtFloorReason(powerFloor) }
        : rescue;

  const snapshot = (): WorkoutSessionState => ({
    player: player.state(),
    rescue: rescueAsTold(player.state().rescue),
    // #3619: on a flat road the machine holds no ERG target at all.
    holding: flat === 'landed' ? undefined : (steppedDownTo ?? writer.lastWritten()),
    writing: writer.busy(),
    // #1305's review: only once the raise is what the trainer acknowledged.
    raisedFrom: writer.lastWritten() === powerFloor ? raisedFrom : undefined,
    raiseRefused,
    ramping:
      resuming ||
      (lastOffered !== undefined &&
        (lastOffered.landed === undefined ? lastOffered.fromStep : lastOffered.ramped)),
    cadenceRetained: cadence.length,
    lastFault: raiseRefused ? raiseRefusedText(powerFloor) : lastFault,
    ergOff,
    flatRoad: flat === 'landed',
    test: test?.state().test,
  });

  /**
   * The ERG target the trainer may be holding, as far as this app can say,
   * or `undefined` when it knows of none (#1305). From the control client:
   *
   * - `confirmed`: the last target the trainer acknowledged, with nothing
   *   since to put it in doubt. That includes one set by hand on the Ride
   *   screen before this session existed: it went through the same client.
   * - `unknown`: a target the client had acknowledged and can no longer vouch
   *   for (a lost link, a Stop, a gradient), or one it attempted and got no
   *   answer to.
   * - `none`: the client has set no ERG target, or the machine took control
   *   away and the client forgot. Then the last write the trainer
   *   acknowledged to THIS session stands in, if there was one. ⚠️ A target
   *   from before this session is not this function's to know: the ride
   *   controller remembers it and hands it over as `unknown`
   *   (`ride/controller.ts` §`workoutsViewOfTheTarget`).
   *
   * ⚠️ **Only `confirmed` is known to be on the machine. The rest are
   * counted on purpose.** The trainer may still hold them, and this file
   * assumes throughout that a machine keeps a target until it is written
   * another (`released` starts `false` for the same reason). If it does,
   * writing the floor lowers what the rider is pedalling against and not
   * writing leaves it there. If it does not, the floor is still no more than
   * this app last asked of the same machine.
   */
  const mayBeHolding = (): Watts | undefined => {
    const target = control.targetPower();
    switch (target.kind) {
      case 'confirmed':
        return target.target;
      case 'unknown':
        return target.attempted;
      case 'none':
        return writer.lastWritten();
    }
  };

  const changed = (): void => {
    onChange?.(snapshot());
  };

  /**
   * Writing the floor would RAISE what the trainer holds: it may be on a
   * descent, and the floor is one {@link FLOOR_EASE_CEILING} does not trust.
   * ⚠️ Whatever `mayBeHolding` remembers: that target is older than the descent.
   */
  const floorIsAStepUp = (): boolean =>
    powerFloor > FLOOR_EASE_CEILING && control.mayBeOnADescent();

  /**
   * Ease the trainer to its lowest target for now — the workout will write
   * again (#441). @see the module note for why this is a `0x05` and not a Stop.
   *
   * Guarded by `released` so a free-ride block does not write the floor once a
   * second for its whole length — each of those writes would occupy the
   * control point a real setpoint might need. A write the machine refused, or
   * that a newer target superseded, clears the guard so the next tick tries
   * again: an ease that did not land is not an ease.
   *
   * ⚠️ Through the writer, never `control` directly: the writer serialises
   * with the targets, so an ease cannot overtake a target still in flight and
   * be overwritten by it on the machine.
   */
  const ease = (): void => {
    // ⚠️ A floor above {@link FLOOR_EASE_CEILING} is not trusted as an ease:
    // where the machine rides a flat road, that is the ease instead. Where it
    // does not, or refused one, the floor is still written — it is at or
    // below the target it relieves, and leaving that target is #441's spiral.
    if (powerFloor > FLOOR_EASE_CEILING && !flatRefused && control.canRideFlat()) {
      rideFree();
      return;
    }
    // ⚠️ Before the guard: an ease that is skipped because the trainer was
    // already eased still ends the block a refusal was about, and the
    // sentence (and "raised from") must not outlive it (#1305).
    raiseRefused = false;
    raisedFrom = undefined;
    resuming = false;
    if (floorIsAStepUp()) {
      // Nothing is written, and `released` stays: the next tick asks again.
      return;
    }
    // #4647: the climb this ease cut short is over, and the next one starts
    // from the floor — before the guard, as above.
    viaFloor ??= { carryOn: carryOnOwed(), refused: false };
    ergStep = undefined;
    if (released) {
      return;
    }
    released = true;
    lastOffered = undefined;
    // #3619: the floor replaces a flat road, and one still waiting is dropped.
    leaveFlat();
    floorsUnanswered += 1;
    void writer.offer(powerFloor).then((outcome) => {
      floorsUnanswered -= 1;
      if (outcome.kind === 'written') {
        return;
      }
      released = false;
      if (outcome.kind === 'failed') {
        lastFault = faultText(outcome.error);
        changed();
      }
    });
  };

  /**
   * Ride a free stretch — #3619, @see the module note §"A free ride on a flat
   * road". A flat road where the machine takes one, written once for the
   * stretch; the floor ({@link ease}) where it does not, or where it refused.
   *
   * ⚠️ **Written only once the writer is idle**, and dropped if anything was
   * written or ended meanwhile ({@link flatAsks}). The flat road is not the
   * writer's, so without that a target still in flight could land AFTER it
   * and leave the machine in ERG for a stretch the rider was told is free;
   * once it is on the client's one queue, anything written later lands later.
   *
   * ⚠️ **A refused flat road is followed by the floor at once.** The trainer
   * still holds whatever target came before, and leaving it there while
   * nothing judges cadence is what #441 forbids.
   */
  const rideFree = (): void => {
    // As in `ease`: a free stretch ends any refusal and any raise (#1305).
    raiseRefused = false;
    raisedFrom = undefined;
    resuming = false;
    // #4552: and any ramp. The first target after a free stretch on a flat
    // road has none confirmed, and is written at once (owner, 2026-12-19) —
    // unless a carry-on's climb is still owed: that one starts again from the
    // floor once the stretch is over (#4647), as its first would have.
    viaFloor = carryOnOwed() ? (viaFloor ?? { carryOn: true, refused: false }) : undefined;
    ergStep = undefined;
    if (flatRefused || !control.canRideFlat()) {
      ease();
      return;
    }
    if (flat !== undefined) {
      return;
    }
    leaveFlat();
    // A block's target that still waits for its turn is not written first.
    writer.withdraw();
    flat = 'asked';
    const ask = flatAsks;
    // The floor guard is about the floor: from here the machine is not on it.
    released = false;
    lastOffered = undefined;
    flatWrite = writer.idle().then(async () => {
      if (ask !== flatAsks) {
        return;
      }
      try {
        const sent = await control.rideFlat();
        if (ask === flatAsks) {
          flat = sent ? 'landed' : undefined;
          lastFault = undefined;
          if (!sent) {
            // Eased at once, as after a refusal, but nothing was refused.
            flatRefused = true;
            ease();
          }
        }
      } catch (error: unknown) {
        if (ask !== flatAsks) {
          return;
        }
        flat = undefined;
        flatRefused = true;
        lastFault = error instanceof TargetHeldBack ? faultText(error) : FLAT_ROAD_REFUSED;
        ease();
      }
      changed();
    });
  };

  /**
   * Let the trainer go at the end of the workout, through `control.letGo()`.
   *
   * ⚠️ **Deliberately NOT guarded by `released`.** A workout whose last block
   * was a free ride has already been eased, and skipping the release because
   * "the trainer is already stopped" left the end of that workout unreleased —
   * no `letGo`, so no *Not released* notice if the machine refused it either.
   * #442 found it; it is kept through the re-scope.
   *
   * ⚠️ **Steps the trainer down to its floor before the Stop (#2348)**,
   * unless this session knows the trainer is at or under it already and has
   * nothing on the wire. "Knows" is {@link mayBeHolding}, so a target that
   * may be held counts as held — the reason `released` starts `false` — and
   * a target still in flight counts too: it lands before the step-down, on
   * the client's one queue. The writer is closed FIRST, so a target waiting
   * behind that one is dropped rather than written after the Stop.
   */
  const finish = (): void => {
    if (finished) {
      return;
    }
    finished = true;
    released = true;
    // #3619: a flat road still waiting would land after the Stop.
    leaveFlat();
    raiseRefused = false;
    // The workout is over: no block is asking for anything (#1305's review),
    // and nothing is on its way to a target (#4580). Nothing is offered after
    // this, so what was offered last is only the snapshot's to read.
    raisedFrom = undefined;
    resuming = false;
    lastOffered = undefined;
    const held = mayBeHolding();
    // Nor stepped "down" to a floor, or the flat road that stands in for one
    // over the ceiling, that is a step up from a descent.
    const stepDownTo =
      !floorIsAStepUp() && (writer.busy() || (held !== undefined && held > powerFloor))
        ? powerFloor
        : undefined;
    writer.close();
    void control.letGo(stepDownTo).then(
      (outcome) => {
        if (outcome.steppedDown === false) {
          lastFault = STEP_DOWN_UNCONFIRMED;
          changed();
          return;
        }
        if (outcome.steppedDown === true) {
          steppedDownTo = stepDownTo;
        }
        if (outcome.stop.kind === 'incomplete') {
          lastFault = RELEASE_INCOMPLETE;
        }
        changed();
      },
      (error: unknown) => {
        lastFault = faultText(error);
        changed();
      },
    );
  };

  /**
   * How many targets the player has asked for — so an outcome can tell whether
   * it answers the player's CURRENT ask or an older one.
   *
   * ⚠️ PR #574's review. A pause, a stall or a free ride forgets the write on
   * the wire, and the next ask can be queued behind it. When the older write
   * then fails, or is superseded, its outcome is about a target the player has
   * stopped waiting for; handing it to `writeFailed` forgot the NEWER ask while
   * that one still had its own answer coming, and the next tick wrote the same
   * target again. An older outcome still reports its fault, because the rider
   * should hear that the machine refused something; it does not move the
   * player. ⚠️ Since #579 that includes an older write that SUCCEEDED: it is
   * not handed to `acknowledge` either.
   */
  let asks = 0;

  /**
   * The last target this session offered the writer, after the raise to the
   * floor — #1297 review. The player's unchanged-target check (#542) compares
   * what it ASKED for, before the clamp, so a ramp under the machine's minimum
   * asks for a new wattage every tick and every one of them clamps to the same
   * number: without this, the same `0x05` once a second. Forgotten whenever the
   * wire is forgotten (an ease, a refused or superseded write, a lost link),
   * so a target that did not land is written again.
   *
   * ⚠️ `landed` is what the trainer answered it with, once it has (#1305).
   * The player marks every ask pending and asks for nothing more until it is
   * answered, so an ask this swallows must still be answered: left alone, a
   * ramp that started under the minimum waited for ever at the minimum, long
   * after the ramp had climbed past it.
   */
  let lastOffered: Offered | undefined;
  // Invariant: `released === true` implies `lastOffered === undefined`, which is
  // why `resume()` need not forget it (`ease()` clears it when it releases).

  /**
   * The player's ask answered with what the trainer holds — and, for a
   * target the ramp held under the ask (#2669), asked again: the player asks
   * only for a target it has not had acknowledged, so it is told it has not,
   * and the next tick writes the ramp's next step.
   */
  const answer = (landed: Watts, ramped: boolean): void => {
    player.acknowledge(landed);
    if (ramped) {
      player.writeFailed();
    }
  };

  /**
   * A rise in ERG target being ramped — #4425, `undefined` with none in force.
   * `segment` is the start of the block it ramps into, `start` what the trainer
   * had confirmed when it began, `from` the tick of its first step — moved on
   * when the clock got ahead of the trainer (#4552) — and `step` the last step
   * offered. `before` is what the trainer had confirmed when that step was
   * offered. `carryOn`: the longer climb after a reconnect (#2669). `least`:
   * the lowest a step may be, one increment up where the machine refused the
   * floor it began at — back down to that would be refused again, and the ramp
   * planned again from it, every tick.
   */
  let ergStep:
    | {
        readonly segment: Seconds | undefined;
        readonly start: Watts;
        readonly carryOn: boolean;
        readonly least: Watts;
        from: Seconds;
        step: Watts | undefined;
        before: Watts;
      }
    | undefined;
  /**
   * The start of the block the last of the plan's own targets was offered for
   * — #4425. A ramp block's target moves every second, and a trainer slow to
   * answer is a long way behind it by the next ask; that is the plan's own
   * ramp, and is never split into another.
   */
  let planSegment: Seconds | undefined;

  /**
   * What a large rise lets the trainer be sent at `now` for a target of
   * `target` in `segment` — #4425 — or `undefined` to write the target at
   * once: a fall, a rise of no more than {@link LARGEST_ERG_STEP_WATTS}, no
   * target the trainer has confirmed, a ramp block's own climb, or a ramp
   * that has run its length.
   *
   * ⚠️ **From the target the trainer CONFIRMED, never from what was offered.**
   * A ramp goes on only while the trainer still confirms the step this session
   * last offered (`lastOffered`, landed), and only in the block it began in.
   * Anything else — a step refused, or another block — and it is planned afresh
   * from what the trainer confirms then, or from the floor while an ease's is
   * still on its way (`floorsUnanswered`), so it never climbs from a number the
   * machine is not holding. Inside its block it follows the target to the end
   * of its time, so a ramp block it rises into is met where it has got to. It
   * ends at the ride's ceiling when the target is over it: the writer writes
   * nothing higher.
   *
   * ⚠️ **The clock may only slow it, never hurry it (#4552).** Each step is
   * where the line has got to by `now`, and at most the planned step — a fifth
   * of the rise ({@link ERG_STEP_RAMP_SECONDS}) — above the last target the
   * trainer confirmed, rounded down to the machine's own increment (#4647).
   * When that holds a step back the line is moved to run on from there, so
   * ticks that then come fast do not hurry it either. On a machine whose
   * increment is coarser than the planned step, the step is one increment:
   * the least it can be raised by.
   *
   * ⚠️ **A step refused or never answered (#4647)**: the ramp is planned again
   * from the last target the trainer did confirm (`before`, when the client can
   * no longer say) and is still a ramp when no more than
   * {@link LARGEST_ERG_STEP_WATTS} is left. After an ease or a lost link that
   * number is not what the trainer holds, and the floor comes first
   * (`viaFloor`).
   *
   * ⚠️ **The same rule after a reconnect** (#2669, #4647): the floor, then a
   * tenth of the rise a step ({@link CARRY_ON_RAMP_SECONDS}), however small the
   * rise, and into the next block if it changes on the way.
   *
   * Only what is WRITTEN is ramped. The player is answered with each step and
   * told it has not had its target (`answer`), so its plan, its clock and the
   * target it reports are the block's throughout.
   */
  const ergStepCap = (
    now: Seconds,
    target: Watts,
    segment: WorkoutSegment | undefined,
  ): Watts | undefined => {
    const holding = control.targetPower();
    const carryOn = carryOnOwed();
    if (viaFloor !== undefined) {
      // A carry-on is on its way once the floor has landed or, where the
      // machine refused it, the first step above it.
      const landed = lastOffered?.landed;
      const known = viaFloor.carryOn
        ? landed === powerFloor || (viaFloor.refused && landed !== undefined)
        : holding.kind === 'confirmed';
      if (!known && !viaFloor.refused) {
        return target > powerFloor ? powerFloor : undefined;
      }
      if (known && floorsUnanswered === 0) {
        viaFloor = undefined;
      }
    }
    const confirmed =
      holding.kind === 'confirmed'
        ? floorsUnanswered > 0
          ? powerFloor
          : holding.target
        : viaFloor !== undefined
          ? powerFloor
          : ergStep?.before;
    const asked = Math.min(target, ceiling);
    const end = onGrid(asked, Math.round);
    // Nothing else has been written since this session's last target landed.
    const holdsOurs = confirmed !== undefined && lastOffered?.landed === confirmed;
    const sameBlock = ergStep !== undefined && ergStep.segment === segment?.startsAt;
    const onCourse = sameBlock && holdsOurs && lastOffered?.target === ergStep?.step;
    if (!onCourse) {
      const rampBlocksOwnClimb =
        segment !== undefined &&
        segment.from !== segment.to &&
        planSegment === segment.startsAt &&
        holdsOurs &&
        lastOffered?.ramped === false;
      ergStep =
        confirmed !== undefined &&
        !rampBlocksOwnClimb &&
        (sameBlock || carryOn || Math.max(asked, end) - confirmed > LARGEST_ERG_STEP_WATTS)
          ? {
              segment: segment?.startsAt,
              start: confirmed,
              carryOn,
              least: viaFloor?.refused === true ? watts(powerFloor + increment) : powerFloor,
              from: now,
              step: undefined,
              before: confirmed,
            }
          : undefined;
    }
    if (ergStep !== undefined && confirmed !== undefined && end <= confirmed) {
      // A fall arrived mid-ramp: decreases are written at once, never stepped
      // down from the climb's own height.
      ergStep = undefined;
    }
    if (ergStep === undefined || confirmed === undefined) {
      return undefined;
    }
    const length = ergStep.carryOn ? CARRY_ON_RAMP_SECONDS : ERG_STEP_RAMP_SECONDS;
    const rise = end - ergStep.start;
    const most = confirmed + Math.max(Math.ceil(rise / length), increment);
    let line = Math.round(ergStep.start + (rise * (now - ergStep.from + 1)) / length);
    if (line > most) {
      line = most;
      ergStep.from = seconds(now + 1 - ((line - ergStep.start) / rise) * length);
    }
    if (line >= end) {
      ergStep = undefined;
      return undefined;
    }
    ergStep.step = watts(Math.max(onGrid(line, Math.floor), ergStep.least));
    ergStep.before = confirmed;
    return ergStep.step;
  };

  const offer = (target: Watts, ramped = false): void => {
    released = false;
    // #3619: a target ends a free stretch. A flat road still waiting for the
    // writer is dropped, so it cannot land on top of this target.
    leaveFlat();
    flatRefused = false;
    if (lastOffered?.target === target) {
      // Still on the wire: its own answer acknowledges the player's ask, which
      // is the current one (`asks` has not moved). Already landed: nothing
      // else will, so the ask is answered here with what the trainer said.
      if (lastOffered.landed !== undefined) {
        answer(lastOffered.landed, ramped);
      }
      return;
    }
    const offered: Offered = {
      target,
      ramped,
      fromStep: lastOffered?.landed !== undefined && lastOffered.ramped,
      landed: undefined,
    };
    lastOffered = offered;
    asks += 1;
    const ask = asks;
    void writer.offer(target).then((outcome) => {
      const current = ask === asks;
      if (current) {
        resuming = false;
      }
      switch (outcome.kind) {
        case 'written':
          // #1764: the first target to land after the iOS app was in the
          // background says what the rider missed, in place of nothing.
          // A target over the ceiling was written AT it: said, not silent.
          lastFault = missedInBackground
            ? MISSED_IN_BACKGROUND
            : offered.target > ceiling
              ? targetCappedText(ceiling)
              : undefined;
          missedInBackground = false;
          offered.landed = outcome.quantised;
          // ⚠️ #579. An older write answered late is not an answer to the
          // player's current ask: acknowledging it cleared the newer target
          // while that one was still on the wire, and reported the older
          // wattage as held. What the trainer confirmed is still recorded —
          // `holding` is the writer's, and is true of the wire.
          if (current) {
            answer(outcome.quantised, offered.ramped);
          }
          break;
        case 'failed':
          lastFault = faultText(outcome.error);
          if (outcome.error instanceof TargetHeldBack && outcome.error.hold === 'in-background') {
            missedInBackground = true;
          }
          if (viaFloor !== undefined && target === powerFloor) {
            viaFloor.refused = isSensorError(outcome.error, 'control-rejected');
          }
          if (current) {
            lastOffered = undefined;
            player.writeFailed();
          }
          break;
        case 'superseded':
        case 'closed':
          // Neither is an answer to the player's ask, and neither is a fault.
          // A superseded target was replaced by a newer one, whose own outcome
          // clears the pending state; a closed one means the session is over.
          if (current) {
            lastOffered = undefined;
            player.writeFailed();
          }
          break;
      }
      changed();
    });
  };

  /**
   * One tick's work: ask the player, then act on its intent — or, for
   * `'ended'` (#3677), act on the intent the test player gave when the
   * rider's press ended its effort.
   */
  const act = (now: Seconds, why: 'tick' | 'ended'): void => {
    // ⚠️ Prune before the assessment, not after. The ERG rule filters its own
    // window, so a history that only ever grows would be correct and would
    // also grow without bound for the length of a workout — an hour at 1 Hz
    // is 3 600 readings scanned every tick to look at eight of them.
    const floor = now - CADENCE_HISTORY_SECONDS;
    cadence = cadence.filter((reading) => reading.at >= floor);
    power = power.filter((reading) => reading.at >= floor);
    heartRate = heartRate.filter((reading) => reading.at >= now - HEART_RATE_HISTORY_SECONDS);

    // A target still waiting for its turn (a release walking up from a descent)
    // is asked for afresh each second: its block may be over by then, or the
    // rider stalled, and a player with an ask out asks for nothing else. Only
    // the player's own asks; a waiting ease (`lastOffered` unset) stays.
    if (lastOffered !== undefined && writer.withdraw()) {
      lastOffered = undefined;
      player.notSent();
    }

    // #3677: an effort the rider's press just ended is acted on as it
    // stands — its release — without asking the player to move on first.
    const state =
      why === 'ended'
        ? player.state()
        : player.tick(now, {
            cadence,
            // #3620: no power heard is NO history; a quiet trainer is a stale one.
            power: powerHeard ? { readings: power, silentAfter } : undefined,
            // #1240: no strap is NO history; a quiet strap is a stale one.
            heartRate: options.heartRateStrap?.() === true ? heartRate : undefined,
          });

    // ⚠️ Act on the intent only when the player is actually playing. A
    // paused or idle player returns its LAST intent unchanged — that is what
    // lets a screen keep showing "Paused." — so a tick arriving after
    // `linkLost` would otherwise re-issue that release and write to a trainer
    // that is not there. Found by the disconnect test, which counts octets.
    if (state.status !== 'running' && state.status !== 'finished') {
      changed();
      return;
    }

    // #3619: a free stretch — a free-ride block, a short hard stretch, or
    // ERG switched off. Before the intent, because the player may say
    // `hold` on the first tick of one (an unchanged target, a write still
    // outstanding) and a free stretch is free from its first second.
    const segment = state.segment;
    ridingFree =
      state.status === 'running' &&
      (ergOff ||
        (segment !== undefined && (segment.from === undefined || ridesAsShortHard(segment))));
    if (ridingFree) {
      // The player's ask is told it did not land, every tick of the stretch:
      // its timer and blocks carry on, and the first ERG tick after the
      // stretch asks for that block's target afresh, even an unchanged one.
      // A stalled rider in a free stretch has nothing on the machine to
      // ease, so the stall's own `release` is not acted on either.
      player.writeFailed();
      rideFree();
      changed();
      return;
    }

    switch (state.intent.kind) {
      case 'write-target': {
        // ⚠️ #1297: a target under the floor is raised to the floor, the
        // workout's own as well as an eased one. The machine refuses a
        // target under its reported minimum outright (it does not clamp),
        // and a refusal leaves the target it had: a 0.3 block after a hard
        // one kept the hard one on the trainer, and a refused ease rescues
        // nobody. The floor is the least this machine can be asked to hold,
        // so it is the nearest thing to the number asked for. The player is
        // told what was written (`acknowledge`), and the screen reads
        // `holding`.
        const asked = state.intent.watts;
        const raised = asked < powerFloor;
        // ⚠️ #1305, the owner's rulings of 2026-10-12 (refuse a large
        // raise; then "yes" to this narrower rule, both on the issue): the
        // workout's OWN target is not raised by more than
        // `LARGEST_RAISE_WATTS` when the raise could raise what the trainer
        // holds. Nothing is written for it, so the trainer keeps whatever
        // it has, and the rider is told (`lastFault`). The player is told
        // its ask did not land, so it asks again next tick and a ramp that
        // climbs to within reach is written then.
        //
        // A floor at or below a target the trainer may already hold is
        // written whatever the gap: it only eases. Refusing it left a hard
        // block's 250 W on the machine through a 75 W recovery.
        //
        // An EASED target (the stall relief) is not covered by the ruling
        // and is raised as before: it exists to lower what the trainer
        // holds, and withholding it would rescue nobody.
        const held = mayBeHolding();
        const onlyEases = held !== undefined && powerFloor <= held;
        if (!state.intent.eased && !onlyEases && powerFloor - asked > LARGEST_RAISE_WATTS) {
          raiseRefused = true;
          player.writeFailed();
          break;
        }
        raiseRefused = false;
        raisedFrom = raised && !state.intent.eased ? asked : undefined;
        // #1305's second pass. `share` is the block's own ask, before
        // any relief (`player.ts` §`write-target`).
        blockAtFloor = Math.round(thresholdPower * state.intent.share) <= powerFloor;
        // #4425: a large rise in target is ramped, from what the trainer
        // confirmed, and so is the way back up after a reconnect (#2669).
        const target = raised ? powerFloor : asked;
        const capped = ergStepCap(now, target, segment);
        planSegment = segment?.startsAt;
        offer(capped ?? target, capped !== undefined);
        break;
      }
      case 'release':
        // Since #3619 a free-ride block is ridden above; what is left is a
        // stalled rider, eased to the floor as ever (#441).
        ease();
        break;
      case 'finished':
        finish();
        break;
      case 'hold':
        break;
    }
    changed();
  };

  return {
    state: snapshot,

    start(now: Seconds, at?: Seconds): void {
      player.start(now, at);
      lastOffered = undefined;
      ergStep = undefined;
      viaFloor = undefined;
      changed();
    },

    tick(now: Seconds): void {
      act(now, 'tick');
    },

    finishEffort(now: Seconds): void {
      if (test === undefined) {
        return;
      }
      const { test: progress, elapsed } = test.state();
      // ⚠️ The test player's `done` ends a test in its WARM-UP too (it goes
      // straight to the cool-down). *Stop the test* there is *End workout*
      // (`WorkoutPanel`), so this is only ever the effort's end.
      if (elapsed < progress.effortStartsAt) {
        return;
      }
      const before = progress.endedBy;
      test.done(now);
      // Only an effort this press ended is acted on: in the warm-up, the
      // cool-down or a second time `done` changes nothing, and nothing is
      // written for it.
      if (before === undefined && test.state().test.endedBy !== undefined) {
        act(now, 'ended');
      }
    },

    observeCadence(reading: CadenceReading): void {
      cadence.push(reading);
    },

    observePower(reading: PowerReading): void {
      power.push(reading);
      powerHeard = true;
    },

    observeHeartRate(reading: HeartRateSample): void {
      heartRate.push(reading);
    },

    pause(now: Seconds): void {
      player.pause(now);
      ease();
      changed();
    },

    resume(now: Seconds): void {
      // Only a paused workout is on its way back: a resume the player ignores
      // is followed by no write, so nothing would end it. Set and never
      // cleared here, so a second press before the first tick keeps it.
      if (player.state().status === 'paused') {
        resuming = true;
      }
      player.resume(now);
      changed();
    },

    suspended(from: Seconds, now: Seconds): void {
      player.suspended(from, now);
      changed();
    },

    linkLost(now: Seconds): void {
      player.linkLost(now);
      lastOffered = undefined;
      raiseRefused = false;
      // What the machine holds is no longer known to be this block's raise.
      raisedFrom = undefined;
      // #4580: nor is it on its way back up; no target can reach it.
      resuming = false;
      // #3619: nor known to be a flat road. The rider's switch stays as it is.
      leaveFlat();
      flatRefused = false;
      // #4647: a ramp in force is over, and what it had reached is no longer
      // known to be on the trainer.
      viaFloor = { carryOn: carryOnOwed(), refused: false };
      ergStep = undefined;
      // ⚠️ No `stop()`, no release, and — the one that was wrong first — **no
      // `writer.close()`**. The link is down, so a write would only queue
      // against a machine that is not there; but closing the writer is
      // permanent, and this is the one path that is expected to be reversed. A
      // session whose trainer dropped and came back would have had a writer
      // that refused every later target, which is losing the session in the
      // one place #14 asks for it to be preserved. `released` is deliberately
      // left as it was, so a reconnection that finds the trainer still holding
      // the old target writes over it on the first tick.
      changed();
    },

    carryOn(now: Seconds): void {
      player.resume(now);
      viaFloor = { carryOn: true, refused: false };
      changed();
    },

    setErg(on: boolean): boolean {
      if (on) {
        // The next tick is an ERG tick, and the player — told on every free
        // tick that its ask did not land — asks for the block's target.
        ergOff = false;
        changed();
        return true;
      }
      if (finished || player.state().status === 'finished' || !control.canRideFlat()) {
        return false;
      }
      ergOff = true;
      writer.withdraw();
      changed();
      return true;
    },

    // Its `superseded` outcome is what tells the player to ask again (`offer`).
    dropWaitingTarget: () => void writer.withdraw(),

    stop(): void {
      player.stop();
      // `finish` closes the writer, after asking it whether anything is on
      // the wire (#2348).
      finish();
      changed();
    },

    supersede(): void {
      player.stop();
      // As in `finish`: this workout is over, and on its way to no target.
      resuming = false;
      lastOffered = undefined;
      writer.close();
      leaveFlat();
      // A bare Stop, as ever. Not `ease`: the writer is closed, and the
      // replacement's first target follows at once.
      void control.stop().catch(() => undefined);
      changed();
    },

    // #1244. Neither tells `onChange`: the re-plan session that calls them
    // tells its own listener once it has taken the answer in.
    revise: (next) => player.revise(next),
    keepPlan: () => player.keepPlan(),
    plan: () => player.plan(),

    // #3619: and the flat road's write, and the floor a refusal of it writes.
    settled: async () => {
      await writer.idle();
      await flatWrite;
      await writer.idle();
    },
  };
}

/**
 * What a rider is told when the end of a workout could not be confirmed — the
 * trainer refused or did not answer the release's Stop.
 */
export const RELEASE_INCOMPLETE =
  'The trainer did not confirm it let go. It may still be holding resistance — ease off and check before you get off.';

/**
 * What a rider is told when the end of a workout could not step the trainer
 * down — #2348: the trainer refused or did not answer the `0x05` to its
 * lowest target written before the release's Stop, so it may still hold the
 * workout's last target, which after a ramp test is the hardest of the ride.
 *
 * ⚠️ **One instruction, and it is to stop.** Pedalling on against an ERG
 * target that is too high is the spiral; a rider who stops pedalling is not
 * pushed by the machine. Wording for the owner (#2348).
 */
export const STEP_DOWN_UNCONFIRMED =
  'The trainer did not confirm it eased off, so it may still be holding the last target. Stop pedalling, then get off.';

/**
 * What a rider is told while a block's target is not being sent, because it
 * is more than {@link LARGEST_RAISE_WATTS} under the trainer's minimum and
 * the minimum is not known to be at or below what the trainer holds (#1305).
 *
 * ⚠️ Says nothing about what the trainer holds. On the ride screen it is
 * shown only when neither the control client nor the ride controller knows
 * of a target this app had acknowledged by this trainer since the page
 * loaded, or in the last 30 minutes across a reload (#1305's second pass,
 * `ride/trainer-target-memory.ts`): any such target is at or above the floor
 * (the client sends nothing under the machine's minimum), and then the floor
 * is written, not refused. ⚠️ That is not "the trainer holds nothing". An
 * older target, one from another app or from the machine's own buttons is
 * not known here, and the trainer keeps it.
 */
/**
 * What a rider is told when a target was over the ride's ERG ceiling
 * (`ergCeiling`) and the trainer was given the ceiling instead. A parsed
 * workout cannot ask for this; a target made another way can.
 */
export function targetCappedText(ceiling: Watts): string {
  return `This step asks for more than ${String(ceiling)} W, three times the threshold it is ridden against, so the trainer was given ${String(ceiling)} W.`;
}

/**
 * Why a workout was not started: the threshold it would be ridden against is
 * not one this app rides against (`usableThresholdPower`). Nothing was sent.
 */
export const THRESHOLD_NOT_RIDDEN = `Nothing was sent to the trainer: a workout is ridden only against a threshold power above 0 and at most ${String(THRESHOLD_POWER_MAXIMUM)} W. Check yours on the Analysis screen.`;

export function raiseRefusedText(minimum: Watts): string {
  return `This trainer's lowest target is ${String(minimum)} W, more than ${String(LARGEST_RAISE_WATTS)} W above what this block asks for, so no target was sent for it.`;
}

/**
 * What a rider is told when the trainer refused the flat road of a free
 * stretch, or did not answer — #3619. It is then asked for its lowest target,
 * which is still ERG: pushing harder spins the rider out. ⚠️ It says "asked"
 * and "confirm" because that is all the app knows here: the write has only been
 * queued, and an unanswered flat road may have landed. Never said for a flat
 * road the app itself did not send ({@link WorkoutTrainer.rideFlat}). The owner
 * approved these words (PR #5191).
 */
export const FLAT_ROAD_REFUSED =
  'The trainer did not confirm the flat road, so it was asked for its lowest target instead.';

/** A target held back while the trainer is let go so it can be forgotten (#729). */
const HELD_WHILE_LETTING_GO =
  'That target was held back: this app asked the trainer to let go so it can be forgotten.';

/** A target held back once the ride controller was disposed (#729). Says nothing about resistance. */
const HELD_AFTER_LETTING_GO =
  'No more targets are being sent: this app has stopped driving the trainer.';

/** A target held back once the trainer was detached (#732). Says nothing about resistance. */
const HELD_AFTER_DISCONNECT =
  'No more targets are being sent: this trainer is not connected to this app any more.';

/**
 * A write held back because a workout owns the control point — #4282. Only the
 * game's gradient handle throws it, so a session does not receive one; worded
 * for the case it ever does. ⚠️ **Draft wording for the owner.**
 */
const HELD_FOR_A_WORKOUT = 'That target was held back: a workout is driving the trainer.';

/**
 * A target held back while the iOS app was in the background — #1764, the
 * owner's D-15 on #15: trainer control runs only in the foreground. Said of
 * what is happening, while it is. ⚠️ **Draft wording for the owner.**
 */
const HELD_IN_BACKGROUND =
  'Targets are not sent while On Your Left is in the background. The current step is sent when you come back.';

/**
 * Said when the first target lands after the app was in the background —
 * #1764's third criterion. The steps that ran meanwhile were never on the
 * trainer: the trainer held what it had, and they are not replayed.
 * ⚠️ **Draft wording for the owner.**
 */
export const MISSED_IN_BACKGROUND =
  'While On Your Left was in the background, this workout’s steps were not applied to the trainer. It is on the current step now.';

/**
 * What a rider is told about a refused write.
 *
 * Deliberately not the raw error: a `SensorError` message names a GATT
 * characteristic, which means nothing on a screen. The two the rider can act on
 * are told apart; everything else is one sentence that does not pretend to know
 * more than it does.
 */
function faultText(error: unknown): string {
  // #721: the ride controller, not the machine, held the target back while a
  // trainer is being forgotten (`ride/controller.ts` §`mustWaitForForget`),
  // so this does not say the trainer refused anything. Its own sentence says
  // why and what ends it. By class, not by wording — #722's review — and
  // FIRST since #724: checked after the substrings below, a reworded reason
  // that happened to say "timed out" would have been told as a machine that
  // did not answer.
  //
  // #729's review: only `'forget-running'` reaches this today — the workout's
  // targets go through `ride/controller.ts` §`gatedTargets`, which throws no
  // other kind. The other three are the game handle's, and their messages are
  // log sentences ("the ride controller was disposed…"), so a
  // session that ever received one says its own words rather than the reason,
  // and neither claims the release completed: both are thrown while its Stop
  // may still be in flight, and it may be refused.
  if (error instanceof TargetHeldBack) {
    switch (error.hold) {
      case 'forget-running':
        return error.message;
      case 'letting-go-to-forget':
        return HELD_WHILE_LETTING_GO;
      case 'let-go':
        return HELD_AFTER_LETTING_GO;
      case 'disconnected':
        return HELD_AFTER_DISCONNECT;
      case 'in-background':
        return HELD_IN_BACKGROUND;
      case 'workout-running':
        return HELD_FOR_A_WORKOUT;
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('control-not-permitted') || message.includes('Control Not Permitted')) {
    return 'The trainer stopped accepting targets. Take control again to carry on.';
  }
  // 2026-12-15: the protocol client's own procedure timeout says "did not
  // answer … within 5 s", which neither word below matches, so it is told by
  // its code: until then it was told as a refusal.
  if (
    isSensorError(error, 'control-timed-out') ||
    message.includes('timed out') ||
    message.includes('timeout')
  ) {
    return 'The trainer did not answer. The next target will be sent again.';
  }
  return 'The trainer refused that target. The next one will be sent again.';
}

/** Re-exported so a caller needs one import for the whole loop. */
export { seconds, watts };

/**
 * A threshold test's player, as the session drives every player — #3677.
 *
 * The test player has every method the session calls but three, and a test
 * refuses each of them rather than gaining it (@see WorkoutSessionOptions.test):
 *
 * - `start(now, at)`: only from the start. Any other `at` throws, as the
 *   ordinary player throws for an `at` outside its plan, before anything is
 *   begun — `RideController.startWorkout` refuses it before it gets here.
 * - `revise` and `keepPlan`: `false`, which is "nothing changed", the
 *   ordinary player's answer to a revision it refuses.
 * - `plan`: the test as written, with nothing waiting.
 */
function asWorkoutPlayer(test: ThresholdTestPlayer): WorkoutPlayer {
  return {
    state: () => test.state(),
    start: (now, at) => {
      if (at !== undefined && at !== 0) {
        throw new RangeError('A threshold test is ridden from its start.');
      }
      return test.start(now);
    },
    tick: (now, rider) => test.tick(now, rider),
    pause: (now) => test.pause(now),
    resume: (now) => test.resume(now),
    suspended: (from, now) => test.suspended(from, now),
    acknowledge: (written) => test.acknowledge(written),
    writeFailed: () => test.writeFailed(),
    notSent: () => test.notSent(),
    linkLost: (now) => test.linkLost(now),
    stop: () => test.stop(),
    revise: () => false,
    keepPlan: () => false,
    plan: () => ({ riding: test.timeline, waiting: undefined }),
  };
}
