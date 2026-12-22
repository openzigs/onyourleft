// SPDX-License-Identifier: Apache-2.0

/**
 * A structured workout, in this project's own vocabulary — #14.
 *
 * ## The target is a SHARE of threshold, and it is branded
 *
 * A workout says "ride at 0.88 of your threshold", not "ride at 260 W": the
 * same workout has to work for two riders of different fitness, which is what
 * makes it a workout rather than a recording. {@link ThresholdShare} is the
 * branded ratio, and the brand is not decoration here.
 *
 * ⚠️ **Confusing a share with an absolute wattage is a SAFETY defect, not a
 * units nicety.** `0.75` and `75` are both plausible numbers, both pass every
 * arithmetic, and one of them is a trainer holding 75 W against somebody
 * expecting three quarters of threshold — or, the other way round, a trainer
 * asked for 0.75 W. `CLAUDE.md` §6 puts trainer control in the safety class,
 * and this is the one place in the workout model where the wrong number is
 * quiet. `Watts` and `ThresholdShare` are not assignable to each other, which
 * is the whole reason to spend a brand on a dimensionless ratio.
 *
 * ## Why the names are these names
 *
 * `docs/agents/scope-and-ip.md` §6: the familiar names for load metrics are registered marks, so
 * this project coins plainly descriptive ones. "Share of threshold" follows
 * that discipline — it is what the number is. It is deliberately **not** the
 * percent-of-FTP spelling, and not because FTP is established as a mark (§6
 * records that it could not be established either way) but because
 * `packages/store` already calls the setting `thresholdPower` and one
 * vocabulary is better than two.
 *
 * ⚠️ It is also NOT `thresholdFraction`, which `analysis/load.ts` already
 * exports and which means something else: that one is a ratio **computed from a
 * ride that happened**, this one is a target **asked of a ride that has not**.
 * Same arithmetic, opposite direction, and reusing the name would make a
 * grep for either return both.
 *
 * ## No file format lives here, deliberately
 *
 * This module knows nothing about how a workout is written down. #14's scope
 * section proposes ZWO, and that is a decision with an ADR 0009 question
 * attached rather than a parser to write — see the issue this package's README
 * points at. The model is the part that does not depend on the answer, and
 * every format that ever lands maps onto it.
 */

import type { Quantity } from '../quantity';
import type { BeatsPerMinute, RevolutionsPerMinute, Seconds } from '../quantities';

import { WorkoutError } from './errors';

/**
 * A power target as a share of the athlete's threshold: 1 is threshold itself.
 *
 * @see the safety note in this module's header for why this is branded.
 */
export type ThresholdShare = Quantity<'share of threshold power'>;

/**
 * The smallest share a target may carry.
 *
 * Above zero rather than at it. A target of zero is not "easy", it is a request
 * for no power at all, and a rider coasting is a **free ride** block — a
 * different thing the model spells differently. 0.2 of threshold is below any
 * recovery interval anybody writes and still unambiguously a target.
 */
export const MINIMUM_SHARE = 0.2;

/**
 * The largest share a target may carry.
 *
 * ⚠️ **This is a typo guard, not a physiological limit.** A rider can produce
 * three times threshold in a sprint and more, and a workout that asks for it
 * for five seconds is a real workout. What this catches is `250` — a percentage
 * written where a share was wanted, which is 250× threshold and which a trainer
 * would answer by applying every newton it has. Refusing at 3.0 costs a rider
 * nothing they can express another way and catches the mistake that hurts.
 */
export const MAXIMUM_SHARE = 3;

/** The largest repeat count a block may carry, for the same reason. */
export const MAXIMUM_REPEATS = 100;

