// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from 'vitest';

import { watts, type Watts } from '../quantities';
import dropoutFixture from '../workout/fixtures/ramp-test-recording-dropout.json';
import rampFixture from '../workout/fixtures/ramp-test-recording.json';
import { RAMP_TEST } from '../workout/library/test';

import {
  D3_LAST_MINUTE_FROM,
  GAP_PATTERN_EFFORT_ENDS_AT,
  GAP_PATTERN_EFFORT_STARTS_AT,
  gapPatternStepWatts,
  rampGapPattern,
  rampGapsEveryFiftySeconds,
  rampLastTwoMinutesMissing,
  rampMissingInLastMinute,
} from './fixtures/ramp-gap-pattern';
import type { PowerSeries } from './power-duration';
import {
  estimateThreshold,
  presentSecondsNeeded,
  RAMP_STEP_SHARE_LARGE,
  RAMP_STEP_SHARE_SMALL,
  THRESHOLD_TEST_RULES,
  type ThresholdEstimate,
  type ThresholdTestRecording,
} from './threshold-estimate';

/** A fixture's run-length power, `[watts, seconds]` with `null` for a dropout, at 1 Hz. */
interface Fixture {
  readonly effortStartsAt: number;
  readonly effortEndsAt: number;
  readonly thresholdPower: number;
  readonly power: readonly (readonly (number | null)[])[];
}

function expand(runs: Fixture['power']): PowerSeries {
  const series: (Watts | undefined)[] = [];
  for (const [value, length] of runs) {
    if (length === undefined || length === null) {
      throw new Error('a run needs a length');
    }
    for (let second = 0; second < length; second += 1) {
      series.push(value === null || value === undefined ? undefined : watts(value));
    }
  }
  return series;
}

function recording(fixture: Fixture): ThresholdTestRecording {
  return {
    power: expand(fixture.power),
    effortStartsAt: fixture.effortStartsAt,
    effortEndsAt: fixture.effortEndsAt,
  };
}

/** `count` seconds at a constant power. */
const flat = (power: number, count: number): PowerSeries =>
  Array.from({ length: count }, () => watts(power));

const refusal = (estimate: ThresholdEstimate): string => {
  if (estimate.kind !== 'refused') {
    throw new Error(`expected a refusal, got an estimate of ${String(estimate.thresholdPower)} W`);
  }
  return estimate.reason;
};

/**
 * The load-metric marks and their long forms (`docs/agents/scope-and-ip.md`
 * §6, spike 0038 §3.1). The abbreviations as upper-case whole words, since a
 * case-insensitive `IF` would match every English "if".
 */
const MARKS = /\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/;
const LONG_MARKS =
  /normali[sz]ed power|training stress score|intensity factor|functional threshold/i;

describe('the ramp fixture is a ride of the ramp test', () => {
  // Without this the fixture could drift from the template it claims to be a
  // ride of, and the 225 W below would be a sum about some other test.
  it('starts its effort where the warm-up ends, at the template’s steps', () => {
    const fixture = rampFixture as Fixture;
    const warmUp = RAMP_TEST.template.warmUp.reduce(
      (total, block) => total + (block.kind === 'intervals' ? 0 : block.seconds),
      0,
    );
    expect(fixture.effortStartsAt).toBe(warmUp);
    const power = expand(fixture.power);
    const steps = RAMP_TEST.template.mainSet.blocks.slice(0, 11);
    for (const [index, step] of steps.entries()) {
      if (step.kind !== 'steady') {
        throw new Error('a ramp step is steady');
      }
      const at = fixture.effortStartsAt + index * 60;
      expect(power[at]).toBe(Math.round(step.target * fixture.thresholdPower));
    }
  });
});

