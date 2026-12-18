// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The elevation model's artefacts, taken out of a preset's heights** —
 * #4404, run by `author-preset.ts` after the bridge and tunnel ramps.
 *
 * USGS 3DEP is bare earth. Where the line runs beside a cut, along a cliff,
 * past a culvert or off the end of a bridge the archive drew shorter than the
 * real one, a point samples the hillside or the gully rather than the road,
 * and the profile gets a step the road does not have. On a smart trainer in
 * sim mode such a step is a sudden ramp a few metres long.
 *
 * **The rule.** A step between two points is an artefact when its grade —
 * its rise over its length, the length taken as at least
 * {@link STEP_FLOOR_METRES}, the grid the game rides a profile on
 * (`PROFILE_RESOLUTION_METRES`) — differs from the grade of the
 * {@link SURROUNDING_METRES} round its middle by more than
 * {@link ARTEFACT_EXCESS}, **and** either:
 *
 * - **the profile comes back**: going on from the step, a point no more than
 *   {@link RETURN_WITHIN_METRES} on is back within {@link RETURN_METRES} of
 *   the line along the grade of the {@link SURROUNDING_METRES} before the
 *   step, and the {@link TREND_METRES} past that point keep that line's grade
 *   to within {@link ARTEFACT_EXCESS}; or, going back from it, the same along
 *   the grade after it. A spike, a dip, a hump or a sawtooth no longer than
 *   that, however many steps wide, and a dip with one sharp side and one
 *   gradual one, all come back. Beside the foot or the top of a ramp the
 *   road may cross that line too, but it goes on at another grade, so that
 *   does not count; or
 * - **it leaves the grade on both sides**: it differs by more than
 *   {@link ARTEFACT_EXCESS} from the grade of the {@link TREND_METRES} before
 *   it and from the grade of the {@link TREND_METRES} after it, where the line
 *   has them. That is the edge of a stretch raised or lowered, parallel to
 *   the road, for longer than {@link RETURN_WITHIN_METRES}; a first or last
 *   point that samples the wrong ground; and a rise or drop only two or three
 *   steps long, whose grade neither side's 50 m carries on.
 *
 * A change of grade — a crest, a valley, the foot of a wall — does neither:
 * the step carries on one side's grade, and past the turn the profile goes on
 * away from the line along the other's.
 *
 * Each one, the furthest off first, is interpolated across — the furthest
 * first because a jump also drags the surrounding grade of the honest steps
 * beside it over the bound:
 *
 * 1. **Forward**: from the point before the step, along the grade of the
 *    {@link SURROUNDING_METRES} before it, to the first later point that is
 *    back within {@link RETURN_METRES} of that line, no more than
 *    {@link ARTEFACT_LONGEST_METRES} on. That is a spike, a dip, or a stretch
 *    raised or lowered between two steps.
 * 2. **Backward**, the same from the point after the step towards the start,
 *    when there is no such point ahead: a stretch that drifts away and comes
 *    back in one step.
 * 3. Failing both, where the line ends within {@link ARTEFACT_LONGEST_METRES}
 *    of the step, from the step to that end along the grade beside it: a
 *    first or last point that samples the wrong ground.
 * 4. Failing that, across {@link FALLBACK_METRES} either side of the step: a
 *    level road that is suddenly higher and level again.
 *
 * Two rewritten stretches no more than {@link SEAM_STEPS} raw steps apart are
 * then joined into one interpolation across both: the steps between them are
 * what is left of an artefact the two repairs each ran up to, each ending
 * within {@link RETURN_METRES} of the road, and would otherwise stay as a
 * kink. A join rewrites, besides the two stretches, the points between them
 * and the two ends the repairs kept: at most {@link SEAM_STEPS} + 1 points
 * that no repair had moved. Only rewritten stretches are joined, so a profile
 * with no artefact step is never touched; after a join the pass looks for
 * artefact steps again.
 *
 * **What the rule guarantees.** Every point outside a repaired stretch, and
 * outside the at most {@link SEAM_STEPS} + 1 kept points of a join, keeps
 * its height, and a profile with no artefact step comes out byte-identical:
 * among them a ±14 % crest or valley, a level road that turns into a 30 %
 * wall at one point, and 72 m ramps at 30 % up to and down off a level top
 * 300 m long (`artefacts.test.ts`). A repair started by an artefact
 * may still run across a real change of grade, up to
 * {@link ARTEFACT_LONGEST_METRES} away, when the profile has not come back to
 * the trend before it. Neither a step's grade nor its excess over the 100 m
 * round it is capped: a real change of grade may stay over
 * {@link ARTEFACT_EXCESS}, and the owner's ruling that steep ramps are ridden
 * as they are (#4334) stands (Brasstown Bald's and Mount Diablo's final
 * pitches, and each route's written-down ceilings, `shipped-steps.test.ts`).
 *
 * Pure: heights and the distance along the line at each, in metres, in and
 * out. A loop is read as an open line from its first point to its last.
 */

import { PROFILE_RESOLUTION_METRES } from '@onyourleft/domain';

/** The shortest a step is taken to be: the 10 m grid the game rides a profile on. */
export const STEP_FLOOR_METRES = PROFILE_RESOLUTION_METRES;

/** The stretch of road a step's grade is held against, centred on the step. */
export const SURROUNDING_METRES = 100;

/** The stretch either side of a step whose grade an artefact that does not come back must leave, both sides. */
export const TREND_METRES = SURROUNDING_METRES / 2;

/** How far, as a fraction (0.12 is 12 percentage points), a step's grade may be from its surroundings'. */
export const ARTEFACT_EXCESS = 0.12;

/** The longest stretch one step's repair may interpolate across. */
export const ARTEFACT_LONGEST_METRES = 1000;

/** How close to the line along the grade a point must come back to end a repair. */
export const RETURN_METRES = 1;

/** How soon the profile must come back to the grade beside a step for the step to be an artefact. */
export const RETURN_WITHIN_METRES = 200;

/** How many raw steps between two rewritten stretches {@link removeArtefacts} joins across. */
export const SEAM_STEPS = 2;

/** How far either side of a step the last resort interpolates. */
export const FALLBACK_METRES = 50;

/** The height at `metres` along, between the two points either side of it; clamped at the ends. */
function heightAt(heights: readonly number[], along: readonly number[], metres: number): number {
  const last = heights.length - 1;
  if (metres <= (along[0] as number)) return heights[0] as number;
  if (metres >= (along[last] as number)) return heights[last] as number;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((along[middle] as number) <= metres) low = middle;
    else high = middle;
  }
  const span = (along[high] as number) - (along[low] as number);
  const t = span <= 0 ? 0 : (metres - (along[low] as number)) / span;
  return (heights[low] as number) + ((heights[high] as number) - (heights[low] as number)) * t;
}

