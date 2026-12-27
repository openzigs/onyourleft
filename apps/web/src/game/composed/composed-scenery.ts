// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a built-in route's composition file says, stood beside its road** —
 * #4645. The file (`composition-file.ts`) holds rows set by eye; this file
 * makes trees, shrubs, rocks and street furniture of them, the same ones on
 * every ride and every lap, and knows nothing of any one route.
 *
 * ## The map has the last word
 *
 * A row says where something is WANTED. It stands only where the ride's own
 * map data lets it: off every pass of the road, the mapped footways, water,
 * built-up and bare ground, a mown pitch or a playground, and every mapped building's
 * ground. A plant a footway is in the way of is moved, straight out from the
 * road, up to {@link COMPOSED_SHIFT_METRES}: a park's paths run beside its
 * drive, and an avenue with every tree a path touches left out is not one.
 * `scene.ts` then puts each through what every planted tree goes through
 * (side roads, driveways, structures), as it does a town's trees.
 *
 * ## Shed by distance, before the budget is
 *
 * A row says how far ahead it is carried: the trees at the road's edge as far
 * as a frame reaches, what stands behind them no further than it shows. Each
 * plant's own distance is spread about its row's ({@link SEEN_SPREAD}), so a
 * row comes into view a plant at a time and not as a line. The scatter budget
 * of the rung then cuts, nearest first, and by what the rider has still to
 * pass as well as by what is in view (`steady-budget.ts`): a plant comes in
 * once, from the place where there is room for it for good, and fades in there
 * (#4833, {@link WithinBudget}).
 *
 * ## Cost
 *
 * Built a {@link COMPOSED_CHUNK_METRES} chunk at a time, on first ask, and
 * kept with the route's profile, as `town-trees.ts` builds a town's. A frame
 * is handed the same arrays until the rider has moved
 * {@link COMPOSED_STEP_METRES}. No model, material or draw call is added:
 * every plant is a shape `scenery-plan.ts` plants somewhere already.
 *
 * Pure, and names no rendering library. Formats no coordinate into a string.
 */

import { distanceOnRoute, type RouteProfile } from '@onyourleft/domain';

import { NO_FOOTWAY_GROUND, type FootwayGround } from '../footway-surfaces';
import { NO_LAND_CLASS, nothingGrowsAt, type LandClassMask } from '../land-class';
import { terrainHeightAt } from '../landform';
import { onMappedGround, type MappedBuildings } from '../mapped-buildings';
import { sceneryReach } from '../near-field';
import { nearestOnDrawnRoad } from '../road-grid';
import {
  sameOrigin,
  SCATTER_VARIANT_SLOTS,
  scatterSeed,
  type ScatterItem,
  type ScatterKind,
  wholeOf,
} from '../scatter';
import {
  ageScale,
  SCENERY_SPECIES,
  shapeNameFor,
  type PlannedKind,
  type ScenerySetting,
} from '../scenery-plan';
import { mixInto, uniformFrom } from '../seeded';
import type { FurnitureItem } from '../streets';
import { drawnOver, nthLowest, type DrawnSteps } from '../steady-budget';
import type { Steps } from '../steps';
import {
  corridorOrigin,
  drawnRoadFrame,
  drawnRoadPosition,
  ROAD_WIDTH_METRES,
  VIEW_AHEAD_METRES,
  type CorridorOrigin,
} from '../terrain';
import { walkedGroundMargin } from '../walked-ground';
import { inWater, waterways, type Waterways } from '../waterways';
import {
  COMPOSED_ROCKS,
  type Composition,
  type FurnitureRow,
  type PlantRow,
} from './composition-file';

/** How long a stretch of the route is built for at once, metres: **100**, a town's trees' own. */
export const COMPOSED_CHUNK_METRES = 100;

/** How far the rider goes before what is in reach is gathered again, metres: **4**. */
export const COMPOSED_STEP_METRES = 4;

/**
 * How far behind the rider the planting is carried, metres: **50**. Past the
 * camera and its widest crown, and past what a route's stored light is told by
 * (`stored-light.ts` §`LIGHT_AGREE_METRES`, 40 m round a camera that is itself
 * behind the rider, asked up to a step late): plants dropped nearer than that
 * read as gone, and at 30 m the light turned off and on five times a lap.
 */
export const COMPOSED_BEHIND_METRES = 50;

/** The furthest a plant is moved out from the road to clear a footway, metres: **8**, and the step it goes by. */
export const COMPOSED_SHIFT_METRES = 8;
const SHIFT_STEP_METRES = 0.5;

/** How much each plant's own carrying distance is spread about its row's: from **0.75** to **1.25** of it. */
export const SEEN_SPREAD = 0.25;

/**
 * How far apart two plants stand, as a share of their two heights together:
 * **0.22** — crowns of neighbours meet, as an avenue's do, and trunks do not.
 */
export const COMPOSED_SEPARATION_SHARE = 0.22;

/** How far a group's plants stand from its first, each way: **1** metre and **0.6** of their height. */
const GROUP_METRES = 1;
const GROUP_SHARE = 0.6;

/** How far a plant stands from a lamp post, a bench or a bin, metres: **1.6**. */
export const COMPOSED_FURNITURE_METRES = 1.6;

/**
 * How far two pieces of furniture stand apart, middle to middle, metres:
 * **2.5** — half a bench, and a rider's or a walker's own width past its end.
 * Rows of different spacings drift past each other, and a lamp post is not to
 * end up before a bench's seat.
 */
export const COMPOSED_PIECES_METRES = 2.5;

/** How far a piece of furniture stands off a mapped footway's edge, metres: **0.35**. */
const FURNITURE_FOOTWAY_METRES = 0.35;

/** How far from the road's edge a trunk stands at least, metres: **2**, a street tree's own verge. */
export const COMPOSED_ROAD_METRES = 2;

/** Where behind a band water is looked for, metres from the road's edge. */
const WATER_LOOKED_AT: readonly number[] = [12, 20, 30, 45, 60];

/** How far from the road's middle a generated plant is asked which stretch it is beside, metres: **120**. */
export const COMPOSED_COVER_METRES = 120;

const HALF_ROAD_METRES = ROAD_WIDTH_METRES / 2;

/** One way to draw a species: the item fields `scenery-plan.ts` reads its shape from. */
interface Look {
  readonly kind: ScatterKind & PlannedKind;
  readonly setting: ScenerySetting;
  readonly variant: number;
}

/**
 * The settings a species' shapes are looked for in, first found first: a
 * street's is last, because its trees stand plumb, and is there only for the
 * two planes no other setting plants. Never `garden`, whose shrubs the scene
 * counts, nor `wild`, whose trees are all of one build.
 */
const LOOKED_IN: readonly ScenerySetting[] = [
  'park',
  'pasture',
  'wood',
  'wood-edge',
  'hedgerow',
  'open',
  'street',
];

/** Every look of each species and rock a file may name, one a shape. */
const LOOKS: ReadonlyMap<string, readonly Look[]> = new Map([
  ...SCENERY_SPECIES.map((species) => [species.id, looksOf(species.kind, species.shapes)] as const),
  ...Object.entries(COMPOSED_ROCKS).map(([id, shape]) => [id, looksOf('rock', [shape])] as const),
]);

function looksOf(kind: ScatterKind & PlannedKind, shapes: readonly string[]): readonly Look[] {
  const looks: Look[] = [];
  for (const shape of shapes) {
    const look = LOOKED_IN.flatMap((setting) =>
      Array.from({ length: SCATTER_VARIANT_SLOTS }, (_, variant) => ({ kind, setting, variant })),
    ).find((each) => shapeNameFor(kind, each.setting, each.variant) === shape);
    if (look !== undefined) looks.push(look);
  }
  return looks;
}

/** The looks a file's `plant` is drawn as: none for a name with no planted shape. */
export function looksFor(plant: string): readonly Look[] {
  return LOOKS.get(plant) ?? [];
}

/** What the planting is kept off, all of it the ride's own. */
export interface ComposedGround {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly footways: FootwayGround;
  readonly buildings: MappedBuildings | undefined;
}

/** The ground of a ride with no map data, as `scene.ts` reads it for one. */
export function unmappedGround(profile: RouteProfile): ComposedGround {
  return {
    profile,
    origin: corridorOrigin(profile),
    seed: scatterSeed(profile),
    land: NO_LAND_CLASS,
    footways: NO_FOOTWAY_GROUND,
    buildings: undefined,
  };
}

/** One plant that may stand, and how far ahead of the rider it is carried. */
interface Stood {
  readonly item: ScatterItem;
  /** First-lap distance of its row's slot. */
  readonly along: number;
  readonly seen: number;
  readonly tall: number;
  /** Which of two too near each other stands: the lower. */
  readonly rank: number;
}

/** One lamp post, bench or bin, with where along the road it stands and on which side of it. */
export interface ComposedPiece extends FurnitureItem {
  /** First-lap distance. */
  readonly along: number;
  /** `roadside-safety.ts` §`RoadSide`: 1 is the right. */
  readonly side: 1 | -1;
}

interface StoodFurniture {
  readonly item: ComposedPiece;
  /** Which of two too near each other stands: the lower, so the one whose row the file names first. */
  readonly rank: number;
}

interface Built {
  readonly composition: Composition;
  readonly ground: ComposedGround;
  readonly ways: Waterways;
  /** Everything that may stand in a chunk, before neighbours are weighed. */
  readonly candidates: Map<number, readonly Stood[]>;
  readonly plants: Map<number, readonly Stood[]>;
  /** Every piece the map lets stand in a chunk, before neighbours are weighed. */
  readonly pieces: Map<number, readonly StoodFurniture[]>;
  readonly furniture: Map<number, readonly StoodFurniture[]>;
  /** The plants the last budget asked for leaves. */
  within: WithinBudget | undefined;
  step: number;
  /** How far behind the rider `last` keeps what was drawn, in steps. */
  kept: number;
  last: ComposedInView;
}

/**
 * What a budget leaves of a composed route's plants, at every place on it —
 * #4833. The rider's place is read to {@link COMPOSED_STEP_METRES}. At each,
 * the budget has room for the plants nearest the rider, and `reach` is how far
 * off the first is that it has none for; a plant is drawn from the place on
 * where it is nearer than that at every one the rider has still to pass before
 * it is behind the camera.
 */
interface WithinBudget {
  readonly most: number;
  /** By place: its distance along the first lap in steps. */
  readonly reach: Map<number, number>;
  readonly rider: Map<number, { readonly x: number; readonly z: number }>;
  /** By chunk. */
  readonly plants: Map<number, readonly Drawn[]>;
}

/** A plant a budget has room for, and over which steps ahead of the rider and behind. */
interface Drawn extends Stood {
  readonly over: DrawnSteps;
}

/** How many steps behind the rider, and ahead, a plant can be in a frame. */
const STEPS_BEHIND = Math.ceil(COMPOSED_BEHIND_METRES / COMPOSED_STEP_METRES) + 1;
/** Where the camera has gone by a plant and its crown: **12 m** behind the rider. */
const STEPS_PASSED = -Math.ceil(12 / COMPOSED_STEP_METRES);
const STEPS_AHEAD = Math.ceil(VIEW_AHEAD_METRES / COMPOSED_STEP_METRES) + 1;

/** How much further off than from its place a plant may be from a rider within a step of it, metres. */
const STEP_SLACK_METRES = COMPOSED_STEP_METRES + 1;

/** What a frame is handed: the same arrays until the rider has moved a step. */
export interface ComposedInView {
  readonly plants: readonly ScatterItem[];
  readonly furniture: readonly ComposedPiece[];
}

const NOTHING: ComposedInView = Object.freeze({
  plants: Object.freeze([]),
  furniture: Object.freeze([]),
});

/**
 * What is built, by route, the latest ground first. Two, because a ride whose
 * map arrives late (`late-scenery.ts`) has the new ground's built while it
 * draws the old one's.
 */
const built = new WeakMap<RouteProfile, readonly Built[]>();
const GROUNDS_KEPT = 2;

function builtFor(composition: Composition, ground: ComposedGround): Built {
  const kept = built.get(ground.profile) ?? [];
  const known = kept.find((entry) => sameGround(entry, composition, ground));
  if (known !== undefined) return known;
  const made: Built = {
    composition,
    ground,
    ways: waterways(ground.profile, ground.seed, ground.land),
    candidates: new Map(),
    plants: new Map(),
    pieces: new Map(),
    furniture: new Map(),
    within: undefined,
    step: Number.NaN,
    kept: 0,
    last: NOTHING,
  };
  built.set(ground.profile, [made, ...kept].slice(0, GROUNDS_KEPT));
  return made;
}

/** The whole route's planting built a chunk at a time, behind the loading screen, so no frame builds one. */
export function* composedSteps(composition: Composition, ground: ComposedGround): Steps<void> {
  const entry = builtFor(composition, ground);
  for (let chunk = 0; chunk < chunkCount(ground.profile); chunk += 1) {
    plantsOf(entry, chunk);
    yield undefined;
  }
}

/**
 * What `composition` stands about a rider at the odometer reading
 * `riderMetres`, over the span a frame draws, `[fromMetres, toMetres]`: of its
 * plants, no more than `most`, each there from one place on until it is behind.
 *
 * `keptMetres` is a film shot's alone (#4974, `scene.ts`
 * §`SceneInput.behindMetres`): its camera may look back down the road, so what
 * the rider was shown at any place over that many metres stays, after what they
 * are shown here, and none of it counts against `most`. What of it is behind
 * them is whole, and what is ahead still fades in, as a ride's does (#4983).
 */
export function composedInView(
  composition: Composition,
  ground: ComposedGround,
  riderMetres: number,
  fromMetres: number,
  toMetres: number,
  most: number = Number.POSITIVE_INFINITY,
  keptMetres = 0,
): ComposedInView {
  const entry = builtFor(composition, ground);
  const step = Math.floor(riderMetres / COMPOSED_STEP_METRES);
  const kept = Math.ceil(keptMetres / COMPOSED_STEP_METRES);
  if (step === entry.step && kept === entry.kept && entry.within?.most === most) return entry.last;
  if (entry.within?.most !== most) {
    entry.within = { most, reach: new Map(), rider: new Map(), plants: new Map() };
  }
  const now = shownAt(entry, entry.within, step, fromMetres, toMetres);
  let shown: ComposedInView;
  if (kept === 0) {
    shown = { plants: now.plants.map(({ item }) => item), furniture: now.furniture };
  } else {
    const plants = new Set(now.plants);
    const furniture = new Set(now.furniture);
    for (let before = step - 1; before >= step - kept; before -= 1) {
      const then = shownAt(entry, entry.within, before, fromMetres, toMetres);
      for (const plant of then.plants) plants.add(plant);
      for (const piece of then.furniture) furniture.add(piece);
    }
    const at = step * COMPOSED_STEP_METRES;
    shown = {
      plants: [...plants].map(({ item, along }) =>
        isBehind(ground.profile, at, along) ? wholeOf(item) : item,
      ),
      furniture: [...furniture],
    };
  }
  entry.step = step;
  entry.kept = kept;
  entry.last = shown;
  return shown;
}

/** Whether `along` is behind a rider at `at`, the shorter way round a loop. */
function isBehind(profile: RouteProfile, at: number, along: number): boolean {
  const away = along - distanceOnRoute(profile, at);
  if (!profile.loop) return away < 0;
  const total = profile.totalDistance;
  return ((away % total) + total) % total > total / 2;
}

/** What stands about a rider `step` steps along. @see composedInView */
function shownAt(
  entry: Built,
  within: WithinBudget,
  step: number,
  fromMetres: number,
  toMetres: number,
): { readonly plants: readonly Drawn[]; readonly furniture: readonly ComposedPiece[] } {
  const { ground } = entry;
  const { profile } = ground;
  const at = step * COMPOSED_STEP_METRES;
  const plants: Drawn[] = [];
  const furniture: ComposedPiece[] = [];
  const total = profile.totalDistance;
  const from = Math.max(fromMetres, at - COMPOSED_BEHIND_METRES);
  /** How far ahead of the rider, the short way round a loop: behind is below nought. */
  const ahead = (along: number): number => {
    const away = along - distanceOnRoute(profile, at);
    if (!profile.loop) return away;
    const wrapped = ((away % total) + total) % total;
    return wrapped > total - COMPOSED_BEHIND_METRES - COMPOSED_CHUNK_METRES
      ? wrapped - total
      : wrapped;
  };
  const rider = drawnRoadPosition(profile, ground.origin, at);
  const place = placeOf(profile, at);
  for (const chunk of chunksOver(profile, from, toMetres)) {
    for (const plant of drawnOf(entry, within, chunk)) {
      const { item, along, seen, over } = plant;
      // As the crow flies: across a bend, what is far along the road is near.
      if (Math.hypot(item.x - rider.x, item.z - rider.z) > seen) continue;
      const steps = stepsFrom(profile, place, along);
      if (steps > over.ahead || steps < over.behind) continue;
      if (ahead(along) >= -COMPOSED_BEHIND_METRES) plants.push(plant);
    }
    for (const { item } of furnitureOf(entry, chunk)) {
      if (ahead(item.along) >= -COMPOSED_BEHIND_METRES) furniture.push(item);
    }
  }
  return { plants, furniture };
}

/** Which step of the first lap an odometer reading is in. */
function placeOf(profile: RouteProfile, metres: number): number {
  return Math.floor(distanceOnRoute(profile, metres) / COMPOSED_STEP_METRES);
}

/** How many steps a lap has. The last is short. */
function placeCount(profile: RouteProfile): number {
  return Math.floor(profile.totalDistance / COMPOSED_STEP_METRES) + 1;
}

/** How many steps ahead of `place` a plant at `along` stands, the way round it is in view by: behind is below nought. */
function stepsFrom(profile: RouteProfile, place: number, along: number): number {
  const steps = placeOf(profile, along) - place;
  if (!profile.loop) return steps;
  const count = placeCount(profile);
  return ((((steps + STEPS_BEHIND) % count) + count) % count) - STEPS_BEHIND;
}

/** The furthest ahead a plant is asked about: once round a loop, less what is still behind. */
function furthestSteps(profile: RouteProfile): number {
  return profile.loop ? Math.min(STEPS_AHEAD, placeCount(profile) - 1 - STEPS_BEHIND) : STEPS_AHEAD;
}

/** How far a plant is, as the crow flies, from a rider at `place`. */
function fromPlace(
  { ground }: Built,
  budget: WithinBudget,
  place: number,
  item: ScatterItem,
): number {
  let rider = budget.rider.get(place);
  if (rider === undefined) {
    rider = drawnRoadPosition(ground.profile, ground.origin, place * COMPOSED_STEP_METRES);
    budget.rider.set(place, rider);
  }
  return Math.hypot(item.x - rider.x, item.z - rider.z);
}

/** How far off the nearest plant is that a frame at `place` has no room for; `Infinity` where it has room for all. */
function reachAt(entry: Built, budget: WithinBudget, place: number): number {
  const known = budget.reach.get(place);
  if (known !== undefined) return known;
  const { profile } = entry.ground;
  const at = place * COMPOSED_STEP_METRES;
  const furthest = furthestSteps(profile);
  let count = 0;
  for (const chunk of chunksOver(
    profile,
    at - STEPS_BEHIND * COMPOSED_STEP_METRES,
    at + (furthest + 1) * COMPOSED_STEP_METRES,
  )) {
    for (const { item, along, seen } of plantsOf(entry, chunk)) {
      const steps = stepsFrom(profile, place, along);
      if (steps < -STEPS_BEHIND || steps > furthest) continue;
      const away = fromPlace(entry, budget, place, item);
      if (away > seen + STEP_SLACK_METRES) continue;
      if (count === AWAY.length) {
        const larger = new Float64Array(AWAY.length * 2);
        larger.set(AWAY);
        AWAY = larger;
      }
      AWAY[count] = away;
      count += 1;
    }
  }
  const reach =
    count <= budget.most ? Number.POSITIVE_INFINITY : nthLowest(AWAY, count, budget.most + 1);
  budget.reach.set(place, reach);
  return reach;
}

/** {@link reachAt}'s scratch, grown and never shrunk. */
let AWAY = new Float64Array(1_024);

/** What a budget ever draws of a chunk's plants. @see WithinBudget */
function drawnOf(entry: Built, budget: WithinBudget, chunk: number): readonly Drawn[] {
  const known = budget.plants.get(chunk);
  if (known !== undefined) return known;
  const { profile } = entry.ground;
  const furthest = furthestSteps(profile);
  const count = placeCount(profile);
  const all: DrawnSteps = { ahead: furthest, behind: -STEPS_BEHIND };
  const drawn: Drawn[] = [];
  for (const plant of plantsOf(entry, chunk)) {
    if (!Number.isFinite(budget.most)) {
      drawn.push({ ...plant, over: all });
      continue;
    }
    const own = placeOf(profile, plant.along);
    /** How far off it is at its furthest, of the places it is drawn from. */
    let away = 0;
    const over = drawnOver(furthest, STEPS_PASSED, -STEPS_BEHIND, (steps) => {
      // Off the end of a road that does not loop, there is no rider to draw for.
      if (!profile.loop && (own - steps < 0 || own - steps >= count)) return true;
      const place = (own - steps + count) % count;
      const off = fromPlace(entry, budget, place, plant.item);
      if (off > plant.seen + STEP_SLACK_METRES) return true;
      if (!(off < reachAt(entry, budget, place))) return false;
      away = Math.max(away, off);
      return true;
    });
    if (over === undefined) continue;
    drawn.push({
      ...plant,
      // Where the budget lets it in nearer than its row carries it, it fades in there.
      item:
        over.ahead < furthest && away < plant.seen ? { ...plant.item, carried: away } : plant.item,
      over,
    });
  }
  budget.plants.set(chunk, drawn);
  return drawn;
}

/**
 * The stretches the file alone plants, along the route as it is drawn. A file
 * has the route's length to the whole metre, so one that ends with its file
 * ends with the road.
 */
function covered(
  { covers, length }: Composition,
  profile: RouteProfile,
): readonly (readonly [number, number])[] {
  const total = profile.totalDistance;
  return covers.map(([from, to]) => [
    from,
    to >= length && Math.abs(total - length) < 1 ? Math.max(to, total) : to,
  ]);
}

/** Whether the file alone plants the route at `metres` along it: the generated scenery is left out there. */
export function coveredBy(
  composition: Composition,
  profile: RouteProfile,
  metres: number,
): boolean {
  const at = distanceOnRoute(profile, metres);
  return covered(composition, profile).some(([from, to]) => at >= from && at <= to);
}

/**
 * Whether the file alone plants any of the route between two odometer
 * readings: a stretch may cover the middle of it and neither end.
 */
export function coversAny(
  composition: Composition,
  profile: RouteProfile,
  fromMetres: number,
  toMetres: number,
): boolean {
  const start = distanceOnRoute(profile, fromMetres);
  const end = start + (toMetres - fromMetres);
  return (profile.loop ? [0, profile.totalDistance] : [0]).some((lap) =>
    covered(composition, profile).some(([from, to]) => from + lap <= end && to + lap >= start),
  );
}

/** Whether the file alone plants the whole of the route. */
export function coversAll(composition: Composition, profile: RouteProfile): boolean {
  return covered(composition, profile).some(
    ([from, to]) => from <= 0 && to >= profile.totalDistance,
  );
}

/** Each composition's ground, by the map it was made of: a ride may have none, and then one. */
const opened = new WeakMap<
  Composition,
  WeakMap<LandClassMask, { readonly profile: RouteProfile; readonly open: LandClassMask }>
>();

/**
 * `land` with no village and no farmstead made up beside what the file covers
 * (`land-class.ts` §`LandClassMask.keptOpen`), whole: a village's houses,
 * shops, church, signposts, pavements and crossroads stand or go together. The
 * same object for the same three, because what is planned of a ground is kept
 * against it.
 */
export function openLand(
  composition: Composition,
  profile: RouteProfile,
  land: LandClassMask,
): LandClassMask {
  const byLand = opened.get(composition) ?? new WeakMap();
  opened.set(composition, byLand);
  const known = byLand.get(land);
  if (known?.profile === profile) return known.open;
  const open: LandClassMask = {
    ...land,
    keptOpen: (from, to) => coversAny(composition, profile, from, to),
  };
  byLand.set(land, { profile, open });
  return open;
}

function sameGround(entry: Built, composition: Composition, ground: ComposedGround): boolean {
  const kept = entry.ground;
  return (
    entry.composition === composition &&
    sameOrigin(kept.origin, ground.origin) &&
    kept.seed === ground.seed &&
    kept.land === ground.land &&
    kept.footways === ground.footways &&
    kept.buildings === ground.buildings
  );
}

function chunkCount(profile: RouteProfile): number {
  return Math.max(1, Math.ceil(profile.totalDistance / COMPOSED_CHUNK_METRES));
}

function chunkOf(profile: RouteProfile, metres: number): number {
  return Math.min(
    chunkCount(profile) - 1,
    Math.floor(distanceOnRoute(profile, metres) / COMPOSED_CHUNK_METRES),
  );
}

/** The first lap's chunks the span reaches, each once. ⚠️ The last of a lap is short: a stride of a whole chunk would step over it. */
function chunksOver(profile: RouteProfile, from: number, to: number): ReadonlySet<number> {
  const chunks = new Set<number>();
  const count = chunkCount(profile);
  const last = chunkOf(profile, to);
  for (let chunk = chunkOf(profile, from); !chunks.has(chunk); chunk = (chunk + 1) % count) {
    chunks.add(chunk);
    if (chunk === last) break;
  }
  return chunks;
}

/**
 * `chunk`, and those before and after it, round a loop's seam, as far as a
 * whole chunk's length each way: past a loop's last one, which may be a few
 * centimetres long, into the next.
 */
function besides(profile: RouteProfile, chunk: number): readonly number[] {
  const count = chunkCount(profile);
  const near = new Set([chunk]);
  for (const way of [-1, 1] as const) {
    let looked = 0;
    for (let next = chunk + way; looked < COMPOSED_CHUNK_METRES; next += way) {
      if (!profile.loop && (next < 0 || next >= count)) break;
      const each = (next + count) % count;
      if (near.has(each)) break;
      near.add(each);
      looked += Math.min(
        COMPOSED_CHUNK_METRES,
        profile.totalDistance - each * COMPOSED_CHUNK_METRES,
      );
    }
  }
  return [...near];
}

/**
 * The slots of a row whose first-lap distance is in the chunk, as `(along,
 * key)`. A slot is the row's own, counted from its start, so a chunk's edge
 * and the start line move none.
 */
function eachSlot(
  profile: RouteProfile,
  row: PlantRow | FurnitureRow,
  chunk: number,
  spread: number,
  visit: (along: number, key: number) => void,
): void {
  const total = profile.totalDistance;
  const start = chunk * COMPOSED_CHUNK_METRES;
  const end = Math.min(total, start + COMPOSED_CHUNK_METRES);
  const base = nameHash(row.name);
  const count = Math.floor((row.to - row.from) / row.every);
  // The row on the lap the chunk is on, and on the lap a row past the seam began.
  for (const lap of profile.loop ? [0, total] : [0]) {
    const first = Math.max(0, Math.floor((start + lap - row.from) / row.every) - 1);
    const last = Math.min(count - 1, Math.ceil((end + lap - row.from) / row.every) + 1);
    for (let slot = first; slot <= last; slot += 1) {
      const key = mixInto(base, slot);
      const along =
        row.from + (slot + 0.5 + spread * (uniformFrom(key, 0) - 0.5)) * row.every - lap;
      if (along >= start && along < end) visit(along, key);
    }
  }
}

/** A row's name as a seed: FNV-1a over its characters. */
function nameHash(name: string): number {
  let hash = 0x811c_9dc5;
  for (let at = 0; at < name.length; at += 1) {
    hash = Math.imul(hash ^ name.charCodeAt(at), 0x0100_0193);
  }
  return hash >>> 0;
}

function sidesOf(side: PlantRow['side']): readonly (1 | -1)[] {
  // The normal is the road's right (`terrain.ts` §`drawnRoadFrame`).
  return side === 'both' ? [1, -1] : side === 'right' ? [1] : [-1];
}

/** Whether mapped water lies beside the road at `along`, on that side. */
function waterBeside(ground: ComposedGround, along: number, side: 1 | -1): boolean {
  const frame = drawnRoadFrame(ground.profile, ground.origin, along);
  if (frame === undefined) return false;
  return WATER_LOOKED_AT.some((out) => {
    const lateral = side * (HALF_ROAD_METRES + out);
    return (
      ground.land.classAt(frame.x + frame.normalX * lateral, frame.z + frame.normalZ * lateral) ===
      'water'
    );
  });
}

/** Everything the rows want in a chunk that the map lets stand. */
function candidatesOf(entry: Built, chunk: number): readonly Stood[] {
  const known = entry.candidates.get(chunk);
  if (known !== undefined) return known;
  const { ground, composition } = entry;
  const found: Stood[] = [];
  for (const row of composition.plants) {
    eachSlot(ground.profile, row, chunk, 0.7, (along, slotKey) => {
      for (const side of sidesOf(row.side)) {
        if (
          row.water !== undefined &&
          waterBeside(ground, along, side) !== (row.water === 'only')
        ) {
          continue;
        }
        const sideKey = mixInto(slotKey, side);
        const place = row.near + (row.far - row.near) * uniformFrom(sideKey, 0);
        for (let of = 0; of < row.group; of += 1) {
          const stood = standing(entry, row, along, side, mixInto(sideKey, of), place, of);
          if (stood !== undefined) found.push(stood);
        }
      }
    });
  }
  entry.candidates.set(chunk, found);
  return found;
}

/** One plant of a row, where the map lets it stand, or none. */
function standing(
  entry: Built,
  row: PlantRow,
  along: number,
  side: 1 | -1,
  key: number,
  /** Where across the band its group stands, metres from the road's edge. */
  place: number,
  of: number,
): Stood | undefined {
  const { ground } = entry;
  const { profile, origin, land } = ground;
  const look = pick(row, uniformFrom(key, 1), uniformFrom(key, 2));
  if (look === undefined) return undefined;
  const tall = row.tall[0] + (row.tall[1] - row.tall[0]) * uniformFrom(key, 3);
  // A group's others stand about its first, further apart the taller they are.
  const spread = of === 0 ? 0 : GROUP_METRES + GROUP_SHARE * tall;
  const beside = (uniformFrom(key, 4) - 0.5) * 2 * spread;
  const frame = drawnRoadFrame(profile, origin, along + beside);
  if (frame === undefined) return undefined;
  const across = place + (uniformFrom(key, 5) - 0.5) * 2 * spread;
  const wanted = HALF_ROAD_METRES + Math.min(row.far, Math.max(row.near, across));
  const shape = shapeNameFor(look.kind, look.setting, look.variant);
  for (let shift = 0; shift <= COMPOSED_SHIFT_METRES; shift += SHIFT_STEP_METRES) {
    const lateral = side * (wanted + shift);
    const x = frame.x + frame.normalX * lateral;
    const z = frame.z + frame.normalZ * lateral;
    const item: ScatterItem = {
      kind: look.kind,
      x,
      y: 0,
      z,
      rotation: uniformFrom(key, 6) * Math.PI * 2,
      // `tall` is metres: the kind's fitted height and the setting's own ageing taken out.
      scale:
        tall / (sceneryReach(look.kind, 'realistic').top * ageScale(look.setting, shape, x, z)),
      variant: look.variant,
      // ⚠️ Both keys, in `scatter.ts`' order: one shape of object. @see street-trees.ts §plantedTree
      setting: look.setting,
      exposure: undefined,
    };
    const margin = walkedGroundMargin(item);
    // A footway in the way moves it out; anything else leaves it out.
    if (ground.footways.any && ground.footways.distance(x, z, margin) < margin) continue;
    if (!mayGrow(row, land, x, z)) return undefined;
    // On its own pass's side of any other: that pass's rows plant the ground nearer it.
    const near = nearestOnDrawnRoad(profile, origin, x, z, wanted + shift + 1);
    if (near === undefined || !nearlyAt(profile, near.along, along + beside)) return undefined;
    if (near.distance < HALF_ROAD_METRES + Math.max(COMPOSED_ROAD_METRES, margin)) continue;
    if (inWater(entry.ways, profile, near.along, near.lateral)) return undefined;
    if (ground.buildings !== undefined && onMappedGround(ground.buildings, x, z)) return undefined;
    const y = terrainHeightAt(profile, origin, ground.seed, near.along, near.lateral, land);
    const seen = row.seen * (1 - SEEN_SPREAD + 2 * SEEN_SPREAD * uniformFrom(key, 7));
    return {
      item: { ...item, y, carried: seen },
      along: distanceOnRoute(profile, along + beside),
      seen,
      tall,
      rank: uniformFrom(key, 8),
    };
  }
  return undefined;
}

/** Whether two first-lap distances are the same stretch of road, across a loop's seam too. */
function nearlyAt(profile: RouteProfile, first: number, second: number): boolean {
  const apart = Math.abs(distanceOnRoute(profile, first) - distanceOnRoute(profile, second));
  return Math.min(apart, profile.loop ? profile.totalDistance - apart : apart) < 60;
}

function mayGrow(row: PlantRow, land: LandClassMask, x: number, z: number): boolean {
  if (nothingGrowsAt(land, x, z)) return false;
  const here = land.classAt(x, z);
  if (here === 'park') {
    const look = land.parkLookAt(x, z);
    if (look === 'pitch' || look === 'playground') return false;
  }
  return row.on === undefined || here === 'unknown' || row.on.includes(here);
}

function pick(row: PlantRow, share: number, which: number): Look | undefined {
  const plants = Object.entries(row.grow);
  let left = share * plants.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [plant, weight] of plants) {
    left -= weight;
    if (left < 0) {
      const looks = looksFor(plant);
      return looks[Math.min(looks.length - 1, Math.floor(which * looks.length))];
    }
  }
  return undefined;
}