/**
 * The largest number of segments a workout may expand into.
 *
 * ⚠️ **This is the bound that stops a workout exhausting memory, and until
 * [ADR 0017](../../../../docs/adr/0017-workout-file-format.md) it did not
 * exist.** `expandWorkout` builds one array entry per segment and had no limit
 * on how many: ten thousand interval blocks at {@link MAXIMUM_REPEATS} is two
 * million entries, and nothing refused it.
 *
 * That was unreachable while blocks could only be built by `workouts/build.ts`.
 * It stopped being unreachable twice over — a **hand-edited IndexedDB row**
 * reaches `validateWorkout` through `fromPersistedWorkout`, and since ADR 0017
 * so does a **file**, which `CLAUDE.md` §6 classes as untrusted input whose
 * malformed cases must produce an error rather than resource exhaustion.
 *
 * ⚠️ **So the check lives here rather than in the file decoder**, which is the
 * whole point: one rule covering the row and the file, instead of two that can
 * drift apart. ADR 0017 D-6 records that.
 *
 * Like {@link MAXIMUM_SHARE} this is a bound on absurdity and not a design
 * limit. The longest workout anybody writes — five hours of thirty seconds on,
 * thirty seconds off — is 1 200 segments, so this is roughly eight times the
 * largest real thing and costs a rider nothing they can express another way.
 *
 * It does **not** bound the number of *blocks*, because counting segments needs
 * a validated repeat count and so has to run after the per-block loop. What
 * bounds the block count is the decoder's cap on the length of the text it will
 * parse at all — see `format.ts`. The two halves are deliberate and neither
 * substitutes for the other.
 */
export const MAXIMUM_SEGMENTS = 10_000;

/**
 * The longest one block, or one interval of a repeat, may last: **48 hours**.
 *
 * {@link MAXIMUM_SEGMENTS} bounds how many segments a workout expands into,
 * and this bounds each one, so the two together bound a workout's total time:
 * at most 10 000 segments of 48 hours.
 *
 * Like {@link MAXIMUM_SHARE} it is a bound on absurdity and not a design
 * limit. How the number was chosen: the builder lets a rider type a block of
 * at most four hours, every workout in the library is under three hours in
 * all, and 48 hours is the longest ride the app places on a timeline. A block
 * longer than that is a duration in the wrong unit, or not a duration.
 */
export const MAXIMUM_BLOCK_DURATION_SECONDS = 48 * 60 * 60;

/**
 * How many segments a block becomes, without building any of them.
 *
 * The counted-loop shape `analysis/fitness.ts` uses for `dayCount`: the size is
 * arithmetic, so asking for it must not cost the allocation the question exists
 * to avoid.
 */
function blockSegmentCount(block: WorkoutBlock): number {
  // Hard and easy, once per repeat — `expandWorkout` pushes both every time,
  // including the last, and the comment there says why.
  return block.kind === 'intervals' ? block.repeats * 2 : 1;
}

/**
 * How many segments {@link expandWorkout} would produce for this workout.
 *
 * Exported because it is the honest way to ask "is this too big" without
 * finding out by running out of memory.
 */
export function workoutSegmentCount(workout: Workout): number {
  let total = 0;
  for (const block of workout.blocks) {
    total += blockSegmentCount(block);
  }
  return total;
}

/**
 * @throws {WorkoutError} `target-out-of-range` outside
 * {@link MINIMUM_SHARE}..{@link MAXIMUM_SHARE}.
 */
export function thresholdShare(value: number): ThresholdShare {
  if (!Number.isFinite(value) || value < MINIMUM_SHARE || value > MAXIMUM_SHARE) {
    throw new WorkoutError('target-out-of-range', shareRefusal(value));
  }
  return value as ThresholdShare;
}

/**
 * The one wording for an out-of-range target, spelled once.
 *
 * Shared by the constructor and by `assertShare` below rather than written
 * twice, so the two cannot drift — a rider who meets it through a bad file and
 * a developer who meets it through a bad literal are looking at the same
 * mistake and should be told the same thing.
 */
function shareRefusal(value: number, where = 'a power target'): string {
  return (
    `${where} must be a share of threshold between ${String(MINIMUM_SHARE)} and ` +
    `${String(MAXIMUM_SHARE)}; received ${String(value)}. A target of 0.88 is 88% of ` +
    'threshold — if you meant 88, that is 88 times threshold.'
  );
}

