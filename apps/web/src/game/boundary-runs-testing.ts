// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4774's rule for a wall, hedge or fence along the ground, restated for the
 * tests from the heights under its middle, its two ends and half way to each
 * (#4810), as absolute heights and with nothing of `landform.ts` §`runAlong`: `boundary-ends.test.ts`
 * and `landform.test.ts` hold the frame's scenery and the belts' instances to
 * it, each with a reader of its own.
 */

import { groundHeightReader, type TerrainMesh } from './landform';
import { BOUNDARY_FOOT_METRES, BOUNDARY_PIECE_METRES, BOUNDARY_STEEPEST } from './settlements';
import type { RoadCorridor } from './terrain';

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
  /** The same of the ground half way to each, where it was a dip for the foot to reach — #4810. */
  readonly halfWay: readonly [boolean, boolean];
  /** Whether that ground lowered an end. */
  readonly dippedHalfWay: boolean;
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

/** The height of every triangle drawn over a point in plan, edges included. */
export function sheetsOver(
  { vertices, indices }: TerrainMesh,
  x: number,
  z: number,
): readonly number[] {
  const found: number[] = [];
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => {
      const from = (indices[at + corner] as number) * 3;
      return [vertices[from], vertices[from + 1], vertices[from + 2]] as [number, number, number];
    }) as [[number, number, number], [number, number, number], [number, number, number]];
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(area) < 1e-9) continue;
    const u = ((b[0] - x) * (c[2] - z) - (c[0] - x) * (b[2] - z)) / area;
    const v = ((c[0] - x) * (a[2] - z) - (a[0] - x) * (c[2] - z)) / area;
    const w = 1 - u - v;
    if (Math.min(u, v, w) >= -1e-6) found.push(u * a[1] + v * b[1] + w * c[1]);
  }
  return found;
}

/**
 * The ground `piece` stands on, as #4882 says it, for {@link runOver} and
 * {@link clearanceOf} to ask: the highest drawn at each point, but for a sheet
 * of another leg's more than a metre over its middle (half of one in a frame
 * that sank ground under a road, #4970), or further over a point
 * of it than it follows ground to there, under which its own is looked for, or failing one the
 * lowest over it; and none behind the line the frame's ground starts on.
 * `piece.y` is the height it was planned at, or stands at.
 */
export function groundOf(
  { corridor, mesh }: { readonly corridor: RoadCorridor; readonly mesh: TerrainMesh },
  piece: RunPiece & { readonly y: number },
): (x: number, z: number) => number {
  const highest = groundHeightReader(mesh);
  const by = (x: number, z: number, height: number, above: number, reach: number): number => {
    const top = highest(x, z);
    if (!(top - height > above)) return top;
    const sheets = sheetsOver(mesh, x, z);
    const own = sheets.filter((each) => each - height <= above && height - each <= reach);
    if (own.length > 0) return Math.max(...own);
    // With none by that height, the lowest of those over it.
    return Math.min(top, ...sheets.filter((each) => each - height > above));
  };
  const middle = by(
    piece.x,
    piece.z,
    piece.y,
    mesh.sunken ? 0.5 : 1,
    BOUNDARY_STEEPEST * runHalf(piece),
  );
  const [first] = corridor.centre;
  const next = corridor.centre.find(({ x, z }) => x !== first?.x || z !== first.z);
  if (first === undefined || next === undefined) throw new Error('no road');
  const apart = Math.hypot(next.x - first.x, next.z - first.z);
  const [aheadX, aheadZ] = [(next.x - first.x) / apart, (next.z - first.z) / apart];
  return (x, z) => {
    if (x === piece.x && z === piece.z) return middle;
    const reach = BOUNDARY_STEEPEST * Math.hypot(x - piece.x, z - piece.z);
    const under = by(x, z, middle, reach, reach);
    const past = (x - first.x) * aheadX + (z - first.z) * aheadZ;
    if (past >= 0 || past < -reach || middle - under <= reach) return under;
    const inside = highest(x + aheadX * (0.02 - past), z + aheadZ * (0.02 - past));
    return Math.abs(inside - middle) <= reach ? Number.NaN : under;
  };
}

/** Half a piece's length along the way it faces, at its scale. */
export function runHalf(piece: Pick<RunPiece, 'scale'>): number {
  return (BOUNDARY_PIECE_METRES / 2) * piece.scale;
}

/** Where a piece's end is in plan: `sign` −1 its back, +1 its front, ±½ half way there. Ahead is `(sin, cos)`. */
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
  // #4810: half way to each end its foot is in the ground, unless that ground
  // is further down than half of what the end itself may be.
  const foot = BOUNDARY_FOOT_METRES * piece.scale;
  const quarters = [ground(...runEnd(piece, -0.5)), ground(...runEnd(piece, 0.5))] as const;
  const halfWay: [boolean, boolean] = [
    middle - quarters[0] <= reach / 2,
    middle - quarters[1] <= reach / 2,
  ];
  // Where an end is with the line at that ground's foot half way to it.
  const [level, tipped] = [back, front];
  if (halfWay[0]) back = Math.min(back, (4 * (quarters[0] + foot) - front) / 3);
  if (halfWay[1]) front = Math.min(front, (4 * (quarters[1] + foot) - back) / 3);
  return {
    y: (back + front) / 2,
    slope: (front - back) / (2 * half),
    back,
    front,
    evidence,
    dipped: over > 0,
    halfWay,
    dippedHalfWay: back < level || front < tipped,
    // Over no ground there is nothing to hang above: `NaN` is no more than anything.
    hangs:
      back - under[0] > BOUNDARY_FOOT_METRES * piece.scale ||
      front - under[1] > BOUNDARY_FOOT_METRES * piece.scale,
  };
}
