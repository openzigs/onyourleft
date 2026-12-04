// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a threshold test asks of the rider, in one sentence with the real
 * watts — #3681, under the epic #3675. The owner, 2026-12-03: *"during a
 * test, the screen says what the protocol asks of the rider, for example
 * 'Ramp: +X W each minute, ride until you can't hold it'."*
 *
 * Shown on the Ride screen while a test is ridden (`ride/WorkoutPanel.tsx`)
 * and on the test's preview before it (`views/TailorBuiltIn.tsx`). Nothing
 * else: a workout that is not a test says nothing new.
 *
 * ## The watts are the trainer's
 *
 * The ramp's numbers come from `@onyourleft/domain` §`rampInWatts`, which
 * reads the ramp's own blocks and rounds them the player's way. Each step is
 * rounded on its own, so against 237 W the steps are 142, 156, 171, 185 …:
 * 14 or 15 W apart. A sentence that says "+14 W" says "about" unless every
 * step is the same.
 *
 * ## What the sentences do not say yet
 *
 * - **No *Stop the test*.** That control is #3677's. Until it lands, the
 *   control that ends a test is *End workout*, so that is what the ramp's
 *   sentence names.
 * - **Nothing about the trainer in the 20-minute test.** Until #3686 makes
 *   its effort a true free ride, the trainer holds its lowest target in it
 *   (#441), so a clause saying "the trainer holds no target" would be false.
 *   #3686 adds it.
 */

import {
  rampInWatts,
  type ThresholdTest,
  type ThresholdTestKind,
  type Watts,
} from '@onyourleft/domain';

/** Where in a test a rider is: before it starts, or in one of its three parts. */
export type TestStage = 'before' | 'warm-up' | 'effort' | 'cool-down';

/** The part of a test a block is in, counting the template's blocks as the estimate does. */
export type RiddenTestStage = Exclude<TestStage, 'before'>;

/**
 * The stage the block at `block` is in, of a plan `planBlocks` blocks long:
 * the cool-down's blocks are counted **back from the end of the plan**, as
 * `workouts/threshold-test-result.ts` §`estimateFromRide` counts them, and the
 * warm-up's forward from its start; every block between is the effort.
 *
 * ⚠️ From the end, not from the template: a plan can be shorter than its
 * template. A re-plan's `end-main-set` (`replan.ts` §`applyMove`) keeps the
 * blocks up to the one being ridden and the cool-down, so counted forward
 * the cool-down's index falls inside the main set, and a ramp's free-ride
 * cool-down would be told to ride +15 W each minute.
 */
export function testStageOfBlock(
  test: ThresholdTest,
  block: number,
  planBlocks: number,
): RiddenTestStage {
  const { template } = test;
  if (block >= planBlocks - template.coolDown.length) {
    return 'cool-down';
  }
  return block < template.warmUp.length ? 'warm-up' : 'effort';
}

/** The ramp's step in words: "15 W", or "about 14 W" when the steps are not all the same. */
function rampStep(against: Watts): {
  readonly about: boolean;
  readonly step: string;
  readonly start: string;
} {
  const ramp = rampInWatts(against);
  return {
    about: !ramp.exact,
    step: `${String(ramp.stepWatts)} W`,
    start: `${String(ramp.startWatts)} W`,
  };
}

function rampSentence(stage: TestStage, against: Watts | undefined): string {
  if (stage === 'cool-down') {
    return 'The ramp is over. Spin easy.';
  }
  if (stage === 'effort') {
    if (against === undefined) {
      return "Ramp: the target goes up each minute. Ride until you can't hold it.";
    }
    const { about, step } = rampStep(against);
    return `Ramp: ${about ? 'about ' : ''}+${step} each minute. Ride until you can't hold it.`;
  }
  const end = "Ride until you can't hold it, then press End workout.";
  if (against === undefined) {
    return `Ramp test: after the warm-up the target goes up a little each minute. ${end}`;
  }
  const { about, step, start } = rampStep(against);
  return (
    `Ramp test: after the warm-up the target goes up by ${about ? 'about ' : ''}${step} ` +
    `each minute, from ${start}. ${end}`
  );
}

function twentyMinuteSentence(stage: TestStage): string {
  switch (stage) {
    case 'cool-down':
      return 'The 20 minutes are over. Spin easy.';
    case 'effort':
      return '20 minutes, your pace: as hard as you can hold to the end.';
    default:
      return (
        '20-minute test: after the warm-up, ride 20 minutes as hard as you can hold for all of ' +
        'them. You set the pace.'
      );
  }
}

/**
 * The one sentence for `test` at `stage`, with the watts it is ridden
 * against. `against` is `undefined` on a preview for a rider with no
 * threshold, and the ramp's sentence then gives the rule without watts.
 */
export function protocolSentence(
  test: ThresholdTestKind,
  stage: TestStage,
  against: Watts | undefined,
): string {
  return test === 'ramp' ? rampSentence(stage, against) : twentyMinuteSentence(stage);
}
