// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A ride's workout as planned against what was ridden — #3670: each block's
 * target as an outline, and the rider's average power in it as a bar, on one
 * scale of shares of threshold.
 *
 * Pure, for `workouts/block-chart.ts`' reason: what the picture claims is a
 * decision worth testing on its own, and its cost in the DOM is a count a
 * test can make.
 *
 * ## One scale, and the threshold the ride was ridden at
 *
 * A block's target is a share of threshold and its result is watts. They are
 * put on one scale by the threshold the trainer was sent each share of THAT
 * day, which the ride keeps (`packages/store` §`RideFacts.workoutThreshold`).
 * ⚠️ **No other threshold is an input.** The rider's threshold today may not
 * be the one the ride had, and a picture drawn against it would state a
 * comparison the ride never had; a ride with no threshold of its own draws no
 * chart at all ({@link workoutBlocksChart} returns `undefined`).
 *
 * ## What is drawn
 *
 * - **Width is each block's PLANNED length**, so the picture is the plan's
 *   shape and a skipped block keeps its place.
 * - **The plan** is an outline: the block's own profile (a ramp a slope, an
 *   intervals block its hard and easy steps), dashed for a skipped block and
 *   with a dotted top for a heart-rate hold, which has no fixed target and is
 *   drawn at its starting share. A free ride has no target and no outline.
 * - **The result** is a bar at `averagePower / threshold`, filled in the zone
 *   of that share (`bandOf`, never the plan's zone). A cut-short block's bar
 *   spans `movingTime / planned` of its width and is hatched; a skipped block,
 *   or one with no power reading, has none.
 * - **An eased block** has a small downward chevron over its bar.
 * - **The scale**: its top is the next 25 % above the hardest of plan and
 *   result, never under 125 %, with rules at 50 %, 100 % and 150 % inside it.
 *
 * ## Bounded
 *
 * One path per zone for bars, and one each for the plan's three outlines, the
 * hatching, the chevrons and the rules: {@link WORKOUT_BLOCKS_CHART_MAX_SHAPES}
 * whatever the ride. A ride of more than {@link BLOCK_CHART_MAX_BARS} blocks is
 * drawn as that many bins of consecutive blocks, as the block chart bins.
 */

import { expandWorkout, POWER_ZONE_LOWER_FRACTIONS, type Watts } from '@onyourleft/domain';
import type { WorkoutBlockFact } from '@onyourleft/store';

import {
  bandOf,
  BLOCK_CHART_MAX_BARS,
  CHART_HEIGHT,
  CHART_WIDTH,
  hatched,
} from '../workouts/block-chart';

/** Bars by zone, the plan's three outlines, hatching, chevrons, two rules and threshold's. */
export const WORKOUT_BLOCKS_CHART_MAX_SHAPES = POWER_ZONE_LOWER_FRACTIONS.length + 8;

/** The scale's top moves in quarters of threshold, and is never under 125 %. */
const SCALE_STEP = 0.25;
const MIN_TOP_SHARE = 1.25;
/** The shares a rule is drawn and labelled at, where they are inside the box. */
const RULE_SHARES: readonly number[] = [0.5, 1, 1.5];

/** How wide and tall an eased block's chevron is, in drawing units. */
const CHEVRON_HALF_WIDTH = 6;
const CHEVRON_HEIGHT = 6;
/** How far above the bar's top the chevron's point sits. */
const CHEVRON_GAP = 3;

/** What one stretch of the chart says: a block, or a bin of consecutive blocks. */
interface Unit {
  /** Its planned length, in seconds. */
  readonly planned: number;
  /** The plan's profile across it, as `[fraction of its width, share]` points; empty for no target. */
  readonly plan: readonly (readonly [number, number])[];
  readonly skipped: boolean;
  readonly hold: boolean;
  /** Average power as a share of threshold, or `undefined` for no bar. */
  readonly share: number | undefined;
  /** How much of its width the bar spans. */
  readonly filled: number;
  readonly cutShort: boolean;
  readonly eased: boolean;
}

/** One block number under the chart. */
export interface BlockNumber {
  /** As the table's first column numbers it, from 1. */
  readonly number: number;
  /** The middle of its stretch, as a fraction of the width. */
  readonly at: number;
}

/** One labelled rule. */
export interface ScaleMark {
  readonly label: string;
  /** Its height, as a fraction of the box from the ground. */
  readonly at: number;
}

/** The chart, as path data. An empty string is a shape with nothing to draw. */
export interface WorkoutBlocksChart {
  /** One path per zone, lowest first: the bars. */
  readonly bars: readonly string[];
  /** The plan's outline for blocks ridden or cut short, solid. */
  readonly plan: string;
  /** The plan's outline for skipped blocks, dashed. */
  readonly skipped: string;
  /** The plan's top for heart-rate holds, dotted. */
  readonly hold: string;
  /** The hatching over cut-short bars. */
  readonly hatch: string;
  /** The chevrons over eased bars. */
  readonly chevrons: string;
  /** The rules at 50 % and 150 %, where inside the box. */
  readonly rules: string;
  /** The dashed rule at 100 %. */
  readonly threshold: string;
  readonly topShare: number;
  readonly scale: readonly ScaleMark[];
  readonly numbers: readonly BlockNumber[];
  /** What the legend needs to name: only what is drawn. */
  readonly drawn: {
    readonly cutShort: boolean;
    readonly skipped: boolean;
    readonly eased: boolean;
    readonly hold: boolean;
  };
}

/** A number for a path, to two decimal places and no more. */
function coordinate(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The top of the scale for `hardest`: the next step strictly above it, never under 125 %. */
export function topShareFor(hardest: number): number {
  if (!Number.isFinite(hardest)) return MIN_TOP_SHARE;
  const steps = Math.floor(Math.round((hardest / SCALE_STEP) * 1e6) / 1e6) + 1;
  return Math.max(MIN_TOP_SHARE, steps * SCALE_STEP);
}

/** One saved block as a stretch of the chart, or `undefined` if its plan cannot be expanded. */
function unitOf(fact: WorkoutBlockFact, threshold: number): Unit | undefined {
  let timeline;
  try {
    timeline = expandWorkout({ name: '', blocks: [fact.block] });
  } catch {
    return undefined;
  }
  const planned = timeline.totalSeconds;
  if (!(planned > 0)) return undefined;
  const plan: [number, number][] = [];
  for (const segment of timeline.segments) {
    if (segment.from === undefined || segment.to === undefined) continue;
    plan.push([segment.startsAt / planned, segment.from], [segment.endsAt / planned, segment.to]);
  }
  const ridden = fact.outcome !== 'skipped';
  const power = ridden ? fact.averagePower : undefined;
  const share =
    power !== undefined && Number.isFinite(power) && power >= 0 ? power / threshold : undefined;
  const cutShort = fact.outcome === 'cut-short';
  return {
    planned,
    plan,
    skipped: !ridden,
    hold: fact.block.kind === 'heart-rate-hold',
    share,
    filled: cutShort ? Math.min(1, Math.max(0, fact.movingTime / planned)) : 1,
    cutShort,
    eased: ridden && fact.eased === true,
  };
}

/**
 * Consecutive units as one — a ride of more than {@link BLOCK_CHART_MAX_BARS}
 * blocks. Flat at the time-weighted mean of what is in it.
 */
function binOf(units: readonly Unit[]): Unit {
  const planned = units.reduce((sum, unit) => sum + unit.planned, 0);
  const mean = (pick: (unit: Unit) => number | undefined, weight: (unit: Unit) => number) => {
    let total = 0;
    let weights = 0;
    for (const unit of units) {
      const value = pick(unit);
      if (value === undefined) continue;
      total += value * weight(unit);
      weights += weight(unit);
    }
    return weights > 0 ? total / weights : undefined;
  };
  const planShare = mean(
    (unit) =>
      unit.plan.length === 0
        ? undefined
        : unit.plan.reduce((sum, [, share]) => sum + share, 0) / unit.plan.length,
    (unit) => unit.planned,
  );
  const ridden = units.filter((unit) => !unit.skipped);
  const share = mean(
    (unit) => unit.share,
    (unit) => unit.planned * unit.filled,
  );
  const filled =
    planned > 0 ? units.reduce((sum, unit) => sum + unit.planned * unit.filled, 0) / planned : 0;
  return {
    planned,
    plan:
      planShare === undefined
        ? []
        : [
            [0, planShare],
            [1, planShare],
          ],
    skipped: ridden.length === 0,
    hold: units.every((unit) => unit.hold),
    share: ridden.length === 0 ? undefined : share,
    filled: ridden.length === 0 ? 0 : filled,
    cutShort: units.some((unit) => unit.cutShort),
    eased: units.some((unit) => unit.eased),
  };
}

/** The block numbers' step: every block up to 40, then the fewest a ladder allows. */
function numberStep(count: number): number {
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500]) {
    if (count / step <= 40) return step;
  }
  return Math.ceil(count / 40);
}

