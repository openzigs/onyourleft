// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The WHOLE drawn road as segments in a grid of cells — what a placer asks
 * "how close is this to ANY stretch of the road?" of.
 *
 * It lived in `settlements.ts` from #468 to #613, where only the structures
 * asked it. #613 is the scenery asking too: at a corner a planner exported in
 * one sample and sharper than about 110°, `scatter.ts` §`bandsAt` reads the
 * corner through a 30 m curvature window as a wider bend than the ~10 m radius
 * `terrain.ts` §`BEND_SMOOTHING_METRES` draws it at, so a band folded across
 * the other leg and stood a post 0.14 m from the drawn centreline. It is its
 * own module because `settlements.ts` imports `scatter.ts`, and the grid could
 * not be imported the other way round.
 *
 * Pure, cached per route, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { CORRIDOR_STEP_METRES, drawnRoadPosition, type CorridorOrigin } from './terrain';

/**
 * The most points {@link roadGrid} samples the drawn road at: **200 000** — a
 * 400 km route at two metres, 3.2 MB of doubles, built once a route.
 */
const ROAD_GRID_MAXIMUM_POINTS = 200_000;

/** The side of one cell of {@link roadGrid}, in metres. */
const ROAD_CELL_METRES = 32;

/** The whole route's centreline in local metres, bucketed by cell. */
interface RoadGrid {
  readonly origin: CorridorOrigin;
  /** Two floats a point: the drawn road every two metres, in plan. */
  readonly points: Float64Array;
  /**
   * How far apart the points are along the route, in metres: two, or more on a
   * very long one. Point `s` is `s` times this along, up to the route's length.
   */
  readonly step: number;
  /** Segment `s` runs from point `s` to point `s + 1`. */
  readonly cells: ReadonlyMap<number, readonly number[]>;
  /** The route's length, which the last point is at. */
  readonly total: number;
}

const roadGrids = new WeakMap<RouteProfile, RoadGrid>();

/** The key of one cell of {@link roadGrid}, by its column and row. */
function roadCellKey(column: number, row: number): number {
  return column * 100_003 + row;
}

/**
 * The whole route as segments in a grid of cells, built once a route.
 *
 * ⚠️ **The WHOLE route and not the frame's corridor**, which is the point of
 * #468's review finding B1: a field's boundary runs `settlements.ts` §`FIELD_DEPTH_METRES`
 * straight out from the road, and on a hairpin that reaches the other leg — a
 * stretch of road that may be hundreds of metres of route away and outside any
 * window a frame would think to look in. `scatter.ts` fixed its own form of
 * this in #348, and `landform.ts` §`clearReach` its own in #458; each placer
 * that stands things along the road's normal has shipped without the check at
 * first — and `scatter.ts` itself shipped without it at corners sharper
 * than about 110° until #613, because `bandsAt` could not read them.
 *
 * ⚠️ **The DRAWN centreline, sampled every `terrain.ts`
 * §`CORRIDOR_STEP_METRES` — #571.** It was the route's own points until then,
 * on the reasoning that `terrain.ts` §`pointAt` interpolated the road between
 * them; since #543 it averages them, and at a planner's 90° corner the road a
 * rider sees runs 3.5 m inside the route's vertex, which is most of
 * `landform.ts` §`ROAD_CLEARANCE_METRES`. Two metres rather than the route's own grid
 * because a chord lies inside the arc it cuts: at the ~13 m radius a 90°
 * corner is drawn at, a 10 m chord is a metre inside the drawn road there and
 * a 2 m one four centimetres.
 */
function roadGrid(profile: RouteProfile, origin: CorridorOrigin): RoadGrid {
  const cached = roadGrids.get(profile);
  if (
    cached !== undefined &&
    cached.origin.latitude === origin.latitude &&
    cached.origin.longitude === origin.longitude
  ) {
    return cached;
  }
  // Every CORRIDOR_STEP_METRES of the route, and never more than
  // ROAD_GRID_MAXIMUM_POINTS of them: a route is an imported file, and the
  // step widens on one long enough to reach the bound rather than the table
  // growing without one.
  //
  // ⚠️ On a loop the last sample is `totalDistance`, which `drawnRoadPosition`
  // wraps onto the start — so the closing stretch is a segment here, as it is
  // on the screen (#440 made a loop's closing gap part of the lap).
  const total: number = profile.totalDistance;
  const step = Math.max(CORRIDOR_STEP_METRES, total / (ROAD_GRID_MAXIMUM_POINTS - 1));
  // The last point is `total` itself, however short the last step.
  const count = Math.ceil(total / step - 1e-9) + 1;
  const points = new Float64Array(count * 2);
  for (let index = 0; index < count; index += 1) {
    const local = drawnRoadPosition(profile, origin, Math.min(total, index * step));
    points[index * 2] = local.x;
    points[index * 2 + 1] = local.z;
  }
  const cells = new Map<number, number[]>();
  const cellOf = (value: number): number => Math.floor(value / ROAD_CELL_METRES);
  for (let segment = 0; segment + 1 < count; segment += 1) {
    const ax = points[segment * 2] as number;
    const az = points[segment * 2 + 1] as number;
    const bx = points[segment * 2 + 2] as number;
    const bz = points[segment * 2 + 3] as number;
    for (let column = cellOf(Math.min(ax, bx)); column <= cellOf(Math.max(ax, bx)); column += 1) {
      for (let row = cellOf(Math.min(az, bz)); row <= cellOf(Math.max(az, bz)); row += 1) {
        const key = roadCellKey(column, row);
        const list = cells.get(key);
        if (list === undefined) cells.set(key, [segment]);
        else list.push(segment);
      }
    }
  }
  const grid = { origin, points, cells, step, total };
  roadGrids.set(profile, grid);
  return grid;
}

