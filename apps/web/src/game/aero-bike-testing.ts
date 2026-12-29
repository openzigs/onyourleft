// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The committed road bike, for the suites — #5037: `aero_bike.glb` read by the
 * product's own loader and `aeroBikeShapesOf`, with a stand-in for each map.
 * So what a test measures is the shape that ships, through the reader that
 * draws it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  AERO_BIKE_PARTS,
  AERO_CRANK_REST_RADIANS,
  AERO_FRONT_HUB_Z,
  AERO_REAR_HUB_Z,
  movedBikePoint,
  type AeroBikeMotion,
  type AeroBikePart,
} from './aero-bike';
import { WHEEL_RADIUS } from './bicycle';
import {
  AERO_BIKE_DEFAULT_SCHEME,
  REALISTIC_BICYCLE,
  REALISTIC_BICYCLE_MAP_NAMES,
  type AeroBikeScheme,
} from './realistic-assets';
import type { AeroBikeShapes, RealisticBicycle, RealisticLoaders } from './three-renderer';

// Not `import.meta.url`, which is no file's in a jsdom suite.
const SHIPPED = join(import.meta.dirname, '../../public/realistic');

/** What of the renderer this needs, so that a suite which resets its modules can hand in its own. */
type Reader = Pick<
  typeof import('./three-renderer'),
  'aeroBikeShapesOf' | 'compressedRealisticLoaders'
>;

/** The committed file as the product's loader reads it: what a suite's own loader answers with. */
export async function committedBicycleScene(
  renderer: Pick<Reader, 'compressedRealisticLoaders'>,
): ReturnType<RealisticLoaders['model']> {
  const global = globalThis as { ProgressEvent?: unknown; self?: unknown };
  const { ProgressEvent: progress, self: own } = global;
  // What three's loaders read that Node lacks.
  global.ProgressEvent ??= Event;
  global.self ??= globalThis;
  const loaders = renderer.compressedRealisticLoaders({ has: () => false, get: () => null });
  const file = readFileSync(join(SHIPPED, REALISTIC_BICYCLE)).toString('base64');
  try {
    return await loaders.model(`data:model/gltf-binary;base64,${file}`);
  } finally {
    loaders.dispose();
    if (progress === undefined) delete global.ProgressEvent;
    if (own === undefined) delete global.self;
  }
}

/** The bicycle a loaded realistic world holds, in `scheme`. Each map is an object of its own name. */
export async function committedBicycle(
  renderer: Reader,
  scheme: AeroBikeScheme = AERO_BIKE_DEFAULT_SCHEME,
): Promise<RealisticBicycle> {
  return {
    shapes: renderer.aeroBikeShapesOf(await committedBicycleScene(renderer), scheme),
    maps: Object.fromEntries(
      REALISTIC_BICYCLE_MAP_NAMES.map((name) => [
        name,
        { isTexture: true, name, dispose: () => undefined },
      ]),
    ) as never,
    scheme,
  };
}

export type BikePoint = readonly [number, number, number];

/** One triangle of the near bicycle as it is drawn, and what it moves with. */
export interface BikeTriangle {
  readonly part: AeroBikePart;
  readonly corners: readonly [BikePoint, BikePoint, BikePoint];
}

/** Every triangle of a level of the bicycle, where `motion` puts it, in the bicycle's own frame. */
export function bikeTriangles(
  shapes: Pick<AeroBikeShapes, 'near' | 'mid' | 'jockeys'>,
  motion: AeroBikeMotion,
  level: 'near' | 'mid' = 'near',
): readonly BikeTriangle[] {
  return (['paint', 'parts'] as const).flatMap((which) => {
    const geometry = shapes[level][which];
    const position = geometry.getAttribute('position');
    const index = geometry.index;
    if (index === null) throw new Error('the bicycle has no triangles');
    const partAt = (at: number): AeroBikePart =>
      which === 'paint'
        ? geometry.getAttribute('oylSteer').getX(at) === 1
          ? 'steer'
          : 'frame'
        : (AERO_BIKE_PARTS[Math.round(geometry.getAttribute('oylBicyclePart').getX(at))] ??
          'frame');
    const points = Array.from({ length: position.count }, (_, at): BikePoint => {
      const { x, y, z } = movedBikePoint(
        partAt(at),
        { x: position.getX(at), y: position.getY(at), z: position.getZ(at) },
        motion,
        shapes.jockeys,
      );
      return [x, y, z];
    });
    return Array.from({ length: index.count / 3 }, (_, at): BikeTriangle => {
      const [a, b, c] = [0, 1, 2].map((corner) => index.getX(at * 3 + corner)) as [
        number,
        number,
        number,
      ];
      return {
        part: partAt(a),
        corners: [points[a] as BikePoint, points[b] as BikePoint, points[c] as BikePoint],
      };
    });
  });
}

