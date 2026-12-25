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
 *   lose. Our z15 tiles are simplified, and spike 0040 §3 (ADR 0091) had to
 *   put back 52 to 65 % of the junctions it matched: 27 to 35 % because both
 *   lines had lost the vertex, and the rest because one had kept it. A
 *   straight bridge is where it goes.
 *
 * ⚠️ **What is read as a junction on the bridge**, since #4832 — any one of:
 *
 * - a vertex of **either** line on the other ({@link sharesAVertexWithABridge});
 * - an end of the street on the bridge's own line, or one near it that no
 *   other line carries straight on from ({@link carriedOn}): so a street that
 *   stops at the bridge on both sides is a crossroads. A mapped pedestrian
 *   crossing of the ridden road carries nothing on (#4841): it lies on the
 *   road, not under it. One beside the road does;
 * - a mapped traffic signal on both lines ({@link signalOnBoth}): it is the
 *   junction's own node, which the tiles keep as a point.
 *
 * The bridge in each is the ridden road's, one that runs within 30° of it
 * ({@link bridgesNear}): a street carried on by a line on a bridge of its own
 * does not meet itself there (#4841). One whose own bridge crosses at less than
 * that is still taken to join.
 *
 * **What is left**: a crossroads of two streets that each run straight on
 * through it, with no signal mapped at it, keeps its wall. Nothing else the
 * tiles hold tells it from a street below. They carry no `layer`. The two
 * grades are the same either way, a bridge and the ground, and a street that
 * is on a bridge of its own a little further on is as often one that dips
 * under this road and then crosses a stream. The street graph
 * (`packages/map-features` §`street-graph.ts`) crosses only two lines both at
 * grade, and joins a bridge by its ends alone.
 *
 * ⚠️ **Not `cross-streets.ts` §`routeBridges`' distances**, though it asks the
 * same question (#4593), and on purpose: the two are wrong at different
 * prices. That one answers for a railway, where a bridge missed lays a level
 * crossing and its signs on a road in the air, and one found too many leaves
 * out a crossing: so it reaches a junction's 8 m, to a bridge mapped a lane
 * off, and takes a street on the ground for the ridden one only where it is
 * nearer. This one stands a wall along the rider, and a bridge found too many
 * walls a road that is on the ground: so it reaches 4 m, half as far. A tie is
 * the bridge's in both; here it is one within {@link SPAN_NEARER_METRES},
 * because each place is asked on its own, and there it is the length of road
 * the two share (`ROUTE_BRIDGE_OVERLAP_METRES`), because whole steps are.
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
 * How near the bridge's line an end of a street must be to be on it, in
 * metres: **1** — #4832, as the street graph makes one node of two points
 * (`packages/map-features` §`SNAP_METRES`). Wider than
 * {@link SHARED_VERTEX_METRES}, because a tile never drops a line's end, so
 * how far it is from a bridge that lost its own vertex is all there is to
 * tell by. A mapped traffic signal, a point a tile does not move either, is
 * on a line by the same.
 */
const END_ON_BRIDGE_METRES = 1;

/** How near an end of one line another must run to carry it on, in metres: **2**, as a railway's (`RAIL_ENDS_MEET_METRES`). */
const CARRIED_ON_METRES = 2;

/** How near straight on it must go from there: within **45°**, as a cosine. */
const CARRIED_ON_COSINE = Math.cos(Math.PI / 4);

/** The most points one way is followed over at a bridge: 128 m, on whatever lines. */
const CARRIED_ON_MOST_POINTS = 64;

/** How far apart those points are, in metres. */
const CARRIED_ON_STEP_METRES = 2;

/**
 * The most segments one corridor's ends are read against: **500 000**. A
 * hostile map can end thousands of lines in one cell; past this an end is
 * unread. @see WayOn
 */
const CARRIED_ON_MOST_WORK = 500_000;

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

/**
 * The most cells {@link fileNear} looks in, wanted or not: **4 000 000**, for
 * all its segments together. A hostile tile holds 400 000 segments that each
 * cross the whole of it, and a corridor holds hundreds of tiles.
 */
const SPAN_MAX_LOOKED = 4_000_000;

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
  /** #4832: every way near a graded street, read the first time one ends beside a ridden bridge. */
  ways?: WaysNear;
}

/** Ways by the cells they pass through: each cell's entries a pair, the line's index and the vertex a segment starts at. */
interface WaysNear {
  readonly lines: readonly ArrayLike<number>[];
  readonly cells: ReadonlyMap<string, readonly number[]>;
  /** Those of `lines` mapped as a pedestrian crossing. @see crossesTheRoad */
  readonly crossings: ReadonlySet<ArrayLike<number>>;
  /** Whether {@link fileNear} gave up before the last of them, so a cell may lack a way that is there. */
  readonly unread: boolean;
  /** How many more segments may be read. @see CARRIED_ON_MOST_WORK */
  work: number;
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

/**
 * Hands `file` every finite segment of `lines` with each cell of `kept` it
 * passes within {@link SPAN_TOLERANCE_METRES} of, {@link SPAN_MAX_CELLS} times
 * at most. False where it gave up with some still to read.
 *
 * ⚠️ That budget is charged only for what is filed — #4841. Every cell looked
 * in was, wanted or not, so a city's streets between two bridges, near neither,
 * spent it all before the street at the bridge was reached. Those looked in
 * have a larger one of their own, {@link SPAN_MAX_LOOKED}, so a hostile map's
 * lines are not walked without end for filing nothing.
 */
function fileNear(
  lines: readonly ArrayLike<number>[],
  kept: ReadonlyMap<string, unknown> | ReadonlySet<string>,
  file: (key: string, line: number, at: number) => void,
): boolean {
  // Only the box of the cells kept is walked, whatever a tile's segments span.
  let firstColumn = Number.POSITIVE_INFINITY;
  let lastColumn = Number.NEGATIVE_INFINITY;
  let firstRow = Number.POSITIVE_INFINITY;
  let lastRow = Number.NEGATIVE_INFINITY;
  const rowsOf = new Map<number, Set<number>>();
  for (const key of kept.keys()) {
    const comma = key.indexOf(',');
    const column = Number(key.slice(0, comma));
    const row = Number(key.slice(comma + 1));
    firstColumn = Math.min(firstColumn, column);
    lastColumn = Math.max(lastColumn, column);
    firstRow = Math.min(firstRow, row);
    lastRow = Math.max(lastRow, row);
    const rows = rowsOf.get(column);
    if (rows === undefined) rowsOf.set(column, new Set([row]));
    else rows.add(row);
  }
  const reach = SPAN_TOLERANCE_METRES;
  let work = SPAN_MAX_CELLS;
  let looks = SPAN_MAX_LOOKED;
  for (let index = 0; index < lines.length && work > 0 && looks > 0; index += 1) {
    const line = lines[index] as ArrayLike<number>;
    for (let at = 0; at + 3 < line.length && work > 0 && looks > 0; at += 2) {
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const bx = line[at + 2] as number;
      const bz = line[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const toColumn = Math.min(lastColumn, cellOf(Math.max(ax, bx) + reach));
      /** The segment's `z` where it is at `x`, or at its nearer end. */
      const zAt = (x: number): number =>
        az + (bz - az) * Math.min(1, Math.max(0, (x - ax) / (bx - ax)));
      for (
        let column = Math.max(firstColumn, cellOf(Math.min(ax, bx) - reach));
        column <= toColumn && work > 0 && looks > 0;
        column += 1
      ) {
        looks -= 1;
        const rows = rowsOf.get(column);
        if (rows === undefined) continue;
        // The rows it passes in this column, and not its whole box's.
        const one = ax === bx ? az : zAt(column * SPAN_CELL_METRES - reach);
        const other = ax === bx ? bz : zAt((column + 1) * SPAN_CELL_METRES + reach);
        const toRow = Math.min(lastRow, cellOf(Math.max(one, other) + reach));
        for (
          let row = Math.max(firstRow, cellOf(Math.min(one, other) - reach));
          row <= toRow && work > 0 && looks > 0;
          row += 1
        ) {
          looks -= 1;
          if (!rows.has(row)) continue;
          work -= 1;
          file(`${String(column)},${String(row)}`, index, at);
        }
      }
    }
  }
  return work > 0 && looks > 0;
}

/** Adds `values` to `key`'s list in `cells`. */
function addTo(cells: Map<string, number[]>, key: string, ...values: readonly number[]): void {
  const filed = cells.get(key);
  if (filed === undefined) cells.set(key, [...values]);
  else filed.push(...values);
}

/** The ground segments in the cells `streets` files a graded one in — #4821. */
function groundNear(
  corridor: WorldCorridor,
  streets: GradedStreets,
): ReadonlyMap<string, readonly number[]> {
  if (streets.ground !== undefined) return streets.ground;
  const ground = new Map<string, number[]>();
  const lines = corridor.streets.filter(({ grade }) => grade === 'ground').map(({ line }) => line);
  fileNear(lines, streets.cells, (key, index, at) => {
    const line = lines[index] as ArrayLike<number>;
    const [ax, az, bx, bz] = [0, 1, 2, 3].map((each) => line[at + each] as number);
    addTo(ground, key, ax as number, az as number, bx as number, bz as number);
  });
  streets.ground = ground;
  return ground;
}

/** Every way in the cells `streets` files a graded one in, and the cells round them — #4832. */
function waysNear(corridor: WorldCorridor, streets: GradedStreets): WaysNear {
  if (streets.ways !== undefined) return streets.ways;
  const kept = new Set<string>();
  for (const key of streets.cells.keys()) {
    const [column, row] = key.split(',').map(Number) as [number, number];
    for (const across of [-1, 0, 1]) {
      for (const on of [-1, 0, 1]) kept.add(`${String(column + across)},${String(row + on)}`);
    }
  }
  const lines = [...corridor.streets, ...corridor.paths].map(({ line }) => line);
  const crossings = new Set(
    corridor.paths.filter(({ kindDetail }) => kindDetail === 'crossing').map(({ line }) => line),
  );
  const cells = new Map<string, number[]>();
  const all = fileNear(lines, kept, (key, index, at) => {
    addTo(cells, key, index, at);
  });
  streets.ways = { lines, cells, crossings, unread: !all, work: CARRIED_ON_MOST_WORK };
  return streets.ways;
}

/** A place on the drawn road, and which way the road runs there. */
interface Place {
  readonly x: number;
  readonly z: number;
  readonly tx: number;
  readonly tz: number;
}

/** The {@link Place} at `distance` along the drawn road. */
function placeAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
): Place | undefined {
  const frame = drawnRoadFrame(profile, origin, distance);
  // The road runs along (normalZ, −normalX): the normal is (−tz, tx).
  return frame && { x: frame.x, z: frame.z, tx: frame.normalZ, tz: -frame.normalX };
}

/** Whether a segment that goes `(ex, ez)` runs with the road at `place`: {@link SPAN_PARALLEL_COSINE}. */
function runsWith(place: Place, ex: number, ez: number): boolean {
  return Math.abs(ex * place.tx + ez * place.tz) >= SPAN_PARALLEL_COSINE * Math.hypot(ex, ez);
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
  if (!runsWith(place, ex, ez)) return undefined;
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
  const place = placeAt(profile, origin, distance);
  if (place === undefined) return undefined;
  const { segments, grades, cells } = streets;
  const key = `${String(cellOf(place.x))},${String(cellOf(place.z))}`;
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

/** Whether `(x, z)` is within `near` metres of the segment `(ax, az)`–`(bx, bz)`. */
function isOnSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  near: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  return squaredToSegment(x, z, ax, az, dx, dz, dx * dx + dz * dz) <= near * near;
}

/** Whether `(x, z)` is within `near` metres of any of `segments`, `ax, az, bx, bz` each. */
function isOnAny(x: number, z: number, segments: readonly number[], near: number): boolean {
  for (let at = 0; at + 3 < segments.length; at += 4) {
    const ax = segments[at] as number;
    const az = segments[at + 1] as number;
    if (isOnSegment(x, z, ax, az, segments[at + 2] as number, segments[at + 3] as number, near)) {
      return true;
    }
  }
  return false;
}

/**
 * The bridges' segments within `reach` of `(x, z)`, `ax, az, bx, bz` each;
 * with `road`, the drawn road there, only those that run with it as
 * {@link gradeBeside} reads it. ⚠️ The rest are not the ridden road's — #4841:
 * a street goes under it on a bridge of its own too, over a stream or another
 * road, and what ends or has a vertex on that does not join the road.
 */
function bridgesNear(
  { segments, grades, cells }: GradedStreets,
  x: number,
  z: number,
  reach: number,
  road?: Place,
): readonly number[] {
  const seen = new Set<number>();
  const near: number[] = [];
  for (let column = cellOf(x - reach); column <= cellOf(x + reach); column += 1) {
    for (let row = cellOf(z - reach); row <= cellOf(z + reach); row += 1) {
      for (const segment of cells.get(`${String(column)},${String(row)}`) ?? []) {
        if (grades[segment] !== 'bridge' || seen.has(segment)) continue;
        seen.add(segment);
        const ax = segments[segment * 4] as number;
        const az = segments[segment * 4 + 1] as number;
        const bx = segments[segment * 4 + 2] as number;
        const bz = segments[segment * 4 + 3] as number;
        if (!isOnSegment(x, z, ax, az, bx, bz, reach)) continue;
        if (road !== undefined && !runsWith(road, bx - ax, bz - az)) continue;
        near.push(ax, az, bx, bz);
      }
    }
  }
  return near;
}

/** `line`'s segments within `reach` of `(x, z)`, `ax, az, bx, bz` each. */
function segmentsNear(
  line: ArrayLike<number>,
  x: number,
  z: number,
  reach: number,
): readonly number[] {
  const near: number[] = [];
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    if (isOnSegment(x, z, ax, az, bx, bz, reach)) near.push(ax, az, bx, bz);
  }
  return near;
}

/**
 * Whether a way and a bridge, each as its segments within `reach` of
 * `(x, z)`, meet at a vertex within it: one of either's that is on the other.
 * Not one of both's, because a tile drops the vertex from whichever line runs
 * straight through. @see the header
 *
 * ⚠️ Both are the segments near the crossing and no more — #4832. Reading the
 * whole street again for every segment of the bridge took 22 s on a hostile
 * map with 2 000 vertices in each.
 */
function sharesAVertexWithABridge(
  way: readonly number[],
  bridges: readonly number[],
  x: number,
  z: number,
  reach: number,
): boolean {
  const hasOneOn = (from: readonly number[], onto: readonly number[]): boolean => {
    for (let at = 0; at + 1 < from.length; at += 2) {
      const vx = from[at] as number;
      const vz = from[at + 1] as number;
      if (Math.hypot(vx - x, vz - z) > reach) continue;
      if (isOnAny(vx, vz, onto, SHARED_VERTEX_METRES)) return true;
    }
    return false;
  };
  return hasOneOn(way, bridges) || hasOneOn(bridges, way);
}

/**
 * Whether a mapped traffic signal within `reach` of `(x, z)` stands on both
 * the way and the bridge there — #4832: the node the two streets share,
 * tagged. One on the street alone is a stop line under the bridge, and one on
 * the bridge alone is a crossing further along it.
 */
function signalOnBoth(
  corridor: WorldCorridor,
  way: readonly number[],
  bridges: readonly number[],
  x: number,
  z: number,
  reach: number,
): boolean {
  return (corridor.signals ?? []).some(
    (signal) =>
      Math.hypot(signal.x - x, signal.z - z) <= reach &&
      isOnAny(signal.x, signal.z, bridges, END_ON_BRIDGE_METRES) &&
      isOnAny(signal.x, signal.z, way, END_ON_BRIDGE_METRES),
  );
}

/** Where a way near the road is followed on from: a point, and the way it heads there. */
interface WayEnd {
  readonly x: number;
  readonly z: number;
  readonly headingX: number;
  readonly headingZ: number;
}

/**
 * Whether the pedestrian crossing `line` crosses the drawn road, from one side
 * of a stretch of it to the other — #4841. Then it lies on the road, and two
 * halves of a street with it between them are a crossroads. One that only comes
 * near is another road's, and a footway under the bridge goes on over it.
 *
 * As `footway-surfaces.ts` §`zebraAlongs` reads the zebras it draws, which this
 * file cannot import: that one reads `cross-streets.ts`, which reads this. Over
 * {@link CARRIED_ON_MOST_POINTS} at most; one longer is no crossing.
 */
function crossesTheRoad(
  ways: WaysNear,
  profile: RouteProfile,
  origin: CorridorOrigin,
  line: ArrayLike<number>,
  reach: number,
): boolean {
  let left = CARRIED_ON_MOST_POINTS;
  let before: ReturnType<typeof nearestOnDrawnRoad>;
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const dx = (line[at + 2] as number) - ax;
    const dz = (line[at + 3] as number) - az;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / CARRIED_ON_STEP_METRES));
    if (!(steps <= left)) return false;
    for (let step = at === 0 ? 0 : 1; step <= steps; step += 1) {
      left -= 1;
      ways.work -= 1;
      const x = ax + (dx * step) / steps;
      const z = az + (dz * step) / steps;
      const near = nearestOnDrawnRoad(profile, origin, x, z, reach);
      if (
        near !== undefined &&
        before !== undefined &&
        Math.sign(near.lateral) !== Math.sign(before.lateral) &&
        // Not from one pass of the road to another beside it.
        Math.abs(near.along - before.along) < reach
      ) {
        return true;
      }
      before = near;
    }
  }
  return false;
}