/** A cell with no road in it. Shared, so a miss allocates nothing. */
const NO_SEGMENTS: readonly number[] = [];

/**
 * A measure of one segment of the drawn road, from `(ax, az)` to `(bx, bz)`,
 * as a SQUARED distance — what {@link leastSquaredNearRoad} takes the least of.
 *
 * ⚠️ **A module-level function handed its query, never a closure** (#469): the
 * search runs for every scatter item and every structure in view, every frame,
 * on the thread GATT notifications arrive on, so a caller keeps one query
 * object and rewrites it rather than building a function per call.
 */
export type SegmentMeasure<Query> = (
  ax: number,
  az: number,
  bx: number,
  bz: number,
  query: Query,
) => number;

/**
 * The least of `measure` over every stretch of the drawn road that may lie
 * within `reach` of `query`'s own `(x, z)` — the ONE cell search, which
 * {@link distanceToDrawnRoad} and `settlements.ts` §`structureClearance` both
 * ask. They were two copies of it from #613 until #602's fold-in of that
 * review, and had already drifted: #613's squared distances went into one.
 *
 * Squared, because a caller takes one root at the end rather than one a
 * segment: `Math.hypot` per segment doubled the time `three-renderer.test.ts`'s
 * cull sweep takes, measured in CI. `+Infinity` when no segment is in reach.
 *
 * A segment in two of the cells searched is measured twice, which costs a few
 * multiplications and no allocation.
 *
 * ⚠️ **The point is read from `query`, and only from there** (#602's review).
 * It used to be passed twice — as `x, z` to choose the cells and inside
 * `query` for `measure` — and a caller that set one and not the other would
 * search the right cells and measure from the wrong point, with every test
 * green unless its fixture happened to separate the two. One source cannot
 * disagree with itself, and it costs no closure and no allocation (#469).
 */
export function leastSquaredNearRoad<Query extends { readonly x: number; readonly z: number }>(
  profile: RouteProfile,
  origin: CorridorOrigin,
  reach: number,
  measure: SegmentMeasure<Query>,
  query: Query,
): number {
  const road = roadGrid(profile, origin);
  const points = road.points;
  const x = query.x;
  const z = query.z;
  const lastColumn = Math.floor((x + reach) / ROAD_CELL_METRES);
  const lastRow = Math.floor((z + reach) / ROAD_CELL_METRES);
  const firstRow = Math.floor((z - reach) / ROAD_CELL_METRES);
  let least = Number.POSITIVE_INFINITY;
  for (let column = Math.floor((x - reach) / ROAD_CELL_METRES); column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (const segment of road.cells.get(roadCellKey(column, row)) ?? NO_SEGMENTS) {
        least = Math.min(
          least,
          measure(
            points[segment * 2] as number,
            points[segment * 2 + 1] as number,
            points[segment * 2 + 2] as number,
            points[segment * 2 + 3] as number,
            query,
          ),
        );
      }
    }
  }
  return least;
}

/**
 * The squared distance from `(x, z)` to the segment from `(ax, az)` along
 * `(dx, dz)`, whose squared length is `span`.
 *
 * ⚠️ **A zero-length segment is its one point**, and the guard that says so is
 * not decoration: without it `0 / 0` is `NaN`, `Math.min(least, NaN)` is `NaN`
 * for the rest of a search, and a clearance compared against `NaN` is false —
 * a check that switches itself off with no signal (#613's review).
 */
export function squaredToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  dx: number,
  dz: number,
  span: number,
): number {
  const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
  const ox = x - (ax + dx * t);
  const oz = z - (az + dz * t);
  return ox * ox + oz * oz;
}

/** Where on the drawn road a point is nearest, and how far off it — #1565. */
export interface NearestOnRoad {
  /** How far from the drawn centreline, in metres. */
  readonly distance: number;
  /** The route distance of the nearest point, on the first lap. */
  readonly along: number;
  /** Signed: positive on the road's normal side, its RIGHT (`terrain.ts` §`drawnRoadFrame`). */
  readonly lateral: number;
}

/**
 * Where on ANY stretch of the drawn road `(x, z)` is nearest, if within
 * `reach` — #1565: what a cross street's junction is placed at, and what the
 * ground under its side road is read from (`landform.ts` §`terrainHeightAt`
 * takes a route distance and a signed lateral). {@link distanceToDrawnRoad}
 * asks the same cells for the distance alone; this one keeps which segment it
 * was, so it allocates one answer.
 */
export function nearestOnDrawnRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  reach: number,
): NearestOnRoad | undefined {
  const road = roadGrid(profile, origin);
  const points = road.points;
  let least = reach * reach;
  let best = -1;
  let bestT = 0;
  const lastColumn = Math.floor((x + reach) / ROAD_CELL_METRES);
  const lastRow = Math.floor((z + reach) / ROAD_CELL_METRES);
  const firstRow = Math.floor((z - reach) / ROAD_CELL_METRES);
  for (let column = Math.floor((x - reach) / ROAD_CELL_METRES); column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (const segment of road.cells.get(roadCellKey(column, row)) ?? NO_SEGMENTS) {
        const ax = points[segment * 2] as number;
        const az = points[segment * 2 + 1] as number;
        const dx = (points[segment * 2 + 2] as number) - ax;
        const dz = (points[segment * 2 + 3] as number) - az;
        const span = dx * dx + dz * dz;
        const squared = squaredToSegment(x, z, ax, az, dx, dz, span);
        if (squared < least || (squared === least && best < 0)) {
          least = squared;
          best = segment;
          bestT = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
        }
      }
    }
  }
  if (best < 0) return undefined;
  return onSegment(profile, road, x, z, best, bestT, least);
}