const minus = (p: BikePoint, q: BikePoint): BikePoint => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const dot = (p: BikePoint, q: BikePoint): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/** From a point to a triangle, squared, and which side of it the point is (Ericson, *Real-Time Collision Detection* §5.1.5). */
interface FromTriangle {
  square: number;
  outside: boolean;
}

/**
 * Writes `found`. No arrays: a suite asks this tens of millions of times, and
 * making them was most of its cost.
 */
function toTriangle(
  [px, py, pz]: BikePoint,
  [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]: BikeTriangle['corners'],
  found: FromTriangle,
): void {
  const [abx, aby, abz] = [bx - ax, by - ay, bz - az];
  const [acx, acy, acz] = [cx - ax, cy - ay, cz - az];
  const [apx, apy, apz] = [px - ax, py - ay, pz - az];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const abab = abx * abx + aby * aby + abz * abz;
  const abac = abx * acx + aby * acy + abz * acz;
  const acac = acx * acx + acy * acy + acz * acz;
  // The same two products from the other corners, `p − b` and `p − c`.
  const [d3, d4] = [d1 - abab, d2 - abac];
  const [d5, d6] = [d1 - abac, d2 - acac];
  const vc = d1 * d4 - d3 * d2;
  const vb = d5 * d2 - d1 * d6;
  const va = d3 * d6 - d5 * d4;
  let v = 0;
  let w = 0;
  if (d1 <= 0 && d2 <= 0) {
    // The first corner.
  } else if (d3 >= 0 && d4 <= d3) v = 1;
  else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
  else if (d6 >= 0 && d5 <= d6) w = 1;
  else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
  else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    v = 1 - w;
  } else {
    v = vb / (va + vb + vc);
    w = vc / (va + vb + vc);
  }
  const x = apx - v * abx - w * acx;
  const y = apy - v * aby - w * acy;
  const z = apz - v * abz - w * acz;
  found.square = x * x + y * y + z * z;
  found.outside =
    x * (aby * acz - abz * acy) + y * (abz * acx - abx * acz) + z * (abx * acy - aby * acx) >= 0;
}

/** What of the bicycle is nearest a point, and how far its surface is: negative from inside it. */
export interface BikeGap {
  readonly metres: number;
  readonly part: AeroBikePart | 'nothing';
}

type Span = readonly [number, number];
type Box = readonly [Span, Span, Span];

/** Triangles near each other and the box they are in, in halves down to a few. */
interface Heap {
  readonly box: Box;
  readonly triangles: readonly BikeTriangle[];
  readonly halves: readonly Heap[];
}

function heapOf(triangles: readonly BikeTriangle[]): Heap {
  const box = [0, 1, 2].map((axis): Span => {
    let [least, most] = [Infinity, -Infinity];
    for (const { corners } of triangles)
      for (const corner of corners) {
        least = Math.min(least, corner[axis] ?? 0);
        most = Math.max(most, corner[axis] ?? 0);
      }
    return [least, most];
  }) as unknown as Box;
  if (triangles.length <= 4) return { box, triangles, halves: [] };
  const wide = box.map(([least, most]) => most - least);
  const axis = wide.indexOf(Math.max(...wide));
  const middle = ({ corners }: BikeTriangle): number =>
    corners.reduce((sum, corner) => sum + (corner[axis] ?? 0), 0);
  const sorted = [...triangles].sort((a, b) => middle(a) - middle(b));
  const half = sorted.length >> 1;
  return {
    box,
    triangles: [],
    halves: [heapOf(sorted.slice(0, half)), heapOf(sorted.slice(half))],
  };
}

/** How far a point is from a box, squared, `0` inside it: never more than from what is in it. */
function toBox([x, y, z]: BikePoint, [xs, ys, zs]: Box): number {
  const across = Math.max(xs[0] - x, x - xs[1], 0);
  const up = Math.max(ys[0] - y, y - ys[1], 0);
  const along = Math.max(zs[0] - z, z - zs[1], 0);
  return across * across + up * up + along * along;
}

/**
 * What moves as one, and so is searched in its own frame. The wheels turn too,
 * but as the discs they are, and the chain's two small ones as near discs.
 */
const MOVING_TOGETHER: readonly (readonly AeroBikePart[])[] = [
  ['steer', 'wheelF', 'spokesF'],
  ['crank'],
  ['pedalL'],
  ['pedalR'],
];

/** The motion that leaves every part where the model's file has it. */
export const AS_MODELLED: AeroBikeMotion = {
  steer: 0,
  wheel: 0,
  crank: -AERO_CRANK_REST_RADIANS,
  pedals: [0, 0],
};

