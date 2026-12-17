// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import { THRESHOLD_TEST_RULES } from '../../analysis/threshold-estimate';
import { revolutionsPerMinute, seconds, watts, type Watts } from '../../quantities';
import { WorkoutError } from '../errors';
import { createWorkoutPlayer } from '../player';
import { tailorWorkout, type TemplateBlock } from '../template';
import { expandWorkout } from '../timeline';
import { MAXIMUM_SHARE } from '../workout';

import {
  RAMP_MAXIMUM_SHARE,
  RAMP_START_SHARE,
  RAMP_STEP_SECONDS,
  RAMP_STEP_SHARE,
  RAMP_TEST,
  rampInWatts,
  THRESHOLD_TESTS,
  TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT,
  TWENTY_MINUTE_TEST,
  TWENTY_MINUTE_TEST_SELF_PACED,
  twentyMinuteTest,
  type ThresholdTest,
} from './test';

/** The `invalid-choice` refusal a tailoring throws, or a failure. */
function refusedChoice(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(WorkoutError);
    expect((error as WorkoutError).code).toBe('invalid-choice');
    return (error as WorkoutError).message;
  }
  throw new Error('expected the choice to be refused');
}

const steps = (): readonly TemplateBlock[] => RAMP_TEST.template.mainSet.blocks;

const stepShare = (block: TemplateBlock | undefined): number => {
  if (block?.kind !== 'steady') {
    throw new Error('every ramp step is a steady block');
  }
  return block.target;
};

describe('the threshold tests', () => {
  it('are both tests, ridden exactly as written', () => {
    expect(THRESHOLD_TESTS.map((test) => test.kind)).toEqual(['ramp', 'twenty-minute']);
    for (const test of THRESHOLD_TESTS) {
      expect(test.template.category).toBe('test');
      expect(test.template.mainSet.scaling).toBe('fixed');
      // As written, the tailored workout is the template's blocks in order.
      const workout = tailorWorkout(test.template, {});
      expect(workout.blocks).toEqual([
        ...test.template.warmUp,
        ...test.template.mainSet.blocks,
        ...test.template.coolDown,
      ]);
      expect(workout.name).toBe(test.template.name);
    }
  });

  it('refuse a chosen length, an intensity and a repeat count', () => {
    for (const test of THRESHOLD_TESTS) {
      const template = test.template;
      expect(refusedChoice(() => tailorWorkout(template, { targetMinutes: 30 }))).toBe(
        `"${template.name}" is ridden as written, so its length cannot be chosen.`,
      );
      expect(refusedChoice(() => tailorWorkout(template, { intensityPercent: -5 }))).toContain(
        'is ridden at the intensity it is written at',
      );
      expect(refusedChoice(() => tailorWorkout(template, { repeats: 3 }))).toBe(
        'this workout has no repeat count to choose.',
      );
    }
  });

  it('hold the effort each estimate rule needs', () => {
    for (const test of THRESHOLD_TESTS) {
      const timeline = expandWorkout(tailorWorkout(test.template, {}));
      const first = test.template.warmUp.length;
      const effort = timeline.segments.filter(
        (segment) =>
          segment.block >= first && segment.block < first + test.template.mainSet.blocks.length,
      );
      const seconds = effort.reduce(
        (total, segment) => total + segment.endsAt - segment.startsAt,
        0,
      );
      expect(seconds).toBeGreaterThanOrEqual(THRESHOLD_TEST_RULES[test.kind].minimumSeconds);
    }
  });
});

describe('the ramp test', () => {
  it('rises in one-minute steps of 6 % of threshold from its first', () => {
    const shares = steps().map(stepShare);
    expect(shares[0]).toBe(RAMP_START_SHARE);
    for (const [index, block] of steps().entries()) {
      expect(block).toMatchObject({ kind: 'steady', seconds: RAMP_STEP_SECONDS });
      if (index > 0) {
        expect(stepShare(block) - stepShare(steps()[index - 1])).toBeCloseTo(RAMP_STEP_SHARE, 10);
      }
    }
  });

  it('caps its steps at the declared maximum, and stops at the last one under it', () => {
    const shares = steps().map(stepShare);
    const top = Math.max(...shares);
    expect(top).toBeLessThanOrEqual(RAMP_MAXIMUM_SHARE);
    // The cap is reached, not merely respected: one more step would pass it.
    expect(top + RAMP_STEP_SHARE).toBeGreaterThan(RAMP_MAXIMUM_SHARE);
    expect(shares).toHaveLength(24);
    expect(shares.at(-1)).toBe(1.98);
    expect(RAMP_MAXIMUM_SHARE).toBeLessThan(MAXIMUM_SHARE);
    // No target anywhere in the test, warm-up and cool-down included, is above it.
    const timeline = expandWorkout(tailorWorkout(RAMP_TEST.template, {}));
    for (const segment of timeline.segments) {
      expect(segment.from ?? 0).toBeLessThanOrEqual(RAMP_MAXIMUM_SHARE);
      expect(segment.to ?? 0).toBeLessThanOrEqual(RAMP_MAXIMUM_SHARE);
    }
  });

  it('warms up to where its first step begins, and cools down with no target', () => {
    const warmUp = RAMP_TEST.template.warmUp.at(-1);
    expect(warmUp).toMatchObject({ kind: 'ramp', to: RAMP_START_SHARE });
    // The safety half of the end: whatever ends the ramp, what follows asks the
    // trainer for nothing (`test-player.ts`).
    expect(RAMP_TEST.template.coolDown.map((block) => block.kind)).toEqual(['free-ride']);
  });
});

