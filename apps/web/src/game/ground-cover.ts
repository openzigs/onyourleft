// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The small things on the ground beside the road — #4642, and #631's
 * measurement settled: grass with height, low weeds, wild flowers, fallen
 * leaves and small stones close to the rider, thinning out with distance, and
 * a fringe of short grass leaning over the road's own edge, in the realistic
 * world. The ground there was a photograph of grass and nothing stood on it.
 *
 * ⚠️ **Decided here (#631): ground cover is a placer of its own**, neither a
 * kind `scatter.ts` places nor a property of the ground's surface. So
 * `scatter.ts`, its digest and `arrangement-unchanged.test.ts` do not move,
 * and the ground's own program draws none of it.
 *
 * ## What is drawn: cards wearing photographs
 *
 * A piece is a **card**: one quad of two triangles wearing one tile of the
 * cover's atlas ({@link COVER_TILES}), cut out by its alpha. The atlas is
 * PHOTOGRAPHED plants: Poly Haven's scanned grasses, dandelions, celandine,
 * heliophila and periwinkle seen from the side, ambientCG's fallen maple
 * leaves and a Poly Haven rock set's stones seen from above, made by
 * `tools/realistic/blender/process_ground_cover.py` and recorded in
 * `ASSETS.toml`. A tile is a PATCH, many small plants side by side near the
 * size they were scanned at ({@link COVER_TILE_METRES}). The grass is a
 * SWARD: a tile two cells of the atlas wide, three metres of grass
 * photographed a little from above, as the rider sees it, so a card's foot is
 * as ragged as its top. A standing card stands; a card of leaves or of stones
 * lies on the ground. They are **one instanced draw call**
 * (`three-renderer.ts` §`GroundCoverBelt`).
 *
 * ⚠️ **Drawn BEFORE the ground** (`three-renderer.ts`
 * §`GROUND_COVER_RENDER_ORDER`), which is what pays for it: the ground's is
 * the dearest program in the frame, and is not run where grass stands.
 *
 * ⚠️ **Why 460 cards and not more.** `realistic-budget.ts`
 * §`REALISTIC_FRAME_TRIANGLES` (300 000) had 936 triangles left with every
 * term at its ceiling (`realistic-budget.test.ts` §"#3494"), and #4642's scope
 * raises no budget. 460 cards are 920 triangles.
 *
 * ## Where a piece stands: a function of the map, never of the view
 *
 * The road is cut into {@link COVER_CHUNK_METRES} lengths, counted in RIDE
 * distance ({@link coverChunkAt}): on an open-world ride the view's own
 * distance zero moves as the road behind is trimmed, and lengths counted from
 * it would lay every piece somewhere else on that frame (#3055,
 * `scenery-anchor.ts`). A length's candidates are drawn from a hash of the
 * ride's seed and which length it is ({@link coverCandidates}), so they are
 * the same on every frame and on every ride of the route (a loop's next lap
 * is further into the ride, so its cover is laid afresh), and each is kept or
 * dropped by the ground it would stand on ({@link CoverGround}): none on any
 * pass of the road, a side road, a drive, a mapped footway, a pavement or a
 * door path, none in water or in a building, and none on a village's cleared
 * ground (#4631's surfaces, asked of the same functions the trees are asked).
 * What kind a candidate is turns on the land class under it
 * ({@link COVER_MIX}).
 *
 * ## How thick, and how tall
 *
 * Not evenly. The strip beside the road is short, and past
 * {@link COVER_SWARD_EDGE_METRES} the grass rises to the height of the open
 * verge: a sward of half a metre at its tallest, in patches
 * ({@link coverPatch}), thick in one place and thin in the next, gone to seed
 * where it is thickest, and shorter and sparser again out to twelve metres or
 * so past a roadside fence ({@link swardCandidate}). A lawn
 * ({@link COVER_LAWNS}) is short and mown and has none: the ground's own
 * photograph is the mown grass. Along the foot of every hedge and wall stands
 * a line of rough grass ({@link footCandidate}), on a lawn too, and some of
 * the small things near a fence or a post are MOVED to its foot, which is
 * where a mower does not reach ({@link CoverGround.boundary}).
 *
 * Wild flowers stand in a few patches of the open verge ({@link coverBloom}),
 * one kind to a stretch, and never on a lawn.
 *
 * ## The road's edge
 *
 * The first {@link COVER_CHUNK_FRINGE} candidates of a length are its
 * FRINGE: a card of short grass standing ALONG the road, its foot on the
 * verge a hand's width from the carriageway and its blades leaning over the
 * line, in the patches {@link coverPatch} leaves. None where a kerb, a
 * pavement, a drive or a side road meets the road. The soil and grit under it
 * are the ground's own (`realistic-look.ts` §`edgeSoil`).
 *
 * ## How it fades: by the road between it and the rider
 *
 * Every piece has a reach of its own ({@link coverReach}), from
 * {@link COVER_REACH_METRES}' least to its most, and is drawn a blade more at
 * a time from all of that reach to {@link COVER_FADE_FROM} of it
 * ({@link coverShare}, {@link coverDissolve}), measured along the road from
 * the rider. So the detail thins out a piece at a time with no ring where it
 * ends, and a piece joins the frame's list only while it is still nothing
 * ({@link coverListed}).
 *
 * ⚠️ **It is never drawn any size but its own.** Until #5002 a piece grew out
 * of its foot over the last of its reach, so all along the verge ahead of the
 * rider tufts sprang up out of the ground, thirty-five a second at 9 m/s.
 * Behind the rider the first {@link COVER_BEHIND_FREE_METRES} count as
 * nothing, and a metre past them as {@link COVER_BEHIND_STRETCH}.
 *
 * ## How it stays on the ground
 *
 * The drawn ground is sampled again every frame, on rows that slide with the
 * rider (`terrain.ts` §`roadCorridor`), so a height read once would leave a
 * piece a little above or below the ground as it moved. {@link standCover}
 * reads each piece's height and slope out of the frame's own mesh by where
 * the piece is in the ROUTE's frame (its distance and its offset), which is
 * a few lookups a piece and no search of the triangles; a piece is hidden
 * where the frame's ground at its place is not drawn, or is drawn somewhere
 * else (a pass moved at a turning point).
 *
 * ## By season
 *
 * {@link coverShown}: flowers from spring until autumn, fallen leaves only in
 * autumn, more dry grass as the year goes on, and out of snow only a few bent
 * stalks.
 *
 * Pure: no three, no DOM, no clock.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { LandClass, LandClassMask } from './land-class';
import type { TerrainMesh } from './landform';
import { RELIEF_CLEAR_METRES, TERRAIN_COLUMN_OFFSETS } from './landform';
import type { LinearColour } from './realistic-light';
import type { Nature } from './season';
import { sceneryAnchor } from './scenery-anchor';
import { slotHash, uniformFrom } from './seeded';
import { snowLyingAt } from './snow-patches';
import { drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';

/* ============================================================================
 * THE BUDGET
 * ========================================================================== */

/**
 * The most cards a frame draws: **460**. @see the header's "Why 460"
 */
export const GROUND_COVER_MAX = 460;

/** The triangles of one card: a quad. */
export const GROUND_COVER_CARD_TRIANGLES = 2;

/* ============================================================================
 * THE KINDS
 * ========================================================================== */

/**
 * What a candidate may become. The season decides the rest ({@link coverShown}).
 * A `fringe` is the grass over the road's own edge, which no land class's
 * shares give out: a length's first candidates are its fringe.
 */
export const COVER_FAMILIES = ['grass', 'weed', 'flower', 'leaf', 'stone', 'fringe'] as const;

/** One of {@link COVER_FAMILIES}. */
export type CoverFamily = (typeof COVER_FAMILIES)[number];

/**
 * How the grass about a piece is kept: `mown` beside the road and on a lawn,
 * where no tuft of grass stands at all; a `meadow` past that; and `rough`
 * where it is thickest and at the foot of whatever a mower goes round.
 */
export const COVER_FORMS = ['mown', 'meadow', 'rough'] as const;

/** One of {@link COVER_FORMS}. */
export type CoverForm = (typeof COVER_FORMS)[number];

/**
 * The atlas's tiles, in the order they lie in it from the bottom, the first
 * {@link COVER_WIDE_TILES} of them two cells wide ({@link coverCellOf}).
 * `process_ground_cover.py` §`LAYOUT` says which scanned plants stand in each.
 */
export const COVER_TILES = [
  'sward',
  'sward-seeding',
  'sward-dry',
  'fringe',
  'weeds',
  'clover',
  'flowers-white',
  'flowers-yellow',
  'flowers-violet',
  'leaves',
  'stalks',
  'stones',
  'grit',
] as const;

/** One of {@link COVER_TILES}. */
export type CoverTile = (typeof COVER_TILES)[number];

/** The tiles that lie on the ground; every other stands. */
export const LYING_TILES: ReadonlySet<CoverTile> = new Set(['leaves', 'stones', 'grit']);

/**
 * The tiles of GRASS, which the atlas holds grey about
 * {@link COVER_GRASS_MEAN} and the renderer colours ({@link coverTint}):
 * every other tile is its photograph's own colour. The stalks are not among
 * them: they are photographed standing in snow, white at the foot (#4865).
 */
export const GRASS_TILES: ReadonlySet<CoverTile> = new Set([
  'sward',
  'sward-seeding',
  'sward-dry',
  'fringe',
]);

/** The grass tiles that are dry whatever the season: their blades are the scan's dry colouring. */
const DRY_TILES: ReadonlySet<CoverTile> = new Set(['sward-dry']);

/**
 * What a grass tile's texels average, in linear light: **0.5**, which
 * `process_ground_cover.py` §`GREY_MEAN` makes them. A tuft tinted the
 * ground's colour over this is the ground's colour, with the photograph's own
 * light and dark blade by blade.
 */
export const COVER_GRASS_MEAN = 0.5;

/**
 * How much lighter than the route's ground colour a sward's own colour is:
 * **1.05**. The ground is that colour times a photograph and its tone
 * (`realistic-look.ts` §`grassTone`). It was 1.35 while the grass was single
 * tufts, which on that ground had to be lighter to be seen at all; a verge
 * full of it at 1.35 is a pale one.
 */
export const COVER_GRASS_LIFT = 1.05;

/** {@link COVER_GRASS_LIFT} for the fringe at the road's edge, thin and against bare soil: **1.35**. */
export const COVER_FRINGE_LIFT = 1.35;

/**
 * How large each tile is on the ground, in metres: a standing tile's width
 * and height, a lying one's two sides. **Near the size the plants in it were
 * scanned at**: `sources.ts` hands these to `process_ground_cover.py` as the
 * camera's frame, so a card drawn at its tile's size shows its plants at
 * theirs. The wild flowers' heads alone are larger than life, four to seven
 * centimetres across: at their own three they were two pixels each from the
 * saddle, and not seen (#4865). Only a sward's height is stretched from there,
 * up to twice, as grass grows.
 *
 * ⚠️ **No tile a piece may wear is wider than the first of its list**
 * ({@link coverTilesOf}, held by `ground-cover.test.ts`), so the ground a
 * piece is kept clear of is at least the ground its card covers whatever the
 * season makes of it.
 */
export const COVER_TILE_METRES: Readonly<Record<CoverTile, readonly [number, number]>> = {
  sward: [3.2, 0.36],
  'sward-seeding': [3.2, 0.36],
  'sward-dry': [3.2, 0.36],
  fringe: [0.9, 0.18],
  weeds: [0.6, 0.2],
  clover: [0.6, 0.2],
  'flowers-white': [1.8, 0.42],
  'flowers-yellow': [1.8, 0.42],
  'flowers-violet': [1.8, 0.42],
  leaves: [0.7, 0.7],
  stalks: [0.8, 0.36],
  stones: [0.5, 0.5],
  grit: [0.5, 0.5],
};

/**
 * The tiles a piece of `family`, its grass kept as `form`, may be drawn with:
 * which of them, the season says ({@link coverShown}). Dry grass and the
 * stalks that stand through snow are both forms' of grass; every other tile
 * is in exactly one of these lists, and mown grass has none: it is the
 * ground's.
 */
export function coverTilesOf(family: CoverFamily, form: CoverForm): readonly CoverTile[] {
  if (family === 'fringe') return ['fringe'];
  if (family === 'weed') return ['weeds', 'clover'];
  if (family === 'flower') return ['flowers-white', 'flowers-yellow', 'flowers-violet'];
  if (family === 'leaf') return ['leaves'];
  if (family === 'stone') return ['stones', 'grit'];
  if (form === 'mown') return [];
  return form === 'meadow'
    ? ['sward', 'sward-dry', 'stalks']
    : ['sward-seeding', 'sward-dry', 'stalks'];
}

/**
 * How many of {@link COVER_TILES}, the first of them, are two cells of the
 * atlas wide: the **3** swards.
 */
export const COVER_WIDE_TILES = 3;

/** The atlas's cell the tile at `tile` of {@link COVER_TILES} begins at, counted along its rows from the bottom. */
export function coverCellOf(tile: number): number {
  return tile + Math.min(tile, COVER_WIDE_TILES);
}

/**
 * How a land class's SMALL candidates divide between the families — grass at
 * the foot of a fence or a post, weed, flower, leaf, stone, in
 * {@link COVER_FAMILIES}' order — and how many of its candidates of every
 * sort it keeps at all: this project's own numbers, for the owner's pictures
 * to settle. No share is the flowers': they come with the sward they stand in
 * ({@link swardCandidate}), and there is none on a lawn.
 *
 * - Open country (farmland, unmapped and unclassed ground): a sward, and some
 *   of everything.
 * - A wood: a sward too, and most of the leaves.
 * - A park: a lawn ({@link COVER_LAWNS}).
 * - Built-up land: **0.4** of the pieces, the maintainer's "fewer pieces in a
 *   street of houses than in open country", and a lawn.
 * - Bare ground: stones only, and none on ice, sand or paving
 *   ({@link BARE_WITHOUT_STONES}).
 * - Water: nothing.
 */
export const COVER_MIX: Readonly<
  Record<LandClass, { readonly keep: number; readonly shares: readonly number[] }>
> = {
  unknown: { keep: 1, shares: [0.3, 0.25, 0, 0.3, 0.15] },
  other: { keep: 1, shares: [0.3, 0.25, 0, 0.3, 0.15] },
  farmland: { keep: 1, shares: [0.35, 0.3, 0, 0.2, 0.15] },
  wood: { keep: 1, shares: [0.1, 0.15, 0, 0.65, 0.1] },
  park: { keep: 0.8, shares: [0.5, 0.28, 0, 0.17, 0.05] },
  'built-up': { keep: 0.4, shares: [0.52, 0.18, 0, 0.22, 0.08] },
  bare: { keep: 0.5, shares: [0, 0, 0, 0, 1] },
  water: { keep: 0, shares: [1, 0, 0, 0, 0] },
};

/**
 * The classes whose grass is a LAWN: mown everywhere, and rough only at the
 * foot of a fence, a hedge, a wall or a post.
 */
export const COVER_LAWNS: ReadonlySet<LandClass> = new Set(['park', 'built-up']);

/** The bare surfaces no stone lies on: a rink, a beach and a paved yard. */
export const BARE_WITHOUT_STONES: ReadonlySet<string> = new Set(['ice', 'sand', 'paved']);

/* ============================================================================
 * WHERE
 * ========================================================================== */

/** The road's half-width, from which a piece's place beside it is measured. */
const ROAD_EDGE_METRES = ROAD_WIDTH_METRES / 2;

/** How long each piece of road planned at once is, in metres: **4**. */
export const COVER_CHUNK_METRES = 4;

/**
 * How many candidates a chunk has, both sides together: **86** — its fringe
 * ({@link COVER_CHUNK_FRINGE}), the feet of its hedges
 * ({@link COVER_CHUNK_FEET}), its sward ({@link COVER_CHUNK_SWARD}) and
 * twenty small things. As many as open country can list, thinned to patches
 * ({@link coverPatch}), without one being left out (`ground-cover.test.ts`
 * holds what it lists of the 460).
 */
export const COVER_CHUNK_CANDIDATES = 86;

/** How many of a chunk's candidates are the fringe at the road's edge: **8**, one a metre a side. */
export const COVER_CHUNK_FRINGE = 8;

/**
 * Where a chunk looks for a hedge or a wall to stand grass at the foot of, a
 * side, in metres from the centreline: three looks at the verge's own row
 * (`settlements.ts` §`FIELD_EDGE_LATERAL_METRES`), which runs along the road,
 * and one every two metres or so past it, for the rows between two
 * fields, which run away from it. @see footCandidate
 */
export const COVER_FOOT_LOOKS: readonly number[] = [5.6, 5.6, 5.6, 7.5, 10, 13.3, 15, 16.7];

/** How far from a look a hedge or a wall is found, in metres: **2.4**. @see COVER_FOOT_LOOKS */
export const COVER_FOOT_LOOK_REACH_METRES = 2.4;

/**
 * How thick a thing must be for grass to be stood ALONG its foot, from its
 * middle line to its face in metres: **0.2**. A hedge and a wall are; under a
 * fence's rails the sward runs through.
 */
export const COVER_FOOT_THICK_METRES = 0.2;

/** How many of a chunk's candidates stand along the foot of a hedge or a wall, both sides together. */
export const COVER_CHUNK_FEET = 2 * COVER_FOOT_LOOKS.length;

/** How many of a chunk's candidates are its SWARD, both sides together: **42**. @see swardCandidate */
export const COVER_CHUNK_SWARD = 42;

/**
 * How far from the road's edge a sward's middle stands, in metres: from
 * **1.6** to **16**, which is ten to thirteen metres past a roadside fence;
 * and how strongly they gather at the near side: the power **1.7**, so half
 * of them are inside six metres.
 */
export const COVER_SWARD_BAND_METRES: readonly [number, number] = [1.6, 16];
export const COVER_SWARD_GATHER = 1.7;

/**
 * How near the road's edge a sward's own end comes, in metres: **0.7**. One
 * whose middle is nearer than half its width is made narrower, and shorter
 * with it, so the grass rises from the mown edge and does not begin as a step.
 */
export const COVER_SWARD_EDGE_METRES = 0.7;

/**
 * Where the drawn ground bends across a sward's band, in metres from the
 * centreline: the columns of the ground from {@link RELIEF_CLEAR_METRES} out,
 * where the level strip beside the road ends and a hillside begins.
 *
 * ⚠️ **No sward's card stands across one.** A card's foot is one straight
 * line, by the slope under its middle ({@link standCover}); three metres wide
 * and across the fold, an end of it hung up to 0.3 m over a slope that falls.
 * @see besideFold
 */
export const COVER_GROUND_FOLDS: readonly number[] = TERRAIN_COLUMN_OFFSETS.filter(
  (offset) =>
    offset >= RELIEF_CLEAR_METRES && offset < ROAD_EDGE_METRES + COVER_SWARD_BAND_METRES[1],
);

/** {@link COVER_FACING_SPREAD} for a sward, in radians: **0.55**. A wide card turned further is seen along its length. */
export const COVER_SWARD_SPREAD = 0.55;

/**
 * How much of a wood's sward stands: **0.6**. Grass is thin under trees, and
 * the rest of its candidates are small things, most of them leaves.
 */
export const COVER_WOOD_SWARD = 0.6;

/** The least of a thin patch's sward that is kept: **0.45**. */
export const COVER_SWARD_KEEP = 0.45;

/** How much the patch's thickness adds to a sward's height: nought to **0.9** of its tile's. */
/** How tall a sward stands where the patches are thinnest, of what it would be: **0.75**. A patch comes down as it thins (#4876). */
const COVER_SWARD_THIN = 0.75;
export const COVER_SWARD_RISE = 0.9;

/** How much shorter the sward is at the far side of its band: **0.3**, grazed ground beyond the fence. */
export const COVER_SWARD_FAR_SHORTER = 0.3;

/**
 * The wild flowers: they stand in a few patches of the open verge, where
 * {@link coverBloom} is over **0.76** and no further than **7** metres from
 * the road's edge; the sward they stand in is no taller than **0.34** m and
 * their own card is **0.42** m, **0.12** m BEFORE it. Their tiles are heads
 * and nothing else, at every height, so the grass behind is their stems and
 * a patch is as many heads as were photographed (#4865: it stood behind, and
 * all the rider saw of it was the few tallest).
 */
export const COVER_BLOOM_FROM = 0.76;
export const COVER_BLOOM_BAND_METRES = 7;
export const COVER_BLOOM_SWARD_METRES = 0.34;
export const COVER_BLOOM_HEIGHT_METRES = 0.42;
export const COVER_BLOOM_BEFORE_METRES = 0.12;

/** How far off flowers go, as a share of their grass's reach: **0.8**, so none is left with its grass gone. */
export const COVER_BLOOM_REACH_SHARE = 0.8;

/** How long a stretch of one side of the road one kind of wild flower keeps to, in metres: **28**. */
export const COVER_BLOOM_STRETCH_METRES = 28;

/**
 * How far from the road's edge the middle of a SMALL piece stands, in metres:
 * from **0.35** to **8** ({@link coverOffset}); a sward's is
 * {@link COVER_SWARD_BAND_METRES}.
 */
export const COVER_BAND_METRES: readonly [number, number] = [0.35, 8];

/**
 * Where the mown strip beside the road ends and where the outer verge does,
 * in metres from the road's edge: **1.2** and **3.5**. @see coverOffset
 */
export const COVER_MOWN_METRES = 1.2;
export const COVER_OUTER_VERGE_METRES = 3.5;

/**
 * The share of a chunk's candidates that fall in the mown strip, and in it
 * and the outer verge together: **0.1** and **0.8**. So seven in ten stand
 * on the outer verge, the two metres a rider's eye rests on, where they are
 * near enough to one another to run together; a few in the short grass
 * beside the road, and a fifth on the ground beyond.
 */
export const COVER_BAND_SHARES: readonly [number, number] = [0.1, 0.8];

/**
 * Inside this far of the road's edge, in metres, no leaf lies and nothing
 * flowers: **0.9**, the verge of earth and gravel (`ground-blend.ts`
 * §`VERGE_BLEND_METRES`), which falls away from the road (`landform.ts`
 * §`VERGE_DROP_METRES`). What is there is short grass, and grit.
 */
export const COVER_VERGE_METRES = 0.9;

/** How much clear ground a piece keeps between its own edge and any surface, in metres. */
export const COVER_CLEAR_METRES = 0.05;

/**
 * How near the carriageway's edge a card's own edge is placed at the
 * nearest, in metres: **0.1**, a little more than {@link COVER_CLEAR_METRES},
 * so a card moved out to fit is kept by {@link coverChunk} on a bend too,
 * where the road is measured to its chords.
 */
export const COVER_EDGE_FIT_METRES = 0.1;

/**
 * How far a piece may read nearer some other stretch of road than its own,
 * in metres, before it is taken to stand beside that one instead: **0.3**.
 * `road-grid.ts` §`distanceToDrawnRoad` measures to two-metre chords, which
 * read a few centimetres near on the inside of a bend.
 */
export const COVER_OWN_ROAD_SLACK_METRES = 0.3;

/**
 * The least and the most road between the rider and a piece at which it is
 * still drawn, in metres: **8** and **30**. @see coverReach
 */
export const COVER_REACH_METRES: readonly [number, number] = [8, 30];

/** The share of its reach inside which a piece is whole: **0.3**, so it is most of its reach coming. */
export const COVER_FADE_FROM = 0.3;

/**
 * How many metres ahead a metre behind the rider counts as, past
 * {@link COVER_BEHIND_FREE_METRES}: **12**, so nearly none of the frame's
 * cards are spent behind the camera.
 */
export const COVER_BEHIND_STRETCH = 12;

/**
 * How far behind the rider the ground is still drawn as if beside them, in
 * metres: **2**. The camera is 4.5 m back (`camera.ts`
 * §`CAMERA_BEHIND_METRES`) and sees the verge from about a metre behind the
 * rider on: counted from the rider themselves, every piece was already going
 * at the bottom corners of the picture, which is the ground nearest the eye.
 */
export const COVER_BEHIND_FREE_METRES = 2;

/**
 * {@link COVER_REACH_METRES} for a SWARD and what stands in it, in metres:
 * from **10** to **30**. The shortest is longer than a stone's: grass with height is seen further.
 */
export const COVER_SWARD_REACH_METRES: readonly [number, number] = [10, 30];

/**
 * How far either way a standing card is turned from square to the road, in
 * radians: **0.7**, forty degrees.
 *
 * ⚠️ **Square to the road, and not to the camera.** A card turned to face the
 * camera swivels as the rider passes it, which is the crawling #4642's scope
 * rules out; a card turned any way at all is seen edge-on a third of the
 * time, a line and not a tuft. The rider looks along the road, so a card
 * across it faces them near enough. Its foot and this turn never move; its
 * top does, a little, with the eye's height over it ({@link coverTilt}).
 */
export const COVER_FACING_SPREAD = 0.7;

/**
 * How far a standing card's top is set forward or back of its foot, as a
 * share of its height, at the most: **0.3**. Blades lean, and a row of cards
 * all bolt upright reads as a row of cards.
 */
export const COVER_LEAN = 0.3;

/**
 * How far a standing card's top is tilted AWAY from the eye, as a share of
 * its height, where the eye looks straight down on it: **0.7**, and in
 * proportion to the sine of how steeply it looks down anywhere else
 * ({@link coverTilt}). A card that stands upright is seen edge-on from
 * above, a dark line on the grass, and the rider's eye is above the verge
 * beside them; tilted back, its face is toward the eye. Far down the road
 * the eye looks along the ground and the tilt is nothing.
 */
export const COVER_TILT = 0.7;

/**
 * How far past the edge of the carriageway, or of a path, a fringe's tips
 * reach, in metres: from **-0.04**, short of the line, to **0.06** over it.
 * So the grass is over the line here and stands back from it there, and what
 * is over it is its tips: its roots are on the verge
 * ({@link COVER_FRINGE_ROOT_METRES}).
 */
export const COVER_FRINGE_OVERHANG_METRES: readonly [number, number] = [-0.04, 0.06];

/**
 * How far from the line a fringe's roots are, on the grass, in metres:
 * **0.05**. It STANDS there and leans the surface's way by as much as puts
 * its tips where {@link COVER_FRINGE_OVERHANG_METRES} has them
 * ({@link fringeReach}).
 */
export const COVER_FRINGE_ROOT_METRES = 0.05;

/** The share of a chunk's fringe candidates kept where the patches are thickest: **0.75**. */
export const COVER_FRINGE_KEEP = 0.75;

/**
 * How much further over a line than {@link COVER_FRINGE_OVERHANG_METRES}'
 * second a fringe's tips may be at its ends, in metres: **0.01**. A fringe is
 * a straight card, and on the inside of a bend the line curves in under its
 * ends; one that would be further over than this is not stood there.
 */
export const COVER_FRINGE_BEND_METRES = 0.01;

/**
 * How much clear ground a fringe's roots keep from every surface, in metres:
 * **0.01** ({@link fringeLines}). A fringe whose roots are on a drive's
 * mouth, a side road, a path or a pavement is not stood there.
 */
export const COVER_FRINGE_CLEAR_METRES = 0.01;

/**
 * How near a mapped path's edge, on either side of it, a candidate is made
 * the path's fringe, in metres: **0.5**. @see CoverGround.path
 */
export const COVER_PATH_PULL_METRES = 0.5;

/**
 * How near a fence, a hedge, a wall or a post a candidate may be moved to
 * its foot, in metres: **1.1**; and the share of the candidates that near
 * that are: **0.5**, so the ground beside a fence is not swept bare to dress
 * its foot. @see CoverGround.boundary
 */
export const COVER_BOUNDARY_PULL_METRES = 1.1;
export const COVER_BOUNDARY_PULL_SHARE = 0.5;

/**
 * How far from the FACE of a fence, a hedge or a wall, or of a post, a piece
 * moved to its foot then stands, on one side or the other, in metres: from
 * **0.04** to **0.35**. None is inside the thing it grows against.
 */
export const COVER_BOUNDARY_FOOT_METRES: readonly [number, number] = [0.04, 0.35];

/**
 * How large a patch of thick or thin grass is, along the road and across it,
 * in metres: **5** and **3**. @see coverPatch
 */
export const COVER_PATCH_METRES: readonly [number, number] = [5, 3];

/**
 * The patch values between which the grass goes from none to all of it, and
 * above which it is rough: **0.22** to **0.62**, and **0.5**. A fifth of the
 * ground carries less than half of it ({@link COVER_SWARD_KEEP}), so the rest can
 * be thick.
 */
export const COVER_PATCH_THIN: readonly [number, number] = [0.22, 0.62];
export const COVER_PATCH_ROUGH = 0.5;

/**
 * The share of the worn verge's candidates that are the road's grit:
 * **0.6**, whatever the land's own share of stones. The rest are nothing: the
 * verge is earth and gravel, which the ground's own picture draws.
 */
export const COVER_VERGE_GRIT_SHARE = 0.6;

/** The least of the mown strip's grass a thin patch keeps: **0.45**, so the road's edge is never bare. */
export const COVER_MOWN_KEEP = 0.45;

/** How far below the ground a standing piece's foot is set, in metres, so no gap shows under it. */
export const COVER_SINK_METRES = 0.03;

/** How far above the ground a lying piece is laid, in metres, so the two do not fight for depth. */
export const COVER_LIFT_METRES = 0.02;

/**
 * How far the frame's ground at a piece's place may be drawn from where the
 * piece was planned, in metres, before the piece begins to go and is gone:
 * **0.25** and **0.6**. A pass moved at a turning point is metres away.
 */
export const COVER_MISPLACED_METRES: readonly [number, number] = [0.25, 0.6];

/** A piece of ground cover, where the map puts it. */
export interface CoverPiece {
  /** Its odometer reading: where along the road it is, not wrapped. */
  readonly along: number;
  /** Its signed offset from the centreline, in metres; positive on the road's normal side. */
  readonly lateral: number;
  /** Where that is in the corridor's frame. */
  readonly x: number;
  readonly z: number;
  /** The road's direction there, a unit vector. */
  readonly tangentX: number;
  readonly tangentZ: number;
  readonly family: CoverFamily;
  /** How the grass about it is kept: which grass it is, and for a stone whether it is grit. */
  readonly form: CoverForm;
  /**
   * Which way it is turned, in radians: the card's width runs along
   * `(cos yaw, sin yaw)` on the ground's `x` and `z`. @see COVER_FACING_SPREAD
   */
  readonly yaw: number;
  /** A standing piece's width, or a lying one's side, in metres: its tile's, by its own scale. */
  readonly width: number;
  /** A standing piece's height in metres; nought for one that lies. */
  readonly height: number;
  /** A lying piece's other side, across its width, in metres; nought for one that stands. */
  readonly depth: number;
  /**
   * How far its top is set off its foot, as a share of its height, along
   * `(-sin yaw, cos yaw)`: nought for a lying piece, {@link COVER_LEAN} at
   * the most for a tuft, and for a fringe as much as puts its tips over the
   * line ({@link fringeReach}).
   */
  readonly lean: number;
  /** How much road from the rider it is still drawn at. @see coverReach */
  readonly reach: number;
  /** A number in [0, 1) of its own, for the season's share and its tint. */
  readonly roll: number;
  /** For a flower, which kind its stretch of road grows, in [0, 1). @see COVER_BLOOM_STRETCH_METRES */
  readonly bloom?: number;
  /** #4876: on a path's fringe alone, not the road's: it is drawn as near the eye as the path is ({@link coverPull}). */
  readonly path?: boolean;
}

/** A length of road's pieces. */
export interface CoverChunk {
  /**
   * Which length of the RIDE's road: {@link coverChunkAt} of any distance in
   * it. On a route that is `floor(along / COVER_CHUNK_METRES)`; on an
   * open-world view `along` is the view's own and the road trimmed behind it
   * is added first.
   */
  readonly index: number;
  readonly pieces: readonly CoverPiece[];
}

/** A point at the foot of something a mower goes round. @see CoverGround.boundary */
export interface CoverBoundaryFoot {
  readonly x: number;
  readonly z: number;
  /** The level direction across it, a unit vector. */
  readonly acrossX: number;
  readonly acrossZ: number;
  /** How far its face is from `(x, z)`, in metres: half its thickness. */
  readonly half: number;
}

/** What a candidate is asked before it is kept. @see coverChunk */
export interface CoverGround {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  /**
   * How close `(x, z)` comes to the centreline of any stretch of the drawn
   * road, exact under `reach` (`road-grid.ts` §`distanceToDrawnRoad`).
   */
  road(x: number, z: number, reach: number): number;
  /**
   * Whether a piece `radius` wide about `(x, z)` stands clear of everything
   * else that is walked, driven on, built or wet: the footways, the
   * pavements and door paths, the side roads and drives, the buildings, a
   * village's ground and the water. `along` and `lateral` are the piece's
   * place in the route's frame, for the water beside the road.
   */
  clear(x: number, z: number, radius: number, along: number, lateral: number): boolean;
  /**
   * The nearest point to `(x, z)` on the middle line of the fence, the hedge
   * or the wall, or at the post, whose FACE is nearest and within `reach`,
   * of those this frame carries; the level direction across it there (a
   * unit vector; for a post, any); and how far its face is from that line:
   * where rough grass grows because no mower reaches. Absent, nothing is
   * moved anywhere.
   */
  boundary?(x: number, z: number, reach: number): CoverBoundaryFoot | undefined;
  /**
   * How far `(x, z)` is from the edge of the nearest mapped path's surface,
   * in metres, less than nought on one; `Infinity` where none is within
   * `reach` (`footway-surfaces.ts` §`FootwayGround.distance`). A candidate
   * near an edge becomes the path's fringe. Absent, no path has one.
   */
  path?(x: number, z: number, reach: number): number;
}

/** The streams {@link coverCandidates} draws a candidate's numbers from. */
const STREAM = {
  along: 0,
  side: 1,
  offset: 2,
  family: 3,
  yaw: 4,
  size: 5,
  reach: 6,
  roll: 7,
  keep: 8,
  lean: 9,
  foot: 10,
  pull: 11,
  wood: 12,
} as const;

/** Where on the route a reading is: wrapped on a loop, and itself on a road that is not one. */
function wrapped(profile: RouteProfile, along: number): number {
  const lap: number = profile.totalDistance;
  if (!profile.loop || !(lap > 0)) return along;
  return ((along % lap) + lap) % lap;
}

/**
 * How far from the road's edge a candidate's middle stands, from a number
 * `u` in [0, 1): {@link COVER_BAND_SHARES}' first share of them evenly across
 * the mown strip, its second across the outer verge, and the rest beyond,
 * thinning towards the band's far side.
 */
export function coverOffset(u: number): number {
  const [from, to] = COVER_BAND_METRES;
  const [mown, verge] = COVER_BAND_SHARES;
  if (u < mown) return from + (COVER_MOWN_METRES - from) * (u / mown);
  if (u < verge) {
    return (
      COVER_MOWN_METRES +
      (COVER_OUTER_VERGE_METRES - COVER_MOWN_METRES) * ((u - mown) / (verge - mown))
    );
  }
  const t = (u - verge) / (1 - verge);
  return COVER_OUTER_VERGE_METRES + (to - COVER_OUTER_VERGE_METRES) * t * t;
}

/**
 * How thick the grass is at a place, 0 to 1: a smooth noise of the ride's
 * seed over {@link COVER_PATCH_METRES} cells, `along` the RIDE's road and
 * `lateral` across it. The same at a place on every frame and every ride.
 */
export function coverPatch(seed: number, along: number, lateral: number): number {
  const u = along / COVER_PATCH_METRES[0];
  const v = lateral / COVER_PATCH_METRES[1];
  const cellU = Math.floor(u);
  const cellV = Math.floor(v);
  const fu = u - cellU;
  const fv = v - cellV;
  const su = fu * fu * (3 - 2 * fu);
  const sv = fv * fv * (3 - 2 * fv);
  const at = (du: number, dv: number): number =>
    uniformFrom(slotHash(seed ^ COVER_PATCH_SEED, cellU + du, cellV + dv), 0);
  const near = at(0, 0) * (1 - su) + at(1, 0) * su;
  const far = at(0, 1) * (1 - su) + at(1, 1) * su;
  return near * (1 - sv) + far * sv;
}

/** The share of a place's grass a patch value keeps. @see COVER_PATCH_THIN */
function patchKeep(patch: number): number {
  const [none, all] = COVER_PATCH_THIN;
  return Math.min(1, Math.max(0, (patch - none) / (all - none)));
}

/**
 * How much road from the rider a piece is drawn at, from a number `u` in
 * [0, 1): {@link COVER_REACH_METRES}' least and, by the square of `u`, up to
 * its most. So every piece is drawn inside eight metres and one in four past
 * nineteen, and the detail thins with distance without an edge.
 */
export function coverReach(
  u: number,
  [least, most]: readonly [number, number] = COVER_REACH_METRES,
): number {
  return least + (most - least) * u * u;
}

/**
 * How far the rider is from a piece `ahead` metres of road in front of them
 * (behind, where it is under 0), as the fade counts it.
 * @see COVER_BEHIND_STRETCH
 *
 * @test-facing a step of {@link coverShare}, the shader's arithmetic written again; the product runs the GLSL
 */
export function coverDistance(ahead: number): number {
  return Math.max(0, ahead, (-ahead - COVER_BEHIND_FREE_METRES) * COVER_BEHIND_STRETCH);
}

/**
 * How much of a piece of reach `reach` is drawn with `ahead` metres of road to
 * it, 0 to 1: whole to {@link COVER_FADE_FROM} of its reach and nothing at
 * its reach.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHARE_GLSL} to it, and the suites that ask how much of a piece is drawn read it; the product runs the GLSL
 */
export function coverShare(ahead: number, reach: number): number {
  const distance = coverDistance(ahead);
  const from = reach * COVER_FADE_FROM;
  const t = Math.min(1, Math.max(0, (distance - from) / (reach - from)));
  return 1 - t * t * (3 - 2 * t);
}

/** A number as a GLSL float literal. */
function glsl(value: number): string {
  return Number.isInteger(value) ? `${String(value)}.0` : String(value);
}

/**
 * {@link coverShare} in GLSL: `float oylCoverShare( float ahead, float reach )`.
 * `max( ahead, -ahead * stretch )` is {@link coverDistance}: the second is
 * the larger exactly where `ahead` is under 0.
 */
export const COVER_SHARE_GLSL = `float oylCoverShare( float ahead, float reach ) {
	float along = max( 0.0, max( ahead, ( -ahead - ${glsl(COVER_BEHIND_FREE_METRES)} ) * ${glsl(COVER_BEHIND_STRETCH)} ) );
	return 1.0 - smoothstep( reach * ${glsl(COVER_FADE_FROM)}, reach, along );
}`;

/** A point. */
type Point = readonly [number, number, number];

/**
 * Where a standing card's top is tilted to, as a level offset (its `y` is
 * nought) for each metre of its height: away from `eye`, by {@link COVER_TILT} of the sine of how
 * steeply `eye` looks down on its `foot`. Nothing where the eye is at or
 * under the foot's height.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_CARD_GLSL} to it; the product runs the GLSL
 */
export function coverTilt(eye: Point, foot: Point): Point {
  const dx = foot[0] - eye[0];
  const dz = foot[2] - eye[2];
  const span = Math.hypot(dx, dz);
  const above = Math.max(0, eye[1] - foot[1]);
  const far = Math.hypot(span, above);
  // Straight above its foot the eye has no "away": the floor keeps that a nought and not a 0 / 0.
  const tilt = (COVER_TILT * above) / Math.max(1e-4, span * far);
  return [dx * tilt, 0, dz * tilt];
}

/**
 * Where one corner of a STANDING card is: `corner` is the quad's own corner
 * (across from -0.5 to 0.5, up from 0 to 1), `foot` the piece's place on the
 * ground, `shape` its width, height and yaw, `ground` the ground's slope
 * along `x` and `z` there and the card's size (0 to 1), and `top` how far its
 * top is set off its foot along `x` and `z` for each metre of its height (its
 * `y` is not read): its own lean along `(-sin yaw, cos yaw)` and its tilt
 * from the eye ({@link coverTilt}), added.
 *
 * The card's foot follows the slope across its width, so neither end stands
 * out of a bank or in it; it is sunk {@link COVER_SINK_METRES}; and at size 0
 * every corner is the foot, so the card is nothing at all.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_CARD_GLSL} to it and the belt's suite reads each card's corners against the ground; the product runs the GLSL
 */
export function coverStandingCorner(
  corner: Point,
  foot: Point,
  shape: Point,
  ground: Point,
  top: Point = [0, 0, 0],
): Point {
  const [width, height, yaw] = shape;
  const [slopeX, slopeZ, size] = ground;
  const acrossX = Math.cos(yaw);
  const acrossZ = Math.sin(yaw);
  const side = corner[0] * width * size;
  const up = corner[1] * height * size;
  const rise =
    side * (acrossX * slopeX + acrossZ * slopeZ) + (corner[1] * height - COVER_SINK_METRES) * size;
  return [
    foot[0] + acrossX * side + top[0] * up,
    foot[1] + rise,
    foot[2] + acrossZ * side + top[2] * up,
  ];
}

/**
 * Where one corner of a LYING card is, the arguments {@link coverStandingCorner}'s
 * but that `shape`'s second number is its other side, NEGATED (which is how
 * the belt's attribute tells a lying card from a standing one): flat on the
 * ground's own slope about its middle, {@link COVER_LIFT_METRES} above it,
 * its width along `(cos yaw, sin yaw)` and its other side along
 * `(-sin yaw, cos yaw)`.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_CARD_GLSL} to it; the product runs the GLSL
 */
export function coverLyingCorner(corner: Point, foot: Point, shape: Point, ground: Point): Point {
  const [width, depth, yaw] = shape;
  const [slopeX, slopeZ, size] = ground;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const across = corner[0] * width * size;
  const forward = (corner[1] - 0.5) * -depth * size;
  const laidX = cos * across - sin * forward;
  const laidZ = sin * across + cos * forward;
  return [
    foot[0] + laidX,
    foot[1] + laidX * slopeX + laidZ * slopeZ + COVER_LIFT_METRES * size,
    foot[2] + laidZ,
  ];
}

/**
 * {@link coverStandingCorner} and {@link coverLyingCorner} in GLSL:
 * `vec3 oylCoverTilt( vec3 eye, vec3 foot )`,
 * `vec3 oylCoverStanding( vec3 corner, vec3 foot, vec3 shape, vec3 ground, vec3 top )`
 * and `vec3 oylCoverLying( vec3 corner, vec3 foot, vec3 shape, vec3 ground )`.
 *
 * Written in the subset `glsl-testing.ts` evaluates (floats and `vec3`s, no
 * branch), which is why a level offset is a `vec3` with a nought in it.
 */
export const COVER_CARD_GLSL = `vec3 oylCoverTilt( vec3 eye, vec3 foot ) {
	vec3 level = vec3( foot.x - eye.x, 0.0, foot.z - eye.z );
	float span = sqrt( dot( level, level ) );
	float above = max( 0.0, eye.y - foot.y );
	float far = sqrt( span * span + above * above );
	return level * ( ${glsl(COVER_TILT)} * above / max( 0.0001, span * far ) );
}
vec3 oylCoverStanding( vec3 corner, vec3 foot, vec3 shape, vec3 ground, vec3 top ) {
	vec3 across = vec3( cos( shape.z ), 0.0, sin( shape.z ) );
	float side = corner.x * shape.x * ground.z;
	float up = corner.y * shape.y * ground.z;
	float rise = side * dot( across, vec3( ground.x, 0.0, ground.y ) ) + ( corner.y * shape.y - ${glsl(COVER_SINK_METRES)} ) * ground.z;
	return foot + across * side + vec3( top.x * up, rise, top.z * up );
}
vec3 oylCoverLying( vec3 corner, vec3 foot, vec3 shape, vec3 ground ) {
	vec3 across = vec3( cos( shape.z ), 0.0, sin( shape.z ) );
	vec3 forward = vec3( -sin( shape.z ), 0.0, cos( shape.z ) );
	vec3 laid = ( across * corner.x * shape.x - forward * ( corner.y - 0.5 ) * shape.y ) * ground.z;
	float rise = dot( laid, vec3( ground.x, 0.0, ground.y ) ) + ${glsl(COVER_LIFT_METRES)} * ground.z;
	return foot + laid + vec3( 0.0, rise, 0.0 );
}`;

/**
 * What a standing card's colour is multiplied by at its foot and at its top:
 * **0.7** and **1.12**. Grass is dark where its blades meet the ground and
 * shade one another, and light at its tips; a card lit the same from foot to
 * top stands ON the ground, and one dark at its foot stands IN it.
 */
export const COVER_ROOT_SHADE: readonly [number, number] = [0.7, 1.12];

/**
 * What a standing card's colour is multiplied by `up` of the way from its
 * foot (0) to its top (1): from {@link COVER_ROOT_SHADE}'s first to its
 * second, all of the way by 0.7 of its height.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHADE_GLSL} to it; the product runs the GLSL
 */
export function coverRootShade(up: number): number {
  const t = Math.min(1, Math.max(0, up / 0.7));
  const [foot, top] = COVER_ROOT_SHADE;
  return foot + (top - foot) * t * t * (3 - 2 * t);
}

/**
 * How much a card's alpha is raised for each mip level its tile is read at:
 * **0.6** of itself. A blade of grass is a texel or two wide; averaged into
 * the smaller levels its alpha falls under the cut-out's threshold and the
 * tuft is gone at ten metres. Raised by the level, as much of the tile is
 * kept far off as near.
 */
export const COVER_FAR_ALPHA = 0.6;

/**
 * A texel's alpha as the cut-out tests it, read at mip level `level`.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHADE_GLSL} to it; the product runs the GLSL
 */
export function coverFarAlpha(alpha: number, level: number): number {
  return Math.min(1, alpha * (1 + COVER_FAR_ALPHA * Math.max(0, level)));
}

/**
 * Where up a standing card its foot begins to show, the share of its height
 * over which the darkest of its picture comes in, and how light a texel
 * (linear) is all there from the first: **0.02**, **0.2** and a third. (It
 * was 0.05 and 0.6 before a sward was photographed from above: its foot is
 * ragged in the picture already, and what 0.6 took was the grass.)
 *
 * ⚠️ **A tuft must grow out of the ground, not end at it** (the owner's
 * tablet, 2026-12-24: "some tufts end in a hard straight line at the
 * ground"). A photographed tuft is densest at its foot, and a card cut by the
 * ground there is cut along a straight line. So the foot is thinned by the
 * picture's own light and dark: its light blades run down into the ground,
 * and the dark thatch between them is left out for a few centimetres above
 * it, where the ground shows through instead. The line the ground cuts is
 * then as ragged as the blades are.
 */
export const COVER_FOOT: readonly [number, number] = [0.02, 0.2];
export const COVER_FOOT_LIGHT = 3;

/**
 * What a standing card's alpha is multiplied by `up` of the way from its foot
 * to its top, where its picture's texel is `light` (linear, 0 to 1).
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHADE_GLSL} to it; the product runs the GLSL
 */
export function coverFootAlpha(up: number, light: number): number {
  const dark = 1 - Math.min(1, light * COVER_FOOT_LIGHT);
  const span = Math.max(0.001, COVER_FOOT[1] * dark);
  return Math.min(1, Math.max(0, (up - COVER_FOOT[0]) / span));
}

/**
 * Over what share of a SWARD's half width its grass thins out at each end,
 * and how tall what is left stands at the very end, as a share of the card:
 * **0.7** and **0.3** — #4876.
 *
 * ⚠️ **A patch of taller grass thins out; it does not stop.** A sward is a
 * card three metres wide and its picture is as tall at the ends as in the
 * middle, so a patch ended where its last card did, in an upright edge half a
 * metre high beside mown grass. Lowered alone, it was a mound with a mown
 * slope: so it is thinned as well, and by the picture's own light and dark,
 * as its foot is ({@link COVER_FOOT}). The dark between the blades goes first
 * and the last things standing at a patch's end are single light blades.
 */
export const COVER_END: readonly [number, number] = [0.7, 0.3];
/** What a texel's light is multiplied by for {@link COVER_END}: **1.8**, so the grass's mid greens count as dark too. */
export const COVER_END_LIGHT = 1.8;

/**
 * What a sward's alpha is multiplied by `up` of the way up it, `across` of
 * the way from its middle (0) to either end (1, or -1), where its picture's
 * texel is `light`.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHADE_GLSL} to it; the product runs the GLSL
 */
export function coverEndAlpha(up: number, across: number, light: number): number {
  const t = Math.min(1, Math.max(0, (1 - Math.abs(across)) / COVER_END[0]));
  const dark = 1 - Math.min(1, light * COVER_END_LIGHT);
  const tall = COVER_END[1] + (1 - COVER_END[1]) * t * (2 - t);
  const kept = 1.5 * t - dark - Math.max(0, up - tall + 0.4 * (1 - t)) * 2;
  return Math.min(1, Math.max(0, kept * 6));
}

/** How many blades wide a card's tile is, and how many of their lengths tall, as {@link coverDissolve} takes it. */
export const COVER_BLADES: readonly [number, number] = [7, 2];

/** How much of the coming of a whole card one of its blades takes. */
const COVER_BLADE_SPAN = 0.35;

/** A number in [0, 1) from a whole-numbered place. */
function bladeHash(x: number, y: number): number {
  const wave = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return wave - Math.floor(wave);
}

/**
 * How much of a card's alpha is left at `blade` of it with `share` of the card
 * drawn, 0 to 1 — #5002: each blade comes at a share of its own, from a smooth
 * noise over the card that moves with nothing, so a card thickens where it
 * stands. `blade` is the place on the card in {@link COVER_BLADES}, moved on
 * by the card's own number.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SHADE_GLSL} to it; the product runs the GLSL
 */
export function coverDissolve(blade: readonly [number, number], share: number): number {
  const [x, y] = [Math.floor(blade[0]), Math.floor(blade[1])];
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const [u, v] = [ease(blade[0] - x), ease(blade[1] - y)];
  const under = bladeHash(x, y) * (1 - u) + bladeHash(x + 1, y) * u;
  const over = bladeHash(x, y + 1) * (1 - u) + bladeHash(x + 1, y + 1) * u;
  const comes = (under * (1 - v) + over * v) * (1 - COVER_BLADE_SPAN);
  return Math.min(1, Math.max(0, (share - comes) / COVER_BLADE_SPAN));
}

/** {@link coverRootShade}, {@link coverFootAlpha}, {@link coverEndAlpha}, {@link coverFarAlpha} and {@link coverDissolve} in GLSL. */
export const COVER_SHADE_GLSL = `float oylCoverRootShade( float up ) {
	return mix( ${glsl(COVER_ROOT_SHADE[0])}, ${glsl(COVER_ROOT_SHADE[1])}, smoothstep( 0.0, 0.7, up ) );
}
float oylCoverFootAlpha( float up, float light ) {
	float dark = 1.0 - min( 1.0, light * ${glsl(COVER_FOOT_LIGHT)} );
	float span = max( 0.001, ${glsl(COVER_FOOT[1])} * dark );
	return min( 1.0, max( 0.0, ( up - ${glsl(COVER_FOOT[0])} ) / span ) );
}
float oylCoverEndAlpha( float up, float across, float light ) {
	float t = min( 1.0, max( 0.0, ( 1.0 - max( across, - across ) ) / ${glsl(COVER_END[0])} ) );
	float dark = 1.0 - min( 1.0, light * ${glsl(COVER_END_LIGHT)} );
	float tall = ${glsl(COVER_END[1])} + ${glsl(1 - COVER_END[1])} * t * ( 2.0 - t );
	float kept = 1.5 * t - dark - max( 0.0, up - tall + 0.4 * ( 1.0 - t ) ) * 2.0;
	return min( 1.0, max( 0.0, kept * 6.0 ) );
}
float oylCoverFarAlpha( float alpha, float level ) {
	return min( 1.0, alpha * ( 1.0 + ${glsl(COVER_FAR_ALPHA)} * max( 0.0, level ) ) );
}
float oylCoverBlade( float x, float y ) {
	return fract( sin( x * 12.9898 + y * 78.233 ) * 43758.5453 );
}
float oylCoverDissolve( vec2 blade, float share ) {
	float x = floor( blade.x );
	float y = floor( blade.y );
	float u = smoothstep( 0.0, 1.0, blade.x - x );
	float v = smoothstep( 0.0, 1.0, blade.y - y );
	float under = mix( oylCoverBlade( x, y ), oylCoverBlade( x + 1.0, y ), u );
	float over = mix( oylCoverBlade( x, y + 1.0 ), oylCoverBlade( x + 1.0, y + 1.0 ), u );
	float comes = mix( under, over, v ) * ${glsl(1 - COVER_BLADE_SPAN)};
	return min( 1.0, max( 0.0, ( share - comes ) / ${glsl(COVER_BLADE_SPAN)} ) );
}`;

/**
 * A card's tile and its lean as ONE float, which is what the belt's fourth
 * shape attribute holds: the tile's place in {@link COVER_TILES} and, in its
 * fraction, the lean from -2 to 2 as 0 to 1 ({@link COVER_LEAN_GLSL} takes
 * them apart). A lean is {@link COVER_LEAN} at the most either way, so the
 * fraction is never a whole number.
 */
export function coverTileAndLean(tile: number, lean: number): number {
  return tile + 0.5 + lean * 0.25;
}

/**
 * The tile and the lean out of {@link coverTileAndLean}'s float.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_LEAN_GLSL} to it; the product runs the GLSL
 */
export function coverTileAndLeanOf(packed: number): {
  readonly tile: number;
  readonly lean: number;
} {
  const tile = Math.floor(packed);
  return { tile, lean: (packed - tile - 0.5) * 4 };
}

/** {@link coverTileAndLeanOf} in GLSL: `float oylCoverTile( float packed )` and `float oylCoverLean( float packed )`. */
export const COVER_LEAN_GLSL = `float oylCoverTile( float packed ) {
	return floor( packed );
}
float oylCoverLean( float packed ) {
	return ( fract( packed ) - 0.5 ) * 4.0;
}`;

/**
 * Where a tile lies in the atlas, in GLSL: `float oylCoverCell( float tile )`,
 * {@link coverCellOf}, and `float oylCoverCells( float tile )`, how many cells
 * wide it is: two for the first {@link COVER_WIDE_TILES} and one for the rest.
 */
export const COVER_CELL_GLSL = `float oylCoverCell( float tile ) {
	return tile + min( tile, ${glsl(COVER_WIDE_TILES)} );
}
float oylCoverCells( float tile ) {
	return 2.0 - min( 1.0, floor( tile / ${glsl(COVER_WIDE_TILES)} ) );
}`;

/**
 * How many rows of the picture a path's surface is pulled towards the eye in
 * depth: **2**, the `polygonOffsetFactor` `three-renderer.ts` gives its
 * footways and pavements, whose offset is that many times the change in depth
 * from one row to the next.
 */
export const COVER_PATH_ROWS = 2;

/**
 * How far a PATH's fringe is drawn towards the eye, as a share of the projection's
 * own depth term: by what the path beside it is — #4876. `high` is how far the
 * eye is over the plane of the ground the fringe stands on, in metres, and
 * `focal` the camera's focal length in rows of the picture.
 *
 * ⚠️ **Without it a tuft at a path's near edge stood ON the path.** Rooted
 * five centimetres outside, it is nearer the eye than the path; but the path
 * is pulled {@link COVER_PATH_ROWS} rows nearer, half a metre of ground at
 * 20 m, and was drawn over the tuft's foot: what was left of the tuft had a
 * strip of path under it. The road's own fringe is not moved: the road has no
 * such offset, and the crown of it hides the foot of what stands beyond.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_PULL_GLSL} to it; the product runs the GLSL
 */
export function coverPull(high: number, focal: number): number {
  return COVER_PATH_ROWS / (Math.max(0.2, high) * focal);
}

/** {@link coverPull} in GLSL: `float oylCoverPull( float high, float focal )`. */
export const COVER_PULL_GLSL = `float oylCoverPull( float high, float focal ) {
	return ${glsl(COVER_PATH_ROWS)} / ( max( 0.2, high ) * focal );
}`;

/**
 * Whether a piece of reach `reach` in chunk `chunk` is in a frame's list
 * while the rider is anywhere in chunk `riderChunk`.
 *
 * ⚠️ **The rule that stops a piece popping in.** The list changes only when
 * the rider enters another chunk, so a piece must be in it for the whole of
 * the chunk before the one in which it is first larger than nothing: it is
 * listed as soon as the NEAREST the rider could be to it in this chunk is
 * inside its reach, at which moment it is still further than that and drawn
 * as nothing ({@link coverShare}).
 */
export function coverListed(chunk: number, riderChunk: number, reach: number): boolean {
  return coverLeast(chunk, riderChunk) < reach;
}

/**
 * The least distance, as the fade counts it ({@link coverDistance}), between
 * a rider anywhere in chunk `riderChunk` and a piece anywhere in chunk
 * `chunk`: nothing for the rider's own chunk and its neighbours.
 */
export function coverLeast(chunk: number, riderChunk: number): number {
  const gap = chunk - riderChunk;
  return gap >= 0
    ? Math.max(0, gap - 1) * COVER_CHUNK_METRES
    : Math.max(0, (-gap - 1) * COVER_CHUNK_METRES - COVER_BEHIND_FREE_METRES) *
        COVER_BEHIND_STRETCH;
}

/** The chunks a rider in `riderChunk` can have a piece of, first and last. */
export function coverChunksAbout(riderChunk: number): readonly [number, number] {
  const most = COVER_SWARD_REACH_METRES[1];
  const ahead = Math.ceil(most / COVER_CHUNK_METRES);
  const behind = Math.ceil(
    (COVER_BEHIND_FREE_METRES + most / COVER_BEHIND_STRETCH) / COVER_CHUNK_METRES,
  );
  return [riderChunk - behind, riderChunk + ahead];
}

/**
 * How far into its ride `profile`'s distance zero is: 0 on a route, and on an
 * open-world view the road trimmed behind it (`scenery-anchor.ts`).
 */
function rideShift(profile: RouteProfile): number {
  return sceneryAnchor(profile)?.origin ?? 0;
}

/**
 * Which length of the RIDE's road `along`, a distance of `profile`'s own, is
 * in: the same length for the same place on every view of an open-world ride.
 */
export function coverChunkAt(profile: RouteProfile, along: number): number {
  return Math.floor((along + rideShift(profile)) / COVER_CHUNK_METRES);
}

/** The family a number `u` in [0, 1) picks from a class's shares. */
function familyOf(shares: readonly number[], u: number): CoverFamily {
  let sum = 0;
  for (let at = 0; at < COVER_FAMILIES.length; at += 1) {
    sum += shares[at] ?? 0;
    if (u < sum) return COVER_FAMILIES[at] as CoverFamily;
  }
  return 'grass';
}

/** A candidate's size against its tile's own, from a number `u` in [0, 1): 0.85 to 1.15. */
function spanOf(u: number): number {
  return 0.85 + 0.3 * u;
}

/**
 * A card of short grass STANDING along an edge, its roots on the grass
 * {@link COVER_FRINGE_ROOT_METRES} from the line and its blades leaning the
 * surface's way: `(edgeX, edgeZ)` is a point of the edge, `away` the level
 * direction from the surface out over the grass, and `frame` the road's
 * frame at `along`, by which the card's place is a distance along the road
 * and an offset from it. Its tips reach from
 * {@link COVER_FRINGE_OVERHANG_METRES}' first, short of the line, to its
 * second, over it.
 *
 * ⚠️ **It stands, and does not lie.** It was first a card laid flat along
 * the edge, and from the rider's eye, which looks along the road and nearly
 * along the ground, a strip under 20 cm deep was three or four pixels of the
 * ground's own colour on the ground: drawn, and not seen. Standing, it is
 * seen from the side as every tuft is, a low ragged line of blades where
 * the grass meets the road.
 */
function fringeAt(
  frame: {
    readonly x: number;
    readonly z: number;
    readonly normalX: number;
    readonly normalZ: number;
  },
  along: number,
  edgeX: number,
  edgeZ: number,
  awayX: number,
  awayZ: number,
  base: number,
): CoverPiece {
  const span = spanOf(uniformFrom(base, STREAM.size));
  const [wide, tall] = COVER_TILE_METRES.fringe;
  const height = tall * span;
  const [least, most] = COVER_FRINGE_OVERHANG_METRES;
  const over = least + (most - least) * uniformFrom(base, STREAM.lean);
  const x = edgeX + awayX * COVER_FRINGE_ROOT_METRES;
  const z = edgeZ + awayZ * COVER_FRINGE_ROOT_METRES;
  const dx = x - frame.x;
  const dz = z - frame.z;
  return {
    along: along + dx * frame.normalZ - dz * frame.normalX,
    lateral: dx * frame.normalX + dz * frame.normalZ,
    x,
    z,
    tangentX: frame.normalZ,
    tangentZ: -frame.normalX,
    family: 'fringe',
    form: 'mown',
    // Along the edge, and `(-sin yaw, cos yaw)`, the way a card leans, the surface's.
    yaw: Math.atan2(awayX, -awayZ),
    width: wide * span,
    height,
    depth: 0,
    lean: (COVER_FRINGE_ROOT_METRES + over) / height,
    reach: coverReach(uniformFrom(base, STREAM.reach)),
    roll: uniformFrom(base, STREAM.roll),
  };
}

/**
 * One of a length's FRINGE candidates: a card of short grass standing along the
 * road's edge. @see COVER_CHUNK_FRINGE
 */
function fringeCandidate(
  ground: Pick<CoverGround, 'profile' | 'origin' | 'seed' | 'land'>,
  along: number,
  base: number,
): CoverPiece | undefined {
  const { profile, origin, seed, land } = ground;
  const frame = drawnRoadFrame(profile, origin, along);
  if (frame === undefined) return undefined;
  const side = uniformFrom(base, STREAM.side) < 0.5 ? -1 : 1;
  const edgeX = frame.x + frame.normalX * side * ROAD_EDGE_METRES;
  const edgeZ = frame.z + frame.normalZ * side * ROAD_EDGE_METRES;
  const here = land.classAt(edgeX, edgeZ);
  // No grass grows over the edge of a road through bare ground, or beside water.
  if (here === 'bare' || COVER_MIX[here].keep === 0) return undefined;
  const patch = coverPatch(seed, along + rideShift(profile), side * ROAD_EDGE_METRES);
  const keep = COVER_FRINGE_KEEP * COVER_MIX[here].keep * (0.25 + 0.75 * patchKeep(patch));
  if (!(uniformFrom(base, STREAM.keep) < keep)) return undefined;
  return fringeAt(frame, along, edgeX, edgeZ, frame.normalX * side, frame.normalZ * side, base);
}

/**
 * One of a length's cards of rough grass standing ALONG the foot of a hedge
 * or a wall ({@link COVER_FOOT_LOOKS}), against the face the rider comes
 * towards: the road's side of a roadside row, and the near side of one that
 * runs away from the road. Cards side by side along a face are a ragged line
 * of grass where a hedge's own foot is a straight one.
 */
function footCandidate(
  ground: Pick<CoverGround, 'profile' | 'origin' | 'land' | 'boundary'>,
  at: number,
  start: number,
  base: number,
): CoverPiece | undefined {
  const { profile, origin, land, boundary } = ground;
  if (boundary === undefined) return undefined;
  // A third of the length each, in turn, so a row's own three leave no gap.
  const along =
    start + ((((at >> 1) % 3) + uniformFrom(base, STREAM.along)) / 3) * COVER_CHUNK_METRES;
  if (!profile.loop && (along < 0 || along > profile.totalDistance)) return undefined;
  const frame = drawnRoadFrame(profile, origin, along);
  if (frame === undefined) return undefined;
  const side = at % 2 === 0 ? -1 : 1;
  const look = side * (COVER_FOOT_LOOKS[at >> 1] as number);
  const foot = boundary(
    frame.x + frame.normalX * look,
    frame.z + frame.normalZ * look,
    COVER_FOOT_LOOK_REACH_METRES,
  );
  if (foot === undefined || foot.half < COVER_FOOT_THICK_METRES) return undefined;
  // The face towards the rider as they come: a point of the road ten metres back.
  const fromX = frame.x - frame.normalZ * 10 - foot.x;
  const fromZ = frame.z + frame.normalX * 10 - foot.z;
  const face = fromX * foot.acrossX + fromZ * foot.acrossZ < 0 ? -1 : 1;
  const [least, most] = COVER_BOUNDARY_FOOT_METRES;
  const off = face * (foot.half + least + (most - least) * 0.5 * uniformFrom(base, STREAM.foot));
  const x = foot.x + foot.acrossX * off;
  const z = foot.z + foot.acrossZ * off;
  const here = land.classAt(x, z);
  if (here === 'bare' || COVER_MIX[here].keep === 0 || insideThing(ground, x, z)) return undefined;
  const dx = x - frame.x;
  const dz = z - frame.z;
  const [wide, tall] = COVER_TILE_METRES['sward-seeding'];
  const width = wide * (0.6 + 0.15 * uniformFrom(base, STREAM.size));
  const lateral = dx * frame.normalX + dz * frame.normalZ;
  // How far it reaches across the road's own line: nothing along the verge's
  // row, and half its width where the row runs away from the road.
  const across = Math.abs(foot.acrossX * frame.normalZ - foot.acrossZ * frame.normalX);
  if (besideFold(Math.abs(lateral), (width / 2) * across) !== Math.abs(lateral)) return undefined;
  return {
    along: along + dx * frame.normalZ - dz * frame.normalX,
    lateral,
    x,
    z,
    tangentX: frame.normalZ,
    tangentZ: -frame.normalX,
    family: 'grass',
    form: 'rough',
    // Along the face, its top leaning away from it.
    yaw:
      Math.atan2(-foot.acrossX * face, foot.acrossZ * face) +
      (uniformFrom(base, STREAM.yaw) * 2 - 1) * COVER_FOOT_SPREAD,
    width,
    height: tall * (COVER_LAWNS.has(here) ? 0.7 : 1.1) * spanOf(uniformFrom(base, STREAM.lean)),
    depth: 0,
    lean: COVER_LEAN * uniformFrom(base, STREAM.lean),
    reach: coverReach(uniformFrom(base, STREAM.reach), COVER_SWARD_REACH_METRES),
    roll: uniformFrom(base, STREAM.roll),
  };
}

/**
 * Whether `(x, z)` is inside a fence, a hedge, a wall or a post, or nearer its
 * face than a piece stands: any of them, or those `thick` metres from their
 * middle to their face and more.
 */
function insideThing(
  ground: Pick<CoverGround, 'boundary'>,
  x: number,
  z: number,
  thick = 0,
): boolean {
  const thing = ground.boundary?.(x, z, COVER_BOUNDARY_PULL_METRES);
  return (
    thing !== undefined &&
    thing.half >= thick &&
    Math.hypot(x - thing.x, z - thing.z) < thing.half + COVER_BOUNDARY_FOOT_METRES[0] - 1e-9
  );
}

/**
 * `offset` metres from the centreline, or the nearest place to it from which a
 * card `half` metres either way of it is on one side of every fold of the
 * ground ({@link COVER_GROUND_FOLDS}), and inside the sward's band.
 */
function besideFold(offset: number, half: number): number {
  for (const fold of COVER_GROUND_FOLDS) {
    if (Math.abs(offset - fold) >= half) continue;
    const past = fold + half;
    return offset < fold || past > ROAD_EDGE_METRES + COVER_SWARD_BAND_METRES[1]
      ? fold - half
      : past;
  }
  return offset;
}

/** How wide a tuft at the foot of a fence or a post is, as a share of a sward: **0.4**, over a metre. */
export const COVER_TUFT_SHARE = 0.4;

/** How far either way a card along a hedge's foot is turned from the face, in radians: **0.15**. */
const COVER_FOOT_SPREAD = 0.15;

/**
 * How well a place suits wild flowers, 0 to 1: {@link coverPatch}'s noise from
 * a seed of its own, in patches some eighteen metres long and six across.
 */
export function coverBloom(seed: number, along: number, lateral: number): number {
  return coverPatch(seed ^ COVER_BLOOM_SEED, along / 3.5, lateral / 2);
}

/**
 * One of a length's SWARD candidates: a card three metres wide of grass with
 * height, standing across the road, and the wild flowers in it where there
 * are any.
 *
 * ⚠️ **Wide, because the cards are few.** From the rider's eye, two metres
 * up, a card half a metre tall hides one to three metres of ground behind
 * it, so three metres of width by a card every couple of metres is a meadow
 * for {@link GROUND_COVER_MAX} cards, where cards of 0.8 m were tufts on a
 * lawn. The candidates are laid out by strips from the road outwards, one a
 * strip, so none of the verge is left out by chance.
 *
 * None on a lawn, which is short and mown and is the ground's own photograph,
 * and none on bare ground or water. `undefined` where no sward grows, whose
 * candidate is then one more of the small things (a town's weeds, a desert's
 * stones); empty where one does and this one is not kept.
 */
function swardCandidate(
  ground: Pick<CoverGround, 'profile' | 'origin' | 'seed' | 'land' | 'boundary'>,
  at: number,
  along: number,
  start: number,
  base: number,
): readonly CoverPiece[] | undefined {
  const { profile, origin, seed, land } = ground;
  const frame = drawnRoadFrame(profile, origin, along);
  if (frame === undefined) return [];
  const side = at % 2 === 0 ? -1 : 1;
  const strip = ((at >> 1) + uniformFrom(base, STREAM.offset)) / (COVER_CHUNK_SWARD / 2);
  const [near, far] = COVER_SWARD_BAND_METRES;
  const [wide, tall] = COVER_TILE_METRES.sward;
  const fromEdge = near + (far - near) * strip ** COVER_SWARD_GATHER;
  const width = Math.min(
    wide * (0.8 + 0.3 * uniformFrom(base, STREAM.size)),
    2 * (fromEdge - COVER_SWARD_EDGE_METRES),
  );
  const drawn = besideFold(ROAD_EDGE_METRES + fromEdge, width / 2) - ROAD_EDGE_METRES;
  const lateral = side * (ROAD_EDGE_METRES + drawn);
  const x = frame.x + frame.normalX * lateral;
  const z = frame.z + frame.normalZ * lateral;
  const here = land.classAt(x, z);
  if (here === 'bare' || COVER_LAWNS.has(here)) return undefined;
  // ⚠️ A number of its own: by the family's, only candidates high in it went
  // on to be small things, and a wood had half its weeds and twice its stones.
  if (here === 'wood' && uniformFrom(base, STREAM.wood) >= COVER_WOOD_SWARD) return undefined;
  if (insideThing(ground, x, z, COVER_FOOT_THICK_METRES)) return [];
  const ride = along + rideShift(profile);
  const patch = coverPatch(seed, ride, lateral);
  const keep = COVER_SWARD_KEEP + (1 - COVER_SWARD_KEEP) * patchKeep(patch);
  if (!(uniformFrom(base, STREAM.keep) < COVER_MIX[here].keep * keep)) return [];
  const height =
    tall *
    Math.min(1, 0.35 + (0.65 * width) / wide) *
    (1 + COVER_SWARD_RISE * patch) *
    (COVER_SWARD_THIN + (1 - COVER_SWARD_THIN) * patchKeep(patch)) *
    (1 - COVER_SWARD_FAR_SHORTER * strip);
  const blooms =
    here !== 'wood' &&
    drawn < COVER_BLOOM_BAND_METRES &&
    coverBloom(seed, ride, lateral) > COVER_BLOOM_FROM;
  const grass: CoverPiece = {
    along,
    lateral,
    x,
    z,
    tangentX: frame.normalZ,
    tangentZ: -frame.normalX,
    family: 'grass',
    form: patch > COVER_PATCH_ROUGH ? 'rough' : 'meadow',
    // Half of them turned right about, so a tile is seen as often in the mirror.
    yaw:
      Math.atan2(frame.normalZ, frame.normalX) +
      (uniformFrom(base, STREAM.yaw) * 2 - 1) * COVER_SWARD_SPREAD +
      (uniformFrom(base, STREAM.pull) < 0.5 ? 0 : Math.PI),
    width,
    height: blooms ? Math.min(height, COVER_BLOOM_SWARD_METRES) : height,
    depth: 0,
    lean: (uniformFrom(base, STREAM.lean) * 2 - 1) * COVER_LEAN,
    reach: coverReach(uniformFrom(base, STREAM.reach), COVER_SWARD_REACH_METRES),
    roll: uniformFrom(base, STREAM.roll),
  };
  if (!blooms || along - COVER_BLOOM_BEFORE_METRES < start) return [grass];
  return [
    grass,
    {
      ...grass,
      along: along - COVER_BLOOM_BEFORE_METRES,
      x: x - frame.normalZ * COVER_BLOOM_BEFORE_METRES,
      z: z + frame.normalX * COVER_BLOOM_BEFORE_METRES,
      family: 'flower',
      width: Math.min(width, COVER_TILE_METRES['flowers-white'][0]),
      height: COVER_BLOOM_HEIGHT_METRES,
      reach: grass.reach * COVER_BLOOM_REACH_SHARE,
      bloom: uniformFrom(
        slotHash(seed ^ COVER_BLOOM_SEED, Math.floor(ride / COVER_BLOOM_STRETCH_METRES), side),
        0,
      ),
    },
  ];
}

/** How far apart {@link pathEdgeNear} reads a path's distance to find which way its edge runs, in metres. */
const PATH_PROBE_METRES = 0.05;

/**
 * The nearest point of a mapped path's EDGE to `(x, z)`, and the level
 * direction from the path out over the grass there, where the edge is within
 * {@link COVER_PATH_PULL_METRES} on either side of it. Read off the path's
 * distance alone ({@link CoverGround.path}), by how it changes a step each
 * way.
 */
function pathEdgeNear(
  ground: Pick<CoverGround, 'path'>,
  x: number,
  z: number,
):
  | { readonly x: number; readonly z: number; readonly awayX: number; readonly awayZ: number }
  | undefined {
  const path = ground.path;
  if (path === undefined) return undefined;
  const reach = COVER_PATH_PULL_METRES + PATH_PROBE_METRES;
  const distance = path(x, z, reach);
  if (!(Math.abs(distance) < COVER_PATH_PULL_METRES)) return undefined;
  const gx = path(x + PATH_PROBE_METRES, z, reach * 2) - path(x - PATH_PROBE_METRES, z, reach * 2);
  const gz = path(x, z + PATH_PROBE_METRES, reach * 2) - path(x, z - PATH_PROBE_METRES, reach * 2);
  const length = Math.hypot(gx, gz);
  // On a path's own middle line, or where two meet, there is no one way out.
  if (!(length > PATH_PROBE_METRES)) return undefined;
  const awayX = gx / length;
  const awayZ = gz / length;
  return { x: x - awayX * distance, z: z - awayZ * distance, awayX, awayZ };
}

/**
 * The candidates of one length of road, before any is asked about the ground
 * it stands on but the land class: {@link COVER_CHUNK_CANDIDATES} draws from
 * a hash of the seed and which length of the ride's road it is
 * ({@link coverChunkAt}), so a frame's are the last frame's and the next
 * ride's are this one's. Each piece's `along` is in `profile`'s own distance.
 *
 * `ground.boundary`, where there is one, moves a candidate near a fence, a
 * hedge, a wall or a post to its foot ({@link COVER_BOUNDARY_PULL_METRES}).
 *
 * ⚠️ **Every piece stands in its own length**, wherever it is moved to:
 * {@link coverListed} asks about the length and not the piece, so one moved
 * past its length's end left the list while it was still drawn, and popped.
 * One whose fence's foot is past the end stays where it was drawn, and a
 * path's fringe that would be past it is left out.
 */
export function coverCandidates(
  ground: Pick<CoverGround, 'profile' | 'origin' | 'seed' | 'land' | 'boundary' | 'path'>,
  index: number,
): readonly CoverPiece[] {
  const { profile, origin, seed, land } = ground;
  const shift = rideShift(profile);
  const start = index * COVER_CHUNK_METRES - shift;
  const pieces: CoverPiece[] = [];
  const total: number = profile.totalDistance;
  for (let slot = 0; slot < COVER_CHUNK_CANDIDATES; slot += 1) {
    const base = slotHash(seed ^ COVER_SEED, index, slot);
    let along = start + uniformFrom(base, STREAM.along) * COVER_CHUNK_METRES;
    // A road that is not a loop has no ground before its start or past its end.
    if (!profile.loop && (along < 0 || along > total)) continue;
    if (slot < COVER_CHUNK_FRINGE) {
      const fringe = fringeCandidate(ground, along, base);
      if (fringe !== undefined) pieces.push(fringe);
      continue;
    }
    if (slot < COVER_CHUNK_FRINGE + COVER_CHUNK_FEET) {
      const foot = footCandidate(ground, slot - COVER_CHUNK_FRINGE, start, base);
      if (foot !== undefined && coverChunkAt(profile, foot.along) === index) pieces.push(foot);
      continue;
    }
    if (slot < COVER_CHUNK_FRINGE + COVER_CHUNK_FEET + COVER_CHUNK_SWARD) {
      const at = slot - COVER_CHUNK_FRINGE - COVER_CHUNK_FEET;
      const sward = swardCandidate(ground, at, along, start, base);
      if (sward !== undefined) {
        pieces.push(...sward);
        continue;
      }
    }
    let frame = drawnRoadFrame(profile, origin, along);
    if (frame === undefined) continue;
    const side = uniformFrom(base, STREAM.side) < 0.5 ? -1 : 1;
    let drawn = coverOffset(uniformFrom(base, STREAM.offset));
    // Where a fence, a hedge, a wall or a post stands near, the candidate is
    // moved to its foot, on one side of it or the other: by the road's own
    // frame, so its place is still a distance along the road and an offset
    // from it.
    const drawnX = frame.x + frame.normalX * side * (ROAD_EDGE_METRES + drawn);
    const drawnZ = frame.z + frame.normalZ * side * (ROAD_EDGE_METRES + drawn);
    const boundary = ground.boundary?.(drawnX, drawnZ, COVER_BOUNDARY_PULL_METRES);
    const pulled =
      uniformFrom(base, STREAM.pull) < COVER_BOUNDARY_PULL_SHARE ? boundary : undefined;
    let rooted = false;
    if (pulled !== undefined) {
      const [least, most] = COVER_BOUNDARY_FOOT_METRES;
      const u = uniformFrom(base, STREAM.foot) * 2 - 1;
      const off = (u < 0 ? -1 : 1) * (pulled.half + least + (most - least) * Math.abs(u));
      const dx = pulled.x + pulled.acrossX * off - drawnX;
      const dz = pulled.z + pulled.acrossZ * off - drawnZ;
      const moved = drawn + side * (dx * frame.normalX + dz * frame.normalZ);
      const movedAlong = along + dx * frame.normalZ - dz * frame.normalX;
      const there =
        moved >= COVER_BAND_METRES[0] &&
        coverChunkAt(profile, movedAlong) === index &&
        (profile.loop || (movedAlong >= 0 && movedAlong <= total))
          ? drawnRoadFrame(profile, origin, movedAlong)
          : undefined;
      if (there !== undefined) {
        frame = there;
        along = movedAlong;
        drawn = moved;
        rooted = true;
      }
    }
    // Beside a mapped path, the path's fringe: short grass along its edge, leaning over it.
    const edge = rooted ? undefined : pathEdgeNear(ground, drawnX, drawnZ);
    if (edge !== undefined) {
      const kind = land.classAt(edge.x, edge.z);
      if (kind === 'bare' || !(uniformFrom(base, STREAM.keep) < COVER_MIX[kind].keep)) continue;
      const fringe = fringeAt(frame, along, edge.x, edge.z, edge.awayX, edge.awayZ, base);
      if (coverChunkAt(profile, fringe.along) === index) pieces.push({ ...fringe, path: true });
      continue;
    }
    const here = land.classAt(
      frame.x + frame.normalX * side * (ROAD_EDGE_METRES + drawn),
      frame.z + frame.normalZ * side * (ROAD_EDGE_METRES + drawn),
    );
    const mix = COVER_MIX[here];
    const patch = coverPatch(seed, along + shift, side * (ROAD_EDGE_METRES + drawn));
    const mown = !rooted && (drawn < COVER_MOWN_METRES || COVER_LAWNS.has(here));
    const form: CoverForm = mown
      ? 'mown'
      : rooted || patch > COVER_PATCH_ROUGH
        ? 'rough'
        : 'meadow';
    // Thick here and thin there; all of it at a fence's foot, and the mown strip never bare.
    const thick = rooted
      ? 1
      : drawn < COVER_MOWN_METRES
        ? COVER_MOWN_KEEP + (1 - COVER_MOWN_KEEP) * patchKeep(patch)
        : patchKeep(patch);
    if (!(uniformFrom(base, STREAM.keep) < mix.keep * thick)) continue;
    let family = familyOf(mix.shares, uniformFrom(base, STREAM.family));
    // The verge falls away from the road and is worn to earth: grit, and nothing else.
    if (drawn < COVER_VERGE_METRES && here !== 'bare') {
      if (!(uniformFrom(base, STREAM.family) >= 1 - COVER_VERGE_GRIT_SHARE)) continue;
      family = 'stone';
    }
    // What grows at the foot of a fence is grass, weeds and the wild flowers
    // no mower reaches: no leaf is laid and no stone is swept there.
    if (rooted && (family === 'leaf' || family === 'stone')) family = 'grass';
    // The grass away from a foot is the sward's ({@link swardCandidate}).
    if (family === 'grass' && !rooted) continue;
    const span = spanOf(uniformFrom(base, STREAM.size));
    const first = coverTilesOf(family, form)[0] as CoverTile;
    const [wide, tall] = COVER_TILE_METRES[first];
    // Leaves, stones and grit lie; what grows stands.
    const lying = LYING_TILES.has(first);
    // A tuft at the foot of a fence or a post is a small piece of sward.
    const width = wide * span * (family === 'grass' ? COVER_TUFT_SHARE : 1);
    const height = lying ? 0 : tall * span;
    // A card too wide for where it was drawn is moved out to fit, not
    // dropped: its own edge is never nearer the carriageway than
    // COVER_EDGE_FIT_METRES.
    const fromEdge = Math.max(drawn, width / 2 + COVER_EDGE_FIT_METRES);
    const lateral = side * (ROAD_EDGE_METRES + fromEdge);
    const x = frame.x + frame.normalX * lateral;
    const z = frame.z + frame.normalZ * lateral;
    if (here === 'bare' && BARE_WITHOUT_STONES.has(land.bareSurfaceAt(x, z) ?? '')) continue;
    // Nothing stands INSIDE a wall or a hedge: not one left where it was
    // drawn, and not one moved to one thing's foot that is within another.
    if (insideThing(ground, x, z)) continue;
    pieces.push({
      along,
      lateral,
      x,
      z,
      tangentX: frame.normalZ,
      tangentZ: -frame.normalX,
      family,
      form,
      yaw: lying
        ? uniformFrom(base, STREAM.yaw) * Math.PI * 2
        : Math.atan2(frame.normalZ, frame.normalX) +
          (uniformFrom(base, STREAM.yaw) * 2 - 1) * COVER_FACING_SPREAD,
      width,
      height,
      depth: lying ? width : 0,
      lean: lying ? 0 : (uniformFrom(base, STREAM.lean) * 2 - 1) * COVER_LEAN,
      reach: coverReach(uniformFrom(base, STREAM.reach)),
      roll: uniformFrom(base, STREAM.roll),
    });
  }
  return pieces;
}

/** Mixed into the ride's seed, so the cover's draws are not the scenery's. */
const COVER_SEED = 0x4642_c0e5;

/** And for {@link coverPatch}, so where the grass is thick is not where a candidate falls. */
const COVER_PATCH_SEED = 0x4642_9a7c;

/** And for the wild flowers, so they are not where the grass is thickest. */
const COVER_BLOOM_SEED = 0x4642_f10e;

/** How far a piece reaches over the ground about its middle, in metres. */
export function coverRadius(piece: Pick<CoverPiece, 'width'>): number {
  return piece.width / 2;
}

/**
 * How far a fringe's tips are from its roots over the ground, in metres,
 * the way of the surface it stands along: its lean by its height.
 */
export function fringeReach(piece: Pick<CoverPiece, 'height' | 'lean'>): number {
  return piece.lean * piece.height;
}

/**
 * The points of a fringe that must be on the grass, three of them: the
 * middle and both ends of its ROOT line, where it stands. Its tips are
 * {@link fringeReach} the surface's way of each, and at the most
 * {@link COVER_FRINGE_OVERHANG_METRES}' second over the line.
 */
export function fringeLines(
  piece: Pick<CoverPiece, 'x' | 'z' | 'yaw' | 'width'>,
): readonly { readonly x: number; readonly z: number; readonly end: number }[] {
  const acrossX = Math.cos(piece.yaw);
  const acrossZ = Math.sin(piece.yaw);
  const half = piece.width / 2;
  return [-1, 0, 1].map((end) => ({
    x: piece.x + acrossX * half * end,
    z: piece.z + acrossZ * half * end,
    end,
  }));
}

/**
 * The pieces of one length of road: {@link coverCandidates}, less every one
 * that would stand on something.
 *
 * 1. **Its own road, and every other pass of it.** A piece stands
 *    `|lateral|` from its own centreline. Where the drawn road as a whole
 *    comes nearer than that (by more than {@link COVER_OWN_ROAD_SLACK_METRES})
 *    it is beside another stretch: the inside of a hairpin, the return of an
 *    out-and-back. There the ground it was planned on is not the ground
 *    drawn under it, and it is dropped. What is left is at least its own
 *    half-width and {@link COVER_CLEAR_METRES} off the carriageway.
 * 2. **Everything else**, {@link CoverGround.clear}.
 *
 * ⚠️ **A fringe is measured as what it is**: a card along an edge. Its
 * roots ({@link fringeLines}) are kept off the carriageway and
 * {@link COVER_FRINGE_CLEAR_METRES} clear of everything else, at their middle
 * and at both ends (on the inside of a bend the ends are the nearer): so
 * none stands across a drive's or a side road's mouth, a crossing or a
 * pavement, and only its tips are over the line it stands along.
 */
export function coverChunk(ground: CoverGround, index: number): CoverChunk {
  const kept = coverCandidates(ground, index).filter((piece) => {
    const own = Math.abs(piece.lateral);
    if (piece.family === 'fringe') {
      // Its tips are its reach from its roots: over a line by no more than
      // the most a fringe leans over one, at its ends as well, and its roots
      // never on the line themselves.
      const least = Math.max(
        0,
        fringeReach(piece) - COVER_FRINGE_OVERHANG_METRES[1] - COVER_FRINGE_BEND_METRES,
      );
      return fringeLines(piece).every(
        (point) =>
          ground.road(point.x, point.z, own + 1) >= ROAD_EDGE_METRES + least &&
          (ground.path?.(point.x, point.z, 1) ?? Infinity) >= least &&
          ground.clear(
            point.x,
            point.z,
            COVER_FRINGE_CLEAR_METRES,
            wrapped(ground.profile, piece.along + (piece.width / 2) * point.end),
            piece.lateral,
          ),
      );
    }
    const radius = coverRadius(piece);
    const road = ground.road(piece.x, piece.z, own + 1);
    if (road < own - COVER_OWN_ROAD_SLACK_METRES) return false;
    if (road < ROAD_EDGE_METRES + radius + COVER_CLEAR_METRES) return false;
    return ground.clear(
      piece.x,
      piece.z,
      radius + COVER_CLEAR_METRES,
      wrapped(ground.profile, piece.along),
      piece.lateral,
    );
  });
  return { index, pieces: kept };
}

/* ============================================================================
 * THE FRAME'S LIST
 * ========================================================================== */

/** A frame's pieces. The same object for as long as the rider stays in one chunk. */
export interface CoverList {
  /** The chunk the rider is in. @see coverChunkAt */
  readonly riderChunk: number;
  /** Every piece {@link coverListed} for a rider there, nearest chunk first. */
  readonly pieces: readonly CoverPiece[];
}

/** No ground cover. */
export const NO_COVER: CoverList = Object.freeze({ riderChunk: 0, pieces: Object.freeze([]) });

/** What a frame carries: its list, and where the rider is along the road. */
export interface GroundCoverInView {
  readonly list: CoverList;
  /** The rider's odometer reading, which the fade is measured from. */
  readonly riderAlong: number;
}

/**
 * The list for a rider in `riderChunk`, from `chunkOf`'s chunks: every piece
 * of every chunk about them that {@link coverListed} keeps, the chunks
 * nearest the rider first.
 *
 * ⚠️ **At most {@link GROUND_COVER_MAX}.** The candidates are sized so that
 * open country stays under it ({@link COVER_CHUNK_CANDIDATES}), and
 * `ground-cover.test.ts` holds that on every fixture. Past it the pieces
 * furthest through their reach are left out first, counted at the nearest
 * the rider can come to each in this chunk: the ones drawn smallest, and
 * never one of the rider's own chunk or the ones either side of it.
 */
export function coverList(riderChunk: number, chunkOf: (index: number) => CoverChunk): CoverList {
  const [first, last] = coverChunksAbout(riderChunk);
  const pieces: CoverPiece[] = [];
  /** How far through its reach each piece is at the nearest the rider can be to it. */
  const through: number[] = [];
  for (let step = 0; step <= Math.max(riderChunk - first, last - riderChunk); step += 1) {
    for (const index of step === 0 ? [riderChunk] : [riderChunk + step, riderChunk - step]) {
      if (index < first || index > last) continue;
      for (const piece of chunkOf(index).pieces) {
        if (!coverListed(index, riderChunk, piece.reach)) continue;
        pieces.push(piece);
        through.push(coverLeast(index, riderChunk) / piece.reach);
      }
    }
  }
  if (pieces.length <= GROUND_COVER_MAX) return { riderChunk, pieces };
  const kept = pieces
    .map((_, at) => at)
    .sort((a, b) => (through[a] as number) - (through[b] as number) || a - b)
    .slice(0, GROUND_COVER_MAX)
    .sort((a, b) => a - b);
  return { riderChunk, pieces: kept.map((at) => pieces[at] as CoverPiece) };
}

/* ============================================================================
 * THE SEASON
 * ========================================================================== */

/**
 * How much of a full snow cover buries everything low: **0.25**
 * (`world.ts` §`snowCoverIn`, 0 to 1).
 *
 * ⚠️ **On snow, only what stands through it in winter** (the owner's tablet,
 * 2026-12-24: "summer flowers stand in the snow"). A route's snow is a
 * matter of its height and its winter, not of the calendar alone, so there
 * is snow in a summer: and the flowers went with the snow's own share, half
 * of them still out on ground half white. By a quarter of the full cover the
 * flowers, the weeds, the fallen leaves, the stones and the road's fringe of
 * short grass are all under it, and every tuft that still stands is a dry
 * one ({@link snowShare} says how few).
 */
export const COVER_SNOW_BURIES = 0.25;

/** How much of what is low `snow` of snow cover has buried: none at 0, all by {@link COVER_SNOW_BURIES}. */
export function snowBuried(snow: number): number {
  return Math.min(1, Math.max(0, snow) / COVER_SNOW_BURIES);
}

/**
 * The share of the flowers that are out: all but what the route's season says
 * is over (`season.ts` §`Nature.flowersOver`), and none under snow
 * ({@link snowBuried}).
 */
export function flowerShare(nature: Nature, snow: number): number {
  return (1 - (nature.flowersOver ?? 0)) * (1 - snowBuried(snow));
}

/**
 * The share of the fallen leaves that lie: all of them in autumn, **0.06**
 * left at the height of winter, and none in spring and summer or under snow.
 * They are photographs of leaves just turned, and a few lying orange on
 * July's grass read as litter.
 */
export function leafShare(nature: Nature, snow: number): number {
  return Math.max(nature.autumn, 0.06 * nature.winter) * (1 - snowBuried(snow));
}

/**
 * The share of the grass that is dry and gone to seed: **0.06**, more through
 * autumn and winter, and all of what stands out of snow.
 */
export function dryShare(nature: Nature, snow: number): number {
  return Math.min(1, 0.06 + 0.59 * nature.autumn + 0.6 * nature.winter + snowBuried(snow));
}

/** How much further over the stalks that stand through snow lean than the grass they were: **2** times. */
export const COVER_SNOW_BENDS = 2;

/** The share of the tufts that still stand out of `snow` of snow cover: all, down to **0.15**. */
export function snowShare(snow: number): number {
  return 1 - 0.85 * Math.min(1, Math.max(0, snow));
}

/**
 * The share of the low weeds that show: all of them until winter, **0.3** of
 * them at its height, and none under snow.
 */
export function weedShare(nature: Nature, snow: number): number {
  return (1 - 0.7 * nature.winter) * (1 - snowBuried(snow));
}

/**
 * The tile a piece is drawn with in this season, or `undefined` where it is
 * not drawn at all: a flower out of season, a leaf before autumn, most things
 * under snow. A function of the piece's own roll, so a piece that is drawn in
 * one frame of a ride is drawn in every frame of it, and always one of
 * {@link coverTilesOf} the piece.
 *
 * `snow` is what lies where the piece stands, and `route` the cover of the
 * route's ground, the same number unless it lies in patches (#4759). The
 * flowers go by the route's: a field half white is out of season, and none is
 * in flower on the bare half of it either.
 */
export function coverShown(
  piece: Pick<CoverPiece, 'family' | 'form' | 'roll' | 'bloom'>,
  nature: Nature,
  snow: number,
  route: number = snow,
): CoverTile | undefined {
  const { family, form, roll } = piece;
  // Two more numbers from the same roll, so which pieces the snow hides is
  // not which are dry, and neither is which of two tiles a piece wears.
  const second = (roll * 7.31) % 1;
  const third = (roll * 13.7) % 1;
  if (family === 'flower') {
    if (!(second < flowerShare(nature, Math.max(snow, route)))) return undefined;
    const hue = piece.bloom ?? roll;
    return hue < 0.45 ? 'flowers-white' : hue < 0.8 ? 'flowers-yellow' : 'flowers-violet';
  }
  if (family === 'leaf') {
    if (!(second < leafShare(nature, snow))) return undefined;
    return 'leaves';
  }
  if (family === 'weed') {
    if (!(second < weedShare(nature, snow))) return undefined;
    return third < 0.5 ? 'weeds' : 'clover';
  }
  if (family === 'stone' || family === 'fringe') {
    // What lies on the ground is under the first of the snow.
    if (!(second < 1 - snowBuried(snow))) return undefined;
    // On the verge the stones are the road's grit.
    if (family === 'stone') return form === 'mown' || third < 0.4 ? 'grit' : 'stones';
    return 'fringe';
  }
  if (!(second < snowShare(snow))) return undefined;
  if (form === 'mown') return undefined;
  if (third < snowBuried(snow)) return 'stalks';
  const dry = roll < dryShare(nature, snow);
  if (dry) return 'sward-dry';
  return form === 'meadow' ? 'sward' : 'sward-seeding';
}

/** Dry grass, linear: what a dry tuft is tinted, whatever the route's ground. */
export const DRY_GRASS: LinearColour = [0.15, 0.125, 0.06];

/**
 * How far from the ground's own colour towards {@link DRY_GRASS} grass is
 * tinted: a dry tuft from **0.3** where the season has dried hardly any of
 * it to **0.7** where it has dried it all, and a green one up to **0.55**, by
 * the same share ({@link dryShare}). So a field turns as one: straw tufts at
 * full colour stood on July's green one by one, card by card, and in autumn
 * as pale clumps on a green field. The ground they stand on turns as well
 * (`world.ts` §`grassInSeason`, #4865), and it is that colour they start from.
 */
export const COVER_STRAW: readonly [number, number, number] = [0.3, 0.55, 0.7];

/**
 * How much lighter than its photograph each tile that is not grass is drawn:
 * {@link COVER_GRASS_LIFT}'s reason, for what is not tinted the ground's
 * colour. The scans are of shaded undergrowth and wet rock, and laid beside
 * the ground's own photograph unlifted a dandelion's leaves were a black
 * stain on the grass and the verge's grit a scratch on the soil. The leaves
 * are as light as the ground already, and the flowers are made their own
 * colour in the atlas (`process_ground_cover.py` §`HEADS`). The stalks' is
 * what brings the snow at their foot, dark there by {@link COVER_ROOT_SHADE},
 * back to the white it stands in.
 */
export const COVER_PHOTO_LIFT: Readonly<Partial<Record<CoverTile, number>>> = {
  weeds: 1.7,
  clover: 1.7,
  stalks: 1.4,
  stones: 2,
  grit: 2.8,
};

/**
 * What a piece's tile is multiplied by, linear. A tile of grass is grey about
 * {@link COVER_GRASS_MEAN} ({@link GRASS_TILES}), so it is given a colour
 * over that mean: the route's own grass (`ground`, which `world.ts` chose),
 * so the cover is the colour of the ground it stands in; or
 * {@link DRY_GRASS} for a tile of dry grass, and for `dry` of the mown grass
 * and the fringe (the season's {@link dryShare}), which have no dry tile of
 * their own. Every other tile is its photograph's colour, lifted
 * ({@link COVER_PHOTO_LIFT}). Each is varied by
 * up to 15 % either way from the piece's roll.
 */
export function coverTint(
  tile: CoverTile,
  roll: number,
  ground: LinearColour,
  dry = 0,
): LinearColour {
  const vary = 0.85 + 0.3 * ((roll * 3.17) % 1);
  if (!GRASS_TILES.has(tile)) {
    const own = vary * (COVER_PHOTO_LIFT[tile] ?? 1);
    return [own, own, own];
  }
  const share = Math.min(1, Math.max(0, dry));
  const straw =
    DRY_TILES.has(tile) || (tile === 'fringe' && roll < dry)
      ? COVER_STRAW[0] + (COVER_STRAW[2] - COVER_STRAW[0]) * share
      : COVER_STRAW[1] * share;
  const lift =
    ((tile === 'fringe' ? COVER_FRINGE_LIFT : COVER_GRASS_LIFT) * vary) / COVER_GRASS_MEAN;
  const mixed = (at: 0 | 1 | 2): number =>
    (ground[at] + (DRY_GRASS[at] - ground[at]) * straw) * lift;
  return [mixed(0), mixed(1), mixed(2)];
}

/** What {@link writeCover} fills: a frame's cards as the belt's attributes hold them. */
export interface CoverCards {
  /** Four floats a card: its `x` and `z`, its distance along the road from {@link base}, and its reach. */
  readonly place: Float32Array;
  /** Four floats a card: its width, its height (or, where it lies, its other side negated), its yaw, and its tile in {@link COVER_TILES} with its lean ({@link coverTileAndLean}). */
  readonly shape: Float32Array;
  /** Three floats a card: its tint, linear. */
  readonly tint: Float32Array;
  /** The pieces drawn, a card each in the order of the three above. */
  readonly pieces: CoverPiece[];
  /** The distance along the road the cards' own are measured from, so a long ride's stay exact in a float. */
  base: number;
}

/** Room for {@link GROUND_COVER_MAX} cards. */
export function coverCards(): CoverCards {
  return {
    place: new Float32Array(GROUND_COVER_MAX * 4),
    shape: new Float32Array(GROUND_COVER_MAX * 4),
    tint: new Float32Array(GROUND_COVER_MAX * 3),
    pieces: [],
    base: 0,
  };
}

/**
 * `list`'s pieces as this season draws them, written into `into`: a card for
 * each piece {@link coverShown} keeps, in the list's order, and never more
 * than {@link GROUND_COVER_MAX}. A piece the season hides takes no card.
 *
 * #4759: with `patchy`, `snow` covers part of the ground in patches, and each
 * piece is under what lies where it stands (`snow-patches.ts` §`snowLyingAt`,
 * the ground's own arithmetic): the grass and the stones stand in the bare
 * places and are buried in the white ones. `ground` is then the colour of the
 * ground with no snow on it.
 */
export function writeCover(
  list: CoverList,
  nature: Nature,
  snow: number,
  ground: LinearColour,
  into: CoverCards,
  patchy = false,
): void {
  // A piece's own distance, so in the profile's as every `along` is: a chunk's index is the ride's.
  into.base = list.pieces[0]?.along ?? 0;
  into.pieces.length = 0;
  for (const piece of list.pieces) {
    const here = patchy ? snowLyingAt(piece.x, piece.z, snow) : snow;
    const tile = coverShown(piece, nature, here, snow);
    if (tile === undefined) continue;
    const at = into.pieces.length;
    if (at >= GROUND_COVER_MAX) break;
    into.pieces.push(piece);
    into.place[at * 4] = piece.x;
    into.place[at * 4 + 1] = piece.z;
    into.place[at * 4 + 2] = piece.along - into.base;
    into.place[at * 4 + 3] = piece.reach;
    // What stands through snow is stalks, narrower than any sward and bent.
    const stalks = tile === 'stalks';
    const wide = stalks ? Math.min(piece.width, COVER_TILE_METRES.stalks[0]) : piece.width;
    // A path's fringe, its width negated (a card seen in the mirror): which is how the shader knows it.
    into.shape[at * 4] = piece.path === true ? -wide : wide;
    // A lying card's other side, negated: which is how the shader knows it lies.
    into.shape[at * 4 + 1] = piece.height > 0 ? piece.height : -piece.depth;
    into.shape[at * 4 + 2] = piece.yaw;
    into.shape[at * 4 + 3] = coverTileAndLean(
      COVER_TILES.indexOf(tile),
      stalks ? piece.lean * COVER_SNOW_BENDS : piece.lean,
    );
    const tint = coverTint(tile, piece.roll, ground, dryShare(nature, here));
    into.tint[at * 3] = tint[0];
    into.tint[at * 3 + 1] = tint[1];
    into.tint[at * 3 + 2] = tint[2];
  }
}

/* ============================================================================
 * ON THE FRAME'S GROUND
 * ========================================================================== */

/**
 * How near one another the frame's ground is drawn on the two rows either
 * side of a piece, as a share of the road between those rows, before the
 * piece begins to go and is gone: **0.45** and **0.3**. On the inside of a
 * tight bend the rows close up, the ground between them is a sliver, and
 * what is read between two rows is not what is drawn there
 * (`landform.ts` §`standingOnGround` stands nothing on it either).
 */
export const COVER_PINCHED_SHARE: readonly [number, number] = [0.45, 0.3];

/** The floats {@link standCover} writes a piece: its height, the ground's slope along x and z, and how much of it shows. */
export const COVER_STAND_FLOATS = 4;

/** Columns of the ground a side. */
const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

/** `landform.ts`' mark for a pair of rows whose quads are not drawn. */
const LEFT_OUT = 1;

/** One row's reading at a piece's offset. */
const rowRead = { x: 0, y: 0, z: 0, slope: 0, found: false };

/** The ground of row `row`, on `side`, at `offset` metres from the centreline. */
function readRow(mesh: TerrainMesh, row: number, side: number, offset: number): void {
  const { vertices, fields } = mesh;
  const first = row * 2 * COLUMNS + side * COLUMNS;
  rowRead.found = false;
  for (let column = 0; column + 1 < COLUMNS; column += 1) {
    const inner = Math.abs(fields[(first + column) * 2 + 1] as number);
    const outer = Math.abs(fields[(first + column + 1) * 2 + 1] as number);
    if (offset > outer) continue;
    if (offset < inner || !(outer > inner)) return;
    const t = (offset - inner) / (outer - inner);
    const a = (first + column) * 3;
    const b = a + 3;
    rowRead.x = (vertices[a] as number) * (1 - t) + (vertices[b] as number) * t;
    rowRead.y = (vertices[a + 1] as number) * (1 - t) + (vertices[b + 1] as number) * t;
    rowRead.z = (vertices[a + 2] as number) * (1 - t) + (vertices[b + 2] as number) * t;
    rowRead.slope = ((vertices[b + 1] as number) - (vertices[a + 1] as number)) / (outer - inner);
    rowRead.found = true;
    return;
  }
}

/**
 * Each piece of `pieces` on this frame's ground: {@link COVER_STAND_FLOATS}
 * floats a piece into `into` — its height, the ground's slope there along
 * the frame's `x` and `z`, and how much of it shows (0 hidden, 1 whole).
 *
 * The height is read where the piece is in the ROUTE's frame: between the two
 * rows of the mesh either side of its distance, each at the piece's own
 * offset between that row's columns. It is the mesh's own vertices, so the
 * piece moves with the ground as the rows slide.
 *
 * A piece shows nothing where its distance is outside the mesh, where the
 * quads between its rows are not drawn (`TerrainMesh.undrawn`), where the
 * ground at its place is drawn further than {@link COVER_MISPLACED_METRES}
 * from where the piece was planned, or where the rows close up
 * ({@link COVER_PINCHED_SHARE}).
 *
 * Allocates nothing.
 */
export function standCover(
  mesh: TerrainMesh,
  pieces: readonly CoverPiece[],
  into: Float32Array,
): void {
  const { fields, rows, undrawn } = mesh;
  const stride = 2 * COLUMNS * 2;
  // Which of a row's two sides holds a positive offset.
  const positive = rows > 0 && (fields[1 * 2 + 1] as number) >= 0 ? 0 : 1;
  for (let at = 0; at < pieces.length; at += 1) {
    const piece = pieces[at] as CoverPiece;
    const out = at * COVER_STAND_FLOATS;
    into[out] = 0;
    into[out + 1] = 0;
    into[out + 2] = 0;
    into[out + 3] = 0;
    if (rows < 2) continue;
    const along = piece.along;
    if (along < (fields[0] as number) || along > (fields[(rows - 1) * stride] as number)) continue;
    // The last row at or before the piece.
    let low = 0;
    let high = rows - 2;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((fields[middle * stride] as number) <= along) low = middle;
      else high = middle - 1;
    }
    if (undrawn?.[low] === LEFT_OUT) continue;
    const from = fields[low * stride] as number;
    const to = fields[(low + 1) * stride] as number;
    if (!(to > from)) continue;
    const side = piece.lateral >= 0 ? positive : 1 - positive;
    const offset = Math.abs(piece.lateral);
    readRow(mesh, low, side, offset);
    if (!rowRead.found) continue;
    const x0 = rowRead.x;
    const y0 = rowRead.y;
    const z0 = rowRead.z;
    const slope0 = rowRead.slope;
    readRow(mesh, low + 1, side, offset);
    if (!rowRead.found) continue;
    const t = (along - from) / (to - from);
    const off = Math.hypot(
      x0 + (rowRead.x - x0) * t - piece.x,
      z0 + (rowRead.z - z0) * t - piece.z,
    );
    const [whole, gone] = COVER_MISPLACED_METRES;
    if (off >= gone) continue;
    const run = Math.hypot(rowRead.x - x0, rowRead.z - z0);
    const [open, pinched] = COVER_PINCHED_SHARE;
    const p = Math.min(1, Math.max(0, (run / (to - from) - pinched) / (open - pinched)));
    if (p <= 0) continue;
    const alongSlope = (rowRead.y - y0) / run;
    // Outward from the road, turned to the side the offset is signed on.
    const acrossSlope = (slope0 + (rowRead.slope - slope0) * t) * (piece.lateral >= 0 ? 1 : -1);
    // The road's normal is its tangent turned a quarter: (−tz, tx).
    into[out] = y0 + (rowRead.y - y0) * t;
    into[out + 1] = alongSlope * piece.tangentX + acrossSlope * -piece.tangentZ;
    into[out + 2] = alongSlope * piece.tangentZ + acrossSlope * piece.tangentX;
    const s = Math.min(1, Math.max(0, (off - whole) / (gone - whole)));
    into[out + 3] = (1 - s * s * (3 - 2 * s)) * p * p * (3 - 2 * p);
  }
}

/* ============================================================================
 * THE ATLAS
 * ========================================================================== */

/**
 * One tile of the atlas, in texels: **256** across and **128** up. A standing
 * tile is wider than tall, and a lying one is seen so nearly edge-on that the
 * texels it is short of along the road are never missed.
 */
export const COVER_TILE_PIXELS: readonly [number, number] = [256, 128];

/** How many tiles lie in a row of the atlas: **4**, so {@link COVER_TILES}' thirteen, three of them two cells wide, fill four rows. */
export const COVER_ATLAS_COLUMNS = 4;

/** How many rows of tiles the atlas has. */
export const COVER_ATLAS_ROWS = Math.ceil(coverCellOf(COVER_TILES.length) / COVER_ATLAS_COLUMNS);

/**
 * The texels `process_ground_cover.py` §`MARGIN` clears at EVERY edge of a
 * tile: **4**. So eight clear texels lie between one tile's plants and the
 * next's, across and up, and a tuft's top row never samples the foot of the
 * flowers in the tile above it down to the mip level a card thirty metres
 * off is drawn at.
 *
 * @unwired the asset pipeline's (`process_ground_cover.py` §`MARGIN`), which clears them; the view draws the made picture, and `ground-cover.test.ts` holds the script's number to this one
 */
export const COVER_TILE_MARGIN_PIXELS = 4;

/**
 * The atlas's bytes on the GPU, every mip level, as the tablet holds it:
 * a byte a texel (`realistic-budget.ts` §`DEVICE_BYTES_PER_TEXEL`, ETC2 with
 * alpha) and a third more for the mip levels.
 *
 * @test-facing held to `realistic-budget.ts` §`REALISTIC_GROUND_COVER_BYTES` by `ground-cover.test.ts` and `realistic-budget.test.ts`; nothing in the product asks what its atlas weighs
 */
export function coverAtlasBytes(): number {
  const texels =
    COVER_TILE_PIXELS[0] * COVER_ATLAS_COLUMNS * COVER_TILE_PIXELS[1] * COVER_ATLAS_ROWS;
  return Math.ceil((texels * 4) / 3);
}