/** The grade from `from` to `to` metres along, both clamped to the line; 0 over too short a stretch. */
function gradeBetween(
  heights: readonly number[],
  along: readonly number[],
  from: number,
  to: number,
): number {
  const start = Math.max(from, along[0] as number);
  const end = Math.min(to, along.at(-1) as number);
  if (end - start < STEP_FLOOR_METRES) return 0;
  return (heightAt(heights, along, end) - heightAt(heights, along, start)) / (end - start);
}

/**
 * Each step's grade less the grade of the {@link SURROUNDING_METRES} round its
 * middle, as a fraction: entry `k` is the step from point `k - 1` to point
 * `k`, and entry `0` is `0`.
 */
export function stepExcesses(heights: readonly number[], along: readonly number[]): number[] {
  const excess: number[] = [0];
  for (let k = 1; k < heights.length; k += 1) {
    const length = (along[k] as number) - (along[k - 1] as number);
    const grade =
      ((heights[k] as number) - (heights[k - 1] as number)) / Math.max(length, STEP_FLOOR_METRES);
    const middle = ((along[k] as number) + (along[k - 1] as number)) / 2;
    const half = SURROUNDING_METRES / 2;
    excess.push(grade - gradeBetween(heights, along, middle - half, middle + half));
  }
  return excess;
}

