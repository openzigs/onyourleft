// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { COLLAPSE_RPM, seconds, STALLING_CADENCE, thresholdShare } from '@onyourleft/domain';

import {
  BAND_MINIMUM_WATTS,
  CADENCE_CUE_RPM,
  sameBand,
  SCALE_HALF_WIDTHS,
  smoothedPower,
  TARGET_BAND_NARROW_KEEPS,
  targetBand,
  targetBandLabels,
  targetBandWords,
  type TargetBandInput,
} from './target-band';
import type { WorkoutTraceSample } from './workout-graph';

const sample = (at: number, power: number | undefined): WorkoutTraceSample => ({
  at,
  target: 200,
  power,
  heartRate: undefined,
  range: undefined,
});

/** A 600 s steady block at 0.8 of 250 W, then a free ride, 100 s into the first. */
const input = (overrides: Partial<TargetBandInput> = {}): TargetBandInput => ({
  elapsedSeconds: 100,
  status: 'running',
  holdingWatts: 200,
  hasControl: true,
  targetConfirmed: true,
  thresholdWatts: 250,
  timeline: {
    segments: [
      {
        startsAt: seconds(0),
        endsAt: seconds(600),
        from: thresholdShare(0.8),
        to: thresholdShare(0.8),
      },
      { startsAt: seconds(600), endsAt: seconds(900), from: undefined, to: undefined },
    ],
    totalSeconds: 900,
  },
  trace: [sample(96, 300), sample(97, 180), sample(98, 190), sample(99, 200), sample(100, 210)],
  live: { power: 210, heartRate: undefined, cadence: 90 },
  blockAverageWatts: 198,
  ...overrides,
});

const band = (overrides: Partial<TargetBandInput> = {}) => {
  const found = targetBand(input(overrides));
  if (found === undefined) throw new Error('no band');
  return found;
};

describe('the band — #1434', () => {
  it('is ±5 % around the target the trainer confirmed', () => {
    expect(band()).toMatchObject({ target: 200, low: 190, high: 210 });
  });

  it('is never narrower than its minimum on a low target', () => {
    const low = band({ holdingWatts: 60 });
    expect(low.high - low.target).toBe(BAND_MINIMUM_WATTS);
    expect(low.target - low.low).toBe(BAND_MINIMUM_WATTS);
  });

  it('is drawn around what the trainer holds, not what the plan asks — an eased target is the band', () => {
    // The plan asks 200 W; a relief has the trainer at 133 W.
    expect(band({ holdingWatts: 133, rescue: {} }).target).toBe(133);
  });

  it('is not shown paused, without control, unconfirmed, refused, in a free ride or a running hold', () => {
    expect(targetBand(input({ status: 'paused' }))).toBeUndefined();
    expect(targetBand(input({ hasControl: false }))).toBeUndefined();
    expect(targetBand(input({ targetConfirmed: false }))).toBeUndefined();
    expect(targetBand(input({ holdingWatts: undefined }))).toBeUndefined();
    expect(targetBand(input({ refused: true }))).toBeUndefined();
    expect(targetBand(input({ elapsedSeconds: 700 }))).toBeUndefined();
    expect(targetBand(input({ hold: { reason: 'holding', target: 180 } }))).toBeUndefined();
    // A hold that is OFF rides the plan, so the band is back.
    expect(targetBand(input({ hold: { reason: 'ineligible', target: 180 } }))).toBeDefined();
  });

  it('says how long is left of the block', () => {
    expect(band().left).toBe('8:20');
    expect(targetBandWords(band()).left).toBe('8:20 left in this block');
  });

  it('draws a low target on a bar three minimum band half-widths either side of it — #3659', () => {
    // 40 W: the band is the 5 W minimum either side, so the bar is 25–55 W.
    const low = band({
      holdingWatts: 40,
      trace: [],
      live: undefined,
      blockAverageWatts: undefined,
    });
    expect([low.bottom, low.low, low.target, low.high, low.top]).toEqual([25, 35, 40, 45, 55]);
    expect(low.at.low).toBeCloseTo(100 / 3, 5);
    expect(low.at.high).toBeCloseTo(200 / 3, 5);
  });

  it('places each mark along its scale, with the band in the middle', () => {
    const { at } = band();
    // #3659: the scale is 170–230 W around a 200 W target.
    expect(at.target).toBe(50);
    expect(at.low).toBeCloseTo(100 / 3);
    expect(at.high).toBeCloseTo(200 / 3);
    expect(at.smoothed).toBeCloseTo(50);
    expect(at.average).toBeCloseTo((28 / 60) * 100);
    expect(
      band({ live: { power: 900, heartRate: undefined }, trace: [sample(100, 900)] }).at.smoothed,
    ).toBe(100);
  });
});

