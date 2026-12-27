// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Nearby streets — #2973: the mapped streets of the corridor off the route —
 * the parallel streets, the streets beyond a junction's stub, the driveways
 * and the parking aisles — drawn as road surface out to the fog, so a
 * neighbourhood reads as streets and not as houses standing in a field. Until
 * #2973 only the route and a 60 m stub at each junction (`cross-streets.ts`)
 * were drawn.
 *
 * ## Which streets
 *
 * Every `ground` street of `WorldCorridor.streets` — a bridge or a tunnel is
 * `overpasses.ts`'s where it crosses the route, and is not drawn here. ⚠️
 * **Since #3105 an open-world ride draws a bridge too**, as a deck at the
 * road's level ({@link deckGround}), by the same rules as a street on the
 * ground but that it does not stop at water; a route ride does not. A
 * `highway` at ground is drawn too, at its class's width. Each is resampled
 * every {@link NEARBY_STREET_STEP_METRES} along its line, and a station is
 * drawn only:
 *
 * - on land that was read (`WorldCorridor.covered`);
 * - **off the route**: for a street that never touches it, with its edge off
 *   the main road's verge — at least `landform.ts` §`ROAD_CLEARANCE_METRES`
 *   and its own half-width from ANY stretch of the drawn road. A street that
 *   **meets the route at a junction** (a point of it, resampled as
 *   `cross-streets.ts` §`mappedJunctions` resamples it, within
 *   `cross-streets.ts` §`JUNCTION_TOLERANCE_METRES` of the drawn road on land
 *   that was read, from which it leaves at an angle an arm is taken at — #3106:
 *   a fork has no stub, and is drawn as a street that never touches is) is
 *   the junctions' near the route: its stub there stays exactly as it was,
 *   and it is drawn here only from {@link NEARBY_STREET_HANDOVER_METRES} off
 *   the road — where every stub is still at its full width and height, before
 *   its fade — so the street runs on from its stub instead of stopping at it.
 *   Over the stretch both draw, this one stands above the stub
 *   ({@link nearbyStreetLift} is more than `cross-streets.ts`
 *   §`SIDE_ROAD_LIFT_METRES`), so the stub's fade is under it and unseen;
 * - **off an overpass's road** (`overpasses.ts` §`GradeCrossing.approaches`):
 *   not within {@link OVERPASS_ROAD_CLEAR_METRES} of a bridge's crossing and
 *   its half-width and `overpasses.ts` §`EMBANKMENT_MAX_RUN_METRES` of the
 *   street it carries, which that file draws on its ramp and its banks;
 * - for a service road — a driveway, a parking aisle, an alley
 *   (`cross-streets.ts` §`widthClassOf`) — clear of every mapped footprint by
 *   its half-width and {@link SERVICE_FOOTPRINT_MARGIN_METRES}. ⚠️ A driveway
 *   ends AT the house, so a service road gives way to a building where a
 *   street does not: the driveway stops short of the wall, and the house is
 *   kept.
 *
 * The runs left are cut into {@link NearbyStreetPiece}s of at most
 * {@link NEARBY_STREET_PIECE_STEPS} steps, which share their end stations so
 * that one street drawn as several pieces has no gap.
 *
 * ## ⚠️ The road wins — what may not stand on one
 *
 * - **A mapped building** (`footprint-buildings.ts` rule 3b): a footprint that
 *   comes within {@link NEARBY_STREET_STRUCTURE_MARGIN_METRES} of any piece's
 *   edge is dropped as `on-street` ({@link onNearbyStreet}), ADR 0054 D-5.4's
 *   rule extended from the ridden road to every street drawn — the open-world
 *   issue #2903 asks for exactly this against a whole network.
 * - **Everything else** — scatter, structures, billboards, people: each piece
 *   in view is a `cross-streets.ts` §`SideRoad`, appended to the frame's side
 *   roads (`scene.ts`), so `clearOfSideRoads`, `boardsClearOfSideRoads` and
 *   `people.ts` §`besideSideRoads` keep everything off it as off a stub.
 *
 * ## What is drawn
 *
 * {@link streetRibbon}: a strip of the class's width (`cross-streets.ts`
 * §`SIDE_ROAD_WIDTHS`; a service road **3.5 m**, a minor street **5.5 m**)
 * along the stations, each row standing on the drawn ground and lifted above
 * it by {@link nearbyStreetLift} — more the farther it is from the road, since
 * the depth buffer's precision falls with distance. ⚠️ Since #4349 that is
 * the ground THE FRAME DRAWS, read off its mesh every frame
 * ({@link layOnDrawnGround}); it is built at `landform.ts`
 * §`terrainHeightAt` beside the nearest stretch of the route
 * ({@link routeGround}, with the ride's land mask, so on mapped built-up land
 * #1547's levelled ground), which on a route passing the same fields twice
 * may be the other pass, tens of metres off; a vertex with no drawn ground
 * under it carries the drawn ground on from its nearest one that has, or
 * from the ground's nearest edge (#4355's review). A row on water
 * (`waterways.ts` §`inWater`) or beyond the last column of drawn ground breaks
 * the strip. No give-way line, no fade: it is a street in its own right, not
 * a stub.
 *
 * ⚠️ **Shared, not the trainer game's own** (#2903's lane note): the ribbon
 * takes a polyline, a half-width and a {@link StreetGround}, and names no
 * route. A route ride hands it {@link routeGround}; the open world's street
 * graph hands it its own ground and draws its side streets with the same
 * function, into the same mesh.
 *
 * ## Cost
 *
 * Drawn by `three-renderer.ts` §`SideRoadBelt`, in the road's own material
 * and in its ONE draw call — no draw call, texture or material more. A frame
 * draws the {@link NEARBY_STREETS_PER_FRAME} pieces nearest the rider, at
 * most {@link NEARBY_STREET_TRIANGLES_PER_PIECE} triangles each, so at most
 * {@link NEARBY_STREET_FRAME_TRIANGLES} however many streets a town has.
 * Outside `realistic-budget.ts` §`REALISTIC_FRAME_TRIANGLES` by the side
 * roads' own rule: they are the same triangles in both worlds. The pieces in
 * view are chosen again only when the rider has moved on
 * {@link NEARBY_STREET_REFRESH_METRES}, so the belt rebuilds its mesh at most
 * once every so often and not every frame; each piece's mesh is built the
 * first time it is in view and kept.
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message. It reads
 * a street's `kind`, `kindDetail`, `grade` and line, and never a name.
 *
 * Pure, cached per corridor, and names no rendering library.
 */