/**
 * The chart for a ride's workout blocks — #3670 — against the threshold the
 * ride recorded, or `undefined` where it has none or nothing can be drawn.
 * It takes no other threshold.
 */
export function workoutBlocksChart(
  facts: readonly WorkoutBlockFact[],
  threshold: Watts | undefined,
): WorkoutBlocksChart | undefined {
  if (threshold === undefined || !(threshold > 0) || facts.length === 0) return undefined;
  const each = facts.map((fact) => unitOf(fact, threshold));
  // Numbered by the TABLE's rows, so a unit that cannot be drawn keeps its number's place.
  const numbered = each.flatMap((unit, index) =>
    unit === undefined ? [] : [{ unit, number: index + 1 }],
  );
  if (numbered.length === 0) return undefined;

  // Bins of consecutive blocks past the bound; a bin is numbered by its first block.
  const binSize = Math.ceil(numbered.length / BLOCK_CHART_MAX_BARS);
  const units: { unit: Unit; number: number }[] = [];
  for (let start = 0; start < numbered.length; start += binSize) {
    const slice = numbered.slice(start, start + binSize);
    const first = slice[0];
    if (first === undefined) continue;
    units.push(
      slice.length === 1
        ? first
        : { unit: binOf(slice.map(({ unit }) => unit)), number: first.number },
    );
  }

  const total = units.reduce((sum, { unit }) => sum + unit.planned, 0);
  const hardest = units.reduce(
    (most, { unit }) => Math.max(most, unit.share ?? 0, ...unit.plan.map(([, share]) => share)),
    0,
  );
  const topShare = topShareFor(hardest);
  const y = (share: number): number =>
    CHART_HEIGHT - (Math.min(share, topShare) / topShare) * CHART_HEIGHT;
  const ground = coordinate(CHART_HEIGHT);

  const bars: string[][] = POWER_ZONE_LOWER_FRACTIONS.map(() => []);
  const plan: string[] = [];
  const skipped: string[] = [];
  const hold: string[] = [];
  const hatch: string[] = [];
  const chevrons: string[] = [];
  const numbers: BlockNumber[] = [];
  const step = numberStep(units.length);

  let elapsed = 0;
  units.forEach(({ unit, number }, index) => {
    const x0 = (elapsed / total) * CHART_WIDTH;
    elapsed += unit.planned;
    const x1 = (elapsed / total) * CHART_WIDTH;
    const width = x1 - x0;
    if (index % step === 0) numbers.push({ number, at: (x0 + x1) / 2 / CHART_WIDTH });

    if (unit.share !== undefined && unit.filled > 0) {
      const right = x0 + width * unit.filled;
      const top = y(unit.share);
      bars[bandOf(unit.share)]?.push(
        `M${coordinate(x0)} ${ground}L${coordinate(x0)} ${coordinate(top)}L${coordinate(right)} ${coordinate(top)}L${coordinate(right)} ${ground}Z`,
      );
      if (unit.cutShort) hatch.push(hatched(x0, right, top));
      if (unit.eased) {
        const middle = (x0 + right) / 2;
        const tip = top - CHEVRON_GAP;
        chevrons.push(
          `M${coordinate(middle - CHEVRON_HALF_WIDTH)} ${coordinate(tip - CHEVRON_HEIGHT)}L${coordinate(middle)} ${coordinate(tip)}L${coordinate(middle + CHEVRON_HALF_WIDTH)} ${coordinate(tip - CHEVRON_HEIGHT)}`,
        );
      }
    }

    if (unit.plan.length > 0) {
      const points = unit.plan.map(
        ([at, share]) => `${coordinate(x0 + width * at)} ${coordinate(y(share))}`,
      );
      const outline = `M${coordinate(x0)} ${ground}L${points.join('L')}L${coordinate(x1)} ${ground}`;
      if (unit.skipped) skipped.push(outline);
      else if (unit.hold) {
        // The sides solid, the top dotted: a hold has no fixed target.
        const [, first] = unit.plan[0] ?? [0, 0];
        plan.push(
          `M${coordinate(x0)} ${ground}L${coordinate(x0)} ${coordinate(y(first))}M${coordinate(x1)} ${coordinate(y(first))}L${coordinate(x1)} ${ground}`,
        );
        hold.push(
          `M${coordinate(x0)} ${coordinate(y(first))}L${coordinate(x1)} ${coordinate(y(first))}`,
        );
      } else plan.push(outline);
    }
  });

  const line = (share: number): string =>
    `M0 ${coordinate(y(share))}L${coordinate(CHART_WIDTH)} ${coordinate(y(share))}`;
  const inside = RULE_SHARES.filter((share) => share < topShare);
  return {
    bars: bars.map((pieces) => pieces.join('')),
    plan: plan.join(''),
    skipped: skipped.join(''),
    hold: hold.join(''),
    hatch: hatch.join(''),
    chevrons: chevrons.join(''),
    rules: inside
      .filter((share) => share !== 1)
      .map(line)
      .join(''),
    threshold: line(1),
    topShare,
    scale: inside.map((share) => ({
      label: `${String(Math.round(share * 100))}%`,
      at: share / topShare,
    })),
    numbers,
    drawn: {
      cutShort: hatch.length > 0,
      skipped: skipped.length > 0,
      eased: chevrons.length > 0,
      hold: hold.length > 0,
    },
  };
}
