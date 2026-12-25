// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Cross streets — #1565: the side roads that join the route, drawn a short way
 * off it at their junctions, with a give-way line at each mouth.
 *
 * ## Where a junction is
 *
 * - **Mapped** ({@link mappedJunctions}): from #1539's corridor, the `roads`
 *   features #1544's decoder keeps as streets since #1565
 *   (`@onyourleft/map-features` §`STREET_KINDS`). Each street is resampled every
 *   {@link SIDE_ROAD_STEP_METRES}; a point is ON the route when it lies within
 *   {@link JUNCTION_TOLERANCE_METRES} of ANY stretch of the drawn road
 *   (`road-grid.ts` §`nearestOnDrawnRoad`). Wherever a street leaves the route
 *   — an on point followed by an off one, either way along the street — an
 *   ARM leaves there: a T is one arm, a crossroads two. An arm is kept only if
 *   it runs at least {@link SIDE_ROAD_MIN_METRES} off the route and its heading
 *   is at least {@link JUNCTION_MIN_ANGLE_DEGREES} from the road's, either way:
 *   a street that runs ALONG the route — the route's own street, mapped — is
 *   never a side road. ⚠️ **Or since #4592 where the road bends away from
 *   it** ({@link bendsAwayFrom}): the route's own street carried straight on
 *   past where the route turns off it leaves at under that angle against the
 *   road's heading where it leaves, and stood short of the road, unjoined.
 *   Arms within {@link JUNCTION_MERGE_METRES} of each other
 *   along the route are one junction, and two arms of it on the same side
 *   within {@link ARM_SAME_DEGREES} of each other (a street split at the
 *   junction's node) are one arm.
 * - ⚠️ **Only a street that meets the route at grade** ({@link meetsAtGrade}):
 *   a street on a bridge or in a tunnel (`StreetFeature.grade`, from the
 *   tile's `is_bridge` and `is_tunnel`) passes over or under the route and
 *   is never a junction, and nor is a `highway` — a motorway or its link —
 *   which a cycling route meets at grade almost never, and whose bridge a
 *   tile may not flag on every way. Since #4821 a street on the ground that
 *   passes under the route's OWN mapped bridge is no junction either
 *   (`street-grades.ts`, which says what the map cannot tell apart); until
 *   then the route crossing a street on its own bridge got one there.
 *   Such a street is drawn, as an overpass or an underpass, by
 *   `overpasses.ts` since #2661 — and since #2699 an overpass's road, in this
 *   file's mesh, kept clear of the scenery as a side road is.
 * - **Level crossings** ({@link levelCrossings}, #2660): where a mapped
 *   railway (`WorldCorridor.rails`) crosses the route at grade, found by the
 *   same rules, each arm a stretch of track. Kept apart from the mapped
 *   junctions, so a street's consumers never read a track as a street. Since
 *   #3253 `rail-track.ts` draws the railway, and reads these for where a
 *   crossing is.
 * - **Unpaved ways** ({@link mappedTracks}, #2695): where a mapped `track` or
 *   `bridleway` (`WorldCorridor.paths`, `kind_detail`) leaves the route, found
 *   by the same rules, each arm a gravel or earth way. Kept apart from the
 *   mapped junctions for the level crossings' reason.
 * - **Procedural** ({@link villageJunction}): one crossroads at the centre of
 *   every procedural village (`settlements.ts` §`Site`), square to the road,
 *   so that the world with no map data (ADR 0054 D-4) has them too. The plots
 *   either side of it are empty (`settlements.ts` §`everyVillagePlot`).
 *
 * A junction records its distance along the route, its sides and each arm's
 * angle — degrees from the road's forward direction to the arm's, so 90 is
 * square and a T leaning forward is under 90.
 *
 * ## What is drawn
 *
 * Each arm is a strip {@link SIDE_ROAD_METRES} long from the main road's edge,
 * at its width class ({@link SIDE_ROAD_WIDTHS}), along the mapped line (a
 * village's is straight). Its mouth is cut along the main road's edge, so it
 * neither covers the carriageway nor leaves a gap. It stands
 * {@link SIDE_ROAD_LIFT_METRES} above the ground (`landform.ts`
 * §`terrainHeightAt`), and blends from the main road's height to the ground's
 * over {@link SIDE_ROAD_RAMP_METRES} rather than dropping the verge's 0.25 m at
 * once, with a skirt down to the ground along that stretch; past it, it
 * follows the ground wherever the ground goes — never held level over ground
 * falling away (#1993). ⚠️ **Since #4357 every frame lays it on the ground
 * it DRAWS** (`nearby-streets.ts` §`layOnDrawnGround`), each vertex its share
 * of that ground ({@link SideRoadLaying.shares}), not on the ground beside the
 * nearest stretch of the whole route, which on a tight hairpin's stacked legs
 * is another pass's; and the frame draws only the junctions on the road it
 * draws ({@link sideRoadsAt}, {@link armsOnTheDrawnRoad}). ⚠️ **It fades by narrowing and going under the
 * ground**: over its last {@link SIDE_ROAD_FADE_METRES} it narrows to
 * {@link SIDE_ROAD_END_WIDTH_SHARE} of its width and sinks to
 * {@link SIDE_ROAD_SINK_METRES} below it, and the ground covers it —
 * no transparency, so it costs no sorting and shares the road's own material
 * (`three-renderer.ts` §`SideRoadBelt`): the photograph, #628's wear and
 * the stylised road's grain, with no texture of its own. A **give-way line**
 * — two broken lines across the arm — stands at its mouth.
 *
 * A level crossing's arm (#2660) is drawn the same way in the same mesh, but
 * as {@link BALLAST} a row every {@link RAIL_STEP_METRES}, with two rails of
 * {@link RAIL_STEEL} standing {@link RAIL_HEAD_METRES} on it at standard
 * gauge, each its upright face, carried on across the carriageway to the
 * route's centreline at {@link RAIL_ON_ROAD_METRES}, and no
 * give-way line. Its `across` is nought, so #628's wheel tracks and dust are
 * never on it. ⚠️ **Since #3253 no ride draws this arm**: `rail-track.ts`
 * draws the track along the whole line, sleepers and all, the crossing's
 * surface and its crossbucks, in this same mesh, and `scene.ts` hands
 * {@link sideRoadsAt} no level crossing.
 *
 * An unpaved way's arm (#2695) is drawn the same way in the same mesh, at its
 * own narrower width, in {@link GRAVEL} or {@link EARTH} rather than the
 * road's tarmac, and with no give-way line: no paint and no kerb. Its
 * `across` is kept, so #628's wheel tracks wear two ruts along it.
 *
 * An arm stops early where it would run on water (`waterways.ts` §`inWater`),
 * onto another stretch of the route, or off the land that was read; and,
 * since #3089, a service road's short of a mapped footprint, by its
 * half-width and {@link SERVICE_FOOTPRINT_MARGIN_METRES}, as its nearby
 * piece stops (`nearby-streets.ts`): a driveway ends at the house it serves,
 * and the house is kept.
 *
 * ## ⚠️ What may not stand on one
 *
 * {@link clearOfSideRoads} takes every scatter item and structure off a side
 * road in view, and {@link boardsClearOfSideRoads} every billboard; a
 * village's pavement is broken at its crossroads with a dropped kerb either
 * side (`streets.ts`). A mapped building is #1540's, which reads
 * {@link onSideRoad} when it lands. A village's holiday decorations measure
 * their clearance against its crossroads ({@link villageSideRoad},
 * {@link distanceToSideRoads}) as well as the main road — #1690.
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message. It reads
 * a street's `kind`, `kindDetail` and line, and never a name, which #1544
 * never decodes.
 *
 * Pure, built once a corridor or a village and cached, and names no rendering
 * library.
 */

import { distanceOnRoute, elevationAt, type RouteProfile } from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import { footprintGridOf } from './footprint-grid';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { groundHeightReader, terrainHeightAt, type TerrainMesh } from './landform';
import {
  nearestOnDrawnRoad,
  passesOnDrawnRoad,
  roadNeighbourhood,
  type NearestOnRoad,
  type RoadNeighbourhood,
} from './road-grid';
import type { ScatterItem } from './scatter';
import {
  siteAt,
  siteOnMappedLand,
  siteSpacing,
  STRUCTURE_FOOTPRINTS,
  VILLAGE_METRES,
  PLOT_METRES,
  type Footprint,
  type Site,
} from './settlements';
import { finished, type Steps } from './steps';
import { clearRunsUnderRiddenBridge } from './street-grades';
import {
  drawnRoadFrame,
  MARKING_COLOUR,
  roadTint,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';
import { distanceToRoadBeyond, pastATurnaround, roadEndTurns } from './turnarounds';
import { inWater, waterways, type Waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** Half the main carriageway, in metres: **3.5**. */
const ROAD_HALF_WIDTH_METRES = ROAD_WIDTH_METRES / 2;

/** How long a side road is drawn, from the main road's edge, in metres: **60**. */
export const SIDE_ROAD_METRES = 60;

/** How far apart a side road's cross-sections are, and a street is resampled, in metres: **2**. */
export const SIDE_ROAD_STEP_METRES = 2;

/** How near the drawn road a street's point is ON the route, in metres: **8**. @see the header */
export const JUNCTION_TOLERANCE_METRES = 8;

/** An arm whose heading is within this many degrees of the road's, either way, is not one: **30**. */
export const JUNCTION_MIN_ANGLE_DEGREES = 30;

/** Arms within this many metres of each other along the route are one junction: **12**. */
export const JUNCTION_MERGE_METRES = 12;

/** Two arms of one junction on one side within this many degrees are one arm: **20**. */
export const ARM_SAME_DEGREES = 20;

/** An arm that runs less than this far off the route, in metres, is not drawn: **10**. */
export const SIDE_ROAD_MIN_METRES = 10;

/** How far above the ground a side road stands, in metres: **0.03**. */
export const SIDE_ROAD_LIFT_METRES = 0.03;

/** Over how many metres from its mouth a side road comes down from the main road's height: **6**. */
export const SIDE_ROAD_RAMP_METRES = 6;

/** The last this many metres of a side road go under the ground: **20**. @see the header */
export const SIDE_ROAD_FADE_METRES = 20;

/** How far below the ground a side road's far end is, in metres: **0.3**. */
export const SIDE_ROAD_SINK_METRES = 0.3;

/**
 * The share of its width a side road's far end is drawn at: **0.25** — #1993.
 * It narrows to it over its last {@link SIDE_ROAD_FADE_METRES} as it sinks,
 * so it tapers into the ground rather than stopping square.
 */
export const SIDE_ROAD_END_WIDTH_SHARE = 0.25;

/**
 * A side road's width class, from its mapped `kind` and `kind_detail` — and
 * since #2660 `rail`, a level crossing's track ({@link levelCrossings}),
 * which no street is.
 */
export type WidthClass = 'highway' | 'major' | 'minor' | 'service' | 'rail' | 'track' | 'bridleway';

/**
 * How wide each class is drawn, in metres: a highway **9**, a major road the
 * main road's **7**, a minor road **5.5**, a service road or an alley **3.5**,
 * a railway's ballast bed **3.4** (#2660), and since #2695 a farm or forest
 * track **3** and a bridleway **2** — narrower than any street.
 */
export const SIDE_ROAD_WIDTHS: Readonly<Record<WidthClass, number>> = {
  highway: 9,
  major: ROAD_WIDTH_METRES,
  minor: 5.5,
  service: 3.5,
  rail: 3.4,
  track: 3,
  bridleway: 2,
};

/**
 * The `kind_detail`s of a `roads` path that are an unpaved way the world
 * draws — #2695: a `track` and a `bridleway`, which `footways.ts`
 * §`NOT_FOOTWAYS` keeps out of the footways and the streets alike.
 */
export const UNPAVED_DETAILS: readonly ('track' | 'bridleway')[] = ['track', 'bridleway'];

/** The `kind_detail` values that make a minor street a service road. */
const SERVICE_DETAILS: readonly string[] = [
  'service',
  'alley',
  'driveway',
  'parking_aisle',
  'drive-through',
  'emergency_access',
];

/** The width class of a mapped street. */
export function widthClassOf(street: Pick<StreetFeature, 'kind' | 'kindDetail'>): WidthClass {
  if (street.kind === 'highway') return 'highway';
  if (street.kind === 'major_road') return 'major';
  return SERVICE_DETAILS.includes(street.kindDetail) ? 'service' : 'minor';
}

/**
 * The most junctions one route keeps: **4 000**, in route order. A street
 * network is an imported file's; past this the route has no more cross
 * streets rather than an unbounded list.
 */
export const MAX_JUNCTIONS = 4_000;

/** One side road leaving a junction. */
export interface SideRoadArm {
  /** `+1` on the road's normal (the rider's right), `−1` the other. */
  readonly side: 1 | -1;
  /** Degrees from the road's forward direction to the arm's, 0 to 180. */
  readonly angleDegrees: number;
  readonly widthClass: WidthClass;
  /** Its centreline from the junction on the route outwards, `x0, z0, x1, z1, …`, local metres. */
  readonly line: Float32Array;
}

/** Where a side road or two meet the route — or, since #2660, where a railway crosses it. */
export interface Junction {
  /** The route distance of the junction, on the first lap. */
  readonly along: number;
  /**
   * `'street'` since #2973: no junction at all, but a stretch of a mapped
   * street off the route (`nearby-streets.ts`), carried as a side road so the
   * same mesh draws it and the same clearances keep the scenery off it.
   * `rail` is a level crossing ({@link levelCrossings}): its arms are track,
   * never a street. `unpaved` (#2695) is a mapped track or bridleway
   * ({@link mappedTracks}). `turning` (#4796) is no junction either: the
   * apron at the end of a road that turns back (`turning-place.ts`).
   */
  readonly source: 'mapped' | 'village' | 'street' | 'rail' | 'unpaved' | 'turning';
  readonly arms: readonly SideRoadArm[];
}

/**
 * One junction's side roads as triangles, in the corridor's local metres:
 * what `three-renderer.ts` §`SideRoadBelt` merges and draws in the road's own
 * material. `colours` are linear, as `terrain.ts` §`RoadCorridor.colours` are;
 * `across` is how far across its arm a vertex is, which #628's wear reads as
 * it reads the main road's.
 */
export interface SideRoadMesh {
  /**
   * ⚠️ `readonly` holds the array, not what is in it: a side street laid on
   * the ground (`SideRoad.laid`) has its heights rewritten IN PLACE every
   * frame the ground under it moves (`nearby-streets.ts` §`layOnDrawnGround`,
   * #4349), and {@link SideRoadMesh.revision} says when. Read a laid
   * street's heights in the frame they were laid for, and copy them to keep.
   */
  readonly positions: Float32Array;
  readonly colours: Float32Array;
  readonly across: Float32Array;
  readonly indices: Uint32Array;
  /**
   * #4349: how many times `positions` was rewritten in place to follow the
   * frame's ground (`nearby-streets.ts` §`layOnDrawnGround`); absent on a
   * mesh that never is. The same mesh with a new revision keeps its colours,
   * `across` and indices, so `three-renderer.ts` §`SideRoadBelt` rewrites its
   * positions alone and merges nothing again. Not `readonly`: it is raised
   * in place.
   */
  revision?: number;
}

/**
 * #4349: a side street laid on the ground the frame draws — each vertex of its
 * mesh its own `lifts` over the drawn ground under it, read again every frame
 * (`nearby-streets.ts` §`layOnDrawnGround`). `ground` is the drawn ground each
 * vertex was last laid on, `NaN` until one is drawn under it.
 *
 * #4357: a junction's arm meets the main road at the ROAD's height and comes
 * down to the ground's over its ramp ({@link standingBesideRoad}), so it takes
 * only a share of the drawn ground's height: each vertex stands at
 * `lifts + shares × ground` — `shares` 0 on the carriageway, 1 past the ramp
 * and through the fade, between across the ramp — and `lifts` holds the rest,
 * the road's part included. Absent, every share is 1: a street on the ground.
 */
export interface SideRoadLaying {
  readonly lifts: Float32Array;
  readonly shares?: Float32Array;
  readonly ground: Float64Array;
}

/** A junction in view and its mesh: what a frame carries (`SceneFrame.sideRoads`). */
export interface SideRoad {
  readonly junction: Junction;
  readonly mesh: SideRoadMesh;
  /** Each arm's centreline segments, for the clearances. Four floats a segment. */
  readonly segments: Float32Array;
  /** Each segment's half-width, one float a segment. */
  readonly halfWidths: Float32Array;
  /**
   * #3105: a side street on a mapped bridge, drawn as a deck at the road's
   * level across whatever is under it (`nearby-streets.ts` §`deckGround`);
   * `mapped-spans.ts` §`sideDeckParts` stands a parapet along each edge.
   */
  readonly deck?: true;
  /**
   * #4349: a side street on the ground — a nearby street, a way out of an
   * open-world junction — whose heights are read off the frame's ground and
   * not beside the nearest stretch of the route, which may be a pass the
   * frame does not draw. Since #4357 a junction's arms too, each vertex its
   * share of that ground ({@link SideRoadLaying.shares}). Absent on a deck
   * and the track, which keep the heights they were built at.
   */
  readonly laid?: SideRoadLaying;
}

// --- Mapped junctions ----------------------------------------------------

/**
 * The most metres of street one corridor resamples: **400 000**, in file order. A
 * decoded tile bounds vertices, not length, so a hostile tile of long segments
 * would otherwise become hundreds of millions of points; past this the rest of
 * the streets are not read, as `FOOTWAY_MAX_METRES` stops the footways.
 *
 * ⚠️ #3106: {@link mappedJunctions} and `nearby-streets.ts` count only the
 * segments near the drawn road against it (`road-grid.ts`
 * §`RoadNeighbourhood`). Counted over every street held, an open-world ride's
 * nine blocks, where they hold more street than this, spent it on blocks a
 * kilometre from the road, in the order they were read, and the blocks read
 * last, the ones ahead of the rider, were not read at all.
 */
export const STREET_MAX_METRES = 400_000;

/**
 * Whether a street can meet the route at grade: not a `highway`, and neither
 * a bridge nor a tunnel. @see the header
 */
export function meetsAtGrade(street: Pick<StreetFeature, 'kind' | 'grade'>): boolean {
  return street.kind !== 'highway' && street.grade === 'ground';
}

/**
 * How far from the drawn road a street's points can matter to a junction, in
 * metres: **72** — a point on the route is within
 * {@link JUNCTION_TOLERANCE_METRES} of it, and an arm is read
 * {@link SIDE_ROAD_METRES} and a step along the street from there, and a step
 * more. #3106: {@link mappedJunctions} resamples nothing farther off
 * (`road-grid.ts` §`roadNeighbourhood`).
 */
export const ARM_REACH_METRES =
  JUNCTION_TOLERANCE_METRES + SIDE_ROAD_METRES + 2 * SIDE_ROAD_STEP_METRES;

/**
 * A street's points every {@link SIDE_ROAD_STEP_METRES}, its own vertices kept, drawn from `budget`.
 * `overpasses.ts` resamples the streets that cross the route over or under it with it — #2661.
 *
 * #3106: with `near`, a segment off the road's neighbourhood
 * (`road-grid.ts` §`RoadNeighbourhood`) is left as its two ends and takes
 * nothing from `budget`: the bound is spent on the streets that can matter to
 * this road, never on the order a corridor's blocks were read in.
 */
export function resampled(
  line: Float32Array,
  budget: { metres: number },
  near?: RoadNeighbourhood,
): number[] {
  const out: number[] = [];
  for (let at = 0; at + 1 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    if (!Number.isFinite(ax) || !Number.isFinite(az)) return out;
    if (at === 0) out.push(ax, az);
    if (at + 3 >= line.length) break;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) return out;
    if (
      near !== undefined &&
      !near.near(Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz))
    ) {
      out.push(bx, bz);
      continue;
    }
    const length = Math.hypot(bx - ax, bz - az);
    if (length > budget.metres) {
      budget.metres = 0;
      return out;
    }
    budget.metres -= length;
    const steps = Math.max(1, Math.ceil(length / SIDE_ROAD_STEP_METRES));
    for (let step = 1; step <= steps; step += 1) {
      out.push(ax + ((bx - ax) * step) / steps, az + ((bz - az) * step) / steps);
    }
  }
  return out;
}

/** How far out an arm's heading is read, in metres: **15**, past a junction's own kerb radius. */
const HEADING_METRES = 15;

/** A candidate arm, before arms are grouped into junctions. */
interface Candidate {
  readonly along: number;
  readonly arm: SideRoadArm;
  readonly metres: number;
}

/** The road's frame at `along`: where, and its forward and normal directions. */
function roadAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
): { x: number; z: number; forwardX: number; forwardZ: number; normalX: number; normalZ: number } {
  const frame = drawnRoadFrame(profile, origin, along);
  if (frame === undefined) {
    return { x: 0, z: 0, forwardX: 0, forwardZ: 1, normalX: -1, normalZ: 0 };
  }
  // The heading is the normal turned back a quarter (`terrain.ts` §`drawnRoadFrame`).
  return {
    x: frame.x,
    z: frame.z,
    forwardX: frame.normalZ,
    forwardZ: -frame.normalX,
    normalX: frame.normalX,
    normalZ: frame.normalZ,
  };
}

/** Degrees from the road's heading `forwardX, forwardZ` to the heading `dx, dz`, 0 to 180. */
function degreesFrom(dx: number, dz: number, forwardX: number, forwardZ: number): number {
  const cosine = dx * forwardX + dz * forwardZ;
  return (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI;
}

/** Whether an arm is taken at `angleDegrees`: {@link JUNCTION_MIN_ANGLE_DEGREES} off the road. */
function atJunctionAngle(angleDegrees: number): boolean {
  return (
    angleDegrees >= JUNCTION_MIN_ANGLE_DEGREES && angleDegrees <= 180 - JUNCTION_MIN_ANGLE_DEGREES
  );
}

/**
 * How far along a street from where it leaves the route its stub is still at
 * its full width, in metres: **40**, {@link SIDE_ROAD_METRES} less
 * {@link SIDE_ROAD_FADE_METRES}.
 */
const FULL_WIDTH_METRES = SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES;

/**
 * How far off the drawn road a street must be {@link FULL_WIDTH_METRES} along
 * it to be an arm only because the road bends away from it, in metres:
 * **23.5** — #4592. `nearby-streets.ts` §`NEARBY_STREET_HANDOVER_METRES`, the
 * same constant since #4592's review: there the street's nearby piece takes
 * over from its stub, so the stub reaches it at its full width and no gap is
 * left between the two.
 */
export const BEND_ARM_REACH_METRES =
  ROAD_HALF_WIDTH_METRES +
  FULL_WIDTH_METRES * Math.sin((JUNCTION_MIN_ANGLE_DEGREES * Math.PI) / 180);

/**
 * How far along the route, the way a street points, {@link bendsAwayFrom}
 * reads the road's heading, in metres: **45**, three steps of
 * {@link HEADING_METRES}. Past it a bend is so wide that a street carried
 * straight on is not {@link BEND_ARM_REACH_METRES} off the road
 * {@link FULL_WIDTH_METRES} along it anyway.
 */
const BEND_LOOK_METRES = 3 * HEADING_METRES;

/**
 * The least angle, from the road's heading where it leaves, of an arm taken
 * by {@link bendsAwayFrom}, in degrees: **15** — #4592's review. An arm's
 * junction is found by producing its heading back to the centreline,
 * `lateral / sin(angle)` metres, which a 30° arm keeps to 16 m; at 2° it was
 * 284 m, the stub spent on a line along the road before the bend. And the
 * shallower an arm, the further its inner edge runs along the carriageway:
 * measured on a 90° bend of 10, 15 and 30 m with the street mapped 6.5 to 7 m
 * outside it, an arm at 12.4° to 12.9° was drawn 2.7 m onto the carriageway,
 * one at 13.4° and over never was. Such a street — the route's own, mapped a
 * few metres outside a tight bend — stays a fork, drawn from the verge.
 */
export const BEND_ARM_LEAST_DEGREES = 15;

/**
 * #4592: whether a street leaving the route along the unit heading `dx, dz`
 * at `along` is an arm because the ROAD bends away from it — the route's own
 * street carried straight on past where the route turns off it, on the
 * outside of the bend. Where such a street leaves the route (its last point
 * within {@link JUNCTION_TOLERANCE_METRES}) the road has turned only part of
 * its way, so against the road's heading THERE it leaves at under
 * {@link JUNCTION_MIN_ANGLE_DEGREES}, a fork; it was drawn as a street that
 * never touches the route, kept off the verge, and stood short of the road
 * with grass between them.
 *
 * It is one when all of these hold:
 *
 * - it leaves at least {@link BEND_ARM_LEAST_DEGREES} from the road's heading;
 * - the road's heading {@link HEADING_METRES}, twice or three times that
 *   along the route **the way the street points** — ahead for a street
 *   leaning forward, behind for one leaning back — is at a junction's angle
 *   from the street's. The road it points along bends away from it; a fork
 *   on a straight, even just past a bend, has the same road the way it
 *   points and is still none. ⚠️ A fork just BEFORE a bend that turns away
 *   from it is one: the road it points along does bend away;
 * - the street, `far` ({@link FULL_WIDTH_METRES} along its own points,
 *   whatever stands on them; `undefined` where it ends sooner, and then it is
 *   none, as how far it reaches cannot be read), is at least
 *   {@link BEND_ARM_REACH_METRES} off the drawn road. The route's own
 *   street, which a bend's drawn road may leave by more than the tolerance
 *   for a while, comes back to it rather than reaching that far.
 */
function bendsAwayFrom(
  dx: number,
  dz: number,
  along: number,
  far: { readonly x: number; readonly z: number } | undefined,
  profile: RouteProfile,
  origin: CorridorOrigin,
): boolean {
  if (far === undefined) return false;
  const here = roadAt(profile, origin, along);
  const across = Math.abs(dx * here.normalX + dz * here.normalZ);
  if (across < Math.sin((BEND_ARM_LEAST_DEGREES * Math.PI) / 180)) return false;
  const near = nearestOnDrawnRoad(profile, origin, far.x, far.z, BEND_ARM_REACH_METRES);
  if (near !== undefined && near.distance < BEND_ARM_REACH_METRES) return false;
  const way = dx * here.forwardX + dz * here.forwardZ >= 0 ? 1 : -1;
  for (let by = HEADING_METRES; by <= BEND_LOOK_METRES; by += HEADING_METRES) {
    const frame = drawnRoadFrame(profile, origin, along + way * by);
    if (frame === undefined) continue;
    if (atJunctionAngle(degreesFrom(dx, dz, frame.normalZ, -frame.normalX))) return true;
  }
  return false;
}

/**
 * Whether the street through `points` (`x, z` pairs), leaving the route at
 * `points[start]` in direction `step` (`+2` or `−2` floats), leaves it at an
 * angle an arm is taken at: {@link armFrom}'s own heading — from the point on
 * the route to the first point {@link HEADING_METRES} along the street — at
 * least {@link JUNCTION_MIN_ANGLE_DEGREES} from the road's, either way, or,
 * since #4592, where the road bends away from it ({@link bendsAwayFrom}).
 * #3106: `nearby-streets.ts` asks it, so a street that only forks off the
 * route, which has no stub, is not drawn as though it had one.
 *
 * #4592's re-review: with `street`, a street taken only because the road bends
 * away from it is one only where {@link armFrom}'s walk, but for water, which
 * it cannot read here, runs {@link SIDE_ROAD_MIN_METRES} — so that where a
 * house or the land's edge leaves it no stub, its nearby piece is drawn from
 * the verge, as before #4592, and not from the hand-over alone.
 */
export function leavesAtJunctionAngle(
  points: readonly number[],
  start: number,
  step: number,
  profile: RouteProfile,
  origin: CorridorOrigin,
  street?: { readonly widthClass: WidthClass; readonly corridor: WorldCorridor },
): boolean {
  const leaving = leavingOf(points, start, step, profile, origin);
  if (leaving === undefined) return false;
  const { dx, dz, along, far } = leaving;
  const there = roadAt(profile, origin, along);
  if (atJunctionAngle(degreesFrom(dx, dz, there.forwardX, there.forwardZ))) return true;
  if (!bendsAwayFrom(dx, dz, along, far, profile, origin)) return false;
  return (
    street === undefined ||
    armWalk(
      points,
      start,
      step,
      street.widthClass,
      street.corridor,
      profile,
      origin,
      along,
      undefined,
    ).metres >= SIDE_ROAD_MIN_METRES
  );
}

/**
 * #4592: how the street through `points`, leaving the route at
 * `points[start]` in direction `step`, leaves it, where it is an arm because
 * the road bends away from it ({@link bendsAwayFrom}), read on the street's
 * own points; `undefined` where it is not.
 */
function bendLeaving(
  points: readonly number[],
  start: number,
  step: number,
  profile: RouteProfile,
  origin: CorridorOrigin,
): Leaving | undefined {
  const leaving = leavingOf(points, start, step, profile, origin);
  return leaving !== undefined &&
    bendsAwayFrom(leaving.dx, leaving.dz, leaving.along, leaving.far, profile, origin)
    ? leaving
    : undefined;
}

/** How a street leaves the route. @see leavingOf */
interface Leaving {
  readonly dx: number;
  readonly dz: number;
  readonly along: number;
  readonly far: { readonly x: number; readonly z: number } | undefined;
}

/**
 * How the street through `points` leaves the route at `points[start]` in
 * direction `step`: its unit heading over {@link HEADING_METRES}, where along
 * the road it leaves, and its point {@link FULL_WIDTH_METRES} along it, if it
 * runs that far. `undefined` where the point is not on the route or the
 * street has no heading.
 */
function leavingOf(
  points: readonly number[],
  start: number,
  step: number,
  profile: RouteProfile,
  origin: CorridorOrigin,
): Leaving | undefined {
  const x0 = points[start] as number;
  const z0 = points[start + 1] as number;
  const leaves = nearestOnDrawnRoad(profile, origin, x0, z0, JUNCTION_TOLERANCE_METRES);
  if (leaves === undefined) return undefined;
  if (leavesPastATurnaround(profile, origin, x0, z0)) return undefined;
  let metres = 0;
  let px = x0;
  let pz = z0;
  let headingX = 0;
  let headingZ = 0;
  let far: { x: number; z: number } | undefined;
  for (let at = start + step; at >= 0 && at + 1 < points.length; at += step) {
    const x = points[at] as number;
    const z = points[at + 1] as number;
    metres += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
    if (headingX === 0 && headingZ === 0 && metres >= HEADING_METRES) {
      headingX = x - x0;
      headingZ = z - z0;
    }
    if (metres >= FULL_WIDTH_METRES) {
      far = { x, z };
      break;
    }
  }
  if (headingX === 0 && headingZ === 0) {
    headingX = px - x0;
    headingZ = pz - z0;
  }
  const length = Math.hypot(headingX, headingZ);
  if (!(length > 0)) return undefined;
  return { dx: headingX / length, dz: headingZ / length, along: leaves.along, far };
}

/**
 * How far from the tip of a turnaround's fold a street's last point on the
 * route can be, in metres: **12** — {@link JUNCTION_TOLERANCE_METRES} off the
 * drawn road, and half a road more for where on the fold's end it is nearest.
 */
const PAST_TURNAROUND_REACH_METRES = JUNCTION_TOLERANCE_METRES + ROAD_HALF_WIDTH_METRES + 0.5;

/**
 * #4796: whether a street's point on the route, `(x, z)`, is past the END of
 * the road at a turnaround (`turnarounds.ts` §`pastATurnaround`): the route's
 * own street carried on where the route turns back, or a street met just
 * beyond where the rider turned. It is no junction's arm. A point nearer
 * another pass of the route beyond the turn is a junction with THAT road.
 *
 * ⚠️ **What it was.** The point is nearest the road at its fold, where the
 * drawn road's heading swings through half a turn in a few metres. Read
 * against that heading the same street was an arm at 84° to 144° where its
 * line lay a metre one side of the fold — a stub across the end of the road,
 * give-way line and all — and a fork where it lay two metres the other side:
 * no stub, and its nearby piece kept the verge's clearance off the road, so
 * it began 7.5 m past the road's end with bare ground between (measured on
 * `route-fixtures-testing.ts` §`reversalRoute(172)` with the street 4 m left
 * to 4 m right of the way out; the owner's tablet showed the second,
 * 2026-12-24). Now neither: `turning-place.ts` ends the road, and
 * `nearby-streets.ts` §`fromATurningPlace` draws the street from under its apron.
 */
function leavesPastATurnaround(
  profile: RouteProfile,
  origin: CorridorOrigin,
  x: number,
  z: number,
): boolean {
  const turn = pastATurnaround(roadEndTurns(profile, origin), x, z, PAST_TURNAROUND_REACH_METRES);
  return (
    turn !== undefined &&
    distanceToRoadBeyond(turn, x, z) >= Math.hypot(x - turn.tipX, z - turn.tipZ)
  );
}

/** Whether a point is on another stretch of the route than the one at `along`. */
function onOtherStretch(
  near: NearestOnRoad | undefined,
  along: number,
  profile: RouteProfile,
): boolean {
  if (near === undefined) return false;
  const gap = Math.abs(near.along - along);
  const wrapped = profile.loop ? Math.min(gap, profile.totalDistance - gap) : gap;
  return wrapped > SIDE_ROAD_METRES;
}

/** Where {@link armWalk} stopped, and what it walked. */
interface ArmWalk {
  readonly outward: readonly number[];
  readonly metres: number;
  readonly endX: number;
  readonly endZ: number;
  /** The heading to the first point {@link HEADING_METRES} out, `0, 0` where it stopped sooner. */
  readonly headingX: number;
  readonly headingZ: number;
}

/**
 * An arm's walk out along the street from `points[start]` in direction
 * `step`: until it is back onto the route, onto another stretch of it, off the
 * land that was read, into water (`ways`, where given), at a service road's
 * house, or {@link SIDE_ROAD_METRES} and a step out. #4592's review: shared by
 * {@link armFrom} and {@link leavesAtJunctionAngle}, so that the street
 * `nearby-streets.ts` hands over from a stub is one an arm was built for.
 */
function armWalk(
  points: readonly number[],
  start: number,
  step: number,
  widthClass: WidthClass,
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  leavesAlong: number,
  ways: Waterways | undefined,
): ArmWalk {
  const x0 = points[start] as number;
  const z0 = points[start + 1] as number;
  // #3089: a service road stops short of a mapped house, as its nearby piece
  // does (`nearby-streets.ts`): a driveway ends at the house it serves, and
  // `footprint-buildings.ts` rule 3b, which reads no stub, keeps that house.
  const houses =
    widthClass === 'service' && corridor.buildings.length > 0
      ? footprintGridOf(corridor.buildings)
      : undefined;
  const clearOfHouses = SIDE_ROAD_WIDTHS.service / 2 + SERVICE_FOOTPRINT_MARGIN_METRES;
  const outward: number[] = [];
  let metres = 0;
  let px = x0;
  let pz = z0;
  let headingX = 0;
  let headingZ = 0;
  for (let at = start + step; at >= 0 && at + 1 < points.length; at += step) {
    const x = points[at] as number;
    const z = points[at + 1] as number;
    if (!corridor.covered(x, z)) break;
    const near = nearestOnDrawnRoad(profile, origin, x, z, SIDE_ROAD_METRES + 20);
    // Back onto the route, onto another stretch of it, or into water: the arm ends.
    if (near !== undefined && near.distance <= JUNCTION_TOLERANCE_METRES) break;
    if (near !== undefined && near.distance < 15 && onOtherStretch(near, leavesAlong, profile)) {
      break;
    }
    if (
      near !== undefined &&
      ways !== undefined &&
      inWater(ways, profile, near.along, near.lateral)
    ) {
      break;
    }
    if (houses?.near(x, z, clearOfHouses) === true) break;
    metres += Math.hypot(x - px, z - pz);
    outward.push(x, z);
    px = x;
    pz = z;
    if (headingX === 0 && headingZ === 0 && metres >= HEADING_METRES) {
      headingX = x - x0;
      headingZ = z - z0;
    }
    if (metres >= SIDE_ROAD_METRES + SIDE_ROAD_STEP_METRES) break;
  }
  return { outward, metres, endX: px, endZ: pz, headingX, headingZ };
}

/**
 * The arm leaving the route at `points[start]`, along the street in
 * direction `step` (`+2` or `−2` floats), or `undefined` where it is no arm.
 *
 * Its heading is the street's own, from the last point on the route to the
 * point {@link HEADING_METRES} past it; its junction is where that heading,
 * produced back, meets the drawn road's centreline — not the last point on
 * the route, which a street leaving at 60° passes 4 m further on.
 */
function armFrom(
  points: readonly number[],
  start: number,
  step: number,
  widthClass: WidthClass,
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): Candidate | undefined {
  const x0 = points[start] as number;
  const z0 = points[start + 1] as number;
  const leaves = nearestOnDrawnRoad(profile, origin, x0, z0, JUNCTION_TOLERANCE_METRES);
  if (leaves === undefined) return undefined;
  // #4796: past the end of the road at a turnaround, a street is no arm.
  if (leavesPastATurnaround(profile, origin, x0, z0)) return undefined;
  const walk = armWalk(
    points,
    start,
    step,
    widthClass,
    corridor,
    profile,
    origin,
    leaves.along,
    waterways(profile, seed, land),
  );
  const { outward, metres } = walk;
  let { headingX, headingZ } = walk;
  if (metres < SIDE_ROAD_MIN_METRES) return undefined;
  if (headingX === 0 && headingZ === 0) {
    headingX = walk.endX - x0;
    headingZ = walk.endZ - z0;
  }
  const length = Math.hypot(headingX, headingZ);
  if (!(length > 0)) return undefined;
  let dx = headingX / length;
  let dz = headingZ / length;
  const there = roadAt(profile, origin, leaves.along);
  let angleDegrees = degreesFrom(dx, dz, there.forwardX, there.forwardZ);
  if (!atJunctionAngle(angleDegrees)) {
    // #4592: an arm only because the road bends away from it is taken on the
    // street's own points (`leavesAtJunctionAngle`'s reading), not on where
    // this walk stopped at a house, water or the land read; and it is BUILT
    // on the heading that rule passed, so its 15° floor bounds the junction
    // produced back below (#4592's re-review: a kinked driveway's walk,
    // stopped 10 to 14 m out, gave 6.7° and a junction 69 m before the bend).
    //
    // Never a railway's (#4592's third review): a line 5 to 6.5 m beside the
    // road that never crosses it was made a level crossing, signs and all,
    // where the road bent away. A track or a bridleway is a way that joins
    // the road, and is taken as a street is.
    if (widthClass === 'rail') return undefined;
    const bend = bendLeaving(points, start, step, profile, origin);
    if (bend === undefined) return undefined;
    dx = bend.dx;
    dz = bend.dz;
    angleDegrees = degreesFrom(dx, dz, there.forwardX, there.forwardZ);
  }
  // Back along the heading to the centreline: `lateral` falls by `rate` a metre.
  const rate = dx * there.normalX + dz * there.normalZ;
  const back = leaves.lateral / rate;
  const meets = nearestOnDrawnRoad(
    profile,
    origin,
    x0 - dx * back,
    z0 - dz * back,
    JUNCTION_TOLERANCE_METRES + Math.abs(back),
  );
  const along = meets?.along ?? leaves.along;
  const road = roadAt(profile, origin, along);
  const side = rate >= 0 ? 1 : -1;
  return {
    along,
    metres,
    arm: {
      side,
      angleDegrees,
      widthClass,
      line: Float32Array.from([road.x, road.z, x0, z0, ...outward]),
    },
  };
}

/** Candidates within {@link JUNCTION_MERGE_METRES} of the first, as junctions, in route order. */
function grouped(candidates: Candidate[], source: 'mapped' | 'rail' | 'unpaved'): Junction[] {
  candidates.sort((a, b) => a.along - b.along);
  const junctions: Junction[] = [];
  let group: Candidate[] = [];
  const close = (): void => {
    if (group.length === 0) return;
    const kept: Candidate[] = [];
    for (const candidate of [...group].sort((a, b) => b.metres - a.metres)) {
      const twin = kept.some(
        (other) =>
          other.arm.side === candidate.arm.side &&
          Math.abs(other.arm.angleDegrees - candidate.arm.angleDegrees) < ARM_SAME_DEGREES,
      );
      if (!twin) kept.push(candidate);
    }
    kept.sort((a, b) => a.arm.side - b.arm.side || a.arm.angleDegrees - b.arm.angleDegrees);
    const along = kept.reduce((sum, candidate) => sum + candidate.along, 0) / kept.length;
    junctions.push({ along, source, arms: kept.map((candidate) => candidate.arm) });
    group = [];
  };
  for (const candidate of candidates) {
    if (
      group.length > 0 &&
      candidate.along - (group[0] as Candidate).along > JUNCTION_MERGE_METRES
    ) {
      close();
    }
    if (junctions.length >= MAX_JUNCTIONS) break;
    group.push(candidate);
  }
  if (junctions.length < MAX_JUNCTIONS) close();
  return junctions;
}

/** One corridor's junctions, kept with the profile they were found against. */
const junctionsFound = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; land: LandClassMask; junctions: readonly Junction[] }
>();

/**
 * Every junction where a mapped street meets the route, in route order — #1565.
 * Built once per corridor, the same array after. @see the header
 */
export function mappedJunctions(
  ...asked: Parameters<typeof mappedJunctionsSteps>
): readonly Junction[] {
  return finished(mappedJunctionsSteps(...asked));
}

/** {@link mappedJunctions}, put down between streets, and kept for it once found — #4408. */
export function* mappedJunctionsSteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  /**
   * #2658: the ride's mask, built from `corridor`, so an arm stops at the
   * map's lakes as at the invented ones. Absent is the world with no mask.
   */
  land: LandClassMask = NO_LAND_CLASS,
): Steps<readonly Junction[]> {
  const cached = junctionsFound.get(corridor);
  if (cached?.profile === profile && cached.land === land) return cached.junctions;
  const candidates: Candidate[] = [];
  const budget = { metres: STREET_MAX_METRES };
  // #3106: only what an arm can be made of is resampled, and counted.
  const near = roadNeighbourhood(profile, origin, ARM_REACH_METRES);
  for (const street of corridor.streets) {
    if (!meetsAtGrade(street)) continue;
    yield undefined;
    const points = resampled(street.line, budget, near);
    armsLeaving(points, widthClassOf(street), corridor, profile, origin, seed, land, candidates, {
      line: street.line,
    });
  }
  const junctions = grouped(candidates, 'mapped');
  junctionsFound.set(corridor, { profile, land, junctions });
  return junctions;
}

/**
 * How much of a corridor's streets one frame reads for its junctions, in
 * units — a point resampled is one, a vertex passed over a sixteenth
 * (`nearby-streets.ts` §`StreetWork`): **1 000**. *#3107's choice*, as
 * `nearby-streets.ts` §`NEARBY_STREET_SLICE_UNITS`.
 */
export const JUNCTION_SLICE_UNITS = 1_000;

/**
 * How far ahead of the rider two views must be the same road for the
 * junctions of one to stand for the other's, in metres: **60** — inside the
 * 100 m before a junction at which a choice is final, so a choice, which
 * changes the road only past its junction, leaves it the same road here.
 */
const SAME_ROAD_AHEAD_METRES = 60;

/** Where a view is on the ride, and the rider on it. @see JunctionScan.junctions */
export interface JunctionScanAt {
  /** The ride distance of the view's distance zero (`scenery-anchor.ts`); 0 where the view is the whole ride. */
  readonly rideOrigin: number;
  /** The rider's distance on the view. */
  readonly riderMetres: number;
}

/** Whether two junctions are the same one: where they are, and the arms that leave them. */
function sameJunction(a: Junction, b: Junction): boolean {
  if (Math.abs(a.along - b.along) > 0.05 || a.arms.length !== b.arms.length) return false;
  return a.arms.every((arm, index) => {
    const other = b.arms[index] as SideRoadArm;
    if (arm.side !== other.side || arm.widthClass !== other.widthClass) return false;
    if (arm.line.length !== other.line.length) return false;
    for (let at = 0; at < arm.line.length; at += 1) {
      if (Math.abs((arm.line[at] as number) - (other.line[at] as number)) > 0.05) return false;
    }
    return true;
  });
}

/**
 * **One ride's mapped junctions, read a slice a frame** — #3107, as
 * `nearby-streets.ts` §`NearbyStreetScan` reads its nearby streets, and for
 * its reason: {@link mappedJunctions} reads every street of the corridor
 * against the road in one call, and an open-world ride's road and corridor
 * are replaced as it goes.
 *
 * At most {@link JUNCTION_SLICE_UNITS} a call. Until a reading is whole it
 * hands on the junctions of **the last whole one, carried onto the new
 * view**: each at the same place on the ride, which is its distance on the
 * old view moved by how far the view's start moved. That holds while the two
 * views are the same road ahead of the rider ({@link SAME_ROAD_AHEAD_METRES})
 * — a junction choice, an extension, a trim behind. Where they are not (a
 * U-turn, which changes the road under the rider at once), there are none to
 * carry, and the junctions' stubs are back when the reading is whole, a few
 * frames on. The first reading of a ride is read whole.
 *
 * ⚠️ **A junction found again is the same object**, so the side road built
 * on it (`sideRoadOf`) and the mesh the renderer holds are kept.
 */
export class JunctionScan {
  #whole:
    | {
        readonly corridor: WorldCorridor;
        readonly profile: RouteProfile;
        readonly land: LandClassMask;
        readonly junctions: readonly Junction[];
        readonly rideOrigin: number;
      }
    | undefined;
  #reading:
    | {
        readonly corridor: WorldCorridor;
        readonly profile: RouteProfile;
        readonly land: LandClassMask;
        readonly near: RoadNeighbourhood;
        readonly budget: { metres: number };
        readonly candidates: Candidate[];
        /** What is handed on until the reading is whole. */
        readonly meanwhile: readonly Junction[];
        next: number;
      }
    | undefined;
  /** The units the last call read: at most a slice, but for a ride's first reading. */
  lastUnits = 0;

  /** The ride's junctions on `profile`: the reading of it once whole, and the last whole one's, carried over, until then. */
  junctions(
    corridor: WorldCorridor,
    profile: RouteProfile,
    origin: CorridorOrigin,
    seed: number,
    land: LandClassMask,
    at: JunctionScanAt,
  ): readonly Junction[] {
    this.lastUnits = 0;
    const whole = this.#whole;
    if (whole?.corridor === corridor && whole.profile === profile && whole.land === land) {
      return whole.junctions;
    }
    let reading = this.#reading;
    if (reading?.corridor !== corridor || reading.profile !== profile || reading.land !== land) {
      reading = {
        corridor,
        profile,
        land,
        near: roadNeighbourhood(profile, origin, ARM_REACH_METRES),
        budget: { metres: STREET_MAX_METRES },
        candidates: [],
        meanwhile: whole === undefined ? [] : carriedOnto(whole, profile, origin, at),
        next: 0,
      };
      this.#reading = reading;
    }
    const most = whole === undefined ? Number.POSITIVE_INFINITY : JUNCTION_SLICE_UNITS;
    const streets = corridor.streets;
    let units = 0;
    while (reading.next < streets.length && units < most) {
      const street = streets[reading.next] as StreetFeature;
      reading.next += 1;
      if (!meetsAtGrade(street)) continue;
      const points = resampled(street.line, reading.budget, reading.near);
      const vertices = street.line.length / 2;
      units += Math.max(0, points.length / 2 - vertices) + vertices / 16;
      armsLeaving(
        points,
        widthClassOf(street),
        corridor,
        profile,
        origin,
        seed,
        land,
        reading.candidates,
        { line: street.line },
      );
    }
    this.lastUnits = units;
    if (reading.next < streets.length) return reading.meanwhile;
    // Whole. A junction that is one handed on meanwhile is that object still.
    const { meanwhile } = reading;
    const junctions = grouped(reading.candidates, 'mapped').map(
      (junction) => meanwhile.find((known) => sameJunction(known, junction)) ?? junction,
    );
    this.#whole = { corridor, profile, land, junctions, rideOrigin: at.rideOrigin };
    this.#reading = undefined;
    junctionsFound.set(corridor, { profile, land, junctions });
    return junctions;
  }
}

/**
 * The junctions of `whole` as they stand on `profile`: each moved by how far
 * the view's start moved on the ride, and none where the two views are not
 * the same road ahead of the rider. @see JunctionScan
 */
function carriedOnto(
  whole: {
    readonly profile: RouteProfile;
    readonly junctions: readonly Junction[];
    readonly rideOrigin: number;
  },
  profile: RouteProfile,
  origin: CorridorOrigin,
  at: JunctionScanAt,
): readonly Junction[] {
  const shift = whole.rideOrigin - at.rideOrigin;
  const ahead = at.riderMetres + SAME_ROAD_AHEAD_METRES;
  const total: number = profile.totalDistance;
  const before: number = whole.profile.totalDistance;
  if (!(ahead >= 0 && ahead <= total && ahead - shift >= 0 && ahead - shift <= before)) return [];
  const here = drawnRoadFrame(profile, origin, ahead);
  const there = drawnRoadFrame(whole.profile, origin, ahead - shift);
  if (here === undefined || there === undefined) return [];
  if (Math.hypot(here.x - there.x, here.z - there.z) > 1) return [];
  const carried: Junction[] = [];
  for (const junction of whole.junctions) {
    const along = junction.along + shift;
    if (along < 0 || along > total) continue;
    carried.push(shift === 0 ? junction : { ...junction, along });
  }
  return carried;
}

/** What {@link armsLeaving} is told of a line besides its points. */
interface LineEnds {
  /** Whether its start, or its end, goes on as another line off the ground. */
  readonly start?: boolean;
  readonly end?: boolean;
  /**
   * #4821: the line's own vertices, where it may pass under the ridden road's
   * bridge. Absent for a railway: {@link levelCrossings} reads
   * {@link routeBridges} for itself.
   */
  readonly line?: ArrayLike<number>;
}

/** Neither end of a line goes on off the ground. */
const UNCAPPED: LineEnds = {};

/**
 * Every arm leaving the route along one resampled line, into `candidates`:
 * wherever an on point is followed by an off one, either way along it.
 * `capped` names an end where the line goes on as another off the ground —
 * #3270: the run of on points that reaches it is no junction, because the
 * line crosses the road on a bridge or under it from there. What that gives
 * up (#3454): a line at grade that starts at such an end within
 * `JUNCTION_TOLERANCE_METRES` of the road and crosses the road at grade
 * without leaving that band — a bridge ending at the road's edge with the
 * track crossing the road straight after it — loses its crossing. No real
 * railway is built that way that this repository knows of.
 * With `capped.line`, a run that passes under the ridden road's own bridge is
 * no junction either — #4821 (`street-grades.ts` §`clearRunsUnderRiddenBridge`).
 * @see the header
 */
function armsLeaving(
  points: readonly number[],
  widthClass: WidthClass,
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  candidates: Candidate[],
  capped: LineEnds = UNCAPPED,
): void {
  const count = points.length / 2;
  if (count < 2) return;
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
  if (capped.line !== undefined) {
    clearRunsUnderRiddenBridge(
      corridor,
      profile,
      origin,
      capped.line,
      points,
      on,
      JUNCTION_TOLERANCE_METRES,
    );
  }
  // The runs of on points from each end: every point before `head`, and every point after `tail`.
  let head = 0;
  while (head < count && on[head] === 1) head += 1;
  let tail = count - 1;
  while (tail >= 0 && on[tail] === 1) tail -= 1;
  for (let index = 0; index < count; index += 1) {
    if (on[index] !== 1) continue;
    for (const direction of [1, -1] as const) {
      const next = index + direction;
      if (next < 0 || next >= count || on[next] === 1) continue;
      if (direction === 1 && capped.start === true && index < head) continue;
      if (direction === -1 && capped.end === true && index > tail) continue;
      const arm = armFrom(
        points,
        index * 2,
        direction * 2,
        widthClass,
        corridor,
        profile,
        origin,
        seed,
        land,
      );
      if (arm !== undefined) candidates.push(arm);
    }
  }
}

// --- Level crossings ------------------------------------------------------

/**
 * The most metres of railway one corridor resamples: **100 000**, in file
 * order — {@link STREET_MAX_METRES}' reason, for the railway lines.
 */
export const RAIL_MAX_METRES = 100_000;

/**
 * How close two railway lines' ends must be to be one track, in metres:
 * **2** — `rail-track.ts` joins a bridge to the line it carries by it, and
 * {@link levelCrossings} reads by it where a line at grade goes on off the
 * ground (#3270).
 */
export const RAIL_ENDS_MEET_METRES = 2;

/** One corridor's level crossings, kept with the profile they were found against. */
const crossingsFound = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; land: LandClassMask; junctions: readonly Junction[] }
>();

/**
 * Every level crossing on the route — #2660: where a mapped railway
 * (`WorldCorridor.rails`, `@onyourleft/map-features` §`RAIL_KIND_DETAILS`)
 * crosses the route **at grade**, found exactly as a mapped junction is (the
 * same tolerance, angle filter, merge and stops), each arm a stretch of track
 * of width class `rail` and the junction's `source` `rail`. A railway on a
 * bridge or in a tunnel crosses over or under the route and is none, and so
 * since #4593 is one at grade that crosses where the route is on its own
 * mapped bridge ({@link routeBridges}): it passes under the road. Kept
 * apart from {@link mappedJunctions}, so a crossing never merges into a
 * street's junction beside it and a street's consumers — a pavement's mouth,
 * the footways' breaks — never read a track as a street.
 *
 * ⚠️ **Since #3253 a frame's railway is `rail-track.ts`'**: the track along
 * every mapped line in view, the crossing's surface and its signs with it,
 * still in the side roads' one mesh. `scene.ts` no longer hands these
 * junctions to {@link sideRoadsAt}; `rail-track.ts` reads them for where a
 * crossing is and which way its track runs. {@link sideRoadsAt} still draws
 * one it IS handed as #2660 did — ballast, two rails on it, and the rails
 * carried across the carriageway ({@link armMesh}) — which no ride now does.
 * Built once per corridor, the same array after.
 */
export function levelCrossings(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask = NO_LAND_CLASS,
): readonly Junction[] {
  const cached = crossingsFound.get(corridor);
  if (cached?.profile === profile && cached.land === land) return cached.junctions;
  const candidates: Candidate[] = [];
  const budget = { metres: RAIL_MAX_METRES };
  // #3270: the ends of every line on a bridge or in a tunnel, in cells of RAIL_ENDS_MEET_METRES.
  // A real map cuts a line where its tags change, so a bridge a little longer than the road is
  // wide leaves a line at grade ending within a junction's reach of the road: no crossing.
  const offGround = new Map<string, [number, number][]>();
  const cell = (x: number, z: number): string =>
    `${String(Math.floor(x / RAIL_ENDS_MEET_METRES))},${String(Math.floor(z / RAIL_ENDS_MEET_METRES))}`;
  for (const rail of corridor.rails ?? []) {
    if (rail.grade === 'ground' || rail.line.length < 4) continue;
    for (const at of [0, rail.line.length - 2]) {
      const x = rail.line[at] as number;
      const z = rail.line[at + 1] as number;
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      const key = cell(x, z);
      const here = offGround.get(key);
      if (here === undefined) offGround.set(key, [[x, z]]);
      else here.push([x, z]);
    }
  }
  const goesOffGround = (x: number, z: number): boolean => {
    if (offGround.size === 0 || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const cx = Math.floor(x / RAIL_ENDS_MEET_METRES);
    const cz = Math.floor(z / RAIL_ENDS_MEET_METRES);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const ends = offGround.get(`${String(cx + dx)},${String(cz + dz)}`);
        if (ends?.some(([ex, ez]) => Math.hypot(ex - x, ez - z) <= RAIL_ENDS_MEET_METRES)) {
          return true;
        }
      }
    }
    return false;
  };
  for (const rail of corridor.rails ?? []) {
    if (rail.grade !== 'ground') continue;
    const points = resampled(rail.line, budget);
    const last = rail.line.length - 2;
    const ex = rail.line[last] as number;
    const ez = rail.line[last + 1] as number;
    // The end is the line's own only where the resampling reached it.
    const reached =
      points.length >= 4 &&
      Math.hypot(
        (points[points.length - 2] as number) - ex,
        (points[points.length - 1] as number) - ez,
      ) < 0.01;
    armsLeaving(points, 'rail', corridor, profile, origin, seed, land, candidates, {
      start: goesOffGround(rail.line[0] as number, rail.line[1] as number),
      end: reached && goesOffGround(ex, ez),
    });
  }
  // #4593: a line at grade under the route's own mapped bridge passes under the road.
  const bridges = routeBridges(corridor, profile, origin);
  const junctions = grouped(candidates, 'rail').filter(
    (junction) => !onRouteBridge(bridges, junction.along),
  );
  crossingsFound.set(corridor, { profile, land, junctions });
  return junctions;
}

/** One corridor's stretches of route on a mapped bridge, kept with the profile they were found against. */
const routeBridgesFound = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; spans: readonly (readonly [number, number])[] }
>();

/**
 * How far along the route a nearer street at grade must run beside a step of
 * a bridge for that step not to carry the route, in metres: **0.25** — more
 * than where the street at grade and the bridge meet end to end. So a bridge
 * step shorter than this along the route is never dropped; it can only add
 * that much to a stretch, at a bridge's end or a loop's start line.
 */
export const ROUTE_BRIDGE_OVERLAP_METRES = 0.25;

/**
 * Every step of `street` that runs WITH the route — within
 * {@link JUNCTION_TOLERANCE_METRES} of the drawn road on some pass of it and
 * within {@link JUNCTION_MIN_ANGLE_DEGREES} of its heading there, either way —
 * handed to `visit` as that pass at the step's far point, every pass of its
 * near point, and the step's length.
 */
function stepsWithTheRoute(
  street: StreetFeature,
  profile: RouteProfile,
  origin: CorridorOrigin,
  budget: { metres: number },
  near: RoadNeighbourhood,
  visit: (pass: NearestOnRoad, before: readonly NearestOnRoad[], length: number) => void,
): void {
  const along = Math.cos((JUNCTION_MIN_ANGLE_DEGREES * Math.PI) / 180);
  const points = resampled(street.line, budget, near);
  let last: readonly NearestOnRoad[] = [];
  for (let index = 0; index * 2 + 1 < points.length; index += 1) {
    const x = points[index * 2] as number;
    const z = points[index * 2 + 1] as number;
    const passes = passesOnDrawnRoad(profile, origin, x, z, JUNCTION_TOLERANCE_METRES);
    if (passes.length > 0 && last.length > 0) {
      const dx = x - (points[index * 2 - 2] as number);
      const dz = z - (points[index * 2 - 1] as number);
      const length = Math.hypot(dx, dz);
      for (const pass of passes) {
        const road = roadAt(profile, origin, pass.along);
        if (length > 0 && Math.abs(dx * road.forwardX + dz * road.forwardZ) / length >= along) {
          visit(pass, last, length);
        }
      }
    }
    last = passes;
  }
}

/**
 * Where the route itself is on a mapped bridge — #4593: the stretches, as
 * `[from, to]` route distances on the first lap in route order, along which a
 * street mapped on a bridge (`StreetFeature.grade`, the tile's `is_bridge`)
 * carries the route: it runs with the route ({@link stepsWithTheRoute}, read
 * at {@link JUNCTION_TOLERANCE_METRES} as a junction's street is, so a bridge
 * mapped a lane off the drawn road, or a one-way bridge each side of it, is
 * found), and no street at grade running with the route alongside it — over
 * more than {@link ROUTE_BRIDGE_OVERLAP_METRES} of the same stretch — is
 * nearer the drawn road than it is. A bridge that crosses the route is an overpass
 * (`overpasses.ts`) and is none; and a viaduct carried along beside the
 * route's own street at grade is not the route's, the street at grade being
 * nearer. A railway at grade that crosses the route along one passes under
 * the road: {@link levelCrossings} reads no crossing there, and
 * `rail-track.ts` lays nothing of the track on the road.
 *
 * ⚠️ **Every pass, and only its own stretch**: each point is read on every
 * pass of the road within reach (`road-grid.ts` §`passesOnDrawnRoad`), so an
 * out-and-back's bridge is a bridge both ways; and two neighbouring points
 * are one stretch only where their route distances are no farther apart than
 * the step between them and the tolerance — so a point read on the way out
 * and the next on the way back never mark everything ridden between. On a
 * loop a pair astride the start line is two stretches, to the line's end and
 * from its start. The route's own heights are never read or changed. Built
 * once per corridor, the same array after.
 *
 * ⚠️ **`street-grades.ts` §`gradeBeside` asks the same question by other
 * distances**, 4 m and not 8, for the walls a rider sees beside them; its
 * header says why the two differ and must not be made one (#4832).
 */
export function routeBridges(
  ...asked: Parameters<typeof routeBridgesSteps>
): readonly (readonly [number, number])[] {
  return finished(routeBridgesSteps(...asked));
}

/** {@link routeBridges}, put down between streets, and kept for it once found — #4408. */
export function* routeBridgesSteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): Steps<readonly (readonly [number, number])[]> {
  const cached = routeBridgesFound.get(corridor);
  if (cached?.profile === profile) return cached.spans;
  const found: [number, number][] = [];
  const reach = JUNCTION_TOLERANCE_METRES;
  const total: number = profile.totalDistance;
  if (corridor.streets.some((street) => street.grade === 'bridge')) {
    const near = roadNeighbourhood(profile, origin, reach + SIDE_ROAD_STEP_METRES);
    // Each step of a street at grade running with the route: its stretch of the route and how far
    // off the drawn road it is, filed by the cells of the route it covers.
    const cell = (along: number): number => Math.floor(along / SIDE_ROAD_STEP_METRES);
    // A step's stretch of the route: one, or on a loop two where it is astride the start line, or
    // none where its two points are on different passes.
    const stretchesOf = (
      pass: NearestOnRoad,
      before: NearestOnRoad,
      length: number,
    ): readonly (readonly [number, number])[] => {
      const lo = Math.min(pass.along, before.along);
      const hi = Math.max(pass.along, before.along);
      if (hi - lo <= length + reach) return [[lo, hi]];
      if (profile.loop && total - (hi - lo) <= length + reach) {
        return [
          [hi, total],
          [0, lo],
        ];
      }
      return [];
    };
    const atGrade = new Map<number, (readonly [number, number, number])[]>();
    const groundBudget = { metres: STREET_MAX_METRES };
    for (const street of corridor.streets) {
      if (street.grade !== 'ground') continue;
      yield undefined;
      stepsWithTheRoute(street, profile, origin, groundBudget, near, (pass, last, length) => {
        for (const before of last) {
          for (const [lo, hi] of stretchesOf(pass, before, length)) {
            const step = [lo, hi, (pass.distance + before.distance) / 2] as const;
            for (let key = cell(lo); key <= cell(hi); key += 1) {
              const filed = atGrade.get(key);
              if (filed === undefined) atGrade.set(key, [step]);
              else filed.push(step);
            }
          }
        }
      });
    }
    // A step of a street at grade nearer the drawn road along more than ROUTE_BRIDGE_OVERLAP_METRES
    // of this stretch. A street that only meets the bridge end to end overlaps it by nothing.
    const nearerAtGrade = (lo: number, hi: number, distance: number): boolean => {
      for (let key = cell(lo); key <= cell(hi); key += 1) {
        for (const [from, to, off] of atGrade.get(key) ?? []) {
          if (
            off < distance &&
            Math.min(hi, to) - Math.max(lo, from) > ROUTE_BRIDGE_OVERLAP_METRES
          ) {
            return true;
          }
        }
      }
      return false;
    };
    const budget = { metres: STREET_MAX_METRES };
    for (const street of corridor.streets) {
      if (street.grade !== 'bridge') continue;
      yield undefined;
      stepsWithTheRoute(street, profile, origin, budget, near, (pass, last, length) => {
        for (const before of last) {
          // A step split at a loop's start line is one step: where a street at grade is nearer
          // along either half, both go, so no sliver of it is left on the other side of the line.
          const stretches = stretchesOf(pass, before, length);
          const distance = (pass.distance + before.distance) / 2;
          if (!stretches.some(([lo, hi]) => nearerAtGrade(lo, hi, distance))) {
            for (const [lo, hi] of stretches) found.push([lo, hi]);
          }
        }
      });
    }
  }
  found.sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  for (const span of found) {
    const previous = spans[spans.length - 1];
    if (previous !== undefined && span[0] <= previous[1]) {
      previous[1] = Math.max(previous[1], span[1]);
    } else {
      spans.push([span[0], span[1]]);
    }
  }
  routeBridgesFound.set(corridor, { profile, spans });
  return spans;
}

