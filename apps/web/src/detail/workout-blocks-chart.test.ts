// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A ride's workout as planned against ridden — #3670: where each block goes,
 * how tall its bar is and in which zone, what a cut-short, skipped or eased
 * block draws, and that nothing is drawn without the ride's own threshold.
 */

import { describe, expect, it } from 'vitest';

import { seconds, thresholdShare, unixSeconds, watts } from '@onyourleft/domain';
import type { WorkoutBlockFact } from '@onyourleft/store';

import { CHART_HEIGHT, CHART_WIDTH } from '../workouts/block-chart';
import { workoutBlocksChart, WORKOUT_BLOCKS_CHART_MAX_SHAPES } from './workout-blocks-chart';
import { FIXTURE_WORKOUT_THRESHOLD, SEVEN_BLOCKS } from './workout-blocks-fixture';

const TOTAL = 3300;

/** Every `M x y` and `L x y` point of a path. */
function points(d: string): (readonly [number, number])[] {
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(
    ([, x, y]) => [Number(x), Number(y)] as const,
  );
}

/** A bar's subpaths: `M x0 ground L x0 top L x1 top L x1 ground Z`. */
function rectangles(d: string): { x0: number; x1: number; top: number }[] {
  return d
    .split('Z')
    .filter((piece) => piece !== '')
    .map((piece) => {
      const [first, second, third] = points(piece);
      return { x0: first?.[0] ?? NaN, top: second?.[1] ?? NaN, x1: third?.[0] ?? NaN };
    });
}

const chart = () => {
  const drawn = workoutBlocksChart(SEVEN_BLOCKS, FIXTURE_WORKOUT_THRESHOLD);
  if (drawn === undefined) throw new Error('drew nothing');
  return drawn;
};

const x = (seconds: number): number => (seconds / TOTAL) * CHART_WIDTH;