/** Takes a drawn point back to where the model's file has it, for a part that `motion` has moved. */
function unmoved(part: AeroBikePart, motion: AeroBikeMotion): (point: BikePoint) => BikePoint {
  const drawn = (x: number, y: number, z: number): BikePoint => {
    const at = movedBikePoint(part, { x, y, z }, motion);
    return [at.x, at.y, at.z];
  };
  const middle = drawn(0, 0, 0);
  const [x, y, z] = [drawn(1, 0, 0), drawn(0, 1, 0), drawn(0, 0, 1)].map((each) =>
    minus(each, middle),
  ) as [BikePoint, BikePoint, BikePoint];
  return (point) => {
    const off = minus(point, middle);
    return [dot(off, x), dot(off, y), dot(off, z)];
  };
}

/**
 * Finds how far a point of the bicycle's frame is from the surface of
 * `triangles`, up to `reach`: beyond it the answer is `reach` and `nothing`.
 * With `wheels`, each wheel is a disc as thick as its tyre as well, so that a
 * limb between two spokes is in the wheel and not clear of it.
 *
 * With no motion the triangles are searched where they are. With one, they are
 * to be {@link AS_MODELLED}, and each point is taken back into the frame of
 * what moves, so that one search does for the bicycle however it is drawn.
 */
export function bikeGap(
  triangles: readonly BikeTriangle[],
  reach: number,
  wheels = false,
): (motion?: AeroBikeMotion) => (point: BikePoint) => BikeGap {
  const search = (
    held: readonly BikeTriangle[],
    wheel?: { readonly part: AeroBikePart; readonly hub: number },
  ): ((point: BikePoint) => BikeGap) => {
    const whole = heapOf(held);
    const found: FromTriangle = { square: 0, outside: true };
    return (point) => {
      let off = reach;
      let part: BikeGap['part'] = 'nothing';
      // Nearest an edge, a point is as far from both its sides, and is outside
      // where it is in front of either.
      let outside = true;
      let within = (reach + SAME_METRES) ** 2;
      const visit = ({ triangles: few, halves }: Heap): void => {
        for (const triangle of few) {
          toTriangle(point, triangle.corners, found);
          if (found.square > within) continue;
          const metres = Math.sqrt(found.square);
          outside = found.outside || (outside && metres > off - SAME_METRES);
          if (metres >= off) continue;
          ({ part } = triangle);
          off = metres;
          within = (off + SAME_METRES) ** 2;
        }
        const [one, other] = halves;
        if (one === undefined || other === undefined) return;
        // The nearer half first, which most often rules the other out.
        const [toOne, toOther] = [toBox(point, one.box), toBox(point, other.box)];
        const oneFirst = toOne <= toOther;
        if (Math.min(toOne, toOther) <= within) visit(oneFirst ? one : other);
        if (Math.max(toOne, toOther) <= within) visit(oneFirst ? other : one);
      };
      if (toBox(point, whole.box) <= within) visit(whole);
      const nearest = { metres: outside || off > DEEPEST_INSIDE_METRES ? off : -off, part };
      if (!wheels || wheel === undefined) return nearest;
      const past = Math.hypot(point[1] - WHEEL_RADIUS, point[2] - wheel.hub) - WHEEL_RADIUS;
      const across = Math.abs(point[0]) - TYRE_HALF_WIDTH_METRES;
      const metres =
        Math.hypot(Math.max(0, past), Math.max(0, across)) + Math.min(0, Math.max(past, across));
      return metres < nearest.metres ? { metres, part: wheel.part } : nearest;
    };
  };
  const still = search(
    triangles.filter(({ part }) => !MOVING_TOGETHER.flat().includes(part)),
    { part: 'wheelR', hub: AERO_REAR_HUB_Z },
  );
  const moving = MOVING_TOGETHER.map((together) => ({
    moved: together[0] as AeroBikePart,
    find: search(
      triangles.filter(({ part }) => together.includes(part)),
      together.includes('wheelF') ? { part: 'wheelF', hub: AERO_FRONT_HUB_Z } : undefined,
    ),
  }));
  return (motion) => {
    const each = moving.map(({ moved, find }) => {
      const back = motion === undefined ? undefined : unmoved(moved, motion);
      return (point: BikePoint) => find(back === undefined ? point : back(point));
    });
    return (point) =>
      each.reduce((least, find) => {
        const found = find(point);
        return found.metres < least.metres ? found : least;
      }, still(point));
  };
}

/** Two distances nearer than this are the same corner's or edge's, met from two triangles. */
const SAME_METRES = 1e-7;

/**
 * No tube, saddle or hood is twice this thick, so a point further than it from
 * the nearest face, and behind it, is outside a part drawn with that side open.
 */
const DEEPEST_INSIDE_METRES = 0.02;

/** Half a 28 mm tyre. */
const TYRE_HALF_WIDTH_METRES = 0.014;