describe('estimateThreshold, from a ramp test', () => {
  it('is three quarters of the best minute: 300 W makes 225 W', () => {
    const estimate = estimateThreshold('ramp', recording(rampFixture));
    expect(estimate).toEqual({
      kind: 'estimate',
      thresholdPower: 225,
      basis: 300,
      windowSeconds: 60,
      multiplier: 0.75,
      range: { low: 210, high: 240 },
      caveats: [],
      presentSeconds: 60,
    });
  });

  it('leaves a dropout in the best minute out of its mean, and never counts it as zero watts — D3', () => {
    // One second missing 30 s into the 300 W step. Since D3 a minute with 59
    // of its 60 seconds is allowed, and its mean is of the 59 present: 300 W.
    // Counted as zero, the step would read 295 W (221 W). Before D3 the minute
    // was left out whole, and the estimate came from 292.5 W (219 W).
    const estimate = estimateThreshold('ramp', recording(dropoutFixture));
    expect(estimate).toMatchObject({
      kind: 'estimate',
      basis: 300,
      thresholdPower: 225,
      presentSeconds: 59,
    });
  });

  it('reads nothing after the effort ended, so a cool-down sprint is not a best minute', () => {
    const fixture = rampFixture as Fixture;
    const power = [...expand(fixture.power)];
    // A minute at 400 W in the cool-down, after the stall that ended the test.
    for (let second = 1200; second < 1260; second += 1) {
      power[second] = watts(400);
    }
    const estimate = estimateThreshold('ramp', { ...recording(fixture), power });
    expect(estimate).toMatchObject({ kind: 'estimate', thresholdPower: 225 });
  });

  it('reads nothing before the effort, so a hard warm-up is not a best minute', () => {
    const fixture = rampFixture as Fixture;
    const power = [...expand(fixture.power)];
    for (let second = 0; second < 60; second += 1) {
      power[second] = watts(400);
    }
    const estimate = estimateThreshold('ramp', { ...recording(fixture), power });
    expect(estimate).toMatchObject({ kind: 'estimate', thresholdPower: 225 });
  });

  it('refuses a ramp abandoned in its warm-up, with a reason and no number', () => {
    // Five minutes of an eight-minute warm-up, then *I'm done*.
    const estimate = estimateThreshold('ramp', {
      power: flat(130, 300),
      effortStartsAt: 480,
      effortEndsAt: 300,
    });
    expect(estimate).not.toHaveProperty('thresholdPower');
    expect(refusal(estimate)).toBe(
      "An estimate needs at least 3 minutes of the ramp's steps, and none of it was ridden. If " +
        'its first steps were too hard, lower your threshold and ride it again.',
    );
  });

  it('refuses a ramp given up before its third step was finished', () => {
    const estimate = estimateThreshold('ramp', {
      power: flat(200, 480 + 179),
      effortStartsAt: 480,
      effortEndsAt: 480 + 179,
    });
    expect(refusal(estimate)).toContain('179 seconds of it were ridden');
    expect(
      refusal(
        estimateThreshold('ramp', {
          power: flat(200, 481),
          effortStartsAt: 480,
          effortEndsAt: 481,
        }),
      ),
    ).toContain('and 1 second of it was ridden.');
    // …and makes one at exactly three steps.
    expect(
      estimateThreshold('ramp', {
        power: flat(200, 480 + 180),
        effortStartsAt: 480,
        effortEndsAt: 480 + 180,
      }),
    ).toMatchObject({ kind: 'estimate', thresholdPower: 150 });
  });

  it('counts only the seconds recorded, when the recording stops before the effort’s end', () => {
    // The effort is written to run on, but the recording holds two minutes of it.
    const estimate = estimateThreshold('ramp', {
      power: flat(200, 480 + 120),
      effortStartsAt: 480,
      effortEndsAt: 480 + 1440,
    });
    expect(refusal(estimate)).toContain('120 seconds of it were ridden');
  });

  it('estimates a ramp whose every minute has a one-second gap, from the seconds present — D3', () => {
    // Before D3 this was refused: no minute was whole. Every minute has 58.
    const power: (Watts | undefined)[] = [...flat(200, 480 + 600)];
    for (let second = 480; second < power.length; second += 30) {
      power[second] = undefined;
    }
    expect(
      estimateThreshold('ramp', { power, effortStartsAt: 480, effortEndsAt: 1080 }),
    ).toMatchObject({ kind: 'estimate', basis: 200, thresholdPower: 150, presentSeconds: 58 });
  });

  it('refuses a ramp whose peak minute has too few seconds, saying where and why', () => {
    expect(refusal(estimateThreshold('ramp', { ...rampMissingInLastMinute(6) }))).toBe(
      'The minute-long stretch where the test peaked has power in fewer than 55 of its 60 ' +
        'seconds, so no estimate is made: a dropout is never counted as zero watts.',
    );
  });

  it('refuses a ramp of zero watts rather than estimating zero', () => {
    expect(
      refusal(
        estimateThreshold('ramp', { power: flat(0, 900), effortStartsAt: 480, effortEndsAt: 900 }),
      ),
    ).toBe('No power above zero was recorded during the test, so no estimate is made.');
  });
});