import { type RouteProfile } from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import {
  ARM_REACH_METRES,
  BEND_ARM_REACH_METRES,
  JUNCTION_TOLERANCE_METRES,
  leavesAtJunctionAngle,
  resampled,
  SERVICE_FOOTPRINT_MARGIN_METRES,
  SIDE_ROAD_STRUCTURE_MARGIN_METRES,
  SIDE_ROAD_WIDTHS,
  STREET_MAX_METRES,
  TARMAC,
  widthClassOf,
  type SideRoad,
  type SideRoadLaying,
  type SideRoadMesh,
  type WidthClass,
} from './cross-streets';
import { FootprintGrid, insideRing } from './footprint-grid';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import {
  groundEdgeHeightNear,
  groundHeightReader,
  groundHeightsUnder,
  ROAD_CLEARANCE_METRES,
  TERRAIN_COLUMN_OFFSETS,
  terrainHeightAt,
  type TerrainMesh,
} from './landform';
import {
  distanceToDrawnRoad,
  nearestOnDrawnRoad,
  roadNeighbourhood,
  type NearestOnRoad,
  type RoadNeighbourhood,
} from './road-grid';
import { sceneryAnchor } from './scenery-anchor';
import {
  APPROACH_METRES,
  EMBANKMENT_MAX_RUN_METRES,
  mappedGradeCrossings,
  type GradeCrossing,
} from './overpasses';
import { finished, type Steps } from './steps';
import { clearRunsUnderRiddenBridge } from './street-grades';
import {
  drawnElevationAt,
  drawnRoadFrame,
  drawnRoadPosition,
  type CorridorOrigin,
} from './terrain';
import { TURNING_PLACE_STREET_FROM_METRES } from './turning-place';
import {
  distanceToRoadBeyond,
  pastATurnaround,
  roadEndTurns,
  type Turnaround,
} from './turnarounds';
import { inWater, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** How far apart a nearby street's stations, and so its rows, are, in metres: **4**. */
export const NEARBY_STREET_STEP_METRES = 4;

/** The most steps one piece is: **16**, so a piece is at most 64 m of street. */
export const NEARBY_STREET_PIECE_STEPS = 16;

/** A run of stations shorter than this, in metres, is not drawn: **8** — a sliver, not a street. */
export const NEARBY_STREET_MIN_METRES = 8;

/**
 * How far from the rider nearby streets are drawn, in metres: **400**, the
 * fog's full depth (`three-renderer.ts` §`FOGGED_OUT_METRES`, which this file
 * cannot import: it names no rendering library). `nearby-streets.test.ts`
 * holds the two equal.
 */
export const NEARBY_STREET_VIEW_METRES = 400;

/**
 * How far the rider rides before the pieces in view are chosen again, in
 * metres: **40**. Chosen about the last multiple of this, out to
 * {@link NEARBY_STREET_VIEW_METRES} and this much more, so the fog's edge is
 * always reached.
 */
export const NEARBY_STREET_REFRESH_METRES = 40;

/**
 * How far from the drawn road a street's stations are made, in metres:
 * **440** — the view and a refresh more, which is as far as
 * {@link nearbyStreetsAt} looks from a place on the road. #3106: nothing
 * farther off is read (`road-grid.ts` §`roadNeighbourhood`), so a corridor
 * far wider than the view — an open-world ride's nine blocks — costs what is
 * near the road and no more.
 */
export const NEARBY_STREET_REACH_METRES = NEARBY_STREET_VIEW_METRES + NEARBY_STREET_REFRESH_METRES;

/** The most pieces a frame draws: **256**, the nearest the rider first. */
export const NEARBY_STREETS_PER_FRAME = 256;

/** The most triangles one piece is: **32**, a quad a step. */
export const NEARBY_STREET_TRIANGLES_PER_PIECE = 2 * NEARBY_STREET_PIECE_STEPS;

/**
 * The most triangles a frame's nearby streets add: **8 192**, in either
 * world, inside the side roads' one draw call. @see the header
 *
 * @test-facing held by `nearby-streets.test.ts`, which counts a dense town's
 * frame against it; the frame is bounded by the two constants it is made of
 */
export const NEARBY_STREET_FRAME_TRIANGLES =
  NEARBY_STREETS_PER_FRAME * NEARBY_STREET_TRIANGLES_PER_PIECE;

/**
 * How far off the drawn road a street that touches the route is drawn from,
 * in metres: **23.5** — the main road's half-width and the least a stub runs
 * before its fade, `cross-streets.ts` §`SIDE_ROAD_METRES` less
 * §`SIDE_ROAD_FADE_METRES`, at the shallowest junction there is
 * (§`JUNCTION_MIN_ANGLE_DEGREES`, 30°: half of it is lateral). Every stub is
 * at its full width and height there. Since #4592 it is `cross-streets.ts`
 * §`BEND_ARM_REACH_METRES`, which an arm taken at a bend must reach, so that
 * the two cannot drift apart. @see the header
 */
export const NEARBY_STREET_HANDOVER_METRES = BEND_ARM_REACH_METRES;

/**
 * How far from a bridge's crossing its street is left to `overpasses.ts`, in
 * metres: **220** — its approach's `overpasses.ts` §`APPROACH_METRES` past a
 * deck of some 60 m.
 */
export const OVERPASS_ROAD_CLEAR_METRES = APPROACH_METRES + 60;

/** How far above the ground a nearby street stands beside the road, in metres: **0.05**. */
export const NEARBY_STREET_LIFT_METRES = 0.05;

/** How much higher it stands for every metre farther from the road: **0.5 mm**, 0.25 m at the fog. */
export const NEARBY_STREET_LIFT_PER_METRE = 0.0005;

/**
 * How far the drawn ground under a vertex of a side street laid on it may
 * move from the ground it was laid on, in metres, before the vertex is laid
 * again: **0.025** — #4349. Half {@link NEARBY_STREET_LIFT_METRES}, the least
 * lift, so a street always stands at least 2.5 cm over the ground the frame
 * draws and never under it. The ground's rows slide with the rider, so on
 * relief this is passed in most frames: the vertex is rewritten in place
 * (`SideRoadMesh.revision`), never the street built again. @see layOnDrawnGround
 */
export const NEARBY_STREET_GROUND_HOLD_METRES = NEARBY_STREET_LIFT_METRES / 2;

/** How far above the ground a nearby street `metres` from the drawn road stands. @see the header */
export function nearbyStreetLift(metres: number): number {
  return NEARBY_STREET_LIFT_METRES + NEARBY_STREET_LIFT_PER_METRE * Math.max(0, metres);
}

/** How far off a nearby street's edge no mapped footprint may come, in metres: the side roads' **0.5**. */
export const NEARBY_STREET_STRUCTURE_MARGIN_METRES = SIDE_ROAD_STRUCTURE_MARGIN_METRES;

/** The last column of drawn ground, in metres from the road: **420**. Past it there is none. */
const GROUND_LATERAL_METRES = TERRAIN_COLUMN_OFFSETS[TERRAIN_COLUMN_OFFSETS.length - 1] as number;

/** One drawable stretch of a nearby street. */
export interface NearbyStreetPiece {
  readonly widthClass: WidthClass;
  /** Its stations, `x0, z0, x1, z1, …`, local metres, at most {@link NEARBY_STREET_PIECE_STEPS} + 1. */
  readonly line: Float32Array;
  /** Its stations' box in plan. */
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /**
   * #3105: a piece of a street on a mapped bridge, on an open-world ride:
   * drawn as a deck ({@link deckGround}), over water too. Absent on a street
   * on the ground.
   */
  readonly deck?: true;
}

/** A corridor's nearby streets: what {@link nearbyStreets} finds once a corridor. */
export interface NearbyStreets {
  readonly pieces: readonly NearbyStreetPiece[];
  /** Each piece's centreline segments, five floats each: `ax, az, bx, bz, half`. */
  readonly segments: Float32Array;
  /** The segments by {@link SEGMENT_CELL_METRES} cell. */
  readonly cells: ReadonlyMap<number, readonly number[]>;
}

/** No nearby streets: a ride with no map data. */
export const NO_NEARBY_STREETS: NearbyStreets = {
  pieces: [],
  segments: new Float32Array(0),
  cells: new Map(),
};

/** The cell of the segments' and the footprints' grids, in metres: **32**. */
const SEGMENT_CELL_METRES = 32;

/** One cell's key: column and row packed, each offset to stay positive. */
function cellKey(column: number, row: number): number {
  return (column + 32_768) * 65_536 + (row + 32_768);
}

// --- Geometry --------------------------------------------------------------

function squaredToSegment(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
  const ox = x - (ax + dx * t);
  const oz = z - (az + dz * t);
  return ox * ox + oz * oz;
}

/** Whether two segments cross or touch. */
function segmentsMeet(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number): number =>
    Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
  return (
    side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) <= 0 &&
    side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) <= 0
  );
}