/** Whether `along` is on one of {@link routeBridges}' stretches. */
export function onRouteBridge(
  spans: readonly (readonly [number, number])[],
  along: number,
): boolean {
  return spans.some(([from, to]) => along >= from && along <= to);
}

/** One corridor's unpaved ways' junctions, kept with the profile they were found against. */
const tracksFound = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; land: LandClassMask; junctions: readonly Junction[] }
>();

/**
 * Every junction where a mapped unpaved way leaves the route — #2695: a
 * `roads` path whose `kind_detail` is in {@link UNPAVED_DETAILS}, found as a
 * mapped junction is, each arm of width class `track` or `bridleway`. A
 * path carries no grade, so the archive's tracks are all read as at grade.
 * Drawn by {@link sideRoadsAt} with the side roads, in their one mesh and
 * under their frame bound. Built once per corridor, the same array after.
 */
export function mappedTracks(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask = NO_LAND_CLASS,
): readonly Junction[] {
  const cached = tracksFound.get(corridor);
  if (cached?.profile === profile && cached.land === land) return cached.junctions;
  const candidates: Candidate[] = [];
  const budget = { metres: STREET_MAX_METRES };
  for (const path of corridor.paths) {
    const detail = UNPAVED_DETAILS.find((unpaved) => unpaved === path.kindDetail);
    if (detail === undefined) continue;
    const points = resampled(path.line, budget);
    armsLeaving(points, detail, corridor, profile, origin, seed, land, candidates, {
      line: path.line,
    });
  }
  const junctions = grouped(candidates, 'unpaved');
  tracksFound.set(corridor, { profile, land, junctions });
  return junctions;
}

