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

import { HOUSE_BASE_METRES } from './buildings';
import { horizontalSpread } from './camera';
import { groundHeightReader } from './landform';
import type { SceneFrame } from './port';
import type { ScatterItem } from './scatter';
import { groundedFootprintOf } from './settlements';

/** A tablet's screen, wide over high: the widest a rider sees. */
const SCREEN = 16 / 9;

/**
 * The floor of every house model in the camera's frame, by where it stands —
 * #4810. In the frame is a house any of whose 10 m round its point is.
 */
export function floorsInView({
  scatter,
  camera,
}: Pick<SceneFrame, 'scatter' | 'camera'>): ReadonlyMap<string, number> {
  const floors = new Map<string, number>();
  for (const { x, y, z } of housesInView({ scatter, camera })) floors.set(placeOf({ x, z }), y);
  return floors;
}

/** The place of a house, as {@link floorsInView} names it. */
export function placeOf({ x, z }: { readonly x: number; readonly z: number }): string {
  return `${x.toFixed(3)}:${z.toFixed(3)}`;
}

/** The house models in the camera's frame. @see floorsInView */
function housesInView({
  scatter,
  camera,
}: Pick<SceneFrame, 'scatter' | 'camera'>): readonly ScatterItem[] {
  return scatter.filter(({ house, x, z }) => {
    if (house === undefined) return false;
    const [dx, dz] = [x - camera.x, z - camera.z];
    const ahead = dx * camera.headingX + dz * camera.headingZ;
    const across = Math.abs(dx * camera.headingZ - dz * camera.headingX);
    if (ahead < -10 || across > Math.max(0, ahead) * horizontalSpread(SCREEN) + 10) return false;
    return true;
  });
}

/** How far a house stands off the ground one frame draws, each in metres and never negative. */
export interface OffTheGround {
  /** The ground over its floor at its door end, and at its back. */
  readonly door: number;
  readonly back: number;
  /** The worst corner over air: of the model, or of the smaller house drawn there instead. */
  readonly air: number;
}

/** The same of every house model in the camera's frame, on the ground that frame draws — #4810. */
export function offTheGroundInView(
  frame: Pick<SceneFrame, 'scatter' | 'camera' | 'terrain'>,
): readonly OffTheGround[] {
  const ground = groundHeightReader(frame.terrain.mesh);
  return housesInView(frame).map((item) => {
    const [model, smaller] = [item, smallerOf(item)].map((drawn) => {
      // The smaller house's walls go down as far as the model's (`buildings.ts` §`HOUSE_BASE_METRES`).
      const outline = groundedFootprintOf(drawn);
      if (outline === undefined) throw new Error('no outline');
      // A corner over no ground is no evidence.
      const under = footingCorners(drawn, { ...outline, cut: 0 }).map(([x, z]) => ground(x, z));
      const most = (heights: readonly number[]): number =>
        Math.max(0, ...heights.filter((height) => !Number.isNaN(height)));
      return {
        back: most(under.slice(0, 2).map((height) => height - item.y)),
        door: most(under.slice(2).map((height) => height - item.y)),
        air: most(under.map((height) => item.y - HOUSE_BASE_METRES - height)),
      };
    }) as [OffTheGround, OffTheGround];
    return { door: model.door, back: model.back, air: Math.max(model.air, smaller.air) };
  });
}

/**
 * How far the floor of a village house stands over `ground`, of every place on
 * a 9 by 9 grid over its outline — #4810, finer than any the floor is worked out
 * on: the most, which its base must reach, and the least, which is negative where
 * it is cut in. A place over no ground is no evidence.
 */
export function overGround(
  item: ScatterItem,
  ground: (x: number, z: number) => number,
): { readonly most: number; readonly least: number } {
  const outline = groundedFootprintOf(item);
  if (outline === undefined) throw new Error('no outline');
  const { x, back, front } = outline;
  const over: number[] = [];
  for (let row = 0; row <= 8; row += 1) {
    const ahead = back + ((front - back) * row) / 8;
    for (let place = 0; place <= 4; place += 1) {
      const across = { x: (x * place) / 4, back: ahead, front: ahead, depth: 0, cut: 0 };
      for (const [atX, atZ] of footingCorners(item, across)) over.push(item.y - ground(atX, atZ));
    }
  }
  const known = over.filter((height) => !Number.isNaN(height));
  return { most: Math.max(...known), least: Math.min(...known) };
}

/** A plot's item as the smaller house a frame may draw there instead of its model — #4810. */
export function smallerOf(item: ScatterItem): ScatterItem {
  const { house, ...kind } = item;
  return house === undefined ? item : kind;
}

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
