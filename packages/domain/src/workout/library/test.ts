// SPDX-License-Identifier: Apache-2.0

/**
 * The two threshold tests, as built-in templates — #2303, under the library
 * epic #2295.
 *
 * Every library workout is written as shares of the rider's threshold, and
 * until these there was no way in the app to find one. The protocols are
 * published training facts (spike 0038 §1: *"A published test protocol (a
 * ramp in one-minute steps; a 20-minute test) and its arithmetic"*); the
 * names and the words are our own.
 *
 * - {@link RAMP_TEST}: a warm-up, then one-minute steps rising by
 *   {@link RAMP_STEP_SHARE} of threshold until the rider cannot hold the
 *   target. `analysis/threshold-estimate.ts` takes 0.75 of the best minute.
 * - {@link TWENTY_MINUTE_TEST}: a warm-up with openers and five hard
 *   minutes, then twenty minutes ridden as a **free-ride block** — rider-paced,
 *   the trainer holding no target (a flat road, #3619) — and 0.95 of its
 *   average (#3686). {@link twentyMinuteTest} makes its two variants.
 *
 * Both are `scaling: 'fixed'` and offer no intensity offset, so
 * `tailorWorkout` refuses a length, a repeat count and an intensity for them:
 * a test ridden shorter or easier is not the test its arithmetic assumes.
 *
 * ## ⚠️ A ramp test ends in a stall by design
 *
 * A ramp in ERG finishes when the rider can no longer turn the pedals against
 * the target — the spiral of death in its purest form. Two things here keep
 * that end a release of the trainer rather than the stall rescue racing a
 * target that keeps rising:
 *
 * 1. **The ramp is capped**: its steps stop at {@link RAMP_MAXIMUM_SHARE} of
 *    threshold, so a rider who never fails rides into the cool-down, not
 *    towards `MAXIMUM_SHARE`.
 * 2. **Its cool-down is a free ride**, and `test-player.ts` ends the ramp on
 *    the first stall-rescue verdict or the rider's *I'm done*. Ending it puts
 *    the rider in that free ride at once, which the player answers with
 *    `release` — the existing release path, and no new writer.
 */

import type { ThresholdTestKind } from '../../analysis/threshold-estimate';
import { seconds, watts, type Watts } from '../../quantities';
import { targetWattsOf } from '../player';
import type { FixedMainSet, WorkoutTemplate } from '../template';
import { thresholdShare, type WorkoutBlock } from '../workout';

/** A threshold test: the template it is ridden as, and the rule its estimate uses. */
export interface ThresholdTest {
  readonly kind: ThresholdTestKind;
  /** The main set is the test's effort, ridden exactly as written. */
  readonly template: WorkoutTemplate & { readonly mainSet: FixedMainSet };
}

/** The ramp's first step, as a share of threshold. */
export const RAMP_START_SHARE = 0.6;

/**
 * How much each step adds, as a share of threshold: 6 %, the common step the
 * epic's survey found (#2295). Some apps use a fixed 10 or 20 W instead; a
 * share keeps the test the same shape for every rider, as every other target
 * in a workout is.
 */
export const RAMP_STEP_SHARE = 0.06;

/** How long each step lasts, in seconds: one minute. */
export const RAMP_STEP_SECONDS = 60;

/**
 * The highest step the ramp has, as a share of threshold: 2.0.
 *
 * ⚠️ **The declared maximum, and a safety bound rather than a training one.**
 * A rider who reaches it has a threshold well above the one the test was
 * ridden against; the ramp ends there and the cool-down releases the trainer.
 * Without it, a ramp written to run "until you fail" would be written to run
 * towards `MAXIMUM_SHARE`.
 */
export const RAMP_MAXIMUM_SHARE = 2;

/**
 * The ramp's steps: from {@link RAMP_START_SHARE}, up by
 * {@link RAMP_STEP_SHARE}, and none above {@link RAMP_MAXIMUM_SHARE}.
 */