/** The squared distance between two segments. */
function segmentToSegmentSquared(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): number {
  if (segmentsMeet(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  return Math.min(
    squaredToSegment(cx, cz, ax, az, bx, bz),
    squaredToSegment(dx, dz, ax, az, bx, bz),
    squaredToSegment(ax, az, cx, cz, dx, dz),
    squaredToSegment(bx, bz, cx, cz, dx, dz),
  );
}

// --- Finding them ------------------------------------------------------------

/**
 * A street's stations every {@link NEARBY_STREET_STEP_METRES} by arc length, its end kept, drawn from `budget`.
 *
 * #3106: a segment off `near` — land no rider on this road can see
 * (`road-grid.ts` §`RoadNeighbourhood`) — has no stations and takes nothing
 * from `budget`. It leaves ONE station that is no place (`NaN`), which is on no
 * land that was read, so no piece runs across the gap; and the arc length
 * carries on across it, so the stations after it stand where they would have.
 */
function stationsOf(
  line: Float32Array,
  budget: { metres: number },
  near: RoadNeighbourhood,
  work: StreetWork,
): number[] {
  const out: number[] = [];
  let carried = 0;
  /** Whether the last thing written was a gap's station. */
  let gap = false;
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    if (![ax, az, bx, bz].every(Number.isFinite)) break;
    const length = Math.hypot(bx - ax, bz - az);
    if (!near.near(Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz))) {
      if (!gap) out.push(Number.NaN, Number.NaN);
      gap = true;
      work.units += FAR_SEGMENT_UNITS;
      // The stations it would have had, counted and not made.
      const first = NEARBY_STREET_STEP_METRES - carried;
      carried = first > length ? carried + length : (length - first) % NEARBY_STREET_STEP_METRES;
      continue;
    }
    // The street's own start, or where it comes back within reach.
    if (at === 0 || gap) out.push(ax, az);
    gap = false;
    if (length > budget.metres) {
      budget.metres = 0;
      break;
    }
    budget.metres -= length;
    let next = NEARBY_STREET_STEP_METRES - carried;
    while (next <= length) {
      out.push(ax + ((bx - ax) * next) / length, az + ((bz - az) * next) / length);
      next += NEARBY_STREET_STEP_METRES;
    }
    carried = length - (next - NEARBY_STREET_STEP_METRES);
  }
  // The street's own end, unless the last station already is it.
  const endX = line[line.length - 2];
  const endZ = line[line.length - 1];
  if (
    out.length >= 2 &&
    endX !== undefined &&
    endZ !== undefined &&
    Number.isFinite(endX) &&
    Number.isFinite(endZ) &&
    budget.metres > 0 &&
    Math.hypot(endX - (out[out.length - 2] as number), endZ - (out[out.length - 1] as number)) >
      0.01
  ) {
    out.push(endX, endZ);
  }
  return out;
}

/**
 * Whether a street meets the route as a junction's arm does: a point of it on
 * the route (`cross-streets.ts` §`mappedJunctions`' own test, point for
 * point) from which it leaves at an angle an arm is taken at
 * (`cross-streets.ts` §`leavesAtJunctionAngle`). Such a street has a stub at
 * the road, and is drawn here from past it.
 *
 * ⚠️ #3106: a street that touches the route and leaves it only as a **fork**,
 * under `cross-streets.ts` §`JUNCTION_MIN_ANGLE_DEGREES`, has NO stub, and is
 * no junction here: until #3106 it was, and was drawn from the hand-over
 * distance all the same — 69 m along a street leaving at 20°, with nothing
 * drawn before it.
 */
