// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether the ridden road is on a mapped bridge or in a mapped tunnel at a
 * place** — #3105, #4451, and since #4821 its own file, because three modules
 * must give one answer: `mapped-spans.ts` stands a bridge's walls by it, and
 * `cross-streets.ts` and `nearby-streets.ts` read no junction where a street
 * passes under one ({@link clearRunsUnderRiddenBridge}).
 *
 * By geometry, from `WorldCorridor.streets`: a place on the drawn road is on a
 * bridge when a segment of a street so graded passes within
 * {@link SPAN_TOLERANCE_METRES} of it, running within
 * {@link SPAN_PARALLEL_COSINE} of the road's own direction — **and no street
 * on the ground that runs with the road there is nearer to it** (#4821,
 * {@link SPAN_NEARER_METRES}).
 *
 * ⚠️ **The nearer rule.** Until #4821 any bridge that passed the first two
 * tests gave the ridden road its walls: a slip road, a viaduct or a dual
 * carriageway's other side a few metres off, while the street actually ridden
 * was mapped on the ground nearer than it was.
 *
 * ⚠️ **What the map cannot tell apart**, written down rather than guessed at:
 *
 * - a ridden street that is not mapped, or is mapped only as a path (a path's
 *   grade is not read, `packages/map-features` §`PathFeature`), beside a
 *   bridge within the tolerance: the bridge is taken for the ridden road's;
 * - two carriageways nearer each other than {@link SPAN_NEARER_METRES}, one on
 *   a bridge and one not: the bridge wins;
 * - a street on the ground that crosses the ridden bridge where **neither**
 *   line has a vertex: it is read as passing under. ⚠️ That is not rare to
 *   lose. Our z15 tiles are simplified, and the junction's vertex is gone from
 *   a line at 52 to 65 % of junctions (ADR 0091, spike 0040 §3), a straight
 *   bridge being where it goes. So a vertex of **either** line on the other is
 *   read as the junction ({@link sharesAVertexWithABridge}); a crossroads of
 *   two straight streets that lost it from both keeps its wall.
 *
 * Pure, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { StreetGrade } from '@onyourleft/map-features';

import { nearestOnDrawnRoad, squaredToSegment } from './road-grid';
import { drawnRoadFrame, type CorridorOrigin } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/**
 * How near the drawn road a graded street's segment must pass, in metres:
 * **4**. The road is drawn as the mean of the route over 10 m either side
 * (`terrain.ts`, #543), so through a bend it runs a metre or two inside the
 * mapped line; half a carriageway and a little covers that, and is nearer
 * than the next carriageway of a dual road.
 */
export const SPAN_TOLERANCE_METRES = 4;

/** How near parallel to the road the segment must run: within **30°**, as a cosine. */
export const SPAN_PARALLEL_COSINE = Math.cos(Math.PI / 6);

/**
 * How much nearer the drawn road a street on the ground must run than a graded
 * one for the ground to be what is ridden, in metres: **0.5** — #4821. Two ways
 * that meet end to end are the same distance off where they meet, and the drawn
 * road is rounded off both, so a tie is the bridge's.
 */
export const SPAN_NEARER_METRES = 0.5;

/**
 * How far from either end of the ridden bridge a street must cross it to pass
 * under it, in metres: **4** — #4821. Nearer an end, the two meet there: a
 * crossroads at the bridge's own abutment.
 */
export const UNDER_BRIDGE_END_METRES = 4;

/**
 * How near one line a vertex of the other must be for the two to meet there,
 * in metres: **0.5** — #4821, a tile's grid and a rounding. A node on either
 * is a junction on the bridge, never a street under it.
 */
const SHARED_VERTEX_METRES = 0.5;

/**
 * The most graded segments one corridor's spans are found from: **20 000**,
 * in file order, and the most grid cells they are filed under:
 * {@link SPAN_MAX_CELLS}. A decoded tile bounds vertices, not length, so past
 * either the rest are not read, as `cross-streets.ts` §`STREET_MAX_METRES`
 * stops the streets.
 */
export const SPAN_MAX_SEGMENTS = 20_000;

/** @see SPAN_MAX_SEGMENTS — **100 000**. */
export const SPAN_MAX_CELLS = 100_000;

/** The side of the grid cells the graded segments are filed under, in metres. */
const SPAN_CELL_METRES = 32;