/** The mapped junctions and the level crossings, as one list, kept per pair. */
const bothFound = new WeakMap<
  readonly Junction[],
  WeakMap<readonly Junction[], readonly Junction[]>
>();

/**
 * Two lists of junctions as the one list {@link sideRoadsAt} reads — #2660's
 * {@link mappedJunctions} and {@link levelCrossings}, and since #2695 that
 * pair and {@link mappedTracks}. The same array for the same two, so a frame
 * allocates nothing; either alone where the other is empty.
 */
export function joinedJunctions(
  junctions: readonly Junction[],
  crossings: readonly Junction[],
): readonly Junction[] {
  if (crossings.length === 0) return junctions;
  if (junctions.length === 0) return crossings;
  let byCrossings = bothFound.get(junctions);
  if (byCrossings === undefined) {
    byCrossings = new WeakMap();
    bothFound.set(junctions, byCrossings);
  }
  let both = byCrossings.get(crossings);
  if (both === undefined) {
    both = [...junctions, ...crossings];
    byCrossings.set(crossings, both);
  }
  return both;
}

// --- A village's crossroads -----------------------------------------------

/**
 * A procedural village's crossroads — #1565: at its centre, one arm each
 * side, square to the road, a minor road's width, {@link SIDE_ROAD_METRES}
 * and the main road's half-width long.
 */