function rampSteps(): readonly WorkoutBlock[] {
  const steps: WorkoutBlock[] = [];
  for (let step = 0; ; step += 1) {
    // In hundredths, so the 24th step is 1.98 and not 1.9800000000000002.
    const share = Math.round((RAMP_START_SHARE + step * RAMP_STEP_SHARE) * 100) / 100;
    if (share > RAMP_MAXIMUM_SHARE) {
      return steps;
    }
    steps.push({
      kind: 'steady',
      seconds: seconds(RAMP_STEP_SECONDS),
      target: thresholdShare(share),
      label: `Step ${String(step + 1)}`,
    });
  }
}

/** The ramp test. */
export const RAMP_TEST: ThresholdTest = {
  kind: 'ramp',
  template: {
    id: 'ramp-test',
    name: 'Ramp test',
    summary:
      'One-minute steps that rise until you cannot hold the target; your threshold estimate ' +
      'is three quarters of your best minute.',
    category: 'test',
    warmUp: [
      {
        kind: 'ramp',
        seconds: seconds(480),
        from: thresholdShare(0.45),
        to: thresholdShare(RAMP_START_SHARE),
        label: 'Warm-up',
      },
    ],
    mainSet: { scaling: 'fixed', blocks: rampSteps() },
    // A free ride, and that is the safety half of the design (see the module
    // note): whatever ends the ramp, what follows asks the trainer for nothing.
    coolDown: [{ kind: 'free-ride', seconds: seconds(600), label: 'Cool-down, at your own pace' }],
    parameters: { intensityPercent: { minimum: 0, maximum: 0 } },
  },
};

/**
 * How the 20-minute test's openers are ridden — #3686.
 *
 * - `'erg'`: three one-minute efforts at 1.05 of threshold, each followed by
 *   a minute at 0.50, held by the trainer. Ridden against the rider's OWN
 *   threshold only.
 * - `'self-paced'`: the same six minutes as one free ride, "three fast spins,
 *   at your own effort". Ridden from a STARTING POINT: an ERG target at 1.05 of
 *   a guess can be far above what the rider can do, so no ERG block above
 *   {@link TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT} is written from one.
 *
 * Both are ONE block of the warm-up, so every variant has the same number of
 * warm-up, main-set and cool-down blocks: the estimate finds the effort by
 * counting blocks back from the end (`threshold-test-result.ts`
 * §`estimateFromRide`), and the test player by counting them forward.
 */
export type TwentyMinuteOpeners = 'erg' | 'self-paced';

/** The highest ERG target, as a share, the self-paced variant writes: its warm-up's top. */
export const TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT = 0.65;

/** The openers as one block, by {@link TwentyMinuteOpeners}. */
function twentyMinuteOpeners(openers: TwentyMinuteOpeners): WorkoutBlock {
  return openers === 'erg'
    ? {
        kind: 'intervals',
        repeats: 3,
        hardSeconds: seconds(60),
        hardTarget: thresholdShare(1.05),
        easySeconds: seconds(60),
        easyTarget: thresholdShare(0.5),
        label: 'Openers',
      }
    : { kind: 'free-ride', seconds: seconds(360), label: 'Three fast spins, at your own effort' };
}

/**
 * The twenty-minute test, its openers ridden as `openers` says — #3686.
 *
 * The published protocol (#3675's research, sources 4 and 6): a warm-up with
 * five hard minutes in it, then twenty minutes at the rider's own pace, and
 * 0.95 of that average. Without the five hard minutes 0.95 reads high.
 *
 * ⚠️ **Every effort is a free ride**: the five hard minutes, the twenty and
 * the cool-down. In ERG the trainer holds the number set before the test, so
 * the result would be that number. A free ride is ridden as a flat road where
 * the trainer takes simulation parameters (#3619), and the 20-minute test is
 * not offered on a trainer that does not (`ride/WorkoutPanel.tsx`).
 */