/**
 * Whether two things stand nearer each other than `metres`. Either way alone
 * first: of the pairs a chunk asks about, one in a hundred is near enough to
 * measure (#4932).
 */
export function nearerThan(
  metres: number,
  a: { readonly x: number; readonly z: number },
  b: { readonly x: number; readonly z: number },
): boolean {
  const x = a.x - b.x;
  const z = a.z - b.z;
  return Math.abs(x) < metres && Math.abs(z) < metres && Math.hypot(x, z) < metres;
}

/** A chunk's plants: of two too near each other, the lower ranked, whichever chunk is built first. */
function plantsOf(entry: Built, chunk: number): readonly Stood[] {
  const known = entry.plants.get(chunk);
  if (known !== undefined) return known;
  const { profile } = entry.ground;
  const near = besides(profile, chunk);
  const others = near.flatMap((each) => candidatesOf(entry, each));
  const pieces = near.flatMap((each) => furnitureOf(entry, each));
  const kept = candidatesOf(entry, chunk).filter(
    (plant) =>
      !pieces.some(({ item }) => nearerThan(COMPOSED_FURNITURE_METRES, item, plant.item)) &&
      !others.some(
        (other) =>
          other !== plant &&
          other.rank < plant.rank &&
          nearerThan(COMPOSED_SEPARATION_SHARE * (other.tall + plant.tall), other.item, plant.item),
      ),
  );
  entry.plants.set(chunk, kept);
  return kept;
}

