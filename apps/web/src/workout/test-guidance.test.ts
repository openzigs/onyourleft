// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../privacy/no-medical-wording';

import {
  averageSoFar,
  CUE_SHOWN_SECONDS,
  paceGuideWords,
  rampStepAt,
  shownCue,
  TEST_CUES,
  testGuidance,
  type TestCueId,
  type TestGuidanceInput,
} from './test-guidance';

const TWENTY = 1200;
/** The ramp's written effort: 24 one-minute steps. */
const RAMP = 24 * 60;

const twenty = (
  second: number,
  effortPower: readonly (number | undefined)[] = [],
  extra: Partial<TestGuidanceInput> = {},
): TestGuidanceInput => ({
  test: 'twenty-minute',
  stage: 'effort',
  effortElapsedSeconds: second,
  effortLengthSeconds: TWENTY,
  against: 250,
  effortPower,
  ...extra,
});

const ramp = (second: number): TestGuidanceInput => ({
  test: 'ramp',
  stage: 'effort',
  effortElapsedSeconds: second,
  effortLengthSeconds: RAMP,
  against: 250,
  effortPower: [],
  rampStep: rampStepAt(second),
});

/** `count` seconds of a steady `watts`. */
const steady = (count: number, watts: number): number[] => Array<number>(count).fill(watts);

/** Every cue fired, second by second, over a whole effort. */
function cuesOver(
  length: number,
  at: (second: number) => TestGuidanceInput,
): [number, TestCueId][] {
  const fired: [number, TestCueId][] = [];
  for (let second = 0; second < length; second += 1) {
    const { cue } = testGuidance(at(second));
    if (cue !== undefined) fired.push([second, cue.id]);
  }
  return fired;
}

describe('the pace guide — #3685', () => {
  it('is 100 to 105 % of what the test is ridden against for the first five minutes', () => {
    const pace = testGuidance(twenty(120, steady(121, 240))).pace;
    expect(pace).toEqual({ low: 250, high: 263, averageSoFar: 240, basis: 'starting' });
  });

  it('is the rider’s own average so far, ± 3 %, after five minutes', () => {
    const pace = testGuidance(twenty(480, steady(481, 255))).pace;
    expect(pace).toEqual({ low: 247, high: 263, averageSoFar: 255, basis: 'your-average' });
  });

  it('averages over the covered seconds only: a gap is not a zero', () => {
    // 100 s at 250 W, a 20 s gap, then 100 s at 260 W.
    const power = [
      ...steady(100, 250),
      ...Array<undefined>(20).fill(undefined),
      ...steady(100, 260),
    ];
    expect(averageSoFar(power)).toBe(255);
  });

  it('gives no average under 30 s of data', () => {
    expect(averageSoFar(steady(29, 250))).toBeUndefined();
    expect(averageSoFar([...steady(29, 250), undefined, undefined])).toBeUndefined();
    expect(averageSoFar(steady(30, 250))).toBe(250);
  });

  it('is only for the 20-minute effort', () => {
    expect(testGuidance(ramp(120)).pace).toBeUndefined();
    expect(testGuidance({ ...twenty(0), stage: 'warm-up' }).pace).toBeUndefined();
    expect(testGuidance({ ...twenty(0), stage: 'cool-down' }).pace).toBeUndefined();
  });

  it('says a guide, never a target and never ERG', () => {
    const starting = paceGuideWords(
      { low: 250, high: 263, averageSoFar: 255, basis: 'starting' },
      258,
    );
    expect(starting.line).toBe(
      'Pace guide 250–263 W · your average so far 255 W · 3 s power 258 W',
    );
    expect(starting.under).toBe(
      'A guide from your starting point, not a target. Go by feel if it is wrong for you.',
    );
    const after = paceGuideWords(
      { low: 247, high: 263, averageSoFar: 255, basis: 'your-average' },
      undefined,
    );
    expect(after.line).toBe('Pace guide 247–263 W · your average so far 255 W');
    expect(after.under).toBe('Your average so far. Hold it, or lift it if you can.');
    for (const words of [starting, after]) {
      expect(words.line).not.toMatch(/Target|ERG/);
      expect(words.under).not.toMatch(/Target|ERG/);
    }
  });
});