export function villageJunction(
  profile: RouteProfile,
  origin: CorridorOrigin,
  site: Site,
): Junction {
  const along: number = distanceOnRoute(profile, site.centre);
  const road = roadAt(profile, origin, along);
  const reach = ROAD_HALF_WIDTH_METRES + SIDE_ROAD_METRES;
  const arms = ([-1, 1] as const).map((side): SideRoadArm => {
    const line: number[] = [];
    for (let out = 0; out <= reach + 1e-9; out += SIDE_ROAD_STEP_METRES) {
      line.push(road.x + road.normalX * side * out, road.z + road.normalZ * side * out);
    }
    return { side, angleDegrees: 90, widthClass: 'minor', line: Float32Array.from(line) };
  });
  return { along, source: 'village', arms };
}

/** How far past a side road's edge a pavement stops at its mouth, in metres: **0.5**. */
const MOUTH_MARGIN_METRES = 0.5;

/**
 * Half the span of road a village's crossroads takes from the pavement on
 * either side, in metres: **3.25** — a minor road's half-width and
 * {@link MOUTH_MARGIN_METRES}. `streets.ts` breaks the pavement over it.
 */
export const VILLAGE_MOUTH_HALF_METRES = SIDE_ROAD_WIDTHS.minor / 2 + MOUTH_MARGIN_METRES;

