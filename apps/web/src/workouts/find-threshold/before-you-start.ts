// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The numbers on the *Before you start* step — #3684, under the epic #3675.
 * Pure: it reads nothing and writes nothing.
 *
 * ## Every time is the template's own
 *
 * {@link timeText} reads the test's template — its warm-up's, steps' and
 * cool-down's seconds — and the estimate's rule, never a typed number, so a
 * template that changes (#3686 reshapes the 20-minute test) changes the
 * sentence with it. Every watt on the step is `rampInWatts`' (through
 * `workout/test-protocol-text.ts` §`protocolSentence`) or `startingPoint`'s.
 *
 * ## The number the test is ridden against
 *
 * {@link riddenAgainst}, the issue's rule 1: the starting point the rider
 * typed, if they typed one; else their own threshold, if set; else the
 * domain's `startingPoint` from their rides, their recorded mass or their
 * answer.
 *
 * ⚠️ Trainer safety (#3771's review, kept): the Ride screen holds a starting
 * point that came in a link to its ceiling (200 W with no threshold set), and
 * one the app worked out for the rider to the typed bounds only. A number is
 * the app's ({@link RiddenAgainst.appOwn}) only when every input to it is the
 * rider's own on this screen: the `riding` answer pressed here, a number typed
 * here, and a record that was read. Otherwise a worked-out number is the
 * link's ({@link linkStartingPoint}), and a typed one goes as a link's, for
 * the Ride screen to judge.
 */

import {
  startingPoint,
  THRESHOLD_TEST_RULES,
  type Kilograms,
  type RidingLately,
  type StartingPoint,
  type ThresholdTestKind,
  type Watts,
  type TemplateBlock,
  type ThresholdTest,
} from '@onyourleft/domain';

import { STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD } from '../built-in-ride';

/** How long one block lasts, in seconds. */
function blockSeconds(block: TemplateBlock): number {
  return block.kind === 'intervals'
    ? block.repeats * (block.hardSeconds + block.easySeconds)
    : block.seconds;
}

/**
 * How much of one warm-up block is at or above threshold, in seconds. A free
 * ride in a test's warm-up is ridden hard: the 20-minute test's five hard
 * minutes (#3686), at the rider's own effort with no target.
 */
function hardSeconds(block: TemplateBlock): number {
  switch (block.kind) {
    case 'free-ride':
      return block.seconds;
    case 'steady':
      return block.target >= 1 ? block.seconds : 0;
    case 'intervals':
      return (
        block.repeats *
        ((block.hardTarget >= 1 ? block.hardSeconds : 0) +
          (block.easyTarget >= 1 ? block.easySeconds : 0))
      );
    case 'ramp':
      return block.from >= 1 && block.to >= 1 ? block.seconds : 0;
    default:
      return 0;
  }
}

const sum = (blocks: readonly TemplateBlock[], of: (block: TemplateBlock) => number): number =>
  blocks.reduce((total, block) => total + of(block), 0);

/** Whole minutes, to the nearest. */
const minutes = (seconds: number): number => Math.round(seconds / 60);

/** A whole number of minutes to the nearest five, for "about N minutes". */
const toNearestFive = (seconds: number): number => Math.round(seconds / 300) * 5;

/** "a" or "an" before a number said aloud: an 8, an 11, an 18, an 80-something. */
function article(value: number): string {
  const said = String(value);
  return said.startsWith('8') || said === '11' || said === '18' ? 'an' : 'a';
}

/**
 * How many one-minute steps of a ramp most riders ride, low and high: the
 * step whose target is the best minute the estimate's range allows for a
 * rider ridden against their real threshold. The ramp's estimate is
 * `multiplier` of the best minute, and `rangeLow` to `rangeHigh` are the
 * shares one rider's real figure plausibly sits at, so their best minute is
 * between `1 / rangeHigh` and `1 / rangeLow` of their threshold.
 */
function rampStepsForMostRiders(template: ThresholdTest['template']): {
  readonly low: number;
  readonly high: number;
  readonly stepSeconds: number;
} {
  const steps = template.mainSet.blocks.filter(
    (block): block is Extract<TemplateBlock, { kind: 'steady' }> => block.kind === 'steady',
  );
  const first = steps[0];
  const second = steps[1];
  if (first === undefined || second === undefined) {
    return { low: steps.length, high: steps.length, stepSeconds: first?.seconds ?? 0 };
  }
  // In hundredths, as the template writes its shares.
  const rise = Math.round((second.target - first.target) * 100) / 100;
  const rule = THRESHOLD_TEST_RULES.ramp;
  const reached = (bestMinute: number): number =>
    Math.min(steps.length, Math.max(1, Math.round((bestMinute - first.target) / rise + 1)));
  return {
    low: reached(1 / rule.rangeHigh),
    high: reached(1 / rule.rangeLow),
    stepSeconds: first.seconds,
  };
}

/**
 * How long the test takes in all, in seconds, from `template`'s own seconds:
 * for the ramp, the warm-up, the steps most riders ride
 * ({@link rampStepsForMostRiders}, the middle of its range) and the
 * cool-down; for the 20-minute test, every block.
 */
function totalSeconds(test: ThresholdTestKind, template: ThresholdTest['template']): number {
  const warmUp = sum(template.warmUp, blockSeconds);
  const coolDown = sum(template.coolDown, blockSeconds);
  if (test === 'ramp') {
    const { low, high, stepSeconds } = rampStepsForMostRiders(template);
    return warmUp + ((low + high) / 2) * stepSeconds + coolDown;
  }
  return warmUp + sum(template.mainSet.blocks, blockSeconds) + coolDown;
}

/**
 * The "about N minutes" a test takes, to the nearest five: the one number
 * the step's Time ({@link timeText}) and the Find your threshold screen's
 * headings (`text.ts` §`testTitle`) both say, so the two cannot drift apart
 * (owner's ruling on #3797, 2026-12-06).
 */
export function aboutMinutes(test: ThresholdTestKind, template: ThresholdTest['template']): number {
  return toNearestFive(totalSeconds(test, template));
}

/**
 * The step's "Time": how long the test takes in all, and its parts, from
 * `template`'s own seconds.
 */
export function timeText(test: ThresholdTestKind, template: ThresholdTest['template']): string {
  const warmUp = sum(template.warmUp, blockSeconds);
  const about = String(aboutMinutes(test, template));
  if (test === 'ramp') {
    const { low, high, stepSeconds } = rampStepsForMostRiders(template);
    const warm = minutes(warmUp);
    return (
      `About ${about} minutes: ${article(warm)} ${String(warm)}-minute ` +
      `warm-up, ${String(minutes(low * stepSeconds))} to ${String(minutes(high * stepSeconds))} ` +
      'minutes of steps for most riders, then a cool-down.'
    );
  }
  const effort = sum(template.mainSet.blocks, blockSeconds);
  const hard = minutes(sum(template.warmUp, hardSeconds));
  return (
    `About ${about} minutes: a warm-up with ${String(hard)} hard ` +
    `minute${hard === 1 ? '' : 's'} in it, ${String(minutes(effort))} minutes at your own pace, ` +
    'then a cool-down.'
  );
}

/**
 * The domain's starting point for a link the Ride screen holds to its
 * ceiling: rides, then mass, then the answer alone, each source over
 * {@link STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD} **ignored, not
 * clamped**, as `startingPoint` itself treats a history estimate above its
 * own ceiling. The answer's own picks are all at or under it, so the link is
 * never one the Ride screen refuses, and never a number the rider's own data
 * did not give (#3771's review; what Find your threshold sent before #3684).
 */
export function linkStartingPoint(
  riding: RidingLately,
  mass: Kilograms | undefined,
  fromHistory: Watts | undefined,
): StartingPoint {
  const inputs = [
    { ridingLately: riding, mass, fromHistory },
    { ridingLately: riding, mass },
    { ridingLately: riding },
  ];
  for (const input of inputs) {
    const point = startingPoint(input);
    if (
      point.kind === 'starting-point' &&
      point.watts <= STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD
    ) {
      return point;
    }
  }
  return startingPoint({ ridingLately: riding });
}

export interface RiddenAgainstInput {
  readonly riding: RidingLately;
  /** The `from` the step's address holds: what the rider typed, as typed. */
  readonly typed: string | undefined;
  /** The rider's threshold power; `undefined` for none set (or no store). */
  readonly threshold: Watts | undefined;
  readonly mass: Kilograms | undefined;
  /** #3680's estimate from the rider's rides, when there is one. */
  readonly fromHistory: Watts | undefined;
  /** Whether the rider's record has been read, or could not be, or there is no store to read. */
  readonly read: boolean;
  /** Whether the record could not be read: unknown, which is not "none set". */
  readonly readFailed: boolean;
  /** Whether the `riding` answer was pressed on this screen (`answers.ts` §`ridingChosenHere`). */
  readonly ridingIsTheRiders: boolean;
  /** Whether `typed` was typed on this step (`answers.ts` §`typedHere`). */
  readonly typedIsTheRiders: boolean;
}

export interface RiddenAgainst {
  /** The number the test will be ridden against; `undefined` until it is known. */
  readonly against: Watts | undefined;
  /**
   * The starting point the step shows, with where it came from: one typed,
   * or the domain's for a rider with no threshold. `undefined` for a rider
   * ridden from their own threshold, and while the record is being read.
   */
  readonly startingPoint: Extract<StartingPoint, { kind: 'starting-point' }> | undefined;
  /** `startingPoint`'s reason for refusing what was typed; the primary is then no link. */
  readonly refused: string | undefined;
  /** Whether the step shows the "Where the test starts" section. */
  readonly showsStartingPoint: boolean;
  /** The `from` the primary's address carries: only when ridden from a starting point. */
  readonly rideFrom: Watts | undefined;
  /** Whether that starting point is the app's own, which the press marks (see the module note). */
  readonly appOwn: boolean;
}

/** The step's numbers. See the module note for the order and the trainer-safety rule. */
export function riddenAgainst(input: RiddenAgainstInput): RiddenAgainst {
  const untyped = withoutTyping(input);
  if (input.typed === undefined) return untyped;
  // Unchecked on purpose: `startingPoint` is total over `typed` and refuses a
  // number that is negative, not finite or out of range with its own reason,
  // where `watts()` would throw.
  const point = startingPoint({ ridingLately: input.riding, typed: Number(input.typed) as Watts });
  if (point.kind === 'refused') {
    return {
      ...untyped,
      startingPoint: undefined,
      refused: point.reason,
      showsStartingPoint: true,
      rideFrom: undefined,
      appOwn: false,
    };
  }
  return {
    against: point.watts,
    startingPoint: point,
    refused: undefined,
    showsStartingPoint: true,
    rideFrom: point.watts,
    appOwn: input.typedIsTheRiders && input.read && !input.readFailed,
  };
}

/** {@link riddenAgainst} with nothing typed. */
function withoutTyping(input: RiddenAgainstInput): RiddenAgainst {
  const none = {
    startingPoint: undefined,
    refused: undefined,
    showsStartingPoint: false,
    rideFrom: undefined,
    appOwn: false,
  };
  if (!input.read) return { ...none, against: undefined };
  if (input.threshold !== undefined) return { ...none, against: input.threshold };
  const appOwn = input.ridingIsTheRiders && !input.readFailed;
  const point = appOwn
    ? startingPoint({
        ridingLately: input.riding,
        mass: input.mass,
        fromHistory: input.fromHistory,
      })
    : linkStartingPoint(input.riding, input.mass, input.fromHistory);
  // Never refused with nothing typed; narrowed for the type.
  if (point.kind === 'refused') return { ...none, against: undefined };
  return {
    against: point.watts,
    startingPoint: point,
    refused: undefined,
    showsStartingPoint: true,
    rideFrom: point.watts,
    appOwn,
  };
}
