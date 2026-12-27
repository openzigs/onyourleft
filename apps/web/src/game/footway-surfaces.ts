// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The mapped footways DRAWN — #2972, from the mapped-features audit of
 * 2026-11-20 and the owner's ruling of 2026-11-15 (draw everything that is
 * marked). `footways.ts` (#1551) decodes the corridor's footways, sidewalks,
 * cycleways, park paths and steps and draws nothing of its own; this file
 * makes them surfaces on the ground, and the mapped crossings zebra stripes on
 * the road.
 *
 * ## What is drawn
 *
 * - **A ribbon per footway**, {@link FOOTWAY_SURFACE_WIDTHS} wide, along
 *   `footways.ts` §`footwayNetworkSteps`'s 2 m lines (every footway but a
 *   crossing, clipped to the corridor and the land that was read), by kind
 *   ({@link surfaceKindOf}): a paved footway, a cycleway, a park path or
 *   steps, each its own colour ({@link FOOTWAY_SURFACE_COLOURS}), steps in
 *   alternating treads every {@link STEP_TREAD_METRES}. It lies
 *   {@link FOOTWAY_LIFT_METRES} over the ground THIS FRAME DRAWS under each
 *   of its vertices (`landform.ts` §`groundHeightsUnder`), and is not drawn
 *   where no ground is.
 * - **A zebra** wherever a mapped `crossing` crosses the drawn road
 *   ({@link zebraAlongs}): {@link ZEBRA_STRIPES} stripes along the road, laid
 *   across the carriageway, just over the centre line's marks.
 *
 * ## Where a ribbon ends — #4876
 *
 * - **At the road, up to its edge** ({@link toTheRoad}): a line that runs into
 *   the drawn road is drawn to the carriageway's edge and cut along it, and a
 *   mapped `crossing` of it, whose own line begins metres back in the grass,
 *   is drawn from there ({@link crossingApproaches}). Left where its line
 *   was broken, a path stopped square in the grass metres short of its zebra.
 * - **Worn away, where the map holds no more of it** ({@link looseEnds}): over
 *   its last {@link FOOTWAY_WEAR_METRES} it narrows raggedly, and turns the
 *   colour of trodden grass.
 *
 * ## ⚠️ Never on the carriageway, a side road, the water or a pavement
 *
 * A ribbon point is kept only where its middle is
 * {@link ROAD_HALF_WIDTH_METRES} and its own half-width from every stretch of
 * the drawn road AND from every arm of the corridor's mapped junctions
 * (`people.ts` §`besideSideRoads`, the rule #1619 keeps people off them by),
 * (or, at its end at the road, where each corner is on the edge) so neither
 * edge is ever over a carriageway; nowhere on mapped water (a
 * footbridge is not drawn, and nor is a path under a lake the map draws); and
 * — **#1620's rule** — nowhere a drawn village pavement already lies
 * (`people.ts` §`onPavement`, tested at the middle and both edges): the
 * pavement is the surface there, and a second would be the doubled one #1620
 * took out of the walkers. A segment is drawn only between two kept points.
 *
 * ## ⚠️ On the drawn ground, never on the nearest stretch's — #4333
 *
 * Until #4333 a vertex stood at `landform.ts` §`terrainHeightAt` beside the
 * nearest stretch of the WHOLE route (`people.ts` §`groundOf`). Where a path
 * runs between two passes of a route — out along one leg and back along
 * another, a hairpin's two legs, a road ridden past the same fields twice —
 * the nearest stretch may be a pass the frame does not draw, at another height
 * altogether. On the owner's ride of 2026-12-13, on a descent, a path across
 * the fields left the ground and rose in a straight line into the sky: on a
 * doubled-back 11 % descent (`route-fixtures-testing.ts`
 * §`doubledBackDescentRoute`) a path between the legs stepped 100 m up over a
 * single 2 m segment, halfway across, to the height of the leg ridden 800 m
 * earlier. The people walking the same footways were put on the drawn ground
 * for the same reason in #2728 (`scene.ts` §`stood`); the surface they walk on
 * was not. So a ribbon's heights are read off this frame's ground mesh, its
 * highest triangle under each vertex, as the scenery stands (#2101), and a
 * point over no ground is not drawn.
 *
 * ## The budget
 *
 * Built once a corridor as plan-only chunks of at most
 * {@link FOOTWAY_CHUNK_SEGMENTS} segments; a chunk's edges and clearances are
 * read the first time it comes within {@link FOOTWAY_DRAW_METRES} of the
 * camera, and never again. Its heights are read off the frame's ground mesh
 * every frame (one pass for every chunk drawn), and the piece last drawn is
 * handed over untouched while every vertex of it is within
 * {@link FOOTWAY_GROUND_HOLD_METRES} of them. Past that, the same piece has its
 * heights rewritten in place: the ground's rows move with the rider, and a
 * new piece for every drift would re-merge and re-upload the whole belt. A
 * new piece is built only when the chunk's streets or ground cover change.
 * A frame draws the chunks
 * and zebras within that reach, nearest first, up to
 * {@link FOOTWAY_FRAME_TRIANGLES} — one mesh and one draw call
 * (`three-renderer.ts` §`FootwayBelt`), on the ground as the side roads
 * are, so outside `realistic-budget.ts` §`REALISTIC_FRAME_TRIANGLES`
 * by that constant's own rule for the corridor and the terrain.
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message. It reads
 * a footway's `kind`, `kindDetail` and line, and never a name.
 *
 * Pure, cached on the corridor object, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { PathFeature } from '@onyourleft/map-features';

import { linearColour, mappedJunctions } from './cross-streets';
import {
  FOOTWAY_MAX_LINES,
  FOOTWAY_MAX_METRES,
  footwayNetworkSteps,
  isFootway,
  resampled,
} from './footways';
import type { LandClassMask } from './land-class';
import { groundHeightsUnder, terrainHeightAt, type TerrainMesh } from './landform';
import {
  armLines,
  besideSideRoads,
  onPavement,
  pavementBands,
  type PavementBands,
  type RoadDistance,
} from './people';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { finished, type Steps } from './steps';
import type { VillageStreet } from './streets';
import {
  CENTRE_LINE_LIFT_METRES,
  drawnRoadFrame,
  MARKING_COLOUR,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** Half the carriageway, in metres: **3.5**. */
export const ROAD_HALF_WIDTH_METRES = ROAD_WIDTH_METRES / 2;

/** What a drawn footway surface is. */
export type FootwaySurfaceKind = 'footway' | 'cycleway' | 'park-path' | 'steps' | 'crossing';

/** The kinds drawn as a ribbon along the footway: every kind but a crossing. */
export type FootwayRibbonKind = Exclude<FootwaySurfaceKind, 'crossing'>;

/**
 * How wide each ribbon is drawn, in metres: a paved footway **2**, a cycleway
 * **2.5**, a park path **1.8** and steps **2**.
 */
export const FOOTWAY_SURFACE_WIDTHS: Readonly<Record<FootwayRibbonKind, number>> = {
  footway: 2,
  cycleway: 2.5,
  'park-path': 1.8,
  steps: 2,
};

/**
 * Each kind's colour, packed sRGB: a paved footway light concrete, a cycleway
 * a red asphalt (the commonest marked cycleway surface), a park path fine
 * gravel, steps stone and a crossing the road's own marking paint.
 */
export const FOOTWAY_SURFACE_COLOURS: Readonly<Record<FootwaySurfaceKind, number>> = {
  footway: 0xa19e97,
  cycleway: 0x8c5a4f,
  'park-path': 0xb8a684,
  steps: 0xb3afa7,
  crossing: MARKING_COLOUR,
};

/** The darker of two alternating step treads, packed sRGB: **0x86827b**. */
export const STEP_SHADE_COLOUR = 0x86827b;

/** How deep one step's tread is drawn, in metres: **0.5**. */
export const STEP_TREAD_METRES = 0.5;

/** How far above the ground a ribbon lies, in metres: **0.04**, a side road's lift and a little. */
export const FOOTWAY_LIFT_METRES = 0.04;

/**
 * How far the drawn ground under a vertex may move from where the piece
 * holding it was laid, in metres, before the piece's heights are rewritten:
 * **0.02** — #4333. Half {@link FOOTWAY_LIFT_METRES}, so a ribbon always lies
 * between 2 and 6 cm over the frame's ground mesh, never under it. The
 * rows of the ground slide with the rider, so on relief this is passed in most
 * frames: the piece is rewritten **in place** (its `revision` rises), never
 * built again, which would re-merge and re-upload every footway in reach.
 */
export const FOOTWAY_GROUND_HOLD_METRES = FOOTWAY_LIFT_METRES / 2;

/** How many segments one chunk of a footway holds at most: **32**, 64 m of a 2 m line. */
export const FOOTWAY_CHUNK_SEGMENTS = 32;

/** How far from the camera a chunk or a zebra is drawn, in metres: **200**. */
export const FOOTWAY_DRAW_METRES = 200;

/** The most triangles a frame's footways and zebras draw: **16 384**, nearest first. */
export const FOOTWAY_FRAME_TRIANGLES = 16_384;

/** How many stripes a zebra has across the carriageway: **7**. */
export const ZEBRA_STRIPES = 7;

/** How wide one stripe is, across the road, in metres: **0.5**, with a 0.5 m gap. */
export const ZEBRA_STRIPE_METRES = 0.5;

/** How long a zebra is, along the road, in metres: **3**. */
export const ZEBRA_LENGTH_METRES = 3;

/** How far above the road a zebra lies, in metres: just over the centre line's marks. */
export const ZEBRA_LIFT_METRES = CENTRE_LINE_LIFT_METRES + 0.005;

/** Two crossings nearer than this along the road, in metres, are one zebra: **6**. */
export const ZEBRA_MERGE_METRES = 2 * ZEBRA_LENGTH_METRES;

/** One drawn surface: a chunk of a footway's ribbon or one zebra. */
export interface FootwayPiece {
  readonly kind: FootwaySurfaceKind;
  /**
   * `x, y, z` a vertex, in the corridor frame. ⚠️ Not frozen (#4333): the
   * module that built a ribbon piece rewrites its heights **in place** when
   * the ground under it moves, and raises {@link FootwayPiece.revision}. So
   * only the current frame may hold a piece: a copy kept from an earlier
   * frame may since have been rewritten. Read it within the frame, or copy it.
   */
  readonly positions: Float32Array;
  /** Linear `r, g, b` a vertex. */
  readonly colours: Float32Array;
  readonly indices: Uint32Array;
  /**
   * #4333: counts the times `positions` was rewritten in place, to follow the
   * ground. Not readonly, since this module raises it on every rewrite. The
   * same piece with a new revision keeps its colours and indices, so a belt
   * rewrites its positions alone. Only this module writes it.
   */
  revision: number;
}

/** No footways: a frame with no corridor, or with the lever off. */
export const NO_FOOTWAYS: readonly FootwayPiece[] = [];

/**
 * What a footway is drawn as, by its `kind_detail` and the land at its middle:
 * steps and cycleways by their tags; a sidewalk or a pedestrian way paved; a
 * mapped `footway` paved but in a park or a wood, where it is a park path; and
 * a plain path (`path`, or no `kind_detail`) a park path but on built-up land,
 * where it is paved.
 */
export function surfaceKindOf(
  detail: string,
  land: LandClassMask,
  x: number,
  z: number,
): FootwayRibbonKind {
  if (detail === 'steps') return 'steps';
  if (detail === 'cycleway') return 'cycleway';
  if (detail === 'sidewalk' || detail === 'pedestrian') return 'footway';
  const here = land.classAt(x, z);
  if (detail === 'footway') return here === 'park' || here === 'wood' ? 'park-path' : 'footway';
  return here === 'built-up' ? 'footway' : 'park-path';
}

/** One chunk of a footway: its plan, and — once read — its ground. */
interface Chunk {
  readonly kind: FootwayRibbonKind;
  /** `x, z` a point, `FOOTWAY_CHUNK_SEGMENTS + 1` at most. */
  readonly points: Float32Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** The most triangles it can draw: what the frame's cap counts. */
  readonly triangles: number;
  /** #4876: whether its first and its last point are at the road's edge ({@link toTheRoad}). */
  readonly atRoad: readonly [boolean, boolean];
  /** #4876: how much of the path is left at each point, 0 to 1, where an end of it wears away ({@link wornAt}). */
  readonly worn: Float32Array | undefined;
  plan?: ChunkPlan;
  /** The piece last drawn, the streets it was cut against and the ground it was laid on. */
  cut?: {
    readonly streets: readonly VillageStreet[];
    /** Its points' ground, as {@link pieceOf} is handed it. */
    readonly heights: Float64Array;
    readonly piece: FootwayPiece | undefined;
    /**
     * Each vertex of the piece, as the two slots of `heights` it lies between
     * and how far along: its height is `heights[from] + (heights[to] - heights[from]) * t`,
     * lifted. What rewrites the piece in place.
     */
    readonly from: Uint16Array;
    readonly to: Uint16Array;
    readonly along: Float32Array;
  };
}

/** A chunk's edges and clearances in plan, read once. */
interface ChunkPlan {
  /** `x, z` a point: the left edge, then the right. */
  readonly left: Float32Array;
  readonly right: Float32Array;
  /** 1 where a point is off the road, the side roads and the water. */
  readonly kept: Uint8Array;
}

/** One zebra, built once a corridor. */
interface Zebra {
  readonly piece: FootwayPiece;
  readonly x: number;
  readonly z: number;
  readonly triangles: number;
}

/** A corridor's surfaces, as {@link footwaysInView} reads them. */
interface Surfaces {
  readonly profile: RouteProfile;
  readonly land: LandClassMask;
  readonly chunks: readonly Chunk[];
  readonly zebras: readonly Zebra[];
  /** The road and the corridor's side roads, as the clearance reads them. */
  readonly road: RoadDistance;
  /** #4631: the ribbons as ground nothing is planted on. */
  ground?: FootwayGround;
  /** What {@link ground} reads, filled the first time it is asked or by {@link footwayGroundSteps}. */
  groundIndex?: GroundIndex;
}

const built = new WeakMap<WorldCorridor, Surfaces[]>();

/** The triangles one segment of `kind` draws at most, `metres` long. */
function segmentTriangles(kind: FootwayRibbonKind, metres: number): number {
  return kind === 'steps' ? 2 * Math.max(1, Math.round(metres / STEP_TREAD_METRES)) : 2;
}

/** `line` cut into chunks of at most {@link FOOTWAY_CHUNK_SEGMENTS}, each sharing its end with the next. */
function chunksOf(
  line: Float32Array,
  kind: FootwayRibbonKind,
  atRoad: readonly [boolean, boolean],
  worn: Float32Array | undefined,
): Chunk[] {
  const out: Chunk[] = [];
  const points = line.length / 2;
  const half = FOOTWAY_SURFACE_WIDTHS[kind] / 2;
  for (let first = 0; first + 1 < points; first += FOOTWAY_CHUNK_SEGMENTS) {
    const last = Math.min(points - 1, first + FOOTWAY_CHUNK_SEGMENTS);
    const slice = line.slice(first * 2, last * 2 + 2);
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    let triangles = 0;
    for (let at = 0; at + 1 < slice.length; at += 2) {
      const x = slice[at] as number;
      const z = slice[at + 1] as number;
      minX = Math.min(minX, x - half);
      maxX = Math.max(maxX, x + half);
      minZ = Math.min(minZ, z - half);
      maxZ = Math.max(maxZ, z + half);
      if (at >= 2) {
        triangles += segmentTriangles(
          kind,
          Math.hypot(x - (slice[at - 2] as number), z - (slice[at - 1] as number)),
        );
      }
    }
    out.push({
      kind,
      points: slice,
      minX,
      maxX,
      minZ,
      maxZ,
      triangles,
      atRoad: [first === 0 && atRoad[0], last === points - 1 && atRoad[1]],
      worn: worn?.slice(first, last + 1),
    });
  }
  return out;
}

/** The corridor's surfaces, built once a corridor, profile and mask. */
function surfacesOf(...asked: Parameters<typeof surfacesSteps>): Surfaces {
  return finished(surfacesSteps(...asked));
}

/** Builds and keeps what {@link footwaysInView} reads of a corridor, put down between footways — #4408. */
export function* footwaySurfacesSteps(...asked: Parameters<typeof surfacesSteps>): Steps<void> {
  if (asked[0].paths.length > 0) yield* surfacesSteps(...asked);
}

function* surfacesSteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): Steps<Surfaces> {
  const cached = built.get(corridor) ?? [];
  const found = cached.find((entry) => entry.profile === profile && entry.land === land);
  if (found !== undefined) return found;
  const network = yield* footwayNetworkSteps(corridor, profile, origin, {
    maxLines: FOOTWAY_MAX_LINES,
    maxMetres: FOOTWAY_MAX_METRES,
  });
  const walked = network.lines.map((line, index) => ({
    line,
    detail: network.details[index] ?? '',
  }));
  const mapped = [
    ...walked,
    // Each as the path it carries on, or as a footway where it carries on none.
    ...crossingApproaches(corridor.paths, profile, origin).map((line) => ({
      line,
      detail: walked.find((other) => endsMeet(line, other.line))?.detail ?? 'footway',
    })),
  ];
  yield undefined;
  const loose = yield* looseEnds(
    mapped.map(({ line }) => line),
    corridor,
    profile,
    origin,
  );
  const chunks: Chunk[] = [];
  for (const [index, { line, detail }] of mapped.entries()) {
    yield undefined;
    const middle = Math.floor(line.length / 4) * 2;
    const kind = surfaceKindOf(detail, land, line[middle] as number, line[middle + 1] as number);
    const half = FOOTWAY_SURFACE_WIDTHS[kind] / 2;
    const mouths = toTheRoad(line, half, profile, origin);
    const [start, end] = loose[index] as readonly [boolean, boolean];
    const worn = kind === 'steps' ? undefined : wornAt(mouths.line, start, end);
    chunks.push(...chunksOf(worn?.line ?? mouths.line, kind, mouths.atRoad, worn?.left));
  }
  const road = besideSideRoads(
    (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    armLines(mappedJunctions(corridor, profile, origin, seed, land)),
  );
  yield undefined;
  const zebras = zebraAlongs(corridor.paths, profile, origin).map((along) =>
    zebraAt(profile, origin, seed, land, along),
  );
  const surfaces: Surfaces = {
    profile,
    land,
    chunks,
    zebras: zebras.filter((zebra): zebra is Zebra => zebra !== undefined),
    road,
  };
  cached.push(surfaces);
  built.set(corridor, cached);
  return surfaces;
}

// --- Where a ribbon ends — #4876 ---------------------------------------------

/** How far a path that wears away does so over, in metres: **3**. */
export const FOOTWAY_WEAR_METRES = 3;

/** How wide a path is at the very end of that, of its width: **0.15**. */
const FOOTWAY_WEAR_LEFT = 0.15;

/** How far apart the points of a path wearing away are, in metres: **0.5**. */
const FOOTWAY_WEAR_STEP_METRES = 0.5;

/** What a path's surface turns to where it wears away, in the grass's own dry green. */
export const FOOTWAY_WORN_COLOUR = 0x77764f;

/** How near another mapped line's point an end is met by it, in metres: more than the 2 m the lines are read at. */
const FOOTWAY_MEETS_METRES = 3;

/** How far from the road's edge a line's last point may be and still run into it: the lines' own 2 m step and a little. */
const FOOTWAY_TO_ROAD_METRES = 2.2;

/** How far a ribbon's corner is moved along it to lie on the road's edge, in metres: a path at 22° to the road's. */
const FOOTWAY_MOUTH_METRES = 2.5;

/** What a ribbon's end keeps from the carriageway, in metres: a hair, so no corner is ever over it. */
const FOOTWAY_MOUTH_CLEAR_METRES = 0.02;

/** How far from the road a crossing's line is drawn as the path that comes to it, in metres. */
const CROSSING_APPROACH_METRES = 12;

/**
 * How far along `(ux, uz)` from `(x, z)` the road's edge is, backwards too,
 * within `reach` metres either way; `undefined` where it is no nearer.
 */
function alongToRoadEdge(
  road: RoadDistance,
  x: number,
  z: number,
  ux: number,
  uz: number,
  reach: number,
): number | undefined {
  const edge = ROAD_HALF_WIDTH_METRES + FOOTWAY_MOUTH_CLEAR_METRES;
  const off = (t: number): boolean =>
    road(x + ux * t, z + uz * t, ROAD_HALF_WIDTH_METRES + 1) >= edge;
  // Off the road, forward to it; on it, back off it.
  const way = off(0) ? 1 : -1;
  let near = 0;
  for (let far = 0.5; far <= reach; far += 0.5) {
    if (off(far * way) !== off(0)) {
      let beyond = far;
      for (let halving = 0; halving < 7; halving += 1) {
        const middle = (near + beyond) / 2;
        if (off(middle * way) === off(0)) near = middle;
        else beyond = middle;
      }
      return way > 0 ? near : -beyond;
    }
    near = far;
  }
  return undefined;
}

/**
 * `line` with each end that runs into the drawn road brought to its edge: the
 * points too near it for a ribbon `half` to either side are dropped, and one
 * is put on the edge. An end that runs beside the road is left as it is.
 */
function toTheRoad(
  line: Float32Array,
  half: number,
  profile: RouteProfile,
  origin: CorridorOrigin,
): { readonly line: Float32Array; readonly atRoad: readonly [boolean, boolean] } {
  const road: RoadDistance = (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach);
  const points = Array.from({ length: line.length / 2 }, (_, at): [number, number] => [
    line[at * 2] as number,
    line[at * 2 + 1] as number,
  ]);
  const clearance = ROAD_HALF_WIDTH_METRES + half;
  const ended = (): boolean => {
    const last = points[points.length - 1] as [number, number];
    const reach = ROAD_HALF_WIDTH_METRES + FOOTWAY_TO_ROAD_METRES;
    if (!(road(last[0], last[1], reach) < reach)) return false;
    const kept = [...points];
    while (kept.length > 1) {
      const [x, z] = kept[kept.length - 1] as [number, number];
      if (road(x, z, clearance + 1) >= clearance) break;
      kept.pop();
    }
    const from = kept[kept.length - 1] as [number, number];
    const before = kept[kept.length - 2] ?? points[0] ?? from;
    // The way the line runs into the road: its last step, or out of its last point kept.
    const toward = points[kept.length] ?? from;
    const back = toward === from ? before : from;
    const length = Math.hypot(toward[0] - back[0], toward[1] - back[1]);
    if (!(length > 0)) return false;
    const ux = (toward[0] - back[0]) / length;
    const uz = (toward[1] - back[1]) / length;
    const on = alongToRoadEdge(road, from[0], from[1], ux, uz, half + FOOTWAY_TO_ROAD_METRES);
    if (on === undefined || !(on > 0.05)) return false;
    points.splice(kept.length, points.length, [from[0] + ux * on, from[1] + uz * on]);
    return true;
  };
  const end = ended();
  points.reverse();
  const start = ended();
  points.reverse();
  return { line: Float32Array.from(points.flat()), atRoad: [start, end] };
}

/**
 * The parts of the mapped crossings of the drawn road that are beside it and
 * not on it, as lines from the path each carries on to the last point off the
 * carriageway. Of a crossing of any other street there is none.
 */
function crossingApproaches(
  paths: readonly PathFeature[],
  profile: RouteProfile,
  origin: CorridorOrigin,
): Float32Array[] {
  const out: Float32Array[] = [];
  const reach = ROAD_HALF_WIDTH_METRES + CROSSING_APPROACH_METRES;
  for (const path of paths) {
    if (path.kindDetail !== 'crossing' || !isFootway(path)) continue;
    if (lineMetres(path.line) > CROSSING_MAX_METRES) continue;
    const points = resampled(path.line);
    let run: number[] = [];
    let fromRoad = false;
    for (let at = 0; at + 1 < points.length; at += 2) {
      const x = points[at] as number;
      const z = points[at + 1] as number;
      const distance = distanceToDrawnRoad(profile, origin, x, z, reach);
      if (distance < ROAD_HALF_WIDTH_METRES) {
        // With the point on the carriageway itself, which says which way it
        // runs into the road ({@link toTheRoad}) where only one is off it.
        if (run.length >= 2 && !(fromRoad && run.length === 2)) {
          out.push(Float32Array.from([...run, x, z]));
        }
        run = [x, z];
        fromRoad = true;
      } else if (distance > reach) {
        if (fromRoad && run.length >= 4) out.push(Float32Array.from(run));
        run = [];
        fromRoad = false;
      } else {
        run.push(x, z);
      }
    }
    if (fromRoad && run.length >= 4) out.push(Float32Array.from(run));
  }
  return out;
}

/** Whether an end of `line` is an end of `other`, as two mapped ways that share a node are. */
function endsMeet(line: Float32Array, other: Float32Array): boolean {
  return [0, line.length - 2].some((at) =>
    [0, other.length - 2].some(
      (end) =>
        Math.hypot(
          (line[at] as number) - (other[end] as number),
          (line[at + 1] as number) - (other[end + 1] as number),
        ) < 0.5,
    ),
  );
}

/**
 * Whether the map holds no more of each of `lines` past its first point, and
 * past its last: no other of them within {@link FOOTWAY_MEETS_METRES}, nor the
 * road, nor any other mapped path or street. Put down between lines, for a ride
 * may be moving while it is asked (#4408); and each street is read once,
 * against the ends near it, however many ends and streets the map holds.
 */
function* looseEnds(
  lines: readonly Float32Array[],
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): Steps<(readonly [boolean, boolean])[]> {
  const cell = FOOTWAY_MEETS_METRES;
  const key = (x: number, z: number): number =>
    groundCellKey(Math.floor(x / cell), Math.floor(z / cell));
  /** The points of every line, by cell: which line's, and which point. */
  const filed = new Map<number, number[]>();
  for (const [index, line] of lines.entries()) {
    yield undefined;
    for (let at = 0; at + 1 < line.length; at += 2) {
      const k = key(line[at] as number, line[at + 1] as number);
      const held = filed.get(k);
      if (held === undefined) filed.set(k, [index, at]);
      else held.push(index, at);
    }
  }
  const nearRoad = ROAD_HALF_WIDTH_METRES + FOOTWAY_MEETS_METRES;
  /** Whether an end meets no line of these, nor the road. */
  const alone = (index: number, end: 0 | 1): boolean => {
    const line = lines[index] as Float32Array;
    const own = end === 0 ? 0 : line.length - 2;
    const x = line[own] as number;
    const z = line[own + 1] as number;
    for (const dx of [-cell, 0, cell]) {
      for (const dz of [-cell, 0, cell]) {
        const held = filed.get(key(x + dx, z + dz)) ?? [];
        for (let at = 0; at < held.length; at += 2) {
          const other = lines[held[at] as number] as Float32Array;
          const point = held[at + 1] as number;
          // Its own line too, where it comes round to its own end.
          if (other === line && Math.abs(point - own) <= FOOTWAY_WEAR_METRES * 2) continue;
          const away = Math.hypot(x - (other[point] as number), z - (other[point + 1] as number));
          if (away < FOOTWAY_MEETS_METRES) return false;
        }
      }
    }
    return !(distanceToDrawnRoad(profile, origin, x, z, nearRoad) < nearRoad);
  };
  const loose: [boolean, boolean][] = [];
  const ends: LooseEnd[] = [];
  /** The ends still loose, by the cell of {@link GROUND_CELL_METRES} each is in. */
  const endsIn = new Map<number, LooseEnd[]>();
  for (const [index, line] of lines.entries()) {
    yield undefined;
    const answer: [boolean, boolean] = [alone(index, 0), alone(index, 1)];
    loose.push(answer);
    for (const end of [0, 1] as const) {
      if (!answer[end]) continue;
      const own = end === 0 ? 0 : line.length - 2;
      const found = { x: line[own] as number, z: line[own + 1] as number, answer, end };
      ends.push(found);
      const k = groundCellKey(
        Math.floor(found.x / GROUND_CELL_METRES),
        Math.floor(found.z / GROUND_CELL_METRES),
      );
      const held = endsIn.get(k);
      if (held === undefined) endsIn.set(k, [found]);
      else held.push(found);
    }
  }
  if (ends.length === 0) return loose;
  // What is mapped and not drawn as a line here: a street, and a crossing of one.
  for (const { line } of [
    ...corridor.streets,
    ...corridor.paths.filter((path) => path.kindDetail === 'crossing'),
  ]) {
    yield undefined;
    for (let at = 0; at + 3 < line.length; at += 2) {
      meetEnds(
        line[at] as number,
        line[at + 1] as number,
        line[at + 2] as number,
        line[at + 3] as number,
        ends,
        endsIn,
      );
    }
  }
  return loose;
}

/** An end of a line that nothing has been found to go on from yet, and the answer it is one half of. */
interface LooseEnd {
  readonly x: number;
  readonly z: number;
  readonly answer: [boolean, boolean];
  readonly end: 0 | 1;
}

/** Marks as met each of `ends` that the segment from `a` to `b` passes, going on from it or across it. */
function meetEnds(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ends: readonly LooseEnd[],
  endsIn: ReadonlyMap<number, readonly LooseEnd[]>,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const span = dx * dx + dz * dz;
  const meet = (near: readonly LooseEnd[]): void => {
    for (const { x, z, answer, end } of near) {
      const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < FOOTWAY_MEETS_METRES) answer[end] = false;
    }
  };
  const cellOf = (metres: number): number => Math.floor(metres / GROUND_CELL_METRES);
  const firstColumn = cellOf(Math.min(ax, bx) - FOOTWAY_MEETS_METRES);
  const lastColumn = cellOf(Math.max(ax, bx) + FOOTWAY_MEETS_METRES);
  const firstRow = cellOf(Math.min(az, bz) - FOOTWAY_MEETS_METRES);
  const lastRow = cellOf(Math.max(az, bz) + FOOTWAY_MEETS_METRES);
  // A segment over more cells than there are ends, as a hostile tile's may be
  // without bound, is asked of the ends themselves.
  if (!((lastColumn - firstColumn + 1) * (lastRow - firstRow + 1) <= ends.length)) {
    meet(ends);
    return;
  }
  for (let column = firstColumn; column <= lastColumn; column += 1) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      const near = endsIn.get(groundCellKey(column, row));
      if (near !== undefined) meet(near);
    }
  }
}

