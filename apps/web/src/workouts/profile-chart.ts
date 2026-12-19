// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A workout's profile with its scale and its time axis — #3666.
 *
 * The block chart (`block-chart.ts`) is the drawing; this is what a rider
 * reads it against: rules at 50 %, 100 % and 150 % of threshold, each with
 * its number in a gutter beside the drawing, and the minutes under it. Pure,
 * for `block-chart.ts`'s reason: where the top of the scale goes and how far
 * apart the minutes are are decisions a test can hold on their own.
 *
 * ## Shares of threshold only
 *
 * ⚠️ **No watt figure.** Workouts holds no threshold (`library.ts` §`WorkoutRow`'s
 * rule), so every number this module makes is a percentage of the rider's own
 * threshold or a number of minutes. A threshold is not an input here, and the
 * signature of {@link profileChart} is what keeps it that way.
 *
 * ## The scale
 *
 * The top is the next step of {@link PROFILE_SCALE_STEP} above the hardest
 * target, and never under {@link PROFILE_MIN_TOP_SHARE}, so the 100 % rule is
 * always inside the box with room above it, and a sprint at 180 % still fits
 * (its top is 200 %). The rules are drawn at each of {@link PROFILE_RULE_SHARES}
 * that is inside the box: at most three.
 *
 * ## The time axis
 *
 * The step is chosen by the workout's length — 1 minute up to 10, 5 up to 60,
 * 10 up to 120, 30 beyond — and then widened along {@link TICK_LADDER_MINUTES}
 * until at most {@link PROFILE_MAX_TICKS} labels fit, so a 45-minute workout
 * is labelled every 10 minutes rather than crowded every 5.
 */

import {
  blockChartPaths,
  CHART_HEIGHT,
  CHART_WIDTH,
  type BlockChartPaths,
  type BlockChartSegment,
} from './block-chart';

/** The scale's top moves in quarters of threshold. */
export const PROFILE_SCALE_STEP = 0.25;

/** The lowest top the scale has: room above the 100 % rule on an easy workout. */
export const PROFILE_MIN_TOP_SHARE = 1.25;

/** The shares a rule is drawn and labelled at, where they are inside the box. */
export const PROFILE_RULE_SHARES: readonly number[] = [0.5, 1, 1.5];

/** The most minute labels under the drawing. */
export const PROFILE_MAX_TICKS = 8;

/** The steps a time axis may take, in minutes, smallest first; past the end it doubles. */
const TICK_LADDER_MINUTES: readonly number[] = [1, 2, 5, 10, 15, 20, 30, 60, 90, 120, 180, 240];

/** One labelled rule: its share, its words, and its height as a fraction of the box from the ground. */
export interface ProfileRule {
  readonly share: number;
  readonly label: string;
  readonly at: number;
}

/** One minute label: its minute, its words, and its place as a fraction of the width. */
export interface ProfileTick {
  readonly minutes: number;
  readonly label: string;
  readonly at: number;
  /**
   * Dropped where the axis is narrow for its text (a phone at twice the text
   * size): every other label, counted back from the last, so the end of the
   * workout is always labelled (`theme.css` §"THE WORKOUT PROFILE").
   */
  readonly thin: boolean;
}

/** The profile as a component draws it. */
export interface ProfileChartModel {
  /**
   * The block chart's paths on this scale. Its `rule` (the dashed 100 %) is
   * always set, so an empty workout still draws its frame (#3671).
   */
  readonly paths: BlockChartPaths;
  /** The share of threshold the top of the box stands for. */
  readonly topShare: number;
  /** The rules at 50 % and 150 % (the 100 % one is the block chart's), as path data. */
  readonly rules: string;
  /** Every labelled rule, 100 % among them, lowest first. */
  readonly scale: readonly ProfileRule[];
  /** The minute labels, earliest first. */
  readonly ticks: readonly ProfileTick[];
}

/**
 * The top of the scale for a workout whose hardest target is `hardest`: the
 * next {@link PROFILE_SCALE_STEP} strictly above it, never under
 * {@link PROFILE_MIN_TOP_SHARE}. `undefined` (all free riding, or nothing yet)
 * is the lowest top.
 */
