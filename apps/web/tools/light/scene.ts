// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A built-in route's scene, as the app draws it, for the light to be worked
 * out in** — #4641. Nothing here places anything: the route is the preset's
 * own file, the map data is read as a ride reads it, every tree, house and
 * wall is what `browser/realistic/frame.ts` §`rideFrame` hands the renderer at
 * the top rung, and each one's size is what the renderer's own belts say it
 * casts (`three-renderer.ts` §`castShade`, §`structureCasters`). So a change
 * to the planting is lit by running the command again, and to no line here. A
 * route with a composition (#4645) is ridden with it, found as a ride finds it.
 * Its lamp posts and benches are in no scene, as no street's are: the app draws
 * no shade for one, and the light must not have what the ride's own has not.
 *
 * What a ride draws at one place is what is in view and inside the rung's
 * budget. So the route is ridden, a frame every {@link SCENE_STEP_METRES}, and
 * the scene is everything any of those frames drew {@link near} the rider.
 *
 * It is ONE scene for both sets of a route's light (#4846): a tree is the same
 * tree in the same place in January as in June (`bare-trees.ts`), and each
 * crown says what it stops of the light bare.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { RouteProfile } from '@onyourleft/domain';
import { presetRouteId } from '@onyourleft/store';

import { rideFrame } from '../../browser/realistic/frame';
import { plannedTown } from '../../browser/realistic/town';
import { compositionFor, type CompositionLoaders } from '../../src/game/composed/compositions';
import { mappedTown } from '../../src/game/footprint-buildings';
import { blobCasters, type BlobCaster } from '../../src/game/ground-blob';
import { standingMark } from '../../src/game/light-witness';
import { mappedBuildingsOf, type MappedBuildings } from '../../src/game/mapped-buildings';
import { parsePresetFile } from '../../src/game/presets/preset-file';
import { presetCards } from '../../src/game/presets/presets';
import { REALISTIC_LADDER, type QualitySettings } from '../../src/game/quality';
import type { LandClassMask } from '../../src/game/land-class';
import { terrainHeightAt, TERRAIN_COLUMN_OFFSETS } from '../../src/game/landform';
import { SCATTER_MAX_ITEMS, scatterSeed } from '../../src/game/scatter';
import { corridorOrigin, drawnRoadFrame, type CorridorOrigin } from '../../src/game/terrain';
import { realisticDrawingOfLoadedWorld, structureCasters } from '../../src/game/three-renderer';
import type { SunStyle } from '../../src/game/world';
import {
  planCorridor,
  readCorridorTiles,
  worldCorridorOf,
  type CorridorArchive,
  type WorldCorridor,
} from '../../src/game/world-data/corridor';

import { LIGHT_NEAR_METRES } from '../../src/game/stored-light';

import { loadShapes } from './models';

/** How far apart the frames the scene is gathered from stand along the route, metres. */
export const SCENE_STEP_METRES = 10;

/** A tree's or a shrub's crown: where it stands, how far it reaches across, how tall the plant is. */
export interface SceneCrown {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly across: number;
  readonly height: number;
  /** How much of the light it stops once every leaf is down, of 1 in leaf: a plant that keeps its leaves is 1 still. */
  readonly bare: number;
}

/** A building drawn as a box: `BlobCaster`'s own rectangle. */
export interface SceneBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly halfAcross: number;
  readonly halfAlong: number;
  readonly centreAlong: number;
  readonly height: number;
}

/** A mapped building: its outline as drawn, and the heights its walls stand between. */
export interface ScenePrism {
  readonly outline: readonly number[];
  readonly foot: number;
  readonly top: number;
}

/** A house a frame places, as a ride tells it from another: `light-witness.ts` §`standingMark`. */
export interface SceneHouse {
  readonly x: number;
  readonly z: number;
  readonly mark: number;
}

/** A route's scene. */
export interface LightScene {
  readonly route: string;
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly sun: SunStyle;
  readonly archiveIdentity: string;
  /** How much of the route was ridden for it, metres from its start: all of it, or a trial's first part. */
  readonly metres: number;
  readonly crowns: readonly SceneCrown[];
  readonly boxes: readonly SceneBox[];
  readonly prisms: readonly ScenePrism[];
  readonly houses: readonly SceneHouse[];
  /** The mapped buildings {@link prisms} are the shapes of, as a ride plans them. */
  readonly buildings: MappedBuildings;
  /** The land beside the road, as the app stands things on it. */
  readonly land: Land;
}

