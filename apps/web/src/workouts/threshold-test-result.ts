// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A threshold test's estimate, from the ride it was ridden on — #2307, under
 * the library epic #2295.
 *
 * Pure, and separate from the offer that shows it, for `library.ts`'s reason:
 * which part of a ride was the test, and what the offer says about it, are
 * decisions worth testing on their own.
 *
 * ## Which part of the ride was the test
 *
 * A test is ridden as a built-in (#2306), whose blocks are its template's
 * warm-up, its effort and its cool-down, in that order and unchanged — a test
 * offers no length, repeat or intensity to change (`library/test.ts`). The
 * ride saves each block where it began and how long it lasted
 * (`RideFacts.workoutBlocks`, #1319), so the effort is read from the saved
 * blocks: from where its first block began to where its last block ridden
 * ended. Nothing after it is the test, so a cool-down sprint is never a best
 * minute; a stop or *End workout* inside it ends the effort there.
 *
 * ## The estimate is the domain's
 *
 * `estimateThreshold` in `@onyourleft/domain` makes it, or refuses an
 * unfinished test with a sentence saying why. Its multipliers are conventions
 * from the training literature, and the offer says so in words made from
 * `THRESHOLD_TEST_RULES` — the numbers it computes with — so the two cannot
 * disagree.
 *
 * ## What the ride tells the estimate about a ramp — #3679
 *
 * - **It reached the top**: the ramp's last step has a row that was ridden
 *   to its end — `ridden`, or a row that ran its full length — and the stall
 *   rescue never eased it. The best minute is then a floor on what the rider
 *   could do, and the domain says `'at-least'`.
 * - **The size of its steps**: the threshold the ride was ridden against ×
 *   `RAMP_STEP_SHARE`, rounded to a whole watt, so the domain can say the
 *   steps were small or large for the estimate it makes.
 *
 * Since #3687 the offer words each: an estimate with its range, an "at least",
 * and a refusal with a way on (`ride/ThresholdOffer.tsx`).
 *
 * ## A test with gaps — Owner decision D3, #3835
 *
 * The domain allows an estimate from 55 of 60 seconds and gives a ramp whose
 * peak minute had a bigger gap a probably-low salvage. What it cannot know is
 * whose gap it was, so the ride hands in when the app was paused
 * (`RideOfTest.appPaused`: the page hidden, or a gap between ticks), and a
 * missing second in the peak window inside one of those is **the app's
 * pause**; any other is **the sensor gone quiet**. Every screen with no
 * estimate states the threshold as it stands ({@link staysText}).
 *
 * The gap kind is not stored with the ride, so it is worked out once, at the
 * save, from what the controller saw. The saved ride's page (#3834) shows an
 * estimate and never a refusal, so it needs none.
 *
 * ## The saved ride's page — Owner decision D2, #3834
 *
 * The ride keeps which test it was ridden as ({@link testFactOf}), and both
 * the Ride screen and the ride's page work the estimate out from that and the
 * ride's own blocks and power by one read, {@link estimateOfSavedTest}.
 */

import {
  estimateThreshold,
  lowerStartingPoint,
  RAMP_STEP_SHARE,
  RAMP_TEST,
  targetWattsOf,
  THRESHOLD_TEST_RULES,
  THRESHOLD_TESTS,
  TWENTY_MINUTE_TEST,
  TWENTY_MINUTE_TEST_SELF_PACED,
  watts,
  type EstimateCaveat,
  type ThresholdEstimate,
  type ThresholdTest,
  type ThresholdTestKind,
  type UnixSeconds,
  type Watts,
} from '@onyourleft/domain';
import type { Samples, ThresholdTestFact, WorkoutBlockFact } from '@onyourleft/store';

import { BUILT_IN_ID_PREFIX } from './built-in';

/** The threshold test a workout's id names, or `undefined` for any other workout. */
export function thresholdTestOf(workoutId: string): ThresholdTest | undefined {
  return THRESHOLD_TESTS.find((test) => `${BUILT_IN_ID_PREFIX}${test.template.id}` === workoutId);
}

/**
 * The threshold test a workout's id names, as it is RIDDEN against `against`
 * — #3686: the 20-minute test from a starting point is its self-paced
 * variant, whose openers are a free ride, so no ERG target above 0.65 of a
 * guessed number reaches the trainer. Every other test, and the 20-minute
 * test against the rider's own threshold, is {@link thresholdTestOf}'s.
 *
 * ⚠️ Trainer safety: the test player rides THIS test's template, not the
 * record's blocks (`@onyourleft/domain` §`createThresholdTestPlayer`), so the
 * controller's start reads it here.
 */
export function thresholdTestRidden(
  workoutId: string,
  against: 'own' | 'starting-point',
): ThresholdTest | undefined {
  const test = thresholdTestOf(workoutId);
  return test?.kind === 'twenty-minute' && against === 'starting-point'
    ? TWENTY_MINUTE_TEST_SELF_PACED
    : test;
}

/**
 * Which kind of gap refused a test — Owner decision D3, #3835: **the app was
 * paused** (the page hidden, or the app suspended with no tick) or **the
 * sensor went quiet** (the app ran and no power arrived). The screen never
 * blames the sensor for the app's own pause.
 */
export type GapKind = 'app-paused' | 'sensor-quiet';

/** A stretch of the ride, in Unix seconds, during which the app was paused. */
export interface AppPause {
  readonly from: number;
  readonly to: number;
}

/**
 * How far either side of an app pause a missing second is still put down to
 * it: a reading is stamped when the app receives it, so the second either
 * side of a pause can be empty because of the pause.
 */
export const APP_PAUSE_MARGIN_SECONDS = 1;

/** A test ridden, and what its estimate came to. */
export interface TestRideEstimate {
  readonly test: ThresholdTestKind;
  readonly estimate: ThresholdEstimate;
  /**
   * D3: for a refusal for a gap (`'power-dropout'`), which kind of gap it was
   * in the window the effort peaked in. Absent for every other result.
   */
  readonly gap?: GapKind | undefined;
  /**
   * The number the test was ridden against — #3687, for a way on from a
   * refusal: the rider's own threshold, or a starting point (#3682), which the
   * test is offered again from. Absent where the ride did not say.
   */
  readonly against?: { readonly watts: number; readonly by: 'own' | 'starting-point' } | undefined;
}

/** The part of a saved ride that a ride's estimate is read from. */
export interface RideOfTest {
  /** The ride's workout blocks, in the order they came up. */
  readonly blocks: readonly WorkoutBlockFact[] | undefined;
  /** Where the test's own blocks begin among them: after any workout ridden before it. */
  readonly firstBlock: number;
  /** The instant of the ride's sample 0, and its spacing. */
  readonly startedAt: UnixSeconds;
  readonly sampleInterval: number;
  /** The ride's power, at its own spacing. */
  readonly power: Samples<'power'> | undefined;
  /**
   * The threshold the test was ridden against, in watts: its targets are
   * shares of it. Absent, a ramp's steps have no size and get no caveat.
   */
  readonly thresholdWatts?: number | undefined;
  /** What {@link thresholdWatts} is: the rider's own threshold (absent) or a starting point. */
  readonly against?: 'own' | 'starting-point' | undefined;
  /**
   * D3: when the app was paused during the ride — the page hidden, or a gap
   * between ticks — in Unix seconds. A missing second inside one is the app's
   * pause, never the sensor's. Absent or empty: no pause was seen.
   */
  readonly appPaused?: readonly AppPause[] | undefined;
}

/**
 * The test's estimate from the ride it was ridden on.
 *
 * Total: a ride with no blocks, an effort never reached, or one with no power
 * is the domain's refusal, never an error — its sentence says why.
 */
export function estimateFromRide(test: ThresholdTest, ride: RideOfTest): TestRideEstimate {
  // The test's own rows are the plan's blocks from the first one the recording
  // saw to the last (`recording/workout-blocks.ts`: a workout begun before the
  // recording has no rows for the blocks before the one it first sees, and
  // every block after the last ridden is a `skipped` row). So they are the
  // END of the plan, and the effort is found counting back from it, never
  // forward from a first row that may not be the first block.
  const rows = (ride.blocks ?? []).slice(ride.firstBlock);
  const plan = test.template;
  const unseen =
    plan.warmUp.length + plan.mainSet.blocks.length + plan.coolDown.length - rows.length;
  const effortFrom = plan.warmUp.length - unseen;
  const effort = rows.slice(
    Math.max(0, effortFrom),
    Math.max(0, effortFrom + plan.mainSet.blocks.length),
  );
  const ridden = effort.flatMap((block) => (block.outcome === 'skipped' ? [] : [block]));
  const first = ridden[0];
  const last = ridden.at(-1);
  // Sample indices, which are seconds because the recording's grid is 1 Hz
  // (#45) and `estimateThreshold` counts its series in seconds.
  const at = (instant: number): number => (instant - ride.startedAt) / ride.sampleInterval;
  const recording = {
    power: (ride.power ?? []).map((value) => (value === undefined ? undefined : watts(value))),
    effortStartsAt: first === undefined ? 0 : at(first.startedAt),
    effortEndsAt: last === undefined ? 0 : at(last.startedAt + last.elapsedTime),
    ...(test.kind === 'ramp'
      ? {
          reachedTop: reachedTop(rows[effortFrom + plan.mainSet.blocks.length - 1]),
          stepWatts:
            ride.thresholdWatts === undefined
              ? undefined
              : Math.round(ride.thresholdWatts * RAMP_STEP_SHARE),
        }
      : {}),
  };
  const estimate = estimateThreshold(test.kind, recording);
  const gap =
    estimate.kind === 'refused' && estimate.peakWindow !== undefined
      ? gapKindOf(recording.power, estimate.peakWindow, ride)
      : undefined;
  return {
    test: test.kind,
    estimate,
    ...(ride.thresholdWatts === undefined
      ? {}
      : { against: { watts: ride.thresholdWatts, by: ride.against ?? 'own' } }),
    ...(gap === undefined ? {} : { gap }),
  };
}

/** Each test by its kind. */
const TESTS_BY_KIND: Readonly<Record<ThresholdTestKind, ThresholdTest>> = {
  ramp: RAMP_TEST,
  'twenty-minute': TWENTY_MINUTE_TEST,
};

/**
 * What a ride keeps of the test it was ridden as — #3834: which test, where
 * its rows begin among the ride's blocks, and the number it was ridden
 * against. Saved with the ride (`RideFacts.thresholdTest`), so its page works
 * out the estimate the Ride screen offered with {@link estimateOfSavedTest}.
 */
export function testFactOf(
  test: ThresholdTest,
  workout: {
    readonly blocksAfter: number | undefined;
    readonly thresholdWatts: number;
    readonly against: 'own' | 'starting-point';
  },
): ThresholdTestFact {
  return {
    test: test.kind,
    firstBlock: workout.blocksAfter ?? 0,
    thresholdWatts: workout.thresholdWatts,
    against: workout.against,
  };
}

/**
 * A saved test ride's estimate, from what the ride kept — #3834, Owner
 * decision D2. The one read both the Ride screen (at the save, over what the
 * save wrote) and the ride's page (over what the store reads back) make, so
 * the two show the same number. `appPaused` is the controller's alone: the
 * page has no record of the app's pauses, which name only the kind of gap in
 * a refusal, and a refusal is not offered there.
 */
export function estimateOfSavedTest(
  fact: ThresholdTestFact,
  ride: Pick<RideOfTest, 'blocks' | 'startedAt' | 'sampleInterval' | 'power'>,
  appPaused?: readonly AppPause[],
): TestRideEstimate {
  return estimateFromRide(TESTS_BY_KIND[fact.test], {
    ...ride,
    firstBlock: fact.firstBlock,
    // #3679: the number its steps were shares of.
    thresholdWatts: fact.thresholdWatts,
    // #3687: a refusal offers the test again from a starting point it had.
    against: fact.against,
    ...(appPaused === undefined ? {} : { appPaused }),
  });
}

/**
 * D3: which kind of gap is in `window` of `power`. The app's pause when any
 * missing second of it falls in a stretch the app was paused for (within
 * {@link APP_PAUSE_MARGIN_SECONDS}); otherwise the sensor's.
 */
function gapKindOf(
  power: readonly (Watts | undefined)[],
  window: { readonly from: number; readonly to: number },
  ride: RideOfTest,
): GapKind {
  const pauses = ride.appPaused ?? [];
  for (let index = Math.max(0, window.from); index < window.to; index += 1) {
    if (power[index] !== undefined) continue;
    const from = ride.startedAt + index * ride.sampleInterval;
    const to = from + ride.sampleInterval;
    const paused = pauses.some(
      (pause) =>
        from < pause.to + APP_PAUSE_MARGIN_SECONDS && to > pause.from - APP_PAUSE_MARGIN_SECONDS,
    );
    if (paused) return 'app-paused';
  }
  return 'sensor-quiet';
}

/**
 * Whether the ramp's last step was ridden to its end: its row is `ridden`
 * (a `cut-short` row's elapsed time is wall time, which a pause inflates) and
 * the stall rescue never eased it.
 */
function reachedTop(row: WorkoutBlockFact | undefined): boolean {
  return row !== undefined && row.outcome === 'ridden' && row.eased !== true;
}

/** What each test is called in a sentence. */
const TEST_NAMES: Readonly<Record<ThresholdTestKind, string>> = {
  ramp: 'ramp test',
  'twenty-minute': '20-minute test',
};

/** The window the estimate is taken over, in words. */
function windowWords(test: ThresholdTestKind): string {
  return test === 'ramp' ? 'your best minute' : 'your 20-minute average';
}

/**
 * The rules the sentences are made from: `THRESHOLD_TEST_RULES`, the numbers
 * the domain computes with, unless a test hands in a double to show that every
 * sentence follows them.
 */
export type ThresholdTestRules = typeof THRESHOLD_TEST_RULES;

/** A share as a whole percentage: 0.75 is "75 %". */
function percent(share: number): string {
  return `${String(Math.round(share * 100))} %`;
}

/** The estimate's kinds that carry a number. */
type Made = Exclude<ThresholdEstimate, { kind: 'refused' }>;

/** The threshold now, as the sentences beside a number say it (#3687 rule 4). */
function nowWords(current: Watts | undefined): string {
  return current === undefined ? 'you have none set now' : `it is ${String(current)} W now`;
}

/**
 * The reading's words: "about 234 W" for an estimate — the uncertainty in the
 * same phrase as the number (ADR 0030 R8) — and "at least 225 W" for a ramp
 * ridden to its top.
 */
export function readingWords(estimate: Made): string {
  return `${estimate.kind === 'at-least' ? 'at least' : 'about'} ${String(estimate.thresholdPower)} W`;
}

/**
 * The offer's first sentence: what the test suggests, and what the threshold
 * is now — a suggestion, worded as one. A ramp ridden to its top says it
 * started too low and gives a floor (#3687). A refusal has its own sentence,
 * {@link noEstimateText}.
 */
export function suggestionText(offer: TestRideEstimate, current: Watts | undefined): string {
  const name = TEST_NAMES[offer.test];
  if (offer.estimate.kind === 'refused') {
    return noEstimateText(offer, current);
  }
  if (offer.estimate.kind === 'at-least') {
    return (
      'You rode the whole ramp without stopping, so it started too low for you. Your threshold ' +
      `is at least ${String(offer.estimate.thresholdPower)} W.`
    );
  }
  return (
    `Your ${name} suggests a threshold of about ${String(offer.estimate.thresholdPower)} W ` +
    `(${nowWords(current)}).`
  );
}

/** *How it was worked out*: the rule's share of the best effort, with the rider's own numbers. */
export function workedOutText(
  test: ThresholdTestKind,
  estimate: Made,
  rules: ThresholdTestRules = THRESHOLD_TEST_RULES,
): string {
  return (
    `${percent(rules[test].multiplier)} of ${windowWords(test)} (${String(estimate.basis)} W` +
    `${presentWords(estimate)}) is ${String(estimate.thresholdPower)} W.`
  );
}

/**
 * D3: an estimate made with a short gap says so beside its basis — ", from 57
 * of 60 seconds" — and one made from every second says nothing more.
 */
function presentWords(estimate: Made): string {
  return estimate.presentSeconds < estimate.windowSeconds
    ? `, from ${String(estimate.presentSeconds)} of ${String(estimate.windowSeconds)} seconds`
    : '';
}

/**
 * *How sure*: the range, and what the share is. `undefined` for an "at
 * least", which has no upper bound to say. Not a confidence interval, and
 * never called one (`threshold-estimate.ts` §"The range is a pick").
 */
export function rangeText(
  test: ThresholdTestKind,
  estimate: Made,
  rules: ThresholdTestRules = THRESHOLD_TEST_RULES,
): string | undefined {
  const high = estimate.range.high;
  if (estimate.kind === 'at-least' || high === undefined) return undefined;
  const share = percent(rules[test].multiplier);
  const what =
    test === 'ramp'
      ? `The ${share} is an average across riders, not a measurement of you.`
      : `The ${share} is an average across riders, and for many it reads a little high.`;
  return (
    `For most riders the real figure is between about ${String(estimate.range.low)} and ` +
    `${String(high)} W. ${what}`
  );
}

/** The share of threshold *What it changes* shows a block at. */
export const CHANGES_EXAMPLE_SHARE = 0.9;

/**
 * *What it changes*: workout targets and zones, with one block in watts at
 * the new number and, where there is one, at the threshold now — rounded the
 * player's way (`targetWattsOf`), so the example is what a trainer would hold.
 */
export function changesText(power: Watts, current: Watts | undefined): string {
  const at = (threshold: Watts): string =>
    `${String(targetWattsOf(threshold, CHANGES_EXAMPLE_SHARE))} W`;
  const now = current === undefined ? '' : ` (it is ${at(current)} now)`;
  return (
    `Workout targets and your power zones. At ${String(power)} W, a block at ` +
    `${percent(CHANGES_EXAMPLE_SHARE)} is ${at(power)}${now}.`
  );
}

/** When to test again, under an estimate. */
export const RETEST_TEXT =
  'When to test again: after four to eight weeks of regular riding, or sooner if workouts ' +
  'start to feel too easy or too hard. Use the same test each time, so the results compare.';

/** Under an "at least", in place of {@link RETEST_TEXT}. */
export const AT_LEAST_NEXT_TEXT =
  'Set it, and ride the ramp again another day: it will start higher and give a closer figure.';

/** What a caveat says, under *How sure*. */
export const CAVEAT_TEXT: Readonly<Record<EstimateCaveat, string>> = {
  'steps-small':
    'The steps were small for you, so this probably reads a little low. A second ramp, ' +
    'started from this figure, will be closer.',
  'steps-large':
    'The steps were large for you, so this may read a little high. Your next few workouts ' +
    'will tell: if they feel too hard, lower it a little.',
};

/** D3: the one primary of a salvage, and of a test the app's pause refused. */
export const RIDE_AGAIN_TEXT = 'Ride the test again';

/** The heading of a test that made no estimate. Never "failed". */
export const NO_ESTIMATE_HEADING = 'No estimate this time';

/** Whole minutes ridden, rounded down. */
function wholeMinutes(riddenSeconds: number): number {
  return Math.max(0, Math.floor(riddenSeconds / 60));
}

/**
 * D3: the threshold as it stands, said on every screen that made no estimate
 * — nothing was written, and this is the number workouts still use.
 */
export function staysText(current: Watts | undefined): string {
  return current === undefined
    ? 'You have no threshold set, and that has not changed.'
    : `Your threshold stays ${String(current)} W.`;
}

/** D3: what each kind of gap was, in the sentence that says no estimate was made. */
const GAP_WORDS: Readonly<Record<GapKind | 'unknown', string>> = {
  'app-paused': 'The app was paused during the test, so power was not recorded for part of it',
  'sensor-quiet': 'Your power sensor went quiet during the test while the app was running',
  unknown: 'Power was not recorded for part of the test',
};

/**
 * What happened, what it means, and the threshold as it stands: one to three
 * sentences, kind, for a test that made no estimate. Since D3 (#3835) a gap
 * says which kind it was, and a salvage has its own sentence,
 * {@link salvageText}.
 */
export function noEstimateText(
  offer: TestRideEstimate,
  current: Watts | undefined,
  rules: ThresholdTestRules = THRESHOLD_TEST_RULES,
): string {
  const estimate = offer.estimate;
  if (estimate.kind !== 'refused') return '';
  const unchanged = staysText(current);
  const needs = Math.round(rules[offer.test].minimumSeconds / 60);
  switch (estimate.why) {
    case 'effort-not-reached':
      return (
        'The test was stopped during its warm-up, before the part that makes an estimate. ' +
        unchanged
      );
    case 'effort-too-short': {
      if (offer.test === 'ramp') {
        return (
          `The ramp ended in its first ${String(needs)} minutes, which usually means it started ` +
          `too high for today. ${unchanged}`
        );
      }
      const minutes = wholeMinutes(estimate.riddenSeconds);
      if (minutes < 1) {
        return (
          `The estimate needs all ${String(needs)} minutes, and you rode less than one of them. ` +
          unchanged
        );
      }
      const those =
        minutes === 1
          ? 'That hard minute is still worth riding.'
          : `Those ${String(minutes)} hard minutes are still a good session.`;
      return (
        `The estimate needs all ${String(needs)} minutes, and you rode ${String(minutes)} of ` +
        `them. ${those} ${unchanged}`
      );
    }
    case 'power-dropout': {
      const what = `${GAP_WORDS[offer.gap ?? 'unknown']}, and a gap is never counted as zero, so no estimate was made.`;
      // A ramp with no whole minute recorded has no probably-low figure either, and says so.
      const noSalvage =
        offer.test === 'ramp' && estimate.salvage === undefined
          ? ' No whole minute of it was recorded either, so there is no lower figure to give.'
          : '';
      return `${what}${noSalvage} ${unchanged}`;
    }
    case 'no-power':
      return `No power was recorded during the test, so there is nothing to estimate from. ${unchanged}`;
  }
}

/**
 * D3 rule 2: the probably-low figure from the best whole minute, for a ramp
 * whose peak minute had too big a gap — `undefined` with none. Said in a
 * sentence, never as the headline reading, and never offered to set: a second
 * ramp gives the figure to set.
 */
export function salvageText(offer: TestRideEstimate): string | undefined {
  const estimate = offer.estimate;
  if (estimate.kind !== 'refused' || estimate.salvage === undefined) return undefined;
  const { salvage } = estimate;
  return (
    `From your best whole minute (${String(Math.round(salvage.basis))} W), your threshold would ` +
    `be about ${String(salvage.thresholdPower)} W, but that is probably low: the minute you ` +
    'peaked in was not all recorded. Ride the test again for a figure to set.'
  );
}

/** A way on from a test that made no estimate: always a link, never a start. */
export interface WayOn {
  readonly text: string;
  /**
   * Where it goes: a threshold test's Ride address, ridden from `from` when it
   * has one, or the Devices screen.
   */
  readonly to:
    | {
        readonly kind: 'test';
        readonly test: ThresholdTestKind;
        readonly from?: Watts | undefined;
      }
    | { readonly kind: 'devices' };
}

/**
 * The ways on from a test that made no estimate. `from` is the starting point
 * it was ridden from, when it was ridden from one: the test is offered again
 * from it, or — for a ramp that ended in its first minutes — from
 * `lowerStartingPoint` of it, or of the threshold it was ridden against.
 */
export function waysOn(offer: TestRideEstimate): readonly WayOn[] {
  const estimate = offer.estimate;
  if (estimate.kind !== 'refused') return [];
  const from = offer.against?.by === 'starting-point' ? watts(offer.against.watts) : undefined;
  const again = (text: string): WayOn => ({ text, to: { kind: 'test', test: offer.test, from } });
  switch (estimate.why) {
    case 'effort-not-reached':
      return [again('Ride it again when you are ready')];
    case 'effort-too-short': {
      if (offer.test === 'twenty-minute') {
        return [
          {
            text: 'Try the ramp test next time: it needs no pacing',
            to: { kind: 'test', test: 'ramp' },
          },
          again('Ride the 20-minute test again another day'),
        ];
      }
      const against = offer.against === undefined ? undefined : watts(offer.against.watts);
      const lower = against === undefined ? undefined : lowerStartingPoint(against);
      return lower === undefined || against === undefined || lower >= against
        ? [again('Ride it again when you are ready')]
        : [
            {
              text: 'Ride it again from a lower starting point',
              to: { kind: 'test', test: 'ramp', from: lower },
            },
          ];
    }
    case 'power-dropout':
      // D3: only a sensor that went quiet, with nothing salvaged, sends the
      // rider to the sensor. The app's own pause never does.
      return offer.gap === 'sensor-quiet' && estimate.salvage === undefined
        ? [again('Check the sensor’s battery and connection, then ride it again')]
        : [again(RIDE_AGAIN_TEXT)];
    case 'no-power':
      return [{ text: 'Check your power sensor on the Devices screen', to: { kind: 'devices' } }];
  }
}