describe('estimateThreshold, from a 20-minute test', () => {
  const START = 1260;
  const twenty = (power: PowerSeries, endsAt = START + 1200): ThresholdTestRecording => ({
    power: [...flat(150, START), ...power, ...flat(120, 600)],
    effortStartsAt: START,
    effortEndsAt: endsAt,
  });

  it('is 95 % of the twenty-minute average', () => {
    expect(estimateThreshold('twenty-minute', twenty(flat(240, 1200)))).toEqual({
      kind: 'estimate',
      thresholdPower: 228,
      basis: 240,
      windowSeconds: 1200,
      multiplier: 0.95,
      range: { low: 216, high: 233 },
      caveats: [],
      presentSeconds: 1200,
    });
  });

  it('refuses an effort ended at ten minutes, with a reason', () => {
    const estimate = estimateThreshold('twenty-minute', twenty(flat(260, 600), START + 600));
    expect(refusal(estimate)).toBe(
      'An estimate needs the whole 20-minute effort, and 600 seconds of it were ridden.',
    );
  });

  it('estimates from the present seconds with up to 100 of 1200 missing, the same 55 of 60 — D3', () => {
    // 100 missing: 1100 present, at 240 W, so 228 W from 1100 of 1200.
    const power: (Watts | undefined)[] = [...flat(240, 1200)];
    for (let second = 0; second < 100; second += 1) power[second * 12] = undefined;
    expect(estimateThreshold('twenty-minute', twenty(power))).toMatchObject({
      kind: 'estimate',
      basis: 240,
      thresholdPower: 228,
      presentSeconds: 1100,
    });
  });

  it('refuses an effort with 101 seconds missing, and has no salvage: its one window is the effort', () => {
    const power: (Watts | undefined)[] = [...flat(240, 1200)];
    for (let second = 0; second < 101; second += 1) power[second * 11] = undefined;
    const estimate = estimateThreshold('twenty-minute', twenty(power));
    expect(estimate).toMatchObject({
      kind: 'refused',
      why: 'power-dropout',
      peakWindow: { from: START, to: START + 1200 },
    });
    expect(estimate.kind === 'refused' && estimate.salvage).toBeUndefined();
    expect(refusal(estimate)).toContain('fewer than 1100 of its 1200 seconds');
  });
});

describe('the estimate never uses a load-metric mark', () => {
  it('in any reason it gives, or in the rules it states', () => {
    const reasons = [
      estimateThreshold('ramp', { power: [], effortStartsAt: 480, effortEndsAt: 0 }),
      estimateThreshold('ramp', { power: flat(200, 600), effortStartsAt: 480, effortEndsAt: 600 }),
      estimateThreshold('ramp', {
        power: Array.from({ length: 900 }, () => undefined),
        effortStartsAt: 0,
        effortEndsAt: 900,
      }),
      estimateThreshold('ramp', { power: flat(0, 900), effortStartsAt: 0, effortEndsAt: 900 }),
      estimateThreshold('twenty-minute', { power: [], effortStartsAt: 0, effortEndsAt: 0 }),
    ].map(refusal);
    for (const text of [...reasons, JSON.stringify(THRESHOLD_TEST_RULES)]) {
      expect(text).not.toMatch(MARKS);
      expect(text).not.toMatch(LONG_MARKS);
    }
  });

  it('in the estimate it returns', () => {
    const estimate = estimateThreshold('ramp', recording(rampFixture));
    expect(Object.keys(estimate).join(' ')).not.toMatch(/ftp|tss|np\b/i);
  });
});

// --- #3679: a range, "at least", step caveats and refusal codes -------------

