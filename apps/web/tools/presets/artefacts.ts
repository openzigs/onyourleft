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
 * **The rule.** A step between two points is an artefact when both hold:
 *
 * - its grade — its rise over its length, the length taken as at least
 *   {@link STEP_FLOOR_METRES}, the grid the game rides a profile on
 *   (`PROFILE_RESOLUTION_METRES`) — differs from the grade of the
 *   {@link SURROUNDING_METRES} round its middle by more than
 *   {@link ARTEFACT_EXCESS}; and
 * - it differs by more than {@link ARTEFACT_EXCESS} from the grade of the
 *   {@link TREND_METRES} before it **and** from the grade of the
 *   {@link TREND_METRES} after it, where the line has them. A step the model
 *   made leaves the road's trend on both sides: a spike or a dip, or the edge
 *   of a stretch raised or lowered and parallel to the road. A change of grade
 *   — a crest, a valley, the foot of a wall — carries on one side's grade, so
 *   it is not an artefact, however sharp.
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
 * **What the rule guarantees.** Every point outside a repaired stretch keeps
 * its height. A step within {@link ARTEFACT_EXCESS} of the grade of the
 * {@link TREND_METRES} on either side of it never starts a repair, so a
 * profile with no artefact step — a ±14 % crest or valley, a level road that
 * turns into a 30 % wall at one point (`artefacts.test.ts`) — comes out
 * byte-identical. A repair started by an artefact may still run across such
 * a step, up to {@link ARTEFACT_LONGEST_METRES} away, when the profile has
 * not come back to the trend before it. Neither a step's grade nor its excess
 * over the 100 m round it is capped: a real crest stays over
 * {@link ARTEFACT_EXCESS}, and the owner's ruling that steep ramps are ridden
 * as they are (#4334) stands (Brasstown Bald's and Mount Diablo's final
 * pitches, `shipped-steps.test.ts`).
 *
 * Pure: heights and the distance along the line at each, in metres, in and
 * out. A loop is read as an open line from its first point to its last.
 */

import { PROFILE_RESOLUTION_METRES } from '@onyourleft/domain';

/** The shortest a step is taken to be: the 10 m grid the game rides a profile on. */
export const STEP_FLOOR_METRES = PROFILE_RESOLUTION_METRES;

/** The stretch of road a step's grade is held against, centred on the step. */
export const SURROUNDING_METRES = 100;

/** The stretch either side of a step whose grade it must leave, both sides, to be an artefact. */
export const TREND_METRES = SURROUNDING_METRES / 2;

/** How far, as a fraction (0.12 is 12 percentage points), a step's grade may be from its surroundings'. */
export const ARTEFACT_EXCESS = 0.12;

/** The longest stretch one step's repair may interpolate across. */
export const ARTEFACT_LONGEST_METRES = 1000;

/** How close to the line along the grade a point must come back to end a repair. */
export const RETURN_METRES = 1;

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
 * The steps that are artefacts by the rule above, as {@link stepExcesses}
 * indexes them, furthest off first: what {@link removeArtefacts} repairs, and
 * nothing once it has.
 */
export function artefactSteps(heights: readonly number[], along: readonly number[]): number[] {
  const excesses = stepExcesses(heights, along);
  return excesses
    .map((excess, step) => ({ excess: Math.abs(excess), step }))
    .filter(({ excess, step }) => excess > ARTEFACT_EXCESS && leavesBothSides(heights, along, step))
    .sort((a, b) => b.excess - a.excess || a.step - b.step)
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
 * place, by the rule above; whether any height changed.
 */
function repair(heights: number[], along: readonly number[], step: number, sign: number): boolean {
  const before = step - 1;
  const last = heights.length - 1;
  const was = [...heights];
  const sAt = (at: number): number => along[at] as number;
  const hAt = (at: number): number => heights[at] as number;

  // 1. Forward, along the grade before the step, to the first point back on it.
  const ahead =
    sAt(before) - (along[0] as number) >= STEP_FLOOR_METRES
      ? gradeBetween(heights, along, sAt(before) - SURROUNDING_METRES, sAt(before))
      : undefined;
  let forwardEnds = false;
  if (ahead !== undefined) {
    for (let at = step; at <= last && sAt(at) - sAt(before) <= ARTEFACT_LONGEST_METRES; at += 1) {
      const expected = hAt(before) + ahead * (sAt(at) - sAt(before));
      if (sign * (hAt(at) - expected) <= RETURN_METRES) {
        if (at > step) {
          interpolate(heights, along, before, at);
          return true;
        }
        break;
      }
      if (at === last) forwardEnds = true;
    }
  }

  // 2. Backward, along the grade after the step, to the first point back on it.
  const behind =
    (along[last] as number) - sAt(step) >= STEP_FLOOR_METRES
      ? gradeBetween(heights, along, sAt(step), sAt(step) + SURROUNDING_METRES)
      : undefined;
  let backwardEnds = false;
  if (behind !== undefined) {
    for (let at = before; at >= 0 && sAt(step) - sAt(at) <= ARTEFACT_LONGEST_METRES; at -= 1) {
      const expected = hAt(step) - behind * (sAt(step) - sAt(at));
      if (sign * (expected - hAt(at)) <= RETURN_METRES) {
        if (at < before) {
          interpolate(heights, along, at, step);
          return true;
        }
        break;
      }
      if (at === 0) backwardEnds = true;
    }
  }

  // 3. To the end the artefact runs off, along the grade beside the step.
  if (forwardEnds && ahead !== undefined) {
    for (let at = step; at <= last; at += 1) {
      heights[at] = hAt(before) + ahead * (sAt(at) - sAt(before));
    }
  } else if (backwardEnds && behind !== undefined) {
    for (let at = before; at >= 0; at -= 1) {
      heights[at] = hAt(step) - behind * (sAt(step) - sAt(at));
    }
  } else {
    // 4. Across a little either side.
    let from = before;
    while (from > 0 && sAt(before) - sAt(from) < FALLBACK_METRES) from -= 1;
    let to = step;
    while (to < last && sAt(to) - sAt(step) < FALLBACK_METRES) to += 1;
    interpolate(heights, along, from, to);
  }
  return heights.some((height, at) => height !== was[at]);
}

/**
 * `heights` with every artefact step interpolated across, by the rule above,
 * and how many stretches were rewritten. A step whose repair changes nothing
 * is left as it is and the pass goes on past it.
 */
export function removeArtefacts(
  heights: readonly number[],
  along: readonly number[],
): { readonly heights: readonly number[]; readonly repaired: number } {
  if (heights.length !== along.length) {
    throw new Error('artefacts: heights and distances must be the same length');
  }
  const out = [...heights];
  let repaired = 0;
  const left = new Set<number>();
  // Each pass rewrites at least one height or leaves one more step alone, so
  // it ends; the bound only stops a pathological profile from spinning.
  for (let guard = 0; guard < 4 * heights.length; guard += 1) {
    const step = artefactSteps(out, along).find((at) => !left.has(at));
    if (step === undefined) break;
    const excess = stepExcesses(out, along)[step] as number;
    if (repair(out, along, step, Math.sign(excess))) repaired += 1;
    else left.add(step);
  }
  return { heights: out, repaired };
}
