// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The artefact pass over a preset's heights — #4404. Every profile here is
 * arithmetic, a road of so many metres with heights a function of distance
 * along it, so no test reads a real road's heights; `shipped-steps.test.ts`
 * reads the shipped files.
 */

import { describe, expect, it } from 'vitest';

import {
  ARTEFACT_EXCESS,
  ARTEFACT_LONGEST_METRES,
  artefactSteps,
  removeArtefacts,
  RETURN_METRES,
  steepestExcess,
  stepExcesses,
} from './artefacts';

/** Points every `spacing` metres over `length` metres, and the heights `height` gives them. */
function road(
  length: number,
  height: (along: number) => number,
  spacing = 12,
): { readonly along: number[]; readonly heights: number[] } {
  const along: number[] = [];
  for (let at = 0; at <= length; at += spacing) along.push(at);
  return { along, heights: along.map(height) };
}

/** A steady 5 % climb from 500 m. */
const climb = (along: number): number => 500 + 0.05 * along;

/** Every height on `line`; or, given a `within`, no further from it than that, every step in bounds. */
function expectOn(
  heights: readonly number[],
  along: readonly number[],
  line: (along: number) => number,
  within?: number,
): void {
  heights.forEach((height, at) => {
    const label = `the height at ${String(along[at])} m`;
    const expected = line(along[at] as number);
    if (within === undefined) expect(height, label).toBeCloseTo(expected, 6);
    else expect(Math.abs(height - expected), label).toBeLessThanOrEqual(within + 1e-9);
  });
  if (within !== undefined) {
    expect(Math.abs(steepestExcess(heights, along).excess)).toBeLessThanOrEqual(ARTEFACT_EXCESS);
  }
}

describe('stepExcesses — #4404', () => {
  it('holds each step against the 100 m round it, and a steady grade has no excess', () => {
    const { along, heights } = road(1200, climb);
    const excesses = stepExcesses(heights, along);
    expect(excesses).toHaveLength(heights.length);
    for (const excess of excesses) expect(excess).toBeCloseTo(0, 9);
  });

  it('takes a step shorter than the 10 m grid as 10 m long, as the trainer rides it', () => {
    const along = [0, 50, 100, 101, 150, 200];
    const heights = [0, 0, 0, 1.2, 1.2, 1.2];
    // 1.2 m over a 1 m step is 120 %, but over the 10 m grid the game rides it on, 12 %.
    const excess = stepExcesses(heights, along)[3] as number;
    expect(excess).toBeLessThan(0.12);
    expect(excess).toBeGreaterThan(0.1);
  });
});