/**
 * `line` read every {@link FOOTWAY_WEAR_STEP_METRES} over the last
 * {@link FOOTWAY_WEAR_METRES} of each end that wears away, and how much of the
 * path is left at every point; `undefined` where neither end does.
 */
function wornAt(
  line: Float32Array,
  start: boolean,
  end: boolean,
): { readonly line: Float32Array; readonly left: Float32Array } | undefined {
  if (!start && !end) return undefined;
  const count = line.length / 2;
  const from = new Float32Array(count);
  for (let at = 1; at < count; at += 1) {
    from[at] =
      (from[at - 1] as number) +
      Math.hypot(
        (line[at * 2] as number) - (line[at * 2 - 2] as number),
        (line[at * 2 + 1] as number) - (line[at * 2 - 1] as number),
      );
  }
  const total = from[count - 1] as number;
  const wear = Math.min(FOOTWAY_WEAR_METRES, total / (start && end ? 2 : 1));
  const leftAt = (metres: number): number =>
    Math.min(1, start ? metres / wear : 1, end ? (total - metres) / wear : 1);
  const points: number[] = [line[0] as number, line[1] as number];
  const left: number[] = [leftAt(0)];
  for (let at = 1; at < count; at += 1) {
    const a = from[at - 1] as number;
    const b = from[at] as number;
    const wearing = Math.min(leftAt(a), leftAt(b)) < 1;
    const steps = wearing ? Math.max(1, Math.ceil((b - a) / FOOTWAY_WEAR_STEP_METRES)) : 1;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      for (const axis of [0, 1]) {
        const p = line[at * 2 - 2 + axis] as number;
        points.push(p + ((line[at * 2 + axis] as number) - p) * t);
      }
      left.push(leftAt(a + (b - a) * t));
    }
  }
  return { line: Float32Array.from(points), left: Float32Array.from(left) };
}