describe('the time left — #3685', () => {
  it('counts down the twenty minutes, and is undefined for the ramp', () => {
    expect(testGuidance(twenty(0)).timeLeftSeconds).toBe(1200);
    expect(testGuidance(twenty(1199.5)).timeLeftSeconds).toBe(0.5);
    expect(testGuidance(ramp(600)).timeLeftSeconds).toBeUndefined();
  });
});

describe('the cues, second by second — #3685', () => {
  it('fires each 20-minute cue at exactly its second and at no other', () => {
    expect(cuesOver(TWENTY, (second) => twenty(second, steady(second + 1, 250)))).toEqual([
      [0, 'twenty-start'],
      [300, 'twenty-5'],
      [600, 'twenty-10'],
      [900, 'twenty-15'],
      [1140, 'twenty-19'],
    ]);
  });

  it('fires nothing between 19:30 and 20:00', () => {
    for (let second = 1170; second < TWENTY; second += 1) {
      expect(testGuidance(twenty(second, steady(second + 1, 400))).cue, String(second)).toBe(
        undefined,
      );
    }
  });

  it('fires the ramp’s start at 0, and its half-step from the tenth step on only', () => {
    const fired = cuesOver(RAMP, ramp);
    expect(fired[0]).toEqual([0, 'ramp-start']);
    const halves = fired.slice(1);
    expect(halves.every(([, id]) => id === 'ramp-half-step')).toBe(true);
    expect(halves.map(([second]) => second)).toEqual(
      Array.from({ length: 15 }, (_, index) => (9 + index) * 60 + 30),
    );
    // Never before step 10, which begins at 9:00.
    expect(halves.every(([second]) => second >= 9 * 60)).toBe(true);
    // At most one a minute.
    for (let index = 1; index < fired.length; index += 1) {
      expect((fired[index]?.[0] ?? 0) - (fired[index - 1]?.[0] ?? 0)).toBeGreaterThanOrEqual(60);
    }
  });

  it('fires effort-over at the cool-down’s second 0, however the effort ended', () => {
    const over = (coolDownElapsedSeconds: number) =>
      testGuidance({ ...ramp(0), stage: 'cool-down', coolDownElapsedSeconds }).cue?.id;
    expect(over(0)).toBe('effort-over');
    expect(over(0.6)).toBe('effort-over');
    expect(over(1)).toBeUndefined();
    expect(testGuidance({ ...twenty(0), stage: 'warm-up' }).cue).toBeUndefined();
  });
});

describe('a fast start — #3685', () => {
  /** A start at 300 W (120 %) for the first three minutes, then 250 W. */
  const fast = (second: number): (number | undefined)[] =>
    Array.from({ length: second + 1 }, (_, index) => (index < 180 ? 300 : 250));

  it('fires once, at 1:00, and never again', () => {
    expect(cuesOver(TWENTY, (second) => twenty(second, fast(second)))).toEqual([
      [0, 'twenty-start'],
      [60, 'twenty-fast-start'],
      [300, 'twenty-5'],
      [600, 'twenty-10'],
      [900, 'twenty-15'],
      [1140, 'twenty-19'],
    ]);
  });

  it('is not judged before 1:00 nor after 3:00', () => {
    // Fast only from 3:01 on: too late to be a start.
    const late = (second: number) =>
      Array.from({ length: second + 1 }, (_, index) => (index > 180 ? 400 : 250));
    expect(
      cuesOver(TWENTY, (second) => twenty(second, late(second))).map(([, id]) => id),
    ).not.toContain('twenty-fast-start');
    // Fast from the first second: nothing before 1:00, however fast.
    for (let second = 0; second < 60; second += 1) {
      expect(testGuidance(twenty(second, steady(second + 1, 400))).cue?.id).not.toBe(
        'twenty-fast-start',
      );
    }
  });

  it('fires when the start turns fast inside the window, at that second', () => {
    // Steady, then fast from 1:30: the last 60 s pass 110 % part way in.
    const turning = (second: number) =>
      Array.from({ length: second + 1 }, (_, index) => (index >= 90 ? 330 : 250));
    const fired = cuesOver(TWENTY, (second) => twenty(second, turning(second))).filter(
      ([, id]) => id === 'twenty-fast-start',
    );
    expect(fired).toHaveLength(1);
    expect(fired[0]?.[0]).toBeGreaterThan(90);
    expect(fired[0]?.[0]).toBeLessThanOrEqual(180);
  });

  it('is never used when the starting point came from the rider’s answers alone', () => {
    expect(
      cuesOver(TWENTY, (second) => twenty(second, fast(second), { judgeStart: false })).map(
        ([, id]) => id,
      ),
    ).not.toContain('twenty-fast-start');
  });

  it('is shown and not spoken: a power reading chooses it, so it is not a time fact', () => {
    expect(TEST_CUES['twenty-fast-start'].spoken).toBe(false);
    const spoken = Object.values(TEST_CUES).filter((cue) => cue.spoken);
    expect(spoken.map((cue) => cue.id).sort()).toEqual(
      [
        'effort-over',
        'ramp-half-step',
        'ramp-start',
        'twenty-10',
        'twenty-15',
        'twenty-19',
        'twenty-5',
        'twenty-start',
      ].sort(),
    );
  });
});