// --- The mesh -------------------------------------------------------------

/** Linear-light from an sRGB byte, `terrain.ts`' transfer function. */
function linear(byte: number): number {
  const proportion = byte / 255;
  return proportion <= 0.04045 ? proportion / 12.92 : Math.pow((proportion + 0.055) / 1.055, 2.4);
}

/** A packed sRGB colour in linear light. `overpasses.ts` colours its approaches with it — #2699. */
export function linearColour(packed: number): readonly [number, number, number] {
  return [linear((packed >> 16) & 0xff), linear((packed >> 8) & 0xff), linear(packed & 0xff)];
}

/** The side road's tarmac: the level road's own tint. An overpass's approaches wear it too — #2699. */
export const TARMAC = linearColour(roadTint(0));

/** Its give-way line: the main road's paint, which #628's wear reads as paint. */
const PAINT = linearColour(MARKING_COLOUR);

/**
 * A level crossing's ballast — #2660: a grey-brown stone, darker than any
 * road tint's paint, so #628's wear never reads it as paint.
 */
export const BALLAST = linearColour(0x6e675e);

/** A track's gravel — #2695: a pale buff stone, still well under the paint's luminance. */
export const GRAVEL = linearColour(0x8f8270);

/** A bridleway's earth — #2695: a darker brown than a track's gravel. */
export const EARTH = linearColour(0x6f5d47);

/**
 * A rail's head — #2660: worn steel, as light as it may be while #628's wear
 * still reads it as carriageway (its luminance under the paint's 0.35).
 */
export const RAIL_STEEL = linearColour(0x9a9893);

/** Half the distance between a track's rails, in metres: **0.7175**, standard gauge's 1.435 m halved. */
export const RAIL_HALF_GAUGE_METRES = 1.435 / 2;

/**
 * How far a rail's head stands above its ballast, in metres: **0.15**. ⚠️ A
 * rail is drawn as its upright face, one quad from its foot to its head, not
 * its 0.07 m top: seen from the saddle at a grazing angle a flat strip that
 * narrow is under a pixel and breaks into dashes, and the face is ten times
 * its height on the screen, for the same triangles.
 */
export const RAIL_HEAD_METRES = 0.15;

/** How far above what it stands on a rail's foot is, in metres: **0.01**. */
export const RAIL_FOOT_METRES = 0.01;

/**
 * How far above the main road a rail across it stands, in metres: **0.05** —
 * level with the centre line's paint, as a crossing's rails are with the road.
 * It rises to {@link RAIL_HEAD_METRES} over {@link SIDE_ROAD_RAMP_METRES} from the mouth.
 */
export const RAIL_ON_ROAD_METRES = 0.05;

/**
 * How far apart a level crossing's cross-sections are, in metres: **5** —
 * coarser than a side road's {@link SIDE_ROAD_STEP_METRES}, so its ballast and
 * its two rails fit one arm's {@link SIDE_ROAD_TRIANGLES_PER_ARM}.
 */
export const RAIL_STEP_METRES = 5;

/** A give-way line's two broken lines: how far out from the first section, in metres, and how deep. */
const GIVE_WAY_LINES_METRES = [0.4, 0.9] as const;
const GIVE_WAY_DEPTH_METRES = 0.2;
/** Each dash across the arm, and the gap after it, in metres: **0.6** and **0.3**. */
const GIVE_WAY_DASH_METRES = 0.6;
const GIVE_WAY_GAP_METRES = 0.3;
/** How far above the side road its paint stands, in metres: **0.012**. */
const PAINT_LIFT_METRES = 0.012;
/** How far below the ground a skirt reaches, in metres. */
const SKIRT_FOOT_METRES = 0.05;

/**
 * The most triangles one arm can be: **120** — the mouth's row and a row
 * every {@link SIDE_ROAD_STEP_METRES} of {@link SIDE_ROAD_METRES} after it,
 * 32 rows and so 31 quads (62); a skirt each side under the rows within
 * {@link SIDE_ROAD_RAMP_METRES} of the mouth, four quads a side (16); and a
 * highway's give-way line, two lines of ten dashes (40); with one quad (2)
 * for the rounding of the last row. A mapped arm's mouth slid at an acute
 * angle starts its rows further out, which only removes rows.
 * A level crossing's arm (#2660) is a row every {@link RAIL_STEP_METRES}: 14
 * quads of ballast (28), the same skirts (16), two rails over them (56), the
 * rails across the carriageway (4) and the last row's rounding (6) — **110**.
 * `cross-streets.test.ts` builds the heaviest arms and holds them under this.
 */
export const SIDE_ROAD_TRIANGLES_PER_ARM = 120;

/**
 * The most arms a frame draws: **24**, nearest the rider first — a junction
 * every 40 m of a 460 m view, both sides, is 23. So a frame's side roads are
 * at most **2 880** triangles ({@link SIDE_ROAD_FRAME_TRIANGLES}), the same in
 * both worlds, and ONE draw call.
 */
export const SIDE_ROADS_PER_FRAME = 24;

/**
 * The most triangles a frame's side roads add: **2 880**, in either world.
 * ⚠️ **Outside `realistic-budget.ts` §`REALISTIC_FRAME_TRIANGLES`, by that
 * constant's own rule**, as the pavements are: they are the SAME triangles in
 * both worlds.
 *
 * @test-facing held by `cross-streets.test.ts` and `three-renderer.test.ts`
 * §"#1565", which counts the belt's own mesh
 */