function meetsAtAJunction(
  street: StreetFeature,
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  budget: { metres: number },
  near: RoadNeighbourhood,
  work: StreetWork,
): boolean {
  const points = resampled(street.line, budget, near);
  const count = points.length / 2;
  work.units += count;
  const on = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const x = points[index * 2] as number;
    const z = points[index * 2 + 1] as number;
    on[index] =
      corridor.covered(x, z) &&
      nearestOnDrawnRoad(profile, origin, x, z, JUNCTION_TOLERANCE_METRES) !== undefined
        ? 1
        : 0;
  }
  // #4821: a street under the ridden road's own bridge has no stub there.
  clearRunsUnderRiddenBridge(
    corridor,
    profile,
    origin,
    street.line,
    points,
    on,
    JUNCTION_TOLERANCE_METRES,
  );
  for (let index = 0; index < count; index += 1) {
    if (on[index] !== 1) continue;
    for (const direction of [1, -1] as const) {
      const next = index + direction;
      if (next < 0 || next >= count || on[next] === 1) continue;
      if (
        leavesAtJunctionAngle(points, index * 2, direction * 2, profile, origin, {
          widthClass: widthClassOf(street),
          corridor,
        })
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether `(x, z)` is on a bridge's street as `overpasses.ts` draws it, or
 * its banks: within {@link OVERPASS_ROAD_CLEAR_METRES} of the crossing, and
 * within `half` and the widest bank of the street it carries.
 */
function onOverpassRoad(
  bridges: readonly GradeCrossing[],
  x: number,
  z: number,
  half: number,
): boolean {
  const clear = half + EMBANKMENT_MAX_RUN_METRES;
  for (const bridge of bridges) {
    if (Math.hypot(x - bridge.x, z - bridge.z) > OVERPASS_ROAD_CLEAR_METRES + clear) continue;
    for (const line of bridge.approaches) {
      for (let at = 0; at + 3 < line.length; at += 2) {
        if (
          squaredToSegment(
            x,
            z,
            line[at] as number,
            line[at + 1] as number,
            line[at + 2] as number,
            line[at + 3] as number,
          ) <
          clear * clear
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * How far inside {@link TURNING_PLACE_STREET_FROM_METRES} a station still
 * counts as on it, in metres: a millimetre, for the station
 * {@link throughTurningPlaces} puts there, which is on it to rounding.
 */
const ON_THE_APRON_SLACK_METRES = 1e-3;

/**
 * #4796: whether a station within `clearOfRoad` of the drawn road is drawn
 * all the same, because it is where a street comes out of a turning place
 * (`turning-place.ts`): past the end of the road at a turnaround, and at
 * least {@link TURNING_PLACE_STREET_FROM_METRES} from the tip of its fold, so
 * its square end is under the apron. Only off the fold's own road: the verge
 * keeps its clearance from another pass of the route beyond the turn.
 *
 * ⚠️ **What it was.** The route's own street, mapped on past where the route
 * turns back, kept `clearOfRoad` off the END of the road as it does off its
 * side: its first piece began 7.6 m from the fold's tip for a main road, the
 * verge's clearance and half its own width, and the next station at that —
 * 9.7 m on `route-fixtures-testing.ts` §`reversalRoute(172)`, with the road
 * ending 2.2 m past the tip. Seven and a half metres of bare ground, then a
 * second road as wide as the first and in line with it, square-ended, out to
 * the fog: the owner's tablet, 2026-12-24.
 */
function fromATurningPlace(
  turns: readonly Turnaround[],
  x: number,
  z: number,
  clearOfRoad: number,
): boolean {
  const turn = pastATurnaround(turns, x, z, clearOfRoad + 2 * NEARBY_STREET_STEP_METRES);
  return (
    turn !== undefined &&
    Math.hypot(x - turn.tipX, z - turn.tipZ) >=
      TURNING_PLACE_STREET_FROM_METRES - ON_THE_APRON_SLACK_METRES &&
    distanceToRoadBeyond(turn, x, z) >= clearOfRoad
  );
}

/**
 * `stations` with one more wherever two in a row stand either side of
 * {@link TURNING_PLACE_STREET_FROM_METRES} from the tip of one of `turns`: the
 * point of the street at exactly that distance — #4796. The stations are four
 * metres apart, so without it a street would begin anywhere up to four metres
 * outside the apron it is meant to come out from under. `stations` itself
 * where there is no turnaround, which is every route but an out-and-back.
 */
function throughTurningPlaces(stations: number[], turns: readonly Turnaround[]): number[] {
  if (turns.length === 0) return stations;
  const reach = TURNING_PLACE_STREET_FROM_METRES;
  let out: number[] | undefined;
  for (let at = 0; at + 3 < stations.length; at += 2) {
    const ax = stations[at] as number;
    const az = stations[at + 1] as number;
    const bx = stations[at + 2] as number;
    const bz = stations[at + 3] as number;
    out?.push(ax, az);
    if (![ax, az, bx, bz].every(Number.isFinite)) continue;
    for (const turn of turns) {
      const from = Math.hypot(ax - turn.tipX, az - turn.tipZ);
      const to = Math.hypot(bx - turn.tipX, bz - turn.tipZ);
      if (from < reach === to < reach) continue;
      // Where the segment crosses the circle: the root of |a + t(b − a) − tip|² = reach² in (0, 1).
      const dx = bx - ax;
      const dz = bz - az;
      const ox = ax - turn.tipX;
      const oz = az - turn.tipZ;
      const a = dx * dx + dz * dz;
      const b = 2 * (ox * dx + oz * dz);
      const c = ox * ox + oz * oz - reach * reach;
      const root = Math.sqrt(Math.max(0, b * b - 4 * a * c));
      const low = (-b - root) / (2 * a);
      const t = low > 0 && low < 1 ? low : (-b + root) / (2 * a);
      if (!(t > 0 && t < 1)) continue;
      out ??= stations.slice(0, at + 2);
      out.push(ax + dx * t, az + dz * t);
      break;
    }
  }
  if (out === undefined) return stations;
  out.push(stations[stations.length - 2] as number, stations[stations.length - 1] as number);
  return out;
}

/** One corridor's nearby streets, kept with the profile they were found against. */
const found = new WeakMap<WorldCorridor, { profile: RouteProfile; streets: NearbyStreets }>();

/**
 * What reading a street costs, counted — #3107: one unit for each station
 * made and each point resampled, and {@link FAR_SEGMENT_UNITS} for a segment
 * out of sight, which is looked at and no more. @see NearbyStreetScan
 */
export interface StreetWork {
  units: number;
}

/** What a segment out of sight of the road costs to pass over, in units: **1/16**. */
const FAR_SEGMENT_UNITS = 1 / 16;

/** What one reading of a corridor's streets against a road is read with. */
interface Reading {
  readonly corridor: WorldCorridor;
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly touchBudget: { metres: number };
  readonly drawBudget: { metres: number };
  readonly bridges: readonly GradeCrossing[];
  /**
   * #3105: an open-world ride draws a side street's bridge too, as a deck. A
   * route ride leaves every bridge to `overpasses.ts`, as before, and a
   * tunnel is under the ground on both.
   */
  readonly decks: boolean;
  readonly touching: RoadNeighbourhood;
  readonly inSight: RoadNeighbourhood;
  /** #4796: where this road turns back and ends in a turning place (`turning-place.ts`). */
  readonly turns: readonly Turnaround[];
  readonly work: StreetWork;
  footprints: FootprintGrid | undefined;
  /** The pieces a ride has made before, by street: one made again is the same object. @see NearbyStreetScan */
  readonly known: WeakMap<Float32Array, Map<string, NearbyStreetPiece>> | undefined;
}

function readingOf(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  known: Reading['known'],
): Reading {
  return {
    corridor,
    profile,
    origin,
    touchBudget: { metres: STREET_MAX_METRES },
    drawBudget: { metres: STREET_MAX_METRES },
    bridges: mappedGradeCrossings(corridor, profile, origin).filter(
      (crossing) => crossing.grade === 'bridge',
    ),
    decks: sceneryAnchor(profile) !== undefined,
    // #3106: only the streets a rider on this road can come within sight of, or
    // that can touch it, are read and counted — never a block's worth a
    // kilometre off, which an open-world ride holds eight of.
    touching: roadNeighbourhood(profile, origin, ARM_REACH_METRES),
    inSight: roadNeighbourhood(profile, origin, NEARBY_STREET_REACH_METRES),
    turns: roadEndTurns(profile, origin),
    work: { units: 0 },
    footprints: undefined,
    known,
  };
}

/** One street's pieces, onto `pieces`. @see nearbyStreets */
function readStreet(street: StreetFeature, reading: Reading, pieces: NearbyStreetPiece[]): void {
  const deck = reading.decks && street.grade === 'bridge';
  if (street.grade !== 'ground' && !deck) return;
  const { corridor, profile, origin } = reading;
  const widthClass = widthClassOf(street);
  const half = SIDE_ROAD_WIDTHS[widthClass] / 2;
  const stations = throughTurningPlaces(
    stationsOf(street.line, reading.drawBudget, reading.inSight, reading.work),
    reading.turns,
  );
  const count = stations.length / 2;
  // Nothing of it in sight, so nothing of it to draw.
  if (count < 2) return;
  reading.work.units += count;
  const clearOfRoad = meetsAtAJunction(
    street,
    corridor,
    profile,
    origin,
    reading.touchBudget,
    reading.touching,
    reading.work,
  )
    ? NEARBY_STREET_HANDOVER_METRES
    : ROAD_CLEARANCE_METRES + half;
  const kept = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const x = stations[index * 2] as number;
    const z = stations[index * 2 + 1] as number;
    // A gap's station (`stationsOf`) is no place, and so on no land.
    if (!Number.isFinite(x) || !corridor.covered(x, z)) continue;
    if (
      distanceToDrawnRoad(profile, origin, x, z, clearOfRoad + 1) < clearOfRoad &&
      !fromATurningPlace(reading.turns, x, z, clearOfRoad)
    ) {
      continue;
    }
    if (onOverpassRoad(reading.bridges, x, z, half)) continue;
    if (widthClass === 'service') {
      reading.footprints ??= new FootprintGrid(corridor.buildings);
      if (reading.footprints.near(x, z, half + SERVICE_FOOTPRINT_MARGIN_METRES)) continue;
    }
    kept[index] = 1;
  }
  // Each run of kept stations, in pieces of at most `NEARBY_STREET_PIECE_STEPS` steps.
  let start = 0;
  while (start < count) {
    if (kept[start] !== 1) {
      start += 1;
      continue;
    }
    let end = start;
    while (end + 1 < count && kept[end + 1] === 1) end += 1;
    let metres = 0;
    for (let index = start; index < end; index += 1) {
      metres += Math.hypot(
        (stations[index * 2 + 2] as number) - (stations[index * 2] as number),
        (stations[index * 2 + 3] as number) - (stations[index * 2 + 1] as number),
      );
    }
    if (metres >= NEARBY_STREET_MIN_METRES) {
      for (let from = start; from < end; from += NEARBY_STREET_PIECE_STEPS) {
        const to = Math.min(end, from + NEARBY_STREET_PIECE_STEPS);
        pieces.push(
          knownPiece(reading.known, street.line, widthClass, stations, from * 2, to * 2 + 2, deck),
        );
      }
    }
    start = end + 1;
  }
}

/**
 * The piece of `stations[from … to)`: the object a ride made for the same
 * stretch of the same street before, where it has (`known`), and a new one
 * otherwise. A stretch is its first and last stations and how many there are:
 * between them a run holds only the street's own stations, a step apart.
 */
function knownPiece(
  known: Reading['known'],
  line: Float32Array,
  widthClass: WidthClass,
  stations: readonly number[],
  from: number,
  to: number,
  deck: boolean,
): NearbyStreetPiece {
  if (known === undefined) return pieceOf(widthClass, stations.slice(from, to), deck);
  let ofStreet = known.get(line);
  if (ofStreet === undefined) {
    ofStreet = new Map();
    known.set(line, ofStreet);
  }
  const key = `${(stations[from] as number).toFixed(2)},${(stations[from + 1] as number).toFixed(2)},${(
    stations[to - 2] as number
  ).toFixed(2)},${(stations[to - 1] as number).toFixed(2)},${String(to - from)}`;
  let piece = ofStreet.get(key);
  if (piece === undefined) {
    piece = pieceOf(widthClass, stations.slice(from, to), deck);
    ofStreet.set(key, piece);
  }
  return piece;
}

/**
 * Every nearby street of a corridor, cut into pieces — #2973. Built once per
 * corridor and route, the same object after. @see the header
 */
export function nearbyStreets(...asked: Parameters<typeof nearbyStreetsSteps>): NearbyStreets {
  return finished(nearbyStreetsSteps(...asked));
}

/** {@link nearbyStreets}, put down between streets, and kept for it once found — #4408. */
export function* nearbyStreetsSteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): Steps<NearbyStreets> {
  const cached = found.get(corridor);
  if (cached?.profile === profile) return cached.streets;
  const pieces: NearbyStreetPiece[] = [];
  const reading = readingOf(corridor, profile, origin, undefined);
  for (const street of corridor.streets) {
    yield undefined;
    readStreet(street, reading, pieces);
  }
  const streets = new PiecesFound(pieces);
  found.set(corridor, { profile, streets });
  return streets;
}

/**
 * How much of a corridor's streets one frame reads, in {@link StreetWork}
 * units: **1 000** — some 4 km of street in sight, or 16 000 segments out of
 * it. *#3107's choice*: a view of the road has some 40 000 units of street
 * within sight of it in a dense town, so a reading is spread over some forty
 * frames, two thirds of a second, and no frame reads more than a fortieth.
 */
export const NEARBY_STREET_SLICE_UNITS = 1_000;

/**
 * **One ride's nearby streets, read a slice a frame** — #3107.
 *
 * {@link nearbyStreets} reads every street of the corridor against the road
 * in one call. On a route ride that is once, at the start. On an open-world
 * ride the road is a view that is replaced at every junction choice and every
 * kilometre, and the corridor whenever a block is read or let go; each
 * replaced the whole reading inside one frame — most of the half-second stall
 * the owner's tablet showed as a new area loaded (2026-11-23).
 *
 * This reads at most {@link NEARBY_STREET_SLICE_UNITS} a call, and until a
 * reading is whole it hands on **the last whole one**. That is safe to draw:
 * a piece is a stretch of a street in the ride's one frame, which no view
 * moves, so the pieces of the reading before are streets where they are. What
 * differs is only where a piece stops short of the road, and the road a view
 * change alters is past the junction, at least the lock's 100 m ahead. The
 * first reading of a ride has none before it and is read whole, behind the
 * ride's first frame.
 *
 * ⚠️ **A piece made again is the same object.** A new reading of a street
 * that stands as it did hands on the piece the ride made for it before, so the
 * side road built on it (`sideRoadOf`) and the mesh the renderer holds are
 * kept: a view change rebuilds only the pieces that changed.
 */
export class NearbyStreetScan {
  #whole: { corridor: WorldCorridor; profile: RouteProfile; streets: NearbyStreets } | undefined;
  #reading:
    { readonly reading: Reading; next: number; readonly pieces: NearbyStreetPiece[] } | undefined;
  readonly #known = new WeakMap<Float32Array, Map<string, NearbyStreetPiece>>();
  /** The units the last call read: at most a slice, but for a ride's first reading. */
  lastUnits = 0;

  /** The ride's nearby streets on `profile`: the reading of it once whole, and the last whole one until then. */
  streets(corridor: WorldCorridor, profile: RouteProfile, origin: CorridorOrigin): NearbyStreets {
    this.lastUnits = 0;
    const whole = this.#whole;
    if (whole?.corridor === corridor && whole.profile === profile) return whole.streets;
    let at = this.#reading;
    if (at?.reading.corridor !== corridor || at.reading.profile !== profile) {
      at = { reading: readingOf(corridor, profile, origin, this.#known), next: 0, pieces: [] };
      this.#reading = at;
    }
    const { reading } = at;
    const from = reading.work.units;
    const most = whole === undefined ? Number.POSITIVE_INFINITY : NEARBY_STREET_SLICE_UNITS;
    const streets = corridor.streets;
    while (at.next < streets.length && reading.work.units - from < most) {
      readStreet(streets[at.next] as StreetFeature, reading, at.pieces);
      at.next += 1;
    }
    this.lastUnits = reading.work.units - from;
    if (at.next < streets.length) {
      // `whole` is defined here: a first reading has no bound and is never left unfinished.
      return whole?.streets ?? NO_NEARBY_STREETS;
    }
    const done = new PiecesFound(at.pieces);
    this.#whole = { corridor, profile, streets: done };
    this.#reading = undefined;
    found.set(corridor, { profile, streets: done });
    return done;
  }
}

function pieceOf(widthClass: WidthClass, line: number[], deck = false): NearbyStreetPiece {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let at = 0; at + 1 < line.length; at += 2) {
    minX = Math.min(minX, line[at] as number);
    maxX = Math.max(maxX, line[at] as number);
    minZ = Math.min(minZ, line[at + 1] as number);
    maxZ = Math.max(maxZ, line[at + 1] as number);
  }
  return {
    widthClass,
    line: Float32Array.from(line),
    minX,
    maxX,
    minZ,
    maxZ,
    ...(deck ? { deck: true as const } : {}),
  };
}

/**
 * A reading's pieces, with their segments flat and in a grid for
 * {@link onNearbyStreet} — built the first time either is asked for (#3107).
 * A frame draws the pieces and never asks; only a planner of buildings does
 * (`footprint-buildings.ts` rule 3b), so a reading made for a frame does not
 * pay for a grid of every segment it holds.
 */
class PiecesFound implements NearbyStreets {
  readonly pieces: readonly NearbyStreetPiece[];
  #grid: { segments: Float32Array; cells: ReadonlyMap<number, readonly number[]> } | undefined;

  constructor(pieces: readonly NearbyStreetPiece[]) {
    this.pieces = pieces;
  }

  get segments(): Float32Array {
    return (this.#grid ??= gridOf(this.pieces)).segments;
  }

  get cells(): ReadonlyMap<number, readonly number[]> {
    return (this.#grid ??= gridOf(this.pieces)).cells;
  }
}

/** How many readings' grids have been built. @see nearbyStreetGridsBuilt */
let gridsBuilt = 0;

/**
 * How many readings have had their grid of segments built, in this module's
 * life — #3107: one is built the first time a reading is asked for it, and a
 * reading a frame only draws from is never asked.
 *
 * @test-facing read by `street-scans.test.ts`
 */
export function nearbyStreetGridsBuilt(): number {
  return gridsBuilt;
}

/** The pieces' segments, flat, and by {@link SEGMENT_CELL_METRES} cell. */
function gridOf(pieces: readonly NearbyStreetPiece[]): {
  segments: Float32Array;
  cells: ReadonlyMap<number, readonly number[]>;
} {
  gridsBuilt += 1;
  const flat: number[] = [];
  const cells = new Map<number, number[]>();
  for (const piece of pieces) {
    const half = SIDE_ROAD_WIDTHS[piece.widthClass] / 2;
    const s = piece.line;
    for (let at = 0; at + 3 < s.length; at += 2) {
      const ax = s[at] as number;
      const az = s[at + 1] as number;
      const bx = s[at + 2] as number;
      const bz = s[at + 3] as number;
      const index = flat.length / 5;
      flat.push(ax, az, bx, bz, half);
      for (
        let column = Math.floor((Math.min(ax, bx) - half) / SEGMENT_CELL_METRES);
        column <= Math.floor((Math.max(ax, bx) + half) / SEGMENT_CELL_METRES);
        column += 1
      ) {
        for (
          let row = Math.floor((Math.min(az, bz) - half) / SEGMENT_CELL_METRES);
          row <= Math.floor((Math.max(az, bz) + half) / SEGMENT_CELL_METRES);
          row += 1
        ) {
          const key = cellKey(column, row);
          const cell = cells.get(key);
          if (cell === undefined) cells.set(key, [index]);
          else cell.push(index);
        }
      }
    }
  }
  return { segments: Float32Array.from(flat), cells };
}

/**
 * Whether a footprint's outline `ring` (`x, z` pairs) comes within `margin`
 * of any nearby street's edge — its segments' centrelines less their
 * half-widths, or a centreline inside it. `footprint-buildings.ts` rule 3b
 * drops such a footprint: the road wins (ADR 0054 D-5.4).
 */
export function onNearbyStreet(
  streets: NearbyStreets,
  ring: ArrayLike<number>,
  margin: number,
): boolean {
  if (streets.pieces.length === 0 || ring.length < 6) return false;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let at = 0; at + 1 < ring.length; at += 2) {
    minX = Math.min(minX, ring[at] as number);
    maxX = Math.max(maxX, ring[at] as number);
    minZ = Math.min(minZ, ring[at + 1] as number);
    maxZ = Math.max(maxZ, ring[at + 1] as number);
  }
  const s = streets.segments;
  const n = Math.floor(ring.length / 2);
  const seen = new Set<number>();
  for (
    let column = Math.floor((minX - margin) / SEGMENT_CELL_METRES);
    column <= Math.floor((maxX + margin) / SEGMENT_CELL_METRES);
    column += 1
  ) {
    for (
      let row = Math.floor((minZ - margin) / SEGMENT_CELL_METRES);
      row <= Math.floor((maxZ + margin) / SEGMENT_CELL_METRES);
      row += 1
    ) {
      for (const segment of streets.cells.get(cellKey(column, row)) ?? []) {
        if (seen.has(segment)) continue;
        seen.add(segment);
        const at = segment * 5;
        const ax = s[at] as number;
        const az = s[at + 1] as number;
        const bx = s[at + 2] as number;
        const bz = s[at + 3] as number;
        const clear = (s[at + 4] as number) + margin;
        if (insideRing(ring, ax, az)) return true;
        for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
          if (
            segmentToSegmentSquared(
              ring[j * 2] as number,
              ring[j * 2 + 1] as number,
              ring[i * 2] as number,
              ring[i * 2 + 1] as number,
              ax,
              az,
              bx,
              bz,
            ) <
            clear * clear
          ) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

// --- The ribbon: shared with the open world (#2903) -------------------------

/**
 * How high to stand a vertex near one station, lift included — and, #4349,
 * the `lift` itself where the ground can say it: what lets a ribbon be laid
 * again on the ground a frame draws ({@link layOnDrawnGround}).
 */
export type StreetHeight = ((x: number, z: number) => number) & { readonly lift?: number };

/**
 * The ground a street stands on, as the ribbon asks it — #2903 shares it.
 * `about(x, z)` answers for one station: how high to stand a vertex near it,
 * lift included, or `undefined` where no ground is drawn there (off the drawn
 * ground, on water), which breaks the ribbon.
 */
export interface StreetGround {
  about(x: number, z: number): StreetHeight | undefined;
}

/** A street drawn: its triangles and its centreline segments, as a `SideRoad` carries them. */
export interface StreetRibbon {
  readonly mesh: SideRoadMesh;
  /** Each drawn segment, four floats: `ax, az, bx, bz`. */
  readonly segments: Float32Array;
  /** Each drawn segment's half-width. */
  readonly halfWidths: Float32Array;
  /**
   * #4349: each vertex's lift over the ground, where its ground said it
   * (`StreetHeight.lift`), else `undefined`: what {@link laidOn} lays it with.
   */
  readonly lifts: Float32Array | undefined;
}

/**
 * A street's stations as road surface — #2973, and #2903's side streets: a
 * row across every station, `half` either side of it, square to the line
 * there; a quad between every two rows that both have ground; tarmac, with
 * `across` running from `−half` to `half` for #628's wear, as a side road's
 * does. Pure: names no route.
 */
export function streetRibbon(line: Float32Array, half: number, ground: StreetGround): StreetRibbon {
  const positions: number[] = [];
  const colours: number[] = [];
  const across: number[] = [];
  const indices: number[] = [];
  const segments: number[] = [];
  const halfWidths: number[] = [];
  const lifts: number[] = [];
  let lifted = true;
  const count = Math.floor(line.length / 2);
  /** The vertex index of each station's left edge, or −1 where it has no ground. */
  let previous = -1;
  for (let index = 0; index < count; index += 1) {
    const x = line[index * 2] as number;
    const z = line[index * 2 + 1] as number;
    const before = Math.max(0, index - 1);
    const after = Math.min(count - 1, index + 1);
    let dx = (line[after * 2] as number) - (line[before * 2] as number);
    let dz = (line[after * 2 + 1] as number) - (line[before * 2 + 1] as number);
    const length = Math.hypot(dx, dz);
    const height = length > 0 ? ground.about(x, z) : undefined;
    if (height === undefined) {
      previous = -1;
      continue;
    }
    dx /= length;
    dz /= length;
    // Across the street: its direction turned a quarter, as a side road's is.
    const ax = dz;
    const az = -dx;
    const lx = x - ax * half;
    const lz = z - az * half;
    const rx = x + ax * half;
    const rz = z + az * half;
    const left = positions.length / 3;
    positions.push(lx, height(lx, lz), lz, rx, height(rx, rz), rz);
    if (height.lift === undefined) lifted = false;
    lifts.push(height.lift ?? 0, height.lift ?? 0);
    colours.push(...TARMAC, ...TARMAC);
    across.push(-half, half);
    if (previous >= 0) {
      indices.push(previous, left, left + 1, previous, left + 1, previous + 1);
      segments.push(line[index * 2 - 2] as number, line[index * 2 - 1] as number, x, z);
      halfWidths.push(half);
    }
    previous = left;
  }
  return {
    mesh: {
      positions: Float32Array.from(positions),
      colours: Float32Array.from(colours),
      across: Float32Array.from(across),
      indices: Uint32Array.from(indices),
    },
    segments: Float32Array.from(segments),
    halfWidths: Float32Array.from(halfWidths),
    lifts: lifted ? Float32Array.from(lifts) : undefined,
  };
}

// --- A route ride's ground, and the pieces in view ---------------------------

/** How far the first nearest-road search reaches, doubled until it finds the road. */
const FIRST_REACH_METRES = 32;

/**
 * The ground about a route ride's streets: `landform.ts` §`terrainHeightAt`
 * beside the stretch of drawn road each station is nearest, with the ride's
 * `land`, lifted by {@link nearbyStreetLift} (its `StreetHeight.lift`); none
 * on water or past the last column of drawn ground. A vertex beside a station
 * is read in the frame of the road at that station's nearest point. Each
 * search for the nearest stretch reaches only as far as the last station's
 * distance and the step since, which is exact: a point moved `d` is at most
 * `d` nearer or farther from anything.
 *
 * ⚠️ **Not the ground the frame draws — #4349.** The nearest stretch is of
 * the WHOLE route, and may be another pass of it the frame does not draw — a
 * hairpin's other leg, a road ridden past the same fields twice — tens of
 * metres above or below the ground drawn there. So it decides where a street
 * is drawn and how high it is lifted, and the height a street is first BUILT
 * at; every frame then lays it on its own ground ({@link layOnDrawnGround}),
 * and what stands on a street reads {@link drawnStreetGround}.
 */
export function routeGround(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask = NO_LAND_CLASS,
): StreetGround {
  const ways = waterways(profile, seed, land);
  let last: { x: number; z: number; distance: number } | undefined;
  return {
    about(x, z) {
      let near: NearestOnRoad | undefined;
      if (last !== undefined) {
        near = nearestOnDrawnRoad(
          profile,
          origin,
          x,
          z,
          last.distance + Math.hypot(x - last.x, z - last.z) + 1,
        );
      }
      for (let reach = FIRST_REACH_METRES; near === undefined; reach *= 2) {
        near = nearestOnDrawnRoad(profile, origin, x, z, reach);
        if (reach > GROUND_LATERAL_METRES * 2) break;
      }
      if (near === undefined) {
        last = undefined;
        return undefined;
      }
      last = { x, z, distance: near.distance };
      if (near.distance > GROUND_LATERAL_METRES) return undefined;
      if (inWater(ways, profile, near.along, near.lateral)) return undefined;
      const frame = drawnRoadFrame(profile, origin, near.along);
      if (frame === undefined) return undefined;
      const { along, lateral } = near;
      const lift = nearbyStreetLift(near.distance);
      const height = (vx: number, vz: number): number => {
        const ox = vx - x;
        const oz = vz - z;
        // The road's forward direction is its normal turned back a quarter (`terrain.ts`).
        const ahead = ox * frame.normalZ - oz * frame.normalX;
        const aside = ox * frame.normalX + oz * frame.normalZ;
        return terrainHeightAt(profile, origin, seed, along + ahead, lateral + aside, land) + lift;
      };
      return Object.assign(height, { lift });
    },
  };
}

/**
 * The level a side street's bridge is drawn at — #3105: the ridden road's own
 * height at the point of it nearest each station, lifted as a nearby street
 * is, whatever is under the deck; so it is drawn across the water a street on
 * the ground stops at ({@link routeGround}). None past the drawn ground's
 * reach, as a street on the ground has none.
 *
 * ⚠️ **The road's level, because an open-world ride is flat until #2899**:
 * the ground beside every held street is levelled to it (#3094), so a deck at
 * the road's level meets the street at each end. Once real heights are read
 * the deck's grade is to be interpolated across its span, as #2899 asks of the
 * trainer's side.
 */
export function deckGround(profile: RouteProfile, origin: CorridorOrigin): StreetGround {
  return {
    about(x, z) {
      let near: NearestOnRoad | undefined;
      for (let reach = FIRST_REACH_METRES; near === undefined; reach *= 2) {
        near = nearestOnDrawnRoad(profile, origin, x, z, reach);
        if (reach > GROUND_LATERAL_METRES * 2) break;
      }
      if (near === undefined || near.distance > GROUND_LATERAL_METRES) return undefined;
      const level =
        drawnElevationAt(profile, near.along) - origin.elevation + nearbyStreetLift(near.distance);
      return () => level;
    },
  };
}

/**
 * #4349: what lays `ribbon` on each frame's ground ({@link layOnDrawnGround}):
 * its vertices' lifts, and no ground yet. Nothing for a ribbon whose ground
 * named no lift — a deck's ({@link deckGround}), which keeps its own level.
 */
export function laidOn(ribbon: StreetRibbon): { readonly laid?: SideRoadLaying } {
  if (ribbon.lifts === undefined) return {};
  const ground = new Float64Array(ribbon.lifts.length).fill(Number.NaN);
  return { laid: { lifts: ribbon.lifts, ground } };
}

/** Every laid vertex's `x, z`, and the ground under it: kept between frames, grown as needed. */
let layingPoints = new Float64Array(0);
let layingHeights = new Float64Array(0);

/**
 * Lays every side street of `roads` that is laid on the ground (its
 * `SideRoad.laid`) on `ground`, this frame's ground mesh — #4349: each vertex
 * at its lift over the highest triangle the frame draws under it
 * (`landform.ts` §`groundHeightsUnder`, one pass for every vertex), and not
 * {@link routeGround}'s height beside the nearest stretch of the whole route,
 * which on a route that passes the same fields twice was up to 270 m off the
 * ground the frame draws there.
 *
 * A vertex is rewritten only once the ground under it is more than
 * {@link NEARBY_STREET_GROUND_HOLD_METRES} from the ground it was last laid
 * on, so a street stands between its lift less the hold and its lift and the
 * hold over the drawn ground — never under it. Rewritten IN PLACE, the mesh's
 * `revision` raised, so the side roads' belt rewrites its positions and
 * merges nothing again.
 *
 * ⚠️ **A vertex with no ground under it this frame** — over the carriageway,
 * past the ground's ends, beyond its last column — never keeps the height it
 * was built at, which is {@link routeGround}'s and may be another pass's
 * (#4355's review: a 240 m step where a street crossed the ground's far end).
 * It takes the ground of the nearer in plan of the two vertices listed either
 * side of it that have ground under them ({@link carryAlong}, and #4740 for
 * why in plan); on a street with no
 * ground under any vertex, the height of the ground's edge nearest its first
 * and its last row (`landform.ts` §`groundEdgeHeightNear`), carried straight
 * between them. Either way it is laid at its own lift over that, with the
 * same hold. ⚠️ Not the built shape shifted onto the drawn ground: a street
 * built across the line where the nearest stretch changes pass carries that
 * pass's step (90 m and more on the doubled-back descent) in its shape. Past
 * the ground's ends a street is level, where nothing is drawn under it.
 *
 * Decks and the track carry no `laid`, and are not touched. Since #4357 a
 * junction's stubs are laid too, each vertex at its own share of the drawn
 * ground (`SideRoadLaying.shares`), so a mouth stays on its road; a stub with
 * no ground under any vertex keeps the heights it has, past the ground's ends
 * where nothing is drawn beside it.
 */
export function layOnDrawnGround(roads: readonly SideRoad[], ground: TerrainMesh): void {
  let count = 0;
  for (const road of roads) count += road.laid?.lifts.length ?? 0;
  if (count === 0) return;
  if (layingHeights.length < count) {
    layingPoints = new Float64Array(count * 2);
    layingHeights = new Float64Array(count);
  }
  let at = 0;
  for (const road of roads) {
    if (road.laid === undefined) continue;
    const positions = road.mesh.positions;
    for (let vertex = 0; vertex < road.laid.lifts.length; vertex += 1) {
      layingPoints[at * 2] = positions[vertex * 3] as number;
      layingPoints[at * 2 + 1] = positions[vertex * 3 + 2] as number;
      at += 1;
    }
  }
  groundHeightsUnder(ground, layingPoints.subarray(0, count * 2), layingHeights.subarray(0, count));
  at = 0;
  for (const road of roads) {
    const laid = road.laid;
    if (laid === undefined) continue;
    const positions = road.mesh.positions;
    const vertices = laid.lifts.length;
    const heights = layingHeights.subarray(at, at + vertices);
    at += vertices;
    if (!carryAlong(heights, positions)) {
      // #4357: a junction's arm with no drawn ground under any vertex is past
      // the ground's ends, where nothing is drawn beside it: it keeps the
      // heights it has. A street is carried on from the ground's edge.
      if (laid.shares !== undefined) continue;
      offTheGround(heights, positions, ground);
    }
    const shares = laid.shares;
    let moved = false;
    for (let vertex = 0; vertex < vertices; vertex += 1) {
      const under = heights[vertex] as number;
      // Only a mesh with no rows leaves a street nothing to stand on.
      if (Number.isNaN(under)) continue;
      // A vertex never laid has `NaN` here, which no difference is within.
      if (Math.abs(under - (laid.ground[vertex] as number)) <= NEARBY_STREET_GROUND_HOLD_METRES) {
        continue;
      }
      positions[vertex * 3 + 1] =
        (shares === undefined ? under : under * (shares[vertex] as number)) +
        (laid.lifts[vertex] as number);
      laid.ground[vertex] = under;
      moved = true;
    }
    if (moved) road.mesh.revision = (road.mesh.revision ?? 0) + 1;
  }
}

/**
 * Fills each `NaN` of `heights` — one side road's, a vertex at a time, in the
 * order its mesh lists them — with the value of one of the two vertices that
 * have one and stand either side of it in that order: **whichever is nearer
 * it in plan**, by `positions`, and the one ahead where the two are as near.
 * False, and nothing filled, where no vertex has any.
 *
 * ⚠️ **In plan, and not by how many vertices apart they are listed — #4740.**
 * A street's ribbon lists a row's left edge then its right
 * ({@link streetRibbon}), and there the next in the list is the next along
 * the street. A junction's mesh is not one ribbon: each arm's rows are
 * followed by its skirts' feet back at its mouth, by its give-way line, and
 * by the junction's next arm (`cross-streets.ts` §`armMesh`). Counted along
 * the list, the last vertex of an arm that ran out past the ground's edge was
 * as near its own row's other edge as the first skirt foot 60 m behind it,
 * took the foot's ground, and stood 4.6 m over its row on a hillside: a pale
 * sail at the end of a farm track.
 * @see layOnDrawnGround
 */
function carryAlong(heights: Float64Array, positions: Float32Array): boolean {
  let previous = -1;
  for (let vertex = 0; vertex < heights.length; vertex += 1) {
    if (Number.isNaN(heights[vertex])) continue;
    for (let gap = previous + 1; gap < vertex; gap += 1) {
      const from =
        previous < 0 || planSquared(positions, gap, vertex) <= planSquared(positions, gap, previous)
          ? vertex
          : previous;
      heights[gap] = heights[from] as number;
    }
    previous = vertex;
  }
  if (previous < 0) return false;
  for (let gap = previous + 1; gap < heights.length; gap += 1) {
    heights[gap] = heights[previous] as number;
  }
  return true;
}

/** How far apart two vertices of `positions` are in plan, squared. @see carryAlong */
function planSquared(positions: Float32Array, a: number, b: number): number {
  const dx = (positions[a * 3] as number) - (positions[b * 3] as number);
  const dz = (positions[a * 3 + 2] as number) - (positions[b * 3 + 2] as number);
  return dx * dx + dz * dz;
}

/**
 * `heights` for a street with no ground under any of its vertices this frame:
 * the height of the ground's edge nearest its first row, and nearest its
 * last, carried straight between them, a row at a time. @see layOnDrawnGround
 */
function offTheGround(heights: Float64Array, positions: Float32Array, ground: TerrainMesh): void {
  const rows = Math.floor(heights.length / 2);
  if (rows === 0) return;
  const edgeAt = (vertex: number): number =>
    groundEdgeHeightNear(
      ground,
      positions[vertex * 3] as number,
      positions[vertex * 3 + 2] as number,
    );
  const first = edgeAt(0);
  const last = edgeAt((rows - 1) * 2);
  for (let row = 0; row < rows; row += 1) {
    const height = rows === 1 ? first : first + ((last - first) * row) / (rows - 1);
    heights[row * 2] = height;
    heights[row * 2 + 1] = height;
  }
}

/**
 * `base` stood on `drawn`, this frame's ground mesh — #4349: how high what
 * stands ON a side street stands (a parked car at its kerb, a crossing car, a
 * street's painted name), so it is on the street as {@link layOnDrawnGround}
 * lays it: the drawn ground under each point and the lift `base` names. Where
 * `base` has no ground (water, past the last column) there is none; where it
 * names no lift, `base`'s own height. Where the frame draws no ground under a
 * point (the carriageway, past the ground's ends) — #4355's review — the
 * height of the drawn ground's nearest edge (`landform.ts`
 * §`groundEdgeHeightNear`) and the lift, as a street laid there carries the
 * ground on: within a few metres of the street there, and never the height
 * beside another pass of the route.
 */
export function drawnStreetGround(base: StreetGround, drawn: TerrainMesh): StreetGround {
  // #4355's review: read only once asked — the street names' view is kept for
  // most frames and asks nothing — and one reader a mesh (`groundHeightReader`).
  let reader: ((x: number, z: number) => number) | undefined;
  const under = (x: number, z: number): number => {
    reader ??= groundHeightReader(drawn);
    return reader(x, z);
  };
  return {
    about(x, z) {
      const height = base.about(x, z);
      const lift = height?.lift;
      if (height === undefined || lift === undefined) return height;
      const laid = (vx: number, vz: number): number => {
        const top = under(vx, vz);
        if (!Number.isNaN(top)) return top + lift;
        // #4355's review: off the drawn ground, its nearest edge, as a street
        // laid there carries the ground's height on — never `base`'s, which
        // may be another pass's.
        const edge = groundEdgeHeightNear(drawn, vx, vz);
        return Number.isNaN(edge) ? height(vx, vz) : edge + lift;
      };
      return Object.assign(laid, { lift });
    },
  };
}

/** Each piece's side road on a land mask, built the first time it is in view. */
const built = new WeakMap<LandClassMask, WeakMap<NearbyStreetPiece, SideRoad>>();

function sideRoadOf(
  piece: NearbyStreetPiece,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): SideRoad {
  let byPiece = built.get(land);
  if (byPiece === undefined) {
    byPiece = new WeakMap();
    built.set(land, byPiece);
  }
  const known = byPiece.get(piece);
  if (known !== undefined) return known;
  const ribbon = streetRibbon(
    piece.line,
    SIDE_ROAD_WIDTHS[piece.widthClass] / 2,
    piece.deck === true ? deckGround(profile, origin) : routeGround(profile, origin, seed, land),
  );
  let first: NearestOnRoad | undefined;
  for (let reach = FIRST_REACH_METRES; first === undefined; reach *= 2) {
    first = nearestOnDrawnRoad(
      profile,
      origin,
      piece.line[0] as number,
      piece.line[1] as number,
      reach,
    );
    if (reach > GROUND_LATERAL_METRES * 2) break;
  }
  const road: SideRoad = {
    // No junction: a nearby street meets no route. Its `along` is where it is beside.
    junction: { along: first?.along ?? 0, source: 'street', arms: [] },
    mesh: ribbon.mesh,
    segments: ribbon.segments,
    halfWidths: ribbon.halfWidths,
    // #4349: a deck keeps its own level; a street on the ground is laid on each frame's.
    ...(piece.deck === true ? { deck: true as const } : laidOn(ribbon)),
  };
  byPiece.set(piece, road);
  return road;
}

/** The last choice of pieces in view, by corridor's streets: reused until the rider moves on. */
const chosen = new WeakMap<
  NearbyStreets,
  { land: LandClassMask; profile: RouteProfile; at: number; roads: readonly SideRoad[] }
>();

/**
 * The nearby streets in view of a rider `riderMetres` along — #2973: the
 * {@link NEARBY_STREETS_PER_FRAME} pieces nearest the last multiple of
 * {@link NEARBY_STREET_REFRESH_METRES} behind the rider, within
 * {@link NEARBY_STREET_VIEW_METRES} and that much more of it, in the order
 * they were found. The same array, and the same objects, until the rider
 * reaches the next multiple, so the side roads' mesh is not rebuilt between.
 */
export function nearbyStreetsAt(
  streets: NearbyStreets,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  riderMetres: number,
  land: LandClassMask = NO_LAND_CLASS,
): readonly SideRoad[] {
  if (streets.pieces.length === 0) return [];
  const at = Math.floor(riderMetres / NEARBY_STREET_REFRESH_METRES) * NEARBY_STREET_REFRESH_METRES;
  const last = chosen.get(streets);
  if (last?.at === at && last.land === land && last.profile === profile) return last.roads;
  const centre = drawnRoadPosition(profile, origin, at);
  const reach = NEARBY_STREET_VIEW_METRES + NEARBY_STREET_REFRESH_METRES;
  const inView: { index: number; gap: number }[] = [];
  for (const [index, piece] of streets.pieces.entries()) {
    const gapX = Math.max(piece.minX - centre.x, centre.x - piece.maxX, 0);
    const gapZ = Math.max(piece.minZ - centre.z, centre.z - piece.maxZ, 0);
    const gap = Math.hypot(gapX, gapZ);
    if (gap <= reach) inView.push({ index, gap });
  }
  inView.sort((a, b) => a.gap - b.gap || a.index - b.index);
  const roads = inView
    .slice(0, NEARBY_STREETS_PER_FRAME)
    .sort((a, b) => a.index - b.index)
    .map(({ index }) =>
      sideRoadOf(streets.pieces[index] as NearbyStreetPiece, profile, origin, seed, land),
    )
    .filter((road) => road.mesh.indices.length > 0);
  chosen.set(streets, { land, profile, at, roads });
  return roads;
}
