// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A corridor with a square left out of it, as if the map had never been read
 * there — #4408, ADR 0116 D-2.
 *
 * A ride that takes its map data up while it is moving
 * (`late-scenery.ts`) must not change anything the rider can already see. The
 * world is placed from {@link WorldCorridor.covered} stretch by stretch (ADR
 * 0054 D-4.2), and a stretch the map does not cover is the procedural world
 * the ride has drawn all along. So the square round the rider is made one of
 * those: nothing in it is covered, and no line, outline or point reaches into
 * it. Every placement rule then does there exactly what it does at a privacy
 * zone's edge, and none of them needs to know a ride started without its map.
 *
 * - **Lines** (streets, footways, water lines, railways) are cut at the
 *   square's sides, each piece keeping its street's own fields.
 * - **Land-use and water polygons** are cut into the parts to its left, to its
 *   right, below and above, as a tile's edge cuts them already.
 * - **Buildings** that reach into it are dropped whole: half a house is none.
 * - **Moving cars** need no covered ground, so the square is named
 *   ({@link WorldCorridor.keptOut}) and `moving-cars.ts` drives none in it.
 * - **Points** in it (signals, crossing tags) are dropped.
 * - **Place points are kept**: one says how big a settlement is within
 *   kilometres (ADR 0055), stands for no thing on the ground, and lifts only
 *   stretches the map covers.
 */

import type { WorldCorridor } from './corridor';

/** An axis-aligned box in the corridor's local metres. */
export type CorridorBox = WorldCorridor['coveredBoxes'][number];

/** `corridor` with nothing of it inside `square`. @see the header */
export function corridorOutside(corridor: WorldCorridor, square: CorridorBox): WorldCorridor {
  const lines = <T extends { readonly line: Float32Array }>(features: readonly T[]): T[] =>
    features.flatMap((feature) => {
      if (!reaches(boundsOf(feature.line), square)) return [feature];
      return lineOutside(feature.line, square).map((line) => ({ ...feature, line }));
    });
  const points = <T extends { readonly x: number; readonly z: number }>(features: readonly T[]) =>
    features.filter((feature) => !inside(square, feature.x, feature.z));
  return {
    ...corridor,
    keptOut: square,
    covered: (x, z) => !inside(square, x, z) && corridor.covered(x, z),
    coveredBoxes: corridor.coveredBoxes.flatMap((box) => boxOutside(box, square)),
    landUse: corridor.landUse.flatMap((feature) => {
      const outer = feature.rings[0];
      if (outer === undefined || !reaches(boundsOf(outer), square)) return [feature];
      return ringsOutside(feature.rings, square).map((rings) => ({ ...feature, rings }));
    }),
    buildings: corridor.buildings.filter((building) => {
      const outer = building.rings[0];
      return outer === undefined || !reaches(boundsOf(outer), square);
    }),
    paths: lines(corridor.paths),
    streets: lines(corridor.streets),
    ...(corridor.waterLines === undefined ? {} : { waterLines: lines(corridor.waterLines) }),
    ...(corridor.rails === undefined ? {} : { rails: lines(corridor.rails) }),
    ...(corridor.signals === undefined ? {} : { signals: points(corridor.signals) }),
    ...(corridor.railCrossings === undefined
      ? {}
      : { railCrossings: points(corridor.railCrossings) }),
  };
}

function inside(box: CorridorBox, x: number, z: number): boolean {
  return x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ;
}

function reaches(a: CorridorBox, b: CorridorBox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ;
}