/** How far apart the cross-sections the ground is read at stand along the road, metres. */
const SECTION_METRES = 6;

/** The side of a square of {@link Land}'s index, metres. */
const INDEX_METRES = 32;

/** One cross-section of the land: where the road's middle is, its right, and the heights across it. */
interface Section {
  readonly x: number;
  readonly z: number;
  readonly normalX: number;
  readonly normalZ: number;
  /** The road's height, then each column's on the right, then on the left. */
  readonly heights: readonly number[];
}

/** A place beside the road: how far from its middle, and how high the ground is there. */
export interface LandAt {
  readonly lateral: number;
  readonly height: number;
}

/**
 * The land beside a route's drawn road: how far a place is from the road's
 * middle, and the ground's height there, from `landform.ts`' own columns read
 * at a cross-section every {@link SECTION_METRES}. The product asks
 * `terrainHeightAt` a point at a time and finds the road along the whole
 * route each time; a scene asks for a hundred thousand points.
 */
export class Land {
  readonly #sections: Section[] = [];
  readonly #index = new Map<string, number[]>();

  constructor(profile: RouteProfile, origin: CorridorOrigin, mask: LandClassMask, until: number) {
    const seed = scatterSeed(profile);
    const reach = TERRAIN_COLUMN_OFFSETS.at(-1) as number;
    for (let along = 0; along < until; along += SECTION_METRES) {
      const frame = drawnRoadFrame(profile, origin, along);
      if (frame === undefined) continue;
      const at = (lateral: number): number =>
        terrainHeightAt(profile, origin, seed, along, lateral, mask);
      const section = this.#sections.length;
      this.#sections.push({
        ...frame,
        heights: [
          at(0),
          ...TERRAIN_COLUMN_OFFSETS.map((offset) => at(offset)),
          ...TERRAIN_COLUMN_OFFSETS.map((offset) => at(-offset)),
        ],
      });
      const from = (value: number): number => Math.floor((value - reach) / INDEX_METRES);
      const to = (value: number): number => Math.floor((value + reach) / INDEX_METRES);
      for (let ix = from(frame.x); ix <= to(frame.x); ix += 1) {
        for (let iz = from(frame.z); iz <= to(frame.z); iz += 1) {
          const key = `${String(ix)},${String(iz)}`;
          const list = this.#index.get(key);
          if (list === undefined) this.#index.set(key, [section]);
          else list.push(section);
        }
      }
    }
  }

  /** The place `(x, z)`, or `undefined` further from the road than the land is drawn. */
  at(x: number, z: number): LandAt | undefined {
    const near = this.#index.get(
      `${String(Math.floor(x / INDEX_METRES))},${String(Math.floor(z / INDEX_METRES))}`,
    );
    let nearest: Section | undefined;
    let best = Number.POSITIVE_INFINITY;
    for (const each of near ?? []) {
      const section = this.#sections[each] as Section;
      const far = (section.x - x) ** 2 + (section.z - z) ** 2;
      if (far < best) {
        best = far;
        nearest = section;
      }
    }
    if (nearest === undefined) return undefined;
    const side = (x - nearest.x) * nearest.normalX + (z - nearest.z) * nearest.normalZ;
    const lateral = Math.sqrt(best);
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    if (lateral > (TERRAIN_COLUMN_OFFSETS[columns - 1] as number)) return undefined;
    const first = side >= 0 ? 1 : 1 + columns;
    let before = 0;
    let low = nearest.heights[0] as number;
    for (let column = 0; column < columns; column += 1) {
      const offset = TERRAIN_COLUMN_OFFSETS[column] as number;
      const high = nearest.heights[first + column] as number;
      if (lateral <= offset) {
        return { lateral, height: low + ((high - low) * (lateral - before)) / (offset - before) };
      }
      before = offset;
      low = high;
    }
    return undefined;
  }

  /** Every cross-section's middle. */
  get road(): readonly { readonly x: number; readonly z: number }[] {
    return this.#sections;
  }
}