export const SIDE_ROAD_FRAME_TRIANGLES = SIDE_ROADS_PER_FRAME * SIDE_ROAD_TRIANGLES_PER_ARM;

/**
 * How a vertex stands on the frame's ground — #4357: at `lift + share ×` the
 * drawn ground under it. @see SideRoadLaying
 */
interface Standing {
  readonly lift: number;
  readonly share: number;
}

/** Triangles, growing. */
class MeshBuilder {
  readonly positions: number[] = [];
  readonly colours: number[] = [];
  readonly across: number[] = [];
  readonly indices: number[] = [];
  /** #4357: each vertex's {@link Standing}, as {@link SideRoadLaying} keeps it. */
  readonly lifts: number[] = [];
  readonly shares: number[] = [];

  /** A vertex at `y`, laid each frame as `standing` says; one with none keeps `y`. */
  vertex(
    x: number,
    y: number,
    z: number,
    colour: readonly number[],
    across: number,
    standing: Standing = { lift: y, share: 0 },
  ): number {
    this.positions.push(x, y, z);
    this.colours.push(colour[0] as number, colour[1] as number, colour[2] as number);
    this.across.push(across);
    this.lifts.push(standing.lift);
    this.shares.push(standing.share);
    return this.positions.length / 3 - 1;
  }

  /** Two triangles over `a b c d`, a quad in order round its edge. Wound both ways is not needed: the road is double-sided. */
  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  done(): SideRoadMesh {
    return {
      positions: Float32Array.from(this.positions),
      colours: Float32Array.from(this.colours),
      across: Float32Array.from(this.across),
      indices: Uint32Array.from(this.indices),
    };
  }

  /** #4357: how each vertex is laid on the frame's ground, none laid yet. */
  laying(): SideRoadLaying {
    return {
      lifts: Float32Array.from(this.lifts),
      shares: Float32Array.from(this.shares),
      ground: new Float64Array(this.lifts.length).fill(Number.NaN),
    };
  }
}

/** A point along a polyline, by arc length, and its direction there. */
export interface Station {
  readonly x: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
}

/**
 * Where a polyline is `metres` along it, carried on along its last segment
 * past its end. `overpasses.ts` follows an overpass's approaches with it — #2699.
 */
export function stationAt(line: Float32Array, metres: number): Station {
  let travelled = 0;
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    const length = Math.hypot(bx - ax, bz - az);
    if (!(length > 0)) continue;
    const isLast = at + 5 >= line.length;
    if (travelled + length >= metres || isLast) {
      const t = (metres - travelled) / length;
      return {
        x: ax + (bx - ax) * t,
        z: az + (bz - az) * t,
        dx: (bx - ax) / length,
        dz: (bz - az) / length,
      };
    }
    travelled += length;
  }
  return { x: line[0] as number, z: line[1] as number, dx: 0, dz: 1 };
}

function lineMetres(line: Float32Array): number {
  let total = 0;
  for (let at = 0; at + 3 < line.length; at += 2) {
    total += Math.hypot(
      (line[at + 2] as number) - (line[at] as number),
      (line[at + 3] as number) - (line[at + 1] as number),
    );
  }
  return total;
}

/** How far through its fade a side road is `out` metres from its mouth: `0` before it, `1` at its end. */
function fadingAt(out: number): number {
  return (out - (SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES)) / SIDE_ROAD_FADE_METRES;
}

/** `0` at `0`, `1` at `1`, level at both ends: the smoothstep of `share`, clamped. */
function smooth(share: number): number {
  const s = Math.min(1, Math.max(0, share));
  return s * s * (3 - 2 * s);
}

/** What {@link standingBesideRoad} answers. */
export interface StandingBesideRoad {
  /** The road's height on the carriageway, the ground's past the ramp, blended between. No lift. */
  readonly standing: number;
  /** The drawn ground's own height there (`landform.ts` §`terrainHeightAt`). */
  readonly ground: number;
  /** How far through the ramp: `0` on the carriageway, `1` from {@link SIDE_ROAD_RAMP_METRES} off its edge. */
  readonly share: number;
}

/**
 * The height a thing that meets the main road stands at, beside the point of
 * the drawn road `near` is: the road's own height on the carriageway,
 * blending to the drawn ground's across {@link SIDE_ROAD_RAMP_METRES} out
 * from the road's edge, then the ground's. What a side road's vertex stands
 * on ({@link heightAt}) and, since #3253, what a railway's track does
 * (`rail-track.ts`): ONE formula, so a track is on the heights the road and
 * its side roads are on, never floating over them or sunk under them.
 */
export function standingBesideRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  near: NearestOnRoad,
  land: LandClassMask,
): StandingBesideRoad {
  const ground = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
  const road = elevationAt(profile, distanceOnRoute(profile, near.along)) - origin.elevation;
  const share = smooth((Math.abs(near.lateral) - ROAD_HALF_WIDTH_METRES) / SIDE_ROAD_RAMP_METRES);
  return { standing: road + (ground - road) * share, ground, share };
}

/**
 * The height a side road's vertex stands at, the lift above: the main road's
 * height blending to the ground's across {@link SIDE_ROAD_RAMP_METRES} out
 * from the road's edge, then the ground's, and sunk below it over the last
 * {@link SIDE_ROAD_FADE_METRES}. `out` is how far from the mouth.
 *
 * ⚠️ **A blend, never a `max` — #1993.** A floor of the road's height less the
 * verge's drop held an arm level over ground falling away beside the road,
 * and its fade, read from the ground, then dropped it as a curtain. Both ends
 * of each blend are where the stretch before it left off, so there is no step
 * anywhere along an arm. The ground is read with the ride's `land` mask, so
 * under mapped built-up land the side road stands on #1547's levelled ground,
 * as the mesh beneath it does.
 *
 * #4357: and `on`, the same height as a share of the ground's and the rest —
 * `y` is `on.lift + on.share × ground` — so that each frame lays the arm on
 * the ground it DRAWS (`nearby-streets.ts` §`layOnDrawnGround`) and not on
 * `ground`, read beside the nearest stretch of the whole route, which may be
 * another pass of it the frame does not draw: tens of metres off on a tight
 * hairpin's stacked legs. The road's part stays: the mouth meets the road.
 */
function heightAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  x: number,
  z: number,
  out: number,
  land: LandClassMask,
): { readonly y: number; readonly ground: number; readonly on: Standing } {
  const near = nearestOnDrawnRoad(profile, origin, x, z, SIDE_ROAD_METRES + 40);
  if (near === undefined) {
    return {
      y: SIDE_ROAD_LIFT_METRES,
      ground: 0,
      on: { lift: SIDE_ROAD_LIFT_METRES, share: 0 },
    };
  }
  const {
    standing: blended,
    ground,
    share,
  } = standingBesideRoad(profile, origin, seed, near, land);
  const standing = blended + SIDE_ROAD_LIFT_METRES;
  const sunk = ground - SIDE_ROAD_SINK_METRES;
  const fade = smooth(fadingAt(out));
  const y = standing + (sunk - standing) * fade;
  // `blended` is `road × (1 − share) + ground × share`, and the fade blends
  // the lifted blend to `ground` less the sink: the road's part, and the rest.
  const roadPart = blended - ground * share;
  return {
    y,
    ground,
    on: {
      lift: (roadPart + SIDE_ROAD_LIFT_METRES) * (1 - fade) - SIDE_ROAD_SINK_METRES * fade,
      share: share * (1 - fade) + fade,
    },
  };
}

/** `on` raised by `by` metres. */
function raised(on: Standing, by: number): Standing {
  return { lift: on.lift + by, share: on.share };
}

/**
 * How far along an arm's centreline its mouth is: where the centreline
 * leaves the main carriageway, in metres from the junction.
 */
function mouthMetres(
  profile: RouteProfile,
  origin: CorridorOrigin,
  line: Float32Array,
  length: number,
): number {
  for (let metres = 0; metres <= length; metres += 0.25) {
    const at = stationAt(line, metres);
    const near = nearestOnDrawnRoad(profile, origin, at.x, at.z, ROAD_HALF_WIDTH_METRES + 1);
    if (near === undefined || near.distance >= ROAD_HALF_WIDTH_METRES) return metres;
  }
  return length;
}

/** One arm into `mesh`, and its centreline segments into `segments`. */
function armMesh(
  mesh: MeshBuilder,
  segments: number[],
  halfWidths: number[],
  arm: SideRoadArm,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): void {
  const half = SIDE_ROAD_WIDTHS[arm.widthClass] / 2;
  // #2660: a level crossing's arm is ballast with two rails on it, no paint.
  const rail = arm.widthClass === 'rail';
  // #2695: an unpaved way is gravel or earth, and has no paint either.
  const unpaved = arm.widthClass === 'track' || arm.widthClass === 'bridleway';
  const surface = rail
    ? BALLAST
    : arm.widthClass === 'track'
      ? GRAVEL
      : arm.widthClass === 'bridleway'
        ? EARTH
        : TARMAC;
  const step = rail ? RAIL_STEP_METRES : SIDE_ROAD_STEP_METRES;
  // #628's wheel tracks and dust read `across`; a track has neither.
  const acrossAt = (offset: number): number => (rail ? 0 : offset);
  const length = lineMetres(arm.line);
  const mouth = mouthMetres(profile, origin, arm.line, length);
  const end = Math.min(length, mouth + SIDE_ROAD_METRES);
  if (end - mouth < SIDE_ROAD_MIN_METRES) return;
  const first = stationAt(arm.line, mouth);
  // Across the arm: its direction turned a quarter.
  const acrossOf = (station: Station): readonly [number, number] => [station.dz, -station.dx];
  // The mouth's two corners, each slid along the arm onto the main road's edge.
  const [fx, fz] = acrossOf(first);
  const corner = (sign: 1 | -1): { x: number; z: number; slide: number } => {
    let x = first.x + fx * half * sign;
    let z = first.z + fz * half * sign;
    let slide = 0;
    for (let pass = 0; pass < 4; pass += 1) {
      const near = nearestOnDrawnRoad(profile, origin, x, z, ROAD_HALF_WIDTH_METRES + half + 10);
      if (near === undefined) break;
      const frame = roadAt(profile, origin, near.along);
      const rate = Math.abs(first.dx * frame.normalX + first.dz * frame.normalZ);
      if (!(rate > 0.2)) break;
      const move = (ROAD_HALF_WIDTH_METRES - near.distance) / rate;
      if (Math.abs(move) < 0.01) break;
      x += first.dx * move;
      z += first.dz * move;
      slide += move;
    }
    return { x, z, slide };
  };
  const left = corner(-1);
  const right = corner(1);
  const regular = mouth + Math.max(0, left.slide, right.slide) + 0.5;
  type Row = {
    readonly l: number;
    readonly r: number;
    readonly out: number;
    readonly station: Station;
    /** #2660: each rail's foot and head, left rail first; empty on a street. */
    readonly rails: readonly number[];
  };
  /**
   * Each rail's foot and head across a row at `station`, on the ballast
   * there — the head rising from the road's crossing height at the mouth to
   * {@link RAIL_HEAD_METRES} over the ramp.
   */
  const railsAt = (station: Station, out: number): number[] => {
    if (!rail) return [];
    const [ax, az] = acrossOf(station);
    const head =
      RAIL_ON_ROAD_METRES +
      (RAIL_HEAD_METRES - RAIL_ON_ROAD_METRES) * smooth(out / SIDE_ROAD_RAMP_METRES);
    return [-RAIL_HALF_GAUGE_METRES, RAIL_HALF_GAUGE_METRES].flatMap((offset) => {
      const x = station.x + ax * offset;
      const z = station.z + az * offset;
      const { y, on } = heightAt(profile, origin, seed, x, z, out, land);
      return [
        mesh.vertex(x, y + RAIL_FOOT_METRES, z, RAIL_STEEL, 0, raised(on, RAIL_FOOT_METRES)),
        mesh.vertex(x, y + head, z, RAIL_STEEL, 0, raised(on, head)),
      ];
    });
  };
  const rows: Row[] = [];
  const row = (
    station: Station,
    out: number,
    l?: { x: number; z: number },
    r?: { x: number; z: number },
  ): Row => {
    const [ax, az] = acrossOf(station);
    // Narrowing to its end's share over the fade, as it sinks — #1993.
    const halfHere = half * (1 - (1 - SIDE_ROAD_END_WIDTH_SHARE) * smooth(fadingAt(out)));
    const lx = l?.x ?? station.x - ax * halfHere;
    const lz = l?.z ?? station.z - az * halfHere;
    const rx = r?.x ?? station.x + ax * halfHere;
    const rz = r?.z ?? station.z + az * halfHere;
    const lh = heightAt(profile, origin, seed, lx, lz, out, land);
    const rh = heightAt(profile, origin, seed, rx, rz, out, land);
    return {
      l: mesh.vertex(lx, lh.y, lz, surface, acrossAt(-halfHere), lh.on),
      r: mesh.vertex(rx, rh.y, rz, surface, acrossAt(halfHere), rh.on),
      out,
      station,
      rails: railsAt(station, out),
    };
  };
  rows.push(row(first, 0, left, right));
  let metres = regular;
  for (; metres <= end + 1e-9; metres += step) {
    rows.push(row(stationAt(arm.line, metres), metres - mouth));
  }
  // The last row at the stated length exactly, however short its step.
  if (metres - step < end - 0.01) rows.push(row(stationAt(arm.line, end), end - mouth));
  if (rail) {
    // #2660: the rails carried on across the carriageway, from the route's
    // centreline (where the arm's line starts) to the mouth's, over the road.
    const centre = stationAt(arm.line, 0);
    const [ax, az] = acrossOf(first);
    const mouthRails = (rows[0] as Row).rails;
    const { y: road, on } = heightAt(profile, origin, seed, centre.x, centre.z, 0, land);
    const onRoad = [-RAIL_HALF_GAUGE_METRES, RAIL_HALF_GAUGE_METRES].flatMap((offset) => [
      mesh.vertex(centre.x + ax * offset, road, centre.z + az * offset, RAIL_STEEL, 0, on),
      mesh.vertex(
        centre.x + ax * offset,
        road + RAIL_ON_ROAD_METRES,
        centre.z + az * offset,
        RAIL_STEEL,
        0,
        raised(on, RAIL_ON_ROAD_METRES),
      ),
    ]);
    for (const at of [0, 2]) {
      mesh.quad(
        onRoad[at] as number,
        mouthRails[at] as number,
        mouthRails[at + 1] as number,
        onRoad[at + 1] as number,
      );
    }
  }
  for (let index = 0; index + 1 < rows.length; index += 1) {
    const a = rows[index] as Row;
    const b = rows[index + 1] as Row;
    mesh.quad(a.l, b.l, b.r, a.r);
    for (let at = 0; at + 1 < a.rails.length; at += 2) {
      mesh.quad(
        a.rails[at] as number,
        b.rails[at] as number,
        b.rails[at + 1] as number,
        a.rails[at + 1] as number,
      );
    }
    segments.push(a.station.x, a.station.z, b.station.x, b.station.z);
    halfWidths.push(half);
    // A skirt down to the ground each side, where the arm stands above it.
    if (a.out <= SIDE_ROAD_RAMP_METRES) {
      for (const [ta, tb, sign] of [
        [a.l, b.l, -1],
        [a.r, b.r, 1],
      ] as const) {
        const p = mesh.positions;
        const footA =
          heightAt(profile, origin, seed, p[ta * 3] as number, p[ta * 3 + 2] as number, a.out, land)
            .ground - SKIRT_FOOT_METRES;
        const footB =
          heightAt(profile, origin, seed, p[tb * 3] as number, p[tb * 3 + 2] as number, b.out, land)
            .ground - SKIRT_FOOT_METRES;
        // #4357: a skirt's foot is on the drawn ground, all of its height.
        const foot: Standing = { lift: -SKIRT_FOOT_METRES, share: 1 };
        const fa = mesh.vertex(
          p[ta * 3] as number,
          footA,
          p[ta * 3 + 2] as number,
          surface,
          acrossAt(sign * half),
          foot,
        );
        const fb = mesh.vertex(
          p[tb * 3] as number,
          footB,
          p[tb * 3 + 2] as number,
          surface,
          acrossAt(sign * half),
          foot,
        );
        mesh.quad(ta, tb, fb, fa);
      }
    }
  }
  // The give-way line: two broken lines across the arm, just past its mouth.
  // None at a level crossing (#2660) or on an unpaved way (#2695): neither gives way.
  for (const offset of rail || unpaved ? [] : GIVE_WAY_LINES_METRES) {
    const near = stationAt(arm.line, regular + offset);
    const far = stationAt(arm.line, regular + offset + GIVE_WAY_DEPTH_METRES);
    const [ax, az] = acrossOf(near);
    for (
      let from = -half + 0.15;
      from + GIVE_WAY_DASH_METRES <= half - 0.15 + 1e-9;
      from += GIVE_WAY_DASH_METRES + GIVE_WAY_GAP_METRES
    ) {
      const to = from + GIVE_WAY_DASH_METRES;
      const corners = [
        [near.x + ax * from, near.z + az * from],
        [far.x + ax * from, far.z + az * from],
        [far.x + ax * to, far.z + az * to],
        [near.x + ax * to, near.z + az * to],
      ] as const;
      const ids = corners.map(([x, z], index) => {
        const { y, on } = heightAt(profile, origin, seed, x, z, regular + offset - mouth, land);
        return mesh.vertex(
          x,
          y + PAINT_LIFT_METRES,
          z,
          PAINT,
          index < 2 ? from : to,
          raised(on, PAINT_LIFT_METRES),
        );
      });
      mesh.quad(ids[0] as number, ids[1] as number, ids[2] as number, ids[3] as number);
    }
  }
}

