// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where a house model on a footing stands, restated for the tests — #4775:
 * `landform.ts` §`footedOn`'s rule in absolute heights, over whatever reads
 * a frame's drawn ground, so a test holds the frame to the rule and not to
 * the function that applies it.
 *
 * A **`-testing.ts`**: nothing that ships reads it, and `check:wiring` reads
 * the suffix as test support.
 */

/** A plot's item, as far as standing it goes. */
export interface FootedPiece {
  readonly x: number;
  readonly z: number;
  readonly rotation: number;
}

/** An outline with a footing: `landform.ts` §`GroundedFootprint` with its `cut`. */
export interface FootedOutline {
  readonly x: number;
  readonly back: number;
  readonly front: number;
  readonly depth: number;
  readonly cut: number;
  /** How far the ground may stand above its floor at its back; `cut` where it is not given. */
  readonly cutBehind?: number | undefined;
}

/** The four corners of `outline` round `piece`, in plan: back left, back right, front left, front right. */
export function footingCorners(
  piece: FootedPiece,
  outline: FootedOutline,
): readonly (readonly [number, number])[] {
  const cos = Math.cos(piece.rotation);
  const sin = Math.sin(piece.rotation);
  return [outline.back, outline.front].flatMap((ahead) =>
    [-outline.x, outline.x].map(
      (sideways) =>
        [piece.x + sideways * cos + ahead * sin, piece.z - sideways * sin + ahead * cos] as const,
    ),
  );
}

/** Where the rule stands a piece over `ground`, and what it read. */
export interface FootedOnGround {
  readonly floor: number;
  /** The lowest ground it read, under its corners and its point. */
  readonly lowest: number;
  /** The highest under its two front corners and its two back ones; `-Infinity` over no ground. */
  readonly front: number;
  readonly behind: number;
}

/**
 * The rule: a level floor on the lowest ground under its corners and its
 * point where that buries its front no more than the cut and its back no
 * more than the cut behind, otherwise that far under the higher of them, and
 * never further above the lowest than the footing reaches. A corner over no
 * ground (`NaN`) is no evidence; `undefined` over no ground at its point,
 * where nothing stands.
 */
export function footedOver(
  ground: (x: number, z: number) => number,
  piece: FootedPiece,
  outline: FootedOutline,
): FootedOnGround | undefined {
  const middle = ground(piece.x, piece.z);
  if (Number.isNaN(middle)) return undefined;
  const corners = footingCorners(piece, outline).map(([x, z]) => ground(x, z));
  const known = (heights: readonly number[]): number[] =>
    heights.filter((height) => !Number.isNaN(height));
  const lowest = Math.min(middle, ...known(corners));
  // Back left, back right, front left, front right. @see footingCorners
  const behind = Math.max(...known(corners.slice(0, 2)));
  const front = Math.max(...known(corners.slice(2)));
  const wanted = Math.max(lowest, front - outline.cut, behind - (outline.cutBehind ?? outline.cut));
  return { floor: Math.min(wanted, lowest + outline.depth), lowest, front, behind };
}
