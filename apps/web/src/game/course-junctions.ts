// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Course junctions turned through — #4364: **a course ride's turn at a
 * mapped junction drawn as roads meeting**, as #3133 draws an open-world
 * ride's (`junction-surface.ts`).
 *
 * ## Why
 *
 * The owner's report of 2026-12-14: "When you are riding a course and we turn
 * the junctions aren't always drawn correctly. A lot of times it is rendered
 * as the road just curving as opposed to a junction." `scene.ts`
 * §`SceneInput.junctionsTurned` had one supplier, the open-world road
 * follower, which reads its street graph. A course ride has no street graph,
 * so it had no junction surface, and `terrain.ts` §`roadCorridor` rounded
 * every turn over `BEND_SMOOTHING_METRES` like any bend.
 *
 * ## How a junction is found
 *
 * From the corridor's mapped streets (`WorldCorridor.streets`), the ones
 * `cross-streets.ts` §`meetsAtGrade` keeps:
 *
 * - **a node** is a street vertex within {@link COURSE_JUNCTION_MATCH_METRES}
 *   of the drawn road (`road-grid.ts` §`passesOnDrawnRoad`) from which three
 *   or more streets leave. Vertices within {@link NODE_SAME_METRES} are one
 *   node, as two tiles' copies of a street's node are; and a way leaving in
 *   the same direction as another, within `cross-streets.ts`
 *   §`ARM_SAME_DEGREES`, is the same way, so a street split at the node or a
 *   tile's overlapping copy is no extra arm;
 * - **the route rides through it** where the route, read
 *   {@link ROUTE_READ_METRES} either side of the node's distance along it,
 *   lies within {@link ROUTE_ARM_DEGREES} of one way in and of another way
 *   out;
 * - **and turns there** where those two ways are
 *   `junction-surface.ts` §`TURNED_JUNCTION_DEGREES` or more from straight
 *   on, read off the streets and not off the route, which wanders.
 *
 * Every other way from the node is handed on as a way not taken, at its
 * street's class (`cross-streets.ts` §`SIDE_ROAD_WIDTHS`), the width its
 * stub is drawn at past the mouth. A bend with no node — two streets meeting
 * end to end, or none mapped — stays a smooth bend, as before. Two nodes
 * within `cross-streets.ts` §`JUNCTION_MERGE_METRES` of each other along the
 * route are one junction, the nearer the route's.
 *
 * **Every pass through a node** (#4414): a node is matched to the route on
 * each pass of the drawn road within reach of it, not only the nearest, so a
 * route that turns through the same junction twice — out and back — has it
 * drawn on both passes, each with its own way in and way out.
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message, and it
 * reads no street name.
 *
 * Pure but for its cache, and names no rendering library.
 */

import { positionAt, type RouteProfile } from '@onyourleft/domain';

import {
  ARM_SAME_DEGREES,
  JUNCTION_MERGE_METRES,
  meetsAtGrade,
  SIDE_ROAD_WIDTHS,
  widthClassOf,
} from './cross-streets';
import {
  JUNCTION_HEADING_METRES,
  TURNED_JUNCTION_DEGREES,
  type JunctionWay,
  type TurnedJunction,
} from './junction-surface';
import { passesOnDrawnRoad, roadNeighbourhood } from './road-grid';
import { geographicOfGround, localGroundPosition, type CorridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/**
 * How far a street's node may be from the drawn road and still be a junction
 * the route rides through, in metres: **12**. A recorded ride's track wanders
 * off the street it was ridden on — a phone's fix is good to about 5 m in the
 * open and twice that among buildings — and the drawn road cuts a square
 * corner by a few metres more (`terrain.ts` §`BEND_SMOOTHING_METRES`). Less
 * than a block, so no node of the next street over is matched.
 */
export const COURSE_JUNCTION_MATCH_METRES = 12;

/**
 * How far either side of a node the route is read to learn which ways it
 * rides, in metres: **30**. Far enough that a track
 * {@link COURSE_JUNCTION_MATCH_METRES} off its street still reads within
 * about 22° of it.
 */
const ROUTE_READ_METRES = 30;

/**
 * How far from a way's heading the route may read and still be riding it, in
 * degrees: **45**, half the angle between neighbouring ways of a square
 * crossroads, so the route can match only one of them.
 */
const ROUTE_ARM_DEGREES = 45;

/** Street vertices this close are one node, in metres: **1**, more than a z15 tile's quantum. */
const NODE_SAME_METRES = 1;

/** A street vertex near the road, and every street through it. */
interface Node {
  readonly x: number;
  readonly z: number;
  readonly at: { readonly street: WorldCorridor['streets'][number]; readonly index: number }[];
}

/** One way leaving a node: its heading, a unit vector, the point it is read at, and its width. */
interface Way {
  readonly x: number;
  readonly z: number;
  readonly towardX: number;
  readonly towardZ: number;
  width: number;
}

/** Degrees between two unit vectors. */
function degreesBetween(a: { x: number; z: number }, b: { x: number; z: number }): number {
  const cosine = Math.max(-1, Math.min(1, a.x * b.x + a.z * b.z));
  return (Math.acos(cosine) * 180) / Math.PI;
}

/** Every street vertex within reach of the drawn road, as nodes. */
function nodesNearRoad(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly Node[] {
  const near = roadNeighbourhood(profile, origin, COURSE_JUNCTION_MATCH_METRES);
  const cells = new Map<string, Node[]>();
  const nodes: Node[] = [];
  for (const street of corridor.streets) {
    if (!meetsAtGrade(street)) continue;
    const line = street.line;
    for (let index = 0; index + 1 < line.length; index += 2) {
      const x = line[index] as number;
      const z = line[index + 1] as number;
      if (!Number.isFinite(x) || !Number.isFinite(z) || !near.near(x, x, z, z)) continue;
      const cellX = Math.floor(x / NODE_SAME_METRES);
      const cellZ = Math.floor(z / NODE_SAME_METRES);
      let node: Node | undefined;
      for (let dx = -1; dx <= 1 && node === undefined; dx += 1) {
        for (let dz = -1; dz <= 1 && node === undefined; dz += 1) {
          node = cells
            .get(`${String(cellX + dx)},${String(cellZ + dz)}`)
            ?.find((each) => Math.hypot(each.x - x, each.z - z) <= NODE_SAME_METRES);
        }
      }
      if (node === undefined) {
        node = { x, z, at: [] };
        nodes.push(node);
        const key = `${String(cellX)},${String(cellZ)}`;
        const cell = cells.get(key);
        if (cell === undefined) cells.set(key, [node]);
        else cell.push(node);
      }
      node.at.push({ street, index });
    }
  }
  return nodes;
}

/**
 * The point {@link JUNCTION_HEADING_METRES} along `line` from its vertex at
 * `index`, in direction `step` (`±2` floats), or its far end where it is
 * shorter; none where no vertex follows.
 */
function walked(
  line: Float32Array,
  index: number,
  step: number,
): { x: number; z: number } | undefined {
  let px = line[index] as number;
  let pz = line[index + 1] as number;
  let metres = 0;
  let moved = false;
  for (let at = index + step; at >= 0 && at + 1 < line.length; at += step) {
    const x = line[at] as number;
    const z = line[at + 1] as number;
    if (!Number.isFinite(x) || !Number.isFinite(z)) break;
    const length = Math.hypot(x - px, z - pz);
    if (metres + length >= JUNCTION_HEADING_METRES && length > 0) {
      const share = (JUNCTION_HEADING_METRES - metres) / length;
      return { x: px + (x - px) * share, z: pz + (z - pz) * share };
    }
    metres += length;
    px = x;
    pz = z;
    moved = true;
  }
  return moved ? { x: px, z: pz } : undefined;
}

/** Every way leaving `node`, one per direction. */
function waysFrom(node: Node): readonly Way[] {
  const ways: Way[] = [];
  for (const { street, index } of node.at) {
    const width = SIDE_ROAD_WIDTHS[widthClassOf(street)];
    for (const step of [-2, 2]) {
      const toward = walked(street.line, index, step);
      if (toward === undefined) continue;
      const length = Math.hypot(toward.x - node.x, toward.z - node.z);
      if (!(length > 1e-3)) continue;
      const heading = { x: (toward.x - node.x) / length, z: (toward.z - node.z) / length };
      const same = ways.find((way) => degreesBetween(way, heading) < ARM_SAME_DEGREES);
      if (same !== undefined) {
        same.width = Math.max(same.width, width);
        continue;
      }
      ways.push({ ...heading, towardX: toward.x, towardZ: toward.z, width });
    }
  }
  return ways;
}

/** The way of `ways` the route rides at `metres` along it, read from `node`; none where it is on none. */
function wayRidden(
  profile: RouteProfile,
  origin: CorridorOrigin,
  node: Node,
  metres: number,
  ways: readonly Way[],
): Way | undefined {
  const there = localGroundPosition(origin, positionAt(profile, metres));
  const length = Math.hypot(there.x - node.x, there.z - node.z);
  if (!(length > 1e-3)) return undefined;
  const heading = { x: (there.x - node.x) / length, z: (there.z - node.z) / length };
  let best: Way | undefined;
  let least = ROUTE_ARM_DEGREES;
  for (const way of ways) {
    const degrees = degreesBetween(way, heading);
    if (degrees <= least) {
      least = degrees;
      best = way;
    }
  }
  return best;
}

/** One corridor's junctions turned through on the first lap, kept with the view they were found on. */
const found = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; origin: CorridorOrigin; junctions: readonly TurnedJunction[] }
>();

/** The same frame by value: a course profile's origin is built afresh on every ride frame. */
function sameOrigin(a: CorridorOrigin, b: CorridorOrigin): boolean {
  return a.latitude === b.latitude && a.longitude === b.longitude && a.elevation === b.elevation;
}

/** Every junction the route turns through on its first lap, in route order — the module note. */
function firstLap(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly TurnedJunction[] {
  const cached = found.get(corridor);
  if (cached?.profile === profile && sameOrigin(cached.origin, origin)) return cached.junctions;
  const turned: { readonly distance: number; readonly junction: TurnedJunction }[] = [];
  for (const node of nodesNearRoad(corridor, profile, origin)) {
    if (node.at.length < 2) continue;
    const passes = passesOnDrawnRoad(profile, origin, node.x, node.z, COURSE_JUNCTION_MATCH_METRES);
    if (passes.length === 0) continue;
    const ways = waysFrom(node);
    if (ways.length < 3) continue;
    const wayOf = (way: Way): JunctionWay => ({
      toward: geographicOfGround(origin, way.towardX, way.towardZ),
      width: way.width,
    });
    // #4414: each pass turns, or rides through, on its own ways.
    for (const onRoad of passes) {
      const back = wayRidden(profile, origin, node, onRoad.along - ROUTE_READ_METRES, ways);
      const on = wayRidden(profile, origin, node, onRoad.along + ROUTE_READ_METRES, ways);
      if (back === undefined || on === undefined || back === on) continue;
      // From straight on: the way in turned back on itself against the way out.
      if (180 - degreesBetween(back, on) < TURNED_JUNCTION_DEGREES) continue;
      turned.push({
        distance: onRoad.distance,
        junction: {
          junction: onRoad.along,
          position: geographicOfGround(origin, node.x, node.z),
          taken: wayOf(on),
          ways: ways.filter((way) => way !== back && way !== on).map(wayOf),
        },
      });
    }
  }
  turned.sort((a, b) => a.junction.junction - b.junction.junction);
  const junctions: TurnedJunction[] = [];
  let last: (typeof turned)[number] | undefined;
  for (const each of turned) {
    if (
      last !== undefined &&
      each.junction.junction - last.junction.junction <= JUNCTION_MERGE_METRES
    ) {
      if (each.distance < last.distance) {
        junctions[junctions.length - 1] = each.junction;
        last = each;
      }
      continue;
    }
    junctions.push(each.junction);
    last = each;
  }
  found.set(corridor, { profile, origin, junctions });
  return junctions;
}

/** Each lap's junctions after the first, by the first lap's list: the same objects for the same lap. */
const laps = new WeakMap<readonly TurnedJunction[], Map<number, readonly TurnedJunction[]>>();

/** `junctions` on lap `lap` of a loop `total` metres round. */
function onLap(
  junctions: readonly TurnedJunction[],
  lap: number,
  total: number,
): readonly TurnedJunction[] {
  if (lap === 0) return junctions;
  let byLap = laps.get(junctions);
  if (byLap === undefined) {
    byLap = new Map();
    laps.set(junctions, byLap);
  }
  let shifted = byLap.get(lap);
  if (shifted === undefined) {
    shifted = junctions.map((each) => ({ ...each, junction: each.junction + lap * total }));
    byLap.set(lap, shifted);
  }
  return shifted;
}

/**
 * Every junction a course ride on `profile` turns through from `fromMetres`
 * to `toMetres` of its odometer, found from `corridor`'s mapped streets —
 * the module note — as `scene.ts` §`SceneInput.junctionsTurned` carries an
 * open-world ride's. Found once a corridor and view; on a loop, each lap's
 * are the same objects every frame, at that lap's odometer reading.
 */
export function courseJunctionsTurned(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  fromMetres: number,
  toMetres: number,
): readonly TurnedJunction[] {
  const junctions = firstLap(corridor, profile, origin);
  const total: number = profile.totalDistance;
  if (!profile.loop || !(total > 0) || junctions.length === 0) return junctions;
  const first = Math.floor(fromMetres / total);
  const last = Math.floor(toMetres / total);
  if (first === last) return onLap(junctions, first, total);
  const out: TurnedJunction[] = [];
  for (let lap = first; lap <= last; lap += 1) out.push(...onLap(junctions, lap, total));
  return out;
}