export function twentyMinuteTest(options: {
  readonly openers: TwentyMinuteOpeners;
}): ThresholdTest {
  return {
    kind: 'twenty-minute',
    template: {
      id: 'twenty-minute-test',
      name: '20-minute test',
      summary:
        'A warm-up with five hard minutes in it, then twenty minutes as hard as you can hold ' +
        'them at your own pace; your threshold estimate is 95 % of that average.',
      category: 'test',
      warmUp: [
        {
          kind: 'ramp',
          seconds: seconds(600),
          from: thresholdShare(0.45),
          to: thresholdShare(0.65),
          label: 'Warm-up',
        },
        twentyMinuteOpeners(options.openers),
        { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Easy' },
        { kind: 'free-ride', seconds: seconds(300), label: 'Five minutes hard' },
        { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.5), label: 'Easy' },
      ],
      mainSet: {
        scaling: 'fixed',
        blocks: [
          {
            kind: 'free-ride',
            seconds: seconds(1200),
            label: 'Twenty minutes, as hard as you can',
          },
        ],
      },
      // Owner decision D1 (#3833): a free ride, as the ramp's. However the
      // effort ends, the trainer is released at once and nothing after it
      // asks the trainer for a target.
      coolDown: [
        { kind: 'free-ride', seconds: seconds(600), label: 'Cool-down, at your own pace' },
      ],
      parameters: { intensityPercent: { minimum: 0, maximum: 0 } },
    },
  };
}

/** The twenty-minute test, ridden against the rider's own threshold: its openers in ERG. */
export const TWENTY_MINUTE_TEST: ThresholdTest = twentyMinuteTest({ openers: 'erg' });

/**
 * The twenty-minute test ridden from a starting point — #3686: its openers
 * self-paced, so nothing above {@link TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT}
 * of a guessed number is written. Same id as {@link TWENTY_MINUTE_TEST}: it is
 * the same test, and its estimate is worked out the same way.
 */
export const TWENTY_MINUTE_TEST_SELF_PACED: ThresholdTest = twentyMinuteTest({
  openers: 'self-paced',
});

/**
 * The ramp in watts, for a rider ridden against `against` — #3681: what a
 * sentence may say about the steps, read from {@link RAMP_TEST}'s own blocks
 * and rounded by the player's own {@link targetWattsOf}, so the sentence and
 * the trainer cannot disagree.
 */
export interface RampInWatts {
  /** The first step's target. */
  readonly startWatts: Watts;
  /** The last step's target. */
  readonly topWatts: Watts;
  /** How many one-minute steps are written. */
  readonly steps: number;
  /** {@link RAMP_STEP_SHARE} of `against`, to a whole watt. */
  readonly stepWatts: number;
  /**
   * Whether every step is exactly {@link stepWatts} above the one before.
   * Each target is rounded on its own, so against 237 W the steps are 142,
   * 156, 171, 185 …: 14 or 15 W apart, and a sentence must say "about".
   */
  readonly exact: boolean;
}

/** {@link RampInWatts} for a ramp ridden against `against` watts. */
export function rampInWatts(against: Watts): RampInWatts {
  // Every step is a steady block (`rampSteps`), so this is every step.
  const targets = RAMP_TEST.template.mainSet.blocks.flatMap((block) =>
    block.kind === 'steady' ? [targetWattsOf(against, block.target)] : [],
  );
  const stepWatts = targetWattsOf(against, RAMP_STEP_SHARE);
  return {
    startWatts: targets[0] ?? watts(0),
    topWatts: targets.at(-1) ?? watts(0),
    steps: targets.length,
    stepWatts,
    exact: targets.every(
      (target, index) => index === 0 || target - (targets[index - 1] ?? target) === stepWatts,
    ),
  };
}

/** Both tests, the ramp first. */
export const THRESHOLD_TESTS: readonly ThresholdTest[] = [RAMP_TEST, TWENTY_MINUTE_TEST];