const DATA = fileURLToPath(new URL('../../src/game/presets/data/', import.meta.url));
const COMPOSED = fileURLToPath(new URL('../../src/game/composed/data/', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));

/** A built-in route's profile, from its own committed file under `data`, as the chooser rides it. */
export function routeOf(route: string, data: string = DATA): RouteProfile {
  const file = parsePresetFile(
    JSON.parse(readFileSync(join(data, `${route}.json`), 'utf8')) as unknown,
    route,
  );
  const [whole] = presetCards(file);
  if (whole === undefined) throw new Error(`light: ${route} has no line to ride`);
  return whole.route.profile;
}

/**
 * The shipped compositions, read off the disk. ⚠️ Not `compositions.ts`' own
 * loaders, which import a file when it is asked for: `run.mjs`' module runner
 * is closed by then, and refuses.
 */
export const COMPOSITIONS: CompositionLoaders = Object.fromEntries(
  readdirSync(COMPOSED)
    .filter((name) => name.endsWith('.json'))
    .map((name) => [
      `./data/${name}`,
      () => Promise.resolve(JSON.parse(readFileSync(join(COMPOSED, name), 'utf8')) as unknown),
    ]),
);

/** The route's map data, read from `archive` as a ride reads it. */
export async function corridorOf(
  route: string,
  profile: RouteProfile,
  archive: CorridorArchive,
): Promise<{ readonly corridor: WorldCorridor; readonly identity: string }> {
  const plan = planCorridor(profile.positions, []);
  if (plan === undefined) throw new Error('light: the route plans no corridor');
  const read = await readCorridorTiles({
    plan,
    archive,
    signal: new AbortController().signal,
    progress: () => undefined,
    streetNames: true,
  });
  if (read.kind !== 'read') throw new Error(`light: the map data was not read (${read.kind})`);
  const missing = read.tiles.filter((tile) => tile.state !== 'covered').length;
  // A scene with a hole in it is another scene than the one a rider is drawn.
  if (missing > 0) {
    throw new Error(`light: ${String(missing)} of ${String(read.tiles.length)} map tiles not read`);
  }
  return {
    corridor: worldCorridorOf(route, corridorOrigin(profile), read.tiles, read.features),
    identity: read.identity,
  };
}

/**
 * Whether a caster stands where a rider at `rider` is drawn the stored light.
 * A frame also draws, at the far end of its view, a tree that the next frame,
 * knowing more of the land there, does not: on the Central Park loop 16 plants
 * of 2 556 are drawn from 400 metres away and from no place near them. Their
 * shade would lie under nothing.
 */
export function near(
  caster: { readonly x: number; readonly z: number },
  rider: { readonly x: number; readonly z: number },
): boolean {
  return Math.hypot(caster.x - rider.x, caster.z - rider.z) <= LIGHT_NEAR_METRES[1];
}

/** Keeps the first caster gathered at each place: a tree is in many frames and is one tree. */
class Gathered<T extends { readonly x: number; readonly z: number }> {
  readonly #at = new Map<string, T>();

  add(each: T): void {
    // Two frames place a thing by the same arithmetic, so a centimetre is generous.
    const key = `${each.x.toFixed(2)},${each.z.toFixed(2)}`;
    const held = this.#at.get(key);
    if (held === undefined) this.#at.set(key, each);
  }