/** How far out an edge is where `left` of the path is left: narrowing, and ragged by where it is. */
function wornHalf(half: number, left: number, x: number, z: number): number {
  if (left >= 1) return half;
  const ragged = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  const swing = (ragged - Math.floor(ragged) - 0.5) * 0.5 * (1 - left);
  const narrow = FOOTWAY_WEAR_LEFT + (1 - FOOTWAY_WEAR_LEFT) * left;
  return half * Math.max(FOOTWAY_WEAR_LEFT / 2, narrow + swing * narrow);
}

// --- The ribbons as ground a tree keeps off ---------------------------------

/**
 * A corridor's footways as ground nothing is planted on — #4631: every
 * ribbon the corridor may ever draw, and not the pieces one frame has in
 * view. A frame draws the footways within {@link FOOTWAY_DRAW_METRES} of the
 * camera while its scenery reaches twice as far, so a tree cleared off the
 * pieces in view would stand on a footway until the rider came within that
 * reach and vanish there. Asked of the whole corridor, it is never planted.
 */
export interface FootwayGround {
  /** Whether the corridor has any footway to keep off at all. */
  readonly any: boolean;
  /**
   * How far `(x, z)` is from the edge of the nearest footway's ribbon, in
   * metres — 0 or less on one. Exact wherever the answer is under `reach`,
   * and `Infinity` where no ribbon is that near.
   */
  distance(x: number, z: number, reach: number): number;
}