/** The step furthest from its surroundings' grade: its index (as {@link stepExcesses}) and its excess. */
export function steepestExcess(
  heights: readonly number[],
  along: readonly number[],
): { readonly step: number; readonly excess: number } {
  let worst = { step: 0, excess: 0 };
  stepExcesses(heights, along).forEach((excess, step) => {
    if (Math.abs(excess) > Math.abs(worst.excess)) worst = { step, excess };
  });
  return worst;
}

/**
 * Whether the step into point `step` leaves the grade of the
 * {@link TREND_METRES} before it and of the {@link TREND_METRES} after it,
 * each by more than {@link ARTEFACT_EXCESS}. A side shorter than
 * {@link STEP_FLOOR_METRES} has no grade to keep, and counts as left.
 */
function leavesBothSides(
  heights: readonly number[],
  along: readonly number[],
  step: number,
): boolean {
  const start = along[step - 1] as number;
  const end = along[step] as number;
  const grade =
    ((heights[step] as number) - (heights[step - 1] as number)) /
    Math.max(end - start, STEP_FLOOR_METRES);
  const leaves = (from: number, to: number): boolean =>
    to - from < STEP_FLOOR_METRES ||
    Math.abs(grade - gradeBetween(heights, along, from, to)) > ARTEFACT_EXCESS;
  const first = along[0] as number;
  const last = along.at(-1) as number;
  return (
    leaves(Math.max(first, start - TREND_METRES), start) &&
    leaves(end, Math.min(last, end + TREND_METRES))
  );
}

/**
 * The line along the grade beside the step into point `step`, as the height
 * it gives at each distance along: forward (`direction` 1) the line from the
 * point before the step along the grade of the {@link SURROUNDING_METRES}
 * before it; backward (-1) the line from the point after the step along the
 * grade of the {@link SURROUNDING_METRES} after it. Nothing where that side
 * is shorter than {@link STEP_FLOOR_METRES}.
 */
function lineBeside(
  heights: readonly number[],
  along: readonly number[],
  step: number,
  direction: 1 | -1,
): ((metres: number) => number) | undefined {
  const anchor = direction === 1 ? step - 1 : step;
  const from = along[anchor] as number;
  const room = direction === 1 ? from - (along[0] as number) : (along.at(-1) as number) - from;
  if (room < STEP_FLOOR_METRES) return undefined;
  const grade =
    direction === 1
      ? gradeBetween(heights, along, from - SURROUNDING_METRES, from)
      : gradeBetween(heights, along, from, from + SURROUNDING_METRES);
  const height = heights[anchor] as number;
  return (metres) => height + grade * (metres - from);
}

/**
 * Where the profile comes back after the step into point `step`, whose excess
 * has the sign `sign`, no more than `limit` metres from it: forward, the first
 * point past the step back within {@link RETURN_METRES} of
 * {@link lineBeside}; `'end'` if the line ends first; or nothing, if the step
 * is itself on that line or the profile is still away at `limit`.
 * `direction` -1 reads backward from the point before the step the same way.
 */
function returnPoint(
  heights: readonly number[],
  along: readonly number[],
  step: number,
  sign: number,
  direction: 1 | -1,
  limit: number,
): number | 'end' | undefined {
  const line = lineBeside(heights, along, step, direction);
  if (line === undefined) return undefined;
  const last = heights.length - 1;
  const anchor = along[direction === 1 ? step - 1 : step] as number;
  const first = direction === 1 ? step : step - 1;
  for (let at = first; at >= 0 && at <= last; at += direction) {
    const metres = along[at] as number;
    if (Math.abs(metres - anchor) > limit) return undefined;
    if (direction * sign * ((heights[at] as number) - line(metres)) <= RETURN_METRES) {
      return at === first ? undefined : at;
    }
  }
  return 'end';
}