describe('removeArtefacts — #4404', () => {
  it('interpolates across a stretch the model raised between two jumps, forward', () => {
    // A 600 m stretch sampled 20 m above the road, from 900 to 1500 m.
    const { along, heights } = road(3000, (at) => climb(at) + (at > 900 && at < 1500 ? 20 : 0));
    const out = removeArtefacts(heights, along);
    expectOn(out.heights, along, climb);
    expect(out.repaired).toBeGreaterThan(0);
    expect(Math.abs(steepestExcess(out.heights, along).excess)).toBeLessThanOrEqual(
      ARTEFACT_EXCESS,
    );
  });

  it('takes out a one-point spike and a one-point dip, and touches nothing else', () => {
    const { along, heights } = road(2000, climb);
    heights[40] = (heights[40] as number) + 4;
    heights[100] = (heights[100] as number) - 3;
    const out = removeArtefacts(heights, along);
    expectOn(out.heights, along, climb);
    expect(out.repaired).toBe(2);
  });

  it('takes out a hump with a sharp edge and a slow return, to where it is back within 1 m', () => {
    // Up 15 m in one step at 1000 m, back down to the road over the next 300 m.
    const hump = (at: number): number =>
      at > 1000 && at < 1300 ? 15 * (1 - (at - 1000) / 300) : 0;
    const { along, heights } = road(3000, (at) => climb(at) + hump(at));
    const out = removeArtefacts(heights, along);
    expectOn(out.heights, along, climb, RETURN_METRES);
    // The road before the edge keeps every height it had.
    along.forEach((metres, at) => {
      if (metres <= 1000) expect(out.heights[at]).toBe(heights[at]);
    });
  });

  it('reads backward for a drift that comes back in one step, which nothing ahead can end', () => {
    // Away from the road over 300 m, then back onto it in one step at 1300 m.
    const drift = (at: number): number => (at > 1000 && at < 1300 ? 15 * ((at - 1000) / 300) : 0);
    const { along, heights } = road(3000, (at) => climb(at) - drift(at));
    expectOn(removeArtefacts(heights, along).heights, along, climb, RETURN_METRES);
  });

  it('carries the grade beside it out to a first or a last point that samples the wrong ground', () => {
    const { along, heights } = road(2000, climb);
    heights[0] = (heights[0] as number) + 3.5;
    heights[heights.length - 1] = (heights.at(-1) as number) - 4;
    expectOn(removeArtefacts(heights, along).heights, along, climb);
  });

  it('spreads a step that never comes back over 50 m either side, and no further', () => {
    // A road that is level, then 5 m higher and level again: no point within
    // ARTEFACT_LONGEST_METRES either way is back on either side's line.
    const length = 4 * ARTEFACT_LONGEST_METRES;
    const step = (at: number): number => (at >= length / 2 ? 5 : 0);
    const { along, heights } = road(length, step, 10);
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(1);
    const changed = along.filter((_, at) => out.heights[at] !== heights[at]);
    expect(Math.min(...changed)).toBeGreaterThanOrEqual(length / 2 - 60);
    expect(Math.max(...changed)).toBeLessThanOrEqual(length / 2 + 60);
    expect(Math.abs(steepestExcess(out.heights, along).excess)).toBeLessThanOrEqual(
      ARTEFACT_EXCESS,
    );
  });

  it('never flattens a real ramp: a 20 % pitch out of a 3 % road, all at once, is left as it is', () => {
    const pitch = (at: number): number => (at < 1000 ? 0.03 * at : 30 + 0.2 * (at - 1000));
    const { along, heights } = road(1500, pitch);
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(0);
    expect(out.heights).toStrictEqual(heights);
  });

  // Shapes too gradual on one side, or both, to leave the 50 m grade either
  // side of their steepest step by more than the bound — the 50 m is set by
  // their own other steps — so they are caught because they come back.
  it.each([
    ['a hump two steps up and two down', [1.0, 2.6, 1.0]],
    ['a V-shaped dip two steps down and two up', [-1.0, -2.6, -1.0]],
    ['a dip three steps down and two up', [-1.0, -2.0, -2.9, -1.2]],
  ])('takes out %s, which comes back to the road within 200 m', (_, offsets) => {
    const { along, heights } = road(2400, climb);
    offsets.forEach((offset, at) => {
      heights[100 + at] = (heights[100 + at] as number) + offset;
    });
    // At 1200 m, with a step over the bound against the 100 m round it.
    expect(Math.abs(steepestExcess(heights, along).excess)).toBeGreaterThan(ARTEFACT_EXCESS);
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBeGreaterThan(0);
    expect(artefactSteps(out.heights, along)).toStrictEqual([]);
    expect(Math.abs(steepestExcess(out.heights, along).excess)).toBeLessThanOrEqual(
      ARTEFACT_EXCESS,
    );
    // The road more than 200 m either side keeps every height it had.
    along.forEach((metres, at) => {
      if (Math.abs(metres - 1220) > 200) expect(out.heights[at]).toBe(heights[at]);
    });
  });

  it('joins two repairs two raw steps apart into one, so no kink is left between them', () => {
    // 10 m up from 1200 m and 10 m down from 1356 m, each over 120 m, with the
    // two points between them 0.9 m over and 0.5 m under the road: each
    // repair ends within RETURN_METRES of it, and the kink between them is
    // not an artefact on its own.
    const { along, heights } = road(3600, (at) => {
      const box = at >= 1200 && at < 1320 ? 10 : at > 1344 && at < 1464 ? -10 : 0;
      const seam = at === 1320 ? 0.9 : at === 1332 ? -0.5 : 0;
      return climb(at) + box + seam;
    });
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(2);
    expectOn(out.heights, along, climb);
  });

  it('leaves three raw steps of road between two repairs as they are: two raw steps is the most it joins', () => {
    // As above, but four points between the raised and the lowered stretch,
    // 0.5 m over and under the road by turns: three raw steps, not a seam.
    const seam = [0.5, -0.5, 0.5, -0.5];
    const { along, heights } = road(3600, (at) => {
      const box = at >= 1200 && at < 1320 ? 10 : at >= 1368 && at < 1488 ? -10 : 0;
      const between = at >= 1320 && at < 1368 ? (seam[(at - 1320) / 12] as number) : 0;
      return climb(at) + box + between;
    });
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(2);
    // The two points inside the three steps keep the heights they had.
    for (const metres of [1332, 1344]) {
      const at = along.indexOf(metres);
      expect(out.heights[at], `the height at ${String(metres)} m`).toBe(heights[at]);
    }
  });

  it('joins a stretch overlapping or touching the one before it into that one before joining on', () => {
    // A raised stretch whose repair ends 0.9 m over the road, a lowered one
    // whose repair starts there, and, one raw step on, a raised one again:
    // the join must run from the first stretch's start, or a kink is left.
    const offset = (point: number): number => {
      if (point >= 100 && point <= 109) return 10;
      if (point >= 111 && point <= 120) return -10;
      if (point >= 123 && point <= 132) return 10;
      return ({ 110: 0.9, 121: -0.5, 122: 0.5 } as Record<number, number>)[point] ?? 0;
    };
    const along = Array.from({ length: 300 }, (_, point) => point * 12);
    const heights = along.map((metres, point) => climb(metres) + offset(point));
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(4);
    expectOn(out.heights, along, climb);
  });

  it('looks again after a join, and repairs an artefact step the join leaves', () => {
    // A 5 % climb sampled every 13 m with a spike or a dip on one point in
    // five, from a fixed seed: arithmetic, no road. On this profile a join
    // drags a step just outside it over the bound, and only a further round
    // takes it out. `afterJoin` proves that it still does (#4418): were the
    // seed or the thresholds to change so that no join leaves a step, this
    // case would no longer test the look-again, and goes red saying so.
    let seed = 30;
    const random = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const along = Array.from({ length: 200 }, (_, at) => at * 13);
    const heights = along.map(
      (metres) =>
        100 + metres * 0.05 + (random() < 0.2 ? (random() - 0.5) * 16 : 0) + random() * 0.3,
    );
    const out = removeArtefacts(heights, along);
    expect(out.afterJoin).toBeGreaterThan(0);
    expect(artefactSteps(out.heights, along)).toStrictEqual([]);
    expect(removeArtefacts(out.heights, along).repaired).toBe(0);
  });

  it('counts no repair after a join on a profile no join changes', () => {
    // #4418: the spiked climb above repairs one point and joins nothing.
    const along = Array.from({ length: 200 }, (_, at) => at * 12);
    const heights = along.map((metres, at) => 100 + metres * 0.05 + (at === 100 ? 8 : 0));
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(1);
    expect(out.afterJoin).toBe(0);
  });

  // A change of grade carries on one side's grade, however sharp, so it is
  // not an artefact. Each turns at 1008 m, on a point (the 12 m spacing), so
  // the step either side of it is wholly on one grade: the sharpest the
  // profile can be sampled.
  it.each([
    ['a +14 % to −14 % crest', (at: number): number => 500 + 0.14 * (1008 - Math.abs(at - 1008))],
    ['a −14 % to +14 % valley', (at: number): number => 500 + 0.14 * Math.abs(at - 1008)],
    [
      'a 72 m ramp at 30 % up to a level top 300 m long, and the same down off it',
      (at: number): number =>
        500 + Math.min(0.3 * Math.max(0, at - 1008), 21.6, 0.3 * Math.max(0, 1452 - at)),
    ],
    [
      'a level road that turns into a 30 % wall',
      (at: number): number => 500 + 0.3 * Math.max(0, at - 1008),
    ],
  ])('never touches a real change of grade: %s is left byte-identical', (_, height) => {
    const { along, heights } = road(2016, height);
    // The turn is over the bound against the 100 m round it…
    expect(Math.abs(steepestExcess(heights, along).excess)).toBeGreaterThan(ARTEFACT_EXCESS);
    // …but it is not an artefact, and the pass leaves every height as it was.
    expect(artefactSteps(heights, along)).toStrictEqual([]);
    const out = removeArtefacts(heights, along);
    expect(out.repaired).toBe(0);
    expect(out.heights).toStrictEqual(heights);
  });

  it('ends on a profile of nothing but noise, with every step in bounds', () => {
    const { along, heights } = road(2000, (at) => ((at / 12) % 2 === 0 ? 0 : 6));
    const out = removeArtefacts(heights, along);
    expect(out.heights).toHaveLength(heights.length);
    expect(Math.abs(steepestExcess(out.heights, along).excess)).toBeLessThanOrEqual(
      ARTEFACT_EXCESS,
    );
  });

  it('refuses heights and distances of different lengths', () => {
    expect(() => removeArtefacts([1, 2, 3], [0, 10])).toThrow(/same length/);
  });
});