/** No footway: a ride with no corridor, or with the footways' lever off. */
export const NO_FOOTWAY_GROUND: FootwayGround = Object.freeze({
  any: false,
  distance: (): number => Number.POSITIVE_INFINITY,
});

/** The side of one cell of {@link footwayGround}'s index, in metres: **16**. */
const GROUND_CELL_METRES = 16;

function groundCellKey(column: number, row: number): number {
  return (column + 0x8000) * 0x1_0000 + (row + 0x8000);
}

/** Every segment of a corridor's ribbons, and the cells each touches. */
interface GroundIndex {
  /** Five floats a segment: `ax, az, bx, bz` and the ribbon's half-width. */
  readonly segments: Float32Array;
  readonly cells: ReadonlyMap<number, readonly number[]>;
}

/** Indexes `chunks`, put down after each. */
function* groundIndexSteps(chunks: readonly Chunk[]): Steps<GroundIndex> {
  const flat: number[] = [];
  const cells = new Map<number, number[]>();
  for (const chunk of chunks) {
    const half = FOOTWAY_SURFACE_WIDTHS[chunk.kind] / 2;
    const points = chunk.points;
    for (let at = 0; at + 3 < points.length; at += 2) {
      const ax = points[at] as number;
      const az = points[at + 1] as number;
      const bx = points[at + 2] as number;
      const bz = points[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const segment = flat.length / 5;
      flat.push(ax, az, bx, bz, half);
      const lastColumn = Math.floor((Math.max(ax, bx) + half) / GROUND_CELL_METRES);
      const lastRow = Math.floor((Math.max(az, bz) + half) / GROUND_CELL_METRES);
      const firstRow = Math.floor((Math.min(az, bz) - half) / GROUND_CELL_METRES);
      for (
        let column = Math.floor((Math.min(ax, bx) - half) / GROUND_CELL_METRES);
        column <= lastColumn;
        column += 1
      ) {
        for (let row = firstRow; row <= lastRow; row += 1) {
          const key = groundCellKey(column, row);
          const cell = cells.get(key);
          if (cell === undefined) cells.set(key, [segment]);
          else cell.push(segment);
        }
      }
    }
    yield undefined;
  }
  return { segments: Float32Array.from(flat), cells };
}

/** Builds and keeps what {@link footwayGround} answers from, put down between ribbons — #4408. */
export function* footwayGroundSteps(...asked: Parameters<typeof surfacesSteps>): Steps<void> {
  if (asked[0].paths.length === 0) return;
  const surfaces = yield* surfacesSteps(...asked);
  surfaces.groundIndex ??= yield* groundIndexSteps(surfaces.chunks);
}

/**
 * `corridor`'s footways as {@link FootwayGround}, built once a corridor,
 * profile and mask with its surfaces and indexed the first time it is asked
 * a distance, or before by {@link footwayGroundSteps}: every segment of
 * every ribbon, in a grid of {@link GROUND_CELL_METRES} cells, so an answer reads the few segments in
 * the cells its reach touches. A corridor with no mapped footway — an
 * open-world ride's — is {@link NO_FOOTWAY_GROUND}, and reads nothing.
 *
 * ⚠️ **Every ribbon's whole line**, whether or not a point of it is drawn
 * ({@link planOfChunk}'s `kept`): a point left undrawn is on a carriageway
 * or on water, where nothing is planted either.
 */
export function footwayGround(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): FootwayGround {
  if (corridor.paths.length === 0) return NO_FOOTWAY_GROUND;
  const surfaces = surfacesOf(corridor, profile, origin, seed, land);
  if (surfaces.ground !== undefined) return surfaces.ground;
  if (surfaces.chunks.length === 0) {
    surfaces.ground = NO_FOOTWAY_GROUND;
    return NO_FOOTWAY_GROUND;
  }
  const ground: FootwayGround = {
    any: true,
    distance(x, z, reach) {
      const { segments: s, cells } = (surfaces.groundIndex ??= finished(
        groundIndexSteps(surfaces.chunks),
      ));
      let least = Number.POSITIVE_INFINITY;
      const lastColumn = Math.floor((x + reach) / GROUND_CELL_METRES);
      const lastRow = Math.floor((z + reach) / GROUND_CELL_METRES);
      const firstRow = Math.floor((z - reach) / GROUND_CELL_METRES);
      for (
        let column = Math.floor((x - reach) / GROUND_CELL_METRES);
        column <= lastColumn;
        column += 1
      ) {
        for (let row = firstRow; row <= lastRow; row += 1) {
          const cell = cells.get(groundCellKey(column, row));
          if (cell === undefined) continue;
          for (const segment of cell) {
            const ax = s[segment * 5] as number;
            const az = s[segment * 5 + 1] as number;
            const dx = (s[segment * 5 + 2] as number) - ax;
            const dz = (s[segment * 5 + 3] as number) - az;
            const span = dx * dx + dz * dz;
            const t =
              span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
            const off =
              Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - (s[segment * 5 + 4] as number);
            if (off < least) least = off;
          }
        }
      }
      return least < reach ? least : Number.POSITIVE_INFINITY;
    },
  };
  surfaces.ground = ground;
  return ground;
}

// --- Zebras ---------------------------------------------------------------

/** How far apart a crossing's line is read, in metres: **1**. */
const CROSSING_STEP_METRES = 1;

/**
 * A crossing longer than this, in metres (**100**), is not read: a mapped
 * crossing spans a carriageway, and reading a hostile tile's kilometre-long
 * "crossing" a metre at a time would be work without bound.
 */
export const CROSSING_MAX_METRES = 100;

/** How long a line is, in metres; `+Infinity` with a coordinate that is not finite. */
function lineMetres(line: Float32Array): number {
  let total = 0;
  for (let at = 0; at + 3 < line.length; at += 2) {
    total += Math.hypot(
      (line[at + 2] as number) - (line[at] as number),
      (line[at + 3] as number) - (line[at + 1] as number),
    );
  }
  return Number.isFinite(total) ? total : Number.POSITIVE_INFINITY;
}

/**
 * The route distances at which a mapped `crossing` crosses the drawn road:
 * wherever two consecutive points of its line, each within the carriageway and
 * a few metres of it, lie on opposite sides of the same stretch. Two within
 * {@link ZEBRA_MERGE_METRES} of each other are one, so a crossing mapped as two
 * ways is one zebra. Sorted along the route.
 */
export function zebraAlongs(
  paths: readonly PathFeature[],
  profile: RouteProfile,
  origin: CorridorOrigin,
): number[] {
  const reach = ROAD_HALF_WIDTH_METRES + 4;
  const alongs: number[] = [];
  for (const path of paths) {
    if (path.kindDetail !== 'crossing' || !isFootway(path)) continue;
    if (lineMetres(path.line) > CROSSING_MAX_METRES) continue;
    const line = path.line;
    let before: { along: number; lateral: number } | undefined;
    for (let at = 0; at + 3 < line.length; at += 2) {
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const bx = line[at + 2] as number;
      const bz = line[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) break;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / CROSSING_STEP_METRES));
      for (let step = at === 0 ? 0 : 1; step <= steps; step += 1) {
        const x = ax + ((bx - ax) * step) / steps;
        const z = az + ((bz - az) * step) / steps;
        const near = nearestOnDrawnRoad(profile, origin, x, z, reach);
        if (
          near !== undefined &&
          before !== undefined &&
          Math.sign(near.lateral) !== Math.sign(before.lateral) &&
          Math.abs(near.along - before.along) < ZEBRA_LENGTH_METRES
        ) {
          const share =
            Math.abs(before.lateral) / (Math.abs(before.lateral) + Math.abs(near.lateral));
          alongs.push(before.along + (near.along - before.along) * (share > 0 ? share : 0));
        }
        before = near;
      }
    }
  }
  alongs.sort((a, b) => a - b);
  const merged: number[] = [];
  for (const along of alongs) {
    const last = merged[merged.length - 1];
    if (last !== undefined && along - last < ZEBRA_MERGE_METRES) continue;
    merged.push(along);
  }
  return merged;
}