describe('the 20-minute test', () => {
  it('rides its twenty minutes as one free-ride block, the trainer released', () => {
    expect(TWENTY_MINUTE_TEST.template.mainSet.blocks).toEqual([
      expect.objectContaining({ kind: 'free-ride', seconds: 1200 }),
    ]);
  });
});

/** Every block of a test, in the order it is ridden, as `kind seconds label`. */
const shape = (test: ThresholdTest): readonly string[] =>
  tailorWorkout(test.template, {}).blocks.map(
    (block) =>
      `${block.kind} ${String(block.kind === 'intervals' ? block.repeats * (block.hardSeconds + block.easySeconds) : block.seconds)} ${block.label ?? ''}`,
  );

describe('the 20-minute test, self-paced on the trainer — #3686', () => {
  it('puts five hard minutes and ten easy ones before the twenty, and cools down free', () => {
    expect(shape(TWENTY_MINUTE_TEST)).toEqual([
      'ramp 600 Warm-up',
      'intervals 360 Openers',
      'steady 300 Easy',
      'free-ride 300 Five minutes hard',
      'steady 600 Easy',
      'free-ride 1200 Twenty minutes, as hard as you can',
      'free-ride 600 Cool-down, at your own pace',
    ]);
    expect(TWENTY_MINUTE_TEST.template.warmUp[4]).toMatchObject({ kind: 'steady', target: 0.5 });
  });

  it('is 3 960 s, 66 minutes, in both variants', () => {
    for (const test of [TWENTY_MINUTE_TEST, TWENTY_MINUTE_TEST_SELF_PACED]) {
      expect(expandWorkout(tailorWorkout(test.template, {})).totalSeconds).toBe(3960);
    }
  });

  it('rides the openers as one free ride from a starting point, and nothing else differs', () => {
    expect(TWENTY_MINUTE_TEST_SELF_PACED.template.warmUp[1]).toEqual({
      kind: 'free-ride',
      seconds: 360,
      label: 'Three fast spins, at your own effort',
    });
    const [erg, selfPaced] = [TWENTY_MINUTE_TEST, TWENTY_MINUTE_TEST_SELF_PACED].map(shape);
    expect(selfPaced?.filter((_, index) => index !== 1)).toEqual(
      erg?.filter((_, index) => index !== 1),
    );
  });

  it('has the same number of warm-up, main-set and cool-down blocks in each variant', () => {
    const counts = (test: ThresholdTest): readonly number[] => [
      test.template.warmUp.length,
      test.template.mainSet.blocks.length,
      test.template.coolDown.length,
    ];
    expect(counts(TWENTY_MINUTE_TEST_SELF_PACED)).toEqual(counts(TWENTY_MINUTE_TEST));
    expect(counts(TWENTY_MINUTE_TEST)).toEqual([5, 1, 1]);
  });

  it('writes no ERG target above 0.65 in the self-paced variant, anywhere', () => {
    const timeline = expandWorkout(tailorWorkout(TWENTY_MINUTE_TEST_SELF_PACED.template, {}));
    for (const segment of timeline.segments) {
      expect(segment.from ?? 0).toBeLessThanOrEqual(TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT);
      expect(segment.to ?? 0).toBeLessThanOrEqual(TWENTY_MINUTE_HIGHEST_ERG_FROM_STARTING_POINT);
    }
    // The control: the ERG openers do ask more.
    const erg = expandWorkout(tailorWorkout(TWENTY_MINUTE_TEST.template, {}));
    expect(Math.max(...erg.segments.map((segment) => segment.from ?? 0))).toBe(1.05);
  });

  it('keeps one id and one kind, and TWENTY_MINUTE_TEST is the ERG-openers variant', () => {
    expect(TWENTY_MINUTE_TEST_SELF_PACED.template.id).toBe('twenty-minute-test');
    expect(TWENTY_MINUTE_TEST_SELF_PACED.kind).toBe('twenty-minute');
    expect(twentyMinuteTest({ openers: 'erg' })).toEqual(TWENTY_MINUTE_TEST);
    expect(TWENTY_MINUTE_TEST.template.summary).toBe(
      'A warm-up with five hard minutes in it, then twenty minutes as hard as you can hold them ' +
        'at your own pace; your threshold estimate is 95 % of that average.',
    );
  });
});

