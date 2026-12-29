// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic set, read back off disk and held to ADR 0026 D-6's budget.
 *
 * ⚠️ **What this reads is the committed bytes**, through a reader that shares
 * no code with the renderer (`realistic-bytes-testing.ts`): a tree the pipeline
 * made heavier than its recipe asked for, a map committed at source resolution,
 * or a set that outgrew its share of the APK is red here, before any device
 * sees it. What it cannot establish is what those numbers cost on a phone —
 * that is the soak in validation 0002 Part Z, run on the owner's tablet on
 * 2026-09-23, and `realistic-budget.ts` §"Re-set from the twenty-minute soak"
 * says what it showed and why every constant stood.
 */

import { BANNER_CELL_HEIGHT, BANNER_CELL_WIDTH, BANNER_CELLS } from './banner-atlas';
import { standBoxes } from './gantry';
import { logoBoxes } from './logo-board';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TRANSCODER_FILES, transcoderSource } from '../../tools/basis/transcoder-plugin';

import {
  PHOTOGRAPHIC_STRUCTURE_SURFACES,
  REALISTIC_BICYCLE,
  REALISTIC_BICYCLE_MAP_NAMES,
  REALISTIC_RIDER,
  REALISTIC_RIDER_MAP_NAMES,
  REALISTIC_RIDER_MAPS,
  REALISTIC_SKY,
  REALISTIC_STRUCTURE_SURFACES,
  REALISTIC_SURFACES,
  REALISTIC_BROADLEAVES,
  REALISTIC_CONIFERS,
  REALISTIC_TREE_SETS,
  REALISTIC_TREES_DEFAULT,
  REALISTIC_VEGETATION,
  REALISTIC_VEGETATION_KINDS,
  realisticFiles,
  grownMapFiles,
  realisticVegetation,
  REALISTIC_ROADSIDE_MODEL_NAMES,
  REALISTIC_ROADSIDE_MODELS,
  REALISTIC_BARE_TREES,
  REALISTIC_CHAIN_LINK,
  REALISTIC_CYCLIST,
  REALISTIC_PEOPLE,
  REALISTIC_DOWNTOWN_KIT,
  REALISTIC_HOUSE_ATLAS,
  REALISTIC_HOUSE_MODEL_IDS,
  houseModelFile,
  REALISTIC_DELIVERY_CAR,
  REALISTIC_FIELD_LIFE,
  REALISTIC_DELIVERY_CAR_BODIES,
  TOWN_STRUCTURE_SURFACES,
  type RealisticModel,
  type RealisticTrees,
  type RoadsideModel,
  realisticBicycleMapFiles,
  realisticBicycleMaps,
  AERO_BIKE_DEFAULT_SCHEME,
  AERO_BIKE_SCHEMES,
} from './realistic-assets';
import { committedBicycle } from './aero-bike-testing';
import { treeSlots, type TreeLevels } from './tree-levels';
import {
  DEVICE_BYTES_PER_TEXEL,
  environmentMapBytes,
  AERO_BIKE_TRIANGLES,
  HARD_SWAP_TREE_LEVELS,
  estimatedTextureBytes,
  REALISTIC_BICYCLE_SURFACES,
  REALISTIC_RIDER_SURFACES,
  REALISTIC_TOWN_SURFACES,
  REALISTIC_BUILD_BYTES,
  REALISTIC_DECORATION_TRIANGLES,
  MAPPED_BUILDING_DRAW_CALLS,
  MAPPED_BUILDING_MAX,
  MAPPED_BUILDING_MAX_CITY_FAR,
  MAPPED_BUILDING_TRIANGLES,
  REALISTIC_BUILDING_MODEL_TRIANGLES,
  REALISTIC_FRAME_TRIANGLES,
  REALISTIC_GANTRY_TRIANGLES,
  REALISTIC_GROUND_BLOBS,
  REALISTIC_GUARD_RAIL_BOXES,
  REALISTIC_GUARD_RAIL_TRIANGLES,
  REALISTIC_NEAR_MESHES,
  REALISTIC_ROCKS_UNGROUNDED,
  REALISTIC_REMOTE_RIDERS,
  REALISTIC_REMOTE_STYLISED_RIDERS,
  REALISTIC_PARK_DRESSING_TRIANGLES,
  REALISTIC_PARK_FIELD_TRIANGLES,
  REALISTIC_FIELD_LIFE_DRAW_CALLS,
  REALISTIC_FIELD_LIFE_TRIANGLES,
  REALISTIC_FAR_HILLS_BYTES,
  REALISTIC_GROUND_COVER_BYTES,
  REALISTIC_GROUND_COVER_DRAW_CALLS,
  REALISTIC_GROUND_COVER_TRIANGLES,
  REALISTIC_MOVING_CAR_TRIANGLES,
  REALISTIC_PARKED_CAR_DRAW_CALLS,
  REALISTIC_PARKED_CAR_TRIANGLES,
  REALISTIC_REMOTE_TRIANGLES,
  REALISTIC_ROAD_SIGN_TRIANGLES,
  REALISTIC_TRAFFIC_LIGHT_TRIANGLES,
  REALISTIC_VILLAGE_DRAW_CALLS,
  REALISTIC_WOODED_DRAW_CALLS,
  REALISTIC_STRUCTURE_ITEMS,
  REALISTIC_TEXTURE_CEILING_PIXELS,
  REALISTIC_RIDER_SILHOUETTE_BYTES,
  REALISTIC_SHADE_WINDOW_BYTES,
  REALISTIC_TEXTURE_MEMORY_BYTES,
  REALISTIC_GROWN_MAPS,
  REALISTIC_TEXTURE_PIXELS,
  REALISTIC_TREE_LEVELS,
  REALISTIC_TRIANGLES,
} from './realistic-budget';
import * as budget from './realistic-budget';
import { GROUND_BLOB_TRIANGLES } from './ground-blob';
import { PERSON_ANIMATION_MAX_BYTES } from './people-body';
import { readGlb } from './model-bytes-testing';
import { LITTER_CAPACITY, LITTER_KINDS } from './litter';
import { MOVING_CARS_MAX } from './moving-cars';
import { PARKED_CARS_MAX, PARKED_CARS_NEAR_MAX } from './parked-cars';
import { FIELD_ANIMALS_MAX, FIELD_ANIMALS_NEAR_MAX, FIELD_BALES_MAX } from './field-life';
import { coverAtlasBytes, GROUND_COVER_CARD_TRIANGLES, GROUND_COVER_MAX } from './ground-cover';
import {
  chainLinkFacts,
  deliveryCarFacts,
  fieldLifeFacts,
  fileImageSize,
  fileKtx2Facts,
  modelFacts,
  roadsideFacts,
  type Ktx2Facts,
  type RoadsideFacts,
} from './realistic-bytes-testing';
import { STRUCTURE_KINDS } from './scatter';
import { shadeWindowBytes } from './shade-window';
import { storedLightBytes } from './stored-light';
import { SURFACE_NOISE_BYTES } from './surface-noise';
import { BOUNDARY_PIECE_METRES, STRUCTURE_MAX_ITEMS } from './settlements';
import { SCENERY_MODELS } from './scenery-models';
import { BUILT_KINDS } from './buildings';
import { FOOTPRINT_MAX_VERTICES, footprintPlans } from './footprint-buildings';
import { denseTownFixture, footprintFixture } from './footprint-fixtures-testing';
import { HOUSE_MODELS } from './house-models';
import { mappedBuildingsOf } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import { drawnRoadFrame } from './terrain';
import { landClassMask } from './land-class';
import { cityCentreFixture } from './testing/urban-fixtures';
import { urbanClassMap } from './urban-class';
import { REALISTIC_LADDER } from './quality';
import {
  FURNITURE_CAPACITY,
  PARK_DRESSING_TRIANGLES,
  PARK_FIELD_TRIANGLES,
  FurnitureBelt,
  fieldLifeWorstTriangles,
  MappedBuildingBelt,
  realisticStructureTriangles,
  realisticStructureTrianglesOf,
  refillMappedBuildings,
  roadSignGeometry,
  signalPostGeometry,
  ScatterBelt,
  stylisedRiderTriangles,
} from './three-renderer';
import * as renderer from './three-renderer';
import { SIGNS_PER_FRAME } from './road-signs';
import { twigLevels } from './bare-trees';
import { TRAFFIC_LIGHTS_PER_FRAME } from './traffic-lights';
import { MAXIMUM_DRAWN_RIDERS } from '../net/interest';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
const WEB = fileURLToPath(new URL('../../', import.meta.url));
const at = (file: string): string => join(SHIPPED, file);

/** The transcoder's bytes, which count against the build ceiling too — #618. */
const transcoderBytes = (): number =>
  TRANSCODER_FILES.reduce((sum, file) => sum + statSync(transcoderSource(WEB, file)).size, 0);

/** What a set of files costs the build, read off disk, with the transcoder. */
const buildBytesOf = (paths: readonly string[]): number =>
  paths.reduce((sum, path) => sum + statSync(path).size, 0) + transcoderBytes();

/** Whether a set of files is inside {@link REALISTIC_BUILD_BYTES}. */
const fitsTheBuildCeiling = (paths: readonly string[]): boolean =>
  buildBytesOf(paths) <= REALISTIC_BUILD_BYTES;

/** #5034: every picture the people beside the road and the scenery cyclist wear. */
const PEOPLE_PICTURES = [
  REALISTIC_PEOPLE.heads,
  REALISTIC_PEOPLE.bodies,
  REALISTIC_PEOPLE.normals,
  REALISTIC_CYCLIST.atlas,
] as const;

const riderTriangles = modelFacts(at(REALISTIC_RIDER)).triangles;

const roadBike = (await committedBicycle(renderer)).shapes;
/** The triangles the road bike is drawn with at a level, as the renderer splits it — #5037. */
function bicycleTriangles(level: 'near' | 'mid' | 'far'): number {
  const meshes =
    level === 'far'
      ? [roadBike.far.bicycle, roadBike.far.cranks]
      : [roadBike[level].paint, roadBike[level].parts];
  return meshes.reduce(
    (sum, mesh) => sum + (mesh.getIndex()?.count ?? mesh.getAttribute('position').count) / 3,
    0,
  );
}

/** The square a blurred wheel's haze is drawn on, one a wheel — #5037. */
const HAZE_TRIANGLES = 2 * 2;

const TREE_KINDS = ['tree-broadleaf', 'tree-conifer'] as const;

/**
 * Every model of a kind that is COMMITTED, whichever set draws it — #1283:
 * the generated broadleaves and the scans they replaced are both in the build,
 * so both are held to their class's budget. Each file once.
 */
function everyModel(kind: (typeof REALISTIC_VEGETATION_KINDS)[number]): readonly RealisticModel[] {
  const models = new Map<string, RealisticModel>();
  for (const trees of REALISTIC_TREE_SETS) {
    for (const model of realisticVegetation(trees)[kind]) models.set(model.file, model);
  }
  return [...models.values()];
}

/**
 * The heaviest committed file of a kind's near level, or of the trees' middle
 * level, in ONE set — a frame draws one set's trees, never both (#1283).
 */
function heaviestNear(
  kind: (typeof REALISTIC_VEGETATION_KINDS)[number],
  trees: RealisticTrees = REALISTIC_TREES_DEFAULT,
): number {
  return Math.max(
    ...realisticVegetation(trees)[kind].map((model) => modelFacts(at(model.file)).triangles),
  );
}
function heaviestMiddle(trees: RealisticTrees = REALISTIC_TREES_DEFAULT): number {
  return Math.max(
    ...TREE_KINDS.flatMap((kind) =>
      realisticVegetation(trees)[kind].map((model) =>
        model.middle === undefined
          ? Number.POSITIVE_INFINITY
          : modelFacts(at(model.middle)).triangles,
      ),
    ),
  );
}

/**
 * The worst vegetation a frame can submit — #617: every tree slot
 * (`tree-levels.ts` §`treeSlots`, a band tree counted at BOTH its levels)
 * filled with the heaviest file of EITHER tree kind, and the nearest shrubs and
 * rocks as before.
 */
function worstVegetation(
  levels: TreeLevels = REALISTIC_TREE_LEVELS,
  trees: RealisticTrees = REALISTIC_TREES_DEFAULT,
): number {
  const slots = treeSlots(levels);
  const heaviestTree = Math.max(...TREE_KINDS.map((kind) => heaviestNear(kind, trees)));
  return (
    slots.full * heaviestTree +
    (slots.middle > 0 ? slots.middle * heaviestMiddle(trees) : 0) +
    REALISTIC_NEAR_MESHES.shrub * heaviestNear('shrub') +
    REALISTIC_NEAR_MESHES.rock * heaviestNear('rock')
  );
}

/** A box's triangles: six faces, two each. */
const BOX_TRIANGLES = 12;

/** The committed roadside models, read off their bytes — #1274. */
const roadside = Object.fromEntries(
  REALISTIC_ROADSIDE_MODEL_NAMES.map((model) => [
    model,
    roadsideFacts(at(REALISTIC_ROADSIDE_MODELS[model])),
  ]),
) as Readonly<Record<RoadsideModel, RoadsideFacts>>;

/**
 * What one realistic gantry instance submits — #1274: the unit box and the
 * barrier, one of them folded away (`three-renderer.ts` §`GantryBelt`).
 */
const GANTRY_INSTANCE_TRIANGLES = BOX_TRIANGLES + roadside.barrier.triangles;

/** One piece of litter at its heaviest, either model — #1274: the tyre's 64. */
const LITTER_TRIANGLES = Math.max(...LITTER_KINDS.map((kind) => roadside[kind].triangles));

/** The committed chain-link piece, read off its bytes — #1274. */
const chainLink = chainLinkFacts(at(REALISTIC_CHAIN_LINK.model));

/** The realistic lamp post's triangles, and the stylised one's as its belt builds it — #1274, #1536. */
const lampTriangles = roadside.lamp.triangles;
const STYLISED_LAMP_TRIANGLES = ((): number => {
  const belt = new FurnitureBelt('stylised');
  const triangles = belt.shapeOf('lamp-post').getAttribute('position').count / 3;
  belt.dispose();
  return triangles;
})();