/** The zebra at `along`, its stripes laid across the drawn road. */
function zebraAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  along: number,
): Zebra | undefined {
  const start = Math.max(0, along - ZEBRA_LENGTH_METRES / 2);
  const end = Math.min(profile.totalDistance, along + ZEBRA_LENGTH_METRES / 2);
  const from = drawnRoadFrame(profile, origin, start);
  const to = drawnRoadFrame(profile, origin, end);
  const middle = drawnRoadFrame(profile, origin, along);
  if (from === undefined || to === undefined || middle === undefined) return undefined;
  const fromY = terrainHeightAt(profile, origin, seed, start, 0, land) + ZEBRA_LIFT_METRES;
  const toY = terrainHeightAt(profile, origin, seed, end, 0, land) + ZEBRA_LIFT_METRES;
  const colour = linearColour(FOOTWAY_SURFACE_COLOURS.crossing);
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const pitch = 2 * ZEBRA_STRIPE_METRES;
  for (let stripe = 0; stripe < ZEBRA_STRIPES; stripe += 1) {
    const centre = (stripe - (ZEBRA_STRIPES - 1) / 2) * pitch;
    const first = positions.length / 3;
    for (const [frame, y] of [
      [from, fromY],
      [to, toY],
    ] as const) {
      for (const lateral of [centre - ZEBRA_STRIPE_METRES / 2, centre + ZEBRA_STRIPE_METRES / 2]) {
        positions.push(frame.x + frame.normalX * lateral, y, frame.z + frame.normalZ * lateral);
        colours.push(colour[0], colour[1], colour[2]);
      }
    }
    quad(indices, first);
  }
  return {
    piece: {
      kind: 'crossing',
      positions: Float32Array.from(positions),
      colours: Float32Array.from(colours),
      indices: Uint32Array.from(indices),
      revision: 0,
    },
    x: middle.x,
    z: middle.z,
    triangles: ZEBRA_STRIPES * 2,
  };
}