/**
 * Whether the step into point `step` is an artefact: more than
 * {@link ARTEFACT_EXCESS} off the {@link SURROUNDING_METRES} round it, and
 * either leaving the road's grade on both sides or away from it for no more
 * than {@link RETURN_WITHIN_METRES} before the profile comes back to it and
 * goes on along it.
 */
function isArtefact(
  heights: readonly number[],
  along: readonly number[],
  step: number,
  excess: number,
): boolean {
  if (Math.abs(excess) <= ARTEFACT_EXCESS) return false;
  const sign = Math.sign(excess);
  const comesBack = (direction: 1 | -1): boolean => {
    const at = returnPoint(heights, along, step, sign, direction, RETURN_WITHIN_METRES);
    const line = lineBeside(heights, along, step, direction);
    if (typeof at !== 'number' || line === undefined) return false;
    // Back on the road, not crossing it: the TREND_METRES further on keep the line's grade.
    // (The foot of a ramp crosses the line along the ramp's grade, and goes on level.)
    const back = along[at] as number;
    const beyond = back + direction * TREND_METRES;
    const onward = gradeBetween(heights, along, Math.min(back, beyond), Math.max(back, beyond));
    return Math.abs(onward - (line(back + 1) - line(back))) <= ARTEFACT_EXCESS;
  };
  return comesBack(1) || comesBack(-1) || leavesBothSides(heights, along, step);
}

/**
 * The steps that are artefacts by the rule above, as {@link stepExcesses}
 * indexes them, furthest off first: what {@link removeArtefacts} repairs, and
 * nothing once it has.
 */
export function artefactSteps(heights: readonly number[], along: readonly number[]): number[] {
  const excesses = stepExcesses(heights, along);
  return excesses
    .map((excess, step) => ({ excess, step }))
    .filter(({ excess, step }) => isArtefact(heights, along, step, excess))
    .sort((a, b) => Math.abs(b.excess) - Math.abs(a.excess) || a.step - b.step)
    .map(({ step }) => step);
}

/** Heights `from` to `to` (exclusive) on the straight line between theirs. */
function interpolate(heights: number[], along: readonly number[], from: number, to: number): void {
  const a = heights[from] as number;
  const b = heights[to] as number;
  const span = (along[to] as number) - (along[from] as number);
  for (let at = from + 1; at < to; at += 1) {
    const t = span <= 0 ? 0 : ((along[at] as number) - (along[from] as number)) / span;
    heights[at] = a + (b - a) * t;
  }
}

/**
 * Repairs the step into point `step`, whose excess has the sign `sign`, in
 * place, by the rule above: the first and last point of the stretch it
 * rewrote, or nothing if no height changed.
 */
function repair(
  heights: number[],
  along: readonly number[],
  step: number,
  sign: number,
): readonly [number, number] | undefined {
  const before = step - 1;
  const last = heights.length - 1;
  const was = [...heights];
  const sAt = (at: number): number => along[at] as number;
  const hAt = (at: number): number => heights[at] as number;

  // 1. Forward, along the grade before the step, to the first point back on it.
  const forward = returnPoint(heights, along, step, sign, 1, ARTEFACT_LONGEST_METRES);
  if (typeof forward === 'number') {
    interpolate(heights, along, before, forward);
    return [before, forward];
  }
  // 2. Backward, along the grade after the step, to the first point back on it.
  const backward = returnPoint(heights, along, step, sign, -1, ARTEFACT_LONGEST_METRES);
  if (typeof backward === 'number') {
    interpolate(heights, along, backward, step);
    return [backward, step];
  }
  const ahead = gradeBetween(heights, along, sAt(before) - SURROUNDING_METRES, sAt(before));
  const behind = gradeBetween(heights, along, sAt(step), sAt(step) + SURROUNDING_METRES);

  // 3. To the end the artefact runs off, along the grade beside the step.
  let stretch: readonly [number, number];
  if (forward === 'end') {
    for (let at = step; at <= last; at += 1) {
      heights[at] = hAt(before) + ahead * (sAt(at) - sAt(before));
    }
    stretch = [before, last];
  } else if (backward === 'end') {
    for (let at = before; at >= 0; at -= 1) {
      heights[at] = hAt(step) - behind * (sAt(step) - sAt(at));
    }
    stretch = [0, step];
  } else {
    // 4. Across a little either side.
    let from = before;
    while (from > 0 && sAt(before) - sAt(from) < FALLBACK_METRES) from -= 1;
    let to = step;
    while (to < last && sAt(to) - sAt(step) < FALLBACK_METRES) to += 1;
    interpolate(heights, along, from, to);
    stretch = [from, to];
  }
  return heights.some((height, at) => height !== was[at]) ? stretch : undefined;
}