  /** In a fixed order, so that one scene is one file. */
  all(): readonly T[] {
    return [...this.#at.values()].sort((a, b) => a.x - b.x || a.z - b.z);
  }
}

/**
 * A caster on the ground the light is laid on, whatever height a frame gave it.
 * Two stretches of road disagree about the land between them: on the Central
 * Park loop 69 plants of 7 092 came out more than a metre off this ground, one
 * of them 33 metres under it, with their shade under nothing (#4846). Since
 * #4907 a plant has one height for the whole ride, that of the ground drawn
 * under it, and some forty are still more than a metre off this one: where another leg
 * runs near, the ground drawn gives way to it (`landform.ts` §`seamReach`), and
 * the light is laid on the land as it is planned.
 */
const stoodOn =
  (land: Land) =>
  <T extends { readonly x: number; readonly y: number; readonly z: number }>(each: T): T => ({
    ...each,
    y: land.at(each.x, each.z)?.height ?? each.y,
  });

const crownOf = (caster: BlobCaster): SceneCrown => ({
  x: caster.x,
  y: caster.y,
  z: caster.z,
  across: caster.halfAcross,
  height: caster.height,
  bare: caster.strength,
});

const boxOf = (caster: BlobCaster): SceneBox => ({
  x: caster.x,
  y: caster.y,
  z: caster.z,
  yaw: caster.yaw,
  halfAcross: caster.halfAcross,
  halfAlong: caster.halfAlong,
  centreAlong: caster.centreAlong,
  height: caster.height,
});

/**
 * Everything a ride of `route` draws that throws shade, gathered by riding it
 * in `corridor`. `until` stops the ride there, for a trial of the first metres.
 * `compositions` are the shipped ones, unless a test has its own.
 */
export async function lightScene(
  route: string,
  profile: RouteProfile,
  corridor: WorldCorridor,
  archiveIdentity: string,
  until: number = profile.totalDistance,
  compositions: CompositionLoaders = COMPOSITIONS,
): Promise<LightScene> {
  const composition = await compositionFor(presetRouteId(route), compositions);
  await loadShapes(PUBLIC);
  const drawing = realisticDrawingOfLoadedWorld();
  if (drawing === undefined) throw new Error('light: no realistic world is loaded');
  const origin = corridorOrigin(profile);
  const { land, plans, urban } = plannedTown({ profile, origin, corridor }, []);
  const town = {
    corridor,
    land,
    buildings: mappedBuildingsOf(plans),
    lots: mappedTown(corridor, plans, urban),
  };
  const rung = REALISTIC_LADDER[0] as QualitySettings;
  const crowns = new Gathered<SceneCrown>();
  const boxes = new Gathered<SceneBox>();
  const stood = new Gathered<SceneHouse>();
  const plants = blobCasters(SCATTER_MAX_ITEMS);
  const structures = blobCasters(SCATTER_MAX_ITEMS);
  let sun: SunStyle | undefined;
  try {
    drawing.setBudget(rung.scatterItems + rung.structureItems, rung.structureItems);
    // For what each crown stops bare: where one stands and how big it is, no season changes.
    drawing.vegetation.setBare(1);
    for (let distance = 0; distance < until; distance += SCENE_STEP_METRES) {
      const frame = rideFrame({
        profile,
        origin,
        distance,
        elapsed: 0,
        rung,
        peopleOff: true,
        pacerOff: true,
        parkedCarsOff: true,
        town,
        ...(composition === undefined ? {} : { composition }),
      });
      sun ??= frame.world.sun;
      drawing.updateScenery(frame.scatter, frame.camera, 0);
      drawing.vegetation.castShade(frame.scatter, frame.camera, plants);
      for (const caster of plants.casters.slice(0, plants.count)) {
        if (near(caster, frame.camera)) crowns.add(crownOf(caster));
      }
      for (const item of frame.scatter) {
        const mark = standingMark(item);
        if (mark !== undefined && near(item, frame.camera))
          stood.add({ x: item.x, z: item.z, mark });
      }
      // A plot drawn as a house model casts its model's own box, below.
      const houses = drawing.villageHouses.stats.houses > 0;
      structureCasters(
        houses ? frame.scatter.filter((item) => item.house === undefined) : frame.scatter,
        frame.camera,
        SCATTER_MAX_ITEMS,
        (kind) => drawing.structures.heightOf(kind),
        structures,
      );
      for (const list of [structures, drawing.villageHouses.grounded]) {
        for (const caster of list.casters.slice(0, list.count)) {
          if (near(caster, frame.camera)) boxes.add(boxOf(caster));
        }
      }
    }
  } finally {
    drawing.dispose();
  }
  if (sun === undefined) throw new Error('light: the route is too short to ride');
  const ground = new Land(profile, origin, land, until);
  return {
    route,
    profile,
    origin,
    sun,
    archiveIdentity,
    metres: Math.min(until, profile.totalDistance),
    crowns: crowns.all().map(stoodOn(ground)),
    boxes: boxes.all().map(stoodOn(ground)),
    houses: stood.all(),
    buildings: town.buildings,
    prisms: plans.map((plan) => ({
      outline: Array.from(plan.footprint),
      foot: plan.base,
      top: plan.eaves,
    })),
    land: ground,
  };
}