/**
 * Two triangles over four vertices from `first`: the near pair, then the far
 * pair, each left then right — wound so the face looks up.
 */
function quad(indices: number[], first: number): void {
  indices.push(first, first + 1, first + 2, first + 1, first + 3, first + 2);
}

// --- Ribbons --------------------------------------------------------------

/** `chunk`'s edges and clearances in plan, read the first time it is wanted. */
function planOfChunk(chunk: Chunk, surfaces: Surfaces): ChunkPlan {
  if (chunk.plan !== undefined) return chunk.plan;
  const points = chunk.points;
  const count = points.length / 2;
  const half = FOOTWAY_SURFACE_WIDTHS[chunk.kind] / 2;
  const clearance = ROAD_HALF_WIDTH_METRES + half;
  const left = new Float32Array(count * 2);
  const right = new Float32Array(count * 2);
  const kept = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const x = points[index * 2] as number;
    const z = points[index * 2 + 1] as number;
    // The line's heading here, over its neighbours.
    const before = Math.max(0, index - 1);
    const after = Math.min(count - 1, index + 1);
    const dx = (points[after * 2] as number) - (points[before * 2] as number);
    const dz = (points[after * 2 + 1] as number) - (points[before * 2 + 1] as number);
    const length = Math.hypot(dx, dz);
    const nx = length > 0 ? -dz / length : 0;
    const nz = length > 0 ? dx / length : 0;
    const worn = chunk.worn?.[index] ?? 1;
    const out = [-1, 1].map((side) => {
      const reach = side * wornHalf(half, worn, x * side, z);
      return [x + nx * reach, z + nz * reach] as [number, number];
    }) as [[number, number], [number, number]];
    // #4876: at the road each corner is on its edge, which the middle's clearance keeps the rest off.
    const mouth =
      (index === 0 && chunk.atRoad[0]) || (index === count - 1 && chunk.atRoad[1]) ? length : 0;
    let clear = surfaces.road(x, z, clearance + 1) >= clearance;
    if (mouth > 0) {
      const way = (index === 0 ? -1 : 1) / length;
      clear = out.every((corner) => {
        const on = alongToRoadEdge(
          surfaces.road,
          corner[0],
          corner[1],
          dx * way,
          dz * way,
          FOOTWAY_MOUTH_METRES,
        );
        if (on === undefined) return false;
        corner[0] += dx * way * on;
        corner[1] += dz * way * on;
        return true;
      });
    }
    left.set(out[0], index * 2);
    right.set(out[1], index * 2);
    clear &&= length > 0 && surfaces.land.classAt(x, z) !== 'water';
    kept[index] = clear ? 1 : 0;
  }
  chunk.plan = { left, right, kept };
  return chunk.plan;
}

