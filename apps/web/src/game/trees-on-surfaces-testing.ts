// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The census of trees and shrubs standing on something a person walks,
 * rides or drives on** — #4631. A ride is ridden a step at a time, each frame
 * is built as the renderer is handed it (`scene.ts` §`sceneFrame`), and every
 * tree and shrub in it is measured against every surface the same frame
 * draws.
 *
 * ## Which trees: every one the frame carries, whoever placed it
 *
 * {@link treesIn} walks the WHOLE frame and takes every object in it that is
 * a tree or a shrub by its `kind` and stands somewhere (`x`, `z`), not the
 * one list (`SceneFrame.scatter`) today's placers happen to share. So a new
 * placer that hands the renderer its trees by a field of its own is measured
 * the day it is written, with no list here to remember to add it to.
 *
 * ## Which source: asked of the placers themselves
 *
 * {@link sourceOf} asks each placer whether a tree is one of its own:
 * `street-trees.ts` and `town-trees.ts` by the trees they hand back for the
 * frame's own streets and stretch of road (each keeps them, so asking is a
 * lookup), `lot-gardens.ts` by the one other thing planted in a garden, and
 * `scatter.ts` by everything grown rather than planted. A tree the scene
 * moved off a footway (`walked-ground.ts`) is still its placer's: each
 * placer's trees are asked where the scene's own check stands them
 * ({@link keysOf}). A planted tree none of them owns is `unknown`, which
 * `trees-on-surfaces.test.ts` fails on: a new source has to be named here
 * before its trees are counted as anyone's.
 *
 * ## Which surfaces
 *
 * | surface | read from |
 * |---|---|
 * | the ridden road, every pass of it | `road-grid.ts` §`distanceToDrawnRoad`: the WHOLE drawn route, so both passes of an out-and-back and every leg of a loop |
 * | side streets, junction mouths, nearby streets, ways out, unpaved tracks, railway track | `SceneFrame.sideRoads`, by `Junction.source` |
 * | mapped footways, cycleways, park paths, steps and crossings | `SceneFrame.footways`, each piece's own triangles |
 * | pavements and door paths | `SceneFrame.streets`, each mesh's own triangles |
 * | driveways and shop aprons | the mapped buildings' plans |
 *
 * ⚠️ **No car park**: no parking polygon reaches the archive's corridor
 * (`footprint-buildings.ts` says so where it drops the issue's parking half),
 * so the map data has none to stand a tree on. A parking aisle is a `service`
 * street, and is measured as one.
 *
 * A **`-testing.ts`**: test support, which `check-wiring.mjs` §`isTestSupport`
 * reads by the suffix. Nothing that ships imports it.
 */

import { metres } from '@onyourleft/domain';

import { distanceToSideRoads, type Junction } from './cross-streets';
import { footwayGround, NO_FOOTWAY_GROUND, type FootwaySurfaceKind } from './footway-surfaces';
import { NO_LAND_CLASS } from './land-class';
import { insideRing, squaredToRing, type MappedBuildings } from './mapped-buildings';
import type { SceneFrame } from './port';
import { distanceToDrawnRoad } from './road-grid';
import { scatterSeed, type ScatterItem } from './scatter';
import { drawnScale } from './scenery-plan';
import { sceneFrame, type SceneInput } from './scene';
import { urbanOfTown } from './settlements';
import { atStartLine } from './simulation';
import { standsOnPavement, streetTreesAt } from './street-trees';
import { ROAD_WIDTH_METRES, type CorridorPoint } from './terrain';
import { townTreesAt } from './town-trees';
import { clearOfWalkedGround } from './walked-ground';

/** The kinds this census counts: every tree, and the shrub. */
export const TREE_KINDS: ReadonlySet<string> = new Set(['tree-broadleaf', 'tree-conifer', 'shrub']);

/** Who placed a tree. `unknown` is a planted tree no placer owns: a source this file was not told of. */
export type TreeSource =
  'scatter.ts' | 'street-trees.ts' | 'town-trees.ts' | 'lot-gardens.ts' | 'unknown';

/** Every source there is, in the table's order. */
export const TREE_SOURCES: readonly TreeSource[] = [
  'scatter.ts',
  'street-trees.ts',
  'town-trees.ts',
  'lot-gardens.ts',
  'unknown',
];

/** A surface a person walks, rides or drives on, as the table names it. */
export type SurfaceName =
  | 'ridden road'
  | 'junction arm'
  | 'village crossroads'
  | 'nearby street or way out'
  | 'unpaved track'
  | 'railway track'
  | FootwaySurfaceKind
  | 'pavement'
  | 'door path'
  | 'driveway'
  | 'shop apron';

/** Every surface, in the table's order. */
export const SURFACE_NAMES: readonly SurfaceName[] = [
  'ridden road',
  'junction arm',
  'village crossroads',
  'nearby street or way out',
  'unpaved track',
  'railway track',
  'footway',
  'cycleway',
  'park-path',
  'steps',
  'crossing',
  'pavement',
  'door path',
  'driveway',
  'shop apron',
];

const SIDE_ROAD_SURFACE: Readonly<Record<Junction['source'], SurfaceName>> = {
  mapped: 'junction arm',
  village: 'village crossroads',
  street: 'nearby street or way out',
  unpaved: 'unpaved track',
  rail: 'railway track',
  // #4796: a turning place is the end of the ridden road itself.
  turning: 'ridden road',
};

/** How far off a surface's edge a tree is still measured, metres: past it, it is simply clear. */
export const CENSUS_REACH_METRES = 8;

/** A tree or shrub a frame carries. */
export interface FrameTree {
  readonly kind: string;
  readonly x: number;
  readonly z: number;
  readonly item: ScatterItem;
}

/** Subtrees of a frame found to hold no tree, so the next frame's walk passes them over. */
const barren = new WeakSet<object>();

/**
 * Every tree and shrub anywhere in `frame`: each object whose `kind` is one
 * of {@link TREE_KINDS} and which has an `x` and a `z`. @see the header
 */
export function treesIn(frame: SceneFrame): readonly FrameTree[] {
  const found: FrameTree[] = [];
  const walk = (value: unknown, depth: number): boolean => {
    if (typeof value !== 'object' || value === null) return false;
    if (ArrayBuffer.isView(value) || value instanceof Map || value instanceof Set) return false;
    if (barren.has(value)) return false;
    if (depth > 12) return false;
    if (Array.isArray(value)) {
      let any = false;
      for (const each of value) if (walk(each, depth + 1)) any = true;
      if (!any && Object.isFrozen(value)) barren.add(value);
      return any;
    }
    const record = value as Record<string, unknown>;
    if (
      typeof record.kind === 'string' &&
      TREE_KINDS.has(record.kind) &&
      typeof record.x === 'number' &&
      typeof record.z === 'number'
    ) {
      found.push({
        kind: record.kind,
        x: record.x,
        z: record.z,
        item: value as ScatterItem,
      });
      return true;
    }
    let any = false;
    for (const key of Object.keys(record)) if (walk(record[key], depth + 1)) any = true;
    // An item with no tree in it never grows one: a frame's own lists are new each frame.
    if (!any) barren.add(value);
    return any;
  };
  walk(frame, 0);
  return found;
}

/** Where a tree stands, to a centimetre: what tells one tree from another across frames. */
export function treeKey(tree: { readonly x: number; readonly z: number }): string {
  return `${String(Math.round(tree.x * 100))},${String(Math.round(tree.z * 100))}`;
}

/** A ride the census rides: everything `sceneFrame` is handed but where the rider is. */
export type CensusInput = Omit<SceneInput, 'state'>;

/** The frame at `distance` metres of `input`'s ride. */
export function censusFrame(input: CensusInput, distance: number): SceneFrame {
  const start = atStartLine(input.profile);
  return sceneFrame({
    ...input,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
  });
}

/**
 * Whose `tree` is, asked of the placers: `streets` and `town` are where the
 * trees `street-trees.ts` and `town-trees.ts` hand back for the frame stand
 * ({@link keysOf}).
 */
function sourceOf(
  tree: FrameTree,
  streets: ReadonlySet<string>,
  town: ReadonlySet<string>,
): TreeSource {
  const key = treeKey(tree);
  if (streets.has(key)) return 'street-trees.ts';
  if (town.has(key)) return 'town-trees.ts';
  const setting = tree.item.setting;
  // The one other thing planted in a garden: a procedural lot's.
  if (setting === 'garden') return 'lot-gardens.ts';
  // Planted on a street by nobody this file knows.
  if (setting === 'street') return 'unknown';
  return 'scatter.ts';
}

/** A mesh's triangles in plan, and the box round them. */
interface PlanTriangles {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  /** Six floats a triangle: `ax, az, bx, bz, cx, cz`. */
  readonly triangles: Float64Array;
}

const planOf = new WeakMap<object, PlanTriangles>();

function planTriangles(
  owner: object,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): PlanTriangles {
  const cached = planOf.get(owner);
  if (cached !== undefined) return cached;
  const triangles = new Float64Array(indices.length * 2);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let at = 0; at < indices.length; at += 1) {
    const vertex = indices[at] as number;
    const x = positions[vertex * 3] as number;
    const z = positions[vertex * 3 + 2] as number;
    triangles[at * 2] = x;
    triangles[at * 2 + 1] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const plan = { minX, maxX, minZ, maxZ, triangles };
  planOf.set(owner, plan);
  return plan;
}

function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const length = dx * dx + dz * dz;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** How far `(x, z)` is from `plan`'s triangles in plan: 0 on one, `Infinity` past the reach. */
function distanceToTriangles(plan: PlanTriangles, x: number, z: number): number {
  const reach = CENSUS_REACH_METRES;
  if (
    x < plan.minX - reach ||
    x > plan.maxX + reach ||
    z < plan.minZ - reach ||
    z > plan.maxZ + reach
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const t = plan.triangles;
  let least = Number.POSITIVE_INFINITY;
  for (let at = 0; at + 5 < t.length; at += 6) {
    const ax = t[at] as number;
    const az = t[at + 1] as number;
    const bx = t[at + 2] as number;
    const bz = t[at + 3] as number;
    const cx = t[at + 4] as number;
    const cz = t[at + 5] as number;
    const ab = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const bc = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const ca = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    // On it: the same side of all three edges, and a triangle with an area (a kerb's face has none in plan).
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (
      Math.abs(area) > 1e-6 &&
      ((ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0))
    ) {
      return 0;
    }
    const d = Math.min(
      toSegment(x, z, ax, az, bx, bz),
      toSegment(x, z, bx, bz, cx, cz),
      toSegment(x, z, cx, cz, ax, az),
    );
    if (d < least) least = d;
  }
  return least;
}

function distanceToRing(ring: Float32Array, x: number, z: number): number {
  if (ring.length === 0) return Number.POSITIVE_INFINITY;
  if (insideRing(ring, x, z)) return 0;
  return Math.sqrt(squaredToRing(ring, x, z));
}

/** The mapped plans with paving, and a box round each one's paving. */
interface Paved {
  readonly driveway: Float32Array;
  readonly apron: Float32Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const pavedOf = new WeakMap<MappedBuildings, readonly Paved[]>();

function pavedPlans(buildings: MappedBuildings): readonly Paved[] {
  let paved = pavedOf.get(buildings);
  if (paved !== undefined) return paved;
  const found: Paved[] = [];
  for (const plan of buildings.plans) {
    if (plan.driveway.length === 0 && plan.apron.length === 0) continue;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (const ring of [plan.driveway, plan.apron]) {
      for (let at = 0; at + 1 < ring.length; at += 2) {
        const x = ring[at] as number;
        const z = ring[at + 1] as number;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    found.push({ driveway: plan.driveway, apron: plan.apron, minX, maxX, minZ, maxZ });
  }
  paved = found;
  pavedOf.set(buildings, paved);
  return paved;
}

/**
 * How far `(x, z)` stands from the edge of each surface `frame` draws, in
 * metres — 0 or less on it — for every surface within
 * {@link CENSUS_REACH_METRES}. `input` is the ride the frame was built from.
 */
export function surfacesNear(
  frame: SceneFrame,
  input: CensusInput,
  x: number,
  z: number,
): ReadonlyMap<SurfaceName, number> {
  const near = new Map<SurfaceName, number>();
  const note = (surface: SurfaceName, distance: number): void => {
    if (!(distance <= CENSUS_REACH_METRES)) return;
    const held = near.get(surface);
    if (held === undefined || distance < held) near.set(surface, distance);
  };
  const half = ROAD_WIDTH_METRES / 2;
  // Every pass of the drawn road: the whole route's, not this frame's stretch.
  note(
    'ridden road',
    distanceToDrawnRoad(input.profile, input.origin, x, z, half + CENSUS_REACH_METRES) - half,
  );
  for (const road of frame.sideRoads) {
    note(SIDE_ROAD_SURFACE[road.junction.source], distanceToSideRoads([road], x, z));
  }
  for (const piece of frame.footways) {
    note(
      piece.kind,
      distanceToTriangles(planTriangles(piece, piece.positions, piece.indices), x, z),
    );
  }
  for (const street of frame.streets) {
    const pavement = street.pavement;
    note(
      'pavement',
      distanceToTriangles(planTriangles(pavement, pavement.positions, pavement.indices), x, z),
    );
    for (const path of street.doorPaths) {
      note(
        'door path',
        distanceToTriangles(planTriangles(path.mesh, path.mesh.positions, path.mesh.indices), x, z),
      );
    }
  }
  const buildings = frame.mappedBuildings?.buildings;
  if (buildings !== undefined) {
    const reach = CENSUS_REACH_METRES;
    for (const plan of pavedPlans(buildings)) {
      if (
        x < plan.minX - reach ||
        x > plan.maxX + reach ||
        z < plan.minZ - reach ||
        z > plan.maxZ + reach
      ) {
        continue;
      }
      note('driveway', distanceToRing(plan.driveway, x, z));
      note('shop apron', distanceToRing(plan.apron, x, z));
    }
  }
  return near;
}

/**
 * How far `(x, z)` stands from the edge of the nearest of `pieces`, by their
 * own drawn triangles, in metres: 0 on one. For a caller that keeps the
 * ribbons of MANY frames and asks of a tree any of them drew.
 */
export function distanceToPieces(
  pieces: Iterable<{
    readonly positions: Float32Array;
    readonly indices: Uint32Array;
  }>,
  x: number,
  z: number,
): number {
  let least = Number.POSITIVE_INFINITY;
  for (const piece of pieces) {
    const distance = distanceToTriangles(
      planTriangles(piece, piece.positions, piece.indices),
      x,
      z,
    );
    if (distance < least) least = distance;
  }
  return least;
}

/**
 * The surfaces `frame` draws at all, whether or not a tree is near one: what
 * says a count of nought is not for want of a surface to stand on.
 */
export function surfacesDrawn(frame: SceneFrame): ReadonlySet<SurfaceName> {
  const drawn = new Set<SurfaceName>(['ridden road']);
  for (const road of frame.sideRoads) drawn.add(SIDE_ROAD_SURFACE[road.junction.source]);
  for (const piece of frame.footways) if (piece.indices.length > 0) drawn.add(piece.kind);
  for (const street of frame.streets) {
    if (street.pavement.indices.length > 0) drawn.add('pavement');
    if (street.doorPaths.length > 0) drawn.add('door path');
  }
  const buildings = frame.mappedBuildings?.buildings;
  if (buildings !== undefined) {
    for (const plan of pavedPlans(buildings)) {
      if (plan.driveway.length > 0) drawn.add('driveway');
      if (plan.apron.length > 0) drawn.add('shop apron');
    }
  }
  return drawn;
}

/** One tree the census met, and the nearest it stood to each surface in any frame. */
export interface CensusTree {
  readonly kind: string;
  readonly source: TreeSource;
  readonly x: number;
  readonly z: number;
  /** A city's street tree stood on its own pavement's top (`street-trees.ts` §`standsOnPavement`). */
  readonly onItsPavement: boolean;
  readonly item: ScatterItem;
  /** How big it is drawn, of its kind's fitted size (`scenery-plan.ts` §`drawnScale`). */
  readonly across: number;
  readonly up: number;
  /** The least distance to each surface's edge over every frame it was in: 0 or less on it. */
  readonly nearest: Map<SurfaceName, number>;
}

/** What a ride's census found. */
export interface Census {
  /** Every distinct tree and shrub any frame carried, by where it stands. */
  readonly trees: Map<string, CensusTree>;
  /** Every surface some frame drew ({@link surfacesDrawn}). */
  readonly drawn: Set<SurfaceName>;
  /** How many frames were read. */
  frames: number;
  /** The most trees and shrubs one frame carried. */
  mostInAFrame: number;
  /** The trees and shrubs of every frame added up: what a rider is shown, frame by frame. */
  shown: number;
}

/** A census with nothing in it yet. */
export function emptyCensus(): Census {
  return { trees: new Map(), drawn: new Set(), frames: 0, mostInAFrame: 0, shown: 0 };
}

/**
 * Where each of a placer's `trees` stands once the scene has kept it off the
 * walked ground: the product's own check (`walked-ground.ts`
 * §`clearOfWalkedGround`) asked again of the placer's own trees, against the
 * ground `scene.ts` builds for the frame. A tree it moved is still its
 * placer's, and is found here where it was moved to.
 */
function keysOf(
  trees: readonly ScatterItem[],
  frame: SceneFrame,
  input: CensusInput,
  seed: number,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const tree of trees) keys.add(treeKey(tree));
  if (input.walkedGroundOff === true || trees.length === 0) return keys;
  const land = input.landClass ?? NO_LAND_CLASS;
  const stood = clearOfWalkedGround(trees, {
    profile: input.profile,
    origin: input.origin,
    seed,
    land,
    footways:
      input.worldCorridor === undefined || input.footwaysOff === true
        ? NO_FOOTWAY_GROUND
        : footwayGround(input.worldCorridor, input.profile, input.origin, seed, land),
    streets: frame.streets,
  });
  for (const tree of stood) keys.add(treeKey(tree));
  return keys;
}

/**
 * `frame`, built from `input`, added to `census`: every tree and shrub in it,
 * and how near each stands to each surface the frame draws.
 */
export function censusAdd(census: Census, frame: SceneFrame, input: CensusInput): void {
  const seed = scatterSeed(input.profile);
  const land = input.landClass ?? NO_LAND_CLASS;
  census.frames += 1;
  for (const surface of surfacesDrawn(frame)) census.drawn.add(surface);
  const found = treesIn(frame);
  census.shown += found.length;
  if (found.length > census.mostInAFrame) census.mostInAFrame = found.length;
  if (found.length === 0) return;
  const streets = keysOf(
    streetTreesAt(frame.streets, input.profile, input.origin, seed, land),
    frame,
    input,
    seed,
  );
  const centre = frame.corridor.centre;
  const town = keysOf(
    townTreesAt(
      input.profile,
      input.origin,
      seed,
      land,
      input.mappedBuildings,
      urbanOfTown(input.mappedTown, input.profile),
      (centre[0] as CorridorPoint).along,
      (centre[centre.length - 1] as CorridorPoint).along,
    ),
    frame,
    input,
    seed,
  );
  for (const tree of found) {
    const key = treeKey(tree);
    let held = census.trees.get(key);
    if (held === undefined) {
      const drawn = drawnScale(tree.item);
      held = {
        kind: tree.kind,
        source: sourceOf(tree, streets, town),
        x: tree.x,
        z: tree.z,
        onItsPavement: standsOnPavement(tree.item),
        item: tree.item,
        across: drawn.across,
        up: drawn.up,
        nearest: new Map(),
      };
      census.trees.set(key, held);
    }
    for (const [surface, distance] of surfacesNear(frame, input, tree.x, tree.z)) {
      const least = held.nearest.get(surface);
      if (least === undefined || distance < least) held.nearest.set(surface, distance);
    }
  }
}

/**
 * `input`'s ride from `from` to `to` metres, a frame every `step`: every tree
 * and shrub of every frame, and how near each stood to each surface the same
 * frame drew.
 */
export function censusOf(input: CensusInput, from: number, to: number, step: number): Census {
  const census = emptyCensus();
  for (let distance = from; distance <= to; distance += step) {
    censusAdd(census, censusFrame(input, distance), input);
  }
  return census;
}

/** A count for every source and every surface, all nought. */
function noCounts(): Record<TreeSource, Record<SurfaceName, number>> {
  return Object.fromEntries(
    TREE_SOURCES.map((source) => [
      source,
      Object.fromEntries(SURFACE_NAMES.map((surface) => [surface, 0])),
    ]),
  ) as Record<TreeSource, Record<SurfaceName, number>>;
}

/**
 * How many of `census`'s trees stand ON each surface, or within `margin`
 * metres of its edge, by source: `count[source][surface]`, every source and
 * surface there. A city's street tree on its own pavement is not counted
 * against that pavement, where it is planted: {@link clearToTheKerb} measures
 * the width it leaves.
 */
export function onSurfaces(
  census: Census,
  margin: number,
): Record<TreeSource, Record<SurfaceName, number>> {
  const count = noCounts();
  for (const tree of census.trees.values()) {
    for (const [surface, distance] of tree.nearest) {
      if (!(distance <= 0 || distance < margin)) continue;
      if (surface === 'pavement' && tree.onItsPavement) continue;
      count[tree.source][surface] += 1;
    }
  }
  return count;
}

/** A generous half-width for a trunk, in metres: what {@link clearToTheKerb} takes off. */
export const TRUNK_HALF_METRES = 0.25;

/**
 * The least width left to walk between the kerb and the trunk of any city
 * street tree standing on its own pavement, in metres: how far its trunk's
 * middle is from the carriageway's edge, less {@link TRUNK_HALF_METRES}.
 * `Infinity` where the census met no such tree.
 */
export function clearToTheKerb(census: Census): number {
  let least = Number.POSITIVE_INFINITY;
  for (const tree of census.trees.values()) {
    if (!tree.onItsPavement) continue;
    const road = tree.nearest.get('ridden road');
    if (road !== undefined && road - TRUNK_HALF_METRES < least) least = road - TRUNK_HALF_METRES;
  }
  return least;
}

/** How many of `census`'s trees each source placed. */
export function bySource(census: Census): Record<TreeSource, number> {
  const count = Object.fromEntries(TREE_SOURCES.map((source) => [source, 0])) as Record<
    TreeSource,
    number
  >;
  for (const tree of census.trees.values()) count[tree.source] += 1;
  return count;
}

/** The total of {@link onSurfaces} over every source and surface. */
export function totalOn(count: Record<TreeSource, Record<SurfaceName, number>>): number {
  let total = 0;
  for (const source of TREE_SOURCES) {
    for (const surface of SURFACE_NAMES) total += count[source][surface];
  }
  return total;
}
