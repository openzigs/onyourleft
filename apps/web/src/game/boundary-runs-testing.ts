// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4774's rule for a wall, hedge or fence along the ground, restated for the
 * tests from the heights under its middle and its two ends, as absolute
 * heights and with nothing of `landform.ts` §`runAlong`: `boundary-ends.test.ts`
 * and `landform.test.ts` hold the frame's scenery and the belts' instances to
 * it, each with a reader of its own.
 */

import { BOUNDARY_FOOT_METRES, BOUNDARY_PIECE_METRES, BOUNDARY_STEEPEST } from './settlements';

/** What a piece is asked about: where it stands in plan, its yaw and its scale. */
export interface RunPiece {
  readonly x: number;
  readonly z: number;
  readonly rotation: number;
  readonly scale: number;
}

/** Where a piece runs: its point's height, its slope, and the height of each end. */
export interface RunOnGround {
  readonly y: number;
  /** A rise for a metre toward its front. */
  readonly slope: number;
  readonly back: number;
  readonly front: number;
  /** Whether the ground under each end was evidence: `back`, then `front`. */
  readonly evidence: readonly [boolean, boolean];
  /** Whether a dip under its middle lowered an end. */
  readonly dipped: boolean;
  /**
   * Whether an end would stand further above the ground under it than the
   * piece's foot reaches: such a piece is left out.
   */
  readonly hangs: boolean;
}

/** How a piece as it is drawn stands to the ground under it, in metres. @see clearanceOf */
export interface Clearance {
  /** How far the higher of its ends is above its ground; `-Infinity` where neither has any. */
  readonly ends: number;
  /** The same of seven points between them. */
  readonly between: number;
  /** How far its middle is below its ground. */
  readonly buried: number;
}

/**
 * How `piece`, drawn at `y` and sheared by `slope`, stands to `ground` — #4774's
 * review. ⚠️ **It knows nothing of the rule**: no limit, no evidence, no dip,
 * only where the line is and where the ground is. {@link runOver} is the rule
 * written again, and a test that holds a frame to it alone says the two agree,
 * and was green over pieces 17 m in the air.
 */
export function clearanceOf(
  ground: (x: number, z: number) => number,
  piece: RunPiece & { readonly y: number },
  slope: number,
): Clearance {
  const half = runHalf(piece);
  let ends = Number.NEGATIVE_INFINITY;
  let between = Number.NEGATIVE_INFINITY;
  for (let eighth = -4; eighth <= 4; eighth += 1) {
    const run = (eighth / 4) * half;
    const under = ground(
      piece.x + Math.sin(piece.rotation) * run,
      piece.z + Math.cos(piece.rotation) * run,
    );
    if (Number.isNaN(under)) continue;
    const above = piece.y + slope * run - under;
    if (Math.abs(eighth) === 4) ends = Math.max(ends, above);
    else between = Math.max(between, above);
  }
  return { ends, between, buried: ground(piece.x, piece.z) - piece.y };
}

/** Half a piece's length along the way it faces, at its scale. */
export function runHalf(piece: Pick<RunPiece, 'scale'>): number {
  return (BOUNDARY_PIECE_METRES / 2) * piece.scale;
}

/** Where a piece's end is in plan: `sign` −1 its back, +1 its front. Ahead is `(sin, cos)`. */
export function runEnd(piece: RunPiece, sign: number): readonly [number, number] {
  const run = runHalf(piece) * sign;
  return [piece.x + Math.sin(piece.rotation) * run, piece.z + Math.cos(piece.rotation) * run];
}

/**
 * Where `piece` runs over `ground`, a height at a point in plan and `NaN`
 * over none; `undefined` where there is no ground under its middle.
 */
export function runOver(
  ground: (x: number, z: number) => number,
  piece: RunPiece,
): RunOnGround | undefined {
  const half = runHalf(piece);
  const middle = ground(piece.x, piece.z);
  if (Number.isNaN(middle)) return undefined;
  const reach = BOUNDARY_STEEPEST * half;
  const under = [ground(...runEnd(piece, -1)), ground(...runEnd(piece, 1))] as const;
  let back = under[0];
  let front = under[1];
  const evidence: [boolean, boolean] = [
    !Number.isNaN(back) && Math.abs(back - middle) <= reach,
    !Number.isNaN(front) && Math.abs(front - middle) <= reach,
  ];
  if (!evidence[0] && !evidence[1]) {
    back = middle;
    front = middle;
  } else if (!evidence[0]) {
    back = 2 * middle - front;
  } else if (!evidence[1]) {
    front = 2 * middle - back;
  }
  // Its middle's foot may stand this high and still be in the ground there.
  const ceiling = middle + BOUNDARY_FOOT_METRES * piece.scale;
  const over = (back + front) / 2 - ceiling;
  if (over > 0) {
    const lean = Math.min(2 * over, Math.abs(back - front));
    if (back > front) back -= lean;
    else front -= lean;
    const rest = (back + front) / 2 - ceiling;
    back -= rest;
    front -= rest;
  }
  return {
    y: (back + front) / 2,
    slope: (front - back) / (2 * half),
    back,
    front,
    evidence,
    dipped: over > 0,
    // Over no ground there is nothing to hang above: `NaN` is no more than anything.
    hangs:
      back - under[0] > BOUNDARY_FOOT_METRES * piece.scale ||
      front - under[1] > BOUNDARY_FOOT_METRES * piece.scale,
  };
}