/** A corridor's graded streets, filed for {@link gradeBeside}. */
interface GradedStreets {
  /** Every finite segment of a graded street: `ax, az, bx, bz`. */
  readonly segments: readonly number[];
  readonly grades: readonly Exclude<StreetGrade, 'ground'>[];
  /** The segments that pass within {@link SPAN_TOLERANCE_METRES} of each grid cell. */
  readonly cells: ReadonlyMap<string, readonly number[]>;
  /**
   * #4821: every ground segment by the cells above it passes through, `ax, az,
   * bx, bz` a segment; read the first time a graded street is found beside the
   * road, which on most corridors is never.
   */
  ground?: ReadonlyMap<string, readonly number[]>;
}

const graded = new WeakMap<WorldCorridor, GradedStreets | null>();

const cellOf = (value: number): number => Math.floor(value / SPAN_CELL_METRES);

/** `corridor`'s graded streets, filed once; `undefined` where it has none. */
export function gradedStreets(corridor: WorldCorridor): GradedStreets | undefined {
  const known = graded.get(corridor);
  if (known !== undefined) return known ?? undefined;
  const segments: number[] = [];
  const grades: Exclude<StreetGrade, 'ground'>[] = [];
  const cells = new Map<string, number[]>();
  let work = SPAN_MAX_CELLS;
  for (const street of corridor.streets) {
    if (street.grade === 'ground') continue;
    const line = street.line;
    for (let at = 0; at + 3 < line.length; at += 2) {
      if (grades.length >= SPAN_MAX_SEGMENTS || work <= 0) break;
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const bx = line[at + 2] as number;
      const bz = line[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const index = grades.length;
      grades.push(street.grade);
      segments.push(ax, az, bx, bz);
      const reach = SPAN_TOLERANCE_METRES;
      for (
        let column = cellOf(Math.min(ax, bx) - reach);
        column <= cellOf(Math.max(ax, bx) + reach) && work > 0;
        column += 1
      ) {
        for (
          let row = cellOf(Math.min(az, bz) - reach);
          row <= cellOf(Math.max(az, bz) + reach) && work > 0;
          row += 1
        ) {
          work -= 1;
          const key = `${String(column)},${String(row)}`;
          const filed = cells.get(key);
          if (filed === undefined) cells.set(key, [index]);
          else filed.push(index);
        }
      }
    }
  }
  const streets = grades.length === 0 ? undefined : { segments, grades, cells };
  graded.set(corridor, streets ?? null);
  return streets;
}

/** The ground segments in the cells `streets` files a graded one in — #4821. */
function groundNear(
  corridor: WorldCorridor,
  streets: GradedStreets,
): ReadonlyMap<string, readonly number[]> {
  if (streets.ground !== undefined) return streets.ground;
  const ground = new Map<string, number[]>();
  // Only the box of cells a graded street is in is walked, whatever a tile's segments span.
  let firstColumn = Number.POSITIVE_INFINITY;
  let lastColumn = Number.NEGATIVE_INFINITY;
  let firstRow = Number.POSITIVE_INFINITY;
  let lastRow = Number.NEGATIVE_INFINITY;
  for (const key of streets.cells.keys()) {
    const comma = key.indexOf(',');
    const column = Number(key.slice(0, comma));
    const row = Number(key.slice(comma + 1));
    firstColumn = Math.min(firstColumn, column);
    lastColumn = Math.max(lastColumn, column);
    firstRow = Math.min(firstRow, row);
    lastRow = Math.max(lastRow, row);
  }
  const reach = SPAN_TOLERANCE_METRES;
  let work = SPAN_MAX_CELLS;
  for (const street of corridor.streets) {
    if (street.grade !== 'ground') continue;
    const line = street.line;
    for (let at = 0; at + 3 < line.length && work > 0; at += 2) {
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const bx = line[at + 2] as number;
      const bz = line[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const toColumn = Math.min(lastColumn, cellOf(Math.max(ax, bx) + reach));
      const toRow = Math.min(lastRow, cellOf(Math.max(az, bz) + reach));
      const fromRow = Math.max(firstRow, cellOf(Math.min(az, bz) - reach));
      for (
        let column = Math.max(firstColumn, cellOf(Math.min(ax, bx) - reach));
        column <= toColumn && work > 0;
        column += 1
      ) {
        for (let row = fromRow; row <= toRow && work > 0; row += 1) {
          work -= 1;
          const key = `${String(column)},${String(row)}`;
          if (!streets.cells.has(key)) continue;
          const filed = ground.get(key);
          if (filed === undefined) ground.set(key, [ax, az, bx, bz]);
          else filed.push(ax, az, bx, bz);
        }
      }
    }
  }
  streets.ground = ground;
  return ground;
}

/** A place on the drawn road, and which way the road runs there. */
interface Place {
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
}

/**
 * How far the segment `(ax, az)`–`(bx, bz)` passes from `place`, in metres, or
 * `undefined` where it does not run with the road there or is out of reach.
 */
function gapBeside(
  place: Place,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number | undefined {
  const ex = bx - ax;
  const ez = bz - az;
  const length = Math.hypot(ex, ez);
  if (!(length > 0)) return undefined;
  if (Math.abs(ex * place.tx + ez * place.tz) < SPAN_PARALLEL_COSINE * length) return undefined;
  const share = Math.min(
    1,
    Math.max(0, ((place.x - ax) * ex + (place.z - az) * ez) / (length * length)),
  );
  const gap = Math.hypot(ax + share * ex - place.x, az + share * ez - place.z);
  return gap > SPAN_TOLERANCE_METRES ? undefined : gap;
}

/**
 * The grade of the street the drawn road runs along at `distance`: a graded
 * one within {@link SPAN_TOLERANCE_METRES} of it that runs with it, unless a
 * street on the ground does so nearer (#4821). @see the header
 */
export function gradeBeside(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
): Exclude<StreetGrade, 'ground'> | undefined {
  const streets = gradedStreets(corridor);
  if (streets === undefined) return undefined;
  const frame = drawnRoadFrame(profile, origin, distance);
  if (frame === undefined) return undefined;
  const { segments, grades, cells } = streets;
  // The road runs along (normalZ, −normalX): the normal is (−tz, tx).
  const place = { x: frame.x, z: frame.z, tx: frame.normalZ, tz: -frame.normalX };
  const key = `${String(cellOf(frame.x))},${String(cellOf(frame.z))}`;
  let bridge = Number.POSITIVE_INFINITY;
  let tunnel = Number.POSITIVE_INFINITY;
  for (const segment of cells.get(key) ?? []) {
    const gap = gapBeside(
      place,
      segments[segment * 4] as number,
      segments[segment * 4 + 1] as number,
      segments[segment * 4 + 2] as number,
      segments[segment * 4 + 3] as number,
    );
    if (gap === undefined) continue;
    if (grades[segment] === 'bridge') bridge = Math.min(bridge, gap);
    else tunnel = Math.min(tunnel, gap);
  }
  if (bridge === Number.POSITIVE_INFINITY && tunnel === Number.POSITIVE_INFINITY) return undefined;
  let nearest = Number.POSITIVE_INFINITY;
  const ground = groundNear(corridor, streets).get(key) ?? [];
  for (let at = 0; at + 3 < ground.length; at += 4) {
    const gap = gapBeside(
      place,
      ground[at] as number,
      ground[at + 1] as number,
      ground[at + 2] as number,
      ground[at + 3] as number,
    );
    if (gap !== undefined) nearest = Math.min(nearest, gap);
  }
  // A bridge wins where both are mapped, as a street's own grade does.
  const most = Math.min(SPAN_TOLERANCE_METRES, nearest + SPAN_NEARER_METRES);
  if (bridge <= most) return 'bridge';
  return tunnel <= most ? 'tunnel' : undefined;
}

/** Whether `(x, z)` is within {@link SHARED_VERTEX_METRES} of the segment `(ax, az)`–`(bx, bz)`. */
function isOnSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  return (
    squaredToSegment(x, z, ax, az, dx, dz, dx * dx + dz * dz) <=
    SHARED_VERTEX_METRES * SHARED_VERTEX_METRES
  );
}

/**
 * Whether `line` and a bridge meet at a vertex within `reach` of `(x, z)`: one
 * of either's that is on the other. Not one of both's, because a tile drops
 * the vertex from whichever line runs straight through. @see the header
 */
function sharesAVertexWithABridge(
  streets: GradedStreets,
  line: ArrayLike<number>,
  x: number,
  z: number,
  reach: number,
): boolean {
  const { segments, grades, cells } = streets;
  const isNear = (vx: number, vz: number): boolean => Math.hypot(vx - x, vz - z) <= reach;
  const bridges = new Set<number>();
  for (let column = cellOf(x - reach); column <= cellOf(x + reach); column += 1) {
    for (let row = cellOf(z - reach); row <= cellOf(z + reach); row += 1) {
      for (const segment of cells.get(`${String(column)},${String(row)}`) ?? []) {
        if (grades[segment] === 'bridge') bridges.add(segment);
      }
    }
  }
  for (const segment of bridges) {
    const ax = segments[segment * 4] as number;
    const az = segments[segment * 4 + 1] as number;
    const bx = segments[segment * 4 + 2] as number;
    const bz = segments[segment * 4 + 3] as number;
    const startsNear = isNear(ax, az);
    const endsNear = isNear(bx, bz);
    for (let at = 0; at + 1 < line.length; at += 2) {
      const vx = line[at] as number;
      const vz = line[at + 1] as number;
      if (isNear(vx, vz) && isOnSegment(vx, vz, ax, az, bx, bz)) return true;
      if (at + 3 >= line.length) continue;
      const wx = line[at + 2] as number;
      const wz = line[at + 3] as number;
      if (startsNear && isOnSegment(ax, az, vx, vz, wx, wz)) return true;
      if (endsNear && isOnSegment(bx, bz, vx, vz, wx, wz)) return true;
    }
  }
  return false;
}

/**
 * Whether a way on the ground passes UNDER the ridden road's own bridge — #4821
 * — where `points` (`x, z` pairs along `line`) are within a junction's reach of
 * the drawn road from the point `first` to the point `last`. It does where it
 * comes in on one side of the road and goes out on the other, crosses more than
 * {@link UNDER_BRIDGE_END_METRES} from either end of the bridge, and neither it
 * nor the bridge has a vertex on the other there. A way that ENDS at the bridge joins it, and is
 * a junction. @see the header for what the map cannot tell apart
 */
function passesUnderRiddenBridge(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  line: ArrayLike<number>,
  points: ArrayLike<number>,
  first: number,
  last: number,
  reach: number,
): boolean {
  // It ends here, one way or the other: a T, which joins the bridge.
  if (first <= 0 || last >= points.length / 2 - 1) return false;
  const streets = gradedStreets(corridor);
  if (streets === undefined) return false;
  const nearestTo = (index: number) =>
    nearestOnDrawnRoad(
      profile,
      origin,
      points[index * 2] as number,
      points[index * 2 + 1] as number,
      reach,
    );
  const into = nearestTo(first);
  const out = nearestTo(last);
  if (into === undefined || out === undefined || into.lateral * out.lateral > 0) return false;
  let crossing = into;
  let at = first;
  for (let index = first + 1; index <= last; index += 1) {
    const near = nearestTo(index);
    if (near !== undefined && near.distance < crossing.distance) {
      crossing = near;
      at = index;
    }
  }
  for (const off of [0, -UNDER_BRIDGE_END_METRES, UNDER_BRIDGE_END_METRES]) {
    if (gradeBeside(corridor, profile, origin, crossing.along + off) !== 'bridge') return false;
  }
  return !sharesAVertexWithABridge(
    streets,
    line,
    points[at * 2] as number,
    points[at * 2 + 1] as number,
    reach,
  );
}

/**
 * Takes off `on` — a 1 for each of `points` within `reach` of the drawn road —
 * every run of a way that passes under the ridden road's own bridge, so that
 * whoever reads it finds no junction there: {@link passesUnderRiddenBridge},
 * the one rule `cross-streets.ts` §`armsLeaving` and `nearby-streets.ts`
 * §`meetsAtAJunction` both read a junction by. `on` as it was wherever the
 * corridor has no street on a bridge or in a tunnel.
 */
export function clearRunsUnderRiddenBridge(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  line: ArrayLike<number>,
  points: ArrayLike<number>,
  on: Uint8Array,
  reach: number,
): void {
  if (gradedStreets(corridor) === undefined) return;
  let first = 0;
  while (first < on.length) {
    if (on[first] !== 1) {
      first += 1;
      continue;
    }
    let last = first;
    while (last + 1 < on.length && on[last + 1] === 1) last += 1;
    if (passesUnderRiddenBridge(corridor, profile, origin, line, points, first, last, reach)) {
      on.fill(0, first, last + 1);
    }
    first = last + 1;
  }
}