function boundsOf(points: Float32Array): CorridorBox {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let at = 0; at + 1 < points.length; at += 2) {
    const x = points[at] as number;
    const z = points[at + 1] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

/** The four parts of the plane outside `square`: left, right, and between them below and above. */
function partsOutside(square: CorridorBox): readonly CorridorBox[] {
  const { minX, maxX, minZ, maxZ } = square;
  const low = Number.NEGATIVE_INFINITY;
  const high = Number.POSITIVE_INFINITY;
  return [
    { minX: low, maxX: minX, minZ: low, maxZ: high },
    { minX: maxX, maxX: high, minZ: low, maxZ: high },
    { minX, maxX, minZ: low, maxZ: minZ },
    { minX, maxX, minZ: maxZ, maxZ: high },
  ];
}

/** `box` less `square`: itself, or at most four boxes that together are what is left of it. */
function boxOutside(box: CorridorBox, square: CorridorBox): readonly CorridorBox[] {
  if (!reaches(box, square)) return [box];
  return partsOutside(square).flatMap((part) => {
    const left = {
      minX: Math.max(box.minX, part.minX),
      maxX: Math.min(box.maxX, part.maxX),
      minZ: Math.max(box.minZ, part.minZ),
      maxZ: Math.min(box.maxZ, part.maxZ),
    };
    return left.minX < left.maxX && left.minZ < left.maxZ ? [left] : [];
  });
}

/**
 * The stretches of `line` outside `square`, in its own direction. Each segment
 * is entered and left at most once, a square being convex.
 */
function lineOutside(line: Float32Array, square: CorridorBox): readonly Float32Array[] {
  const pieces: Float32Array[] = [];
  let piece: number[] = [];
  const end = (): void => {
    if (piece.length >= 4) pieces.push(Float32Array.from(piece));
    piece = [];
  };
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    const within = shareInside(ax, az, bx, bz, square);
    if (within === undefined) {
      if (piece.length === 0) piece.push(ax, az);
      piece.push(bx, bz);
      continue;
    }
    const [from, to] = within;
    if (from > 0) {
      if (piece.length === 0) piece.push(ax, az);
      piece.push(ax + (bx - ax) * from, az + (bz - az) * from);
    }
    end();
    if (to < 1) piece.push(ax + (bx - ax) * to, az + (bz - az) * to, bx, bz);
  }
  end();
  return pieces;
}

/** The share of the segment inside `square`, as `[from, to]`, or none — Liang and Barsky's clip. */
function shareInside(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  square: CorridorBox,
): readonly [number, number] | undefined {
  let from = 0;
  let to = 1;
  for (const [start, step, low, high] of [
    [ax, bx - ax, square.minX, square.maxX],
    [az, bz - az, square.minZ, square.maxZ],
  ] as const) {
    if (step === 0) {
      if (start <= low || start >= high) return undefined;
      continue;
    }
    const first = (low - start) / step;
    const second = (high - start) / step;
    from = Math.max(from, Math.min(first, second));
    to = Math.min(to, Math.max(first, second));
  }
  return from < to ? [from, to] : undefined;
}

/** A polygon's rings outside `square`: one set for each part of the plane it reaches. */
function ringsOutside(
  rings: readonly Float32Array[],
  square: CorridorBox,
): readonly (readonly Float32Array[])[] {
  return partsOutside(square).flatMap((part) => {
    const [outer, ...holes] = rings.map((ring) => ringWithin(ring, part));
    if (outer === undefined || outer.length < 6) return [];
    return [[outer, ...holes.filter((hole) => hole.length >= 6)]];
  });
}

/** `ring` cut to `part`, a side at a time — Sutherland and Hodgman's clip. */
function ringWithin(ring: Float32Array, part: CorridorBox): Float32Array {
  let points: readonly number[] = Array.from(ring);
  for (const [axis, bound, keepBelow] of [
    [0, part.maxX, true],
    [0, part.minX, false],
    [1, part.maxZ, true],
    [1, part.minZ, false],
  ] as const) {
    if (!Number.isFinite(bound)) continue;
    const cut: number[] = [];
    for (let at = 0; at + 1 < points.length; at += 2) {
      const before = (at + points.length - 2) % points.length;
      const a = [points[before] as number, points[before + 1] as number] as const;
      const b = [points[at] as number, points[at + 1] as number] as const;
      const keeps = (value: number): boolean => (keepBelow ? value <= bound : value >= bound);
      if (keeps(a[axis]) !== keeps(b[axis])) {
        const share = (bound - a[axis]) / (b[axis] - a[axis]);
        cut.push(a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share);
      }
      if (keeps(b[axis])) cut.push(b[0], b[1]);
    }
    points = cut;
  }
  return Float32Array.from(points);
}