describe('the tests’ names and words', () => {
  // The banned-names list of spike 0038 §3.1 that bears on a test: the
  // load-metric marks as upper-case whole words, their long forms, and FTP as
  // a wording rule (ADR 0048 D-12 says "threshold power").
  const MARKS = /\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP|MPA)\b/;
  const LONG_MARKS =
    /normali[sz]ed power|training stress score|intensity factor|functional threshold|half monty/i;

  it('use none of the load-metric marks', () => {
    for (const test of THRESHOLD_TESTS) {
      const words = [
        test.template.name,
        test.template.summary,
        ...[
          ...test.template.warmUp,
          ...test.template.mainSet.blocks,
          ...test.template.coolDown,
        ].map((block) => block.label ?? ''),
      ];
      for (const text of words) {
        expect(text).not.toMatch(MARKS);
        expect(text).not.toMatch(LONG_MARKS);
      }
    }
  });

  it('call what they make a threshold estimate', () => {
    for (const test of THRESHOLD_TESTS) {
      expect(test.template.summary).toContain('threshold estimate');
    }
  });
});

/**
 * What the ordinary player asks the trainer for in each step of the ramp,
 * ridden against `against`: the target written in the middle of each minute.
 */
function rampTargetsFromThePlayer(against: Watts): readonly number[] {
  const timeline = expandWorkout(tailorWorkout(RAMP_TEST.template, {}));
  const player = createWorkoutPlayer({ timeline, thresholdPower: against });
  // The ramp's warm-up is one ramp block (`test.ts`): its steps start after it.
  const warmUp = timeline.segments.find((segment) => segment.block === 1)?.startsAt ?? 0;
  const targets: number[] = [];
  player.start(seconds(0));
  for (let at = 0; at < warmUp + steps().length * RAMP_STEP_SECONDS; at += 1) {
    // A rider turning steadily, so the stall rescue never eases a step.
    const cadence = [{ at: seconds(at), cadence: revolutionsPerMinute(90) }];
    const state = player.tick(seconds(at), { cadence });
    if (state.intent.kind === 'write-target') {
      player.acknowledge(state.intent.watts);
    }
    if (at >= warmUp && (at - warmUp) % RAMP_STEP_SECONDS === RAMP_STEP_SECONDS / 2) {
      targets.push(player.state().held ?? Number.NaN);
    }
  }
  return targets;
}

describe('the ramp in watts — #3681', () => {
  it('against 250 W: from 150 W, 15 W a step, every step exactly that, 24 steps to 495 W', () => {
    expect(rampInWatts(watts(250))).toEqual({
      startWatts: 150,
      topWatts: 495,
      steps: 24,
      stepWatts: 15,
      exact: true,
    });
  });

  it('against 237 W: from 142 W, 14 W a step, and not exactly that, so a sentence says "about"', () => {
    const ramp = rampInWatts(watts(237));
    expect(ramp.startWatts).toBe(142);
    expect(ramp.stepWatts).toBe(14);
    expect(ramp.exact).toBe(false);
  });

  it('reports what the player asks the trainer for, rounded the player’s way', () => {
    // 241 W: 0.6 × 241 is 144.6, which a floor and a round disagree on.
    for (const against of [237, 250, 199, 241, 263]) {
      const asked = rampTargetsFromThePlayer(watts(against));
      const ramp = rampInWatts(watts(against));
      expect(asked).toHaveLength(ramp.steps);
      expect(asked[0]).toBe(ramp.startWatts);
      expect(asked.at(-1)).toBe(ramp.topWatts);
      // Exact exactly when every written step is one stepWatts above the last.
      const differences = asked.slice(1).map((target, index) => target - (asked[index] ?? 0));
      expect(differences.every((each) => each === ramp.stepWatts)).toBe(ramp.exact);
      if (ramp.exact) {
        expect(asked).toEqual(asked.map((_, n) => ramp.startWatts + n * ramp.stepWatts));
      }
    }
  });
});