/**
 * Whether ground read this frame covers the same points as the ground a piece
 * was laid on: none is over ground in one and not the other. What the piece's
 * shape rests on; a change here builds the piece again.
 */
function sameCover(held: Float64Array, now: Float64Array): boolean {
  if (held.length !== now.length) return false;
  for (let index = 0; index < now.length; index += 1) {
    if (Number.isNaN(held[index]) !== Number.isNaN(now[index])) return false;
  }
  return true;
}

/**
 * Whether every point of `now` that has ground is within
 * {@link FOOTWAY_GROUND_HOLD_METRES} of `held`'s, the two {@link sameCover}.
 */
function withinHold(held: Float64Array, now: Float64Array): boolean {
  for (let index = 0; index < now.length; index += 1) {
    const b = now[index] as number;
    if (
      !Number.isNaN(b) &&
      !(Math.abs((held[index] as number) - b) <= FOOTWAY_GROUND_HOLD_METRES)
    ) {
      return false;
    }
  }
  return true;
}

/** Whether a chunk's box meets a street's pavements' box. */
function meets(chunk: Chunk, bands: PavementBands): boolean {
  return (
    chunk.maxX >= bands.minX &&
    chunk.minX <= bands.maxX &&
    chunk.maxZ >= bands.minZ &&
    chunk.minZ <= bands.maxZ
  );
}

/**
 * `chunk` drawn on `heights` — the ground under its left edge's points, then
 * its right's, `NaN` where none — and cut wherever it is on one of `streets`'
 * pavements (#1620); `undefined` if nothing is left.
 */
function pieceOf(
  chunk: Chunk,
  plan: ChunkPlan,
  streets: readonly VillageStreet[],
  heights: Float64Array,
): FootwayPiece | undefined {
  const met = streets.filter((street) => meets(chunk, pavementBands(street)));
  const bands = met.map(pavementBands);
  const known = chunk.cut;
  if (
    known !== undefined &&
    known.streets.length === met.length &&
    known.streets.every((street, index) => street === met[index]) &&
    sameCover(known.heights, heights)
  ) {
    if (known.piece === undefined || withinHold(known.heights, heights)) return known.piece;
    // #4333: the same ground cover, the ground itself moved: the same piece, its heights rewritten.
    const piece = known.piece;
    const positions = piece.positions;
    for (let vertex = 0; vertex < known.from.length; vertex += 1) {
      const from = heights[known.from[vertex] as number] as number;
      const to = heights[known.to[vertex] as number] as number;
      positions[vertex * 3 + 1] =
        from + (to - from) * (known.along[vertex] as number) + FOOTWAY_LIFT_METRES;
    }
    known.heights.set(heights);
    piece.revision += 1;
    return piece;
  }
  const count = chunk.points.length / 2;
  const on = new Uint8Array(count);
  if (bands.length > 0) {
    for (let index = 0; index < count; index += 1) {
      const x = chunk.points[index * 2] as number;
      const z = chunk.points[index * 2 + 1] as number;
      const l = index * 2;
      on[index] =
        onPavement(bands, x, z) ||
        onPavement(bands, plan.left[l] as number, plan.left[l + 1] as number) ||
        onPavement(bands, plan.right[l] as number, plan.right[l + 1] as number)
          ? 1
          : 0;
    }
  }
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const along: number[] = [];
  const surface = linearColour(FOOTWAY_SURFACE_COLOURS[chunk.kind]);
  const shade = linearColour(STEP_SHADE_COLOUR);
  const worn = linearColour(FOOTWAY_WORN_COLOUR);
  /** #4876: the surface at a point, most of the way to trodden grass where the path has worn away. */
  const wornColour = (index: number): readonly number[] => {
    const left = chunk.worn?.[index] ?? 1;
    return surface.map((channel, at) => channel + ((worn[at] as number) - channel) * (1 - left));
  };
  // #4333: a point is drawn only over ground, at its edges' own.
  const laid = (index: number): boolean =>
    plan.kept[index] === 1 &&
    !Number.isNaN(heights[index]) &&
    !Number.isNaN(heights[count + index]);
  const corner = (
    edge: Float32Array,
    first: number,
    index: number,
    t: number,
    nextIndex: number,
  ): number[] => {
    const a = index * 2;
    const b = nextIndex * 2;
    const low = heights[first + index] as number;
    const high = heights[first + nextIndex] as number;
    from.push(first + index);
    to.push(first + nextIndex);
    along.push(t);
    return [
      (edge[a] as number) + ((edge[b] as number) - (edge[a] as number)) * t,
      low + (high - low) * t + FOOTWAY_LIFT_METRES,
      (edge[a + 1] as number) + ((edge[b + 1] as number) - (edge[a + 1] as number)) * t,
    ];
  };
  for (let index = 0; index + 1 < count; index += 1) {
    const next = index + 1;
    if (!laid(index) || !laid(next) || on[index] === 1 || on[next] === 1) continue;
    const metres = Math.hypot(
      (chunk.points[next * 2] as number) - (chunk.points[index * 2] as number),
      (chunk.points[next * 2 + 1] as number) - (chunk.points[index * 2 + 1] as number),
    );
    const treads = chunk.kind === 'steps' ? segmentTriangles('steps', metres) / 2 : 1;
    for (let tread = 0; tread < treads; tread += 1) {
      const colour = chunk.kind === 'steps' && tread % 2 === 1 ? shade : surface;
      const first = positions.length / 3;
      for (const t of [tread / treads, (tread + 1) / treads]) {
        positions.push(
          ...corner(plan.left, 0, index, t, next),
          ...corner(plan.right, count, index, t, next),
        );
        const here = chunk.worn === undefined ? colour : wornColour(t === 0 ? index : next);
        colours.push(...here, ...here);
      }
      quad(indices, first);
    }
  }
  const piece: FootwayPiece | undefined =
    indices.length === 0
      ? undefined
      : {
          kind: chunk.kind,
          positions: Float32Array.from(positions),
          colours: Float32Array.from(colours),
          indices: Uint32Array.from(indices),
          revision: 0,
        };
  chunk.cut = {
    streets: met,
    heights: Float64Array.from(heights),
    piece,
    from: Uint16Array.from(from),
    to: Uint16Array.from(to),
    along: Float32Array.from(along),
  };
  return piece;
}