/**
 * The line that carries a way straight on from its `end` — #4832 — and the
 * segment and direction along it to go on by: the straightest of those that
 * run within {@link CARRIED_ON_METRES} of the end and on past it by more than
 * that, whatever their grade. Never one of `used`, nor a pedestrian crossing of
 * the ridden road itself, by `crosses`.
 */
function straightOn(
  ways: WaysNear,
  end: WayEnd,
  used: readonly ArrayLike<number>[],
  crosses: (line: ArrayLike<number>) => boolean,
): { readonly line: ArrayLike<number>; readonly at: number; readonly by: 1 | -1 } | undefined {
  let best: { line: ArrayLike<number>; at: number; by: 1 | -1 } | undefined;
  let straightest = CARRIED_ON_COSINE;
  const here = ways.cells.get(`${String(cellOf(end.x))},${String(cellOf(end.z))}`) ?? [];
  for (let entry = 0; entry + 1 < here.length && ways.work > 0; entry += 2) {
    ways.work -= 1;
    const line = ways.lines[here[entry] as number] as ArrayLike<number>;
    const at = here[entry + 1] as number;
    if (used.includes(line)) continue;
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    if (!isOnSegment(end.x, end.z, ax, az, bx, bz, CARRIED_ON_METRES)) continue;
    const length = Math.hypot(bx - ax, bz - az);
    if (!(length > 0)) continue;
    const dx = (bx - ax) / length;
    const dz = (bz - az) / length;
    const straight = dx * end.headingX + dz * end.headingZ;
    const by = straight > 0 ? 1 : -1;
    if (Math.abs(straight) < straightest) continue;
    // Its own end that way is well past this one, or it is a line that stops here too.
    const last = by === 1 ? line.length - 2 : 0;
    const on =
      ((line[last] as number) - end.x) * end.headingX +
      ((line[last + 1] as number) - end.z) * end.headingZ;
    if (!(on > CARRIED_ON_METRES)) continue;
    if (ways.crossings.has(line) && crosses(line)) continue;
    straightest = Math.abs(straight);
    best = { line, at, by };
  }
  return best;
}