/** A ramp effort from 480 s whose best minute is `best` W, after `minutes` of the steps. */
const rampAt = (
  best: number,
  extra: Partial<ThresholdTestRecording> = {},
  minutes = 10,
): ThresholdTestRecording => ({
  power: [
    ...flat(150, 480),
    ...flat(Math.max(0, best - 40), (minutes - 1) * 60),
    ...flat(best, 60),
  ],
  effortStartsAt: 480,
  effortEndsAt: 480 + minutes * 60,
  ...extra,
});

const START_TWENTY = 1260;
const twentyAt = (
  average: number,
  extra: Partial<ThresholdTestRecording> = {},
): ThresholdTestRecording => ({
  power: [...flat(150, START_TWENTY), ...flat(average, 1200), ...flat(120, 600)],
  effortStartsAt: START_TWENTY,
  effortEndsAt: START_TWENTY + 1200,
  ...extra,
});

const why = (estimate: ThresholdEstimate) =>
  estimate.kind === 'refused'
    ? { why: estimate.why, riddenSeconds: estimate.riddenSeconds }
    : { estimate: estimate.thresholdPower };

describe('the range — #3679', () => {
  it('ramp, best minute 312 W: estimate 234 W, range 218 to 250 W, rounded outward', () => {
    // 312 × 0.70 = 218.4, floored; 312 × 0.80 = 249.6, ceiled.
    expect(estimateThreshold('ramp', rampAt(312))).toMatchObject({
      kind: 'estimate',
      thresholdPower: 234,
      basis: 312,
      range: { low: 218, high: 250 },
    });
  });

  it('20-minute average 250 W: estimate 238 W, range 225 to 243 W', () => {
    // 250 × 0.97 = 242.5, ceiled.
    expect(estimateThreshold('twenty-minute', twentyAt(250))).toMatchObject({
      kind: 'estimate',
      thresholdPower: 238,
      basis: 250,
      range: { low: 225, high: 243 },
    });
  });

  it('does not widen a whole-watt bound by a watt of floating-point dust', () => {
    // 90 × 0.7 is 62.99999999999999 in floating point: the bound is 63 W, not 62.
    expect(estimateThreshold('ramp', rampAt(90))).toMatchObject({
      thresholdPower: 68,
      range: { low: 63, high: 72 },
    });
  });

  it('holds low <= estimate <= high, in whole watts, for every best average from 1 W to 600 W', () => {
    for (let best = 1; best <= 600; best += 1) {
      for (const estimate of [
        estimateThreshold('ramp', rampAt(best)),
        estimateThreshold('twenty-minute', twentyAt(best)),
      ]) {
        if (estimate.kind === 'refused' || estimate.range.high === undefined) {
          throw new Error(`expected an estimate with a high bound at ${String(best)} W`);
        }
        expect(estimate.range.low).toBeLessThanOrEqual(estimate.thresholdPower);
        expect(estimate.range.high).toBeGreaterThanOrEqual(estimate.thresholdPower);
        expect(Number.isInteger(estimate.range.low)).toBe(true);
        expect(Number.isInteger(estimate.range.high)).toBe(true);
      }
    }
  });

  it('states its bounds in the rules, beside the multiplier', () => {
    expect(THRESHOLD_TEST_RULES.ramp).toMatchObject({ rangeLow: 0.7, rangeHigh: 0.8 });
    expect(THRESHOLD_TEST_RULES['twenty-minute']).toMatchObject({
      rangeLow: 0.9,
      rangeHigh: 0.97,
    });
  });
});

describe('a ramp ridden to its top is "at least" — #3679', () => {
  it('is at-least, with no high bound, and the same number as without the flag', () => {
    const without = estimateThreshold('ramp', rampAt(312));
    const atTop = estimateThreshold('ramp', rampAt(312, { reachedTop: true }));
    expect(atTop).toMatchObject({
      kind: 'at-least',
      thresholdPower: 234,
      range: { low: 218, high: undefined },
    });
    expect(without.kind === 'estimate' && without.thresholdPower).toBe(
      atTop.kind === 'at-least' && atTop.thresholdPower,
    );
  });

  it('is an estimate when the flag is false', () => {
    expect(estimateThreshold('ramp', rampAt(312, { reachedTop: false })).kind).toBe('estimate');
  });

  it('ignores the flag on a 20-minute recording', () => {
    expect(estimateThreshold('twenty-minute', twentyAt(250, { reachedTop: true }))).toMatchObject({
      kind: 'estimate',
      range: { low: 225, high: 243 },
    });
  });
});