/**
 * A cadence the rider is asked to pedal at, in revolutions per minute: an
 * **advisory cue** (#2302), shown on the ride screen and nothing else.
 *
 * ⚠️ **It never reaches the trainer.** An FTMS trainer cannot hold a cadence,
 * and in ERG it holds power whatever the cadence is; the player writes power
 * targets only, and reads no cue. Nor does a cue inform the stall rescue
 * (`erg-safety.ts`): a cue of 60 rpm does not tell the trend rule that a fall
 * to 60 is meant — whether it ever may is the owner's question 5 on #2295,
 * and the measured result is on #137.
 *
 * Inclusive at both ends; `low` may equal `high`, a single cadence.
 */
export interface CadenceCue {
  readonly low: RevolutionsPerMinute;
  readonly high: RevolutionsPerMinute;
}

/**
 * The lowest and highest cadence a cue may name, in rpm (#2302). A bound on
 * typing rather than on riding: below 30 nobody is pedalling a trainer, and
 * above 150 is a spin no drill asks for — so `600`, a duration typed into the
 * wrong field, is refused where it is typed.
 */
export const MINIMUM_CADENCE_CUE_RPM = 30;
export const MAXIMUM_CADENCE_CUE_RPM = 150;

/**
 * A stretch of riding at one unchanging target.
 *
 * The simplest thing a workout is made of, and the one every other block
 * reduces to once {@link expandWorkout} has run.
 */
export interface SteadyBlock {
  readonly kind: 'steady';
  readonly seconds: Seconds;
  readonly target: ThresholdShare;
  /** Shown to the rider while it runs. Absent when the workout named nothing. */
  readonly label?: string | undefined;
  /** An advisory cadence cue (#2302); never written to a trainer. */
  readonly cadence?: CadenceCue | undefined;
}

/**
 * A target that moves linearly from one share to another.
 *
 * One block rather than two, because a warm-up that climbs from 0.4 to 0.75 is
 * one thing a rider recognises, and expressing it as a hundred steady steps
 * would make the timeline a hundred entries and the screen unreadable.
 * {@link targetAt} does the interpolation.
 */
export interface RampBlock {
  readonly kind: 'ramp';
  readonly seconds: Seconds;
  readonly from: ThresholdShare;
  readonly to: ThresholdShare;
  readonly label?: string | undefined;
  /** An advisory cadence cue for the whole ramp (#2302); never written to a trainer. */
  readonly cadence?: CadenceCue | undefined;
}

/**
 * A repeated hard/easy pair — the over/under shape #14's scope names.
 *
 * Held as a repeat count rather than as an expanded list so that the workout a
 * rider reads says "6 × 3 min at 1.05, 3 min at 0.6" instead of twelve blocks.
 * {@link expandWorkout} is where it becomes twelve.
 */
export interface IntervalsBlock {
  readonly kind: 'intervals';
  readonly repeats: number;
  readonly hardSeconds: Seconds;
  readonly hardTarget: ThresholdShare;
  readonly easySeconds: Seconds;
  readonly easyTarget: ThresholdShare;
  readonly label?: string | undefined;
  /** The hard interval's advisory cadence cue (#2302); never written to a trainer. */
  readonly hardCadence?: CadenceCue | undefined;
  /** The easy interval's, on the same terms. */
  readonly easyCadence?: CadenceCue | undefined;
}

/**
 * Ride however you like for this long.
 *
 * ⚠️ **Not a target of zero, and not ERG at all.** A free ride is where the
 * player *releases* control of the trainer rather than holding a number — a
 * distinction that matters because ERG mode with a low target is the one place
 * a rider cannot simply push harder, and a warm-down nobody can push through is
 * unpleasant. `targetAt` returns `undefined` here and the player reads that as
 * "stop writing targets", which is a different instruction from "write a small
 * one".
 */
export interface FreeRideBlock {
  readonly kind: 'free-ride';
  readonly seconds: Seconds;
  readonly label?: string | undefined;
}

/**
 * A heart-rate hold (#1239, ADR 0048 D-3): a stretch whose power target the
 * player moves, in small bounded steps, to keep the rider's heart rate inside
 * a range they chose.
 *
 * ⚠️ **It is still a block with a target.** Anything that does not know about
 * the hold — a timeline reader, a screen, a rider with no strap — sees a
 * steady block at {@link startShare}, which is exactly what it rides whenever
 * the hold cannot run (`heart-rate-hold.ts` §eligibility). The hold may only
 * ever move the target between the floor and {@link ceilingShare}.
 *
 * The range is a training range the rider chose, never a limit for health or
 * safety (ADR 0048 D-12).
 */