/**
 * What {@link carriedOn} finds where a way ends beside the bridge: it goes
 * `on` past the road, it `ends` there, or it is `unread` — #4863: no line was
 * found to carry it on, and the map there was not all read, because one of the
 * budgets above ran out ({@link SPAN_MAX_LOOKED} can between two bridges 1.8 km
 * apart with a million short segments between them). ⚠️ Until #4863 that was an
 * end like any other, and a T opens the bridge's wall. Now the wall is left:
 * a street nobody read is no crossroads.
 */
type WayOn = 'on' | 'ends' | 'unread';

/**
 * Follows a way on from its `end`, over the lines that carry it straight on
 * ({@link straightOn}), until it is `reach` from the drawn road: its points
 * onto `points`, and those lines onto `lines`. It `ends` where it stops first, or
 * on the bridge's own line: it joins the road there. @see the header
 *
 * ⚠️ A map cuts one street into two lines where a tag changes, and a tile
 * where the tile ends, a few metres past its edge, so that two neighbours'
 * lines overlap there. Until #4832 either cut, within a junction's reach of a
 * bridge the street goes under, was a T that opened the bridge's wall.
 */
function carriedOn(
  corridor: WorldCorridor,
  streets: GradedStreets,
  profile: RouteProfile,
  origin: CorridorOrigin,
  end: WayEnd,
  reach: number,
  points: number[],
  lines: ArrayLike<number>[],
): WayOn {
  let from = end;
  let left = CARRIED_ON_MOST_POINTS;
  const ways = waysNear(corridor, streets);
  const crosses = (line: ArrayLike<number>): boolean =>
    crossesTheRoad(ways, profile, origin, line, reach);
  // Every line followed takes a point at least from `left`.
  for (;;) {
    const { x, z } = from;
    const beside = nearestOnDrawnRoad(profile, origin, x, z, reach);
    if (beside === undefined) return 'ends';
    const bridges = bridgesNear(streets, x, z, reach, placeAt(profile, origin, beside.along));
    if (isOnAny(x, z, bridges, END_ON_BRIDGE_METRES)) return 'ends';
    const next = straightOn(ways, from, lines, crosses);
    if (next === undefined) return ways.unread || ways.work <= 0 ? 'unread' : 'ends';
    const { line, by } = next;
    lines.push(line);
    // On from the far vertex of the segment it is on, and from there a vertex at a time.
    for (let at = by === 1 ? next.at + 2 : next.at; at >= 0 && at < line.length; at += 2 * by) {
      const dx = (line[at] as number) - from.x;
      const dz = (line[at + 1] as number) - from.z;
      const length = Math.hypot(dx, dz);
      if (!Number.isFinite(length)) return 'ends';
      if (length === 0) continue;
      const start = from;
      const steps = Math.ceil(length / CARRIED_ON_STEP_METRES);
      for (let step = 1; step <= steps; step += 1) {
        left -= 1;
        if (left < 0) return 'ends';
        from = {
          x: start.x + (dx * step) / steps,
          z: start.z + (dz * step) / steps,
          headingX: dx / length,
          headingZ: dz / length,
        };
        if (nearestOnDrawnRoad(profile, origin, from.x, from.z, reach) === undefined) return 'on';
        points.push(from.x, from.z);
      }
    }
  }
}