/**
 * A chunk's lamp posts, benches and bins: of two nearer than
 * {@link COMPOSED_PIECES_METRES}, the one whose row comes first in the file.
 */
function furnitureOf(entry: Built, chunk: number): readonly StoodFurniture[] {
  const known = entry.furniture.get(chunk);
  if (known !== undefined) return known;
  const others = besides(entry.ground.profile, chunk).flatMap((each) => piecesOf(entry, each));
  const kept = piecesOf(entry, chunk).filter(
    ({ item, rank }) =>
      !others.some(
        (other) =>
          other.rank < rank &&
          Math.hypot(other.item.x - item.x, other.item.z - item.z) < COMPOSED_PIECES_METRES,
      ),
  );
  entry.furniture.set(chunk, kept);
  return kept;
}

/** Every piece the rows want in a chunk that the map lets stand, each facing the road. */
function piecesOf(entry: Built, chunk: number): readonly StoodFurniture[] {
  const known = entry.pieces.get(chunk);
  if (known !== undefined) return known;
  const { ground, composition, ways } = entry;
  const { profile, origin, land } = ground;
  const found: StoodFurniture[] = [];
  composition.furniture.forEach((row, order) => {
    eachSlot(profile, row, chunk, 0, (along, key) => {
      const frame = drawnRoadFrame(profile, origin, along);
      if (frame === undefined) return;
      for (const side of sidesOf(row.side)) {
        const wanted = HALF_ROAD_METRES + row.near;
        const x = frame.x + frame.normalX * wanted * side;
        const z = frame.z + frame.normalZ * wanted * side;
        const near = nearestOnDrawnRoad(profile, origin, x, z, wanted + 1);
        if (near === undefined || near.distance < wanted - 0.2) continue;
        if (nothingGrowsAt(land, x, z) || inWater(ways, profile, near.along, near.lateral))
          continue;
        if (
          ground.footways.any &&
          ground.footways.distance(x, z, FURNITURE_FOOTWAY_METRES) < FURNITURE_FOOTWAY_METRES
        ) {
          continue;
        }
        if (ground.buildings !== undefined && onMappedGround(ground.buildings, x, z)) continue;
        found.push({
          rank: order + uniformFrom(mixInto(key, side), 0),
          item: {
            along,
            side,
            kind: row.kind,
            x,
            y: terrainHeightAt(profile, origin, ground.seed, near.along, near.lateral, land),
            z,
            // Its own +z to the road: against the side's outward normal.
            rotation: Math.atan2(-frame.normalX * side, -frame.normalZ * side),
          },
        });
      }
    });
  });
  entry.pieces.set(chunk, found);
  return found;
}