/**
 * Every junction's side roads, built on first sight — per land-class mask,
 * since #1547 levels the ground a side road stands on under mapped built-up
 * land, so the same junction stands differently with and without the mask.
 */
const built = new WeakMap<LandClassMask, WeakMap<Junction, SideRoad>>();

/** A junction's side roads: its mesh and its clearance segments, built once. */
function sideRoadOf(
  junction: Junction,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): SideRoad {
  let byJunction = built.get(land);
  if (byJunction === undefined) {
    byJunction = new WeakMap();
    built.set(land, byJunction);
  }
  const known = byJunction.get(junction);
  if (known !== undefined) return known;
  const mesh = new MeshBuilder();
  const segments: number[] = [];
  const halfWidths: number[] = [];
  for (const arm of junction.arms)
    armMesh(mesh, segments, halfWidths, arm, profile, origin, seed, land);
  const road: SideRoad = {
    junction,
    mesh: mesh.done(),
    segments: Float32Array.from(segments),
    halfWidths: Float32Array.from(halfWidths),
    // #4357: laid on each frame's ground, its mouth on the road.
    laid: mesh.laying(),
  };
  byJunction.set(junction, road);
  return road;
}

/**
 * A procedural village's crossroads as it is drawn — #1690: its
 * {@link villageJunction}'s side roads on `land`, the same arms, stopped
 * where they stop, that {@link sideRoadsAt} draws for that village.
 * `decorations.ts` §`villageAnchors` measures a decoration's clearance
 * against it.
 */
export function villageSideRoad(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  site: Site,
  land: LandClassMask = NO_LAND_CLASS,
): SideRoad {
  return sideRoadOf(villageJunction(profile, origin, site), profile, origin, seed, land);
}

/** Every village's crossroads of each route, by its site on the first lap. */
const villages = new WeakMap<RouteProfile, Map<number, Junction>>();

/**
 * Every side road whose junction lies within the odometer span
 * `[fromMetres, toMetres)`, widened by {@link SIDE_ROAD_METRES} behind and by
 * `ahead` ({@link SIDE_ROAD_METRES} unless told) in front — the mapped
 * ones from `mapped`, and a crossroads at every procedural village not on
 * mapped land (`settlements.ts` §`siteOnMappedLand`, the rule its houses
 * obey). Each once however many laps the span covers, the nearest
 * {@link SIDE_ROADS_PER_FRAME} arms' junctions to `riderMetres` and no more,
 * and the same objects every call.
 *
 * ⚠️ #4357: `scene.ts` widens the ridden road's span by nothing in front. A
 * junction past the far end of the road a frame draws has no road of its own
 * drawn under its mouth, and where the route passes close by again the
 * ground drawn there is another pass's: its arm, laid on it, stood 34 m over
 * it 55 m from the camera on `switchbacks()`, its mouth at its own road's
 * height. Behind, the span is still widened: the arms of a junction the
 * rider has just turned through stay drawn (#3133). ⚠️ Not every one behind
 * is on the frame's ground: {@link armsOnTheDrawnRoad} takes off those whose
 * road, not drawn there, holds them off it — 9.95 m over it descending
 * `switchbacks()`, where the first measurement, on climbs, found them under.
 */
export function sideRoadsAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  riderMetres: number,
  mapped: readonly Junction[] = [],
  land: LandClassMask = NO_LAND_CLASS,
  ahead = SIDE_ROAD_METRES,
): readonly SideRoad[] {
  const from = fromMetres - SIDE_ROAD_METRES;
  const to = toMetres + ahead;
  const total: number = profile.totalDistance;
  const found: { junction: Junction; gap: number }[] = [];
  const consider = (junction: Junction): void => {
    if (found.some((entry) => entry.junction === junction)) return;
    // The lap of the span this junction falls in, if any.
    const laps = profile.loop && total > 0 ? Math.floor(from / total) : 0;
    const last = profile.loop && total > 0 ? Math.floor(to / total) : 0;
    for (let lap = laps; lap <= last; lap += 1) {
      const at = junction.along + lap * total;
      if (at >= from && at < to) {
        found.push({ junction, gap: Math.abs(at - riderMetres) });
        return;
      }
    }
  };
  for (const junction of mapped) consider(junction);
  // #3055: counted in ride distance on an open-world view. @see siteSpacing
  const { sites, span, shift } = siteSpacing(profile);
  const reach = VILLAGE_METRES / 2 + PLOT_METRES;
  const first = Math.floor((fromMetres - reach + shift) / span);
  const lastSite = Math.min(Math.floor((toMetres + reach + shift) / span), first + sites + 1);
  let known = villages.get(profile);
  if (known === undefined) {
    known = new Map();
    villages.set(profile, known);
  }
  for (let index = first; index <= lastSite; index += 1) {
    const site = siteAt(profile, seed, index);
    if (site === undefined || site.kind !== 'village') continue;
    if (siteOnMappedLand(profile, origin, site, land)) continue;
    let junction = known.get(site.wrappedSite);
    if (junction === undefined) {
      junction = villageJunction(profile, origin, site);
      known.set(site.wrappedSite, junction);
    }
    consider(junction);
  }
  found.sort((a, b) => a.gap - b.gap);
  const roads: SideRoad[] = [];
  let arms = 0;
  for (const { junction } of found) {
    if (arms + junction.arms.length > SIDE_ROADS_PER_FRAME) break;
    arms += junction.arms.length;
    roads.push(sideRoadOf(junction, profile, origin, seed, land));
  }
  // In route order, so a frame's list is stable while the same junctions are in view.
  roads.sort((a, b) => a.junction.along - b.junction.along);
  return roads;
}

/**
 * How near either end of the road a frame draws a junction's mouth is read
 * against the ground, in metres: **10** — #4357's review. A mouth is as wide
 * as its street, so one this near an end can be half past it.
 * @see armsOnTheDrawnRoad
 */
export const ARM_END_MARGIN_METRES = 10;

/**
 * How far off the drawn ground a junction's mouth may be held by its road
 * where the frame does not draw that road, in metres: **1** — #4357's review.
 * Beside its own road the ground is within the verge's 0.25 m of it; another
 * pass's was 2.8 to 10 m off. @see armsOnTheDrawnRoad
 */
export const ARM_OFF_GROUND_METRES = 1;

/** The junctions {@link armsOnTheDrawnRoad} has taken off and not yet let back. */
const armsTakenOff = new WeakSet<SideRoad>();

/**
 * `roads` without any junction whose arms stand off the ground a frame draws
 * because its own road is not drawn under its mouth — #4357's review. `roads`
 * are {@link sideRoadsAt}'s for the stretch `[fromMetres, toMetres)` the
 * frame draws, which it widens {@link SIDE_ROAD_METRES} behind; `ground` is
 * the frame's ground mesh.
 *
 * An arm takes only a share of the drawn ground's height
 * ({@link SideRoadLaying.shares}): its mouth stands at its ROAD's. Where the
 * frame draws that road, that is where it belongs. Behind the near end it
 * does not, and where the route passes close by again the ground drawn there
 * is another pass's: coming out of a descending hairpin the leg just ridden
 * is ahead and above, and a junction on it stood with its mouth 9.95 m in the
 * air over this leg's ground, 59 m from the camera, its arm ramping down from
 * it. (Climbing, the same mouth is under the ground, which hides it: all of
 * #4357's first fixtures climb.) So a junction behind the near end, or
 * within {@link ARM_END_MARGIN_METRES} of either end, is taken off when any
 * vertex is held more than {@link ARM_OFF_GROUND_METRES} from standing on the
 * ground drawn under it. A vertex with no ground drawn under it reads
 * nothing, so on a route with no close pass every junction is kept, and the
 * arms of one just turned through stay drawn (#3133).
 *
 * ⚠️ **Once off, off until its mouth is back on the drawn road**: the ground's
 * end rows move from frame to frame, and a junction shown and taken off on
 * alternate frames would merge the side roads' mesh again each time
 * (`three-renderer.ts` §`SideRoadBelt`). `roads` itself where none is taken
 * off.
 */
export function armsOnTheDrawnRoad(
  roads: readonly SideRoad[],
  profile: RouteProfile,
  fromMetres: number,
  toMetres: number,
  ground: TerrainMesh,
): readonly SideRoad[] {
  const total: number = profile.totalDistance;
  const first = fromMetres + ARM_END_MARGIN_METRES;
  const last = toMetres - ARM_END_MARGIN_METRES;
  let kept: SideRoad[] | undefined;
  roads.forEach((road, index) => {
    let off = false;
    if (road.laid?.shares !== undefined) {
      const along = road.junction.along;
      // On a loop, the lap's copy of it first at or past the near margin.
      const at =
        profile.loop && total > 0 ? along + Math.ceil((first - along) / total) * total : along;
      if (at >= first && at < last) armsTakenOff.delete(road);
      else {
        off = armsTakenOff.has(road) || heldOffTheGround(road.mesh.positions, road.laid, ground);
        if (off) armsTakenOff.add(road);
      }
    }
    if (off) kept ??= roads.slice(0, index);
    else kept?.push(road);
  });
  return kept ?? roads;
}

/**
 * Whether any vertex of an arm is held off `ground` by its road's part: how
 * far `lifts + shares × ground` is from the lift over that ground.
 * @see armsOnTheDrawnRoad
 */
function heldOffTheGround(
  positions: Float32Array,
  laid: SideRoadLaying,
  ground: TerrainMesh,
): boolean {
  const shares = laid.shares;
  if (shares === undefined) return false;
  const under = groundHeightReader(ground);
  for (let vertex = 0; vertex < shares.length; vertex += 1) {
    const share = shares[vertex] as number;
    // All of the ground's height: on it whatever it is.
    if (share >= 1) continue;
    const drawn = under(positions[vertex * 3] as number, positions[vertex * 3 + 2] as number);
    if (Number.isNaN(drawn)) continue;
    const held = (laid.lifts[vertex] as number) - SIDE_ROAD_LIFT_METRES - (1 - share) * drawn;
    if (Math.abs(held) > ARM_OFF_GROUND_METRES) return true;
  }
  return false;
}

// --- Clearance -----------------------------------------------------------

/** The squared distance from a point to a segment. */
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

/**
 * Where a footprint standing at `at` is sampled, `x, z` pairs: its box every
 * half-metre round its edge and through its middle. What {@link onSideRoad}
 * measures, and since #2428 what `mapped-buildings.ts`
 * §`clearOfDriveways` measures against a driveway.
 */
export function footprintSamples(
  at: { readonly x: number; readonly z: number; readonly rotation: number },
  footprint: Footprint,
): number[] {
  const cos = Math.cos(at.rotation);
  const sin = Math.sin(at.rotation);
  // The footprint's own frame: `x` across, `z` the way it faces.
  const points: number[] = [];
  const stepsX = Math.max(1, Math.ceil((2 * footprint.x) / 0.5));
  const stepsZ = Math.max(1, Math.ceil((footprint.front - footprint.back) / 0.5));
  for (let i = 0; i <= stepsX; i += 1) {
    for (let j = 0; j <= stepsZ; j += 1) {
      if (i !== 0 && i !== stepsX && j !== 0 && j !== stepsZ && j !== Math.floor(stepsZ / 2))
        continue;
      const lx = -footprint.x + (2 * footprint.x * i) / stepsX;
      const lz = footprint.back + ((footprint.front - footprint.back) * j) / stepsZ;
      points.push(at.x + lx * cos + lz * sin, at.z - lx * sin + lz * cos);
    }
  }
  return points;
}

/**
 * Whether a footprint standing at `at` comes within `margin` of any side
 * road in `roads` — its box sampled every half-metre round its edge and
 * through its middle, against each arm's centreline less its half-width.
 */
