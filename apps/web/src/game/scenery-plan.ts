// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which tree, bush, rock seat and boundary the realistic world draws WHERE —
 * #3252, under [ADR 0099](../../../../docs/adr/0099-model-sources-for-modern-buildings-trees-and-track-and-what-a-new-model-owes.md).
 *
 * ## A setting, and what grows in it
 *
 * `scatter.ts` knows what the ground is where a ride has map data — a wood,
 * its edge, a field's hedgerow, open pasture, a park — and until #3252 the
 * renderer threw that away: an item carried a kind and a variant slot, and
 * every broadleaf anywhere was one of the same four shapes. An item now
 * carries its {@link ScenerySetting}, and this file says which shape each
 * slot of each kind is drawn as there ({@link shapeNameFor}). So a hedgerow
 * is field maples and thorn, a park is limes and poplars, and a wood is still
 * the forest it was.
 *
 * ## ⚠️ `wild` is the world as it was, shape for shape
 *
 * An item with no setting — every item of a ride with no map data, the
 * stylised world's, the browser gate's wooded and village views — is `wild`,
 * and `wild`'s tables are exactly what `variant % count` gave before #3252
 * (`scenery-plan.test.ts` holds that against `realistic-assets.ts`). No size
 * or shape there moved, so no figure the gate measures there did.
 *
 * ## ⚠️ No setting draws more shapes of a tree or a bush than `wild` does
 *
 * A shape is a draw call a level (`realistic-budget.ts`
 * §`REALISTIC_WOODED_DRAW_CALLS`). The trees' full and middle levels are
 * bounded by `tree-levels.ts`' slots whatever the number of shapes, and a
 * grown tree's far band is its host's impostor mesh (`grown-trees.ts`), so
 * the trees' worst frame makes the calls it made. A shrub is a call a shape
 * among the nearest eight: each setting names at most two, as `wild` does,
 * and a frame that straddles two settings can draw one or two more.
 * `scenery-plan.test.ts` holds the per-setting count.
 *
 * ## More bushes and rocks, by the ground — #4669
 *
 * Four scanned bushes — a round one, an upright one, a fern and a flowering
 * one — and five scanned rocks join the two shrubs and the boulder
 * (`tools/realistic/sources.ts` §`SHRUB_SCANS`, §`ROCK_SCANS`). Each setting
 * still names two bushes, so a frame draws the shrub calls it drew. A ROCK is
 * now planned by its setting too ({@link ROCK_PLAN}): a wood's floor has
 * mossy rocks, farmland grey field stones and groups of them, and each
 * mapped setting names at most {@link ROCK_SHAPES_A_SETTING} — one call more
 * than `wild`'s one boulder, among the nearest twelve, each rock lighter than
 * the boulder. `wild` is still the boulder alone.
 *
 * A tender bush is not grown in the boreal belt ({@link regionalVariant}),
 * a bush that sheds its leaves turns with the broadleaves in autumn
 * ({@link turnsInAutumnShape}), and a tree or a bush away from a street or a
 * garden leans a little ({@link instanceLean}).
 *
 * ## Seven kinds of committed tree, three shapes of each — #4640
 *
 * The owner's complaint was large, flat, cut-out leaves, and the trees that
 * had them were the four GROWN ones — a lime, a field maple, a poplar and a
 * spruce, each a few hundred cards of five or six drawn leaves. No setting
 * plants one now. Every tree a setting names is a committed one
 * (`tools/realistic/generated-trees.ts`): the oak, the hornbeam and the fir
 * made again with small leaves in dense sprigs and lit as one crown, and a
 * maple, a birch, a pine and a tall narrow street tree beside them, three
 * seeds of each.
 *
 * ⚠️ **A distant picture is a draw call, and there is one a SPECIES**: the
 * first seed's, which the other two are drawn far off as, each at its own
 * height (`realistic-assets.ts` §`RealisticModel.distantAs`). So the far
 * band draws at most seven meshes however many settings a frame crosses —
 * it drew six, one a tree, when the grown trees borrowed a committed tree's
 * picture — and the world with no map draws three fewer than it did. A
 * setting still names no more shapes than `wild` does, four broadleaves and
 * two conifers, so the three shapes of a kind are shared out over the
 * settings rather than all planted in each.
 *
 * ## By region — #3321
 *
 * A planted item carries how exposed its place is ({@link exposureOf}): the
 * last stretch below the tree line, and the far north. {@link drawnScale}
 * draws a tree or a bush there smaller and wind-cut ({@link REGION_SHRINK}),
 * and past {@link BOREAL_LATITUDE_DEGREES} a setting's conifers are its pine
 * where it grows one ({@link regionalVariant}; its spruce until #4640).
 * Neither touches `wild`, and every place the browser gate draws is lowland,
 * below 55°, where both are nothing.
 *
 * ## Seeded, by where an item stands
 *
 * {@link ageScale}, {@link instanceBuild} and {@link rockSeat} are hashed
 * from an item's position with `seeded.ts`, each on a stream of its own, as
 * `instance-tint.ts` §`packedInstanceTint` is (#621): the same on every
 * frame, on lap two and on the next ride, and costing no geometry, no
 * texture and no draw call.
 *
 * Pure: no rendering library, no file, no network.
 */

import { mixInto, uniformFrom } from './seeded';

/**
 * Where an item stands, as `scatter.ts` reads it off the ride's land-class
 * mask (#1542's plantings):
 *
 * - `wild` — no map data here: the procedural world, as it was;
 * - `open` — mapped, and no land use says what it is: unclassified countryside;
 * - `wood`, `wood-edge` — a mapped wood, and the scrubby strip at its edge;
 * - `hedgerow`, `pasture` — a mapped field's roadside or edge, and its open middle;
 * - `park` — a mown park, a cemetery, a playground, a golf course's stand;
 * - `street` — a town's pavement, where #3319's street trees stand
 *   (`street-trees.ts`): never read off the mask, which calls a town
 *   built-up and grows nothing there. Since the owner's ruling of 2026-12-02
 *   on PR #3578, a mapped town road's verge too, where it has no pavement
 *   (`town-trees.ts`);
 * - `garden` — the open ground round a mapped house on residential land,
 *   where `town-trees.ts` plants a few trees, and since #4385 shrubs, and
 *   round a mapped town's procedural lot (`lot-gardens.ts`): built-up too, so
 *   never read off the mask either.
 */
export type ScenerySetting =
  'wild' | 'open' | 'wood' | 'wood-edge' | 'hedgerow' | 'pasture' | 'park' | 'street' | 'garden';

/** Every setting, in a fixed order. */
export const SCENERY_SETTINGS: readonly ScenerySetting[] = [
  'wild',
  'open',
  'wood',
  'wood-edge',
  'hedgerow',
  'pasture',
  'park',
  'street',
  'garden',
];

/** The kinds this file plans: the four the realistic world has shapes for. */
export type PlannedKind = 'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'rock';

/** How many variant slots a table has: `scatter.ts` §`SCATTER_VARIANT_SLOTS`. */
export const PLAN_SLOTS = 6;

/**
 * One kind of tree or bush: what it reads as, the shapes it is drawn as, and
 * how it is made. `committed` shapes are files under `public/realistic/`
 * (`realistic-assets.ts`); `grown` ones are generated in code when the world
 * loads (`grown-trees.ts`), which adds no file to the build.
 */
export interface ScenerySpecies {
  readonly id: string;
  readonly kind: Exclude<PlannedKind, 'rock'>;
  readonly words: string;
  readonly making: 'committed' | 'grown';
  /** Its shapes, by `RealisticShape.name`. */
  readonly shapes: readonly string[];
  /**
   * #4669: a BUSH whose leaves turn in autumn, as every broadleaf tree's do
   * (`three-renderer.ts` §`withAutumn`). Absent on the three bushes that
   * came before it, which are drawn green all year as they were.
   */
  readonly turns?: true;
  /**
   * #4669: a bush that does not grow in the boreal belt — past
   * {@link BOREAL_LATITUDE_DEGREES} its slot is the setting's hardy bush.
   * @see regionalVariant
   */
  readonly tender?: true;
}

/**
 * Every tree and bush species the realistic world draws: **seven trees** —
 * five broadleaves and two conifers, every one committed, three shapes each
 * (#4640) — and **seven bushes**, four of them #4669's scans.
 *
 * ⚠️ **Until #4640 four of the trees were GROWN in code** — a lime, a field
 * maple, a poplar and a spruce (`grown-trees.ts`) — and a reviewer who
 * remembers `grown_lime` on a street is reading the old file. They are still
 * in `grown-trees.ts` §`GROWN_SPECIES`, and no setting plants one: the two
 * grown BUSHES are the only grown shapes a frame draws.
 */
export const SCENERY_SPECIES: readonly ScenerySpecies[] = [
  {
    id: 'oak',
    kind: 'tree-broadleaf',
    words: 'a broad, spreading crown on a short, stout trunk',
    making: 'committed',
    shapes: ['generated_oak_a', 'generated_oak_b', 'generated_oak_c'],
  },
  {
    id: 'hornbeam',
    kind: 'tree-broadleaf',
    words: 'a tall, narrow crown of ascending limbs on a smooth grey stem',
    making: 'committed',
    shapes: ['generated_hornbeam_a', 'generated_hornbeam_b', 'generated_hornbeam_c'],
  },
  {
    id: 'maple',
    kind: 'tree-broadleaf',
    words: 'a rounded, dense crown on a clean trunk: a park and hedgerow tree',
    making: 'committed',
    shapes: ['generated_maple_a', 'generated_maple_b', 'generated_maple_c'],
  },
  {
    id: 'birch',
    kind: 'tree-broadleaf',
    words: 'a slender pale stem under a light, open crown of hanging twigs',
    making: 'committed',
    shapes: ['generated_birch_a', 'generated_birch_b', 'generated_birch_c'],
  },
  {
    id: 'plane',
    kind: 'tree-broadleaf',
    words: 'a tall, narrow crown of upswept limbs over a clear, pale mottled stem: a street tree',
    making: 'committed',
    shapes: ['generated_plane_a', 'generated_plane_b', 'generated_plane_c'],
  },
  {
    id: 'fir',
    kind: 'tree-conifer',
    words: 'a narrow cone of drooping boughs on one straight stem',
    making: 'committed',
    shapes: ['generated_fir_a', 'generated_fir_b', 'generated_fir_c'],
  },
  {
    id: 'pine',
    kind: 'tree-conifer',
    words: 'a bare stem under a high crown of upswept boughs and brushes of long needles',
    making: 'committed',
    shapes: ['generated_pine_a', 'generated_pine_b', 'generated_pine_c'],
  },
  {
    id: 'scrub',
    kind: 'shrub',
    words: 'a ragged wild shrub',
    making: 'committed',
    shapes: ['shrub_02_a', 'shrub_02_c'],
  },
  {
    id: 'thorn',
    kind: 'shrub',
    words: 'a dense, rounded thorn bush: a hedgerow bush',
    making: 'grown',
    shapes: ['grown_thorn'],
    // #4886: a hawthorn's leaves turn before they fall, as every broadleaf's do.
    turns: true,
  },
  {
    id: 'laurel',
    kind: 'shrub',
    words: 'a compact evergreen dome: a park and garden bush',
    making: 'grown',
    shapes: ['grown_laurel'],
  },
  // #4669: four scanned bushes, each named for its HABIT, as a grown species
  // is named for its form: the scans are southern African plants and a fern,
  // and what the plan wants of each is its shape. The round bush and the
  // upright one are two objects of one scan, a low dome and a column.
  {
    id: 'round-bush',
    kind: 'shrub',
    words: 'a compact, rounded bush: open country and hedgerows',
    making: 'committed',
    shapes: ['othonna_cerarioides_g'],
  },
  {
    id: 'upright-bush',
    kind: 'shrub',
    words: 'a dense, upright evergreen column: pasture',
    making: 'committed',
    shapes: ['othonna_cerarioides_d'],
  },
  {
    id: 'fern',
    kind: 'shrub',
    words: 'a low, spreading rosette of fronds: a wood’s floor and its edge',
    making: 'committed',
    shapes: ['fern_02_b'],
    turns: true,
    tender: true,
  },
  {
    id: 'flowering-bush',
    kind: 'shrub',
    words: 'broad leaves under yellow flower heads: a park',
    making: 'committed',
    shapes: ['didelta_spinosa_small'],
    turns: true,
    tender: true,
  },
];

const BOULDER = 'boulder_01';
const MOSS_SLAB = 'rock_moss_slab';
const MOSS_BLOCK = 'rock_moss_block';
const FIELD_LOW = 'rock_field_low';
const FIELD_BLOCK = 'rock_field_block';
const STONE_GROUP = 'rock_stone_group';

/** A table: the shape each of the {@link PLAN_SLOTS} variant slots is drawn as. */
type Slots = readonly [string, string, string, string, string, string];

const OAK_A = 'generated_oak_a';
const OAK_B = 'generated_oak_b';
const OAK_C = 'generated_oak_c';
const HORNBEAM_A = 'generated_hornbeam_a';
const HORNBEAM_B = 'generated_hornbeam_b';
const HORNBEAM_C = 'generated_hornbeam_c';
const MAPLE_A = 'generated_maple_a';
const MAPLE_B = 'generated_maple_b';
const MAPLE_C = 'generated_maple_c';
const BIRCH_A = 'generated_birch_a';
const BIRCH_B = 'generated_birch_b';
const BIRCH_C = 'generated_birch_c';
const PLANE_A = 'generated_plane_a';
const PLANE_B = 'generated_plane_b';
const PLANE_C = 'generated_plane_c';
const FIR_A = 'generated_fir_a';
const FIR_B = 'generated_fir_b';
const FIR_C = 'generated_fir_c';
const PINE_A = 'generated_pine_a';
const PINE_B = 'generated_pine_b';
const PINE_C = 'generated_pine_c';
const SCRUB_A = 'shrub_02_a';
const SCRUB_C = 'shrub_02_c';
const THORN = 'grown_thorn';
const LAUREL = 'grown_laurel';
const ROUND = 'othonna_cerarioides_g';
const UPRIGHT = 'othonna_cerarioides_d';
const FERN = 'fern_02_b';
const FLOWERING = 'didelta_spinosa_small';

/** The forest, as `variant % 4`, `% 2` and `% 2` drew it before #3252. */
const FOREST: Readonly<Record<Exclude<PlannedKind, 'rock'>, Slots>> = {
  'tree-broadleaf': [OAK_A, HORNBEAM_A, OAK_C, HORNBEAM_C, OAK_A, HORNBEAM_A],
  'tree-conifer': [FIR_A, FIR_B, FIR_A, FIR_B, FIR_A, FIR_B],
  shrub: [SCRUB_A, SCRUB_C, SCRUB_A, SCRUB_C, SCRUB_A, SCRUB_C],
};

/**
 * What each slot of each kind is drawn as in each setting. A table and not a
 * rule, so that what a hedgerow is can be read here and changed here.
 *
 * #4640: every tree named is a committed one, and each setting names at most
 * four broadleaf shapes and two conifer shapes, as `wild` does. The three
 * shapes of a kind stand together where the kind is the setting's own — a
 * hedgerow's maples, a pasture's oaks, a wood's edge of birches, a street's
 * planes — so that neighbours of one kind differ; `scenery-plan.test.ts`
 * holds that every one of the twenty-one shapes is planted somewhere.
 */
export const SCENERY_PLAN: Readonly<
  Record<ScenerySetting, Readonly<Record<Exclude<PlannedKind, 'rock'>, Slots>>>
> = {
  wild: FOREST,
  // A mapped wood is the forest too: plantations and old woodland alike, in
  // the third oak and hornbeam and the third fir, which `wild` does not draw.
  // #4669: with ferns on its floor, among the scrub.
  wood: {
    'tree-broadleaf': [OAK_B, HORNBEAM_B, OAK_C, HORNBEAM_C, OAK_B, HORNBEAM_B],
    'tree-conifer': [FIR_A, FIR_C, FIR_A, FIR_C, FIR_A, FIR_C],
    shrub: [FERN, SCRUB_A, FERN, SCRUB_A, FERN, SCRUB_A],
  },
  open: {
    'tree-broadleaf': [OAK_A, MAPLE_A, BIRCH_A, OAK_B, MAPLE_A, BIRCH_A],
    'tree-conifer': [FIR_A, PINE_A, FIR_A, PINE_A, FIR_A, PINE_A],
    shrub: [THORN, ROUND, THORN, ROUND, THORN, ROUND],
  },
  'wood-edge': {
    'tree-broadleaf': [BIRCH_A, BIRCH_B, HORNBEAM_B, BIRCH_C, BIRCH_A, BIRCH_B],
    'tree-conifer': [PINE_B, FIR_C, PINE_B, FIR_C, PINE_B, FIR_C],
    shrub: [THORN, FERN, THORN, FERN, THORN, THORN],
  },
  hedgerow: {
    'tree-broadleaf': [MAPLE_A, OAK_C, MAPLE_B, MAPLE_C, OAK_C, MAPLE_B],
    'tree-conifer': [PINE_C, FIR_B, PINE_C, FIR_B, PINE_C, FIR_B],
    shrub: [THORN, THORN, ROUND, THORN, THORN, ROUND],
  },
  pasture: {
    'tree-broadleaf': [OAK_A, OAK_B, OAK_C, OAK_A, BIRCH_C, OAK_B],
    'tree-conifer': [PINE_A, PINE_C, PINE_A, PINE_C, PINE_A, PINE_C],
    shrub: [THORN, UPRIGHT, THORN, UPRIGHT, THORN, UPRIGHT],
  },
  park: {
    'tree-broadleaf': [MAPLE_B, PLANE_B, MAPLE_C, OAK_B, MAPLE_B, PLANE_B],
    'tree-conifer': [PINE_B, PINE_C, PINE_B, PINE_C, PINE_B, PINE_C],
    shrub: [LAUREL, FLOWERING, LAUREL, LAUREL, FLOWERING, LAUREL],
  },
  // #3319, #4640: a town's pavement — the street tree, its three shapes in
  // turn. Only broadleaves are planted there (`street-trees.ts`); the other
  // two kinds are the park's, for the type.
  street: {
    'tree-broadleaf': [PLANE_A, PLANE_B, PLANE_C, PLANE_A, PLANE_B, PLANE_C],
    'tree-conifer': [PINE_B, PINE_C, PINE_B, PINE_C, PINE_B, PINE_C],
    shrub: [LAUREL, LAUREL, THORN, LAUREL, LAUREL, THORN],
  },
  // The owner's ruling of 2026-12-02 on PR #3578: a house's garden — a maple,
  // a birch, a hornbeam and now and then an oak, every one a shape a park or
  // the open countryside already draws. Only broadleaves are planted there
  // (`town-trees.ts`), and since #4385 a laurel or a thorn as its shrubs
  // (`town-trees.ts`, `lot-gardens.ts`); the conifers are the park's, for the type.
  // ⚠️ #4669 left a street's and a garden's bushes as they were: #4385 sized a
  // garden's bush to those two shapes — knee-high to shoulder-high at
  // `town-trees.ts` §`GARDEN_SHRUB_SCALE` — and a scanned bush fitted to the
  // same 1.6 m stands up to 2.4 m at the top of that scale.
  garden: {
    'tree-broadleaf': [MAPLE_C, BIRCH_A, HORNBEAM_A, MAPLE_C, OAK_A, BIRCH_A],
    'tree-conifer': [PINE_B, PINE_C, PINE_B, PINE_C, PINE_B, PINE_C],
    shrub: [LAUREL, LAUREL, THORN, LAUREL, LAUREL, THORN],
  },
};

/**
 * The most rock shapes a setting names: **2** — #4669. A rock is a call a
 * shape among the nearest twelve (`realistic-budget.ts`
 * §`REALISTIC_NEAR_MESHES`), so a mapped frame draws at most one rock call
 * more than the one it drew, and `wild` none more.
 *
 * @test-facing the bound `scenery-plan.test.ts` §"#4669" holds
 * {@link ROCK_PLAN}'s tables to; nothing in the product reads a count
 */
export const ROCK_SHAPES_A_SETTING = 2;

/**
 * Which rock each slot is drawn as in each setting — #4669's "matching the
 * ground they stand on": mossy rocks on a wood's floor, grey field stones
 * and groups of small stones on farmland, the lichened boulder and a grey
 * block in open country and a park kept as a nature reserve. `wild` is the
 * boulder in every slot, as every rock was before #4669. A street and a
 * garden grow no rock (`scatter.ts`); theirs are the open country's, for
 * the type.
 *
 * On mapped farmland and in a mapped wood a rock is a STONE, drawn at half
 * its size and never in the nearest bands (`scatter.ts` §`STONE_SCALE`, the
 * owner's ruling of 2026-10-24), so a wood's mossy block stands about half a
 * metre to a metre tall and a field's group of stones is ankle-high.
 */
export const ROCK_PLAN: Readonly<Record<ScenerySetting, Slots>> = {
  wild: [BOULDER, BOULDER, BOULDER, BOULDER, BOULDER, BOULDER],
  open: [BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK],
  wood: [MOSS_SLAB, MOSS_BLOCK, MOSS_SLAB, MOSS_BLOCK, MOSS_SLAB, MOSS_BLOCK],
  'wood-edge': [MOSS_BLOCK, STONE_GROUP, MOSS_BLOCK, STONE_GROUP, MOSS_BLOCK, MOSS_BLOCK],
  hedgerow: [STONE_GROUP, FIELD_LOW, STONE_GROUP, FIELD_LOW, STONE_GROUP, STONE_GROUP],
  pasture: [FIELD_LOW, STONE_GROUP, FIELD_LOW, FIELD_LOW, STONE_GROUP, FIELD_LOW],
  park: [BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK],
  street: [BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK],
  garden: [BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK, BOULDER, FIELD_BLOCK],
};

/** An item's variant folded into the slots, as `three-renderer.ts` §`variantOf` folds one. */
function slotOf(variant: number): number {
  const wanted = Number.isInteger(variant) ? variant : 0;
  return ((wanted % PLAN_SLOTS) + PLAN_SLOTS) % PLAN_SLOTS;
}

/** The shape a `kind` in a `setting` is drawn as, for an item's `variant`. */
export function shapeNameFor(
  kind: PlannedKind,
  setting: ScenerySetting | undefined,
  variant: number,
): string {
  if (kind === 'rock') return ROCK_PLAN[setting ?? 'wild'][slotOf(variant)] as string;
  return SCENERY_PLAN[setting ?? 'wild'][kind][slotOf(variant)] as string;
}

/**
 * Whether a bush's shape turns in autumn — #4669: a species marked
 * {@link ScenerySpecies.turns}. `three-renderer.ts` teaches such a shape's
 * materials the broadleaves' autumn; every tree is taught by its kind, and
 * the evergreen bushes stay green. The thorn sheds its leaves and turns too (#4886).
 */
export function turnsInAutumnShape(shape: string): boolean {
  const species = speciesOfShape(shape);
  return species?.kind === 'shrub' && species.turns === true;
}

/** The species a shape is of, or `undefined` for a shape this file does not name. */
export function speciesOfShape(shape: string): ScenerySpecies | undefined {
  return SPECIES_OF_SHAPE.get(shape);
}

/**
 * Whether any setting plants `shape` — #4640. A species grown in code that
 * no setting plants is not grown at load, and its maps are not fetched
 * (`three-renderer.ts`): the lime, the field maple, the poplar and the
 * spruce, since the committed kinds took their places.
 */
export function isPlantedShape(shape: string): boolean {
  return PLANTED_SHAPES.has(shape);
}

/** Each shape's species, looked up and not searched for: a frame asks for every item. */
const SPECIES_OF_SHAPE: ReadonlyMap<string, ScenerySpecies> = new Map(
  SCENERY_SPECIES.flatMap((species) => species.shapes.map((shape) => [shape, species] as const)),
);

/** Every shape some setting plants: {@link isPlantedShape}'s. */
const PLANTED_SHAPES: ReadonlySet<string> = new Set([
  ...Object.values(SCENERY_PLAN).flatMap((kinds) => Object.values(kinds).flat()),
  ...Object.values(ROCK_PLAN).flat(),
]);

/**
 * The species a setting grows of one kind, each once, in slot order.
 *
 * @test-facing held by `scenery-plan.test.ts`, which reads what each setting
 * grows off it; a frame asks {@link shapeNameFor} through {@link slotTable}
 */
export function speciesIn(
  setting: ScenerySetting,
  kind: Exclude<PlannedKind, 'rock'>,
): readonly ScenerySpecies[] {
  const found: ScenerySpecies[] = [];
  for (const shape of SCENERY_PLAN[setting][kind]) {
    const species = speciesOfShape(shape);
    if (species !== undefined && !found.includes(species)) found.push(species);
  }
  return found;
}

/**
 * The indices into `shapes` (a loaded world's shapes of one kind, by name)
 * that each slot of `setting` is drawn as — or `undefined` when the world
 * does not hold every shape the table names: a world loaded from the scans
 * (`realistic-assets.ts` §`RealisticTrees`), or a test's. Its caller then
 * folds the variant into what it has, as every world did before #3252.
 */
export function slotTable(
  kind: PlannedKind,
  setting: ScenerySetting,
  shapes: readonly string[],
): readonly number[] | undefined {
  const table: number[] = [];
  for (let slot = 0; slot < PLAN_SLOTS; slot += 1) {
    const index = shapes.indexOf(shapeNameFor(kind, setting, slot));
    if (index < 0) return undefined;
    table.push(index);
  }
  return table;
}

/** A range a seeded number is drawn from, lowest then highest. */
export type Range = readonly [number, number];

/**
 * How much bigger than its kind's fitted size a species stands in a setting —
 * its AGE there: a lone field oak is old and big, a hedgerow maple is cut
 * back, a park's plane is a specimen. Multiplies `ScatterItem.scale`, which
 * already spreads every item 0.7 to 1.4 (`scatter.ts`).
 *
 * ⚠️ `wild` and `wood` have no entry and are 1, exactly: the forest is the
 * size it was. The most any entry reaches is {@link AGE_SCALE_HIGHEST}.
 */
export const AGE_SCALE: Readonly<Partial<Record<ScenerySetting, Readonly<Record<string, Range>>>>> =
  {
    open: { oak: [1, 1.35], maple: [0.85, 1.15], pine: [0.9, 1.25] },
    'wood-edge': { birch: [0.8, 1.1], thorn: [0.9, 1.3], pine: [0.8, 1.1] },
    hedgerow: { maple: [0.8, 1.15], oak: [1.05, 1.4], thorn: [0.9, 1.35] },
    pasture: { oak: [1.2, 1.5], birch: [0.9, 1.2] },
    park: { maple: [1.15, 1.5], plane: [1.3, 1.5], oak: [1.1, 1.4] },
    // #3319: a street tree is planted young and kept in bounds.
    street: { plane: [0.85, 1.1] },
    // A garden tree is kept in bounds as a street tree is, a little bigger.
    garden: {
      maple: [0.9, 1.15],
      birch: [0.9, 1.15],
      hornbeam: [0.9, 1.1],
      oak: [0.9, 1.2],
    },
  };

/**
 * The most {@link ageScale} returns: **1.5**. Every guard that clears an
 * item reads {@link drawnScale}, which carries it.
 */
export const AGE_SCALE_HIGHEST = 1.5;

/** The seeds of this file's hashes — each its own, as `instance-tint.ts` §`TINT_SEED` is. */
const AGE_SEED = 0x3252_a6e5;
const BUILD_SEED = 0x3252_b01d;
const SEAT_SEED = 0x3252_5ea7;
const LEAN_SEED = 0x4669_1ea2;

/** Where an item stands, to a sixteenth of a metre: `instance-tint.ts`' key. */
const KEY_STEPS_PER_METRE = 16;

function keyOf(seed: number, x: number, z: number): number {
  return mixInto(
    mixInto(seed, Math.round(x * KEY_STEPS_PER_METRE)),
    Math.round(z * KEY_STEPS_PER_METRE),
  );
}

const lerp = (range: Range, share: number): number => range[0] + (range[1] - range[0]) * share;

/**
 * How big the item standing at `(x, z)` is drawn, of its fitted size: its
 * species' {@link AGE_SCALE} in its setting, by a hash of where it stands.
 * 1 where the setting or the species has no entry.
 */
export function ageScale(
  setting: ScenerySetting | undefined,
  shape: string,
  x: number,
  z: number,
): number {
  if (setting === undefined) return 1;
  const species = speciesOfShape(shape);
  const range = species === undefined ? undefined : AGE_SCALE[setting]?.[species.id];
  if (range === undefined) return 1;
  return Math.min(AGE_SCALE_HIGHEST, lerp(range, uniformFrom(keyOf(AGE_SEED, x, z), 0)));
}

/** How far an instance's height and girth may each move from its size: ±8 % and ±10 %. */
export const BUILD_BOUND = { height: 0.08, girth: 0.1 } as const;

/** One instance's build. @see instanceBuild */
export interface InstanceBuild {
  /** What its height is multiplied by. */
  readonly height: number;
  /** What its width, both ways, is multiplied by. */
  readonly girth: number;
}

/**
 * The build of the item standing at `(x, z)`: a little taller or shorter and
 * a little stouter or slimmer than the next one, each from its own stream, so
 * that two trees of one shape at one scale are still not copies. Written into
 * `out`, which is returned: a frame calls it for every item it draws.
 *
 * ⚠️ `wild` — no setting — is `1, 1`: the procedural world is drawn as it was.
 */
export function instanceBuild(
  setting: ScenerySetting | undefined,
  x: number,
  z: number,
  out: { height: number; girth: number },
): InstanceBuild {
  if (setting === undefined || setting === 'wild') {
    out.height = 1;
    out.girth = 1;
    return out;
  }
  const key = keyOf(BUILD_SEED, x, z);
  out.height = 1 + (2 * uniformFrom(key, 0) - 1) * BUILD_BOUND.height;
  out.girth = 1 + (2 * uniformFrom(key, 1) - 1) * BUILD_BOUND.girth;
  return out;
}

/** What {@link drawnScale} reads of an item. */
export interface ScaledItem {
  readonly kind: string;
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly variant: number;
  readonly setting?: ScenerySetting;
  /** #3321: how exposed the place it grows in is, 0 to 1. @see exposureOf */
  readonly exposure?: number;
}

/** How big an item is drawn, of its kind's fitted size: across, both ways in plan, and up. */
export interface DrawnScale {
  readonly across: number;
  readonly up: number;
}

const PLANNED: ReadonlySet<string> = new Set(['tree-broadleaf', 'tree-conifer', 'shrub', 'rock']);
/** #3321: what a region's exposure shrinks — what grows, and never a rock. */
const GROWING: ReadonlySet<string> = new Set(['tree-broadleaf', 'tree-conifer', 'shrub']);
const BUILD_SCRATCH = { height: 1, girth: 1 };
const SCALE_SCRATCH = { across: 1, up: 1 };

/**
 * How big an item is DRAWN, of its kind's fitted size — its `scale`, its
 * species' age in its setting ({@link ageScale}), its own build
 * ({@link instanceBuild}) and, since #3321, its region's exposure
 * ({@link regionScale}), together.
 *
 * ⚠️ **The one statement of it, and every reader takes it from here** —
 * #3252's review: the renderer sized a tree by all three while the guards
 * that keep it out of the camera, off a side road and in the ranking read
 * `scale` alone, so a park's lime drawn 1.5 × 1.1 times wider than its
 * clearance could stand across a driveway. `three-renderer.ts`
 * §`RealisticVegetationBelt` draws by this, `near-field.ts` §`intrudes` and
 * §`shapeMeets` cut by it, and `scene.ts` §`sideRoadNaturalMargin` clears by
 * it. A structure, a post and every item with no setting is its `scale`,
 * both ways.
 *
 * The species is the one the PLAN names for the item's slot
 * ({@link shapeNameFor}), whatever shapes a world holds, so a guard that has
 * no world to ask reads the same number the renderer does.
 *
 * ⚠️ Returns ONE object, rewritten by the next call: read it before calling
 * again. A frame calls this for every item, and allocates nothing.
 */
export function drawnScale(item: ScaledItem): DrawnScale {
  if (item.setting === undefined || !PLANNED.has(item.kind)) {
    SCALE_SCRATCH.across = item.scale;
    SCALE_SCRATCH.up = item.scale;
    return SCALE_SCRATCH;
  }
  const shape = shapeNameFor(item.kind as PlannedKind, item.setting, item.variant);
  const aged = item.scale * ageScale(item.setting, shape, item.x, item.z);
  const build = instanceBuild(item.setting, item.x, item.z, BUILD_SCRATCH);
  // #3321: smaller and wind-cut toward the tree line and the far north.
  const exposure = GROWING.has(item.kind) ? (item.exposure ?? 0) : 0;
  SCALE_SCRATCH.across = aged * build.girth * regionScale(exposure, 'across');
  SCALE_SCRATCH.up = aged * build.height * regionScale(exposure, 'up');
  return SCALE_SCRATCH;
}

/**
 * Where a tree grows, as the region sees it — #3321: its latitude, in degrees
 * either side of the equator, its altitude, and the local tree line, both in
 * metres (`world.ts` §`treeLineMetres`). `scatter.ts` reads all three off the
 * route once a cell.
 */
export interface RegionPlace {
  readonly latitude: number;
  readonly altitude: number;
  readonly treeLine: number;
}

/**
 * Where trees start to shrink below the tree line, as a share of its altitude:
 * **0.6**. From there to the tree line itself a tree is drawn smaller and
 * smaller, as the last trees below any tree line are. This repository's own,
 * as `scatter.ts`' ramps are.
 */
export const EXPOSURE_TREE_LINE_SHARE = 0.6;

/**
 * The latitudes, either side of the equator, over which trees shrink toward
 * the far north: from **55°**, where `scatter.ts`
 * §`PLANTED_BROADLEAF_LATITUDE_DEGREES` starts the planted land's conifers,
 * to **70°**, where `world.ts` puts the tree line at sea level. This
 * repository's own ramp.
 */
export const EXPOSURE_LATITUDE_DEGREES: Range = [55, 70];

/**
 * How exposed a place is, 0 to 1 — #3321: the larger of how far it is up the
 * last {@link EXPOSURE_TREE_LINE_SHARE} of the way to its tree line, and how
 * far it is into {@link EXPOSURE_LATITUDE_DEGREES}. Nought in the lowlands
 * below 55°, which is every place the browser gate draws. 1 at the tree
 * line, and wherever the tree line is at sea level or below.
 */
export function exposureOf(place: RegionPlace): number {
  const [south, north] = EXPOSURE_LATITUDE_DEGREES;
  const far = clamp01((Math.abs(place.latitude) - south) / (north - south));
  if (!(place.treeLine > 0)) return 1;
  const high = clamp01(
    (place.altitude / place.treeLine - EXPOSURE_TREE_LINE_SHARE) / (1 - EXPOSURE_TREE_LINE_SHARE),
  );
  return Math.max(far, high);
}

/**
 * How much a fully exposed tree loses, of its height and of its girth:
 * **0.45** and **0.25** — #3321. Wind-cut: shorter far more than narrower,
 * so a tree at the tree line is a little over half its lowland height and
 * three quarters of its spread.
 */
export const REGION_SHRINK = { up: 0.45, across: 0.25 } as const;

/** What a tree at `exposure` keeps of its height or its girth. @see REGION_SHRINK */
export function regionScale(exposure: number, way: 'up' | 'across'): number {
  return 1 - REGION_SHRINK[way] * clamp01(exposure);
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * The latitude, either side of the equator, from which a setting's conifers
 * are all pine where it grows any: **55°**, {@link EXPOSURE_LATITUDE_DEGREES}'
 * start — #3321's boreal belt. This repository's own.
 *
 * ⚠️ **`SPRUCE_LATITUDE_DEGREES` until #4640**, when the belt's conifer was
 * the grown spruce; the pine is the committed conifer that is not a fir.
 */
export const BOREAL_LATITUDE_DEGREES = 55;

/**
 * The variant a conifer standing at `latitude` is drawn at in `setting` —
 * #3321: past {@link BOREAL_LATITUDE_DEGREES}, the nearest slot on from its
 * own that the plan grows a pine in (#4640; a spruce before), where the
 * setting has one to offer; its own variant everywhere else. A setting with
 * no pine (a wood, which is the forest) and an item with no setting (`wild`,
 * the world with no map) keep theirs, so the world with no map data is
 * unmoved.
 *
 * A variant, never a shape, so that the renderer and every guard read the
 * shape off the one item ({@link shapeNameFor}).
 *
 * #4669: and a BUSH past the same latitude is the nearest slot on from its
 * own that grows a hardy one — a fern and a flowering bush are
 * {@link ScenerySpecies.tender} and do not grow in the boreal belt. A
 * setting whose bushes are all tender keeps its own.
 */
export function regionalVariant(
  kind: PlannedKind,
  setting: ScenerySetting | undefined,
  variant: number,
  latitude: number,
): number {
  if ((kind !== 'tree-conifer' && kind !== 'shrub') || setting === undefined) return variant;
  if (Math.abs(latitude) < BOREAL_LATITUDE_DEGREES) return variant;
  const table = SCENERY_PLAN[setting][kind];
  const own = slotOf(variant);
  for (let step = 0; step < PLAN_SLOTS; step += 1) {
    const slot = (own + step) % PLAN_SLOTS;
    const shape = table[slot] as string;
    const species = speciesOfShape(shape);
    if (kind === 'tree-conifer' ? species?.id === 'pine' : species?.tender !== true) {
      return slot;
    }
  }
  return variant;
}

/**
 * The most {@link drawnScale} can make of a `scale` of 1, either way: the
 * oldest tree at its stoutest or its tallest.
 *
 * @test-facing held by `scenery-plan.test.ts`, which holds every drawn scale
 * under it; the guards read {@link drawnScale} for the item in hand
 */
export const DRAWN_SCALE_HIGHEST =
  AGE_SCALE_HIGHEST * (1 + Math.max(BUILD_BOUND.height, BUILD_BOUND.girth));

/**
 * How a rock sits: sunk into the ground by a share of its height, and tipped.
 *
 * A boulder used to stand ON the ground at its lowest point, level, so on any
 * slope one side of it hung in the air and every rock was the same rock the
 * same way up. It is now set {@link ROCK_SEAT}'s `sink` of its height into
 * the ground and tipped up to its `tiltRadians` about a horizontal axis of
 * its own, both hashed from where it stands.
 */
export const ROCK_SEAT = {
  /** The share of its height below the ground: 18 % to 38 %. */
  sink: [0.18, 0.38] as Range,
  /** The most it is tipped, radians: 14°. */
  tiltRadians: (14 * Math.PI) / 180,
} as const;

/**
 * The rocks that sit otherwise than {@link ROCK_SEAT} — #4669. A group of
 * small stones sunk by a third of the tallest one's height would be one
 * stone, and tipped 14° it would have its far stones in the air, so it is
 * set barely into the ground and all but level; a low field stone is
 * already flat and is sunk less.
 */
export const ROCK_SEATS: Readonly<Record<string, typeof ROCK_SEAT>> = {
  [STONE_GROUP]: { sink: [0.03, 0.1], tiltRadians: (3 * Math.PI) / 180 },
  [FIELD_LOW]: { sink: [0.1, 0.25], tiltRadians: (8 * Math.PI) / 180 },
};

/** One rock's seat. @see rockSeat */
export interface RockSeat {
  /** The share of its drawn height that is below the ground. */
  readonly sink: number;
  /** How far it is tipped, radians, and about which horizontal direction. */
  readonly tilt: number;
  readonly azimuth: number;
}

/**
 * The seat of the rock standing at `(x, z)`, written into `out`, which is
 * returned. `shape` is the rock it is drawn as (#4669, {@link ROCK_SEATS});
 * without one, and for the boulder, it is {@link ROCK_SEAT}'s, as before.
 */
export function rockSeat(
  x: number,
  z: number,
  out: { sink: number; tilt: number; azimuth: number },
  shape?: string,
): RockSeat {
  const seat = (shape === undefined ? undefined : ROCK_SEATS[shape]) ?? ROCK_SEAT;
  const key = keyOf(SEAT_SEED, x, z);
  out.sink = lerp(seat.sink, uniformFrom(key, 0));
  out.tilt = uniformFrom(key, 1) * seat.tiltRadians;
  out.azimuth = uniformFrom(key, 2) * Math.PI * 2;
  return out;
}

/**
 * The most a tree or a bush leans from the vertical, radians — #4669: a
 * broadleaf **3°**, a conifer **2°** and a bush **5°**. This repository's
 * own: enough that a row of trunks is not a row of plumb lines, and little
 * enough that the top of the tallest tree drawn (a broadleaf, about 7.3 m)
 * moves under 0.4 m.
 */
export const LEAN_BOUND_RADIANS: Readonly<Record<Exclude<PlannedKind, 'rock'>, number>> = {
  'tree-broadleaf': (3 * Math.PI) / 180,
  'tree-conifer': (2 * Math.PI) / 180,
  shrub: (5 * Math.PI) / 180,
};

/**
 * Where a tree or a bush leans: the countryside and a park. ⚠️ Not `wild`,
 * which is drawn as it was; and not a `street` or a `garden`, where a tree
 * is staked and a bush is kept, and where what stands beside it is a
 * pavement, a drive and a door (#4631).
 */
export const LEANING_SETTINGS: ReadonlySet<ScenerySetting> = new Set<ScenerySetting>([
  'open',
  'wood',
  'wood-edge',
  'hedgerow',
  'pasture',
  'park',
]);

/** One instance's lean. @see instanceLean */
export interface InstanceLean {
  /** How far it leans from the vertical, radians. */
  readonly tilt: number;
  /** The horizontal direction of the axis it is tipped about, radians. */
  readonly azimuth: number;
}

/** What {@link instanceLean} reads of an item. */
export interface LeaningItem {
  readonly kind: string;
  readonly x: number;
  readonly z: number;
  readonly setting?: ScenerySetting;
}

/**
 * The lean of the tree or bush `item`, written into `out`, which is
 * returned — #4669: up to its kind's {@link LEAN_BOUND_RADIANS}, about a
 * horizontal axis of its own, both hashed from where it stands on streams of
 * their own. Nothing — a tilt of 0 — for a rock (which has its seat), a
 * structure, a post, and any item outside {@link LEANING_SETTINGS}.
 *
 * It is tipped about its own foot, so its trunk stands where it stood, and
 * {@link leanShift} is how far its top moves, which the guards add.
 */
export function instanceLean(
  item: LeaningItem,
  out: { tilt: number; azimuth: number },
): InstanceLean {
  const bound = (LEAN_BOUND_RADIANS as Readonly<Record<string, number>>)[item.kind];
  if (bound === undefined || item.setting === undefined || !LEANING_SETTINGS.has(item.setting)) {
    out.tilt = 0;
    out.azimuth = 0;
    return out;
  }
  const key = keyOf(LEAN_SEED, item.x, item.z);
  out.tilt = uniformFrom(key, 0) * bound;
  out.azimuth = uniformFrom(key, 1) * Math.PI * 2;
  return out;
}

const LEAN_SCRATCH = { tilt: 0, azimuth: 0 };

/**
 * How far, in metres, the lean of `item` moves a point `height` metres up
 * it — #4669: what a guard that clears the item adds to its reach
 * (`scene.ts` §`sideRoadNaturalMargin`, `near-field.ts` §`intrudes`). 0 for
 * an item that does not lean.
 */
export function leanShift(item: LeaningItem, height: number): number {
  return Math.sin(instanceLean(item, LEAN_SCRATCH).tilt) * Math.max(0, height);
}

/**
 * The boundaries the realistic world builds, and the setting each stands in.
 * `three-renderer.ts` builds each from numbers (`BOUNDARY_STYLE`,
 * `stoneWallGeometry`, `builtFenceGeometry`, `clippedHedgeGeometry`); nothing
 * is downloaded.
 */
export type BoundaryType =
  | 'stone-wall'
  | 'hedge'
  | 'clipped-hedge'
  | 'post-and-rail'
  | 'timber-fence'
  | 'chain-link'
  | 'noise-barrier';

/** What a boundary stands beside. @see boundaryFor */
export type BoundarySetting =
  'upland-field' | 'field' | 'field-by-wood' | 'allotments' | 'garden' | 'works' | 'highway';

/**
 * Which boundary a setting gets:
 *
 * | Beside | Boundary | Placed by |
 * |---|---|---|
 * | a field on high or steep ground | a drystone wall | `settlements.ts` (walled) |
 * | a field | a hedge, rounded and irregular | `settlements.ts` |
 * | a field where it meets a wood or a park | a post-and-rail fence | `settlements.ts` §`landEdgesAt` |
 * | allotments | a close-board timber fence | `chain-link.ts` §`TIMBER_FENCE_KINDS` |
 * | a mapped garden | a clipped hedge, square and level | `chain-link.ts` §`CLIPPED_HEDGE_KINDS` (#3320) |
 * | an industrial, school or sports ground | a chain-link fence | `chain-link.ts` (#1274) |
 * | a highway where it passes built-up land | a noise barrier | `chain-link.ts` §`noiseBarrierPieces` |
 *
 * ⚠️ #3320 took the mapped garden from the timber fence, which #3252 had
 * given allotments and gardens together: a garden's boundary along a road is
 * a clipped hedge, and allotments keep their boards.
 */
export const BOUNDARY_PLAN: Readonly<Record<BoundarySetting, BoundaryType>> = {
  'upland-field': 'stone-wall',
  field: 'hedge',
  'field-by-wood': 'post-and-rail',
  allotments: 'timber-fence',
  garden: 'clipped-hedge',
  works: 'chain-link',
  highway: 'noise-barrier',
};

/** The boundary a setting gets. @see BOUNDARY_PLAN */
export function boundaryFor(setting: BoundarySetting): BoundaryType {
  return BOUNDARY_PLAN[setting];
}

/**
 * The shapes the realistic world draws a `fence` item as, by its `variant`:
 * the field's post-and-rail, with the chain-link folded into its mesh
 * (`three-renderer.ts` §`chainLinkFenceGeometry`, #1274), and the BUILT
 * fences, the timber fence with the noise barrier folded into its mesh
 * (§`builtFenceGeometry`). The stylised world has one fence, and folds every
 * variant into it.
 */
export const FENCE_VARIANTS = ['field', 'built'] as const;

/** The `variant` a `fence` item of a boundary type carries: 1 for a built fence, 0 for every other. */
export function fenceVariantOf(type: BoundaryType): number {
  return type === 'timber-fence' || type === 'noise-barrier'
    ? FENCE_VARIANTS.indexOf('built')
    : FENCE_VARIANTS.indexOf('field');
}

/**
 * Whether a `fence` item is drawn in its own vertices' colours and not the
 * planks' photograph — 1 for the chain-link and the noise barrier, 0 for the
 * field fence and the timber fence. It is what the fence's material is told
 * for each instance (`three-renderer.ts` §`ScatterFold`).
 */
export function fenceFoldOf(item: {
  readonly chainLink?: true;
  readonly boundary?: 'timber-fence' | 'noise-barrier';
}): number {
  return item.chainLink === true || item.boundary === 'noise-barrier' ? 1 : 0;
}

/**
 * Which shape a `hedge` item is drawn as in the realistic world — #3320: 1
 * for a clipped garden hedge, 0 for the field's rounded one. The two share
 * the hedge's ONE instanced mesh, as the chain-link shares the field
 * fence's, and this is what the hedge's material is told for each instance
 * (`three-renderer.ts` §`ScatterFold`). The stylised world has one hedge.
 */
export function hedgeFoldOf(item: { readonly clipped?: true }): number {
  return item.clipped === true ? 1 : 0;
}
