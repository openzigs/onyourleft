// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a budget of scenery is spent on, so that nothing in it comes and
 * goes** — #4833. Two pieces of arithmetic, which `scatter.ts`
 * §`SteadyBudget` spends the generated scenery's budget by and
 * `composed/composed-scenery.ts` a composed route's.
 *
 * A budget spent on each frame alone draws the best so many of what is in
 * view, and the last of them changes as the rider moves: an item is drawn, is
 * crowded out by one that has just come into view, and is drawn again when
 * another has gone behind. So an item is drawn only from the place where it is
 * within the budget **for good**: there, and at every place after it until the
 * camera has gone by it. It comes in once. And what is drawn at a place is within
 * the budget of that place, so no frame carries more than it.
 *
 * Pure, and names no rendering library.
 */

/** The steps something is drawn from, the furthest ahead of the rider, and to, below nought behind. */
export interface DrawnSteps {
  readonly ahead: number;
  readonly behind: number;
}

/**
 * The one unbroken run of steps something is drawn over, of `[last, first]`
 * round the rider: every step it is `within` the budget at, out from
 * `passed`, where the camera has gone by it, both ways to the first step it is
 * not. So it comes in once, ahead, and goes once, behind the camera.
 * `undefined` where it is not within the budget at `passed`: never drawn.
 */
export function drawnOver(
  first: number,
  passed: number,
  last: number,
  within: (steps: number) => boolean,
): DrawnSteps | undefined {
  if (!within(passed)) return undefined;
  let ahead = passed;
  while (ahead < first && within(ahead + 1)) ahead += 1;
  let behind = passed;
  while (behind > last && within(behind - 1)) behind -= 1;
  return { ahead, behind };
}

/**
 * The `nth` lowest of the first `count` of `values`, counted from 1, by
 * selection: `values` is left as it was.
 */
export function nthLowest(values: Float64Array, count: number, nth: number): number {
  const work = values.slice(0, count);
  let low = 0;
  let high = count - 1;
  const at = nth - 1;
  while (low < high) {
    const pivot = work[(low + high) >> 1] as number;
    let left = low;
    let right = high;
    while (left <= right) {
      while ((work[left] as number) < pivot) left += 1;
      while ((work[right] as number) > pivot) right -= 1;
      if (left <= right) {
        const swap = work[left] as number;
        work[left] = work[right] as number;
        work[right] = swap;
        left += 1;
        right -= 1;
      }
    }
    if (at <= right) high = right;
    else if (at >= left) low = left;
    else break;
  }
  return work[at] as number;
}