export function onSideRoad(
  roads: readonly SideRoad[],
  at: { readonly x: number; readonly z: number; readonly rotation: number },
  footprint: Footprint,
  margin: number,
): boolean {
  if (roads.length === 0) return false;
  const points = footprintSamples(at, footprint);
  const reach = Math.hypot(footprint.x, Math.max(-footprint.back, footprint.front)) + margin + 10;
  for (const road of roads) {
    const s = road.segments;
    for (let segment = 0; segment * 4 + 3 < s.length; segment += 1) {
      const ax = s[segment * 4] as number;
      const az = s[segment * 4 + 1] as number;
      const bx = s[segment * 4 + 2] as number;
      const bz = s[segment * 4 + 3] as number;
      const half = road.halfWidths[segment] as number;
      const clear = half + margin;
      // A cheap reject: the segment's middle further than it could reach —
      // with its own half-width, which since #2699 an overpass's embankment
      // makes wider than the 10 m `reach` allows a side road.
      if (
        Math.hypot((ax + bx) / 2 - at.x, (az + bz) / 2 - at.z) >
        reach + half + SIDE_ROAD_STEP_METRES
      )
        continue;
      for (let p = 0; p + 1 < points.length; p += 2) {
        if (
          squaredToSegment(points[p] as number, points[p + 1] as number, ax, az, bx, bz) <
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
 * How far `(x, z)` is from the nearest edge of any side road in `roads`, in
 * metres — #1690: each arm's centreline less its half-width, so negative on
 * one, and infinite where `roads` has none.
 */
export function distanceToSideRoads(roads: readonly SideRoad[], x: number, z: number): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const road of roads) {
    const s = road.segments;
    for (let segment = 0; segment * 4 + 3 < s.length; segment += 1) {
      const off =
        Math.sqrt(
          squaredToSegment(
            x,
            z,
            s[segment * 4] as number,
            s[segment * 4 + 1] as number,
            s[segment * 4 + 2] as number,
            s[segment * 4 + 3] as number,
          ),
        ) - (road.halfWidths[segment] as number);
      if (off < nearest) nearest = off;
    }
  }
  return nearest;
}

/**
 * How far off a side road's edge nothing scattered may stand, in metres:
 * **1.5** — a trunk and a little verge.
 */
export const SIDE_ROAD_SCENERY_MARGIN_METRES = 1.5;

/** How far off a side road's edge no structure's footprint may come, in metres: **0.5**. */
export const SIDE_ROAD_STRUCTURE_MARGIN_METRES = 0.5;

/**
 * How far past its half-width a service road stops short of a mapped
 * footprint, in metres: **1** — the structure margin, and
 * `footprint-buildings.ts` §`FOOTPRINT_SIMPLIFY_METRES`'s half-metre, since
 * the footprint drawn is the simplified ring and this measures the mapped one.
 * A nearby street's piece (`nearby-streets.ts`) and, since #3089, a junction's
 * stub ({@link mappedJunctions}) both stop this far off.
 */
export const SERVICE_FOOTPRINT_MARGIN_METRES = SIDE_ROAD_STRUCTURE_MARGIN_METRES + 0.5;

/** A point: what a tree, a shrub or a rock is measured as. */
const POINT: Footprint = { x: 0, back: 0, front: 0 };

/** {@link onSideRoad}'s question, of the one list of roads it was made for. @see SideRoadClearance */
export type OnTheseRoads = (
  at: { readonly x: number; readonly z: number; readonly rotation: number },
  footprint: Footprint,
  margin: number,
) => boolean;

/**
 * How {@link clearOfSideRoads} and {@link boardsClearOfSideRoads} ask
 * whether something stands on a side road: {@link onSideRoad}'s question,
 * answered either afresh every time ({@link UNCACHED_SIDE_ROAD_CLEARANCE}) or by a
 * {@link sideRoadClearance}, which remembers each answer.
 *
 * #4779: asked a LIST of things at a time. `against(roads)` reads the roads
 * once and hands back the question of them, which a filter then asks of each
 * of its things: the roads are the same for every thing of one list, and
 * reading them again for each was about 31 000 comparisons a frame.
 */
export interface SideRoadClearance {
  readonly against: (roads: readonly SideRoad[]) => OnTheseRoads;
}

/**
 * Every answer worked out afresh: what both filters did before #2439.
 *
 * @test-facing the comparison `side-road-clearance.test.ts` holds the cache
 * against: the product always passes `scene.ts`'s cached clearance (#2439).
 */
export const UNCACHED_SIDE_ROAD_CLEARANCE: SideRoadClearance = {
  against: (roads) => (at, footprint, margin) => onSideRoad(roads, at, footprint, margin),
};

/**
 * The most answers one {@link sideRoadClearance} holds: **16 384** — #2439.
 * Past it every answer is dropped and worked out again as it is next asked.
 * Since the answers for the side roads that leave the view are dropped as they
 * go, a ride's view is far below it: a frame of `side-road-clearance.test.ts`'s
 * fixture, eleven side roads in view, asks 59, because only what stands
 * within reach of a road's box is asked at all.
 */
export const SIDE_ROAD_CLEARANCE_MAX_ENTRIES = 16_384;

/** One side road's box in plan and its widest half-width, for the cheap reject. */
interface RoadBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly widestHalf: number;
}

/** The numbers of a {@link RoadBox} as {@link sideRoadClearance} keeps one in a row: **5**. */
const ROAD_BOX_NUMBERS = 5;

function boxOf(road: SideRoad): RoadBox {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const s = road.segments;
  for (let at = 0; at + 1 < s.length; at += 2) {
    const x = s[at] as number;
    const z = s[at + 1] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  let widestHalf = 0;
  for (const half of road.halfWidths) if (half > widestHalf) widestHalf = half;
  return { minX, maxX, minZ, maxZ, widestHalf };
}

/** What one side road in view has been asked, and its box. */
interface RoadAnswers {
  readonly box: RoadBox;
  /** By footprint, then by margin, place and heading. */
  readonly byFootprint: Map<Footprint, Map<string, boolean>>;
}

/**
 * A clearance that works each answer out once per side road and reuses it —
 * #2439. A frame rebuilds the same scatter and asks the same question of it
 * against the same side roads (`sideRoadsAt` returns the same objects while
 * the same junctions are in view), and {@link onSideRoad} samples a
 * footprint every half-metre against every segment: about 11.7 ms of a
 * tablet's 16.6 ms frame (#2419), for an answer that had not changed.
 *
 * - **The same answer as {@link onSideRoad}.** It is "on ANY of `roads`", so
 *   it is kept per road: `test([road], …)` for each, `true` if any is. A road
 *   whose box, widened by the footprint's reach, the margin and its widest
 *   half-width, is further than that from where the thing stands cannot be
 *   within the margin of it, and is passed over without asking.
 * - **Keyed on what the answer depends on**: the road's identity, the
 *   footprint's, the margin, and the place and heading. Nothing else goes in.
 * - **Bounded, and released with the view.** Each call drops the answers of
 *   every road not in `roads`, so a road that leaves the view takes its
 *   answers with it and comes back to none; past
 *   {@link SIDE_ROAD_CLEARANCE_MAX_ENTRIES} the lot is dropped.
 * - **The roads' boxes in one row, kept while the roads are the same** —
 *   #4709. A frame hands a NEW list of the same roads (`scene.ts` joins its
 *   junctions' stubs, its nearby streets and its ways out each frame), and
 *   every tree, shrub and rock is asked against every road's box: 275 things
 *   against 114 roads in a grid of streets, each pair a lookup of the road's
 *   answers before its box was read. So the list is compared road by road
 *   with the last one, and while it holds the same roads in the same order
 *   their boxes are read out of one array and no road's answers are looked
 *   up until a thing is within reach of its box. The same roads are asked,
 *   in the same order, and the same answers kept.
 * - **The list is read every call, and never kept** — #4721. Until then a
 *   list that was the last call's own array was taken to hold the last
 *   call's roads, and that array was what the next list was compared with.
 *   A caller that wrote to its list after handing it in was then read by the
 *   boxes of the roads it had held: a road put in the place of another was
 *   passed over or asked as the other, and a road added read past the row's
 *   end and threw. So each call compares the list with a copy of the last
 *   one, road by road, and rebuilds the row on the first that differs.
 * - **A call is a list of things, not a thing** — #4779. #4721 made that
 *   comparison for every thing asked: 275 things against 114 roads is about
 *   31 000 checks a frame, for a list that cannot change between two things
 *   of one filter. So `against(roads)` makes it once, and the question it
 *   hands back reads the COPY, its row of boxes and its answers, never the
 *   caller's list again: a list written to while its things are being asked
 *   is answered as it was handed in, and cannot be read past its end. While
 *   the roads are the same it is the same question, object for object.
 *
 * `test` is what works an answer out: {@link onSideRoad}, which `scene.ts`
 * passes by name so that `side-road-clearance.test.ts` can count the calls a
 * frame makes.
 */
export function sideRoadClearance(test: typeof onSideRoad): SideRoadClearance {
  const answers = new Map<SideRoad, RoadAnswers>();
  let entries = 0;
  /** #4721: the roads of the last call, copied: the caller's list is the caller's to write to. */
  let held: readonly SideRoad[] = [];
  /** #4709: each held road's answers, and its box's five numbers, in `held`'s order. */
  let heldAnswers: RoadAnswers[] = [];
  let heldBoxes = new Float64Array(0);
  /** #4779: the question of `held`, handed back for every list that holds the same roads. */
  let ofHeld: OnTheseRoads | undefined;
  /** Whether `roads` are the roads already held; makes them the held ones where they are not. */
  const keep = (roads: readonly SideRoad[]): boolean => {
    // #4709: a list of the same roads in the same order keeps everything.
    // #4721: read road by road on every call, the last call's own array too.
    // #4779: a call is one list of things (`against`), not one thing.
    let same = roads.length === held.length;
    for (let index = 0; same && index < roads.length; index += 1) {
      same = roads[index] === held[index];
    }
    if (same) return true;
    // #4779: and from here the copy is what is read, the caller's list no more.
    held = [...roads];
    const inView = new Set(held);
    for (const [road, kept] of answers) {
      if (inView.has(road)) continue;
      for (const byKey of kept.byFootprint.values()) entries -= byKey.size;
      answers.delete(road);
    }
    heldAnswers = held.map((road) => {
      let kept = answers.get(road);
      if (kept === undefined) {
        kept = { box: boxOf(road), byFootprint: new Map() };
        answers.set(road, kept);
      }
      return kept;
    });
    heldBoxes = new Float64Array(held.length * ROAD_BOX_NUMBERS);
    heldAnswers.forEach(({ box }, index) => {
      heldBoxes.set(
        [box.minX, box.maxX, box.minZ, box.maxZ, box.widestHalf],
        index * ROAD_BOX_NUMBERS,
      );
    });
    return false;
  };
  return {
    against(roads) {
      // ⚠️ The same roads are handed the same question back, not one made
      // anew: made for every list, it took as long again as the comparisons
      // it saved (275 things against 114 roads: 96 microseconds a list made
      // anew, as before #4779, against 67 handed back; measured).
      if (keep(roads) && ofHeld !== undefined) return ofHeld;
      // #4779: the copy, its boxes and its answers as this list left them. A
      // later list replaces all three and writes to none of them.
      const theseRoads = held;
      const boxes = heldBoxes;
      const theseAnswers = heldAnswers;
      ofHeld = (at, footprint, margin) => {
        const reach =
          Math.hypot(footprint.x, Math.max(Math.abs(footprint.back), Math.abs(footprint.front))) +
          margin;
        let key: string | undefined;
        for (let index = 0; index < theseRoads.length; index += 1) {
          const box = index * ROAD_BOX_NUMBERS;
          // How far `at` is outside the box, along whichever axis it is furthest.
          const outside = Math.max(
            (boxes[box] as number) - at.x,
            at.x - (boxes[box + 1] as number),
            (boxes[box + 2] as number) - at.z,
            at.z - (boxes[box + 3] as number),
          );
          // A centimetre of slack for the segments' single precision.
          if (outside > reach + (boxes[box + 4] as number) + 0.01) continue;
          const road = theseRoads[index] as SideRoad;
          const kept = theseAnswers[index] as RoadAnswers;
          let byKey = kept.byFootprint.get(footprint);
          if (byKey === undefined) {
            byKey = new Map();
            kept.byFootprint.set(footprint, byKey);
          }
          key ??= `${String(margin)} ${String(at.x)} ${String(at.z)} ${String(at.rotation)}`;
          let answer = byKey.get(key);
          if (answer === undefined) {
            if (entries >= SIDE_ROAD_CLEARANCE_MAX_ENTRIES) {
              for (const each of answers.values()) each.byFootprint.clear();
              entries = 0;
            }
            answer = test([road], at, footprint, margin);
            byKey.set(key, answer);
            entries += 1;
          }
          if (answer) return true;
        }
        return false;
      };
      return ofHeld;
    },
  };
}

/** {@link SIDE_ROAD_SCENERY_MARGIN_METRES} for every tree, shrub and rock, whatever its size. */
const POINT_MARGIN = (): number => SIDE_ROAD_SCENERY_MARGIN_METRES;

/**
 * `items`, less every one standing on a side road in view: a structure by
 * its whole footprint (`settlements.ts` §`STRUCTURE_FOOTPRINTS`), anything
 * else by where it stands, `naturalMargin(item)` clear —
 * {@link SIDE_ROAD_SCENERY_MARGIN_METRES} unless the caller says more.
 * The same array where there is no side road. `clearance` is required, so that a caller cannot fall back to the
 * uncached path unseen; it is how each is
 * asked — #2439: `scene.ts` hands every frame the same
 * {@link sideRoadClearance}, and the same items are kept either way.
 *
 * ⚠️ **`scene.ts` says more — #2428.** A tree is drawn reaching up to 5.1 m
 * from where it stands, so 1.5 m off the edge its branches lay across the
 * side road; the scene keeps each one off by its own drawn reach
 * (`scene.ts` §`sideRoadNaturalMargin`). The reach is `near-field.ts`'s,
 * which this file cannot import without a cycle through
 * `footprint-buildings.ts`, so it is handed in.
 */
export function clearOfSideRoads(
  items: readonly ScatterItem[],
  roads: readonly SideRoad[],
  clearance: SideRoadClearance,
  naturalMargin: (item: ScatterItem) => number = POINT_MARGIN,
): readonly ScatterItem[] {
  if (roads.length === 0) return items;
  // #4779: the roads read once for the whole list.
  const on = clearance.against(roads);
  return items.filter((item) => {
    const footprint = (STRUCTURE_FOOTPRINTS as Readonly<Record<string, Footprint>>)[item.kind];
    return footprint === undefined
      ? !on(item, POINT, naturalMargin(item))
      : !on(item, footprint, SIDE_ROAD_STRUCTURE_MARGIN_METRES);
  });
}

/** `boards`, less every one whose footprint stands on a side road in view. `clearance` as {@link clearOfSideRoads}'s. */
export function boardsClearOfSideRoads<
  Board extends { readonly x: number; readonly z: number; readonly rotation: number },
>(
  boards: readonly Board[],
  roads: readonly SideRoad[],
  footprint: Footprint,
  clearance: SideRoadClearance,
): readonly Board[] {
  if (roads.length === 0) return boards;
  // #4779: the roads read once for the whole list.
  const on = clearance.against(roads);
  return boards.filter((board) => !on(board, footprint, SIDE_ROAD_STRUCTURE_MARGIN_METRES));
}