/** {@link NearestOnRoad} for `(x, z)`, nearest at `t` of `segment`, `squared` off it. */
function onSegment(
  profile: RouteProfile,
  road: RoadGrid,
  x: number,
  z: number,
  segment: number,
  t: number,
  squared: number,
): NearestOnRoad {
  const points = road.points;
  const ax = points[segment * 2] as number;
  const az = points[segment * 2 + 1] as number;
  const dx = (points[segment * 2 + 2] as number) - ax;
  const dz = (points[segment * 2 + 3] as number) - az;
  const length = Math.hypot(dx, dz);
  const distance = Math.sqrt(squared);
  // The normal is the forward direction turned a quarter: (−dz, dx), the rider's right.
  const across = length > 0 ? ((x - ax) * -dz + (z - az) * dx) / length : 0;
  return {
    distance,
    along: Math.min(profile.totalDistance, (segment + t) * road.step),
    lateral: across >= 0 ? distance : -distance,
  };
}

/**
 * Where on EACH pass of the drawn road `(x, z)` is nearest, for every pass
 * within `reach`, in route order — #4414: a junction a course turns through
 * twice, out and back, is turned through on both passes, and
 * {@link nearestOnDrawnRoad} answers for the nearer one only.
 *
 * A pass is a run of consecutive segments each within `reach`; one segment
 * out of reach between two ends a pass. On a loop the closing segment runs
 * on into the first, so a run at each end of the road is one pass, answered
 * where it is nearest. A track that wanders out of reach and back in a few
 * metres along is two passes here; `course-junctions.ts` merges junctions
 * within `cross-streets.ts` §`JUNCTION_MERGE_METRES` along the route, as it
 * merges two nodes of one junction.
 */
export function passesOnDrawnRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  reach: number,
): readonly NearestOnRoad[] {
  const road = roadGrid(profile, origin);
  const points = road.points;
  const reachSquared = reach * reach;
  /** Each segment in reach, by index: how far off it, squared, and where along it. */
  const within = new Map<number, { readonly squared: number; readonly t: number }>();
  const lastColumn = Math.floor((x + reach) / ROAD_CELL_METRES);
  const lastRow = Math.floor((z + reach) / ROAD_CELL_METRES);
  const firstRow = Math.floor((z - reach) / ROAD_CELL_METRES);
  for (let column = Math.floor((x - reach) / ROAD_CELL_METRES); column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (const segment of road.cells.get(roadCellKey(column, row)) ?? NO_SEGMENTS) {
        if (within.has(segment)) continue;
        const ax = points[segment * 2] as number;
        const az = points[segment * 2 + 1] as number;
        const dx = (points[segment * 2 + 2] as number) - ax;
        const dz = (points[segment * 2 + 3] as number) - az;
        const span = dx * dx + dz * dz;
        const squared = squaredToSegment(x, z, ax, az, dx, dz, span);
        if (!(squared <= reachSquared)) continue;
        const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
        within.set(segment, { squared, t });
      }
    }
  }
  if (within.size === 0) return [];
  const runs: number[][] = [];
  for (const segment of [...within.keys()].sort((a, b) => a - b)) {
    const run = runs[runs.length - 1];
    if (run !== undefined && segment === (run[run.length - 1] as number) + 1) run.push(segment);
    else runs.push([segment]);
  }
  const closing = points.length / 2 - 2;
  const first = runs[0] as number[];
  const last = runs[runs.length - 1] as number[];
  if (profile.loop && runs.length > 1 && first[0] === 0 && last[last.length - 1] === closing) {
    runs.pop();
    first.push(...last);
  }
  const passes = runs.map((run) => {
    let best = run[0] as number;
    for (const segment of run) {
      if ((within.get(segment)?.squared ?? Infinity) < (within.get(best)?.squared ?? Infinity)) {
        best = segment;
      }
    }
    const nearest = within.get(best) as { readonly squared: number; readonly t: number };
    return onSegment(profile, road, x, z, best, nearest.t, nearest.squared);
  });
  return passes.sort((a, b) => a.along - b.along);
}

/** The point {@link distanceToDrawnRoad} measures from, reused between calls. */
const pointQuery = { x: 0, z: 0 };

/** {@link SegmentMeasure} from {@link pointQuery}'s point. */
function pointToSegmentSquared(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  query: typeof pointQuery,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  return squaredToSegment(query.x, query.z, ax, az, dx, dz, dx * dx + dz * dz);
}

/**
 * How close the point `(x, z)` comes to the centreline of ANY stretch of the
 * drawn road, in metres — exact wherever the answer is within `reach`, and
 * otherwise `+Infinity` or an upper bound, because the grid is only searched
 * that far. `settlements.ts` §`structureClearance` is the same question asked
 * of a footprint rather than a point.
 *
 * ⚠️ **To two-metre chords of the drawn road, not the road itself.** A chord
 * lies inside the arc it cuts, so a point on the INSIDE of a bend reads a
 * little nearer than it is: 4 cm at the ~10 m radius a sharp corner is drawn
 * at, and nothing measurable on a bend a rider takes at speed.
 */