describe('a ride’s workout blocks as planned against ridden — #3670', () => {
  it('gives each block a width proportional to its PLANNED length; a skipped block keeps its width', () => {
    const { numbers } = chart();
    const starts = [0, 600, 900, 1500, 2100, 2700, 3000];
    const lengths = [600, 300, 600, 600, 600, 300, 300];
    expect(numbers.map(({ number }) => number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    numbers.forEach(({ at }, index) => {
      const middle = (starts[index] ?? 0) + (lengths[index] ?? 0) / 2;
      expect(at).toBeCloseTo(middle / TOTAL, 6);
    });
    // The skipped steady block's dashed outline spans its full planned width.
    const dashed = points(chart().skipped);
    expect(dashed[0]?.[0]).toBeCloseTo(x(2700), 1);
    expect(dashed.at(-1)?.[0]).toBeCloseTo(x(3000), 1);
  });

  it('draws a bar at averagePower / threshold on the scale, in the zone of THAT share', () => {
    const drawn = chart();
    // Hardest: the intervals' 110 %, so the top is 125 %.
    expect(drawn.topShare).toBe(1.25);
    const y = (share: number): number => CHART_HEIGHT - (share / 1.25) * CHART_HEIGHT;
    // 150 / 250 = 60 %: zone 2. 190 / 250 = 76 %: zone 3, though the ramp's plan
    // reaches 90 %; 200 / 250 = 80 %: zone 3, though its hard steps are 110 %.
    const endurance = rectangles(drawn.bars[1] ?? '');
    const tempo = rectangles(drawn.bars[2] ?? '');
    expect(endurance.map(({ top }) => top)).toEqual(
      [y(0.6), y(0.68)].map((v) => Math.round(v * 100) / 100),
    );
    expect(tempo.map(({ top }) => top)).toEqual(
      [y(0.76), y(0.8)].map((v) => Math.round(v * 100) / 100),
    );
    // 240 / 250 = 96 %: zone 4, the threshold zone.
    expect(rectangles(drawn.bars[3] ?? '').map(({ top }) => top)).toEqual([
      Math.round(y(0.96) * 100) / 100,
    ]);
    expect(drawn.bars.filter((d) => d !== '')).toHaveLength(3);
  });

  it('cut short: the bar spans movingTime / planned and is hatched; skipped: no bar, a dashed outline', () => {
    const drawn = chart();
    const [cut] = rectangles(drawn.bars[3] ?? '');
    expect(cut?.x0).toBeCloseTo(x(1500), 1);
    // 300 s ridden of 600 planned: half the block's width.
    expect(cut?.x1).toBeCloseTo(x(1800), 1);
    const hatch = points(drawn.hatch);
    expect(hatch.length).toBeGreaterThan(4);
    expect(hatch.every(([px]) => px >= x(1500) - 0.01 && px <= x(1800) + 0.01)).toBe(true);
    // No bar starts inside either skipped block.
    const starts = drawn.bars.flatMap((d) => rectangles(d).map(({ x0 }) => x0));
    expect(starts.some((px) => px >= x(2700) - 0.01)).toBe(false);
    expect(drawn.skipped).not.toBe('');
    expect(drawn.drawn).toEqual({ cutShort: true, skipped: true, eased: true, hold: true });
  });

  it('marks the eased block with a chevron over its bar, and no other', () => {
    const drawn = chart();
    const chevron = points(drawn.chevrons);
    expect(chevron).toHaveLength(3);
    const [left, tip, right] = chevron;
    // Pointing down, over the middle of the cut-short bar, above its top.
    expect(tip?.[0]).toBeCloseTo((x(1500) + x(1800)) / 2, 1);
    expect(tip?.[1]).toBeGreaterThan(left?.[1] ?? Infinity);
    expect(tip?.[1]).toBeGreaterThan(right?.[1] ?? Infinity);
    const [cut] = rectangles(drawn.bars[3] ?? '');
    expect(tip?.[1]).toBeLessThan(cut?.top ?? -Infinity);
  });

  it('draws a heart-rate hold at its starting share with a dotted top', () => {
    const drawn = chart();
    const y = CHART_HEIGHT - (0.65 / 1.25) * CHART_HEIGHT;
    expect(points(drawn.hold)).toEqual([
      [Math.round(x(2100) * 100) / 100, Math.round(y * 100) / 100],
      [Math.round(x(2700) * 100) / 100, Math.round(y * 100) / 100],
    ]);
  });

  it('draws no chart without the ride’s own threshold, and takes no other', () => {
    expect(workoutBlocksChart(SEVEN_BLOCKS, undefined)).toBeUndefined();
    expect(workoutBlocksChart([], FIXTURE_WORKOUT_THRESHOLD)).toBeUndefined();
    // Two parameters: the blocks and the ride's threshold. Nothing reads another.
    expect(workoutBlocksChart.length).toBe(2);
  });

  it('puts the scale’s top the next 25 % above the hardest of plan and result', () => {
    const hard: WorkoutBlockFact = {
      outcome: 'ridden',
      block: { kind: 'steady', seconds: seconds(60), target: thresholdShare(0.6) },
      startedAt: unixSeconds(1),
      elapsedTime: seconds(60),
      movingTime: seconds(60),
      // 450 W of 250: 180 %, well past a plan of 60 %.
      averagePower: watts(450),
    };
    expect(workoutBlocksChart([hard], watts(250))?.topShare).toBe(2);
    expect(workoutBlocksChart([hard], watts(250))?.scale.map(({ label }) => label)).toEqual([
      '50%',
      '100%',
      '150%',
    ]);
  });

  it('is a bounded number of paths, and of numbers, for 1,000 blocks', () => {
    const many = Array.from({ length: 1000 }, (_, index): WorkoutBlockFact => {
      const fact = SEVEN_BLOCKS[index % SEVEN_BLOCKS.length];
      if (fact === undefined) throw new Error('no fixture block');
      return fact;
    });
    const drawn = workoutBlocksChart(many, FIXTURE_WORKOUT_THRESHOLD);
    if (drawn === undefined) throw new Error('drew nothing');
    const paths = [
      ...drawn.bars,
      drawn.plan,
      drawn.skipped,
      drawn.hold,
      drawn.hatch,
      drawn.chevrons,
      drawn.rules,
      drawn.threshold,
    ].filter((d) => d !== '');
    expect(paths.length).toBeLessThanOrEqual(WORKOUT_BLOCKS_CHART_MAX_SHAPES);
    // Binned to at most 240 stretches: never one subpath per block.
    expect(drawn.bars.join('').split('Z').length - 1).toBeLessThanOrEqual(240);
    expect(drawn.numbers.length).toBeLessThanOrEqual(40);
  });
});