describe('a ramp whose steps were the wrong size for the rider — #3679', () => {
  const caveats = (stepWatts: number | undefined, best = 312) => {
    const estimate = estimateThreshold('ramp', rampAt(best, { stepWatts }));
    if (estimate.kind === 'refused') throw new Error('expected an estimate');
    return estimate.caveats;
  };

  it('estimate 234 W: 8 W steps (3.4 %) are small, 14 W (6.0 %) none, 20 W (8.5 %) large', () => {
    expect(caveats(8)).toEqual(['steps-small']);
    expect(caveats(14)).toEqual([]);
    expect(caveats(20)).toEqual(['steps-large']);
  });

  it('gives no caveat at exactly 4.5 % or exactly 8 %', () => {
    // Best minute 267 W: estimate 200 W, so 9 W is 4.5 % and 16 W is 8 %.
    expect(estimateThreshold('ramp', rampAt(267))).toMatchObject({ thresholdPower: 200 });
    expect(9 / 200).toBe(RAMP_STEP_SHARE_SMALL);
    expect(16 / 200).toBe(RAMP_STEP_SHARE_LARGE);
    expect(caveats(9, 267)).toEqual([]);
    expect(caveats(16, 267)).toEqual([]);
    // …and one watt either side does.
    expect(caveats(8, 267)).toEqual(['steps-small']);
    expect(caveats(17, 267)).toEqual(['steps-large']);
  });

  it('gives none without a step size, or on a 20-minute test', () => {
    expect(caveats(undefined)).toEqual([]);
    const twenty = estimateThreshold('twenty-minute', twentyAt(250, { stepWatts: 1 }));
    expect(twenty.kind !== 'refused' && twenty.caveats).toEqual([]);
  });
});

describe('every refusal says why, in a code a screen can branch on — #3679', () => {
  it('a ramp of 0 s ridden is effort-not-reached', () => {
    expect(
      why(
        estimateThreshold('ramp', {
          power: flat(130, 300),
          effortStartsAt: 480,
          effortEndsAt: 300,
        }),
      ),
    ).toEqual({ why: 'effort-not-reached', riddenSeconds: 0 });
  });

  it('a ramp of 170 s is effort-too-short, with riddenSeconds 170', () => {
    expect(
      why(
        estimateThreshold('ramp', {
          power: flat(200, 480 + 170),
          effortStartsAt: 480,
          effortEndsAt: 480 + 170,
        }),
      ),
    ).toEqual({ why: 'effort-too-short', riddenSeconds: 170 });
  });

  it('a 20-minute effort of 700 s is effort-too-short', () => {
    expect(
      why(estimateThreshold('twenty-minute', twentyAt(240, { effortEndsAt: START_TWENTY + 700 }))),
    ).toEqual({ why: 'effort-too-short', riddenSeconds: 700 });
  });

  it('a ramp with a 10 s gap every 50 s is power-dropout', () => {
    expect(why(estimateThreshold('ramp', rampGapsEveryFiftySeconds()))).toEqual({
      why: 'power-dropout',
      riddenSeconds: 949,
    });
  });

  it('an all-zero series is no-power', () => {
    expect(
      why(
        estimateThreshold('ramp', { power: flat(0, 900), effortStartsAt: 480, effortEndsAt: 900 }),
      ),
    ).toEqual({ why: 'no-power', riddenSeconds: 420 });
  });
});