export function distanceToDrawnRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  reach: number,
): number {
  pointQuery.x = x;
  pointQuery.z = z;
  return Math.sqrt(leastSquaredNearRoad(profile, origin, reach, pointToSegmentSquared, pointQuery));
}

/**
 * The drawn road as {@link roadSegmentsNear} hands it out: its points, and how far apart they are.
 */
export interface DrawnRoadPoints {
  /** Two floats a point; segment `s` runs from point `s` to point `s + 1`. */
  readonly points: Float64Array;
  /** How far along the route point `s` is: `s` times this, up to {@link total}. */
  readonly step: number;
  readonly total: number;
}

/**
 * The whole drawn road, every two metres — #1633: `urban-class.ts` sweeps the
 * corridor across it, window by window. The same cached grid
 * {@link roadSegmentsNear} hands out.
 */
export function drawnRoadPoints(profile: RouteProfile, origin: CorridorOrigin): DrawnRoadPoints {
  return roadGrid(profile, origin);
}

/**
 * Every segment of the drawn road that may lie within `reach` of `(x, z)`,
 * written into `into` (cleared first; a segment in two cells is there twice),
 * and the road they index — #1540: a mapped footprint asks once, for its
 * centroid, and then measures each of its vertices against this short list
 * rather than searching the grid again for each.
 */
export function roadSegmentsNear(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  reach: number,
  into: number[],
): DrawnRoadPoints {
  const road = roadGrid(profile, origin);
  into.length = 0;
  const lastColumn = Math.floor((x + reach) / ROAD_CELL_METRES);
  const lastRow = Math.floor((z + reach) / ROAD_CELL_METRES);
  const firstRow = Math.floor((z - reach) / ROAD_CELL_METRES);
  for (let column = Math.floor((x - reach) / ROAD_CELL_METRES); column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      for (const segment of road.cells.get(roadCellKey(column, row)) ?? NO_SEGMENTS) {
        into.push(segment);
      }
    }
  }
  return road;
}

/**
 * Where on the drawn road a point is beside — #1540. @see nearestOnRoadSegments
 */
export interface BesideTheRoad {
  /** The route distance of the nearest point of the drawn road. */
  along: number;
  /** How far out from it, positive on its normal's side — the right, as `terrain.ts`'s. */
  lateral: number;
  /** How far from it: `|lateral|`, but for a point past either end of the road. */
  distance: number;
}

/**
 * The nearest point to `(x, z)` on the segments {@link roadSegmentsNear}
 * found, written into `into` — `false`, and `into` untouched, when there are
 * none. The route distance and the side are the ones `landform.ts`
 * §`terrainHeightAt` reads the ground at, so a thing placed from them stands
 * on the ground beside the stretch of road it is nearest.
 *
 * @unwired the plain search the tree's is held to, ties included, by
 * `road-grid.test.ts` and `road-tree-plans.test.ts`; the product asks
 * {@link nearestInRoadSquare} since #4932
 */
export function nearestOnRoadSegments(
  road: DrawnRoadPoints,
  segments: readonly number[],
  x: number,
  z: number,
  into: BesideTheRoad,
): boolean {
  const points = road.points;
  let best = Number.POSITIVE_INFINITY;
  for (const segment of segments) {
    const ax = points[segment * 2] as number;
    const az = points[segment * 2 + 1] as number;
    const dx = (points[segment * 2 + 2] as number) - ax;
    const dz = (points[segment * 2 + 3] as number) - az;
    const span = dx * dx + dz * dz;
    const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
    const ox = x - (ax + dx * t);
    const oz = z - (az + dz * t);
    const squared = ox * ox + oz * oz;
    if (squared >= best) continue;
    best = squared;
    const length = Math.sqrt(span);
    into.along = Math.min(road.total, (segment + t) * road.step);
    into.distance = Math.sqrt(squared);
    // The segment's normal is `(-dz, dx)` of its heading: `terrain.ts`'s.
    into.lateral = length > 0 ? (oz * dx - ox * dz) / length : into.distance;
  }
  return best < Number.POSITIVE_INFINITY;
}

/** The segments in one leaf of {@link RoadHierarchy}: **8**, 16 m of road at the two-metre step. */
const HIERARCHY_LEAF_SEGMENTS = 8;

/**
 * The drawn road's segments as a tree of boxes over runs of consecutive
 * segments — #1696. A run of road is a thin box, so a point beside a straight
 * stretch rules out all but the few runs next to its nearest point, where
 * {@link roadSegmentsNear}'s cells hand it every segment in a square as wide
 * as the reach.
 *
 * Node `n`'s children are `2n + 1` and `2n + 2`; it covers segments
 * `[first[n], last[n])`, inside the box `boxes[4n .. 4n + 3]` (minX, minZ, maxX, maxZ).
 */
interface RoadHierarchy {
  readonly boxes: Float64Array;
  readonly first: Int32Array;
  readonly last: Int32Array;
  /** How many nodes the tree has; a node at or past this has no children. */
  readonly nodes: number;
  /** The search's own stack of nodes, reused between calls: deep enough for the tree. */
  readonly stack: Int32Array;
  /** How far from the search's point each node on {@link stack} is at least, squared. */
  readonly least: Float64Array;
  /**
   * How far a node's run of road strays from the straight line between its two
   * ends, metres. A box round a run that lies aslant is as wide as the run is
   * long, and from half a kilometre off, twenty of them were as near as the
   * nearest; the line and this are a run to the centimetre (#4932).
   */
  readonly strays: Float64Array;
  /** The leaf {@link nearestWithin} last answered from, where it looks first. */
  found: number;
}

