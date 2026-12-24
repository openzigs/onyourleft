// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What stands on a drawn side road** — #4821: every wall, coping, guard
 * rail, drystone wall, hedge and fence of a frame whose footprint is over a
 * triangle of a side road the same frame draws. Read off the triangles, not
 * off the segments and half-widths the product keeps things clear by, so a
 * mouth measured wrongly there is not measured wrongly here too.
 *
 * A **`-testing.ts`**: test support, which `check-wiring.mjs` §`isTestSupport`
 * reads by the suffix. Nothing that ships imports it.
 */

import type { SideRoad } from './cross-streets';
import type { SceneFrame } from './port';
import { STRUCTURE_FOOTPRINTS } from './settlements';
import {
  COPING_DEPTH_METRES,
  COPING_OVERHANG_METRES,
  PARAPET_THICKNESS_METRES,
  type BridgePart,
} from './waterways';

/** Whether `part` is a parapet's wall or its coping, and not a slab, an abutment or a pier. */
export function isWall(part: BridgePart): boolean {
  return (
    part.finish === undefined &&
    (part.width === PARAPET_THICKNESS_METRES ||
      (part.width === PARAPET_THICKNESS_METRES + COPING_OVERHANG_METRES &&
        part.height === COPING_DEPTH_METRES))
  );
}

/** One thing that stands on a side road, and where. */
export interface OnASideRoad {
  readonly what: string;
  readonly x: number;
  readonly z: number;
}

/** A thing in a frame, as points of its footprint in plan with the height of its foot. */
interface Standing {
  readonly what: string;
  readonly points: readonly (readonly [number, number])[];
  readonly y: number;
}

/** How far apart a footprint is read, in metres. */
const STEP_METRES = 0.25;

/** How far over or under a side road a thing may be and still stand on it, in metres. */
const SAME_LEVEL_METRES = 2.5;

/**
 * How far inside a box's faces it is read, in metres: a wall on the road's edge
 * and a surface that ends at that edge touch, and neither is on the other.
 */
const TOUCH_METRES = 0.01;

/** A box's footprint: along its axis every quarter metre, at its two faces and its middle. */
function boxPoints(part: Omit<BridgePart, 'finish'>): readonly (readonly [number, number])[] {
  const flat = Math.hypot(part.axisX, part.axisZ);
  const points: [number, number][] = [];
  const steps = Math.max(1, Math.ceil(part.length / STEP_METRES));
  const half = part.width / 2 - TOUCH_METRES;
  for (let step = 0; step <= steps; step += 1) {
    const t = -part.length / 2 + (part.length * step) / steps;
    for (const across of [-half, 0, half]) {
      points.push([
        part.x + part.axisX * t - (part.axisZ / flat) * across,
        part.z + part.axisZ * t + (part.axisX / flat) * across,
      ]);
    }
  }
  return points;
}

/** Every wall, rail and boundary of `frame`. */
function standingIn(frame: SceneFrame): readonly Standing[] {
  const out: Standing[] = [];
  for (const part of frame.water.bridges) {
    if (isWall(part)) out.push({ what: 'parapet', points: boxPoints(part), y: part.y });
  }
  for (const part of frame.guardRails ?? []) {
    out.push({ what: 'guard rail', points: boxPoints(part), y: part.y });
  }
  for (const item of frame.scatter) {
    if (item.kind !== 'wall' && item.kind !== 'hedge' && item.kind !== 'fence') continue;
    const footprint = STRUCTURE_FOOTPRINTS[item.kind];
    const points: [number, number][] = [];
    const cos = Math.cos(item.rotation);
    const sin = Math.sin(item.rotation);
    const length = footprint.front - footprint.back;
    const steps = Math.ceil(length / STEP_METRES);
    for (let step = 0; step <= steps; step += 1) {
      const along = footprint.back + (length * step) / steps;
      for (const across of [-footprint.x, 0, footprint.x]) {
        points.push([item.x + across * cos + along * sin, item.z - across * sin + along * cos]);
      }
    }
    out.push({ what: item.kind, points, y: item.y });
  }
  return out;
}

/** Whether `(x, z)` is over a triangle of `road`'s, at about the height `y`. */
export function onItsSurface(road: SideRoad, x: number, z: number, y: number): boolean {
  const { positions, indices } = road.mesh;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => {
      const vertex = (indices[at + corner] as number) * 3;
      return [
        positions[vertex] as number,
        positions[vertex + 1] as number,
        positions[vertex + 2] as number,
      ] as const;
    }) as [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ];
    if (
      x < Math.min(a[0], b[0], c[0]) ||
      x > Math.max(a[0], b[0], c[0]) ||
      z < Math.min(a[2], b[2], c[2]) ||
      z > Math.max(a[2], b[2], c[2])
    ) {
      continue;
    }
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    // A skirt's upright face covers nothing in plan.
    if (Math.abs(area) < 1e-6) continue;
    const u = ((b[0] - x) * (c[2] - z) - (c[0] - x) * (b[2] - z)) / area;
    const v = ((c[0] - x) * (a[2] - z) - (a[0] - x) * (c[2] - z)) / area;
    if (u < 0 || v < 0 || u + v > 1) continue;
    if (Math.abs(u * a[1] + v * b[1] + (1 - u - v) * c[1] - y) < SAME_LEVEL_METRES) return true;
  }
  return false;
}

/** Everything of `frame` that stands on one of `roads`: its own side roads, unless given. */
export function standingOnSideRoads(
  frame: SceneFrame,
  roads: readonly SideRoad[] = frame.sideRoads,
): readonly OnASideRoad[] {
  const boxes = roads.map((road) => {
    const p = road.mesh.positions;
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (let at = 0; at + 2 < p.length; at += 3) {
      box.minX = Math.min(box.minX, p[at] as number);
      box.maxX = Math.max(box.maxX, p[at] as number);
      box.minZ = Math.min(box.minZ, p[at + 2] as number);
      box.maxZ = Math.max(box.maxZ, p[at + 2] as number);
    }
    return { road, box };
  });
  const found: OnASideRoad[] = [];
  for (const { what, points, y } of standingIn(frame)) {
    for (const [x, z] of points) {
      const on = boxes.some(
        ({ road, box }) =>
          x >= box.minX &&
          x <= box.maxX &&
          z >= box.minZ &&
          z <= box.maxZ &&
          onItsSurface(road, x, z, y),
      );
      if (!on) continue;
      found.push({ what, x, z });
      break;
    }
  }
  return found;
}