export interface HeartRateHoldBlock {
  readonly kind: 'heart-rate-hold';
  readonly seconds: Seconds;
  readonly range: HeartRateRange;
  /** Where the block starts, and what it rides when the hold cannot run. */
  readonly startShare: ThresholdShare;
  /** The most the hold may raise the target to, before any other ceiling. */
  readonly ceilingShare: ThresholdShare;
  readonly label?: string | undefined;
}

/** A heart-rate range, in beats per minute, the rider chose. */
export interface HeartRateRange {
  readonly low: BeatsPerMinute;
  readonly high: BeatsPerMinute;
}

/**
 * The narrowest range a hold may keep a heart rate inside: H2's **6 bpm**.
 *
 * Heart rate answers to a change in power over a minute or more, and moves a
 * beat or two on its own; a narrower range is one the hold would chase rather
 * than hold. ADR 0048 D-3, approved by the owner on 2026-10-09 (Q6).
 */
export const MINIMUM_HOLD_RANGE_BPM = 6;

/**
 * The highest ceiling a hold may carry: H3's **0.85** of the rider's own
 * threshold power. The hold is for endurance work; a ceiling above this is
 * refused in the block, and the player lowers any other to it as well.
 * ADR 0048 D-3 (Q6).
 */
export const MAXIMUM_HOLD_CEILING_SHARE = 0.85;

/**
 * The lowest a hold may take the target, as a share: the floor of H3, before
 * the machine's own reported minimum is applied on top of it. An engineering
 * choice — it is {@link MINIMUM_SHARE}, the lowest share any target here may
 * carry — and the floor H6's overshoot writes.
 */
export const HOLD_FLOOR_SHARE = MINIMUM_SHARE;

/**
 * The heart-rate readings a range may be written in: the same plausibility
 * band H8 applies to a reading (`heart-rate-hold.ts`), so a range the hold
 * could never see a reading inside is refused where it is typed.
 */
export const MINIMUM_HOLD_BPM = 30;
export const MAXIMUM_HOLD_BPM = 230;

export type WorkoutBlock =
  SteadyBlock | RampBlock | IntervalsBlock | FreeRideBlock | HeartRateHoldBlock;

/** A workout, as this program holds one. */
export interface Workout {
  readonly name: string;
  /** Free text from whoever wrote it. Absent rather than empty. */
  readonly description?: string | undefined;
  readonly blocks: readonly WorkoutBlock[];
}

/**
 * Check a workout is rideable, and return it.
 *
 * Total: it either returns the workout or throws. There is no "mostly valid"
 * outcome, because the consumer of a workout is a control loop that writes
 * resistance to a device a person is pedalling, and a block it cannot interpret
 * is one it would have to guess about.
 *
 * @throws {WorkoutError}
 */
export function validateWorkout(workout: Workout): Workout {
  if (workout.blocks.length === 0) {
    throw new WorkoutError('empty-workout', 'a workout needs at least one block to ride');
  }
  for (const [index, block] of workout.blocks.entries()) {
    validateBlock(block, index);
  }
  // ⚠️ AFTER the per-block loop, and it has to be: counting segments needs a
  // repeat count that is already known to be a whole number in range, which is
  // what `validateBlock` establishes. Counting first would mean counting with
  // `NaN` and deciding what that means, which is a worse question than paying
  // one pass over an array that is already in memory.
  const segments = workoutSegmentCount(workout);
  if (segments > MAXIMUM_SEGMENTS) {
    throw new WorkoutError(
      'workout-too-long',
      `this workout expands to ${String(segments)} intervals, and the most this program will ` +
        `ride is ${String(MAXIMUM_SEGMENTS)}. Check the repeat counts — a workout this long is ` +
        'usually a repeat count that gained a digit.',
    );
  }
  return workout;
}

