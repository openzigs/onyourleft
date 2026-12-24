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

/** Where the rule stands a piece over `ground`, and what it read. `floor` is `undefined` where it is left out. */
export interface FootedOnGround {
  readonly floor: number | undefined;
  /** The lowest and the highest ground it read, under its corners and its point. */
  readonly lowest: number;
  readonly highest: number;
}

/**
 * The rule: a level floor on the lowest ground under its corners and its
 * point where that buries no corner more than the cut, otherwise the cut
 * under the highest; left out where the lowest is further below the floor
 * than the footing reaches. A corner over no ground (`NaN`) is no evidence.
 */
export function footedOver(
  ground: (x: number, z: number) => number,
  piece: FootedPiece,
  outline: FootedOutline,
): FootedOnGround | undefined {
  const middle = ground(piece.x, piece.z);
  if (Number.isNaN(middle)) return undefined;
  const read = [middle, ...footingCorners(piece, outline).map(([x, z]) => ground(x, z))].filter(
    (height) => !Number.isNaN(height),
  );
  const lowest = Math.min(...read);
  const highest = Math.max(...read);
  const floor = Math.max(lowest, highest - outline.cut);
  return { floor: floor - lowest > outline.depth ? undefined : floor, lowest, highest };
}