describe('the bar’s scale — #3659', () => {
  const at = (power: number, holdingWatts = 200) =>
    band({
      holdingWatts,
      trace: [sample(98, power), sample(99, power), sample(100, power)],
      live: { power, heartRate: undefined },
    });

  it('spans three band half-widths either side of the target, so the band is a third of it', () => {
    for (const target of [60, 150, 200, 263, 400, 1000]) {
      const found = at(target, target);
      const half = found.high - found.target;
      expect(found.top - found.target, `${String(target)} W`).toBe(SCALE_HALF_WIDTHS * half);
      expect(found.target - found.bottom, `${String(target)} W`).toBe(SCALE_HALF_WIDTHS * half);
      expect(found.at.target, `${String(target)} W`).toBe(50);
      expect(found.at.high - found.at.low, `${String(target)} W`).toBeCloseTo(100 / 3, 5);
    }
    // The issue's example: 263 W rides 250–276 W on a 224–302 W bar.
    expect(at(263, 263)).toMatchObject({ bottom: 224, low: 250, high: 276, top: 302 });
  });

  it('pins a power past either end to that end, and says which', () => {
    const over = at(200 * 1.4);
    expect(over.at.smoothed).toBe(100);
    expect(over.beyond).toBe('over');
    const under = at(200 * 0.6);
    expect(under.at.smoothed).toBe(0);
    expect(under.beyond).toBe('under');
  });

  it('pins nothing on the bar, at its very ends, or with no reading', () => {
    expect(at(200).beyond).toBeUndefined();
    expect(at(230).beyond).toBeUndefined();
    expect(at(170).beyond).toBeUndefined();
    expect(band({ live: { power: undefined, heartRate: undefined } }).beyond).toBeUndefined();
  });

  it('numbers the two ends, the band’s two edges and the target, left to right', () => {
    expect(targetBandLabels(at(200)).map(({ kind, watts }) => `${kind} ${String(watts)}`)).toEqual([
      'end 170',
      'edge 190',
      'target 200',
      'edge 210',
      'end 230',
    ]);
    const places = targetBandLabels(at(200)).map((label) => label.at);
    expect(places[0]).toBe(0);
    expect(places[1]).toBeCloseTo(100 / 3);
    expect(places[2]).toBe(50);
    expect(places[3]).toBeCloseTo(200 / 3);
    expect(places[4]).toBe(100);
  });

  it('keeps the ends and the target, and drops the band’s edges, where the gauge is narrow', () => {
    const kept = targetBandLabels(at(200))
      .filter((label) => TARGET_BAND_NARROW_KEEPS.has(label.kind))
      .map((label) => label.watts);
    expect(kept).toEqual([170, 200, 230]);
  });

  it('is the same band when every number is, and a different one when any is', () => {
    const one = at(205);
    expect(sameBand(one, { ...one, at: { ...one.at } })).toBe(true);
    for (const [field, value] of [
      ['target', 201],
      ['low', 191],
      ['high', 211],
      ['smoothed', 206],
      ['average', 199],
      ['standing', 'over'],
      ['left', '8:19'],
      ['lowCadence', 60],
      ['bottom', 171],
      ['top', 231],
      ['beyond', 'over'],
    ] as const) {
      expect(sameBand(one, { ...one, [field]: value }), field).toBe(false);
    }
    for (const field of ['target', 'low', 'high', 'smoothed', 'average'] as const) {
      expect(sameBand(one, { ...one, at: { ...one.at, [field]: 1 } }), `at.${field}`).toBe(false);
    }
  });
});

