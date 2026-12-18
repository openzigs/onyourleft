// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The workout profile's scale and time axis — #3666: where the top of the
 * scale goes, and how far apart the minutes are labelled.
 */

import { describe, expect, it } from 'vitest';

import { seconds, thresholdShare } from '@onyourleft/domain';

import { CHART_HEIGHT } from './block-chart';
import {
  PROFILE_MAX_TICKS,
  profileChart,
  profileTickStepMinutes,
  profileTicks,
  profileTopShare,
} from './profile-chart';

/** One steady stretch at `share` for `minutes`. */
const steady = (minutes: number, share: number, startsAt = 0) => ({
  startsAt: seconds(startsAt),
  endsAt: seconds(startsAt + minutes * 60),
  from: thresholdShare(share),
  to: thresholdShare(share),
});

/** The y of a path `M0 yL1000 y`, as a fraction of the box from the ground. */
function heightOf(rule: string): number {
  const match = /^M0 ([\d.]+)L/.exec(rule);
  if (match === null) throw new Error(`not a rule: ${rule}`);
  return 1 - Number(match[1]) / CHART_HEIGHT;
}

describe('the top of the scale — #3666', () => {
  it.each([
    [0.6, 1.25],
    [1.05, 1.25],
    [1.25, 1.5],
    [1.8, 2],
  ])('a workout peaking at %d tops out at %d', (hardest, top) => {
    expect(profileTopShare(hardest)).toBe(top);
    expect(profileChart([steady(10, hardest)]).topShare).toBe(top);
  });

  it('is never under 125 %, even with no target at all', () => {
    expect(profileTopShare(undefined)).toBe(1.25);
    expect(
      profileChart([{ startsAt: seconds(0), endsAt: seconds(600), from: undefined, to: undefined }])
        .topShare,
    ).toBe(1.25);
  });

  it.each([0.6, 1.05, 1.8])('puts the 100 %% rule inside the box at %d', (hardest) => {
    const chart = profileChart([steady(10, hardest)]);
    const at = heightOf(chart.paths.rule);
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(1);
    expect(at).toBeCloseTo(1 / chart.topShare, 5);
  });

  it('labels 50 %, 100 % and 150 % where they are inside the box, at their heights', () => {
    const low = profileChart([steady(10, 0.6)]);
    expect(low.scale.map(({ label }) => label)).toEqual(['50%', '100%']);
    expect(low.scale.map(({ at }) => at)).toEqual([0.5 / 1.25, 1 / 1.25]);

    const high = profileChart([steady(10, 1.8)]);
    expect(high.scale.map(({ label }) => label)).toEqual(['50%', '100%', '150%']);
    // The 50 % and 150 % rules are drawn as well as labelled; 100 % is the block chart's.
    expect(high.rules.match(/M/g)).toHaveLength(2);
  });

  it('takes no threshold, so it makes no watt figure', () => {
    expect(profileChart.length).toBe(1);
    const chart = profileChart([steady(30, 0.9)]);
    const words = [...chart.scale, ...chart.ticks].map(({ label }) => label).join(' ');
    expect(words).not.toMatch(/\d\s?W\b/);
  });
});

describe('the time axis — #3666', () => {
  it.each([
    [8, 2],
    [45, 10],
    [90, 15],
    [200, 30],
  ])('a %d-minute workout is labelled every %d minutes', (minutes, step) => {
    expect(profileTickStepMinutes(minutes)).toBe(step);
  });

  it.each([1, 8, 10, 45, 60, 90, 120, 200, 600, 5000])(
    'a %d-minute workout has at most eight labels, from 0, each a bare number',
    (minutes) => {
      const ticks = profileTicks(minutes * 60);
      expect(ticks.length).toBeLessThanOrEqual(PROFILE_MAX_TICKS);
      expect(ticks[0]?.minutes).toBe(0);
      expect(ticks.every(({ label }) => /^\d+$/.test(label))).toBe(true);
      for (const tick of ticks) {
        expect(tick.at).toBeGreaterThanOrEqual(0);
        expect(tick.at).toBeLessThanOrEqual(1);
      }
    },
  );

  it('places each label at its minute as a share of the width', () => {
    expect(profileTicks(30 * 60).map(({ label, at }) => [label, at])).toEqual([
      ['0', 0],
      ['5', 5 / 30],
      ['10', 10 / 30],
      ['15', 15 / 30],
      ['20', 20 / 30],
      ['25', 25 / 30],
      ['30', 1],
    ]);
  });

  it.each([30, 40, 45, 200])(
    'on a narrow axis drops every other label of a %d-minute workout, keeping the last',
    (minutes) => {
      const ticks = profileTicks(minutes * 60);
      const kept = ticks.filter(({ thin }) => !thin);
      expect(kept.at(-1)).toBe(ticks.at(-1));
      expect(kept.length).toBe(Math.ceil(ticks.length / 2));
      // No two kept labels are neighbours.
      const indices = kept.map((tick) => ticks.indexOf(tick));
      expect(indices.every((index, at) => at === 0 || index - (indices[at - 1] ?? 0) === 2)).toBe(
        true,
      );
    },
  );

  it('draws an empty workout as its frame: the 100 % rule, and no blocks', () => {
    const chart = profileChart([]);
    expect(chart.paths.bands.every((d) => d === '')).toBe(true);
    expect(heightOf(chart.paths.rule)).toBeCloseTo(1 / 1.25, 5);
    expect(chart.ticks).toEqual([{ minutes: 0, label: '0', at: 0, thin: false }]);
  });
});