describe('no claim the estimate cannot make — #3679', () => {
  // ADR 0030 R6, and the load-metric marks: over every sentence, key and code.
  const CLAIMS = /validated|accurate|confidence/i;

  it('in anything this module returns or states', () => {
    const results = [
      estimateThreshold('ramp', rampAt(312, { stepWatts: 8 })),
      estimateThreshold('ramp', rampAt(312, { stepWatts: 20, reachedTop: true })),
      estimateThreshold('twenty-minute', twentyAt(250)),
      estimateThreshold('ramp', { power: flat(130, 300), effortStartsAt: 480, effortEndsAt: 300 }),
      estimateThreshold('ramp', { power: flat(200, 650), effortStartsAt: 480, effortEndsAt: 650 }),
      estimateThreshold('twenty-minute', twentyAt(250, { effortEndsAt: START_TWENTY + 700 })),
      estimateThreshold('ramp', {
        power: Array.from({ length: 900 }, () => undefined),
        effortStartsAt: 0,
        effortEndsAt: 900,
      }),
      estimateThreshold('ramp', { power: flat(0, 900), effortStartsAt: 0, effortEndsAt: 900 }),
    ];
    // Every kind and every refusal code is in the scan.
    expect(
      new Set(results.map((result) => (result.kind === 'refused' ? result.why : result.kind))),
    ).toEqual(
      new Set([
        'estimate',
        'at-least',
        'effort-not-reached',
        'effort-too-short',
        'power-dropout',
        'no-power',
      ]),
    );
    for (const text of [
      ...results.map((result) => JSON.stringify(result)),
      JSON.stringify(THRESHOLD_TEST_RULES),
    ]) {
      expect(text).not.toMatch(MARKS);
      expect(text).not.toMatch(LONG_MARKS);
      expect(text).not.toMatch(CLAIMS);
    }
  });
});

describe('the gap shape of the ramp refused on 2026-12-06 — #3831', () => {
  // A synthetic ride with the refused ride's shape and none of its values
  // (`fixtures/ramp-gap-pattern.ts`): one second in about four missing,
  // through the whole recording, and bounds where the saved blocks put them.
  const refused = rampGapPattern({ gaps: true });
  const whole = rampGapPattern({ gaps: false });
  const first = Math.ceil(GAP_PATTERN_EFFORT_STARTS_AT);
  const last = Math.floor(GAP_PATTERN_EFFORT_ENDS_AT);

  it('has the shape: single missing seconds, about 15 a minute, never 8 present in a row', () => {
    const effort = refused.power.slice(first, last);
    let run = 0;
    let longest = 0;
    for (const sample of effort) {
      run = sample === undefined ? 0 : run + 1;
      longest = Math.max(longest, run);
    }
    expect(longest).toBe(7);
    for (let minute = 0; minute + 60 <= effort.length; minute += 60) {
      const missing = effort.slice(minute, minute + 60).filter((sample) => sample === undefined);
      expect(missing.length).toBeGreaterThanOrEqual(14);
      expect(missing.length).toBeLessThanOrEqual(17);
    }
    // Every hole is one second: no two missing seconds side by side.
    refused.power.forEach((sample, index) => {
      if (sample === undefined && index + 1 < refused.power.length) {
        expect(refused.power[index + 1]).not.toBeUndefined();
      }
    });
    // And the same ride without the holes is otherwise identical.
    expect(whole.power.length).toBe(refused.power.length);
    refused.power.forEach((sample, index) => {
      if (sample !== undefined) expect(whole.power[index]).toBe(sample);
    });
  });

  it('gives the refusal the tablet gave: power-dropout, over the whole effort ridden', () => {
    // Since D3 (#3835) its sentence names the peak minute, and it would offer a
    // salvage if any whole minute had been recorded; none was.
    expect(estimateThreshold('ramp', refused)).toEqual({
      kind: 'refused',
      why: 'power-dropout',
      // From the first whole second of step 1 to the last whole second before the stop.
      riddenSeconds: 949,
      reason:
        'The minute-long stretch where the test peaked has power in fewer than 55 of its 60 ' +
        'seconds, so no estimate is made: a dropout is never counted as zero watts.',
      peakWindow: { from: last - 60, to: last },
    });
    expect(last - first).toBe(949);
  });

  it('gives an estimate from the same bounds once every second is heard', () => {
    // The best minute is the effort's last: 10 s of step 15 and 50 s of step 16.
    expect([gapPatternStepWatts(14), gapPatternStepWatts(15)]).toEqual([360, 375]);
    // (10 × 360 + 50 × 375) / 60 = 372.5 W; 0.75 × 372.5 = 279.4, so 279 W.
    const estimate = estimateThreshold('ramp', whole);
    expect(estimate.kind).toBe('estimate');
    expect(estimate.kind !== 'refused' && estimate.basis).toBe(372.5);
    expect(estimate.kind !== 'refused' && estimate.thresholdPower).toBe(279);
  });
});

