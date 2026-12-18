// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  estimateThreshold,
  lowerStartingPoint,
  RAMP_TEST,
  seconds,
  THRESHOLD_TEST_RULES,
  thresholdShare,
  TWENTY_MINUTE_TEST,
  TWENTY_MINUTE_TEST_SELF_PACED,
  unixSeconds,
  watts,
  type RefusalWhy,
  type WorkoutBlock,
} from '@onyourleft/domain';
import {
  GAP_PATTERN_COOL_DOWN_SECONDS,
  GAP_PATTERN_EFFORT_ENDS_AT,
  GAP_PATTERN_EFFORT_STARTS_AT,
  GAP_PATTERN_LAST_STEP_SECONDS,
  GAP_PATTERN_LEAD_IN_SECONDS,
  GAP_PATTERN_WARM_UP_SECONDS,
  GAP_PATTERN_WHOLE_STEPS,
  rampGapPattern,
  rampMissingInLastMinute,
} from '@onyourleft/domain/threshold-testing';
import type { WorkoutBlockFact } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../privacy/no-medical-wording';
import {
  APP_PAUSE_MARGIN_SECONDS,
  AT_LEAST_NEXT_TEXT,
  CAVEAT_TEXT,
  changesText,
  estimateFromRide,
  NO_ESTIMATE_HEADING,
  noEstimateText,
  rangeText,
  readingWords,
  RETEST_TEXT,
  RIDE_AGAIN_TEXT,
  salvageText,
  staysText,
  suggestionText,
  thresholdTestOf,
  thresholdTestRidden,
  waysOn,
  workedOutText,
  type AppPause,
  type TestRideEstimate,
} from './threshold-test-result';

const START = 1_800_000_000;

/** A block ridden from `from` seconds into the ride, for `length` seconds. */
function ridden(block: WorkoutBlock, from: number, length: number): WorkoutBlockFact {
  return {
    outcome: 'ridden',
    block,
    startedAt: unixSeconds(START + from),
    elapsedTime: seconds(length),
    movingTime: seconds(length),
  };
}

/**
 * The ramp test's blocks as a ride saves them: the warm-up, then `steps`
 * steps ridden one after another, the rest skipped, and the cool-down ridden
 * for `coolDown` seconds.
 */
function rampRide(steps: number, coolDown = 60): WorkoutBlockFact[] {
  const warmUp = RAMP_TEST.template.warmUp[0] as WorkoutBlock;
  const facts: WorkoutBlockFact[] = [ridden(warmUp, 0, 480)];
  RAMP_TEST.template.mainSet.blocks.forEach((block, index) => {
    facts.push(
      index < steps
        ? ridden(block as WorkoutBlock, 480 + index * 60, 60)
        : { outcome: 'skipped', block: block as WorkoutBlock },
    );
  });
  const cool = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
  facts.push(ridden(cool, 480 + steps * 60, coolDown));
  return facts;
}

/** Power at 1 Hz: `watts` for each second of each span, in order. */
function power(...spans: readonly (readonly [seconds: number, watts: number])[]): number[] {
  return spans.flatMap(([length, value]) => Array.from({ length }, () => value));
}

describe('which workouts are threshold tests — #2307', () => {
  it('knows the two tests by their built-in ids, and nothing else', () => {
    expect(thresholdTestOf('built-in:ramp-test')).toBe(RAMP_TEST);
    expect(thresholdTestOf('built-in:twenty-minute-test')).toBe(TWENTY_MINUTE_TEST);
    expect(thresholdTestOf('built-in:sweet-spot-3x12')).toBeUndefined();
    expect(thresholdTestOf('workout-4f1c')).toBeUndefined();
  });
});

describe('the test as it is ridden — #3686', () => {
  it('is the 20-minute test’s self-paced variant from a starting point, and the test otherwise', () => {
    expect(thresholdTestRidden('built-in:twenty-minute-test', 'starting-point')).toBe(
      TWENTY_MINUTE_TEST_SELF_PACED,
    );
    expect(thresholdTestRidden('built-in:twenty-minute-test', 'own')).toBe(TWENTY_MINUTE_TEST);
    expect(thresholdTestRidden('built-in:ramp-test', 'starting-point')).toBe(RAMP_TEST);
    expect(thresholdTestRidden('built-in:sweet-spot-3x12', 'starting-point')).toBeUndefined();
  });
});