const roadHierarchies = new WeakMap<DrawnRoadPoints, RoadHierarchy>();

/** {@link RoadHierarchy} of `road`, built once a road. */
function roadHierarchy(road: DrawnRoadPoints): RoadHierarchy {
  const cached = roadHierarchies.get(road);
  if (cached !== undefined) return cached;
  const points = road.points;
  const segments = Math.max(0, points.length / 2 - 1);
  // A complete tree deep enough that every leaf holds at most HIERARCHY_LEAF_SEGMENTS.
  let depth = 0;
  while (segments > HIERARCHY_LEAF_SEGMENTS * 2 ** depth) depth += 1;
  const nodes = 2 ** (depth + 1) - 1;
  const boxes = new Float64Array(nodes * 4);
  const first = new Int32Array(nodes);
  const last = new Int32Array(nodes);
  const leaves = 2 ** depth;
  const firstLeaf = leaves - 1;
  for (let leaf = 0; leaf < leaves; leaf += 1) {
    const node = firstLeaf + leaf;
    const from = Math.min(segments, Math.floor((leaf * segments) / leaves));
    const to = Math.min(segments, Math.floor(((leaf + 1) * segments) / leaves));
    first[node] = from;
    last[node] = to;
    let minX = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    // A segment's box is its two points' box: every point from `from` to `to` inclusive.
    for (let point = from; point < to + 1 && from < to; point += 1) {
      const x = points[point * 2] as number;
      const z = points[point * 2 + 1] as number;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    boxes[node * 4] = minX;
    boxes[node * 4 + 1] = minZ;
    boxes[node * 4 + 2] = maxX;
    boxes[node * 4 + 3] = maxZ;
  }
  for (let node = firstLeaf - 1; node >= 0; node -= 1) {
    const left = node * 2 + 1;
    const right = node * 2 + 2;
    first[node] = first[left] as number;
    last[node] = last[right] as number;
    boxes[node * 4] = Math.min(boxes[left * 4] as number, boxes[right * 4] as number);
    boxes[node * 4 + 1] = Math.min(boxes[left * 4 + 1] as number, boxes[right * 4 + 1] as number);
    boxes[node * 4 + 2] = Math.max(boxes[left * 4 + 2] as number, boxes[right * 4 + 2] as number);
    boxes[node * 4 + 3] = Math.max(boxes[left * 4 + 3] as number, boxes[right * 4 + 3] as number);
  }
  const strays = new Float64Array(nodes);
  for (let node = 0; node < nodes; node += 1) {
    const from = first[node] as number;
    const to = last[node] as number;
    let squared = 0;
    // The furthest of a run from a straight line is one of its points.
    for (let point = from + 1; point < to; point += 1) {
      const x = points[point * 2] as number;
      const z = points[point * 2 + 1] as number;
      squared = Math.max(squared, squaredToRun(points, from, to, x, z));
    }
    // Over by far more than the sums above and below round by, so a bound is never past its run.
    strays[node] = Math.sqrt(squared) + 1e-6;
  }
  // A depth-first search holds at most one sibling a level, and the node it is in.
  const stack = new Int32Array(depth + 2);
  const least = new Float64Array(depth + 2);
  const hierarchy = { boxes, first, last, nodes, stack, least, strays, found: firstLeaf };
  roadHierarchies.set(road, hierarchy);
  return hierarchy;
}

/** The squared distance from `(x, z)` to the straight line between points `from` and `to`. */
function squaredToRun(
  points: Float64Array,
  from: number,
  to: number,
  x: number,
  z: number,
): number {
  const ax = points[from * 2] as number;
  const az = points[from * 2 + 1] as number;
  const dx = (points[to * 2] as number) - ax;
  const dz = (points[to * 2 + 1] as number) - az;
  return squaredToSegment(x, z, ax, az, dx, dz, dx * dx + dz * dz);
}

/**
 * The squared distance from `(x, z)` to a node's box: nothing in the box is nearer.
 *
 * ⚠️ With no margin for rounding, on purpose, where {@link leastToRun} has one
 * (`strays`). A box's edges are its points' own coordinates, and rounding never
 * puts two numbers the other way round, so this never comes out over the same
 * sum for one of its points. Only a place part way along a segment, which is
 * rounded itself, may read nearer than its box, by the last bit or two of a
 * coordinate: under a thousand-millionth of a metre. A margin was tried and
 * taken out again (#4942): it was an addition a box, in a search a sweep makes
 * millions of times.
 */
function squaredToBox(boxes: Float64Array, node: number, x: number, z: number): number {
  const ox = Math.max((boxes[node * 4] as number) - x, 0, x - (boxes[node * 4 + 2] as number));
  const oz = Math.max((boxes[node * 4 + 1] as number) - z, 0, z - (boxes[node * 4 + 3] as number));
  return ox * ox + oz * oz;
}

/** The least squared distance from `(x, z)` that any point of a node's run may be at. */
function leastToRun(
  { first, last, strays }: RoadHierarchy,
  points: Float64Array,
  node: number,
  x: number,
  z: number,
): number {
  const from = first[node] as number;
  const to = last[node] as number;
  if (from >= to) return Number.POSITIVE_INFINITY;
  const off = Math.sqrt(squaredToRun(points, from, to, x, z)) - (strays[node] as number);
  return off > 0 ? off * off : 0;
}

/**
 * A square of the drawn road's cells: the segments {@link roadSegmentsNear}
 * writes out for the same place and reach, named by its edges instead — #4932.
 * A footprint half a kilometre from a park's loop had a list of a thousand of
 * them, walked again for every half metre of its outline. @see nearestInRoadSquare
 */
export interface RoadSquare {
  readonly road: DrawnRoadPoints;
  readonly column: number;
  readonly row: number;
  readonly lastColumn: number;
  readonly lastRow: number;
}

/** The {@link RoadSquare} within `reach` of `(x, z)`: the cells {@link roadSegmentsNear} reads. */
export function roadSquareNear(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
  reach: number,
): RoadSquare {
  return squareOf(roadGrid(profile, origin), x, z, reach);
}

function squareOf(road: DrawnRoadPoints, x: number, z: number, reach: number): RoadSquare {
  return {
    road,
    column: Math.floor((x - reach) / ROAD_CELL_METRES),
    row: Math.floor((z - reach) / ROAD_CELL_METRES),
    lastColumn: Math.floor((x + reach) / ROAD_CELL_METRES),
    lastRow: Math.floor((z + reach) / ROAD_CELL_METRES),
  };
}

/** A stretch of road {@link nearestInRoadSquare} is to leave out: within `by` metres along the route of `along`. */
export interface RoadStretch {
  readonly along: number;
  readonly by: number;
}

/** No stretch: nothing is within less than nought of anywhere. */
const NO_STRETCH: RoadStretch = { along: 0, by: -1 };

/**
 * The nearest point to `(x, z)` on the segments of `square`, written into
 * `into` — `false`, and `into` untouched, when it holds none: to the last bit
 * {@link nearestOnRoadSegments}' answer from {@link roadSegmentsNear}'s list of
 * the same square, ties included, from the tree of boxes — #4932.
 *
 * `(x, z)` need not be the place the square is about. `but` leaves out each
 * segment whose middle is on that stretch.
 */
export function nearestInRoadSquare(
  square: RoadSquare,
  x: number,
  z: number,
  into: BesideTheRoad,
  but: RoadStretch = NO_STRETCH,
): boolean {
  return nearestWithin(square, x, z, Number.POSITIVE_INFINITY, into, but);
}

/**
 * Where on the WHOLE drawn road `(x, z)` is nearest, if nearer than `reach`,
 * written into `into` — `false`, and `into` untouched, when nothing is — #1696.
 * The same answer as {@link roadSegmentsNear} with `reach` and then
 * {@link nearestOnRoadSegments}, wherever that one's is within `reach`, from a
 * tree of boxes rather than a square of cells: `urban-class.ts`' sweep asks it
 * for each of four million samples on a 250 km route, and the square at its
 * 250 m reach held a few hundred segments each.
 *
 * `road` is {@link drawnRoadPoints}' answer, whose tree is built at the first call.
 */
export function nearestOnWholeRoad(
  road: DrawnRoadPoints,
  x: number,
  z: number,
  reach: number,
  into: BesideTheRoad,
): boolean {
  return nearestWithin(squareOf(road, x, z, reach), x, z, reach * reach, into, NO_STRETCH);
}

/**
 * The one search of {@link RoadHierarchy}: the nearest segment of `square` to
 * `(x, z)` whose squared distance is below `limit`, but for those `but` leaves out.
 *
 * ⚠️ **Ties included.** Where two segments are exactly as near — a loop's
 * closing segment and its first, which share a point, or a point midway
 * between two legs of a hairpin — the cells' answer is the segment their scan
 * reaches first, and so is this one's ({@link scannedFirst}); without it the
 * mirrored hairpin and every circuit fixture read a different pass at a few
 * dozen samples.
 */
function nearestWithin(
  square: RoadSquare,
  x: number,
  z: number,
  limit: number,
  into: BesideTheRoad,
  but: RoadStretch,
): boolean {
  const { road, column, row } = square;
  const hierarchy = roadHierarchy(road);
  const { boxes, first, last, nodes, stack, least } = hierarchy;
  const points = road.points;
  // The square's edges in metres: what lies past one is in none of its cells.
  const minX = column * ROAD_CELL_METRES;
  const minZ = row * ROAD_CELL_METRES;
  const maxX = (square.lastColumn + 1) * ROAD_CELL_METRES;
  const maxZ = (square.lastRow + 1) * ROAD_CELL_METRES;
  let best = limit;
  let bestSegment = -1;
  let depth = 0;
  // The last answer's leaf first: a caller asks along an outline or a normal, so it is nearly
  // this one's. Then up from it, and at each step the half of the tree it did not come from:
  // beside the road each of those is one box, where down from the top two were measured at
  // every step (#4942). The order decides nothing: a tie is settled by {@link scannedFirst}.
  let leaf = hierarchy.found;
  let climbed = leaf;
  let bestLeaf = leaf;
  for (;;) {
    const from = first[leaf] as number;
    const to = last[leaf] as number;
    for (let segment = from; segment < to; segment += 1) {
      const ax = points[segment * 2] as number;
      const az = points[segment * 2 + 1] as number;
      const bx = points[segment * 2 + 2] as number;
      const bz = points[segment * 2 + 3] as number;
      const dx = bx - ax;
      const dz = bz - az;
      const span = dx * dx + dz * dz;
      const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
      const sx = x - (ax + dx * t);
      const sz = z - (az + dz * t);
      const squared = sx * sx + sz * sz;
      if (squared > best) continue;
      if (
        squared === best &&
        (bestSegment < 0 || !scannedFirst(points, segment, bestSegment, column, row))
      ) {
        continue;
      }
      // In a cell of the square, as a cell lists it: by the segment's own box.
      if (
        Math.max(ax, bx) < minX ||
        Math.min(ax, bx) >= maxX ||
        Math.max(az, bz) < minZ ||
        Math.min(az, bz) >= maxZ
      ) {
        continue;
      }
      const middle = Math.min(road.total, (segment + 0.5) * road.step);
      if (Math.abs(middle - but.along) <= but.by) continue;
      best = squared;
      bestSegment = segment;
      bestLeaf = leaf;
      const length = Math.sqrt(span);
      into.along = Math.min(road.total, (segment + t) * road.step);
      into.distance = Math.sqrt(squared);
      into.lateral = length > 0 ? (sz * dx - sx * dz) / length : into.distance;
    }
    // On to the next leaf that may hold a nearer one.
    leaf = -1;
    while (leaf < 0) {
      if (depth === 0) {
        if (climbed === 0) break;
        // Its parent's other child. Not by asking whether it is the left or the right one: that
        // is a coin toss at every step, and a processor that guesses it wrong lost more time
        // than the rest of the search took.
        const other = ((climbed - 1) ^ 1) + 1;
        climbed = (climbed - 1) >> 1;
        if (squaredToBox(boxes, other, x, z) > best) continue;
        stack[0] = other;
        least[0] = leastToRun(hierarchy, points, other, x, z);
        depth = 1;
      }
      depth -= 1;
      const node = stack[depth] as number;
      // Not `>=`: a run exactly as far as the best may hold a tie the scan reaches first.
      if ((least[depth] as number) > best) continue;
      if (
        (boxes[node * 4 + 2] as number) < minX ||
        (boxes[node * 4] as number) >= maxX ||
        (boxes[node * 4 + 3] as number) < minZ ||
        (boxes[node * 4 + 1] as number) >= maxZ
      ) {
        continue;
      }
      const left = node * 2 + 1;
      if (left >= nodes) {
        leaf = node;
        continue;
      }
      // The nearer child is searched first, so that `best` tightens before the other is measured.
      let toLeft = squaredToBox(boxes, left, x, z);
      if (toLeft <= best) toLeft = leastToRun(hierarchy, points, left, x, z);
      let toRight = squaredToBox(boxes, left + 1, x, z);
      if (toRight <= best) toRight = leastToRun(hierarchy, points, left + 1, x, z);
      const nearer = toLeft <= toRight ? left : left + 1;
      stack[depth] = nearer === left ? left + 1 : left;
      least[depth] = Math.max(toLeft, toRight);
      stack[depth + 1] = nearer;
      least[depth + 1] = Math.min(toLeft, toRight);
      depth += 2;
    }
    if (leaf < 0) break;
  }
  if (bestSegment < 0) return false;
  hierarchy.found = bestLeaf;
  return true;
}

/**
 * Whether {@link roadSegmentsNear}'s scan of the square whose first cell is
 * `(column, row)` reaches segment `a` before segment `b` — what
 * {@link nearestOnRoadSegments}' strict `<` keeps of a tie. The scan runs
 * column by column, each row by row, and within a cell by segment; a segment
 * is first met in the first cell of its box inside the square.
 */
function scannedFirst(
  points: Float64Array,
  a: number,
  b: number,
  column: number,
  row: number,
): boolean {
  const cellOf = (value: number): number => Math.floor(value / ROAD_CELL_METRES);
  const columnOf = (segment: number): number =>
    Math.max(
      column,
      cellOf(Math.min(points[segment * 2] as number, points[segment * 2 + 2] as number)),
    );
  const rowOf = (segment: number): number =>
    Math.max(
      row,
      cellOf(Math.min(points[segment * 2 + 1] as number, points[segment * 2 + 3] as number)),
    );
  const columnA = columnOf(a);
  const columnB = columnOf(b);
  if (columnA !== columnB) return columnA < columnB;
  const rowA = rowOf(a);
  const rowB = rowOf(b);
  if (rowA !== rowB) return rowA < rowB;
  return a < b;
}

/**
 * Whether any segment of the drawn road passes strictly within `radius` of
 * `(x, z)`, but for the stretch around `along` — the segments `s` whose ends,
 * `s × step` and `(s + 1) × step`, are both strictly within `tolerance` of it,
 * so that no point of it is read as more than `tolerance` away — #1696.
 * `urban-class.ts`' sweep asks it once for the far end of each half of a
 * normal: where no other stretch of road comes into that disc, no sample
 * nearer the road on that normal can be nearer another stretch of it. The same
 * tree as {@link nearestOnWholeRoad}; it stops at the first segment that does.
 */
export function otherRoadWithin(
  road: DrawnRoadPoints,
  x: number,
  z: number,
  radius: number,
  along: number,
  tolerance: number,
): boolean {
  const step = road.step;
  // The own stretch, by the same products the doc names, so rounding cannot widen it.
  let ownFirst = Math.floor((along - tolerance) / step);
  while (ownFirst * step <= along - tolerance) ownFirst += 1;
  let ownLast = Math.ceil((along + tolerance) / step) - 1;
  while ((ownLast + 1) * step >= along + tolerance) ownLast -= 1;
  const { boxes, first, last, nodes, stack } = roadHierarchy(road);
  const points = road.points;
  const limit = radius * radius;
  let depth = 0;
  stack[depth++] = 0;
  while (depth > 0) {
    const node = stack[--depth] as number;
    const from = first[node] as number;
    const to = last[node] as number;
    // Empty, or every segment of it is the caller's own.
    if (from >= to || (from >= ownFirst && to - 1 <= ownLast)) continue;
    if (squaredToBox(boxes, node, x, z) >= limit) continue;
    const left = node * 2 + 1;
    if (left < nodes) {
      stack[depth++] = left + 1;
      stack[depth++] = left;
      continue;
    }
    for (let segment = from; segment < to; segment += 1) {
      if (segment >= ownFirst && segment <= ownLast) continue;
      const ax = points[segment * 2] as number;
      const az = points[segment * 2 + 1] as number;
      const dx = (points[segment * 2 + 2] as number) - ax;
      const dz = (points[segment * 2 + 3] as number) - az;
      if (squaredToSegment(x, z, ax, az, dx, dz, dx * dx + dz * dz) < limit) return true;
    }
  }
  return false;
}

// --- Which land is near the road at all (#3106) --------------------------------

/**
 * The side of one cell of a {@link RoadNeighbourhood}, in metres: **64** for a
 * reach up to 128 m, and **256** past it, so a long reach is a few cells
 * either side of the road's and not hundreds.
 */
function neighbourhoodCellMetres(reach: number): number {
  return reach <= 128 ? 64 : 256;
}

/** The most cells one box is looked up in before it is called near: **1 024**. */
const NEIGHBOURHOOD_MOST_CELLS = 1_024;

/**
 * The land within a reach of the drawn road, as cells — #3106. What a reader
 * of a whole corridor's streets asks before it spends anything on one: "can
 * any of this segment matter to this road?"
 *
 * `cross-streets.ts` and `nearby-streets.ts` read a corridor's streets in file
 * order against a bound on their metres (`cross-streets.ts`
 * §`STREET_MAX_METRES`), and past it read no more. A route ride's corridor is
 * the tiles along the route, and never came near it. An open-world ride holds
 * the nine blocks round the rider, most of which no view of the road comes
 * within a kilometre of, in the order they were read: where they hold more
 * street than the bound, it was spent on streets nowhere near the road, and
 * the blocks read last — the ones AHEAD of a rider who has crossed into a new
 * block — were not read at all.
 * No junction's stub, no street: a turn the prompt offered into a hedge (the
 * owner's ride of 2026-11-23). A segment that {@link RoadNeighbourhood.near}
 * rules out costs a reader nothing and none of its bound.
 *
 * ⚠️ **Conservative**: a box is near when a cell it touches is within the
 * reach of a cell the road passes through, so it answers `true` for land up
 * to a cell's diagonal past the reach, and never `false` within it.
 */
export interface RoadNeighbourhood {
  /** Whether the box `minX … maxX`, `minZ … maxZ` may come within the reach of the drawn road. */
  near(minX: number, maxX: number, minZ: number, maxZ: number): boolean;
}

const neighbourhoods = new WeakMap<RouteProfile, Map<number, RoadNeighbourhood>>();

/**
 * The land within `reach` metres of the drawn road of `profile`. Built once a
 * route and reach, from the grid every other reader here shares.
 * @see RoadNeighbourhood
 */
export function roadNeighbourhood(
  profile: RouteProfile,
  origin: CorridorOrigin,
  reach: number,
): RoadNeighbourhood {
  let byReach = neighbourhoods.get(profile);
  if (byReach === undefined) {
    byReach = new Map();
    neighbourhoods.set(profile, byReach);
  }
  const known = byReach.get(reach);
  if (known !== undefined) return known;
  const { points } = roadGrid(profile, origin);
  const side = neighbourhoodCellMetres(reach);
  const cellOf = (value: number): number => Math.floor(value / side);
  // The cells the road passes through, then every cell within the reach of one.
  const on = new Set<number>();
  const spread = Math.ceil(Math.max(0, reach) / side);
  const within = new Set<number>();
  for (let at = 0; at + 1 < points.length; at += 2) {
    const column = cellOf(points[at] as number);
    const row = cellOf(points[at + 1] as number);
    const key = roadCellKey(column, row);
    if (on.has(key)) continue;
    on.add(key);
    for (let c = column - spread; c <= column + spread; c += 1) {
      for (let r = row - spread; r <= row + spread; r += 1) within.add(roadCellKey(c, r));
    }
  }
  const neighbourhood: RoadNeighbourhood = {
    near(minX, maxX, minZ, maxZ) {
      const firstColumn = cellOf(minX);
      const lastOfColumns = cellOf(maxX);
      const firstRow = cellOf(minZ);
      const lastOfRows = cellOf(maxZ);
      // A box that is not one (a `NaN`), or too wide to look up: read it.
      const cells = (lastOfColumns - firstColumn + 1) * (lastOfRows - firstRow + 1);
      if (!(cells <= NEIGHBOURHOOD_MOST_CELLS)) return true;
      for (let c = firstColumn; c <= lastOfColumns; c += 1) {
        for (let r = firstRow; r <= lastOfRows; r += 1) {
          if (within.has(roadCellKey(c, r))) return true;
        }
      }
      return false;
    },
  };
  byReach.set(reach, neighbourhood);
  return neighbourhood;
}