/**
 * Joins, in place, every two rewritten stretches no more than
 * {@link SEAM_STEPS} raw steps apart into one interpolation from the first's
 * start to the second's end: the steps between them are what is left of an
 * artefact both repairs ran up to, not road. `stretches` are each repair's
 * first and last point; whether any height changed.
 */
function joinSeams(
  heights: number[],
  along: readonly number[],
  stretches: (readonly [number, number])[],
): boolean {
  const sorted = [...stretches].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const was = [...heights];
  const joined: (readonly [number, number])[] = [];
  for (const [from, to] of sorted) {
    const previous = joined.at(-1);
    const gap = previous === undefined ? Infinity : from - previous[1];
    if (previous !== undefined && gap >= 1 && gap <= SEAM_STEPS) {
      joined[joined.length - 1] = [previous[0], Math.max(previous[1], to)];
      interpolate(heights, along, previous[0], Math.max(previous[1], to));
    } else if (previous !== undefined && gap < 1) {
      joined[joined.length - 1] = [previous[0], Math.max(previous[1], to)];
    } else {
      joined.push([from, to]);
    }
  }
  stretches.splice(0, stretches.length, ...joined);
  return heights.some((height, at) => height !== was[at]);
}

/**
 * `heights` with every artefact step interpolated across, by the rule above,
 * and two rewritten stretches {@link SEAM_STEPS} raw steps apart or fewer
 * joined into one; and `repaired`, how many repairs changed a height — one
 * per artefact step repaired, counted before any join, so two stretches
 * joined into one still count two. A step whose repair changes nothing is
 * left as it is and the pass goes on past it. `afterJoin` is how many of
 * `repaired` the pass made after a join had changed a height: the steps
 * only its look-again takes out (#4418).
 */
export function removeArtefacts(
  heights: readonly number[],
  along: readonly number[],
): {
  readonly heights: readonly number[];
  readonly repaired: number;
  readonly afterJoin: number;
} {
  if (heights.length !== along.length) {
    throw new Error('artefacts: heights and distances must be the same length');
  }
  const out = [...heights];
  let repaired = 0;
  let afterJoin = 0;
  let joined = false;
  const left = new Set<number>();
  const stretches: (readonly [number, number])[] = [];
  // Each round rewrites at least one height or leaves one more step alone, so
  // it ends; the bound only stops a pathological profile from spinning.
  for (let guard = 0; guard < 4 * heights.length; guard += 1) {
    const step = artefactSteps(out, along).find((at) => !left.has(at));
    if (step === undefined) {
      if (joinSeams(out, along, stretches)) {
        joined = true;
        continue;
      }
      break;
    }
    const excess = stepExcesses(out, along)[step] as number;
    const stretch = repair(out, along, step, Math.sign(excess));
    if (stretch === undefined) left.add(step);
    else {
      repaired += 1;
      if (joined) afterJoin += 1;
      stretches.push(stretch);
    }
  }
  return { heights: out, repaired, afterJoin };
}