describe('a threshold test with gaps — Owner decision D3, #3835', () => {
  // The synthetic ramp of `fixtures/ramp-gap-pattern.ts` with every second
  // heard, then chosen seconds taken out. Its last minute, where it peaked, is
  // [1410, 1470): 10 s of step 15 at 360 W, then 50 s of step 16 at 375 W.
  // Step 14 is 345 W and step 13 330 W, a minute each before it.

  it('the fixtures are what they say', () => {
    expect(D3_LAST_MINUTE_FROM).toBe(1410);
    expect([12, 13, 14, 15].map(gapPatternStepWatts)).toEqual([330, 345, 360, 375]);
    const lastMinute = (power: PowerSeries): number =>
      power.slice(1410, 1470).filter((sample) => sample !== undefined).length;
    expect(lastMinute(rampMissingInLastMinute(5).power)).toBe(55);
    expect(lastMinute(rampMissingInLastMinute(6).power)).toBe(54);
    expect(lastMinute(rampLastTwoMinutesMissing().power)).toBe(0);
    expect(
      rampLastTwoMinutesMissing()
        .power.slice(1350, 1470)
        .every((s) => s === undefined),
    ).toBe(true);
    // Every 60 s window of the 50 s fixture has a whole 10 s gap in it.
    const fifty = rampGapsEveryFiftySeconds().power;
    for (let from = 0; from + 60 <= fifty.length; from += 1) {
      const missing = fifty.slice(from, from + 60).filter((s) => s === undefined).length;
      expect(missing).toBeGreaterThanOrEqual(10);
    }
  });

  it('5 of 60 missing: 0.75 × the mean of the 55 present seconds, never of 60', () => {
    // Present: 5 s at 360 W and 50 s at 375 W. 20 550 W / 55 = 373.64 W,
    // × 0.75 = 280.2, so 280 W. Counted as zero, 20 550 / 60 = 342.5 W → 257 W.
    const estimate = estimateThreshold('ramp', rampMissingInLastMinute(5));
    expect(estimate.kind).toBe('estimate');
    if (estimate.kind !== 'estimate') return;
    expect(estimate.basis).toBeCloseTo(20_550 / 55, 9);
    expect(estimate.thresholdPower).toBe(280);
    expect(estimate.presentSeconds).toBe(55);
    expect(estimate.windowSeconds).toBe(60);
  });

  it('6 of 60 missing where it peaked: no estimate, and a probably-low salvage from the best whole minute', () => {
    // The best whole minute is the one before the gap, [1350, 1410): 10 s at
    // 345 W and 50 s at 360 W, 357.5 W, × 0.75 = 268.1, so 268 W.
    const estimate = estimateThreshold('ramp', rampMissingInLastMinute(6));
    expect(estimate).toMatchObject({
      kind: 'refused',
      why: 'power-dropout',
      riddenSeconds: 949,
      peakWindow: { from: 1410, to: 1470 },
      salvage: { thresholdPower: 268, basis: 357.5, windowSeconds: 60 },
    });
  });

  it('a gap over the last two minutes: no estimate, salvage from the whole minute before it', () => {
    // [1290, 1350): 10 s at 330 W and 50 s at 345 W, 342.5 W → 256.9, so 257 W.
    expect(estimateThreshold('ramp', rampLastTwoMinutesMissing())).toMatchObject({
      kind: 'refused',
      why: 'power-dropout',
      peakWindow: { from: 1410, to: 1470 },
      salvage: { thresholdPower: 257, basis: 342.5 },
    });
  });

  it('a 10 s gap every 50 s: no estimate and no salvage, because no minute is whole', () => {
    const estimate = estimateThreshold('ramp', rampGapsEveryFiftySeconds());
    expect(estimate).toMatchObject({ kind: 'refused', why: 'power-dropout' });
    expect(estimate.kind === 'refused' && estimate.salvage).toBeUndefined();
  });

  it('needs 55 of 60 and 1100 of 1200: the same share for both tests', () => {
    expect(presentSecondsNeeded(THRESHOLD_TEST_RULES.ramp.windowSeconds)).toBe(55);
    expect(presentSecondsNeeded(THRESHOLD_TEST_RULES['twenty-minute'].windowSeconds)).toBe(1100);
  });
});