function validateBlock(block: WorkoutBlock, index: number): void {
  const where = `block ${String(index + 1)}`;
  switch (block.kind) {
    case 'steady':
      assertDuration(block.seconds, where);
      assertShare(block.target, `${where}'s target`);
      assertCadence(block.cadence, `${where}'s cadence cue`);
      return;
    case 'free-ride':
      assertDuration(block.seconds, where);
      return;
    case 'ramp':
      assertDuration(block.seconds, where);
      assertShare(block.from, `${where} starts at a target that`);
      assertShare(block.to, `${where} ends at a target that`);
      assertCadence(block.cadence, `${where}'s cadence cue`);
      return;
    case 'intervals':
      assertDuration(block.hardSeconds, `${where}'s hard interval`);
      assertDuration(block.easySeconds, `${where}'s easy interval`);
      assertShare(block.hardTarget, `${where}'s hard target`);
      assertShare(block.easyTarget, `${where}'s easy target`);
      assertCadence(block.hardCadence, `${where}'s hard cadence cue`);
      assertCadence(block.easyCadence, `${where}'s easy cadence cue`);
      if (
        !Number.isInteger(block.repeats) ||
        block.repeats < 1 ||
        block.repeats > MAXIMUM_REPEATS
      ) {
        throw new WorkoutError(
          'invalid-repeat',
          `${where} repeats ${String(block.repeats)} times; it must be a whole number between 1 ` +
            `and ${String(MAXIMUM_REPEATS)}`,
        );
      }
      return;
    case 'heart-rate-hold':
      validateHold(block, where);
      return;
    default: {
      // ⚠️ The `never` is the guarantee, and it is written out rather than
      // described: adding a kind to `WorkoutBlock` without a case above makes
      // THIS LINE a compile error, because the new member is not assignable to
      // `never`. Without it the switch would fall through silently and a block
      // nobody validated would reach a trainer. The throw is what happens for a
      // value that reached here at runtime past the types — a workout decoded
      // from a file, once a format exists.
      const unhandled: never = block;
      throw new WorkoutError(
        'unknown-block',
        `${where} is a kind of block this program does not know how to ride: ` +
          `${JSON.stringify(unhandled)}`,
      );
    }
  }
}

/**
 * A hold is rideable when its range is one a heart can be held inside and its
 * targets are in order: floor ≤ start ≤ ceiling ≤ 0.85.
 *
 * What is NOT checked here is the range against the rider's own threshold heart
 * rate (H2's other half): a threshold can change after a workout is saved, so
 * that is decided where the hold runs, and a range above it makes the block a
 * steady one rather than an unrideable one.
 */
function validateHold(block: HeartRateHoldBlock, where: string): void {
  assertDuration(block.seconds, where);
  assertShare(block.startShare, `${where}'s starting target`);
  assertShare(block.ceilingShare, `${where}'s ceiling`);
  // `typeof` first: a range decoded from a hand-edited row is past the types.
  const range = block.range as Partial<HeartRateRange> | undefined;
  const low = range?.low;
  const high = range?.high;
  if (
    typeof low !== 'number' ||
    typeof high !== 'number' ||
    !Number.isInteger(low) ||
    !Number.isInteger(high) ||
    low < MINIMUM_HOLD_BPM ||
    high > MAXIMUM_HOLD_BPM
  ) {
    throw new WorkoutError(
      'invalid-heart-rate-range',
      `${where}'s heart-rate range must be two whole numbers of beats per minute between ` +
        `${String(MINIMUM_HOLD_BPM)} and ${String(MAXIMUM_HOLD_BPM)}; received ` +
        `${JSON.stringify(block.range)}`,
    );
  }
  if (high - low < MINIMUM_HOLD_RANGE_BPM) {
    throw new WorkoutError(
      'invalid-heart-rate-range',
      `${where}'s heart-rate range runs from ${String(low)} to ${String(high)} bpm; its top must ` +
        `be at least ${String(MINIMUM_HOLD_RANGE_BPM)} bpm above its bottom`,
    );
  }
  if (block.ceilingShare > MAXIMUM_HOLD_CEILING_SHARE) {
    throw new WorkoutError(
      'target-out-of-range',
      `${where}'s ceiling is ${String(block.ceilingShare)} of threshold; a heart-rate hold's ` +
        `ceiling may be at most ${String(MAXIMUM_HOLD_CEILING_SHARE)}`,
    );
  }
  if (block.startShare > block.ceilingShare) {
    throw new WorkoutError(
      'target-out-of-range',
      `${where} starts at ${String(block.startShare)} of threshold, above its own ceiling of ` +
        `${String(block.ceilingShare)}`,
    );
  }
}