/** How far `(x, z)` is from a box, in plan: 0 inside it. */
function boxDistance(
  box: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
  },
  x: number,
  z: number,
): number {
  const dx = Math.max(box.minX - x, 0, x - box.maxX);
  const dz = Math.max(box.minZ - z, 0, z - box.maxZ);
  return Math.hypot(dx, dz);
}

/**
 * The footway surfaces and zebras a frame draws round the camera at
 * `(cameraX, cameraZ)`: every chunk and zebra within
 * {@link FOOTWAY_DRAW_METRES}, nearest first up to
 * {@link FOOTWAY_FRAME_TRIANGLES}, each chunk cut off `streets`' pavements
 * (#1620), and laid on `ground`, this frame's ground mesh (#4333). Returned in
 * the corridor's own order — the zebras, then the chunks — and as the same
 * objects while the same are in reach on the same ground, so the renderer
 * rebuilds its mesh only when the set changes. @see the header
 */
export function footwaysInView(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  cameraX: number,
  cameraZ: number,
  streets: readonly VillageStreet[],
  /**
   * #4333: this frame's ground (`landform.ts` §`terrainCorridor`), which every
   * ribbon is laid on. Required, so no caller can draw a footway on the
   * nearest stretch's ground instead.
   */
  ground: TerrainMesh,
  /** #4974: how far off they are drawn, further where a film shot looks back (`SceneInput.behindMetres`). */
  reachMetres: number = FOOTWAY_DRAW_METRES,
): readonly FootwayPiece[] {
  // #3107: a corridor with no mapped footway — an open-world ride's, which
  // carries streets alone — has no surface and no zebra, and is not read for
  // its junctions to keep them off: that reading is every street of it.
  if (corridor.paths.length === 0) return NO_FOOTWAYS;
  const surfaces = surfacesOf(corridor, profile, origin, seed, land);
  const candidates: { order: number; distance: number; triangles: number }[] = [];
  surfaces.zebras.forEach((zebra, order) => {
    const distance = Math.hypot(zebra.x - cameraX, zebra.z - cameraZ);
    if (distance <= reachMetres) candidates.push({ order, distance, triangles: zebra.triangles });
  });
  const zebraCount = surfaces.zebras.length;
  surfaces.chunks.forEach((chunk, index) => {
    const distance = boxDistance(chunk, cameraX, cameraZ);
    if (distance <= reachMetres) {
      candidates.push({ order: zebraCount + index, distance, triangles: chunk.triangles });
    }
  });
  if (candidates.length === 0) return NO_FOOTWAYS;
  candidates.sort((a, b) => a.distance - b.distance || a.order - b.order);
  const chosen: number[] = [];
  let triangles = 0;
  for (const candidate of candidates) {
    if (triangles + candidate.triangles > FOOTWAY_FRAME_TRIANGLES) continue;
    triangles += candidate.triangles;
    chosen.push(candidate.order);
  }
  chosen.sort((a, b) => a - b);
  // #4333: every chosen chunk's edge points, read off this frame's ground in one pass.
  let points = 0;
  for (const order of chosen) {
    if (order >= zebraCount) points += (surfaces.chunks[order - zebraCount] as Chunk).points.length;
  }
  if (groundPoints.length < points * 2) groundPoints = new Float64Array(points * 2);
  if (groundHeights.length < points) groundHeights = new Float64Array(points);
  let at = 0;
  for (const order of chosen) {
    if (order < zebraCount) continue;
    const chunk = surfaces.chunks[order - zebraCount] as Chunk;
    const plan = planOfChunk(chunk, surfaces);
    groundPoints.set(plan.left, at);
    groundPoints.set(plan.right, at + plan.left.length);
    at += plan.left.length * 2;
  }
  groundHeightsUnder(ground, groundPoints.subarray(0, at), groundHeights);
  const pieces: FootwayPiece[] = [];
  let read = 0;
  for (const order of chosen) {
    if (order < zebraCount) {
      pieces.push((surfaces.zebras[order] as Zebra).piece);
      continue;
    }
    const chunk = surfaces.chunks[order - zebraCount] as Chunk;
    const count = chunk.points.length;
    const piece = pieceOf(
      chunk,
      planOfChunk(chunk, surfaces),
      streets,
      groundHeights.subarray(read, read + count),
    );
    read += count;
    if (piece !== undefined) pieces.push(piece);
  }
  return pieces;
}

/**
 * The points {@link footwaysInView} reads the ground under, and what it read:
 * lent, grown to the most a frame has asked, never shrunk.
 */
let groundPoints = new Float64Array(0);
let groundHeights = new Float64Array(0);

/**
 * How many triangles `pieces` draw.
 *
 * @test-facing read by `footway-surfaces.test.ts` and `realistic-textures.test.ts`, which
 * hold the frame's cap and the belt's mesh to it; the renderer counts its own buffers
 */
export function footwayTriangles(pieces: readonly FootwayPiece[]): number {
  return pieces.reduce((sum, piece) => sum + piece.indices.length / 3, 0);
}
