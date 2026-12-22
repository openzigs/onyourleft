// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Spike #4618 only, never merged: S4, the planting composed for the Central
 * Park stretch. Each row is a run of the road and a band beside it, set by eye
 * from the six views; the plants in a row are spaced and jittered by a hash of
 * the row and the plant, so the planting is the same on every load.
 *
 * A lateral offset is metres from the road's centre line, positive to the
 * rider's left. The road is 7 m wide.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { ScatterItem, ScatterKind } from '../../src/game/scatter';
import { drawnRoadFrame, type CorridorOrigin } from '../../src/game/terrain';

import type { Planted } from './steps';

interface Row {
  readonly from: number;
  readonly to: number;
  /** The band's near and far edge, metres from the centre line; negative is the rider's right. */
  readonly near: number;
  readonly far: number;
  readonly spacing: number;
  readonly kind: ScatterKind;
  readonly scale: readonly [number, number];
}

const tree = (
  from: number,
  to: number,
  near: number,
  far: number,
  spacing: number,
  scale: readonly [number, number] = [1.05, 1.4],
  kind: ScatterKind = 'tree-broadleaf',
): Row => ({ from, to, near, far, spacing, kind, scale });

/** The composition. Read with the views: V1 100 m, V2 400 m, V3 700 m, V4 1 300 m, V5 1 600 m, V6 1 900 m. */
export const CENTRAL_PARK_ROWS: readonly Row[] = [
  // The drive's own avenue: a row of tall trees either side, close to the kerb, the whole stretch.
  tree(-60, 2460, 7, 9.5, 19, [1.9, 2.6]),
  tree(-60, 2460, -9.5, -7, 21, [1.9, 2.6]),
  // A second, looser row behind each.
  tree(-60, 2460, 15, 24, 25, [1.5, 2.4]),
  tree(-60, 2460, -24, -15, 28, [1.5, 2.4]),
  // The reservoir's bank, on the left for the first 350 m: kept low, so the water shows.
  tree(0, 350, 10, 17, 13, [0.8, 1.2], 'shrub'),
  // Woodland on the right from the first bend to the trees view.
  tree(250, 900, -60, -26, 9, [1.4, 2.6]),
  tree(450, 850, 26, 55, 11, [1.4, 2.6]),
  tree(600, 820, 28, 60, 21, [1.2, 1.8], 'tree-conifer'),
  // Understorey along the wooded part.
  tree(250, 900, -16, -10, 15, [0.8, 1.3], 'shrub'),
  tree(450, 850, 10, 15, 17, [0.8, 1.3], 'shrub'),
  // The open ground from 1 000 m: clumps, not a wall, so the skyline still reads.
  tree(950, 1250, -60, -28, 16, [1.5, 2.5]),
  tree(1250, 1500, 28, 70, 15, [1.5, 2.5]),
  tree(1500, 1750, 30, 60, 24, [1.5, 2.5]),
  // The last stretch, under the apartment blocks: a deep belt on the left.
  tree(1700, 2460, 26, 70, 11, [1.4, 2.6]),
  tree(1750, 2460, -18, -11, 21, [0.8, 1.3], 'shrub'),
];

function hash(a: number, b: number, c: number): number {
  let h =
    (Math.imul(a + 1, 0x9e3779b1) ^
      Math.imul(b + 7, 0x85ebca6b) ^
      Math.imul(c + 13, 0xc2b2ae35)) >>>
    0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 0x1_0000_0000;
}

/** Every plant of `rows`, standing on the ground `groundAt` gives. */
export function composedPlanting(
  rows: readonly Row[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  groundAt: (x: number, z: number) => number,
): Planted[] {
  const planted: Planted[] = [];
  rows.forEach((row, index) => {
    const count = Math.floor((row.to - row.from) / row.spacing);
    for (let at = 0; at < count; at += 1) {
      const along = row.from + (at + 0.15 + 0.7 * hash(index, at, 1)) * row.spacing;
      const lateral = row.near + (row.far - row.near) * hash(index, at, 2);
      const frame = drawnRoadFrame(profile, origin, Math.max(0, along));
      if (frame === undefined) continue;
      const x = frame.x + frame.normalX * lateral;
      const z = frame.z + frame.normalZ * lateral;
      const y = groundAt(x, z);
      if (!Number.isFinite(y)) continue;
      const item: ScatterItem = {
        kind: row.kind,
        x,
        y,
        z,
        rotation: hash(index, at, 3) * Math.PI * 2,
        scale: row.scale[0] + (row.scale[1] - row.scale[0]) * hash(index, at, 4),
        variant: Math.floor(hash(index, at, 5) * 6),
      };
      planted.push({ along, item });
    }
  });
  return planted;
}