describe('each committed file inside its class’s budget — ADR 0026 D-6', () => {
  it('keeps every model at or under its kind’s triangles', () => {
    // Non-vacuity for #1283: every broadleaf is read — the fifteen generated
    // (four until #4640), and since #1293 no scan beside them.
    expect(everyModel('tree-broadleaf')).toEqual(REALISTIC_BROADLEAVES.generated);
    expect(everyModel('tree-broadleaf')).toHaveLength(15);
    // And for #1294: both makings' conifers, four files.
    expect(everyModel('tree-conifer')).toHaveLength(
      REALISTIC_CONIFERS.generated.length + REALISTIC_CONIFERS.scanned.length,
    );
    expect(everyModel('tree-conifer').map((model) => model.name)).toContain('generated_fir_a');
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      for (const model of everyModel(kind)) {
        const { triangles } = modelFacts(at(model.file));
        expect(triangles, model.file).toBeGreaterThan(0);
        expect(triangles, model.file).toBeLessThanOrEqual(REALISTIC_TRIANGLES[kind]);
      }
    }
    expect(riderTriangles).toBeGreaterThan(0);
    expect(riderTriangles).toBeLessThanOrEqual(REALISTIC_TRIANGLES.rider);
  });

  it('keeps every building model at or under one building’s triangles — #3251, ADR 0099 D-4.2', () => {
    // Read off the committed bytes, never off `house-models.ts`' table: a heavier
    // file with an unchanged row is the defect this is for.
    const counted = REALISTIC_HOUSE_MODEL_IDS.map((id) => ({
      file: houseModelFile(id),
      triangles: modelFacts(at(houseModelFile(id))).triangles,
    }));
    expect(counted.length).toBe(HOUSE_MODELS.length);
    for (const { file, triangles } of counted) {
      expect(triangles, file).toBeGreaterThan(0);
      expect(triangles, file).toBeLessThanOrEqual(REALISTIC_BUILDING_MODEL_TRIANGLES);
    }
    // ADR 0099 D-4.2's own words: no heavier than the heaviest house committed when it was
    // set, 2 946. So the ceiling is that house's, to the next round figure and no further.
    const heaviest = Math.max(...counted.map((model) => model.triangles));
    expect(REALISTIC_BUILDING_MODEL_TRIANGLES).toBe(3_000);
    expect(heaviest).toBeGreaterThan(REALISTIC_BUILDING_MODEL_TRIANGLES - 100);
    // And the table the fit and the frame's ranking read says what the files do.
    for (const model of HOUSE_MODELS) {
      expect(model.triangles, model.id).toBe(
        counted.find((each) => each.file === houseModelFile(model.id))?.triangles,
      );
    }
    // Seven of the heaviest building the ceiling allows still fit the term every structure shares.
    expect(REALISTIC_BUILDING_MODEL_TRIANGLES * 7).toBeLessThanOrEqual(MAPPED_BUILDING_TRIANGLES);
  });

  it('keeps every roadside model under its class, with no picture and a colour a vertex — #1274', () => {
    for (const model of REALISTIC_ROADSIDE_MODEL_NAMES) {
      const facts = roadside[model];
      const file = REALISTIC_ROADSIDE_MODELS[model];
      expect(facts.triangles, file).toBeGreaterThan(0);
      expect(facts.triangles, file).toBeLessThanOrEqual(REALISTIC_TRIANGLES.roadside);
      // Drawn inside its stylised shape's call, so it brings no material and
      // no picture to make one of: geometry and COLOR_0, nothing else.
      expect(facts.attributes, file).toEqual(['COLOR_0', 'NORMAL', 'POSITION']);
      expect(facts.materials, file).toBe(0);
      expect(facts.images, file).toBe(0);
      expect(modelFacts(at(file)).images, file).toEqual([]);
      // Stood on the origin: its lowest point on the ground it is placed on.
      let lowest = Number.POSITIVE_INFINITY;
      for (let y = 1; y < facts.position.length; y += 3) {
        lowest = Math.min(lowest, facts.position[y] as number);
      }
      expect(lowest, file).toBeCloseTo(0, 4);
    }
    // Non-vacuity: the lamp is a real share of the class, the barrier a box's four times.
    expect(roadside.lamp.triangles).toBeGreaterThan(REALISTIC_TRIANGLES.roadside * 0.8);
    expect(roadside.barrier.triangles).toBe(48);
  });

  it('keeps the chain-link piece under its class, its frame a colour a vertex and its wire a cut-out — #1274', () => {
    const file = REALISTIC_CHAIN_LINK.model;
    const { frame, wire } = chainLink;
    expect(frame.triangles + wire.triangles, file).toBeLessThanOrEqual(
      REALISTIC_TRIANGLES['chain-link'],
    );
    // Non-vacuity: posts and panels, not a stub — and the wire's four planes,
    // faced both ways, two triangles a face.
    expect(frame.triangles).toBeGreaterThan(REALISTIC_TRIANGLES['chain-link'] * 0.6);
    expect(wire.triangles).toBe(16);
    // No picture and no material: the frame is coloured a vertex at a time,
    // and the wire carries the coordinates its opacity is read at.
    expect(frame.attributes, file).toEqual(['COLOR_0', 'NORMAL', 'POSITION']);
    expect(wire.attributes, file).toEqual(['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0']);
    expect(frame.materials + frame.images, file).toBe(0);
    expect(modelFacts(at(file)).images, file).toEqual([]);
    // One field boundary's piece long, standing on the origin.
    const along = (facts: typeof frame, axis: 0 | 1): number[] => {
      const values = Array.from(facts.position).filter((_, at) => at % 3 === axis);
      return [Math.min(...values), Math.max(...values)];
    };
    const [left, right] = along(frame, 0);
    expect((right as number) - (left as number)).toBeCloseTo(BOUNDARY_PIECE_METRES, 0);
    expect(along(frame, 1)[0]).toBeGreaterThanOrEqual(0);
    expect(along(frame, 1)[0]).toBeLessThan(0.02);
    // Its wire's opacity is a 1K map, a number a texel, counted with the set.
    const opacity = fileKtx2Facts(at(REALISTIC_CHAIN_LINK.wire));
    expect([opacity.width, opacity.height]).toEqual([1024, 1024]);
  });

  it('keeps every realistic fence instance, field fence and chain-link folded together, under the heaviest structure — #1274', () => {
    // Every realistic fence instance submits both shapes, one folded away
    // (`three-renderer.ts` §`RealisticStructureBelts`), so a fence's slot in
    // the structures' term is this — and that term prices every slot at the
    // heaviest structure, which stays the heaviest.
    const fence =
      realisticStructureTriangles('fence') + chainLink.frame.triangles + chainLink.wire.triangles;
    expect(fence).toBe(84 + 159);
    expect(fence).toBeLessThan(Math.max(...STRUCTURE_KINDS.map(realisticStructureTriangles)));
    expect(fence).toBeLessThanOrEqual(REALISTIC_TRIANGLES.structure);
  });

  it('keeps every map inside a model at or under the model class’s size', () => {
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      for (const model of everyModel(kind)) {
        const { images } = modelFacts(at(model.file));
        expect(images.length, `${model.file} carries no map at all`).toBeGreaterThan(0);
        for (const image of images) {
          expect(Math.max(image.width, image.height), model.file).toBeLessThanOrEqual(
            REALISTIC_TEXTURE_PIXELS.model,
          );
        }
      }
    }
  });

  it('keeps the sky, the surfaces and the impostors inside theirs, and all under 2048', () => {
    const largest = (file: string): number => {
      const size = fileImageSize(at(file));
      return Math.max(size.width, size.height);
    };
    expect(largest(REALISTIC_SKY)).toBeLessThanOrEqual(REALISTIC_TEXTURE_PIXELS.sky);
    // #627: the ground's verge, rock and scree; #1274: its crag. ⚠️ EVERY
    // surface the table names, rather than a list of them typed here: the
    // crag was a file in the build that neither this nor the memory sum below
    // read until they were derived.
    expect(Object.keys(REALISTIC_SURFACES)).toEqual(['road', 'ground', 'verge', 'rock', 'crag']);
    for (const maps of Object.values(REALISTIC_SURFACES)) {
      expect(largest(maps.colour), maps.colour).toBeLessThanOrEqual(
        REALISTIC_TEXTURE_PIXELS.surface,
      );
      expect(largest(maps.normal), maps.normal).toBeLessThanOrEqual(
        REALISTIC_TEXTURE_PIXELS.surface,
      );
    }
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      for (const model of everyModel(kind)) {
        if (model.impostor === undefined) continue;
        expect(largest(model.impostor), model.impostor).toBeLessThanOrEqual(
          REALISTIC_TEXTURE_PIXELS.impostor,
        );
        // #630, #1283: and its normals, which a generated tree renders smaller.
        if (model.impostorNormals === undefined) throw new Error(`${model.name}: no normals`);
        expect(largest(model.impostorNormals), model.impostorNormals).toBeLessThanOrEqual(
          largest(model.impostor),
        );
      }
    }
    // #475: the structures' surfaces — and #1548's mapped towns' three, at
    // their own class's 1K. Every other structure surface is still held to 512.
    for (const surface of PHOTOGRAPHIC_STRUCTURE_SURFACES) {
      const maps = REALISTIC_STRUCTURE_SURFACES[surface];
      const limit = (TOWN_STRUCTURE_SURFACES as readonly string[]).includes(surface)
        ? REALISTIC_TEXTURE_PIXELS.town
        : REALISTIC_TEXTURE_PIXELS.structure;
      for (const file of [maps.colour, maps.normal]) {
        expect(largest(file), file).toBeLessThanOrEqual(limit);
        expect(largest(file), file).toBeGreaterThan(0);
        // #1548: as wide for its height as its table says, so the renderer's
        // repeat (`surfaceRepeat`) draws a texel square. ambientCG publishes
        // some materials at 2:1, and one drawn as if square is stretched.
        const { width, height } = fileKtx2Facts(at(file));
        expect(width / height, file).toBe(maps.aspect ?? 1);
      }
    }
    for (const limit of Object.values(REALISTIC_TEXTURE_PIXELS)) {
      expect(limit).toBeLessThanOrEqual(REALISTIC_TEXTURE_CEILING_PIXELS);
    }
    expect(REALISTIC_TEXTURE_CEILING_PIXELS).toBe(2048);
  });

  it('keeps every tree’s middle level under its ceiling, carrying no map at all — #617', () => {
    for (const kind of TREE_KINDS) {
      for (const model of everyModel(kind)) {
        const file = model.middle;
        expect(file, model.name).toBeDefined();
        if (file === undefined) continue;
        const facts = modelFacts(at(file));
        // A scan is cut DOWN to the ceiling, so it sits just under it. A
        // generated tree is asked for at its size (#1283), which is a third of
        // the ceiling — and under half its own full level, or it is no level.
        const generated =
          REALISTIC_BROADLEAVES.generated.includes(model) ||
          REALISTIC_CONIFERS.generated.includes(model);
        // The floor is non-vacuity — a level of a few hundred triangles is a
        // stick: a generated fir's (#1294) is its stem and one sprig card in
        // three, 878, and a generated broadleaf's about 2 000.
        expect(facts.triangles, file).toBeGreaterThan(
          generated ? 800 : REALISTIC_TRIANGLES['tree-middle'] / 2,
        );
        expect(facts.triangles, file).toBeLessThan(modelFacts(at(model.file)).triangles / 2);
        expect(facts.triangles, file).toBeLessThanOrEqual(REALISTIC_TRIANGLES['tree-middle']);
        // It wears the near file's maps, so it adds no texture memory.
        expect(facts.images, file).toEqual([]);
        expect(facts.skinned, file).toBe(false);
        // …and every material it names is one the near file has, which is
        // what the runtime pairs its parts by.
        const names = (path: string): string[] =>
          ((readGlb(path).json as { materials?: { name?: string }[] }).materials ?? []).map(
            (material) => material.name ?? '',
          );
        const near = names(at(model.file));
        for (const name of names(at(file))) expect(near, `${file} wears ${name}`).toContain(name);
      }
    }
  });

  it('bakes the rock’s occlusion into a vertex colour, and changes nothing else about it — #620', () => {
    // #620's rock is the same 2 400 triangles and the same two 512 px maps it
    // was before the bake — `process_rock.py` only adds a colour — and the
    // colour is on every vertex without splitting one (a CORNER bake would
    // have split 2 103 vertices into 4 095 and nearly doubled the file).
    // #4669: and so is each of its five rocks, at its own count — every one
    // lighter than the boulder, the group of five stones as heavy as it.
    const counts: Readonly<Record<string, readonly [triangles: number, most: number]>> = {
      'boulder_01.glb': [2_400, 2_400],
      'rock_moss_slab.glb': [1_798, 1_800],
      'rock_moss_block.glb': [1_799, 1_800],
      'rock_field_low.glb': [1_800, 1_800],
      'rock_field_block.glb': [1_800, 1_800],
      'rock_stone_group.glb': [2_399, 2_400],
    };
    expect(REALISTIC_VEGETATION.rock.map((model) => model.file).sort()).toEqual(
      Object.keys(counts).sort(),
    );
    for (const model of REALISTIC_VEGETATION.rock) {
      const path = at(model.file);
      const facts = modelFacts(path);
      const [triangles, most] = counts[model.file] ?? [0, 0];
      expect(facts.triangles, model.file).toBe(triangles);
      expect(facts.triangles, model.file).toBeLessThanOrEqual(most);
      expect(most, model.file).toBeLessThanOrEqual(REALISTIC_TRIANGLES.rock);
      expect(facts.images, model.file).toEqual([
        { width: 512, height: 512 },
        { width: 512, height: 512 },
      ]);
      const glb = readGlb(path);
      const json = glb.json as {
        meshes: { primitives: { attributes: Record<string, number> }[] }[];
        accessors: {
          count: number;
          bufferView: number;
          componentType: number;
          type: string;
          normalized?: boolean;
        }[];
        bufferViews: { byteOffset?: number; byteLength: number }[];
      };
      const attributes = json.meshes[0]?.primitives[0]?.attributes ?? {};
      const colour = json.accessors[attributes['COLOR_0'] ?? -1];
      const position = json.accessors[attributes['POSITION'] ?? -1];
      expect(colour, `${model.file} carries no baked occlusion`).toBeDefined();
      expect(colour?.count).toBe(position?.count);
      // No vertex split by the bake: a closed stone has about half as many
      // vertices as triangles, and a seam of its maps adds a few — a corner
      // bake would have made three a triangle.
      const vertices = position?.count ?? 0;
      if (model.file === 'boulder_01.glb') expect(vertices).toBe(2_103);
      expect(vertices, model.file).toBeGreaterThan(triangles / 2);
      expect(vertices, model.file).toBeLessThan(triangles);
      // Normalized UNSIGNED_SHORT RGBA — what Blender 4.4.3 writes for the
      // ACTIVE byte-colour attribute when no node reads it, 8 bytes a vertex
      // where the node-wired FLOAT RGB it wrote first cost 12 (#686's review;
      // `process_rock.py` step 4). Read it and require an occlusion that
      // actually darkens — mean under 0.95 and a floor near 0 — while the top
      // of the rock stays lit, and an alpha of 1 everywhere, so the colour
      // makes nothing see-through.
      expect(colour?.componentType).toBe(5123);
      expect(colour?.type).toBe('VEC4');
      expect(colour?.normalized).toBe(true);
      const view = json.bufferViews[colour?.bufferView ?? -1];
      const start = view?.byteOffset ?? 0;
      const values = new Uint16Array(
        glb.binary.buffer.slice(
          glb.binary.byteOffset + start,
          glb.binary.byteOffset + start + (view?.byteLength ?? 0),
        ),
      );
      expect(values.length).toBe(4 * vertices);
      let sum = 0;
      let low = 1;
      let high = 0;
      for (let at = 0; at < values.length; at += 4) {
        const red = (values[at] as number) / 65_535;
        sum += red;
        low = Math.min(low, red);
        high = Math.max(high, red);
        expect(values[at + 3]).toBe(65_535);
      }
      const mean = sum / (values.length / 4);
      expect(mean).toBeLessThan(0.95);
      expect(mean).toBeGreaterThan(0.5);
      expect(low).toBeLessThan(0.2);
      expect(high).toBeGreaterThan(0.95);
    }
  });

  it('gives the rider a skin and nothing else one', () => {
    expect(modelFacts(at(REALISTIC_RIDER)).skinned).toBe(true);
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      for (const model of everyModel(kind)) {
        expect(modelFacts(at(model.file)).skinned, model.file).toBe(false);
      }
    }
  });
});