/**
 * Re-check a target that is already typed as a {@link ThresholdShare}.
 *
 * ⚠️ **This is not belt and braces, it is the only brace that survives the
 * one situation that matters.** `thresholdShare()` is a *constructor* guard: it
 * runs when a workout is built in TypeScript. A workout that arrives as data —
 * decoded from a store row, from a file once #202 gives us a format, from
 * anything that reached the brand past a cast — never went through it, and the
 * brand is a compile-time fiction at that point. `assertDuration` below exists
 * for exactly that reason and this is its sibling; a workout whose duration is
 * checked and whose target is not is checked in the half where a wrong number
 * is merely a short interval, and unchecked in the half where it is a trainer
 * asked for 88 times threshold.
 *
 * The message is the constructor's, word for word, because a rider meeting it
 * through a bad file and a developer meeting it through a bad literal are
 * looking at the same mistake.
 */
function assertShare(value: ThresholdShare, where: string): void {
  if (!Number.isFinite(value) || value < MINIMUM_SHARE || value > MAXIMUM_SHARE) {
    throw new WorkoutError('target-out-of-range', shareRefusal(value, where));
  }
}

/**
 * A cue, when there is one, is two whole numbers of rpm inside
 * {@link MINIMUM_CADENCE_CUE_RPM}..{@link MAXIMUM_CADENCE_CUE_RPM}, low first
 * (#2302). Checked here and not only in the decoder, for `assertShare`'s
 * reason: a hand-edited store row reaches this function too.
 */
function assertCadence(cue: CadenceCue | undefined, where: string): void {
  if (cue === undefined) {
    return;
  }
  // `typeof` first: a cue decoded from a hand-edited row is past the types.
  const low = (cue as Partial<CadenceCue> | null)?.low;
  const high = (cue as Partial<CadenceCue> | null)?.high;
  if (
    typeof low !== 'number' ||
    typeof high !== 'number' ||
    !Number.isInteger(low) ||
    !Number.isInteger(high) ||
    low < MINIMUM_CADENCE_CUE_RPM ||
    high > MAXIMUM_CADENCE_CUE_RPM
  ) {
    throw new WorkoutError(
      'invalid-cadence',
      `${where} must be two whole numbers of revolutions per minute between ` +
        `${String(MINIMUM_CADENCE_CUE_RPM)} and ${String(MAXIMUM_CADENCE_CUE_RPM)}; received ` +
        `${cueEndText('low', low)} and ${cueEndText('high', high)}`,
    );
  }
  if (low > high) {
    throw new WorkoutError(
      'invalid-cadence',
      `${where} runs from ${String(low)} to ${String(high)} rpm; its low must not be above its high`,
    );
  }
}

/**
 * One end of a refused cue, for its message. A number is printed, which is
 * short whatever it is; anything else is only named, because a cue can come
 * from a hand-edited store row and its value may be any size (or a BigInt,
 * which `JSON.stringify` throws on).
 */
function cueEndText(end: 'low' | 'high', value: unknown): string {
  return typeof value === 'number'
    ? `a ${end} of ${String(value)}`
    : `a ${end} that is not a number`;
}

function assertDuration(value: Seconds, where: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new WorkoutError(
      'invalid-duration',
      `${where} lasts ${String(value)} seconds; a block must last longer than zero`,
    );
  }
  if (value > MAXIMUM_BLOCK_DURATION_SECONDS) {
    throw new WorkoutError(
      'invalid-duration',
      `${where} lasts ${String(value)} seconds; a block may last at most ` +
        `${String(MAXIMUM_BLOCK_DURATION_SECONDS)} seconds, which is ` +
        `${String(MAXIMUM_BLOCK_DURATION_SECONDS / 3600)} hours`,
    );
  }
}