describe('the 3 s power — #1434', () => {
  it('is the mean of the last three seconds of the trace', () => {
    // 190, 200, 210 — not the 300 W or the 180 W before them.
    expect(smoothedPower(input())).toBe(200);
  });

  it('leaves out a second with no reading rather than counting it as zero', () => {
    expect(
      smoothedPower(input({ trace: [sample(98, 190), sample(99, undefined), sample(100, 210)] })),
    ).toBe(200);
  });

  it('is nothing when power is not live now, whatever the trace holds', () => {
    expect(
      smoothedPower(input({ live: { power: undefined, heartRate: undefined } })),
    ).toBeUndefined();
    expect(
      targetBandWords(band({ live: { power: undefined, heartRate: undefined } })).standing,
    ).toBe('No power reading');
  });

  it('is nothing with no reading in the window', () => {
    expect(smoothedPower(input({ trace: [sample(90, 200)] }))).toBeUndefined();
  });
});

describe('in, under or over, in words — #1434, SC 1.4.1', () => {
  const at = (power: number) =>
    targetBandWords(
      band({
        trace: [sample(98, power), sample(99, power), sample(100, power)],
        live: { power, heartRate: undefined },
      }),
    );

  it('says each in words, with the watts out of the band', () => {
    expect(at(200).standing).toBe('In the band');
    expect(at(190).standing).toBe('In the band');
    expect(at(210).standing).toBe('In the band');
    expect(at(178).standing).toBe('12 W under the band');
    expect(at(218).standing).toBe('8 W over the band');
  });

  it('writes the band, the readings and a name with every number in it', () => {
    const words = targetBandWords(band());
    expect(words.band).toBe('Ride 190–210 W');
    expect(words.readings).toBe('3 s power 200 W · Block average 198 W');
    expect(words.name).toBe(
      'Target band 190–210 W, around the 200 W the trainer confirmed. Scale 170–230 W. ' +
        'In the band. ' +
        '3 s power 200 W. Block average 198 W. 8:20 left in this block.',
    );
  });

  it('writes no average before the block has one', () => {
    expect(targetBandWords(band({ blockAverageWatts: undefined })).readings).toBe(
      '3 s power 200 W',
    );
  });
});

describe('the early cadence warning — #1434', () => {
  const cadence = (rpm: number | undefined, overrides: Partial<TargetBandInput> = {}) =>
    band({ live: { power: 210, heartRate: undefined, cadence: rpm }, ...overrides }).lowCadence;

  it('starts where the stall relief’s trend rule can first fire, so it comes before the relief', () => {
    expect(CADENCE_CUE_RPM).toBe((STALLING_CADENCE as number) + COLLAPSE_RPM);
    expect(cadence(CADENCE_CUE_RPM)).toBeUndefined();
    expect(cadence(CADENCE_CUE_RPM - 1)).toBe(CADENCE_CUE_RPM - 1);
    expect(cadence(90)).toBeUndefined();
  });

  it('says nothing once the relief is easing the target, when pedalling has stopped, or with no reading', () => {
    expect(cadence(55, { rescue: {} })).toBeUndefined();
    expect(cadence(5)).toBeUndefined();
    expect(cadence(undefined)).toBeUndefined();
  });

  it('is a sentence that names the cadence', () => {
    expect(
      targetBandWords(band({ live: { power: 210, heartRate: undefined, cadence: 58.4 } })).cadence,
    ).toBe(
      '58 rpm under load. Spin faster now: in ERG a slower cadence makes the pedals heavier, ' +
        'and the target will be eased if it keeps falling.',
    );
    expect(targetBandWords(band()).cadence).toBeUndefined();
  });
});