describe('the set as a whole inside the budget — ADR 0026 D-6', () => {
  // The bicycle's own ceilings are asserted below, in §"#5037"; the frame sum
  // reads the bicycle AS BUILT, as it does every other term (#506).
  const worstFrame = (
    trees: RealisticTrees = REALISTIC_TREES_DEFAULT,
  ): {
    readonly vegetation: number;
    readonly riders: number;
    readonly structureItems: number;
    readonly heaviestStructure: number;
    readonly blobs: number;
    readonly gantries: number;
    readonly lamps: number;
  } => {
    return {
      // #679: two gantries and the board before a line, a quad a banner —
      // and since #966 the wordmark's board on each gantry: a loop shorter
      // than the reach holds its one gate twice, and since #978 a short
      // point-to-point route holds the start's and the finish's, two either
      // way, so the sum did not move. A billboard's board is a
      // STRUCTURE in the budget (`scene.ts`), lighter than any, so the
      // structures' term below covers it.
      // ⚠️ #1274: every gantry instance submits the box AND Poly Haven's
      // barrier, whichever it is drawn as (`three-renderer.ts` §`GantryBelt`).
      gantries:
        2 * (standBoxes('gantry').length * GANTRY_INSTANCE_TRIANGLES + 2) +
        (standBoxes('board').length * GANTRY_INSTANCE_TRIANGLES + 2) +
        2 * logoBoxes().length * BOX_TRIANGLES,
      // #1274: what the realistic street's lamp posts add over the stylised
      // street's, the capacity's worth — the realistic world's alone, so
      // inside the frame (`realistic-budget.ts` §`REALISTIC_STREET_TRIANGLES`)
      // — and since the owner's ruling of 2026-11-05 its litter, at its
      // capacity and the heavier model's triangles, which is the realistic
      // world's alone too.
      lamps:
        FURNITURE_CAPACITY * (lampTriangles - STYLISED_LAMP_TRIANGLES) +
        LITTER_CAPACITY * LITTER_TRIANGLES,
      // #620: the ground blobs, every one the belt has room for, a quad each.
      blobs: REALISTIC_GROUND_BLOBS * GROUND_BLOB_TRIANGLES,
      vegetation: worstVegetation(REALISTIC_TREE_LEVELS, trees),
      // Three riders: the rider, the pacer and the ghost, each a body and a bicycle.
      // #5037: the rider's own bicycle near, everybody else's a cheaper one.
      // Each with a haze in both its wheels, as at any speed.
      riders:
        3 * (riderTriangles + HAZE_TRIANGLES) +
        bicycleTriangles('near') +
        2 * bicycleTriangles('mid'),
      // The most structures ANY realistic rung lets a frame carry, each the
      // heaviest shape any structure kind is built in. #506
      structureItems: Math.max(...REALISTIC_LADDER.map((rung) => rung.structureItems)),
      heaviestStructure: Math.max(...STRUCTURE_KINDS.map(realisticStructureTriangles)),
    };
  };

  it('holds the worst frame the caps allow under the frame’s triangles, structures included — #506', () => {
    const { vegetation, riders, structureItems, heaviestStructure, blobs, gantries, lamps } =
      worstFrame();
    // ⚠️ #506: until this the sum stopped at the riders, and 240 structures
    // at up to 640 triangles each went into no sum at all. This is the line
    // that is red on the tree #506 was filed against.
    expect(
      vegetation + riders + structureItems * heaviestStructure + blobs + gantries + lamps,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // #2685: and a full belt of headstones, walls and flags with it.
    expect(
      vegetation +
        riders +
        structureItems * heaviestStructure +
        blobs +
        gantries +
        lamps +
        PARK_DRESSING_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // #1283: with EVERY set's trees, since the owner's page can load each —
    // at every structure's ceiling, the heaviest frame the budget prices.
    for (const trees of REALISTIC_TREE_SETS) {
      const frame = worstFrame(trees);
      expect(
        frame.vegetation +
          frame.riders +
          frame.structureItems * REALISTIC_TRIANGLES.structure +
          frame.blobs +
          frame.gantries +
          frame.lamps,
        trees,
      ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    }
    // #679: the gantries inside their own ceiling, and a real sum.
    expect(gantries).toBeLessThanOrEqual(REALISTIC_GANTRY_TRIANGLES);
    expect(gantries).toBeGreaterThan(REALISTIC_GANTRY_TRIANGLES / 2);
    // #1274: the barrier and the lamp are real terms, priced off the files.
    expect(gantries).toBe(4_338);
    expect(lamps).toBe(8_640 + 640);
    // Non-vacuity: the structures are a real share of the frame — a village
    // of detailed buildings — rather than a term that rounds to nothing.
    expect(structureItems * heaviestStructure).toBeGreaterThan(10_000);
    expect(heaviestStructure).toBeGreaterThan(300);
    // #966: a billboard spends a structure's slot, so it must be no heavier
    // than the heaviest structure the term above prices every slot at.
    expect(logoBoxes().length * BOX_TRIANGLES).toBeLessThan(heaviestStructure);
  });

  it('holds it with a room’s remote riders in it too: two realistic and the stylised rest — #783', () => {
    const { vegetation, riders, structureItems, blobs, gantries, lamps } = worstFrame();
    const stylised = stylisedRiderTriangles();
    const remote =
      REALISTIC_REMOTE_RIDERS * (riderTriangles + HAZE_TRIANGLES + bicycleTriangles('mid')) +
      // #5003: and one more while a rider dissolves, drawn as both.
      (REALISTIC_REMOTE_STYLISED_RIDERS + 1) * stylised;
    // At every structure's CEILING, the frame the #506 case above allows.
    expect(
      vegetation +
        riders +
        structureItems * REALISTIC_TRIANGLES.structure +
        blobs +
        gantries +
        lamps +
        remote,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // #2685: and with a cemetery or a golf course in reach, its belt full —
    // the rule's own worst room and the belt fit together in what the worst
    // frame leaves the room (`realistic-budget.ts`
    // §`REALISTIC_PARK_DRESSING_TRIANGLES` was sized to it).
    expect(
      vegetation +
        riders +
        structureItems * REALISTIC_TRIANGLES.structure +
        blobs +
        gantries +
        lamps +
        remote +
        PARK_DRESSING_TRIANGLES +
        PARK_FIELD_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    expect(remote + PARK_DRESSING_TRIANGLES + PARK_FIELD_TRIANGLES).toBeLessThanOrEqual(
      REALISTIC_REMOTE_TRIANGLES,
    );
    expect(PARK_DRESSING_TRIANGLES).toBe(REALISTIC_PARK_DRESSING_TRIANGLES);
    // #2688: and the pitches and playgrounds after them in the same belt, in their own term.
    expect(PARK_FIELD_TRIANGLES).toBe(REALISTIC_PARK_FIELD_TRIANGLES);
    // Non-vacuity: the stylised term is real, and the room's whole K drawn
    // stylised would NOT fit — which is why the rule stops at 24, one of them
    // held for whoever dissolves (#5003).
    expect(stylised).toBeGreaterThan(1_000);
    expect(
      vegetation +
        riders +
        structureItems * REALISTIC_TRIANGLES.structure +
        blobs +
        gantries +
        lamps +
        REALISTIC_REMOTE_RIDERS * (riderTriangles + HAZE_TRIANGLES + bicycleTriangles('mid')) +
        MAXIMUM_DRAWN_RIDERS * stylised,
    ).toBeGreaterThan(REALISTIC_FRAME_TRIANGLES);
    // #681 stays blocked: this is two bodies, not a pack.
    expect(REALISTIC_REMOTE_RIDERS).toBeLessThanOrEqual(2);
    // The browser gate's ceiling: inside what the worst frame leaves, and the
    // rule's own worst inside it.
    expect(
      vegetation +
        riders +
        structureItems * REALISTIC_TRIANGLES.structure +
        blobs +
        gantries +
        lamps +
        REALISTIC_REMOTE_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    expect(remote).toBeLessThanOrEqual(REALISTIC_REMOTE_TRIANGLES);
  });

  it('holds it with every structure at its CEILING too, so a building may grow to its budget — #506', () => {
    const { vegetation, riders, structureItems, blobs, gantries, lamps } = worstFrame();
    expect(
      vegetation +
        riders +
        structureItems * REALISTIC_TRIANGLES.structure +
        blobs +
        gantries +
        lamps,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // And the figure the rungs spend is the one `realistic-budget.ts` states.
    expect(structureItems).toBe(REALISTIC_STRUCTURE_ITEMS);
  });

  it('holds it with the holiday decorations at their ceiling too, inside the frame — #1624', () => {
    const { vegetation, riders, structureItems, blobs, gantries, lamps } = worstFrame();
    const worst =
      vegetation +
      riders +
      structureItems * REALISTIC_TRIANGLES.structure +
      blobs +
      gantries +
      lamps;
    expect(worst + REALISTIC_DECORATION_TRIANGLES).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // Non-vacuity: a real share — room for an item of eight boxes on each of
    // two full villages' 116 anchors.
    expect(REALISTIC_DECORATION_TRIANGLES).toBeGreaterThanOrEqual(116 * 8 * 12);
  });

  it('holds it with a street of parked cars at their ceiling too, in the fullest frame the caps allow — #3278', () => {
    // The cars' row, priced off the committed file and not off the renderer:
    // each body's own triangles, and its four wheels'.
    const cars = deliveryCarFacts(join(SHIPPED, REALISTIC_DELIVERY_CAR));
    const trianglesOf = (name: string): number => {
      const node = cars.nodes.find((each) => each.name === name);
      if (node === undefined) throw new Error(`the cars have no ${name}`);
      return node.geometry.position.length / 9;
    };
    const bodies = REALISTIC_DELIVERY_CAR_BODIES.map((name) => ({
      far: trianglesOf(`${name}-body`),
      near:
        trianglesOf(`${name}-body`) +
        ['front-left', 'front-right', 'back-left', 'back-right'].reduce(
          (sum, wheel) => sum + trianglesOf(`${name}-wheel-${wheel}`),
          0,
        ),
    }));
    const parked =
      PARKED_CARS_NEAR_MAX * Math.max(...bodies.map((body) => body.near)) +
      (PARKED_CARS_MAX - PARKED_CARS_NEAR_MAX) * Math.max(...bodies.map((body) => body.far));
    console.log(
      `#3278: parked cars at their caps ${String(parked)} triangles ` +
        `(${String(PARKED_CARS_NEAR_MAX)} near, ${String(PARKED_CARS_MAX - PARKED_CARS_NEAR_MAX)} far), ` +
        `ceiling ${String(REALISTIC_PARKED_CAR_TRIANGLES)}`,
    );
    // The ceiling is the caps' worst, exactly: a body re-cut heavier, or a cap
    // raised, is a red test and not a quiet rise.
    expect(parked).toBe(REALISTIC_PARKED_CAR_TRIANGLES);
    // Non-vacuity: a real term — a street's worth of whole bodies.
    expect(parked).toBeGreaterThan(10_000);
    expect(Math.min(...bodies.map((body) => body.far))).toBeGreaterThanOrEqual(200);
    // The fullest frame the product can draw, with its own trees: every
    // structure at its ceiling, a room's remote riders at THEIR ceiling, a
    // full belt of park pieces, a holiday's decorations at theirs — none of
    // which excludes a street of cars — and the cars.
    const frame = worstFrame();
    const base =
      frame.vegetation +
      frame.riders +
      frame.structureItems * REALISTIC_TRIANGLES.structure +
      frame.blobs +
      frame.gantries +
      frame.lamps;
    const fullest =
      base +
      REALISTIC_REMOTE_TRIANGLES +
      PARK_DRESSING_TRIANGLES +
      PARK_FIELD_TRIANGLES +
      REALISTIC_DECORATION_TRIANGLES;
    console.log(
      `#3278: the fullest frame ${String(fullest)} triangles before the cars, ` +
        `${String(fullest + REALISTIC_PARKED_CAR_TRIANGLES)} with them, of ` +
        `${String(REALISTIC_FRAME_TRIANGLES)}`,
    );
    expect(fullest + REALISTIC_PARKED_CAR_TRIANGLES).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // And at every structure's heaviest shape as built, the #506 case.
    expect(
      frame.vegetation +
        frame.riders +
        frame.structureItems * frame.heaviestStructure +
        frame.blobs +
        frame.gantries +
        frame.lamps +
        PARK_DRESSING_TRIANGLES +
        REALISTIC_PARKED_CAR_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // #1283: with EITHER set's trees, since the owner's page can load both —
    // the frame #1283's own case prices, and the cars with it.
    for (const trees of REALISTIC_TREE_SETS) {
      const loaded = worstFrame(trees);
      expect(
        loaded.vegetation +
          loaded.riders +
          loaded.structureItems * REALISTIC_TRIANGLES.structure +
          loaded.blobs +
          loaded.gantries +
          loaded.lamps +
          REALISTIC_PARKED_CAR_TRIANGLES,
        trees,
      ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    }
    // Non-vacuity: the sum is the frame's and not a term of it — without the
    // cars' row it is under the frame by less than three streets of them.
    expect(REALISTIC_FRAME_TRIANGLES - fullest).toBeLessThan(3 * REALISTIC_PARKED_CAR_TRIANGLES);
    // No ceiling was raised to make the room.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
    expect(REALISTIC_VILLAGE_DRAW_CALLS).toBe(42);
    expect(REALISTIC_WOODED_DRAW_CALLS).toBe(35);
    // One call of their own, and none on the village's frozen frame, which has no car.
    expect(REALISTIC_PARKED_CAR_DRAW_CALLS).toBe(1);
  });

  it('holds the moving cars inside the parked cars’ term, in their call — #3283', () => {
    const cars = deliveryCarFacts(join(SHIPPED, REALISTIC_DELIVERY_CAR));
    const trianglesOf = (name: string): number => {
      const node = cars.nodes.find((each) => each.name === name);
      if (node === undefined) throw new Error(`the cars have no ${name}`);
      return node.geometry.position.length / 9;
    };
    const near = Math.max(
      ...REALISTIC_DELIVERY_CAR_BODIES.map(
        (name) =>
          trianglesOf(`${name}-body`) +
          ['front-left', 'front-right', 'back-left', 'back-right'].reduce(
            (sum, wheel) => sum + trianglesOf(`${name}-wheel-${wheel}`),
            0,
          ),
      ),
    );
    // The cap's worst, priced off the committed file.
    expect(MOVING_CARS_MAX * near).toBe(REALISTIC_MOVING_CAR_TRIANGLES);
    // Each moving car takes a parked car's place with its wheels: the parked
    // cars' near term holds them all, so the worst-frame sum above is theirs too.
    expect(MOVING_CARS_MAX).toBeLessThanOrEqual(PARKED_CARS_NEAR_MAX);
    expect(REALISTIC_MOVING_CAR_TRIANGLES).toBeLessThanOrEqual(PARKED_CARS_NEAR_MAX * near);
    // No ceiling was raised to make the room.
    expect(REALISTIC_PARKED_CAR_TRIANGLES).toBe(13_440);
    expect(REALISTIC_PARKED_CAR_DRAW_CALLS).toBe(1);
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
  });

  it('holds it with a full belt of road signs too, each inside the roadside class — #3279', () => {
    // One sign as the renderer builds it, priced off its geometry.
    const geometry = roadSignGeometry();
    const sign = geometry.getAttribute('position').count / 3;
    geometry.dispose();
    expect(sign).toBe(18);
    // A sign is a roadside model: held to the class's 240 a model.
    expect(sign).toBeLessThanOrEqual(REALISTIC_TRIANGLES.roadside);
    expect(REALISTIC_TRIANGLES.roadside).toBe(240);
    // The belt's room, exactly: a sign re-cut heavier, or a bigger belt, is red here.
    expect(SIGNS_PER_FRAME * sign).toBe(REALISTIC_ROAD_SIGN_TRIANGLES);
    // The fullest frame the caps allow — the #3278 case's, the parked cars
    // with it — and a full belt of signs inside the same frame.
    const frame = worstFrame();
    const fullest =
      frame.vegetation +
      frame.riders +
      frame.structureItems * REALISTIC_TRIANGLES.structure +
      frame.blobs +
      frame.gantries +
      frame.lamps +
      REALISTIC_REMOTE_TRIANGLES +
      PARK_DRESSING_TRIANGLES +
      PARK_FIELD_TRIANGLES +
      REALISTIC_DECORATION_TRIANGLES +
      REALISTIC_PARKED_CAR_TRIANGLES;
    console.log(
      `#3279: the fullest frame ${String(fullest)} triangles before the signs, ` +
        `${String(fullest + REALISTIC_ROAD_SIGN_TRIANGLES)} with them, of ` +
        `${String(REALISTIC_FRAME_TRIANGLES)}`,
    );
    expect(fullest + REALISTIC_ROAD_SIGN_TRIANGLES).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // No ceiling was raised to make the room.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
    expect(REALISTIC_VILLAGE_DRAW_CALLS).toBe(42);
    expect(REALISTIC_WOODED_DRAW_CALLS).toBe(35);
  });

  it('prices a full belt of traffic lights at the geometry built, each inside the roadside class — #4365', () => {
    // One light as the renderer builds it, priced off its geometry.
    const geometry = signalPostGeometry();
    const light = geometry.getAttribute('position').count / 3;
    geometry.dispose();
    expect(light).toBe(208);
    // A light is a roadside model: held to the class's 240 a model.
    expect(light).toBeLessThanOrEqual(REALISTIC_TRIANGLES.roadside);
    // The belt's room, exactly: a light re-cut heavier, or a bigger belt, is red here.
    expect(TRAFFIC_LIGHTS_PER_FRAME * light).toBe(REALISTIC_TRAFFIC_LIGHT_TRIANGLES);
    // Its term is in the fullest frame's sum below, with every other.
  });

  it('holds it with the guard rails at their ceiling too, in the fullest frame with the cars — #3284', () => {
    // The rails' row: every box the belt holds for them, a box of twelve.
    expect(REALISTIC_GUARD_RAIL_TRIANGLES).toBe(REALISTIC_GUARD_RAIL_BOXES * BOX_TRIANGLES);
    const frame = worstFrame();
    const fullest =
      frame.vegetation +
      frame.riders +
      frame.structureItems * REALISTIC_TRIANGLES.structure +
      frame.blobs +
      frame.gantries +
      frame.lamps +
      REALISTIC_REMOTE_TRIANGLES +
      PARK_DRESSING_TRIANGLES +
      PARK_FIELD_TRIANGLES +
      REALISTIC_DECORATION_TRIANGLES +
      REALISTIC_PARKED_CAR_TRIANGLES;
    console.log(
      `#3284: the fullest frame ${String(fullest)} triangles before the rails, ` +
        `${String(fullest + REALISTIC_GUARD_RAIL_TRIANGLES)} with them, of ` +
        `${String(REALISTIC_FRAME_TRIANGLES)}`,
    );
    expect(fullest + REALISTIC_GUARD_RAIL_TRIANGLES).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // And at every structure's heaviest shape as built, the #506 case, with the cars.
    expect(
      frame.vegetation +
        frame.riders +
        frame.structureItems * frame.heaviestStructure +
        frame.blobs +
        frame.gantries +
        frame.lamps +
        PARK_DRESSING_TRIANGLES +
        REALISTIC_PARKED_CAR_TRIANGLES +
        REALISTIC_GUARD_RAIL_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // With either set's trees.
    for (const trees of REALISTIC_TREE_SETS) {
      const loaded = worstFrame(trees);
      expect(
        loaded.vegetation +
          loaded.riders +
          loaded.structureItems * REALISTIC_TRIANGLES.structure +
          loaded.blobs +
          loaded.gantries +
          loaded.lamps +
          REALISTIC_PARKED_CAR_TRIANGLES +
          REALISTIC_GUARD_RAIL_TRIANGLES,
        trees,
      ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    }
    // Non-vacuity: a real row — a run of rail each side of the road.
    expect(REALISTIC_GUARD_RAIL_TRIANGLES).toBeGreaterThan(1_000);
    // No ceiling was raised to make the room, triangles or calls.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
    expect(REALISTIC_VILLAGE_DRAW_CALLS).toBe(42);
    expect(REALISTIC_WOODED_DRAW_CALLS).toBe(35);
  });

  it('holds it with the field life at its ceiling too, beside a street of parked cars and the guard rails — #3286', () => {
    // The fullest frame the #3278 case above prices — every structure at its
    // ceiling, a room's remote riders at theirs, a full belt of park pieces,
    // a holiday's decorations, a street of parked cars and #3284's guard rails —
    // and the fields.
    const frame = worstFrame();
    const fullest =
      frame.vegetation +
      frame.riders +
      frame.structureItems * REALISTIC_TRIANGLES.structure +
      frame.blobs +
      frame.gantries +
      frame.lamps +
      REALISTIC_REMOTE_TRIANGLES +
      PARK_DRESSING_TRIANGLES +
      PARK_FIELD_TRIANGLES +
      REALISTIC_DECORATION_TRIANGLES +
      REALISTIC_PARKED_CAR_TRIANGLES +
      REALISTIC_GUARD_RAIL_TRIANGLES;
    console.log(
      `#3286: field life at its ceiling ${String(REALISTIC_FIELD_LIFE_TRIANGLES)} triangles ` +
        `(${String(fieldLifeWorstTriangles(fieldLifeFacts(join(SHIPPED, REALISTIC_FIELD_LIFE)).shapes))} as built); the fullest frame ` +
        `${String(fullest)} before it, ${String(fullest + REALISTIC_FIELD_LIFE_TRIANGLES)} with it, ` +
        `of ${String(REALISTIC_FRAME_TRIANGLES)}`,
    );
    expect(fullest + REALISTIC_FIELD_LIFE_TRIANGLES).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // And at every structure's heaviest shape as built, the #506 case.
    expect(
      frame.vegetation +
        frame.riders +
        frame.structureItems * frame.heaviestStructure +
        frame.blobs +
        frame.gantries +
        frame.lamps +
        PARK_DRESSING_TRIANGLES +
        REALISTIC_PARKED_CAR_TRIANGLES +
        REALISTIC_GUARD_RAIL_TRIANGLES +
        REALISTIC_FIELD_LIFE_TRIANGLES,
    ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // With either set's trees, since the owner's page can load both.
    for (const trees of REALISTIC_TREE_SETS) {
      const loaded = worstFrame(trees);
      expect(
        loaded.vegetation +
          loaded.riders +
          loaded.structureItems * REALISTIC_TRIANGLES.structure +
          loaded.blobs +
          loaded.gantries +
          loaded.lamps +
          REALISTIC_PARKED_CAR_TRIANGLES +
          REALISTIC_GUARD_RAIL_TRIANGLES +
          REALISTIC_FIELD_LIFE_TRIANGLES,
        trees,
      ).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    }
    // What is built — the committed cow, sheep and bale since #3384 — is inside
    // the ceiling the frame prices, which is the caps at their classes'
    // ceilings: a cow may grow to 600 without either moving.
    expect(
      fieldLifeWorstTriangles(fieldLifeFacts(join(SHIPPED, REALISTIC_FIELD_LIFE)).shapes),
    ).toBeLessThanOrEqual(REALISTIC_FIELD_LIFE_TRIANGLES);
    expect(REALISTIC_FIELD_LIFE_TRIANGLES).toBe(
      FIELD_ANIMALS_NEAR_MAX * REALISTIC_TRIANGLES.animal +
        (FIELD_ANIMALS_MAX - FIELD_ANIMALS_NEAR_MAX) * REALISTIC_TRIANGLES['animal-far'] +
        FIELD_BALES_MAX * REALISTIC_TRIANGLES.bale,
    );
    // Non-vacuity: a real term, a herd's worth of the class's ceiling.
    expect(REALISTIC_FIELD_LIFE_TRIANGLES).toBeGreaterThan(5 * REALISTIC_TRIANGLES.animal);
    // No ceiling was raised to make the room, and one call of its own.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
    expect(REALISTIC_WOODED_DRAW_CALLS).toBe(35);
    expect(REALISTIC_VILLAGE_DRAW_CALLS).toBe(42);
    expect(REALISTIC_FIELD_LIFE_DRAW_CALLS).toBe(1);
  });

  it('holds the fullest frame with EVERY term inside the frame at once, and classes every triangle figure — #3494', () => {
    // Each case above adds its own term to the fullest frame before it, so
    // the signs' case left out the rails and the field life, and the field
    // life's case left out the signs: no case held the frame with every term
    // at once. This one sums them all, and the figure list below is DERIVED
    // from `realistic-budget.ts`' exports, so a new triangle figure that is
    // neither added here nor said to be outside is a red test.
    const inside = [
      'REALISTIC_REMOTE_TRIANGLES',
      'REALISTIC_PARK_DRESSING_TRIANGLES',
      'REALISTIC_PARK_FIELD_TRIANGLES',
      'REALISTIC_DECORATION_TRIANGLES',
      'REALISTIC_PARKED_CAR_TRIANGLES',
      'REALISTIC_GUARD_RAIL_TRIANGLES',
      'REALISTIC_FIELD_LIFE_TRIANGLES',
      'REALISTIC_ROAD_SIGN_TRIANGLES',
      'REALISTIC_TRAFFIC_LIGHT_TRIANGLES',
      // #4642: the ground cover beside the road, in what the frame had left.
      'REALISTIC_GROUND_COVER_TRIANGLES',
    ] as const;
    // Every other figure, and why it is not a term of its own in the sum.
    const notATerm: Readonly<Record<string, string>> = {
      REALISTIC_FRAME_TRIANGLES: 'the ceiling the sum is held to',
      DELIVERY_VILLAGE_FRAME_TRIANGLES: 'a Delivery round’s own frame, held in its own case',
      DELIVERY_CAR_TRIANGLES: 'a Delivery round’s obstacles, never on this frame',
      REALISTIC_BUILDING_MODEL_TRIANGLES: 'a model’s ceiling, inside the structures’ term',
      REALISTIC_KIT_WRAP_TRIANGLES: 'a wrap’s ceiling, inside the structures’ term',
      MAPPED_BUILDING_TRIANGLES: 'the structures’ term itself, in the base',
      REALISTIC_SKYLINE_TRIANGLES:
        'the town in the distance, given only what the structures’ term has left (#4643)',
      MAPPED_KIT_TRIANGLES: 'the wraps’ share, inside the structures’ term',
      REALISTIC_GANTRY_TRIANGLES: 'the gantries’ ceiling: the base reads them as built',
      REALISTIC_WINTER_LIGHTS_TRIANGLES: 'a share of the decorations’ term',
      COURSE_DRESSING_TRIANGLES: 'a share of the decorations’ term (#2389)',
      REALISTIC_MOVING_CAR_TRIANGLES: 'inside the parked cars’ term, in their places',
      REALISTIC_STREET_TRIANGLES: 'outside, but its lamps and litter, which the base carries',
      REALISTIC_PEOPLE_TRIANGLES: 'outside, by the owner’s ruling of 2026-10-24',
      REALISTIC_SCENERY_CYCLIST_TRIANGLES: 'outside, as the people are',
      REALISTIC_RAIL_TRACK_TRIANGLES: 'outside: side roads, which the frame counts none of',
      RAIL_TRACK_NEAR_PIECE_TRIANGLES: 'a piece of the railway’s figure',
      RAIL_TRACK_FAR_PIECE_TRIANGLES: 'a piece of the railway’s figure',
      RAIL_CROSSING_FURNITURE_TRIANGLES: 'a piece of the railway’s figure',
    };
    const figures = Object.entries(budget)
      .filter(([name, value]) => name.endsWith('_TRIANGLES') && typeof value === 'number')
      .map(([name]) => name)
      .sort();
    expect(figures).toEqual([...inside, ...Object.keys(notATerm)].sort());
    const figure = (name: string): number => {
      const value: unknown = (budget as Readonly<Record<string, unknown>>)[name];
      if (typeof value !== 'number') throw new Error(`realistic-budget.ts has no ${name}`);
      return value;
    };
    const terms = inside.reduce((sum, name) => sum + figure(name), 0);
    // The park belt's two terms are the renderer's own, exactly, so the sum
    // prices what is built.
    expect(PARK_DRESSING_TRIANGLES).toBe(REALISTIC_PARK_DRESSING_TRIANGLES);
    expect(PARK_FIELD_TRIANGLES).toBe(REALISTIC_PARK_FIELD_TRIANGLES);
    const frame = worstFrame();
    const fullest =
      frame.vegetation +
      frame.riders +
      frame.structureItems * REALISTIC_TRIANGLES.structure +
      frame.blobs +
      frame.gantries +
      frame.lamps +
      terms;
    console.log(
      `#3494: the fullest frame with every term ${String(fullest)} triangles, of ` +
        `${String(REALISTIC_FRAME_TRIANGLES)}`,
    );
    expect(fullest).toBeLessThanOrEqual(REALISTIC_FRAME_TRIANGLES);
    // Non-vacuity: the sum is tighter than any case above's — less is left
    // than the field life and the signs together, the two that no earlier
    // case held side by side.
    expect(REALISTIC_FRAME_TRIANGLES - fullest).toBeLessThan(
      REALISTIC_FIELD_LIFE_TRIANGLES + REALISTIC_ROAD_SIGN_TRIANGLES + 5_000,
    );
    // No ceiling was raised to make the room.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
  });

  it('holds the ground cover in what the frame had left: 920 triangles, one call, a picture under 1 MiB — #4642', () => {
    // What the belt can submit is what the budget names, exactly.
    expect(GROUND_COVER_MAX * GROUND_COVER_CARD_TRIANGLES).toBe(REALISTIC_GROUND_COVER_TRIANGLES);
    expect(REALISTIC_GROUND_COVER_TRIANGLES).toBe(920);
    expect(REALISTIC_GROUND_COVER_DRAW_CALLS).toBe(1);
    // ⚠️ The room it was fitted to: 936 triangles were left before it with
    // every other term at its ceiling (the case above, which now sums it).
    expect(REALISTIC_GROUND_COVER_TRIANGLES).toBeLessThanOrEqual(936);
    // The picture, as built, inside its own ceiling.
    expect(coverAtlasBytes()).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_BYTES);
    expect(REALISTIC_GROUND_COVER_BYTES).toBe(2 ** 20);
    // No ceiling was raised to make the room: the wooded frame's, the
    // village's freeze and the frame's triangles are what they were.
    expect(REALISTIC_WOODED_DRAW_CALLS).toBe(35);
    expect(REALISTIC_VILLAGE_DRAW_CALLS).toBe(42);
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
  });

  it('holds it with a covered town at MAPPED_BUILDING_MAX, the structure term unchanged — #1549', () => {
    const { vegetation, riders, structureItems, blobs, gantries, lamps } = worstFrame();
    const structureTerm = structureItems * REALISTIC_TRIANGLES.structure;
    // The term is the one the frame has priced since #506, not a new one.
    expect(structureTerm).toBe(23_040);
    expect(MAPPED_BUILDING_TRIANGLES).toBe(structureTerm);
    const dense = denseTownFixture();
    const town = mappedBuildingsOf(
      footprintPlans(dense.corridor, landClassMask(dense.corridor), dense.profile, dense.origin)
        .plans,
    );
    const road = drawnRoadFrame(dense.profile, dense.origin, 700);
    if (road === undefined) throw new Error('the dense road has no direction there');
    const building = (z: number): ScatterItem => ({
      kind: 'building',
      x: 20,
      y: 0,
      z,
      rotation: 0,
      scale: 1,
      variant: 0,
    });
    for (const procedural of [0, 10, 30, structureItems]) {
      const belt = new MappedBuildingBelt(town, new Map());
      const cap = refillMappedBuildings(
        belt,
        { buildings: town, chunk: 7, x: road.x, z: road.z },
        Array.from({ length: procedural }, (_, at) => building(at * 10)),
        0,
        structureItems,
      );
      const mapped = belt.stats.triangles;
      belt.dispose();
      // Ranked together by distance (#1586), at the term's price each; until
      // the next refill the procedural keep to what the town left…
      const drawnProcedural = Math.min(procedural, cap ?? 0);
      const structures = drawnProcedural * REALISTIC_TRIANGLES.structure + mapped;
      expect(structures, String(procedural)).toBeLessThanOrEqual(structureTerm);
      // …and the cap itself, all of it spent, holds the term too.
      expect(
        (cap ?? 0) * REALISTIC_TRIANGLES.structure + mapped,
        String(procedural),
      ).toBeLessThanOrEqual(structureTerm);
      expect(vegetation + riders + structures + blobs + gantries + lamps).toBeLessThanOrEqual(
        REALISTIC_FRAME_TRIANGLES,
      );
      if (procedural === 0) {
        // Non-vacuity: a covered town at its count cap, a real share of the term.
        expect(belt.stats.buildings).toBe(MAPPED_BUILDING_MAX);
        expect(mapped).toBeGreaterThan(REALISTIC_TRIANGLES.structure);
      }
      // A frame whose procedural structures fill the term, all of them farther
      // than the town's nearest, still draws the town (#1586), and the cap
      // drops the procedural structures it has no room for.
      if (procedural === structureItems) {
        expect(belt.stats.buildings).toBeGreaterThan(0);
        expect(cap).toBeLessThan(procedural);
      }
    }
  });

  it('keeps the caps #1638 may not move: 36 outside a city, the city cap off, the stylised 240, six calls and the term', () => {
    // ADR 0054 D-5.6: the cap rises only to a number the tablet measured, and
    // only in a city centre at the far level. None is measured yet.
    expect(MAPPED_BUILDING_MAX).toBe(36);
    expect(MAPPED_BUILDING_MAX_CITY_FAR).toBeUndefined();
    expect(STRUCTURE_MAX_ITEMS).toBe(240);
    expect(MAPPED_BUILDING_DRAW_CALLS).toBe(6);
    expect(MAPPED_BUILDING_TRIANGLES).toBe(23_040);
  });

  it('holds the term, the six calls and the 36 blobs with a candidate city cap on — #1638', () => {
    const city = cityCentreFixture();
    const land = landClassMask(city.corridor);
    const { plans } = footprintPlans(
      city.corridor,
      land,
      city.profile,
      city.origin,
      FOOTPRINT_MAX_VERTICES,
      urbanClassMap(city.corridor, land, city.profile),
    );
    const road = drawnRoadFrame(city.profile, city.origin, 1_500);
    if (road === undefined) throw new Error('the city road has no direction there');
    const { structureItems } = worstFrame();
    for (const cap of [undefined, 2 * MAPPED_BUILDING_MAX, 4 * MAPPED_BUILDING_MAX]) {
      const town = mappedBuildingsOf(plans, cap);
      const belt = new MappedBuildingBelt(town, new Map());
      const left = refillMappedBuildings(
        belt,
        { buildings: town, chunk: 15, x: road.x, z: road.z },
        [],
        0,
        structureItems,
      );
      const { stats, grounded } = belt;
      belt.dispose();
      // Non-vacuity: the candidate draws more buildings than the 36.
      expect(stats.buildings, String(cap)).toBe(cap ?? MAPPED_BUILDING_MAX);
      expect(stats.triangles).toBeLessThanOrEqual(MAPPED_BUILDING_TRIANGLES);
      expect((left ?? 0) * REALISTIC_TRIANGLES.structure + stats.triangles).toBeLessThanOrEqual(
        MAPPED_BUILDING_TRIANGLES,
      );
      expect(stats.drawCalls).toBeLessThanOrEqual(MAPPED_BUILDING_DRAW_CALLS);
      // The boxes past the 36 carry no blob, so REALISTIC_GROUND_BLOBS holds.
      expect(grounded.count).toBe(MAPPED_BUILDING_MAX);
    }
  });

  it('counts a ground blob under every mesh, structure and mapped building a frame can draw, inside 196 — #620, #1657', () => {
    const { blobs, structureItems } = worstFrame();
    // Every tree at the full or middle level, every shrub mesh and all but the
    // furthest rocks (#5002), every structure the richest realistic rung
    // carries, and since #1657 every mapped building the belt draws: the
    // belt's capacity, and so the most a frame can submit.
    const trees = REALISTIC_TREE_LEVELS.near + REALISTIC_TREE_LEVELS.middle;
    expect(REALISTIC_GROUND_BLOBS).toBe(
      trees +
        REALISTIC_NEAR_MESHES.shrub +
        REALISTIC_NEAR_MESHES.rock -
        REALISTIC_ROCKS_UNGROUNDED +
        structureItems +
        MAPPED_BUILDING_MAX,
    );
    // #620's 62, raised by the town's 36 (the owner's ruling (d) on #1657) and no more.
    expect(REALISTIC_GROUND_BLOBS).toBe(62 + 36);
    expect(GROUND_BLOB_TRIANGLES).toBe(2);
    expect(blobs).toBe(124 + 72);
    console.log(
      `#620: ${String(REALISTIC_GROUND_BLOBS)} ground blobs at most, ${String(blobs)} triangles`,
    );
  });

  it('falls with the trees’ middle level by at least 9 000 triangles, in every set that ships — #617, #1293', () => {
    // ⚠️ **This held 60 000 until #1293, and a reviewer who remembers that is
    // reading the scans' figure.** 60 000 is what the middle level took off
    // the SCANNED trees it was made for, 24 000 to 28 000 triangles each:
    // 64 000 by #617's own sum, read off the committed files for the last
    // time on 2026-11-26 (232 692 before, 168 692 after). The scanned
    // broadleaves are deleted (the owner's ruling of 2026-11-26), so that sum
    // was of a set nothing can draw. What is held now is each set that still
    // ships, against the control the browser gate draws: the six nearest
    // trees full and no middle level, a hard swap.
    //
    // The floor is the browser gate's own (`game.browser.spec.ts`
    // §`TRIANGLES_FALL_AT_LEAST`, 9 000, measured on the frame a ride draws),
    // so the two are one figure: a middle level that stopped being lighter
    // than its tree — or a band that grew — is under it in both.
    for (const trees of REALISTIC_TREE_SETS) {
      const now = worstVegetation(REALISTIC_TREE_LEVELS, trees);
      const hardSwap = worstVegetation(HARD_SWAP_TREE_LEVELS, trees);
      console.log(
        `#617 (${trees}): worst vegetation ${String(now)} triangles, ${String(hardSwap)} with the ` +
          `hard swap — ${String(hardSwap - now)} fewer; the heaviest tree ` +
          `${String(Math.max(...TREE_KINDS.map((kind) => heaviestNear(kind, trees))))}, ` +
          `the heaviest middle tree ${String(heaviestMiddle(trees))}`,
      );
      expect(hardSwap - now, trees).toBeGreaterThanOrEqual(9_000);
    }
    // Measured 2026-11-26, off the committed files: 13 520 with the trees a
    // ride draws, and 59 996 with the scanned firs, each 23 996 triangles.
    expect(
      worstVegetation(HARD_SWAP_TREE_LEVELS, 'scanned-conifers') -
        worstVegetation(REALISTIC_TREE_LEVELS, 'scanned-conifers'),
    ).toBeGreaterThan(
      worstVegetation(HARD_SWAP_TREE_LEVELS, 'generated') -
        worstVegetation(REALISTIC_TREE_LEVELS, 'generated'),
    );
    // The frame's figure is unchanged: what fell is the worst case under it.
    expect(REALISTIC_FRAME_TRIANGLES).toBe(300_000);
  });

  it('asks no more of a frame whose trees hand over than of one whose trees do not — #5002', () => {
    // A tree between two levels holds a slot of each, so the worst frame is
    // the slots, full: two full trees and six middle ones, as it was when a
    // band of one tree a hand-over was counted on top of one and four.
    for (const trees of REALISTIC_TREE_SETS) {
      const worst = worstVegetation(REALISTIC_TREE_LEVELS, trees);
      expect(worstVegetation({ ...REALISTIC_TREE_LEVELS, dithered: false }, trees), trees).toBe(
        worst,
      );
      const fewer = worstVegetation({ ...REALISTIC_TREE_LEVELS, near: 0, middle: 0 }, trees);
      expect(worst - fewer, trees).toBe(
        2 * Math.max(...TREE_KINDS.map((kind) => heaviestNear(kind, trees))) +
          6 * heaviestMiddle(trees),
      );
    }
  });

  it('spends under a third of what the scanned broadleaves did, slot for slot — #1283', () => {
    // ⚠️ **Until #1293 this read the scans off disk beside the generated
    // trees.** They are deleted (the owner's ruling of 2026-11-26), so their
    // side of the comparison is the figures they last measured, read off the
    // committed files on 2026-11-26 before they went: a scan at its ceiling,
    // 28 000 triangles; a broadleaf wood's tree slots, 91 940; and the worst
    // vegetation with every tree a scan, 168 692.
    const SCANNED_BROADLEAF_WOOD = 91_940;
    const SCANNED_WORST_VEGETATION = 168_692;
    const generated = worstVegetation(REALISTIC_TREE_LEVELS, 'generated');
    const slots = treeSlots(REALISTIC_TREE_LEVELS);
    // Every tree slot filled with a BROADLEAF: the frame a rider sees in a
    // broadleaf wood.
    const broadleafWood =
      slots.full * heaviestNear('tree-broadleaf', 'generated') +
      slots.middle *
        Math.max(
          ...REALISTIC_BROADLEAVES.generated.map((model) =>
            model.middle === undefined ? Infinity : modelFacts(at(model.middle)).triangles,
          ),
        );
    console.log(
      `#1283: worst vegetation ${String(generated)} triangles ` +
        `(since #1294 the worst tree is a broadleaf); ` +
        `a broadleaf wood's trees ${String(broadleafWood)}; ` +
        `the heaviest generated tree ${String(heaviestNear('tree-broadleaf', 'generated'))}`,
    );
    // The worst frame did not rise — no budget was raised to make room…
    expect(generated).toBeLessThanOrEqual(SCANNED_WORST_VEGETATION);
    // …and where the trees ARE broadleaves it is under a third.
    expect(broadleafWood).toBeLessThan(SCANNED_BROADLEAF_WOOD / 3);
    // Non-vacuity: real trees at real levels, not a wood of nothing.
    expect(broadleafWood).toBeGreaterThan(20_000);
    // A generated tree is asked for well under the class's ceiling, which did
    // not move: what is spent fell, the ceiling on what may be spent did not.
    expect(heaviestNear('tree-broadleaf', 'generated')).toBeLessThan(
      REALISTIC_TRIANGLES['tree-broadleaf'] / 3,
    );
    expect(REALISTIC_TRIANGLES['tree-broadleaf']).toBe(28_000);
    expect(REALISTIC_TRIANGLES['tree-middle']).toBe(6_000);
  });

  it('draws fewer triangles with the generated firs than with the scanned ones, slot for slot — #1294', () => {
    // The fir's own pair: the generated broadleaves in both, so what differs
    // is the conifers and nothing else.
    const scanned = worstVegetation(REALISTIC_TREE_LEVELS, 'scanned-conifers');
    const generated = worstVegetation(REALISTIC_TREE_LEVELS, 'generated');
    const slots = treeSlots(REALISTIC_TREE_LEVELS);
    // Every tree slot filled with a CONIFER: the owner's route, mostly.
    const coniferWood = (trees: RealisticTrees): number =>
      slots.full * heaviestNear('tree-conifer', trees) +
      slots.middle *
        Math.max(
          ...realisticVegetation(trees)['tree-conifer'].map((model) =>
            model.middle === undefined ? Infinity : modelFacts(at(model.middle)).triangles,
          ),
        );
    console.log(
      `#1294: worst vegetation ${String(generated)} triangles with the generated firs, ` +
        `${String(scanned)} with the scanned ones; a conifer wood's trees ` +
        `${String(coniferWood('generated'))} generated, ${String(coniferWood('scanned-conifers'))} scanned; ` +
        `the heaviest generated fir ${String(heaviestNear('tree-conifer', 'generated'))}, ` +
        `the heaviest scanned ${String(heaviestNear('tree-conifer', 'scanned-conifers'))}`,
    );
    // With the scanned firs the worst tree a frame can draw IS a fir; with
    // the generated ones it is an oak, so the worst frame falls.
    expect(generated).toBeLessThan(scanned);
    expect(heaviestNear('tree-conifer', 'scanned-conifers')).toBeGreaterThan(
      heaviestNear('tree-broadleaf', 'scanned-conifers'),
    );
    expect(heaviestNear('tree-conifer', 'generated')).toBeLessThan(
      heaviestNear('tree-broadleaf', 'generated'),
    );
    // Where the trees ARE conifers it falls to under a quarter.
    expect(coniferWood('generated')).toBeLessThan(coniferWood('scanned-conifers') / 4);
    // Non-vacuity: the scans' figure is a real one, near their ceilings.
    expect(coniferWood('scanned-conifers')).toBeGreaterThan(70_000);
    // The ceiling on what a conifer may spend did not move.
    expect(heaviestNear('tree-conifer', 'generated')).toBeLessThan(
      REALISTIC_TRIANGLES['tree-conifer'] / 4,
    );
    expect(REALISTIC_TRIANGLES['tree-conifer']).toBe(24_000);
    // The sets differ in their conifers alone, and the scans' set is #1283's.
    expect(realisticVegetation('scanned-conifers')['tree-broadleaf']).toBe(
      realisticVegetation('generated')['tree-broadleaf'],
    );
    expect(realisticVegetation('scanned-conifers')['tree-conifer']).toBe(
      REALISTIC_CONIFERS.scanned,
    );
    expect(realisticVegetation('generated')['tree-conifer']).toBe(REALISTIC_CONIFERS.generated);
  });

  /**
   * Every committed texture but the sky, read off disk, by class — #618:
   * each a KTX2 file, whose own header says its size and encoding.
   */
  const textures = (
    trees: RealisticTrees = REALISTIC_TREES_DEFAULT,
  ): readonly {
    readonly role:
      | 'surface'
      | 'structure'
      | 'model'
      | 'impostor'
      | 'impostor-normals'
      | 'bicycle'
      | 'rider'
      | 'chain-link'
      | 'house-models'
      | 'downtown-kit'
      | 'bare-trees'
      | 'grown'
      | 'people';
    readonly facts: Ktx2Facts;
  }[] => [
    // #5034: the people's three pictures and the scenery cyclist's, which every
    // load holds. ⚠️ Until #5034 the people's one atlas was not counted here.
    ...PEOPLE_PICTURES.map((file) => ({ role: 'people' as const, facts: fileKtx2Facts(at(file)) })),
    // #3322: the grown species' leaf atlas and barks, which every load holds.
    ...grownMapFiles().map((file) => ({ role: 'grown' as const, facts: fileKtx2Facts(at(file)) })),
    // #3353: the house models' one atlas (#1585) and the downtown kit's (#3334), each held to
    // its own class ceiling in `house-models.test.ts` and `facade-kit.test.ts`, and counted
    // here in the frame's: a ride with both loaded is handed both.
    { role: 'house-models' as const, facts: fileKtx2Facts(at(REALISTIC_HOUSE_ATLAS)) },
    { role: 'downtown-kit' as const, facts: fileKtx2Facts(at(REALISTIC_DOWNTOWN_KIT.atlas)) },
    // #4860: the broadleaves with their leaves down, which every load holds.
    { role: 'bare-trees' as const, facts: fileKtx2Facts(at(REALISTIC_BARE_TREES)) },
    // #1274: the chain-link fence's wire, a number a texel, which every
    // realistic fence's material holds.
    { role: 'chain-link' as const, facts: fileKtx2Facts(at(REALISTIC_CHAIN_LINK.wire)) },
    // #623: the rider's kit, relief and occlusion.
    ...REALISTIC_RIDER_MAP_NAMES.map((map) => ({
      role: 'rider' as const,
      facts: fileKtx2Facts(at(REALISTIC_RIDER_MAPS[map])),
    })),
    // #5037: the bicycle's six, in the scheme a ride loads.
    ...REALISTIC_BICYCLE_MAP_NAMES.map((map) => ({
      role: 'bicycle' as const,
      facts: fileKtx2Facts(at(realisticBicycleMaps(AERO_BIKE_DEFAULT_SCHEME)[map])),
    })),
    // Every surface the table names — #1274's crag with them.
    ...Object.values(REALISTIC_SURFACES).flatMap((maps) =>
      [maps.colour, maps.normal].map((file) => ({
        role: 'surface' as const,
        facts: fileKtx2Facts(at(file)),
      })),
    ),
    ...PHOTOGRAPHIC_STRUCTURE_SURFACES.flatMap((surface) => {
      const maps = REALISTIC_STRUCTURE_SURFACES[surface];
      return [maps.colour, maps.normal].map((file) => ({
        role: 'structure' as const,
        facts: fileKtx2Facts(at(file)),
      }));
    }),
    // #1283: ONE set's trees — a load holds the generated firs or the
    // scanned ones, never both, so each set is its own estimate.
    ...REALISTIC_VEGETATION_KINDS.flatMap((kind) =>
      realisticVegetation(trees)[kind].flatMap((model) => [
        ...modelFacts(at(model.file)).ktx2.map((facts) => ({ role: 'model' as const, facts })),
        ...(model.impostor === undefined
          ? []
          : [{ role: 'impostor' as const, facts: fileKtx2Facts(at(model.impostor)) }]),
        // #630: the strip's normals, priced as the normal maps they are.
        ...(model.impostorNormals === undefined
          ? []
          : [
              {
                role: 'impostor-normals' as const,
                facts: fileKtx2Facts(at(model.impostorNormals)),
              },
            ]),
      ]),
    ),
  ];

  /** What the tablet is handed per texel for one KTX2 file. @see DEVICE_BYTES_PER_TEXEL */
  const onTheTablet = (facts: Ktx2Facts): number =>
    facts.scheme === 'uastc'
      ? DEVICE_BYTES_PER_TEXEL.uastc
      : facts.alpha
        ? DEVICE_BYTES_PER_TEXEL['etc1s-alpha']
        : DEVICE_BYTES_PER_TEXEL.etc1s;

  /** The sky alone: half-float with no mipmaps, and the environment prefiltered from it. */
  const skyBytes = (): number => {
    const sky = fileImageSize(at(REALISTIC_SKY));
    return (
      estimatedTextureBytes({ ...sky, bytesPerTexel: 8, mipmapped: false }) +
      environmentMapBytes(sky.width)
    );
  };

  /** #4860: the one card of twigs the bare broadleaves' meshes wear, made at load. */
  const twigCardBytes = (): number =>
    twigLevels().reduce((sum, { texels }) => sum + texels.length, 0);

  it('commits every texture but the sky as KTX2, a full mipmap chain each — #618', () => {
    // #1283: of EVERY set, since each is committed.
    for (const trees of REALISTIC_TREE_SETS) {
      const all = textures(trees);
      // Non-vacuity: the whole set, read — eight surface maps, fourteen structure
      // maps, four impostors and every map in a tree, shrub and rock.
      expect(all.length, trees).toBeGreaterThanOrEqual(40);
      for (const { role, facts } of all) {
        const full = Math.floor(Math.log2(Math.max(facts.width, facts.height))) + 1;
        expect(facts.levels, `${role} ${JSON.stringify(facts)}`).toBe(full);
      }
    }
    // And no JPEG or PNG is left in a model for three to decode to RGBA8.
    for (const kind of REALISTIC_VEGETATION_KINDS) {
      for (const model of everyModel(kind)) {
        const facts = modelFacts(at(model.file));
        expect(facts.ktx2.length, model.file).toBe(facts.images.length);
      }
    }
  });

  /** One set's estimated texture memory on the tablet, the sky and what is made at load included. */
  const estimatedMemory = (trees: RealisticTrees): number => {
    const banners = estimatedTextureBytes({
      width: BANNER_CELL_WIDTH,
      height: BANNER_CELL_HEIGHT * BANNER_CELLS,
      bytesPerTexel: 1,
      mipmapped: true,
    });
    return (
      textures(trees).reduce(
        (sum, { facts }) =>
          sum +
          estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
        0,
      ) +
      skyBytes() +
      REALISTIC_RIDER_SILHOUETTE_BYTES +
      // #1541: the people's three tables, made at load at their own ceiling.
      PERSON_ANIMATION_MAX_BYTES +
      // #4642: the ground cover's picture, painted at load at its own ceiling.
      REALISTIC_GROUND_COVER_BYTES +
      REALISTIC_FAR_HILLS_BYTES +
      twigCardBytes() +
      banners
    );
  };

  it('asks for less texture memory with the generated trees than with the scans — #1283, #1294', () => {
    // ⚠️ **Until #1293 this priced every tree a scan as well** — 78.40 MiB,
    // read off the committed files for the last time on 2026-11-26. The
    // scanned broadleaves are deleted, so the scans' side is the scanned firs
    // beside the generated broadleaves, the one other set that ships.
    const SCANNED_SET_BYTES = 78.4 * 2 ** 20;
    const generated = estimatedMemory('generated');
    const scannedFirs = estimatedMemory('scanned-conifers');
    const mib = (bytes: number): string => (bytes / 2 ** 20).toFixed(2);
    const trees = (which: RealisticTrees): number =>
      textures(which)
        .filter(
          (each) =>
            each.role !== 'surface' &&
            each.role !== 'structure' &&
            each.role !== 'chain-link' &&
            each.role !== 'house-models' &&
            each.role !== 'downtown-kit',
        )
        .reduce(
          (sum, { facts }) =>
            sum +
            estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
          0,
        );
    console.log(
      `#1283, #1294: texture memory estimated ${mib(generated)} MiB with the generated trees, ` +
        `${mib(scannedFirs)} MiB with the scanned firs — ${mib(scannedFirs - generated)} MiB less; ` +
        `models, impostors, rider and bicycle ${mib(trees('generated'))} against ` +
        `${mib(trees('scanned-conifers'))}`,
    );
    // Either set alone, inside the ceiling — which did not move.
    expect(generated).toBeLessThanOrEqual(REALISTIC_TEXTURE_MEMORY_BYTES);
    expect(scannedFirs).toBeLessThanOrEqual(REALISTIC_TEXTURE_MEMORY_BYTES);
    expect(REALISTIC_TEXTURE_MEMORY_BYTES).toBe(160 * 2 ** 20);
    // Each step toward generated asks for less: smaller maps and smaller strips.
    expect(generated).toBeLessThan(scannedFirs);
    // #3353: the 78.40 MiB priced no building atlas, so they are taken off to compare like with like.
    // #4860: nor any tree with its leaves down, which every set holds, #5034: nor anybody
    // beside the road. #5002: and it
    // priced one distant picture a species, so the second and third broadleaf's go too.
    // #5037: and the road bike's maps are no tree's, and are twenty times what the bicycle's were.
    const unpriced = [
      ...textures('scanned-conifers').filter((each) =>
        ['house-models', 'downtown-kit', 'bare-trees', 'people', 'bicycle'].includes(each.role),
      ),
      ...REALISTIC_BROADLEAVES.generated
        .filter(({ name }) => !name.endsWith('_a'))
        .flatMap(({ impostor, impostorNormals }) => [impostor, impostorNormals])
        .map((file) => ({ facts: fileKtx2Facts(at(file ?? 'no such file')) })),
    ].reduce(
      (sum, { facts }) =>
        sum +
        estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
      twigCardBytes(),
    );
    expect(scannedFirs - unpriced).toBeLessThan(SCANNED_SET_BYTES);
    // Non-vacuity: every generated conifer is read, each with four maps and,
    // since #5002, two strips, against every map and both strips of each
    // scanned one.
    const strips = (model: RealisticModel): number => (model.impostor === undefined ? 0 : 2);
    const treeTextures = (models: readonly RealisticModel[]): number =>
      models.reduce(
        (sum, model) => sum + modelFacts(at(model.file)).ktx2.length + strips(model),
        0,
      );
    // Six conifers: 6 × 4 maps and 6 × 2 strips.
    expect(treeTextures(REALISTIC_CONIFERS.generated)).toBe(6 * 4 + 6 * 2);
    expect(textures('generated').length - textures('scanned-conifers').length).toBe(
      treeTextures(REALISTIC_CONIFERS.generated) - treeTextures(REALISTIC_CONIFERS.scanned),
    );
    // And every generated broadleaf, which both sets hold.
    expect(treeTextures(REALISTIC_BROADLEAVES.generated)).toBe(15 * 4 + 15 * 2);
  });

  it('holds the estimated texture memory under its ceiling, as the tablet is handed it — #618', () => {
    // ⚠️ **Of the set a ride draws, since #1293.** Until then this priced
    // every tree a scan — the set #618 compressed, 78.4 MiB on the tablet's
    // formats against 217.1 MiB as RGBA8, read off the committed files for
    // the last time on 2026-11-26. The scanned broadleaves are deleted, so
    // that set cannot be read; what #618 bought is held on the trees that
    // ship, and the case above holds the scanned firs' set under the ceiling.
    const all = textures(REALISTIC_TREES_DEFAULT);
    const compressed = all.reduce(
      (sum, { facts }) =>
        sum +
        estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
      0,
    );
    // The same set as three decoded it before #618, RGBA8: the "before".
    // #3353: the two building atlases did not exist then, nor #5034's people, so they are left
    // out of it, and out of the total it is compared with below: like with like.
    const isNewer = (each: (typeof all)[number]): boolean =>
      each.role === 'house-models' || each.role === 'downtown-kit' || each.role === 'people';
    const decoded = all
      .filter((each) => !isNewer(each))
      .reduce(
        (sum, { facts }) =>
          sum + estimatedTextureBytes({ ...facts, bytesPerTexel: 4, mipmapped: true }),
        0,
      );
    // #679: the banners' atlas, made at load from the app's glyphs — one
    // byte a texel, uncompressed, with its mips; in no committed file.
    const banners = estimatedTextureBytes({
      width: BANNER_CELL_WIDTH,
      height: BANNER_CELL_HEIGHT * BANNER_CELLS,
      bytesPerTexel: 1,
      mipmapped: true,
    });
    expect(banners).toBeLessThanOrEqual(2 ** 20);
    // #626: and the riders' silhouette, made at runtime at its own ceiling.
    // #1541: and the people's three tables, made at load at their own ceiling.
    // #4682: and the window of shade, drawn while the ride runs, at its own
    // ceiling (ADR 0117 D-5.5: counted against this budget).
    expect(shadeWindowBytes()).toBeLessThanOrEqual(REALISTIC_SHADE_WINDOW_BYTES);
    expect(REALISTIC_SHADE_WINDOW_BYTES).toBe(4 * 2 ** 20);
    const total =
      compressed +
      skyBytes() +
      REALISTIC_RIDER_SILHOUETTE_BYTES +
      PERSON_ANIMATION_MAX_BYTES +
      REALISTIC_SHADE_WINDOW_BYTES +
      // #4642: and the ground cover's picture, painted at load, at its own ceiling.
      REALISTIC_GROUND_COVER_BYTES +
      REALISTIC_FAR_HILLS_BYTES +
      // #4688: and the road's and the ground's noise, 256 KiB, made on first use.
      SURFACE_NOISE_BYTES +
      // #4641: and a built-in route's stored light, beside the window it stands in for.
      storedLightBytes() +
      twigCardBytes() +
      banners;
    const before = decoded + skyBytes();
    const mib = (bytes: number): string => (bytes / 2 ** 20).toFixed(1);
    const tablet = (facts: Ktx2Facts): number =>
      estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true });
    const sum = (keep: (each: (typeof all)[number]) => boolean): number =>
      all.filter(keep).reduce((bytes, each) => bytes + tablet(each.facts), 0);
    const standalone = (each: (typeof all)[number]): boolean =>
      each.role === 'surface' || each.role === 'structure';
    console.log(
      `#618: texture memory estimated ${mib(total)} MiB on the tablet's formats, ${mib(before)} MiB as RGBA8. ` +
        `Colour maps ${mib(sum((each) => standalone(each) && each.facts.scheme === 'etc1s'))}, ` +
        `normal maps ${mib(sum((each) => standalone(each) && each.facts.scheme === 'uastc'))}, ` +
        `maps inside a GLB ${mib(sum((each) => each.role === 'model'))}, ` +
        `impostors ${mib(sum((each) => each.role === 'impostor'))}, ` +
        `their normals (#630) ${mib(sum((each) => each.role === 'impostor-normals'))}, ` +
        `the chain-link's wire (#1274) ${mib(sum((each) => each.role === 'chain-link'))}, ` +
        `the house models' atlas (#1585) ${mib(sum((each) => each.role === 'house-models'))}, ` +
        `the downtown kit's atlas (#3334) ${mib(sum((each) => each.role === 'downtown-kit'))}, ` +
        `the people and the scenery cyclist (#5034) ${mib(sum((each) => each.role === 'people'))}, ` +
        `the grown species' maps (#3322) ${(sum((each) => each.role === 'grown') / 2 ** 20).toFixed(2)}; ` +
        `the banners (#679) ${mib(banners)}; the sky alone ${mib(skyBytes())}`,
    );
    expect(total).toBeLessThanOrEqual(REALISTIC_TEXTURE_MEMORY_BYTES);
    // #1274: the chain-link's wire is in the sum, at its 1K's mipmapped byte a texel.
    expect(sum((each) => each.role === 'chain-link')).toBe(
      estimatedTextureBytes({ width: 1024, height: 1024, bytesPerTexel: 1, mipmapped: true }),
    );
    // #3353: and each building atlas, once, at its ETC1S half byte a texel with its mipmaps:
    // the house models' 4096² and the downtown kit's 2048², as the tablet is handed them.
    expect(sum((each) => each.role === 'house-models')).toBe(
      estimatedTextureBytes({ width: 4096, height: 4096, bytesPerTexel: 0.5, mipmapped: true }),
    );
    expect(sum((each) => each.role === 'downtown-kit')).toBe(
      estimatedTextureBytes({ width: 2048, height: 2048, bytesPerTexel: 0.5, mipmapped: true }),
    );
    // #5034: the people's two pictures of 2048² with an alpha, their relief at 2048 by 768,
    // and the scenery cyclist's 1024 by 256.
    expect(sum((each) => each.role === 'people')).toBe(
      2 * estimatedTextureBytes({ width: 2048, height: 2048, bytesPerTexel: 1, mipmapped: true }) +
        estimatedTextureBytes({ width: 2048, height: 768, bytesPerTexel: 1, mipmapped: true }) +
        estimatedTextureBytes({ width: 1024, height: 256, bytesPerTexel: 1, mipmapped: true }),
    );
    // #618's criterion: it FALLS, from the ~159 MiB the RGBA8 set is estimated at, the
    // building atlases and the people on neither side; its floor is 155. #3559: three 0.187's environment
    // map is 8 MiB smaller than 0.185's (a mipmapped cube, not a cube-UV atlas), on both
    // sides, which is why the "before" is no longer the ~167 MiB #618 measured.
    const newerBytes = sum(isNewer);
    expect(before).toBeGreaterThan(155 * 2 ** 20);
    expect(total - newerBytes).toBeLessThan(before - 60 * 2 ** 20);
    // ⚠️ Non-vacuity: the set is real, so the estimate is a real fraction of
    // the ceiling rather than a rounding error under it.
    expect(total).toBeGreaterThan(REALISTIC_TEXTURE_MEMORY_BYTES / 4);
  });

  it('holds the grown species’ own maps to their ceiling, in memory and in the build — #3322', () => {
    const grown = textures().filter((each) => each.role === 'grown');
    // The leaf atlas's two maps and four barks' two each, every one read off disk.
    expect(grown).toHaveLength(10);
    const memory = grown.reduce(
      (sum, { facts }) =>
        sum +
        estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
      0,
    );
    const build = grownMapFiles().reduce((sum, file) => sum + statSync(at(file)).size, 0);
    console.log(
      `#3322: the grown species' maps are estimated ${(memory / 2 ** 20).toFixed(2)} MiB on the tablet's formats, ${String(build)} bytes of build`,
    );
    expect(memory).toBeLessThanOrEqual(REALISTIC_GROWN_MAPS.textureBytes);
    expect(build).toBeLessThanOrEqual(REALISTIC_GROWN_MAPS.buildBytes);
    // The leaf atlas is a cut-out, a byte a texel; nothing is larger than it.
    expect(Math.max(...grown.map((each) => each.facts.width))).toBe(1024);
    expect(memory).toBeGreaterThan(REALISTIC_GROWN_MAPS.textureBytes / 2);
    // …and every one of them ships: the build's sum counts them.
    for (const file of grownMapFiles()) expect(realisticFiles()).toContain(file);
  });

  it('prices a KTX2 file by what the tablet is handed, never by the file’s own size — #618', () => {
    // A colour map with no alpha is ETC2 RGB, half a byte a texel; with alpha,
    // ETC2 RGBA; a normal map ASTC 4×4. The road's colour and normal maps
    // are the same 1024 px and must price differently.
    const colour = fileKtx2Facts(at(REALISTIC_SURFACES.road.colour));
    const normal = fileKtx2Facts(at(REALISTIC_SURFACES.road.normal));
    expect(colour).toMatchObject({ scheme: 'etc1s', alpha: false, transfer: 'srgb' });
    expect(normal).toMatchObject({ scheme: 'uastc', alpha: false, transfer: 'linear' });
    expect(onTheTablet(colour)).toBe(0.5);
    expect(onTheTablet(normal)).toBe(1);
    for (const kind of ['tree-broadleaf', 'tree-conifer'] as const) {
      for (const model of REALISTIC_VEGETATION[kind]) {
        if (model.impostor === undefined) continue;
        const strip = fileKtx2Facts(at(model.impostor));
        expect(strip, model.impostor).toMatchObject({ scheme: 'etc1s', alpha: true });
        expect(onTheTablet(strip)).toBe(1);
      }
    }
  });

  it('adds the bicycle’s surfaces inside #5037’s own ceiling, whichever scheme a ride wears', () => {
    for (const scheme of AERO_BIKE_SCHEMES) {
      const maps = realisticBicycleMaps(scheme);
      const facts = REALISTIC_BICYCLE_MAP_NAMES.map((map) => fileKtx2Facts(at(maps[map])));
      expect(facts).toHaveLength(6);
      const memory = facts.reduce(
        (sum, each) =>
          sum +
          estimatedTextureBytes({ ...each, bytesPerTexel: onTheTablet(each), mipmapped: true }),
        0,
      );
      expect(memory, scheme).toBeLessThanOrEqual(REALISTIC_BICYCLE_SURFACES.textureBytes);
      for (const each of facts) {
        expect(Math.max(each.width, each.height)).toBeLessThanOrEqual(
          REALISTIC_TEXTURE_PIXELS.bicycle,
        );
      }
    }
    // All three schemes ship, so that #5046 has only to choose.
    const files = realisticBicycleMapFiles();
    expect(files).toHaveLength(9);
    for (const file of files) expect(realisticFiles()).toContain(file);
    const build = files.reduce((sum, file) => sum + statSync(at(file)).size, 0);
    console.log(
      `#5037: the bicycle's nine maps are ${String(build)} bytes in the build, its model ${String(statSync(at(REALISTIC_BICYCLE)).size)}`,
    );
    expect(build).toBeLessThanOrEqual(REALISTIC_BICYCLE_SURFACES.buildBytes);
  });

  it('has a road bike at three levels, each inside its own ceiling and each cheaper than the last — #5037', () => {
    const levels = ['near', 'mid', 'far'] as const;
    for (const level of levels) {
      expect(bicycleTriangles(level), level).toBeLessThanOrEqual(AERO_BIKE_TRIANGLES[level]);
      // Non-vacuity: the ceilings are close, so a level that lost its wheels is seen.
      expect(bicycleTriangles(level), level).toBeGreaterThan(AERO_BIKE_TRIANGLES[level] * 0.95);
    }
    // What the near one takes over the bicycle before is what the four cheaper
    // ones of the fullest frame give back.
    const before = 5_356;
    expect(AERO_BIKE_TRIANGLES.near - before).toBeLessThanOrEqual(
      4 * (before - AERO_BIKE_TRIANGLES.mid),
    );
  });

  it('dresses the rider inside #623’s own ceiling, texture memory and build alike', () => {
    const rider = textures().filter((each) => each.role === 'rider');
    // Non-vacuity: all three, read.
    expect(rider).toHaveLength(REALISTIC_RIDER_MAP_NAMES.length);
    const memory = rider.reduce(
      (sum, { facts }) =>
        sum +
        estimatedTextureBytes({ ...facts, bytesPerTexel: onTheTablet(facts), mipmapped: true }),
      0,
    );
    const build = [
      REALISTIC_RIDER,
      ...REALISTIC_RIDER_MAP_NAMES.map((map) => REALISTIC_RIDER_MAPS[map]),
    ].reduce((sum, file) => sum + statSync(at(file)).size, 0);
    const added = build - REALISTIC_RIDER_SURFACES.buildBefore;
    console.log(
      `#623: the rider's maps are ${(memory / 2 ** 20).toFixed(2)} MiB estimated on the tablet; ` +
        `the rider is ${String(build)} bytes in the build, ${String(added)} against the ${String(REALISTIC_RIDER_SURFACES.buildBefore)} before`,
    );
    expect(memory).toBeLessThanOrEqual(REALISTIC_RIDER_SURFACES.textureBytes);
    expect(added).toBeLessThanOrEqual(REALISTIC_RIDER_SURFACES.buildBytes);
    for (const { facts } of rider) {
      expect(Math.max(facts.width, facts.height)).toBeLessThanOrEqual(
        REALISTIC_TEXTURE_PIXELS.rider,
      );
    }
    // The kit is colour, ETC1S; the relief and the occlusion/roughness/mask
    // are data, UASTC.
    expect(rider.map(({ facts }) => facts.scheme).sort()).toEqual(['etc1s', 'uastc', 'uastc']);
  });

  it('adds the mapped towns’ three surfaces inside #1548’s own ceiling, texture memory and build alike', () => {
    const town = TOWN_STRUCTURE_SURFACES.flatMap((surface) => {
      const maps = REALISTIC_STRUCTURE_SURFACES[surface];
      return [maps.colour, maps.normal];
    });
    // Non-vacuity: a colour and a normal map for each of the three, read off disk.
    expect(town).toHaveLength(2 * TOWN_STRUCTURE_SURFACES.length);
    expect(TOWN_STRUCTURE_SURFACES).toEqual(['render', 'concrete', 'flat-roof']);
    const facts = town.map((file) => ({ file, facts: fileKtx2Facts(at(file)) }));
    const memory = facts.reduce(
      (sum, { facts: each }) =>
        sum + estimatedTextureBytes({ ...each, bytesPerTexel: onTheTablet(each), mipmapped: true }),
      0,
    );
    const build = town.reduce((sum, file) => sum + statSync(at(file)).size, 0);
    console.log(
      `#1548: the mapped towns' six maps are ${(memory / 2 ** 20).toFixed(2)} MiB estimated on the tablet ` +
        `and ${String(build)} bytes in the build`,
    );
    expect(memory).toBeLessThanOrEqual(REALISTIC_TOWN_SURFACES.textureBytes);
    expect(build).toBeLessThanOrEqual(REALISTIC_TOWN_SURFACES.buildBytes);
    // Each at the 1K the owner's ruling kept, a colour map as ETC1S and a
    // normal map as UASTC — never the other way, which would misprice both.
    for (const { file, facts: each } of facts) {
      expect(each.width, file).toBe(REALISTIC_TEXTURE_PIXELS.town);
      expect(each.scheme, file).toBe(file.includes('_nor_gl_') ? 'uastc' : 'etc1s');
    }
  });

  it('adds no more to the build than its share, the transcoder included — #618', () => {
    const files = realisticFiles().reduce((sum, file) => sum + statSync(at(file)).size, 0);
    const transcoder = TRANSCODER_FILES.reduce(
      (sum, file) => sum + statSync(transcoderSource(WEB, file)).size,
      0,
    );
    console.log(
      `#618: the realistic set is ${String(files)} bytes and its transcoder ${String(transcoder)}`,
    );
    // ADR 0026 D-8 recorded the .wasm at 527 333 bytes, read from the tree.
    expect(statSync(transcoderSource(WEB, 'basis_transcoder.wasm')).size).toBe(527_333);
    expect(files + transcoder).toBeLessThanOrEqual(REALISTIC_BUILD_BYTES);
    expect(files).toBeGreaterThan(REALISTIC_BUILD_BYTES / 4);
  });

  it('holds the build ceiling at the owner’s 100 MiB, and the committed set is under it — #3337', () => {
    // The owner's ruling of 2026-11-26: a figure to read back, not to re-derive.
    expect(REALISTIC_BUILD_BYTES).toBe(100 * 1024 * 1024);
    const committed = realisticFiles().map(at);
    const total = buildBytesOf(committed);
    console.log(
      `#3337: the realistic set and its transcoder are ${String(total)} bytes, ` +
        `${String(REALISTIC_BUILD_BYTES - total)} under the ${String(REALISTIC_BUILD_BYTES)} ceiling`,
    );
    expect(fitsTheBuildCeiling(committed)).toBe(true);
  });

  it('states the build after the scanned broadleaves went against the 100 MiB it landed under — #1293', () => {
    // #1293 was measured under 47 MiB and merged after #3337 raised the
    // ceiling, so its two statements are read back: the set then, and the room
    // under the ceiling it landed under, not under the one it was written for.
    const after = 38_435_384;
    const under = 100 * 1024 * 1024 - after;
    const spaced = (bytes: number): string => String(bytes).replace(/\B(?=(\d{3})+$)/g, ' ');
    expect(spaced(under)).toBe('66 422 216');
    for (const file of [
      join(WEB, 'src/game/realistic-budget.ts'),
      join(WEB, '../../docs/validation/0002-android-shell-and-game.md'),
    ]) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).toContain(`**${spaced(after)}**`);
      expect(text, file).toContain(spaced(under));
      // What it was under 47 MiB, which no ceiling is any longer.
      expect(text, file).not.toContain(spaced(47 * 1024 * 1024 - after));
    }
  });

  it('counts the built-in routes’ stored light with the set, and says what all ten routes’ would leave — #4641, #4846', () => {
    // The Central Park loop's is committed (ADR 0118), and it and any other
    // `light:bake` has written here are under the same ceiling as the models.
    const light = join(WEB, 'public/light');
    const stored = existsSync(light)
      ? readdirSync(light, { recursive: true, encoding: 'utf8' })
          .map((file) => join(light, file))
          .filter((file) => statSync(file).isFile())
      : [];
    const committed = realisticFiles().map(at);
    expect(fitsTheBuildCeiling([...committed, ...stored])).toBe(true);
    // The Central Park loop's two sets, as committed: 103 634 bytes a
    // kilometre in leaf and 94 780 bare. The ten built-in
    // routes are 317 km, the loop 9.8 of them. With both sets for the loop
    // and ONE for each other route, there is room.
    const [leaf, bare, all, loop] = [103_634, 94_780, 317.06, 9.771];
    const left = REALISTIC_BUILD_BYTES - buildBytesOf(committed);
    const projected = leaf * all + bare * loop;
    expect(projected).toBeLessThanOrEqual(left);
    // ⚠️ Both sets for all ten, planted as closely as the park is, would NOT
    // fit. Whoever lights the next route measures it first (ADR 0118 D-7.4).
    const both = (leaf + bare) * all;
    console.log(
      `#4641: stored light here ${String(buildBytesOf(stored) - transcoderBytes())} bytes; ` +
        `${projected.toFixed(0)} projected for the ten built-in routes with a second set for ` +
        `one, ${both.toFixed(0)} with two for each, in ${String(left)} left`,
    );
  });

  it('still refuses a set over the ceiling: a file one byte past it, read off disk, is over — #3337', () => {
    // Sparse files, so the fixtures cost no disk: `statSync` reads the length
    // the way it reads every committed file above, which is the point.
    const directory = mkdtempSync(join(tmpdir(), 'realistic-budget-'));
    try {
      const exactly = join(directory, 'exactly.bin');
      const oneOver = join(directory, 'one-over.bin');
      writeFileSync(exactly, '');
      writeFileSync(oneOver, '');
      truncateSync(exactly, REALISTIC_BUILD_BYTES - transcoderBytes());
      truncateSync(oneOver, REALISTIC_BUILD_BYTES - transcoderBytes() + 1);
      expect(fitsTheBuildCeiling([exactly])).toBe(true);
      expect(fitsTheBuildCeiling([oneOver])).toBe(false);
      // The committed set plus a file that tips it over.
      const tipped = realisticFiles().map(at);
      expect(fitsTheBuildCeiling(tipped)).toBe(true);
      expect(fitsTheBuildCeiling([...tipped, exactly])).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('the realistic structures — #475, ADR 0026 D-12 layer 3', () => {
  /** How many triangles a mesh's geometry draws. */
  const trianglesOf = (geometry: {
    readonly index: { readonly count: number } | null;
    getAttribute: (name: 'position') => { readonly count: number };
  }): number => (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;

  /**
   * A Kenney model's triangles, off its own JSON: every primitive's index
   * count, or its vertex count where it has none. The building models carry
   * their colour in an external atlas, which `modelFacts` refuses, so this
   * reads the geometry alone.
   */
  const glbTriangles = (path: string): number => {
    const json = readGlb(path).json as unknown as {
      readonly meshes: readonly {
        readonly primitives: readonly {
          readonly indices?: number;
          readonly attributes: { readonly POSITION: number };
        }[];
      }[];
      readonly accessors: readonly { readonly count: number }[];
    };
    let total = 0;
    for (const mesh of json.meshes) {
      for (const primitive of mesh.primitives) {
        const accessor = json.accessors[primitive.indices ?? primitive.attributes.POSITION];
        total += (accessor?.count ?? 0) / 3;
      }
    }
    return total;
  };

  it('keeps every structure at or under its triangles', () => {
    for (const kind of STRUCTURE_KINDS) {
      const triangles = realisticStructureTriangles(kind);
      expect(triangles, kind).toBeGreaterThan(0);
      expect(triangles, kind).toBeLessThanOrEqual(REALISTIC_TRIANGLES.structure);
    }
  });

  it('keeps every mapped building’s plan at or under a structure’s triangles — #1540', () => {
    const { profile, origin, corridor } = footprintFixture();
    const { plans } = footprintPlans(corridor, landClassMask(corridor), profile, origin);
    expect(plans.length).toBeGreaterThan(5);
    for (const plan of plans) {
      expect(plan.triangleCount).toBeLessThanOrEqual(REALISTIC_TRIANGLES.structure);
    }
  });

  /** The lightest house the stylised world draws: the Kenney pack's own. */
  const lightestPackedHouse = (): number => {
    const models = fileURLToPath(new URL('./models/', import.meta.url));
    return Math.min(
      ...(SCENERY_MODELS.building ?? []).map((model) =>
        glbTriangles(join(models, `${model.name}.glb`)),
      ),
    );
  };

  it('draws no structure heavier than the stylised world draws at the same place', () => {
    // ⚠️ This used to end "which is why the frame's triangles need not count
    // them". It was not why, and since #506 they do. @see REALISTIC_FRAME_TRIANGLES
    const stylised = new ScatterBelt(new Map());
    for (const kind of STRUCTURE_KINDS) {
      const packed = SCENERY_MODELS[kind];
      // #500: a building drawn from numbers has two shapes; the stylised belt
      // draws each as one mesh, and a realistic structure is held to the
      // lightest of them, so no shape of it is heavier than its stylised twin.
      const lightestStylised =
        packed === undefined
          ? Math.min(...stylised.meshesOf(kind).map((mesh) => trianglesOf(mesh.geometry)))
          : lightestPackedHouse();
      expect(lightestStylised, kind).toBeGreaterThan(0);
      if (kind === 'wall') {
        // #3252: the one structure the realistic world builds heavier than
        // the stylised one — a drystone wall, battered and coped, where the
        // stylised wall is a block of 12. What bounds it is the structure
        // class, which the frame's structures term prices every slot at.
        expect(lightestStylised).toBe(12);
        expect(realisticStructureTriangles(kind)).toBe(168);
        expect(realisticStructureTriangles(kind)).toBeLessThanOrEqual(
          REALISTIC_TRIANGLES.structure,
        );
        continue;
      }
      expect(realisticStructureTriangles(kind), kind).toBeLessThanOrEqual(
        packed === undefined
          ? Math.max(...stylised.meshesOf(kind).map((mesh) => trianglesOf(mesh.geometry)))
          : lightestStylised,
      );
    }
    stylised.dispose();
  });

  it('draws each building shape with the SAME triangles in both worlds — #500', () => {
    // The claim above, made exact for the buildings both worlds build from
    // `buildings.ts`: shape by shape, the realistic surfaces together are the
    // stylised mesh, triangle for triangle.
    const stylised = new ScatterBelt(new Map());
    for (const kind of BUILT_KINDS.filter((each) => each !== 'building')) {
      stylised.meshesOf(kind).forEach((mesh, variant) => {
        expect(realisticStructureTrianglesOf(kind, variant), `${kind} ${String(variant)}`).toBe(
          trianglesOf(mesh.geometry),
        );
      });
    }
    stylised.dispose();
  });

  it('holds a structure’s budget under the lightest house the stylised world already draws — #500', () => {
    // The stylised world has no triangle budget — its budget is draw calls —
    // so what stops #500 making a village heavier is this: no built shape
    // costs more than the pack's own houses always have, a village of them
    // included.
    expect(REALISTIC_TRIANGLES.structure).toBeLessThanOrEqual(lightestPackedHouse());
    // Non-vacuity: the detail is really there — a house is hundreds of
    // triangles, where it was eighteen.
    expect(realisticStructureTriangles('building')).toBeGreaterThan(300);
  });
});

describe('the arithmetic the budget rests on', () => {
  it('estimates a mipmapped texture at a third again, as #457 published it', () => {
    expect(
      estimatedTextureBytes({ width: 1024, height: 1024, bytesPerTexel: 4, mipmapped: true }),
    ).toBe((1024 * 1024 * 4 * 4) / 3);
    expect(
      estimatedTextureBytes({ width: 2048, height: 1024, bytesPerTexel: 8, mipmapped: false }),
    ).toBe(2048 * 1024 * 8);
  });

  it('sizes a 2K sky’s environment the way three 0.187.0’s PMREMGenerator allocates it', () => {
    // A 512 face — the largest power of two not over 2048 / 4 — six faces at
    // half-float RGBA, each with its mip levels down to 8 texels (#3559).
    const levels = (face: number): number =>
      [512, 256, 128, 64, 32, 16, 8]
        .filter((size) => size <= face)
        .reduce((sum, size) => sum + size * size, 0);
    expect(environmentMapBytes(2048)).toBe(6 * levels(512) * 8);
    // A width that is not a power of two rounds the face DOWN.
    expect(environmentMapBytes(3000)).toBe(6 * levels(512) * 8);
    // And a face is never under 256, however small the sky.
    expect(environmentMapBytes(512)).toBe(6 * levels(256) * 8);
    expect(environmentMapBytes(1024)).toBe(environmentMapBytes(512));
  });
});
