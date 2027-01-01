// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which files the realistic world is drawn from, and where they are served —
 * #425, #474, #369, under [ADR 0026](../../../../docs/adr/0026-realistic-game-world.md).
 *
 * ## Where they live, and why that is a rule rather than a list
 *
 * Every file is committed under `apps/web/public/realistic/`, which Vite copies
 * verbatim into `dist/realistic/` — so in the build they are exactly the files
 * whose path begins {@link REALISTIC_DIRECTORY}. ADR 0026 D-7 keeps them out of
 * the service worker's precache **by that location**
 * (`tools/precache/precache.ts` §`PRECACHE_EXCLUSIONS`), never by naming them:
 * a list of names fails open against a file added later, and a directory
 * cannot. Inside the Android shell there is no worker at all (ADR 0024 D-4) and
 * they ship in the APK with everything else in `dist` — which is D-6's
 * build-size budget.
 *
 * ⚠️ **Not hashed by the bundler**, unlike the stylised world's `?url` imports
 * in `scenery-models.ts`: a `public/` file keeps its name. That costs the
 * cache-busting a hash buys in a browser's HTTP cache, and it is the price of a
 * location a precache rule can name. The names are the pipeline's and change
 * when the pipeline's recipe does (`tools/realistic/sources.ts` §`OUTPUTS`).
 *
 * ## What is drawn with what
 *
 * - {@link REALISTIC_SKY} is both the background and — prefiltered — the
 *   environment that lights every physically based material (ADR 0026 D-9).
 * - {@link REALISTIC_SURFACES} are the road's and the ground's tiled maps.
 * - {@link REALISTIC_VEGETATION} is ADR 0026 D-12's second layer: the four
 *   kinds `scatter.ts` places that a photoscan can stand in for. Trees carry an
 *   impostor strip for the far band. ⚠️ Since #1283 a broadleaf tree is
 *   GENERATED rather than scanned ({@link REALISTIC_BROADLEAVES}), and since
 *   #1293 the scans it replaced are no longer shipped.
 * - {@link REALISTIC_STRUCTURE_SURFACES} are ADR 0026 D-12's third layer
 *   (#475): the photographic surfaces the structures wear. The structures'
 *   SHAPES are built from numbers — a building's in `buildings.ts` since #500,
 *   with its doors and windows — because no source in D-4's list publishes a
 *   whole country building — see that table.
 * - {@link REALISTIC_RIDER} is the body.
 * - {@link REALISTIC_BICYCLE} is the bicycle under it since #5037: this
 *   repository's own model, in three paint schemes ({@link realisticBicycleMaps}).
 * - {@link REALISTIC_ROADSIDE_MODELS} are a street's lamp post and a
 *   gantry's barrier since #1274: Poly Haven's, coloured a vertex at a time —
 *   and, since the owner's ruling of 2026-11-05 on it, a village's litter.
 * - {@link REALISTIC_CHAIN_LINK} is the chain-link fence beside industrial,
 *   school and sports grounds (#1274): Poly Haven's, its frame coloured a
 *   vertex at a time and its wire a cut-out picture.
 * - {@link REALISTIC_DELIVERY_CAR} is Delivery's parked cars since #2847:
 *   three of GGBotNet's CC0 "PSX Style Cars", their wheels and indicators
 *   apart, wearing one atlas ({@link REALISTIC_DELIVERY_CAR_ATLAS}). It was
 *   Kenney's sedan from #2540.
 *
 * `realistic-assets.test.ts` holds these tables to the pipeline's own list of
 * what it ships, in both directions.

 */

import { isNativeShell, platformCapacitor } from '../support/capacitor';
import { realisticDirectory } from '../support/versioned-files';

import type { BicyclePaint, RiderBody } from '@onyourleft/store';

import type { BuildingRole, BuiltKind } from './buildings';
import { GROWN_BARK_NAMES, type GrownBark } from './grown-maps';
import type { ScatterKind, StructureKind } from './scatter';

/**
 * Where the realistic files are in the build, relative to its root.
 */
export const REALISTIC_DIRECTORY = 'realistic/';

/**
 * The URL one realistic file is served at, under whatever base the build has.
 */
export function realisticUrl(file: string): string {
  return `${import.meta.env.BASE_URL}${realisticDirectory(REALISTIC_DIRECTORY)}${file}`;
}

/**
 * The HDR sky: background and environment light at once.
 */
export const REALISTIC_SKY = 'farm_field_2k.hdr';

/** One tiled surface: its colour map and its normal map. */
export interface SurfaceMaps {
  readonly colour: string;
  readonly normal: string;
  /**
   * How many metres one repeat of the map covers on the ground. The asphalt's
   * 3 m and the grass's 4 m are #457's, read off its screenshots on the
   * tablet; the ground also samples at nine times that and blends by distance,
   * which is the cheapest cure for a tiling that reads as a grid at 150 m.
   *
   * For a map that is not square ({@link aspect}) this is the repeat's
   * HEIGHT, its second texture coordinate.
   */
  readonly tileMetres: number;
  /**
   * How many times wider than tall the map is — #1548: 2 for ambientCG's
   * `PaintedPlaster017`, published at 1024 × 512. Absent for a square map,
   * which every other is. `realistic-budget.test.ts` holds it to the
   * committed files' own sizes, so a map that would be drawn stretched is a
   * red test.
   */
  readonly aspect?: number;
}

/**
 * How many metres one repeat of a surface covers, across and up — #1548:
 * {@link SurfaceMaps.tileMetres} up and that times its aspect across, so a
 * texel of a map twice as wide as it is tall is as square on a wall as it was
 * in the photograph.
 */
export function surfaceRepeat(maps: SurfaceMaps): {
  readonly across: number;
  readonly up: number;
} {
  return { across: maps.tileMetres * (maps.aspect ?? 1), up: maps.tileMetres };
}

/**
 * The road's and the ground's surfaces — and since #627 the two the ground
 * blends into: `verge`, earth and gravel along the road's edge, and `rock`,
 * bare stone on a steep bank and scree above the tree line
 * (`ground-blend.ts`). Their repeats are this repository's own: gravel at
 * 2.5 m and stones at 3 m, near the scans' own sizes (Poly Haven's
 * `dimensions`, 2.48 m and 3 m) so a pebble is about a pebble's size.
 *
 * ⚠️ **Since #1274 a steep bank wears `crag`, and `rock` is the scree alone.**
 * `rock` is loose stones on earth, which is what lies above a tree line and is
 * exactly what does not stay on a bank past the angle of repose; `crag` is a
 * fractured rock face — ambientCG's `Rock026`, the first asset taken from that
 * source — at 3 m a repeat, this repository's own figure (its page states no
 * size), which makes a block of it about a metre. A reviewer who remembers
 * one photograph for both is reading the old file.
 */
export const REALISTIC_SURFACES: {
  readonly road: SurfaceMaps;
  readonly ground: SurfaceMaps;
  readonly verge: SurfaceMaps;
  readonly rock: SurfaceMaps;
  readonly crag: SurfaceMaps;
} = {
  road: {
    colour: 'asphalt_02_diff_1k.ktx2',
    normal: 'asphalt_02_nor_gl_1k.ktx2',
    tileMetres: 3,
  },
  ground: {
    colour: 'sparse_grass_diff_1k.ktx2',
    normal: 'sparse_grass_nor_gl_1k.ktx2',
    tileMetres: 4,
  },
  verge: {
    colour: 'gravelly_sand_diff_512.ktx2',
    normal: 'gravelly_sand_nor_gl_512.ktx2',
    tileMetres: 2.5,
  },
  rock: {
    colour: 'rocks_ground_05_diff_512.ktx2',
    normal: 'rocks_ground_05_nor_gl_512.ktx2',
    tileMetres: 3,
  },
  crag: {
    colour: 'Rock026_diff_512.ktx2',
    normal: 'Rock026_nor_gl_512.ktx2',
    tileMetres: 3,
  },
};

/**
 * A photographic surface a realistic structure wears — ADR 0026 D-12 layer 3,
 * #475 — and the two that wear no photograph: `painted`, a signpost's pole,
 * and — since #500 — `glass`, a window's pane, which takes its look from the
 * environment the sky already lights the world with and costs no texture.
 *
 * Since #1548 also the three a MAPPED town's buildings wear that the
 * procedural kinds never did ({@link TOWN_STRUCTURE_SURFACES}).
 */
export type StructureSurface =
  | 'brick'
  | 'roof-tiles'
  | 'slate'
  | 'stone'
  | 'planks'
  | 'corrugated'
  | 'hedge'
  | 'paving'
  | 'render'
  | 'concrete'
  | 'flat-roof'
  | 'painted'
  | 'glass';

/**
 * The surfaces a mapped town's buildings wear that no procedural kind does —
 * #1548, ADR 0054: a rendered or plastered facade (`render`), a concrete
 * commercial block (`concrete`) and a flat roof under gravel (`flat-roof`).
 * Each is an ambientCG CC0 material at **1K**, colour and normal map, where
 * every other structure surface is a 512 px Poly Haven one: the owner ruled on
 * #1548 (2026-10-21) to raise the realistic build ceiling for them rather than
 * shrink them to 512² (`realistic-budget.ts` §`REALISTIC_BUILD_BYTES`).
 *
 * ⚠️ **Loaded, and worn by no procedural kind.** Nothing in
 * {@link REALISTIC_BUILDING_SURFACES} or {@link REALISTIC_BOUNDARY_PARTS}
 * names them: the buildings planned from map data (#1540, drawn by #1549) are
 * their wearers, and until those land each is a belt with no mesh in it
 * (`three-renderer.ts` §`RealisticStructureBelts`) and two textures held.
 */
export const TOWN_STRUCTURE_SURFACES = ['render', 'concrete', 'flat-roof'] as const;

/** A surface that is a photograph. */
export type PhotographicSurface = Exclude<StructureSurface, 'painted' | 'glass'>;

/** Whether a surface is a photograph — every one but `painted` and `glass`. */
export function isPhotographic(surface: StructureSurface): surface is PhotographicSurface {
  return surface !== 'painted' && surface !== 'glass';
}

/** The surfaces that are a photograph, in a fixed order. */
export const PHOTOGRAPHIC_STRUCTURE_SURFACES: readonly PhotographicSurface[] = [
  'brick',
  'roof-tiles',
  'slate',
  'stone',
  'planks',
  'corrugated',
  'hedge',
  'paving',
  // #1548: the mapped towns' three.
  ...TOWN_STRUCTURE_SURFACES,
];

/**
 * The structures' photographic surfaces — #475. Each is a Poly Haven CC0
 * texture, downsized by the pipeline to 512 px (`tools/realistic/sources.ts`
 * §`STRUCTURE_TEXTURES` says which, and why these), and its `tileMetres` is
 * Poly Haven's own stated size for the texture. Since #1548 three more are
 * ambientCG's, at 1K ({@link TOWN_STRUCTURE_SURFACES}).
 *
 * ⚠️ **Surfaces and not buildings, and that is a finding rather than a
 * shortcut.** ADR 0026 D-12 layer 3 asks for realistic structures sourced per
 * D-4; D-4's sources publish no whole country building a rider would pass —
 * Poly Haven's `buildings` category is urban facade kits of 118 000 to 175 000
 * triangles, gates and shutters (read 2026-09-22), and ambientCG publishes
 * materials only. So the shapes are this repository's own, from numbers
 * (`buildings.ts` since #500), the same triangles the stylised world draws,
 * and what is photographic is what covers them.
 *
 * `painted` — a signpost's pole — carries no photograph: at 6 cm across there
 * is nothing on it for one to show.
 */
export const REALISTIC_STRUCTURE_SURFACES: Readonly<Record<PhotographicSurface, SurfaceMaps>> = {
  brick: structureMaps('brick_wall_02', 2),
  'roof-tiles': structureMaps('clay_roof_tiles_02', 2.5),
  slate: structureMaps('grey_roof_tiles_02', 1.5),
  stone: structureMaps('old_stone_wall', 2),
  planks: structureMaps('dark_planks', 2),
  corrugated: structureMaps('corrugated_iron', 1.12),
  hedge: structureMaps('forest_leaves_02', 3),
  // #1535: a village's pavement — `streets.ts`, drawn by `three-renderer.ts`
  // §`PavementBelt` and worn by no structure kind. ambientCG's rather than
  // Poly Haven's, and its page states no size: the photograph is four flags
  // across, each taken as the common 0.5 m square, so one repeat is 2 m and a
  // 2 m pavement is four flags wide.
  paving: structureMaps('PavingStones136', 2),
  // #1548: ambientCG's, at 1K — `tools/realistic/sources.ts`
  // §`TOWN_STRUCTURE_TEXTURES` says which, and why these. The gravel's 1.9 m
  // is ambientCG's own stated size for the scan; the plaster's and the
  // concrete's pages state none, and 2 m is this repository's figure, the
  // brick's and the stone's. The plaster is published at 1024 × 512, so its
  // repeat is 4 m across and 2 m up.
  render: { ...townMaps('PaintedPlaster017', 2), aspect: 2 },
  concrete: townMaps('Concrete048', 2),
  'flat-roof': townMaps('Gravel035', 1.9),
};

function structureMaps(id: string, tileMetres: number): SurfaceMaps {
  return { colour: `${id}_diff_512.ktx2`, normal: `${id}_nor_gl_512.ktx2`, tileMetres };
}

/** A {@link TOWN_STRUCTURE_SURFACES} entry's maps: an ambientCG 1K pair, encoded as it came — #1548. */
function townMaps(id: string, tileMetres: number): SurfaceMaps {
  return { colour: `${id}_diff_1k.ktx2`, normal: `${id}_nor_gl_1k.ktx2`, tileMetres };
}

/**
 * What each part of each BUILDING wears, by what it is made of — #475, and
 * since #500 by `buildings.ts`' roles rather than by a list of parts, because a
 * building is walls with openings, a plinth, a roof with a ridge, joinery and
 * glass now rather than a block and a gable.
 *
 * ⚠️ **Every photograph here is one #475 already committed**: #500 adds no
 * texture. The joinery, the doors and a barn's base wear `planks`; a plinth, a
 * ridge and a door are the same photograph as their neighbour, darkened in the
 * vertex colour (`three-renderer.ts` §`REALISTIC_ROLE_SHADE`); and a pane is
 * `glass`, which is a material and no map at all.
 */
export const REALISTIC_BUILDING_SURFACES: Readonly<
  Record<BuiltKind, Readonly<Record<BuildingRole, StructureSurface>>>
> = {
  building: {
    wall: 'brick',
    plinth: 'brick',
    roof: 'roof-tiles',
    ridge: 'roof-tiles',
    chimney: 'brick',
    joinery: 'planks',
    door: 'planks',
    glass: 'glass',
    porch: 'planks',
    'porch-roof': 'roof-tiles',
  },
  barn: {
    wall: 'planks',
    plinth: 'planks',
    roof: 'corrugated',
    ridge: 'corrugated',
    chimney: 'planks',
    joinery: 'planks',
    door: 'planks',
    glass: 'glass',
    porch: 'planks',
    'porch-roof': 'corrugated',
  },
  church: {
    wall: 'stone',
    plinth: 'stone',
    roof: 'slate',
    ridge: 'slate',
    chimney: 'stone',
    joinery: 'planks',
    door: 'planks',
    glass: 'glass',
    porch: 'planks',
    'porch-roof': 'slate',
  },
  'shop-row': {
    wall: 'brick',
    plinth: 'brick',
    roof: 'slate',
    ridge: 'slate',
    chimney: 'brick',
    joinery: 'planks',
    door: 'planks',
    glass: 'glass',
    porch: 'planks',
    'porch-roof': 'slate',
  },
  shed: {
    wall: 'corrugated',
    plinth: 'corrugated',
    roof: 'corrugated',
    ridge: 'corrugated',
    chimney: 'corrugated',
    joinery: 'corrugated',
    door: 'corrugated',
    glass: 'glass',
    porch: 'corrugated',
    'porch-roof': 'corrugated',
  },
};

/**
 * Which surface each part of each field boundary and signpost wears, in the
 * order `three-renderer.ts` §`BOUNDARY_STYLE` builds the parts — #475. Each is
 * that table's own parts, part for part, so the realistic shape is the
 * stylised one with a surface on it.
 */
export const REALISTIC_BOUNDARY_PARTS: Readonly<
  Record<Exclude<StructureKind, BuiltKind>, readonly StructureSurface[]>
> = {
  wall: ['stone'],
  hedge: ['hedge'],
  fence: ['planks'],
  signpost: ['painted', 'planks'],
};

/** The scatter kinds the realistic world has its own shape for — ADR 0026 D-12 layer 2. */
export type RealisticVegetationKind = Extract<
  ScatterKind,
  'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'rock'
>;

/** One shape a realistic kind can wear. */
export interface RealisticModel {
  readonly name: string;
  /** The near-field model. */
  readonly file: string;
  /**
   * The far band's eight-view strip, for a tree — `undefined` for a shrub or a
   * rock, which is drawn only among the nearest few of its kind
   * (`realistic-budget.ts` §`REALISTIC_NEAR_MESHES` says why that is a saving
   * rather than a gap).
   */
  readonly impostor?: string;
  /**
   * The same eight views' normals, for a tree — #630: what lights the far band
   * by the world's sun (`three-renderer.ts` §`impostorMaterial`). Present
   * exactly when {@link impostor} is.
   */
  readonly impostorNormals?: string;
  /**
   * The middle level of detail, for a tree — #617: the same scan thinned to
   * `realistic-budget.ts` §`REALISTIC_TRIANGLES`' `tree-middle`, carrying no
   * image, drawn between the nearest trees and the impostors
   * (`realistic-budget.ts` §`REALISTIC_TREE_LEVELS`). `undefined` for a shrub
   * or a rock, which have no far band to hand over to.
   */
  readonly middle?: string;
}

/** How a tree was made: generated to its size (ADR 0049 D-1), or a photoscan cut down to it. */
export type TreeMaking = 'generated' | 'scanned';

/**
 * Which trees a realistic world is drawn with — #1283, #1294, and since #1293
 * two sets where there were three:
 *
 * - `generated` — every tree generated: the broadleaves (#1283) and the firs
 *   (#1294). What a ride draws.
 * - `scanned-conifers` — the generated broadleaves beside the SCANNED firs:
 *   the world #1283 left, and the other half of the fir's own before/after
 *   pair.
 *
 * ⚠️ **There was a third, `scanned` — every tree a scan, the world before
 * #1283 — and a reviewer who remembers it is reading the file before #1293.**
 * The owner ruled on 2026-11-26 that the scanned broadleaves go, so no set
 * can draw one: their files, their `ASSETS.toml` rows and their pipeline
 * recipe are deleted, not hidden.
 */
export type RealisticTrees = 'generated' | 'scanned-conifers';

/**
 * All of them, in a fixed order.
 *
 * @test-facing held by `realistic-budget.test.ts`, `realistic-assets.test.ts`
 * and `realistic-textures.test.ts`, which hold EACH set to the budget and load
 * each for real, and read by {@link realisticFiles}; a ride draws one set and
 * never asks which others there are
 */
export const REALISTIC_TREE_SETS: readonly RealisticTrees[] = ['generated', 'scanned-conifers'];

/**
 * How each kind of tree in a set was made. Since #1293 a broadleaf is
 * generated in every set: there is no scanned one to name.
 */
export const REALISTIC_TREE_MAKING: Readonly<
  Record<RealisticTrees, { readonly broadleaves: 'generated'; readonly conifers: TreeMaking }>
> = {
  generated: { broadleaves: 'generated', conifers: 'generated' },
  'scanned-conifers': { broadleaves: 'generated', conifers: 'scanned' },
};

/**
 * The broadleaf trees a ride draws: the **generated** ones — #1283, ADR 0049
 * D-1.
 *
 * ## Why generated is the default, and what that rests on
 *
 * Measured in the browser gate on 2026-10-12, same route position, same
 * camera (`realistic-budget.ts` §`REALISTIC_TRIANGLES`, "The generated trees,
 * measured", has the table): the generated trees submit fewer triangles a
 * frame, ask for less texture memory, and are four shapes of two species where
 * the scans are two trees — and they make two MORE draw calls, a call a shape,
 * inside a ceiling that did not move and that the owner's page is two under.
 * On the page's own pictures they read as trees in leaf where the scans read
 * as bare limbs; that is this change's author looking at two screenshots, not
 * the owner looking at a tablet. What none of it can say is how they look
 * there or what they cost its GPU: those are validation 0002's rows for
 * #1283, which are the owner's, and ADR 0049 D-1 keeps a generated tree "only
 * where the tablet measurement says it should".
 *
 * ⚠️ **The scanned broadleaves are gone — #1293, the owner's ruling of
 * 2026-11-26.** Until then they stayed committed and loadable, behind the
 * owner's page's `-generated-trees` lever, waiting for those rows; the owner
 * ruled that they go without the rows, because they were 10 616 301 bytes of
 * a build at its ceiling that no default ride drew (ADR 0049's amendment of
 * 2026-11-26 on the scans). So there is no going back to them by a switch: it is their
 * recipe in git history and a run of the pipeline.
 *
 * ⚠️ **Since #1294 the firs are generated too** ({@link REALISTIC_CONIFERS},
 * which says what that default rests on), and a reviewer who remembers this
 * note saying "broadleaves only" is reading #1283's file.
 */
export const REALISTIC_TREES_DEFAULT: RealisticTrees = 'generated';

/** A tree's files: both levels and its own two strips. */
const tree = (name: string): RealisticModel => ({
  name,
  file: `${name}.glb`,
  impostor: `${name}-impostor.ktx2`,
  impostorNormals: `${name}-impostor-normals.ktx2`,
  middle: `${name}-middle.glb`,
});

/**
 * The broadleaf trees, in variant order.
 *
 * - `generated` — #1283: two oaks and two hornbeams, each a seed of its
 *   species (`tools/realistic/generated-trees.ts` §`GENERATED_TREES`),
 *   interleaved so that two neighbouring variant slots are different species
 *   as well as different seeds. ⚠️ **Those four stay first, in that order**:
 *   they are the world with no map (`scenery-plan.ts` §`SCENERY_PLAN.wild`).
 *   #4640: then the third oak and hornbeam, and three seeds each of a maple,
 *   a birch and a street tree, which only a mapped setting plants.
 *
 * One making and still a table: until #1293 it had a `scanned` row beside
 * this one, the two Poly Haven photoscans every realistic world drew until
 * #1283, and {@link REALISTIC_CONIFERS} still has both.
 */
export const REALISTIC_BROADLEAVES: Readonly<Record<'generated', readonly RealisticModel[]>> = {
  generated: [
    tree('generated_oak_a'),
    tree('generated_hornbeam_a'),
    tree('generated_oak_c'),
    tree('generated_hornbeam_c'),
    tree('generated_oak_b'),
    tree('generated_hornbeam_b'),
    tree('generated_maple_a'),
    tree('generated_maple_b'),
    tree('generated_maple_c'),
    tree('generated_birch_a'),
    tree('generated_birch_b'),
    tree('generated_birch_c'),
    tree('generated_plane_a'),
    tree('generated_plane_b'),
    tree('generated_plane_c'),
  ],
};

/**
 * The conifers of each making, in variant order — #1294.
 *
 * - `generated` — first two firs, two seeds of one species
 *   (`tools/realistic/generated-trees.ts` §`GENERATED_TREES`): the pinned
 *   generator's evergreen, each bough carrying cards of Poly Haven's
 *   photographed fir sprigs (ADR 0049 D-1 and its amendment of 2026-10-12).
 *   ⚠️ **Those two stay first**, as the broadleaves' four do. #4640: then
 *   the third fir and three seeds of a pine, in Poly Haven's photographed
 *   pine sprigs, which only a mapped setting plants.
 * - `scanned` — the two Poly Haven fir photoscans every realistic world drew
 *   until #1294, decimated to their budget.
 *
 * ## Why generated is the default, and what that rests on
 *
 * A scanned fir's needles are each an eight-triangle prism: the source tree
 * has about 84 000 of them and a 24 000-triangle budget keeps about 1 900, so
 * the scan is drawn nearly bare, and the owner's route is mostly conifers. A
 * generated fir carries 1 400 sprig cards in 4 792 triangles (1 100 until
 * #4640), a fifth of the scan's, and 844 at its middle level against 5 998;
 * `realistic-budget.ts` §`REALISTIC_TRIANGLES`, "The generated firs,
 * measured", has the frame's figures. That it reads as a fir in needle is
 * this change's author looking at screenshots, and nothing here was measured
 * on a device.
 *
 * ⚠️ **So the scanned firs are still committed and still loadable** — as the
 * scanned broadleaves were until #1293: the owner's page loads them with
 * `?levers=-generated-conifers` (`browser/realistic/config.ts` §`LEVERS`).
 * ADR 0049 D-1 keeps a generated tree "only where the tablet measurement
 * says it should", and those rows are the owner's (validation 0002).
 *
 * ⚠️ **A sprig card has more cut-out edge than a leaf card**, and a fragment
 * that is cut away was still shaded up to the cut. What that costs a tablet's
 * GPU is not measured by anything in this repository.
 */
export const REALISTIC_CONIFERS: Readonly<Record<TreeMaking, readonly RealisticModel[]>> = {
  generated: [
    tree('generated_fir_a'),
    tree('generated_fir_b'),
    tree('generated_fir_c'),
    tree('generated_pine_a'),
    tree('generated_pine_b'),
    tree('generated_pine_c'),
  ],
  scanned: [tree('fir_sapling_medium_a'), tree('fir_sapling_medium_b')],
};

/**
 * The scanned shrubs: #474's two, which `wild` — a ride with no map data —
 * draws alone, and #4669's four, one of each habit, which a mapped setting
 * draws (`scenery-plan.ts` §`SCENERY_PLAN`). The first two stay first, so a
 * world that folds a variant into the shapes it has is unmoved.
 */
export const REALISTIC_SHRUBS: readonly RealisticModel[] = [
  { name: 'shrub_02_a', file: 'shrub_02_a.glb' },
  { name: 'shrub_02_c', file: 'shrub_02_c.glb' },
  { name: 'othonna_cerarioides_g', file: 'othonna_cerarioides_g.glb' },
  { name: 'othonna_cerarioides_d', file: 'othonna_cerarioides_d.glb' },
  { name: 'fern_02_b', file: 'fern_02_b.glb' },
  { name: 'didelta_spinosa_small', file: 'didelta_spinosa_small.glb' },
];

/**
 * The scanned rocks: #474's boulder, which `wild` draws alone, and #4669's
 * five — two mossy, two grey and a group of stones — which a mapped setting
 * draws by its ground (`scenery-plan.ts` §`ROCK_PLAN`).
 */
export const REALISTIC_ROCKS: readonly RealisticModel[] = [
  { name: 'boulder_01', file: 'boulder_01.glb' },
  { name: 'rock_moss_slab', file: 'rock_moss_slab.glb' },
  { name: 'rock_moss_block', file: 'rock_moss_block.glb' },
  { name: 'rock_field_low', file: 'rock_field_low.glb' },
  { name: 'rock_field_block', file: 'rock_field_block.glb' },
  { name: 'rock_stone_group', file: 'rock_stone_group.glb' },
];

/**
 * The shapes one set draws, by kind, in variant order. An item's `variant`
 * picks among them modulo their count, exactly as `three-renderer.ts`
 * §`ScatterBelt` does for the stylised world — so the same item wears the same
 * variant slot in both worlds and only the shape changes (ADR 0026 D-2).
 *
 * ⚠️ **The sets differ only in their trees** (#1283, #1294,
 * {@link REALISTIC_TREE_MAKING}): the shrubs and the rock are the same files
 * in all of them.
 */
export function realisticVegetation(
  trees: RealisticTrees,
): Readonly<Record<RealisticVegetationKind, readonly RealisticModel[]>> {
  const making = REALISTIC_TREE_MAKING[trees];
  return {
    'tree-broadleaf': REALISTIC_BROADLEAVES[making.broadleaves],
    'tree-conifer': REALISTIC_CONIFERS[making.conifers],
    shrub: REALISTIC_SHRUBS,
    rock: REALISTIC_ROCKS,
  };
}

/**
 * The shapes a RIDE draws: {@link realisticVegetation} of
 * {@link REALISTIC_TREES_DEFAULT}.
 *
 * @test-facing held by `realistic-budget.test.ts`, `near-field.test.ts`,
 * `realistic-textures.test.ts` and `game.browser.spec.ts`, which read the
 * committed files of what a ride draws off this table; since #1283 the
 * renderer asks {@link realisticVegetation} for the set it was told to load,
 * and `realistic-assets.test.ts` holds this to that function's answer for the
 * default
 */
export const REALISTIC_VEGETATION = realisticVegetation(REALISTIC_TREES_DEFAULT);

/** The four kinds, in a fixed order. */
export const REALISTIC_VEGETATION_KINDS: readonly RealisticVegetationKind[] = [
  'tree-broadleaf',
  'tree-conifer',
  'shrub',
  'rock',
];

/** Whether the realistic world has its own shape for a kind. */
export function isRealisticVegetation(kind: string): kind is RealisticVegetationKind {
  return (REALISTIC_VEGETATION_KINDS as readonly string[]).includes(kind);
}

/**
 * The rider's body — MakeHuman's CC0 base mesh, rigged and cut down (#369) —
 * and since #623 the helmet and glasses beside it, one mesh coloured per vertex.
 */
export const REALISTIC_RIDER = 'rider.glb';

/**
 * The FEMALE rider's body — #2839, the owner's ruling of 2026-11-18: the same
 * pipeline run as {@link REALISTIC_RIDER} at MakeHuman's female build, with
 * its own helmet, glasses and eyes built round its own head and its own crash
 * clip, inside the same triangle budget.
 *
 * ⚠️ **It ships no maps of its own**: it wears {@link REALISTIC_RIDER_MAPS} at
 * its own MakeHuman texture coordinates, as the pack's rider does
 * ({@link REALISTIC_RIDER_PACK}) — every MakeHuman build shares one set of
 * texture coordinates — so a ride with both bodies holds one set of rider
 * textures, not two, and the second body costs a download of this one file.
 *
 * ⚠️ **Loaded only when a ride draws a female rider** (`three-renderer.ts`
 * §`loadRealisticWorld`), so a ride with none downloads and holds what it did.
 * ⚠️ Except in the copy that opens in a browser (#5059), where every realistic
 * ride downloads it, so that its host cannot tell which rider was chosen
 * (`three-renderer.ts` §`holdEveryOtherBody`); and in any browser the picture
 * of the rider in Settings does too (#5305, §`RiderPreviewModels`).
 */
export const REALISTIC_RIDER_FEMALE = 'rider_female.glb';

/**
 * The model each rider body is drawn with in the realistic world — #2839. A
 * `Record` over `@onyourleft/store`'s `RiderBody`, so a body the store accepts
 * with no model here is a compile error. `male` is the rider every athlete
 * was drawn as before #2839, and the default (`rider-body.ts` §`riderBodyFor`).
 */
export const REALISTIC_RIDER_BODIES: Readonly<Record<RiderBody, string>> = {
  female: REALISTIC_RIDER_FEMALE,
  male: REALISTIC_RIDER,
};

/**
 * The animation in {@link REALISTIC_RIDER} that is the body's own fall and
 * get-up in a Delivery crash — #2493, made by `tools/realistic/blender/
 * process_rider.py` from `rider_crash.py`'s moments on #2475's timeline, and
 * blended in by `three-renderer.ts` §`RealisticRiderBelt` (`RiderMarker.crash`).
 */
export const REALISTIC_RIDER_CRASH_CLIP = 'crash';

/**
 * The rider's three maps — #623, drawn and baked by
 * `tools/realistic/blender/process_rider.py` onto the body's own texture
 * coordinates, dedicated `CC0-1.0` with the MakeHuman skin and eyebrow they
 * carry:
 *
 * - `colour` — the On Your Left house kit and the skin, BLACK where the kit's
 *   main colour is: that colour is not in any map. `orm`'s blue channel holds
 *   how much of it each texel is, and the renderer adds that share of one
 *   colour, which is what lets a rider's own colour (#623's second half) be
 *   one uniform;
 * - `normal` — baked from the full-resolution body, with the kit's seams and
 *   the riding pose's creases added;
 * - `orm` — three's own channel order: occlusion R, roughness G, and in B the
 *   main colour's share, which three does not read (no metalness map is set).
 */
export const REALISTIC_RIDER_MAPS = {
  colour: 'rider_kit_1024.ktx2',
  normal: 'rider_nor_gl_1024.ktx2',
  orm: 'rider_orm_1024.ktx2',
} as const;

/**
 * The rider's maps, averaged over every texel, in linear light — #623:
 * `unmasked` the colour map's mean (skin, bib, white, shoes; black where the
 * main colour is), and `shade` the mean of `orm`'s blue channel, the main
 * colour's share. The kit's mean under a main colour `c` is
 * `unmasked + shade · c`.
 *
 * It is what the browser gate's control draws the whole body in
 * (`three-renderer.ts` §`riderBodyMaterial`), so the kit's pattern is compared
 * with its own mean colour rather than with some other flat colour. Read off
 * the pipeline's pictures; `realistic-textures.test.ts` decodes the committed
 * maps and holds these to what they carry.
 */
export const REALISTIC_RIDER_KIT_MEAN = {
  unmasked: [0.2169, 0.1493, 0.1163],
  shade: 0.1776,
} as const;

/** Which of the rider's maps. */
export type RealisticRiderMap = keyof typeof REALISTIC_RIDER_MAPS;

/** The rider's maps, in a fixed order. */
export const REALISTIC_RIDER_MAP_NAMES: readonly RealisticRiderMap[] = ['colour', 'normal', 'orm'];

/**
 * The pack's rider — #2485, the bake half of #681: the same MakeHuman body,
 * cut by `tools/realistic/blender/process_rider.py` to about
 * {@link RIDER_PACK_TRIANGLES} triangles with a cheaper helmet, wearing
 * {@link REALISTIC_RIDER_MAPS} at its own MakeHuman texture coordinates, and
 * its vertices posed on the bicycle at {@link RIDER_PACK_PHASES} crank angles.
 *
 * - `lod` — the body and the helmet, two skinned meshes in the rest pose;
 * - `vat` — the vertex-animation texture: each of `lod`'s vertices, mesh by
 *   mesh and primitive by primitive in the file's own order, posed at every
 *   phase, in metres in the bicycle's own frame. Its layout is
 *   `tools/realistic/rider-pack.ts` §`readRiderPackVat`.
 *
 * ⚠️ **Nothing draws them yet.** The belt that does is #681's second half, which
 * waits on the owner's tablet row; they are named here because the renderer's
 * list of files is the pipeline's (`realistic-assets.test.ts`).
 *
 * @test-facing held by `tools/realistic/rider-pack.test.ts`, which reads the
 * committed bake back, until #681's belt draws it
 */
export const REALISTIC_RIDER_PACK = {
  lod: 'rider_pack.glb',
  vat: 'rider_pack_vat.bin',
} as const;

/**
 * About how many triangles the pack's rider is, its helmet included — #681's stated figure.
 *
 * @test-facing held by `tools/realistic/rider-pack.test.ts` against the
 * committed LOD, until #681's belt budgets it
 */
export const RIDER_PACK_TRIANGLES = 2_000;

/**
 * How many crank angles the pack's rider is baked at, evenly over one turn
 * from a crank angle of zero (`bicycle.ts` §`legBones`' angle): phase `k` is
 * the crank at `2πk / RIDER_PACK_PHASES`.
 *
 * @test-facing held by `tools/realistic/rider-pack.test.ts` against the
 * committed texture, until #681's belt samples it
 */
export const RIDER_PACK_PHASES = 32;

/**
 * The road bike every rider in the realistic world is on — #5037, ADR 0122:
 * modelled by `tools/realistic/blender/process_aero_bike.py` from numbers, at
 * three levels of detail, and read by `three-renderer.ts` §`aeroBikeShapesOf`.
 */
export const REALISTIC_BICYCLE = 'aero_bike.glb';

/** The bicycle's maps, in a fixed order: the paint's three, and every other part's. */
export const REALISTIC_BICYCLE_MAP_NAMES = [
  'paintColour',
  'paintNormal',
  'paintSurface',
  'partsColour',
  'partsNormal',
  'partsSurface',
] as const;

/** Which of the bicycle's maps. A `Surface` holds occlusion, roughness and metal in its three channels. */
export type RealisticBicycleMap = (typeof REALISTIC_BICYCLE_MAP_NAMES)[number];

/**
 * The three paint schemes the road bike ships with (the maintainer's ruling of
 * 2026-12-28): one shape and one set of coordinates, and per scheme only the
 * paint's colour map and its roughness. Since #5046 the rider chooses one, kept
 * on their athlete row under the same key.
 */
export const AERO_BIKE_SCHEMES = [
  'green-white',
  'black-green',
  'white-green',
] as const satisfies readonly BicyclePaint[];
export type AeroBikeScheme = (typeof AERO_BIKE_SCHEMES)[number];
/**
 * What a rider who never chose rides: the store's `DEFAULT_BICYCLE_PAINT`, which
 * Settings marks as chosen. ⚠️ **Restated, not imported**: a value from the store
 * brings its database into the demo page, whose build refuses it
 * (`tools/demo/forbidden-modules.ts`). `aero-bike.test.ts` holds this and
 * {@link bicycleSchemeFor} to the store's.
 */
export const AERO_BIKE_DEFAULT_SCHEME: AeroBikeScheme = 'green-white';

/**
 * The scheme a rider's choice names — #5046: the default for a rider who never
 * chose, and for anything that is not a scheme's key, whatever the type says.
 * The value came off an athlete row, and it picks which files are fetched.
 */
export function bicycleSchemeFor(chosen: BicyclePaint | undefined): AeroBikeScheme {
  return AERO_BIKE_SCHEMES.find((scheme) => scheme === chosen) ?? AERO_BIKE_DEFAULT_SCHEME;
}

/**
 * The files one paint scheme's bicycle wears — #5037. The model, its picture
 * coordinates and four of the six maps are one set for every scheme; a scheme
 * is its paint's colour, and gloss or matt. All three schemes ship and a ride
 * holds one (`three-renderer.ts` §`loadRealisticWorldPainted`).
 */
export function realisticBicycleMaps(
  scheme: AeroBikeScheme,
): Readonly<Record<RealisticBicycleMap, string>> {
  const letter = 'abc'[AERO_BIKE_SCHEMES.indexOf(scheme)] ?? 'a';
  return {
    paintColour: `aero_bike_paint_${letter}_color_1024.ktx2`,
    paintNormal: 'aero_bike_paint_normal_1024.ktx2',
    // The two gloss schemes are one roughness, and the matt one another.
    paintSurface: `aero_bike_paint_${scheme === 'black-green' ? 'b' : 'a'}_orm_1024.ktx2`,
    partsColour: 'aero_bike_parts_color_1024.ktx2',
    partsNormal: 'aero_bike_parts_normal_1024.ktx2',
    partsSurface: 'aero_bike_parts_orm_1024.ktx2',
  };
}

/**
 * Every scheme’s maps, each file once: what ships, where a ride loads one scheme.
 *
 * @test-facing read by the pipeline (`tools/realistic/sources.ts`) and held by
 * `realistic-budget.test.ts` and `provenance.test.ts`
 */
export function realisticBicycleMapFiles(): readonly string[] {
  return [
    ...new Set(
      AERO_BIKE_SCHEMES.flatMap((scheme) => {
        const maps = realisticBicycleMaps(scheme);
        return REALISTIC_BICYCLE_MAP_NAMES.map((map) => maps[map]);
      }),
    ),
  ];
}

/**
 * The game's wordmark — #966: the owner's CC-BY-4.0 artwork, keyed and
 * resampled by `tools/brand/game-wordmark.ts` and encoded as KTX2 (ETC1S with
 * alpha) by the realistic pipeline, which alone writes into this directory —
 * so ADR 0026 D-7 keeps it out of the precache by the directory, as every
 * other realistic file. The stylised world's copy is the same pixels as a PNG
 * (`src/game/brand/game-wordmark.png`), precached with the app.
 */
export const REALISTIC_WORDMARK = 'game-wordmark.ktx2';

/**
 * The road signs' one atlas — #3279: every plate of the sign kit, each
 * plate's back and the numerals a gradient is written in, drawn from
 * arithmetic by `tools/realistic/draw-sign-atlas.ts` to the layout
 * `road-signs.ts` states, dedicated `CC0-1.0`, and encoded as KTX2 (ETC1S
 * with alpha). The realistic world's alone: the stylised world uploads one
 * texture, the wordmark (`game.browser.spec.ts` §"uploads only the logo
 * texture"), so it draws no road signs.
 */
export const REALISTIC_SIGN_ATLAS = 'road_signs_atlas.ktx2';

/**
 * The broadleaves' distant picture with their leaves down — #4860: five
 * species from four sides, drawn from the committed trees' own geometry by
 * `tools/realistic/draw-bare-trees.ts` to `bare-trees.ts` §`BARE_ATLAS`,
 * dedicated `CC0-1.0`, and encoded as KTX2 (ETC1S with its alpha).
 */
export const REALISTIC_BARE_TREES = 'bare_trees_atlas.ktx2';

/**
 * The ground cover's one atlas — #4642: photographed plants, thirteen tiles
 * to the layout `ground-cover.ts` §`COVER_TILES` states. Poly Haven's scanned
 * grasses, weeds and wild flowers seen from the side, and ambientCG's fallen
 * leaves and a Poly Haven rock set's stones seen from above, rendered by
 * `tools/realistic/blender/process_ground_cover.py` and encoded as KTX2
 * (ETC1S with alpha). The realistic world's alone.
 */
export const REALISTIC_GROUND_COVER_ATLAS = 'ground_cover_atlas.ktx2';

/**
 * The maps the trees and bushes grown in code wear — #3322: one leaf atlas
 * of six sprigs with its normal map, and a bark tile with its normal map for
 * each of the four grown trees, drawn from arithmetic by
 * `tools/realistic/draw-grown-maps.ts` to the layout `grown-maps.ts` states,
 * dedicated `CC0-1.0`, and encoded as KTX2. The colour atlas is ETC1S with
 * its alpha, a bark's colour ETC1S, every normal map UASTC.
 */
export const REALISTIC_GROWN_LEAVES = {
  colour: 'grown_leaves_diff_1024x512.ktx2',
  normal: 'grown_leaves_nor_gl_512x256.ktx2',
} as const;

/** Each grown tree's bark, colour and normal. @see REALISTIC_GROWN_LEAVES */
export const REALISTIC_GROWN_BARK: Readonly<
  Record<GrownBark, { readonly colour: string; readonly normal: string }>
> = {
  lime: { colour: 'grown_bark_lime_diff_256.ktx2', normal: 'grown_bark_lime_nor_gl_256.ktx2' },
  'field-maple': {
    colour: 'grown_bark_field_maple_diff_256.ktx2',
    normal: 'grown_bark_field_maple_nor_gl_256.ktx2',
  },
  poplar: {
    colour: 'grown_bark_poplar_diff_256.ktx2',
    normal: 'grown_bark_poplar_nor_gl_256.ktx2',
  },
  spruce: {
    colour: 'grown_bark_spruce_diff_256.ktx2',
    normal: 'grown_bark_spruce_nor_gl_256.ktx2',
  },
};

/**
 * Every file of the grown species' maps, the leaf atlas's two first.
 *
 * @test-facing {@link realisticFiles} lists them for the build's sum, and
 * `realistic-budget.test.ts`, `realistic-textures.test.ts` and
 * `tools/realistic/provenance.test.ts` read them; the renderer loads each by
 * its own name
 */
export function grownMapFiles(): readonly string[] {
  return [
    REALISTIC_GROWN_LEAVES.colour,
    REALISTIC_GROWN_LEAVES.normal,
    ...GROWN_BARK_NAMES.flatMap((bark) => [
      REALISTIC_GROWN_BARK[bark].colour,
      REALISTIC_GROWN_BARK[bark].normal,
    ]),
  ];
}

/**
 * The house models a mapped footprint may be drawn as — #1585: GildedAge's
 * RVA set and Orzechu's brick building with shop, CC-BY-4.0, each a GLB of
 * geometry alone (`<id>.glb`), every one mapped into the one colour atlas,
 * {@link REALISTIC_HOUSE_ATLAS}, so that every model drawn is one draw call.
 * `house-models.ts` says what each is and which footprints it fits.
 */
export const REALISTIC_HOUSE_MODEL_IDS = [
  'old_american_brick_shop',
  'rva_detached_house_01a',
  'rva_detached_house_02a',
  'rva_detached_house_02b',
  'rva_detached_house_03a',
  'rva_detached_house_03c',
  'rva_detached_house_04a',
  'rva_detached_house_04b',
  'rva_duplex_01a',
  'rva_duplex_01b',
  'rva_duplex_02a',
  'rva_duplex_02b',
  'rva_house_01_brick_alternate',
] as const;

/** One of {@link REALISTIC_HOUSE_MODEL_IDS}. */
export type HouseModelId = (typeof REALISTIC_HOUSE_MODEL_IDS)[number];

/** A house model's file. */
export function houseModelFile(id: HouseModelId): string {
  return `${id}.glb`;
}

/** The one colour atlas every house model is mapped into — #1585, KTX2 ETC1S. */
export const REALISTIC_HOUSE_ATLAS = 'house_models_atlas.ktx2';

/**
 * The facade pieces a mapped footprint in a town is wrapped in — #3334:
 * pieces of Quaternius's CC0 Downtown City MegaKit in one GLB of geometry
 * alone, a mesh a piece named by its id, every one mapped into the one colour
 * atlas beside it, so every wrapped building drawn is one draw call between
 * them. `facade-kit.ts` says what each piece is, where it is in the atlas,
 * and which footprints are wrapped.
 */
export const REALISTIC_DOWNTOWN_KIT = {
  model: 'downtown_kit.glb',
  /** KTX2 ETC1S, 2048 px. */
  atlas: 'downtown_kit_atlas_2048.ktx2',
} as const;

/**
 * The roadside models — #1274: Poly Haven's CC0 `street_lamp_01`, which a
 * village street's lamp posts are drawn as, and `concrete_road_barrier`,
 * which the gantries' barriers are. Each a GLB of geometry and a colour a
 * vertex, with no picture and no material (`tools/realistic/blender/
 * process_roadside_model.py`), so each is drawn inside the draw call the
 * shape it replaces already made: the lamp in the street furniture's painted
 * mesh (`three-renderer.ts` §`FurnitureBelt`), the barrier in the gantries'
 * boxes (§`GantryBelt`). The stylised world draws its own shapes as before.
 */
export const REALISTIC_ROADSIDE_MODELS = {
  lamp: 'street_lamp_01.glb',
  barrier: 'concrete_road_barrier.glb',
  // The owner's ruling of 2026-11-05 on #1274: a village's litter, Poly
  // Haven's CC0 `trashbag` and `old_tyre`, merged into the street
  // furniture's painted mesh as the lamp is (`litter.ts`).
  bag: 'trashbag.glb',
  tyre: 'old_tyre.glb',
  // #4668: a second bench and a second bin, Poly Haven's CC0 `modular_street_seating`
  // and `metal_trash_can`, each a look of a piece the street already has
  // (`streets.ts` §`FurnitureLook`), merged into the painted mesh as the lamp is.
  bench: 'modular_street_seating.glb',
  can: 'metal_trash_can.glb',
} as const;

/** One of {@link REALISTIC_ROADSIDE_MODELS}. */
export type RoadsideModel = keyof typeof REALISTIC_ROADSIDE_MODELS;

/** Every {@link RoadsideModel}, in a fixed order. */
export const REALISTIC_ROADSIDE_MODEL_NAMES: readonly RoadsideModel[] = [
  'lamp',
  'barrier',
  'bag',
  'tyre',
  'bench',
  'can',
];

/**
 * The chain-link fence — #1274, the owner's ruling of 2026-11-05: Poly
 * Haven's CC0 `modular_chainlink_fence`, beside industrial, school and sports
 * grounds only (`chain-link.ts`). `model` is one 8 m piece, four of the kit's
 * double panels between five of its posts (`tools/realistic/blender/
 * process_chain_link.py`): its `frame`, the posts and the panels' tubes, a
 * colour a vertex, and its `wire`, the panels' planes with their texture
 * coordinates. `wire` is the kit's own wire opacity map, which the wire is cut
 * out by. It is drawn inside the field fence's own instanced draw
 * (`three-renderer.ts` §`RealisticStructureBelts`), so it adds no call.
 */
export const REALISTIC_CHAIN_LINK = {
  model: 'modular_chainlink_fence.glb',
  wire: 'modular_chainlink_fence_wire_opacity_1k.ktx2',
} as const;

/**
 * The cars a Delivery round's parked cars are drawn as in the realistic world
 * — #2847, ADR 0085: three bodies of GGBotNet's CC0 "PSX Style Cars" pack, a
 * saloon, a hatchback and a station wagon, made by `tools/realistic/blender/
 * process_vehicle.py` into seven named parts a body, each node named
 * `<body>-<part>`: `body`, four wheels (`wheel-front-left` and so on, each
 * node at its hub) and `indicator-left` and `indicator-right`. Each corner
 * carries a colour and a texture coordinate into
 * {@link REALISTIC_DELIVERY_CAR_ATLAS}, and no material, so all three are drawn
 * inside the Delivery obstacles' one instanced call (`three-renderer.ts`
 * §`DeliveryBelt`). It was Kenney's sedan, `car_sedan.glb`, from #2540. The
 * stylised world keeps its own car (ADR 0049 D-10: it stays Kenney's alone).
 */
export const REALISTIC_DELIVERY_CAR = 'cars.glb';

/**
 * The cars' one picture — #2847: the three bodies' own pictures and a white
 * cell, two by two. A texel of a body's paint is a grey with alpha 1, which the
 * renderer multiplies by the instance's paint; every other texel is the pack's
 * own colour with alpha 0. The white cell is where every other obstacle's and
 * the indicators' coordinates point, so they keep their own colour.
 */
export const REALISTIC_DELIVERY_CAR_ATLAS = 'cars_atlas_256.ktx2';

/**
 * The cars' bodies, in the order the atlas lays them out and a body's number
 * names it — #2847, the owner's ruling of 2026-11-19: the pack's 4-door saloon,
 * its 3-door hatchback and its 5-door station wagon. A node of
 * {@link REALISTIC_DELIVERY_CAR} is named `<body>-<part>`.
 */
export const REALISTIC_DELIVERY_CAR_BODIES = ['saloon', 'hatchback', 'wagon'] as const;

/**
 * The cows, the sheep and the bale in the mapped fields — #3286: since #4387
 * a cow, a sheep and a bale the pipeline models from its script's own numbers
 * (from #3384 until then, the cow and the sheep of Quaternius's CC0 Farm
 * Animal Pack):
 * `field-life-shapes.ts` §`FIELD_LIFE_NODES` names its nodes, each one
 * primitive of positions, normals and a colour a corner, and no material.
 * `three-renderer.ts` §`FieldLifeBelt` bakes a frame's pieces into one mesh.
 */
export const REALISTIC_FIELD_LIFE = 'field_life.glb';

/**
 * The people beside the road — #5034, ADR 0121: twelve adults of Microsoft's
 * Rocketbox library (MIT), cut down and packed by
 * `tools/realistic/blender/process_rocketbox.py` and
 * `tools/realistic/rocketbox-people.ts`.
 *
 * - `people` — `people-file.ts`: every body's vertices and triangles at three
 *   levels of detail as the renderer's tables hold them, each one's skeleton,
 *   and the library's own walks and idles.
 * - `heads` and `bodies` — their own pictures, a 512 px tile each, and the
 *   cards of their hair with its opacity.
 * - `normals` — the relief of both, a 256 px tile each.
 *
 * `three-renderer.ts` §`PeopleBelt` draws them, all in one instanced call.
 */
export const REALISTIC_PEOPLE = {
  people: 'people.bin',
  heads: 'people_heads_2048.ktx2',
  bodies: 'people_bodies_2048.ktx2',
  normals: 'people_normals_2048.ktx2',
} as const;

/**
 * The body on a scenery cyclist's bicycle — #2722: MakeHuman's CC0 base mesh
 * in the RIDER's own build, dressed in MakeHuman's own CC0 clothes, shoes and
 * hair by `tools/realistic/blender/process_people.py`, because the rider's
 * skeleton is what seats it. It was the first of three people beside the road
 * until #5034.
 *
 * - `model` — one body under the rider's 24 bones, a primitive a part, named
 *   for it (`people-body.ts` §`cyclistPartNamed`).
 * - `atlas` — each garment's photograph, the face and the hair, every part
 *   DIVIDED by its own mean colour and halved, so the renderer multiplies in
 *   the colours of the cyclist's kit. Its alpha is the hair's and the brows'.
 */
export const REALISTIC_CYCLIST = {
  model: 'cyclist.glb',
  atlas: 'cyclist_atlas_1024.ktx2',
} as const;

/**
 * Every file the tables above name, once.
 *
 * @test-facing held by `realistic-assets.test.ts`, `realistic-budget.test.ts`
 * and `precache.test.ts`, which hold the committed files to these tables
 */
export function realisticFiles(): readonly string[] {
  return [
    REALISTIC_SKY,
    REALISTIC_SURFACES.road.colour,
    REALISTIC_SURFACES.road.normal,
    REALISTIC_SURFACES.ground.colour,
    REALISTIC_SURFACES.ground.normal,
    REALISTIC_SURFACES.verge.colour,
    REALISTIC_SURFACES.verge.normal,
    REALISTIC_SURFACES.rock.colour,
    REALISTIC_SURFACES.rock.normal,
    REALISTIC_SURFACES.crag.colour,
    REALISTIC_SURFACES.crag.normal,
    // #1283, #1294: EVERY set's trees, each file once — the set a ride does
    // not draw (the scanned firs') still ships, and is still held to its budget.
    ...new Set(
      REALISTIC_TREE_SETS.flatMap((trees) =>
        REALISTIC_VEGETATION_KINDS.flatMap((kind) =>
          realisticVegetation(trees)[kind].flatMap((model) =>
            [model.file, model.impostor, model.impostorNormals, model.middle].filter(
              (file): file is string => file !== undefined,
            ),
          ),
        ),
      ),
    ),
    ...PHOTOGRAPHIC_STRUCTURE_SURFACES.flatMap((surface) => [
      REALISTIC_STRUCTURE_SURFACES[surface].colour,
      REALISTIC_STRUCTURE_SURFACES[surface].normal,
    ]),
    REALISTIC_RIDER,
    REALISTIC_RIDER_FEMALE,
    ...REALISTIC_RIDER_MAP_NAMES.map((map) => REALISTIC_RIDER_MAPS[map]),
    REALISTIC_RIDER_PACK.lod,
    REALISTIC_RIDER_PACK.vat,
    REALISTIC_BICYCLE,
    ...realisticBicycleMapFiles(),
    REALISTIC_WORDMARK,
    REALISTIC_SIGN_ATLAS,
    REALISTIC_BARE_TREES,
    REALISTIC_GROUND_COVER_ATLAS,
    ...grownMapFiles(),
    ...REALISTIC_HOUSE_MODEL_IDS.map(houseModelFile),
    REALISTIC_HOUSE_ATLAS,
    REALISTIC_DOWNTOWN_KIT.model,
    REALISTIC_DOWNTOWN_KIT.atlas,
    ...REALISTIC_ROADSIDE_MODEL_NAMES.map((model) => REALISTIC_ROADSIDE_MODELS[model]),
    REALISTIC_CHAIN_LINK.model,
    REALISTIC_CHAIN_LINK.wire,
    REALISTIC_DELIVERY_CAR,
    REALISTIC_DELIVERY_CAR_ATLAS,
    ...Object.values(REALISTIC_PEOPLE),
    REALISTIC_CYCLIST.model,
    REALISTIC_CYCLIST.atlas,
    REALISTIC_FIELD_LIFE,
  ];
}

/**
 * What came of asking for the realistic world — `three-renderer.ts`
 * §`loadRealisticWorld`. All of it loaded, or none of it did and the view
 * draws the stylised world.
 */
export type RealisticWorldOutcome =
  | { readonly loaded: true }
  | {
      readonly loaded: false;
      /** Whether the browser said it was offline when the load failed. */
      readonly offline: boolean;
      /** The failure, for a diagnostic line; never shown to a rider as it stands. */
      readonly detail: string;
    };

/**
 * What a rider is told when the realistic world was asked for and is not what
 * they are riding in — ADR 0026 D-7: *"offline with the realistic world chosen,
 * the game falls back to the stylised world and says so. A silent downgrade is
 * a rider wondering whether the setting broke."* `undefined` when there is
 * nothing to say.
 *
 * ⚠️ **Offline is its own sentence because it is the expected case**, not a
 * fault: the realistic set is deliberately not in the service worker's
 * precache (D-7), so a browser with no network cannot have it. The other
 * sentence is for everything else — a file that would not decode, a device
 * out of memory — and says only what happened, not why, because the rider
 * cannot act on why.
 *
 * ⚠️ **The offline sentence is a BROWSER's, and is never said inside the
 * Android shell** (#478). There the realistic set ships inside the APK (D-7),
 * so "not kept on this device" is false, and a failure there is not the
 * network's; and the shell's WebView reports `navigator.onLine === true` with
 * no network at all (validation 0002 Part P), so `outcome.offline` cannot be
 * trusted to say anything there either. In the shell a failure is always the
 * other sentence. Which one this is running in is `support/capacitor.ts`'s
 * question, asked the one way this client asks it.
 *
 * Since #475 it is on the ride's stage (`GameView.tsx` §`worldNotice`) as well
 * as the owner's harness page.
 *
 * @param inShell whether this is the Android shell; read from the real
 * Capacitor global unless a caller says
 */
export function realisticWorldNotice(
  outcome: RealisticWorldOutcome,
  inShell: boolean = isNativeShell(platformCapacitor()),
): string | undefined {
  if (outcome.loaded) return undefined;
  return outcome.offline && !inShell
    ? 'The realistic world is not kept on this device for use offline, so this ride is in the standard world.'
    : 'The realistic world could not be loaded, so this ride is in the standard world.';
}

/**
 * How big the realistic world's download is, in a rider's words — #2362,
 * round 4 of PR #2378's review: one constant for every sentence that names
 * it (Settings' world help and a built-in level's setup), so a grown set is
 * not said one way in one place and another way in the other.
 */
export const REALISTIC_DOWNLOAD_SIZE_TEXT = 'about 33 MB';

/**
 * How much of it a browser downloads for the picture of the rider in Settings
 * (#5305), where a sentence starts with it. `rider-preview.test.ts` holds it to
 * the files that picture asks for.
 */
export const REALISTIC_RIDER_DOWNLOAD_SIZE_TEXT = 'About 6 MB';

/**
 * What a rider who chose the realistic world is told BEFORE a ride, on the
 * route picker — #475's *"the offline fallback stated in the ride UI"*.
 *
 * ⚠️ **Before as well as after**, because the after is conditional: a rider who
 * is offline finds out only once the ride has started, and a rider deciding
 * whether to ride in a basement should not have to start one to learn it. The
 * two sentences differ for {@link realisticWorldNotice}'s reason: inside the
 * Android shell the set ships in the APK (D-7), so "not kept for offline use"
 * would be false there.
 *
 * @param inShell whether this is the Android shell; read from the real
 * Capacitor global unless a caller says
 */
export function realisticWorldChosenText(
  inShell: boolean = isNativeShell(platformCapacitor()),
): string {
  return inShell
    ? 'Your rides are in the realistic world. If it cannot be loaded, the ride is in the standard world instead and the ride screen says so.'
    : 'Your rides are in the realistic world. It is fetched when a ride starts and is not kept on this device for use offline, so with no network — or if it cannot be loaded — the ride is in the standard world instead and the ride screen says so.';
}

/**
 * What a rider is told when the device ran too hot for the realistic world and
 * the ride stepped down to the standard one — `quality.ts`
 * §`nextWorldQuality`, which never climbs back.
 *
 * ⚠️ **Said, not silent**, on D-7's argument turned to heat: *"a silent
 * downgrade is a rider wondering whether the setting broke"*, and a rider who
 * chose the realistic world and watched it turn into the standard one mid-ride
 * has exactly that question. It says what happened and that it lasts the ride,
 * and nothing about temperatures a rider cannot act on.
 */
export const REALISTIC_WORLD_LEFT_NOTICE =
  'This device was working too hard for the realistic world, so the rest of this ride is in the standard world.';
