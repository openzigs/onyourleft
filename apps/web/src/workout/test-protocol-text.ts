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
 * ## The trainer in the 20-minute test
 *
 * Since #3686 its effort is a free ride ridden as a flat road (#3619), and
 * the test is not offered on a trainer that cannot be released into one, so
 * both its sentences say the trainer holds no target. Before, it held its
 * lowest target there (#441), and the clause would have been false.
 */

import { rampInWatts, type ThresholdTestKind, type Watts } from '@onyourleft/domain';

/** Where in a test a rider is: before it starts, or in one of its three parts. */
export type TestStage = 'before' | 'warm-up' | 'effort' | 'cool-down';

/** The part of a test the rider is in while it is ridden. */
export type RiddenTestStage = Exclude<TestStage, 'before'>;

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
  const end = "Ride until you can't hold it, then press Stop the test.";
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
      return '20 minutes, your pace: as hard as you can hold to the end. The trainer holds no target.';
    default:
      return (
        '20-minute test: after the warm-up, ride 20 minutes as hard as you can hold for all of ' +
        'them. You set the pace: the trainer holds no target.'
      );
  }
}

/**
 * Said where the 20-minute test's *Ride* would be on a trainer that cannot be
 * released into a free ride — #3686. ⚠️ DRAFT wording for the owner. Kept
 * visible: it says why the control is not there.
 */
export const TWENTY_MINUTE_NEEDS_FREE_RIDE =
  'The 20-minute test needs the trainer to hold no target during the effort, and this trainer ' +
  'cannot be asked to do that.';

/** The link after {@link TWENTY_MINUTE_NEEDS_FREE_RIDE}, to the ramp test. ⚠️ DRAFT wording. */
export const RIDE_THE_RAMP_INSTEAD = 'Ride the ramp test instead';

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

/**
 * The one control a threshold test has on the Ride screen, in *End workout*'s
 * place — #3677: its label, the line under it, and what it does.
 *
 * - `'end'` is *End workout* as it always was: in the warm-up nothing has been
 *   measured, and in the cool-down the test is over.
 * - `'finish-effort'` ends the effort where the rider is
 *   (`RideController.finishTestEffort`): the trainer is released and the
 *   cool-down starts, and what was ridden of the effort is what is estimated.
 */
export interface TestControl {
  readonly label: string;
  /** The line under it, which is its description; `undefined` for none. */
  readonly line: string | undefined;
  readonly does: 'end' | 'finish-effort';
}

/** The label the control has until the test is over. */
export const STOP_THE_TEST = 'Stop the test';

/** {@link TestControl} for `test` at `stage`. */
export function testControl(test: ThresholdTestKind, stage: RiddenTestStage): TestControl {
  switch (stage) {
    case 'warm-up':
      return {
        label: STOP_THE_TEST,
        line: 'Stopping in the warm-up makes no estimate.',
        does: 'end',
      };
    case 'effort':
      return {
        label: STOP_THE_TEST,
        line:
          test === 'ramp'
            ? 'Press when you cannot hold the target. A ramp ends when you stop, so your result counts.'
            : 'Stopping before the twenty minutes are up makes no estimate. That is fine.',
        does: 'finish-effort',
      };
    case 'cool-down':
      return { label: 'End the cool-down', line: undefined, does: 'end' };
  }
}

/**
 * The line above a threshold test's *Ride* when it is ridden from a starting
 * point — #3682 (DRAFT wording): the number, that the rider chose it, what it
 * sizes, and that it is not saved as their threshold.
 */
export function startingPointSentence(test: ThresholdTestKind, from: Watts): string {
  const sizes = test === 'ramp' ? 'the warm-up and the steps' : 'the warm-up and the openers';
  return (
    `This test will be ridden from a starting point of ${String(from)} W, which you chose. ` +
    `It sizes ${sizes}. It is not saved as your threshold.`
  );
}