export function profileTopShare(hardest: number | undefined): number {
  if (hardest === undefined || !Number.isFinite(hardest)) return PROFILE_MIN_TOP_SHARE;
  // A whole number of steps first, so 1.25 is five steps and not 4.999….
  const steps = Math.floor(Math.round((hardest / PROFILE_SCALE_STEP) * 1e6) / 1e6) + 1;
  return Math.max(PROFILE_MIN_TOP_SHARE, steps * PROFILE_SCALE_STEP);
}

/** The minutes between two labels on a workout `totalMinutes` long. */
export function profileTickStepMinutes(totalMinutes: number): number {
  const base = totalMinutes <= 10 ? 1 : totalMinutes <= 60 ? 5 : totalMinutes <= 120 ? 10 : 30;
  const fits = (step: number): boolean => Math.floor(totalMinutes / step) + 1 <= PROFILE_MAX_TICKS;
  let step = base;
  for (const rung of TICK_LADDER_MINUTES) {
    if (rung < base) continue;
    step = rung;
    if (fits(step)) return step;
  }
  while (!fits(step)) step *= 2;
  return step;
}

/**
 * The minute labels for a workout `totalSeconds` long, as bare numbers: the
 * unit is said once, beside the axis, so the last label is as short as the
 * rest and a narrow axis is not crowded at its end.
 */
export function profileTicks(totalSeconds: number): readonly ProfileTick[] {
  if (!(totalSeconds > 0) || !Number.isFinite(totalSeconds)) {
    return [{ minutes: 0, label: '0', at: 0, thin: false }];
  }
  const totalMinutes = totalSeconds / 60;
  const step = profileTickStepMinutes(totalMinutes);
  const minutes: number[] = [];
  for (let minute = 0; minute <= totalMinutes + 1e-9; minute += step) minutes.push(minute);
  const last = minutes.length - 1;
  return minutes.map((minute, index) => ({
    minutes: minute,
    label: String(minute),
    at: (minute * 60) / totalSeconds,
    thin: (last - index) % 2 === 1,
  }));
}

/** The hardest share any segment asks for, or `undefined` where none has a target. */
function hardestOf(segments: readonly BlockChartSegment[]): number | undefined {
  let hardest: number | undefined;
  for (const { from, to } of segments) {
    for (const share of [from, to]) {
      if (share !== undefined && Number.isFinite(share)) {
        hardest = hardest === undefined ? share : Math.max(hardest, share);
      }
    }
  }
  return hardest;
}

/** A number for a path, to two decimal places and no more. */
function coordinate(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The profile of an expanded workout — #3666. Its only input is the timeline:
 * it takes no threshold, and so draws no watts.
 */
export function profileChart(segments: readonly BlockChartSegment[]): ProfileChartModel {
  const topShare = profileTopShare(hardestOf(segments));
  const drawn = blockChartPaths(segments, { topShare });
  const heightOf = (share: number): number => CHART_HEIGHT - (share / topShare) * CHART_HEIGHT;
  const line = (share: number): string =>
    `M0 ${coordinate(heightOf(share))}L${coordinate(CHART_WIDTH)} ${coordinate(heightOf(share))}`;
  const inside = PROFILE_RULE_SHARES.filter((share) => share < topShare);
  const end = segments.reduce(
    (latest, segment) =>
      Number.isFinite(segment.endsAt) ? Math.max(latest, segment.endsAt) : latest,
    0,
  );
  return {
    // An empty workout still has its threshold rule: the frame it is built in.
    paths: drawn.rule === '' ? { ...drawn, rule: line(1) } : drawn,
    topShare,
    rules: inside
      .filter((share) => share !== 1)
      .map(line)
      .join(''),
    scale: inside.map((share) => ({
      share,
      label: `${String(Math.round(share * 100))}%`,
      at: share / topShare,
    })),
    ticks: profileTicks(end),
  };
}