describe('the estimate from a ride — #2307', () => {
  it('takes a ramp test’s effort from its steps alone, as the domain estimates it', () => {
    // Warm-up at 150 W, ten steps at 200…290 W, then a 600 W cool-down sprint.
    const series = power(
      [480, 150],
      ...Array.from({ length: 10 }, (_, step) => [60, 200 + step * 10] as const),
      [60, 600],
    );
    const result = estimateFromRide(RAMP_TEST, {
      blocks: rampRide(10),
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: series.map((value) => watts(value)),
    });
    // 0.75 × the best minute of the steps, 290 W — never the 600 W sprint after them.
    expect(result).toEqual({
      test: 'ramp',
      estimate: estimateThreshold('ramp', {
        power: series.map((value) => watts(value)),
        effortStartsAt: 480,
        effortEndsAt: 1080,
      }),
    });
    expect(result.estimate.kind === 'estimate' && result.estimate.thresholdPower).toBe(218);
  });

  it('finds the test after a workout ridden before it on the same ride', () => {
    const before: WorkoutBlockFact = ridden(
      { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
      0,
      300,
    );
    const shifted = rampRide(5).map((fact) =>
      fact.outcome === 'skipped' ? fact : { ...fact, startedAt: unixSeconds(fact.startedAt + 300) },
    );
    const series = power([300, 100], [480, 150], [300, 250], [60, 100]);
    const result = estimateFromRide(RAMP_TEST, {
      blocks: [before, ...shifted],
      firstBlock: 1,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: series.map((value) => watts(value)),
    });
    expect(result.estimate.kind === 'estimate' && result.estimate.thresholdPower).toBe(188);
  });

  it('finds the effort when the test was begun before the recording and its first blocks have no row', () => {
    // A 20-minute test recorded from its openers: no row for the 10-minute
    // warm-up. Rows are openers, easy, the twenty minutes, the cool-down.
    const [, openers, easy] = TWENTY_MINUTE_TEST.template.warmUp;
    const [effort] = TWENTY_MINUTE_TEST.template.mainSet.blocks as readonly WorkoutBlock[];
    const [cool] = TWENTY_MINUTE_TEST.template.coolDown;
    const rows = [
      ridden(openers as WorkoutBlock, 0, 360),
      ridden(easy as WorkoutBlock, 360, 300),
      ridden(effort as WorkoutBlock, 660, 1200),
      ridden(cool as WorkoutBlock, 1860, 600),
    ];
    const series = power([660, 100], [1200, 200], [600, 100]).map((value) => watts(value));
    const result = estimateFromRide(TWENTY_MINUTE_TEST, {
      blocks: rows,
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: series,
    });
    // 0.95 of 200 W — not a refusal for a window the cool-down was mistaken for.
    expect(result.estimate.kind === 'estimate' && result.estimate.thresholdPower).toBe(190);
  });

  it('starts a ramp recorded from its second step at that step, not one late', () => {
    // Rows from the second step: the warm-up row and the first
    // step have none.
    const steps = RAMP_TEST.template.mainSet.blocks as readonly WorkoutBlock[];
    const cool = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
    const rows: WorkoutBlockFact[] = [
      ...steps.slice(1).map((block, index) => ridden(block, index * 60, 60)),
      ridden(cool, (steps.length - 1) * 60, 60),
    ];
    // The best minute is the first row's, 300 W; one late, it would be missed.
    const series = power([60, 300], [540, 200], [60, 100]).map((value) => watts(value));
    const result = estimateFromRide(RAMP_TEST, {
      blocks: rows,
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: series,
    });
    // Every step from the second has a row ridden to its end, so the ramp
    // reached its top (#3679): the same number, said as "at least".
    expect(result.estimate).toEqual(
      estimateThreshold('ramp', {
        power: series,
        effortStartsAt: 0,
        effortEndsAt: 600,
        reachedTop: true,
      }),
    );
    expect(result.estimate.kind === 'at-least' && result.estimate.thresholdPower).toBe(225);
  });

  it('is not at-least when the rider stopped inside the last step — #3679', () => {
    // Every step ridden, the last for 30 of its 60 seconds, and the cool-down
    // never came up: the top was reached but not ridden to its end.
    const warmUp = RAMP_TEST.template.warmUp[0] as WorkoutBlock;
    const steps = RAMP_TEST.template.mainSet.blocks as readonly WorkoutBlock[];
    const cool = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
    const last = steps.length - 1;
    const rows: WorkoutBlockFact[] = [
      ridden(warmUp, 0, 480),
      ...steps.map((block, index): WorkoutBlockFact =>
        index < last
          ? ridden(block, 480 + index * 60, 60)
          : {
              outcome: 'cut-short',
              block,
              startedAt: unixSeconds(START + 480 + index * 60),
              elapsedTime: seconds(30),
              movingTime: seconds(30),
            },
      ),
      { outcome: 'skipped', block: cool },
    ];
    const result = estimateFromRide(RAMP_TEST, {
      blocks: rows,
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: power([480, 100], [last * 60 + 30, 200]).map((value) => watts(value)),
    });
    expect(result.estimate.kind).toBe('estimate');
  });

  it('is not at-least when the last step spans its length in wall time but was paused — #3679', () => {
    // 30 s ridden, then a pause before End workout: the row spans 75 s of
    // wall time, yet only 30 s were moving.
    const warmUp = RAMP_TEST.template.warmUp[0] as WorkoutBlock;
    const steps = RAMP_TEST.template.mainSet.blocks as readonly WorkoutBlock[];
    const cool = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
    const last = steps.length - 1;
    const rows: WorkoutBlockFact[] = [
      ridden(warmUp, 0, 480),
      ...steps.map((block, index): WorkoutBlockFact =>
        index < last
          ? ridden(block, 480 + index * 60, 60)
          : {
              outcome: 'cut-short',
              block,
              startedAt: unixSeconds(START + 480 + index * 60),
              elapsedTime: seconds(75),
              movingTime: seconds(30),
            },
      ),
      { outcome: 'skipped', block: cool },
    ];
    const result = estimateFromRide(RAMP_TEST, {
      blocks: rows,
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: power([480, 100], [last * 60 + 30, 200]).map((value) => watts(value)),
    });
    expect(result.estimate.kind).toBe('estimate');
  });

  it('refuses a ramp given up in its first steps, with the domain’s reason and no number', () => {
    const result = estimateFromRide(RAMP_TEST, {
      blocks: rampRide(2),
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: power([480, 150], [120, 250], [60, 100]).map((value) => watts(value)),
    });
    expect(result.estimate.kind).toBe('refused');
  });

  describe('the ramp refused on 2026-12-06: its saved blocks give the right bounds — #3831', () => {
    // The refused ride's block shape, with the synthetic power of
    // `@onyourleft/domain/threshold-testing`: a lead-in, the warm-up, fifteen
    // steps ridden whole, the sixteenth cut short where the rider stopped, the
    // rest skipped and the cool-down cut short, every mark off the whole second.
    const warmUp = RAMP_TEST.template.warmUp[0] as WorkoutBlock;
    const steps = RAMP_TEST.template.mainSet.blocks as readonly WorkoutBlock[];
    const cool = RAMP_TEST.template.coolDown[0] as WorkoutBlock;
    const cutShort = (block: WorkoutBlock, from: number, length: number): WorkoutBlockFact => ({
      outcome: 'cut-short',
      block,
      startedAt: unixSeconds(START + from),
      elapsedTime: seconds(length),
      movingTime: seconds(length),
    });
    const rows: WorkoutBlockFact[] = [
      ridden(warmUp, GAP_PATTERN_LEAD_IN_SECONDS, GAP_PATTERN_WARM_UP_SECONDS),
      ...steps.map((block, index): WorkoutBlockFact => {
        const from = GAP_PATTERN_EFFORT_STARTS_AT + index * 60;
        if (index < GAP_PATTERN_WHOLE_STEPS) return ridden(block, from, 60);
        if (index === GAP_PATTERN_WHOLE_STEPS) {
          return cutShort(block, from, GAP_PATTERN_LAST_STEP_SECONDS);
        }
        return { outcome: 'skipped', block };
      }),
      cutShort(cool, GAP_PATTERN_EFFORT_ENDS_AT, GAP_PATTERN_COOL_DOWN_SECONDS),
    ];
    const fromRide = (gaps: boolean): TestRideEstimate =>
      estimateFromRide(RAMP_TEST, {
        blocks: rows,
        firstBlock: 0,
        startedAt: unixSeconds(START),
        sampleInterval: 1,
        power: rampGapPattern({ gaps }).power,
      });

    it('refuses the gap pattern as the tablet did, over every second of the effort ridden', () => {
      const result = fromRide(true).estimate;
      // 949 s: from the first whole second of step 1 to the last before the
      // stop. Bounds cut short or shifted would ride fewer, or other, seconds.
      expect(result.kind === 'refused' && [result.why, result.riddenSeconds]).toEqual([
        'power-dropout',
        949,
      ]);
      expect(result).toEqual(estimateThreshold('ramp', rampGapPattern({ gaps: true })));
    });

    it('estimates from the same bounds when no second is missing', () => {
      const result = fromRide(false).estimate;
      expect(result).toEqual(estimateThreshold('ramp', rampGapPattern({ gaps: false })));
      // The best minute is the effort's last, with the stopped step in it.
      expect(result.kind === 'estimate' && result.thresholdPower).toBe(279);
    });

    describe('which kind of gap it was — D3, #3835', () => {
      // Six seconds missing at the start of the last minute, [1410, 1416).
      const sixMissing = (appPaused?: readonly AppPause[]): TestRideEstimate =>
        estimateFromRide(RAMP_TEST, {
          blocks: rows,
          firstBlock: 0,
          startedAt: unixSeconds(START),
          sampleInterval: 1,
          power: rampMissingInLastMinute(6).power,
          appPaused,
        });

      it('the app’s pause, when a missing second falls in a stretch it was paused for', () => {
        expect(sixMissing([{ from: START + 1410, to: START + 1416 }]).gap).toBe('app-paused');
        // One second of the six is enough: the app is never blamed on the sensor.
        expect(sixMissing([{ from: START + 1415, to: START + 1415.5 }]).gap).toBe('app-paused');
      });

      it('the sensor, when no app pause touches the missing seconds', () => {
        expect(sixMissing().gap).toBe('sensor-quiet');
        expect(sixMissing([]).gap).toBe('sensor-quiet');
        // A pause elsewhere in the ride, well clear of the gap.
        expect(sixMissing([{ from: START + 600, to: START + 630 }]).gap).toBe('sensor-quiet');
        // Just clear of the margin either side.
        expect(
          sixMissing([{ from: START + 1416 + APP_PAUSE_MARGIN_SECONDS, to: START + 1420 }]).gap,
        ).toBe('sensor-quiet');
        expect(
          sixMissing([{ from: START + 1400, to: START + 1410 - APP_PAUSE_MARGIN_SECONDS }]).gap,
        ).toBe('sensor-quiet');
      });

      it('a pause just beside the missing seconds still counts, within the margin', () => {
        // The missing seconds are [1410, 1416). A pause starting inside the
        // margin after them, and one ending inside the margin before them:
        // a reading is stamped on arrival, so the edge second can be the pause's.
        expect(sixMissing([{ from: START + 1416.5, to: START + 1420 }]).gap).toBe('app-paused');
        expect(sixMissing([{ from: START + 1400, to: START + 1409.5 }]).gap).toBe('app-paused');
      });

      it('no gap kind for an estimate, even made with a short gap', () => {
        const five = estimateFromRide(RAMP_TEST, {
          blocks: rows,
          firstBlock: 0,
          startedAt: unixSeconds(START),
          sampleInterval: 1,
          power: rampMissingInLastMinute(5).power,
          appPaused: [{ from: START + 1410, to: START + 1415 }],
        });
        expect(five.estimate).toMatchObject({ kind: 'estimate', presentSeconds: 55 });
        expect(five.gap).toBeUndefined();
      });
    });
  });

  it('refuses a test whose effort was never reached, or a ride with no blocks', () => {
    const neverReached = estimateFromRide(TWENTY_MINUTE_TEST, {
      blocks: [],
      firstBlock: 0,
      startedAt: unixSeconds(START),
      sampleInterval: 1,
      power: undefined,
    });
    expect(neverReached).toEqual({
      test: 'twenty-minute',
      estimate: estimateThreshold('twenty-minute', {
        power: [],
        effortStartsAt: 0,
        effortEndsAt: 0,
      }),
    });
    expect(neverReached.estimate.kind).toBe('refused');
  });
});

describe('what the result says — #2307, made complete by #3687', () => {
  const RAMP: TestRideEstimate = {
    test: 'ramp',
    estimate: {
      kind: 'estimate',
      thresholdPower: watts(234),
      basis: watts(312),
      windowSeconds: 60,
      multiplier: 0.75,
      range: { low: watts(218), high: watts(250) },
      caveats: [],
      presentSeconds: 60,
    },
  };
  const TWENTY: TestRideEstimate = {
    test: 'twenty-minute',
    estimate: {
      kind: 'estimate',
      thresholdPower: watts(238),
      basis: watts(250),
      windowSeconds: 1200,
      multiplier: 0.95,
      range: { low: watts(225), high: watts(243) },
      caveats: [],
      presentSeconds: 1200,
    },
  };
  const AT_LEAST: TestRideEstimate = {
    test: 'ramp',
    estimate: {
      kind: 'at-least',
      thresholdPower: watts(225),
      basis: watts(300),
      windowSeconds: 60,
      multiplier: 0.75,
      range: { low: watts(225), high: undefined },
      caveats: [],
      presentSeconds: 60,
    },
  };
  const made = (offer: TestRideEstimate) => {
    if (offer.estimate.kind === 'refused') throw new Error('refused');
    return offer.estimate;
  };
  const refused = (
    test: TestRideEstimate['test'],
    why: RefusalWhy,
    riddenSeconds: number,
    against?: TestRideEstimate['against'],
  ): TestRideEstimate => ({
    test,
    estimate: { kind: 'refused', why, riddenSeconds, reason: 'The domain’s reason.' },
    ...(against === undefined ? {} : { against }),
  });

  it('says the estimate as a suggestion, "about" the number, beside the threshold now', () => {
    expect(suggestionText(RAMP, watts(220))).toBe(
      'Your ramp test suggests a threshold of about 234 W (it is 220 W now).',
    );
    // Ridden from a starting point, or with none set: none set now.
    expect(suggestionText(RAMP, undefined)).toBe(
      'Your ramp test suggests a threshold of about 234 W (you have none set now).',
    );
    // The boundary: the threshold now IS the estimate.
    expect(suggestionText(RAMP, watts(234))).toBe(
      'Your ramp test suggests a threshold of about 234 W (it is 234 W now).',
    );
    expect(readingWords(made(RAMP))).toBe('about 234 W');
  });

  it('says how it was worked out with the rider’s own numbers', () => {
    expect(workedOutText('ramp', made(RAMP))).toBe('75 % of your best minute (312 W) is 234 W.');
    expect(workedOutText('twenty-minute', made(TWENTY))).toBe(
      '95 % of your 20-minute average (250 W) is 238 W.',
    );
  });

  it('says the range, and what the share is, for each test', () => {
    expect(rangeText('ramp', made(RAMP))).toBe(
      'For most riders the real figure is between about 218 and 250 W. The 75 % is an average ' +
        'across riders, not a measurement of you.',
    );
    expect(rangeText('twenty-minute', made(TWENTY))).toBe(
      'For most riders the real figure is between about 225 and 243 W. The 95 % is an average ' +
        'across riders, and for many it reads a little high.',
    );
    expect(rangeText('ramp', made(AT_LEAST))).toBeUndefined();
  });

  it('says what it changes, with a block in watts now and after', () => {
    expect(changesText(watts(234), watts(220))).toBe(
      'Workout targets and your power zones. At 234 W, a block at 90 % is 211 W (it is 198 W now).',
    );
    expect(changesText(watts(234), undefined)).toBe(
      'Workout targets and your power zones. At 234 W, a block at 90 % is 211 W.',
    );
    // The boundary: the same number now.
    expect(changesText(watts(234), watts(234))).toBe(
      'Workout targets and your power zones. At 234 W, a block at 90 % is 211 W (it is 211 W now).',
    );
  });

  it('says "at least" for a ramp ridden to its top, and that a second ramp will start higher', () => {
    expect(suggestionText(AT_LEAST, watts(220))).toBe(
      'You rode the whole ramp without stopping, so it started too low for you. Your threshold ' +
        'is at least 225 W.',
    );
    expect(readingWords(made(AT_LEAST))).toBe('at least 225 W');
    expect(workedOutText('ramp', made(AT_LEAST))).toBe(
      '75 % of your best minute (300 W) is 225 W.',
    );
    expect(AT_LEAST_NEXT_TEXT).toBe(
      'Set it, and ride the ramp again another day: it will start higher and give a closer figure.',
    );
  });

  it('says each caveat about the ramp’s steps', () => {
    expect(CAVEAT_TEXT['steps-small']).toContain('probably reads a little low');
    expect(CAVEAT_TEXT['steps-large']).toContain('may read a little high');
  });

  it('makes every percentage from the rules it is handed: 0.76 says 76 % everywhere', () => {
    const rules = {
      ...THRESHOLD_TEST_RULES,
      ramp: { ...THRESHOLD_TEST_RULES.ramp, multiplier: 0.76 },
    };
    expect(workedOutText('ramp', made(RAMP), rules)).toBe(
      '76 % of your best minute (312 W) is 234 W.',
    );
    expect(rangeText('ramp', made(RAMP), rules)).toContain('The 76 % is an average');
    expect(workedOutText('ramp', made(RAMP))).toContain('75 %');
    // And a refusal's minutes come from the rule too.
    const longer = {
      ...THRESHOLD_TEST_RULES,
      ramp: { ...THRESHOLD_TEST_RULES.ramp, minimumSeconds: 240 },
    };
    expect(noEstimateText(refused('ramp', 'effort-too-short', 100), watts(230), longer)).toContain(
      'in its first 4 minutes',
    );
  });

  it('says each refusal kindly, the threshold as it stands, and never "failed" — D3', () => {
    const now = watts(230);
    expect(noEstimateText(refused('ramp', 'effort-not-reached', 0), now)).toBe(
      'The test was stopped during its warm-up, before the part that makes an estimate. ' +
        'Your threshold stays 230 W.',
    );
    expect(noEstimateText(refused('ramp', 'effort-too-short', 150), now)).toBe(
      'The ramp ended in its first 3 minutes, which usually means it started too high for ' +
        'today. Your threshold stays 230 W.',
    );
    expect(noEstimateText(refused('twenty-minute', 'effort-too-short', 779), now)).toBe(
      'The estimate needs all 20 minutes, and you rode 12 of them. Those 12 hard minutes are ' +
        'still a good session. Your threshold stays 230 W.',
    );
    expect(noEstimateText(refused('twenty-minute', 'effort-too-short', 60), now)).toContain(
      'you rode 1 of them. That hard minute is still worth riding.',
    );
    expect(noEstimateText(refused('twenty-minute', 'effort-too-short', 59), now)).toContain(
      'you rode less than one of them.',
    );
    // No gap kind known: neither the app nor the sensor is named.
    expect(noEstimateText(refused('twenty-minute', 'power-dropout', 1200), now)).toBe(
      'Power was not recorded for part of the test, and a gap is never counted as zero, so no ' +
        'estimate was made. Your threshold stays 230 W.',
    );
    expect(noEstimateText(refused('ramp', 'no-power', 0), now)).toBe(
      'No power was recorded during the test, so there is nothing to estimate from. Your ' +
        'threshold stays 230 W.',
    );
    // With none set, it says that stays as it is.
    expect(noEstimateText(refused('ramp', 'no-power', 0), undefined)).toContain(
      'You have no threshold set, and that has not changed.',
    );
    expect(NO_ESTIMATE_HEADING).toBe('No estimate this time');
    expect(suggestionText(refused('ramp', 'no-power', 0), watts(220))).toBe(
      noEstimateText(refused('ramp', 'no-power', 0), watts(220)),
    );
  });

  describe('a test with gaps — D3, #3835', () => {
    const gapped = (
      gap: 'app-paused' | 'sensor-quiet',
      salvage?: { thresholdPower: number; basis: number },
    ): TestRideEstimate => ({
      test: 'ramp',
      gap,
      estimate: {
        kind: 'refused',
        why: 'power-dropout',
        riddenSeconds: 949,
        reason: 'The domain’s reason.',
        peakWindow: { from: 1410, to: 1470 },
        ...(salvage === undefined
          ? {}
          : {
              salvage: {
                thresholdPower: watts(salvage.thresholdPower),
                basis: watts(salvage.basis),
                windowSeconds: 60,
              },
            }),
      },
    });

    it('the app paused: says so, never "sensor" or "battery", and offers the test again', () => {
      const offer = gapped('app-paused');
      const text = noEstimateText(offer, watts(230));
      expect(text).toBe(
        'The app was paused during the test, so power was not recorded for part of it, and a ' +
          'gap is never counted as zero, so no estimate was made. No whole minute of it was ' +
          'recorded either, so there is no lower figure to give. Your threshold stays 230 W.',
      );
      const ways = waysOn(offer).map((way) => way.text);
      expect(ways).toEqual([RIDE_AGAIN_TEXT]);
      for (const words of [text, ...ways]) expect(words).not.toMatch(/sensor|battery/i);
    });

    it('the sensor went quiet: says so, and sends the rider to the sensor', () => {
      const offer = gapped('sensor-quiet');
      expect(noEstimateText(offer, watts(230))).toContain(
        'Your power sensor went quiet during the test while the app was running',
      );
      expect(waysOn(offer).map((way) => way.text)).toEqual([
        'Check the sensor’s battery and connection, then ride it again',
      ]);
    });

    it('a salvage: probably low, from the best whole minute, and Ride the test again', () => {
      for (const gap of ['app-paused', 'sensor-quiet'] as const) {
        const offer = gapped(gap, { thresholdPower: 268, basis: 357.5 });
        expect(salvageText(offer)).toBe(
          'From your best whole minute (358 W), your threshold would be about 268 W, but that ' +
            'is probably low: the minute you peaked in was not all recorded. Ride the test ' +
            'again for a figure to set.',
        );
        expect(noEstimateText(offer, watts(230))).not.toContain('no lower figure');
        expect(waysOn(offer).map((way) => way.text)).toEqual([RIDE_AGAIN_TEXT]);
      }
      expect(salvageText(gapped('app-paused'))).toBeUndefined();
    });

    it('an estimate with a short gap says how many seconds it was made from', () => {
      const short = { ...made(RAMP), presentSeconds: 57 };
      expect(workedOutText('ramp', short)).toBe(
        '75 % of your best minute (312 W, from 57 of 60 seconds) is 234 W.',
      );
    });
  });

  it('rounds the ridden minutes down, never up', () => {
    expect(noEstimateText(refused('twenty-minute', 'effort-too-short', 719), watts(230))).toContain(
      'you rode 11 of them',
    );
  });

  it('offers ways on that are links, from the starting point the test had', () => {
    const fromPoint = { watts: 160, by: 'starting-point' } as const;
    expect(waysOn(refused('ramp', 'effort-not-reached', 0, fromPoint))).toEqual([
      { text: 'Ride it again when you are ready', to: { kind: 'test', test: 'ramp', from: 160 } },
    ]);
    // Ended in its first minutes: lower, as `lowerStartingPoint` makes it.
    expect(waysOn(refused('ramp', 'effort-too-short', 100, fromPoint))).toEqual([
      {
        text: 'Ride it again from a lower starting point',
        to: { kind: 'test', test: 'ramp', from: lowerStartingPoint(watts(160)) },
      },
    ]);
    // From the rider's own threshold: lower than that, and the test again with no `from`.
    expect(
      waysOn(refused('ramp', 'effort-too-short', 100, { watts: 240, by: 'own' }))[0]?.to,
    ).toEqual({ kind: 'test', test: 'ramp', from: 180 });
    expect(waysOn(refused('ramp', 'effort-not-reached', 0, { watts: 240, by: 'own' }))).toEqual([
      {
        text: 'Ride it again when you are ready',
        to: { kind: 'test', test: 'ramp', from: undefined },
      },
    ]);
    // At the floor there is no lower one: the test again.
    expect(
      waysOn(refused('ramp', 'effort-too-short', 100, { watts: 80, by: 'starting-point' })),
    ).toEqual([
      { text: 'Ride it again when you are ready', to: { kind: 'test', test: 'ramp', from: 80 } },
    ]);
    expect(
      waysOn(refused('twenty-minute', 'effort-too-short', 700)).map((way) => way.text),
    ).toEqual([
      'Try the ramp test next time: it needs no pacing',
      'Ride the 20-minute test again another day',
    ]);
    // D3: with no gap kind known, the sensor is not blamed (the kinds: "a test with gaps").
    expect(waysOn(refused('ramp', 'power-dropout', 600))[0]?.text).toBe(RIDE_AGAIN_TEXT);
    expect(waysOn(refused('ramp', 'no-power', 0))).toEqual([
      { text: 'Check your power sensor on the Devices screen', to: { kind: 'devices' } },
    ]);
    expect(waysOn(RAMP)).toEqual([]);
  });

  describe('no string makes a claim or names a mark', () => {
    const every = [
      suggestionText(RAMP, watts(220)),
      suggestionText(AT_LEAST, undefined),
      workedOutText('ramp', made(RAMP)),
      workedOutText('twenty-minute', made(TWENTY)),
      rangeText('ramp', made(RAMP)) ?? '',
      rangeText('twenty-minute', made(TWENTY)) ?? '',
      changesText(watts(234), watts(220)),
      RETEST_TEXT,
      AT_LEAST_NEXT_TEXT,
      NO_ESTIMATE_HEADING,
      ...Object.values(CAVEAT_TEXT),
      ...(['effort-not-reached', 'effort-too-short', 'power-dropout', 'no-power'] as const).flatMap(
        (why) =>
          (['ramp', 'twenty-minute'] as const).flatMap((test) => [
            noEstimateText(refused(test, why, 700), watts(230)),
            ...waysOn(refused(test, why, 700, { watts: 200, by: 'starting-point' })).map(
              (way) => way.text,
            ),
          ]),
      ),
      // D3, #3835: each gap kind, with and without a salvage, and the threshold as it stands.
      ...(['app-paused', 'sensor-quiet'] as const).flatMap((gap) =>
        [undefined, { thresholdPower: watts(268), basis: watts(357.5), windowSeconds: 60 }].flatMap(
          (salvage) => {
            const offer: TestRideEstimate = {
              test: 'ramp',
              gap,
              estimate: {
                kind: 'refused',
                why: 'power-dropout',
                riddenSeconds: 949,
                reason: 'The domain’s reason.',
                ...(salvage === undefined ? {} : { salvage }),
              },
            };
            return [
              noEstimateText(offer, watts(230)),
              salvageText(offer) ?? 'no salvage',
              ...waysOn(offer).map((way) => way.text),
            ];
          },
        ),
      ),
      staysText(undefined),
      workedOutText('ramp', { ...made(RAMP), presentSeconds: 57 }),
    ];

    it.each(every)('“%s”', (text) => {
      expect(text).not.toBe('');
      expect(bannedWordIn(text)).toBeUndefined();
      expect(text).not.toMatch(/\bvalidat/i);
      expect(text).not.toMatch(/\baccura/i);
      expect(text).not.toMatch(/\bexact/i);
      expect(text).not.toMatch(/\bfail/i);
      expect(text).not.toMatch(/\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/);
      expect(text).not.toMatch(/functional threshold/i);
    });
  });
});