describe('a cue on the screen — #3685', () => {
  it('stays for 10 s, then goes', () => {
    const at = (second: number) => shownCue(twenty(second, steady(second + 1, 250)));
    expect(at(300)?.cue.id).toBe('twenty-5');
    expect(at(300 + CUE_SHOWN_SECONDS - 1)?.cue.id).toBe('twenty-5');
    expect(at(300 + CUE_SHOWN_SECONDS)).toBeUndefined();
    expect(at(299)).toBeUndefined();
  });

  it('gives way to the next one, and tells two of one id apart by their second', () => {
    const fast = (second: number) => steady(second + 1, 300);
    expect(shownCue(twenty(5, fast(5)))?.cue.id).toBe('twenty-start');
    expect(shownCue(twenty(62, fast(62)))?.cue.id).toBe('twenty-fast-start');
    expect(shownCue(ramp(570))?.key).toBe('effort:570');
    expect(shownCue(ramp(635))?.key).toBe('effort:630');
  });

  it('keeps a cue whose second a tick skipped', () => {
    // The ticks went 299.9 → 301.0: second 300 was never the clock's floor.
    expect(shownCue(twenty(301, steady(302, 250)))?.cue.id).toBe('twenty-5');
  });

  it('shows effort-over in the first 10 s of the cool-down', () => {
    const cool = (coolDownElapsedSeconds: number) =>
      shownCue({ ...ramp(0), stage: 'cool-down', coolDownElapsedSeconds });
    expect(cool(4)?.cue.id).toBe('effort-over');
    expect(cool(4)?.key).toBe('cool-down:0');
    expect(cool(10)).toBeUndefined();
  });
});

describe('the words — #3685, ADR 0048 D-12 and the ruling on #3676 Q3', () => {
  it('no cue names the body, a heart rate, a load-metric mark or a banned word', () => {
    const body =
      /\b(?:heart|breath|breathe|breathing|lungs?|legs?|muscles?|chest|pain|hurts?|burn)\b/i;
    for (const cue of Object.values(TEST_CUES)) {
      expect(cue.text, cue.text).not.toMatch(/\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/);
      expect(cue.text, cue.text).not.toMatch(body);
      expect(bannedWordIn(cue.text), cue.text).toBeUndefined();
    }
    for (const words of [
      paceGuideWords({ low: 1, high: 2, averageSoFar: 1, basis: 'starting' }, 1),
      paceGuideWords({ low: 1, high: 2, averageSoFar: 1, basis: 'your-average' }, 1),
    ]) {
      for (const text of [words.line, words.under]) {
        expect(text).not.toMatch(body);
        expect(bannedWordIn(text), text).toBeUndefined();
      }
    }
  });
});

describe('the longest cue — #3685', () => {
  it('is the one the browser gate measures the reserved line with', () => {
    // `rideview.browser.spec.ts` §"#3685" shows `twenty-start` on the cue
    // line, as the cue most likely to wrap furthest: a longer one added here
    // belongs in the harness's `twenty-test-cue` state in its place.
    const longest = Object.values(TEST_CUES).reduce((best, each) =>
      each.text.length > best.text.length ? each : best,
    );
    expect(longest.id).toBe('twenty-start');
  });
});