/** The end of `points` at the point `index`, reached from the point `before` it. */
function endAt(points: ArrayLike<number>, index: number, before: number): WayEnd {
  const x = points[index * 2] as number;
  const z = points[index * 2 + 1] as number;
  const dx = x - (points[before * 2] as number);
  const dz = z - (points[before * 2 + 1] as number);
  const length = Math.hypot(dx, dz);
  return { x, z, headingX: dx / length, headingZ: dz / length };
}

/**
 * Whether a way on the ground passes UNDER the ridden road's own bridge — #4821
 * — where `points` (`x, z` pairs along `line`) are within a junction's reach of
 * the drawn road from the point `first` to the point `last`. It does where it
 * comes in on one side of the road and goes out on the other, crosses more than
 * {@link UNDER_BRIDGE_END_METRES} from either end of the bridge, and nothing the
 * map holds makes the two meet there. A way that ENDS at the bridge joins it,
 * and is a junction, unless another line carries it on ({@link carriedOn}), or
 * the map there was not all read ({@link WayOn}).
 * @see the header for what that is and what the map cannot tell apart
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
  const streets = gradedStreets(corridor);
  const count = points.length / 2;
  if (streets === undefined || count < 2) return false;
  const nearestTo = (at: number, of: ArrayLike<number>) =>
    nearestOnDrawnRoad(profile, origin, of[at * 2] as number, of[at * 2 + 1] as number, reach);
  const lines = [line];
  const follow = (end: WayEnd, onto: number[]): WayOn =>
    // Nowhere near a bridge, which is nearly every street that ends at the road.
    bridgesNear(streets, end.x, end.z, 3 * reach).length > 0
      ? carriedOn(corridor, streets, profile, origin, end, reach, onto, lines)
      : 'ends';
  const before: number[] = [];
  const back = first <= 0 ? follow(endAt(points, 0, 1), before) : 'on';
  if (back === 'ends') return false;
  const run: number[] = [];
  for (let at = before.length - 2; at >= 0; at -= 2) {
    run.push(before[at] as number, before[at + 1] as number);
  }
  for (let at = first * 2; at < last * 2 + 2; at += 1) run.push(points[at] as number);
  const ahead = last >= count - 1 ? follow(endAt(points, count - 1, count - 2), run) : 'on';
  if (ahead === 'ends') return false;
  const into = nearestTo(0, run);
  const out = nearestTo(run.length / 2 - 1, run);
  if (into === undefined || out === undefined) return false;
  // One unread at an end may go out on either side.
  if (back === 'on' && ahead === 'on' && into.lateral * out.lateral > 0) return false;
  let crossing = into;
  let at = 0;
  for (let index = 1; index < run.length / 2; index += 1) {
    const near = nearestTo(index, run);
    if (near !== undefined && near.distance < crossing.distance) {
      crossing = near;
      at = index;
    }
  }
  for (const off of [0, -UNDER_BRIDGE_END_METRES, UNDER_BRIDGE_END_METRES]) {
    if (gradeBeside(corridor, profile, origin, crossing.along + off) !== 'bridge') return false;
  }
  const x = run[at * 2] as number;
  const z = run[at * 2 + 1] as number;
  const bridges = bridgesNear(streets, x, z, reach, placeAt(profile, origin, crossing.along));
  return !lines.some((each) => {
    const way = segmentsNear(each, x, z, reach);
    return (
      sharesAVertexWithABridge(way, bridges, x, z, reach) ||
      signalOnBoth(corridor, way, bridges, x, z, reach)
    );
  });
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
