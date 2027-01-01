// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the scenery goes, and what kind it is — #243.
 *
 * This file places nothing on screen. It answers *"what stands beside the road
 * between here and there"* as a pure function of the athlete's own imported
 * route, and `three-renderer.ts` draws the answer (#244). The split is the same
 * one `terrain.ts` and `world.ts` already make, and for the same reason: every
 * number below is asserted in jsdom, where no GL context exists.
 *
 * ## The inputs are the route and nothing else
 *
 * ADR 0008 **D-5** settled that the route is the world source — *"a route the
 * athlete imported is the one world source that cannot be an infringement"* —
 * and #19 / ADR 0009 **L2** forbid deriving any world asset, texture, model or
 * course geometry from another product, *including "for reference"*. Nothing
 * here was consulted from one. §"Provenance" below says where each threshold
 * came from, because "it looked right" is the answer #240's BR-1 exists to
 * prevent.
 *
 * ## Determinism is the contract (#240 FR-3)
 *
 * The same route must produce the same world on every ride, on every device, in
 * every tab. Three properties together are what make that true, and each is
 * asserted:
 *
 * 1. **The seed comes from the route**, through {@link scatterSeed} — its first
 *    coordinate and its length. Not from the store id, which does not exist for
 *    a route ridden before it is saved; not from a clock; not from a counter.
 *    ⚠️ An open-world ride's views are seeded from its first view, and placed
 *    on cells counted in ride distance (#3055, `scenery-anchor.ts`), so a
 *    change of view moves nothing short of the change.
 * 2. **Placement is a stateless hash of where you are**, never a walk forward
 *    from where you were. {@link scatterAt} for `[0, 400)` and the concatenation
 *    of `[0, 200)` and `[200, 400)` return the same items. A generator that
 *    accumulated state would pass every straight-line test and shift the scenery
 *    on lap two of a loop and on every rejoin after a pause.
 * 3. **Nothing non-deterministic is reachable from this file.** No random
 *    source, no clock and no timer appears in it, and `scatter.test.ts` asserts
 *    that over this file's own source rather than by review. ⚠️ That assertion
 *    is a **grep**, so this comment may not spell any of the three names it
 *    looks for — which is why the paragraph reads the way it does.
 *
 * ⚠️ **This file must not import `three`, including `three/addons`.** `three` is
 * confined to `three-renderer.ts` (docs/agents/game.md §4h, `port.ts`), and a second
 * importer would defeat ADR 0008 D-2's recorded React Native fallback and fold
 * ~600 kB toward the entry chunk. `three/addons/math/SimplexNoise.js` would have
 * been the obvious source of a noise field; the integer hash below is written
 * here instead, which is the choice #243 asked to be made explicitly.
 *
 * ## Provenance — what is published, and what is this repository's own
 *
 * | Constant | Where it came from |
 * |---|---|
 * | The tree line | `tree-line.ts`'s {@link treesStopMetres}, since #5214: published lines by latitude and by how far the sea is, each named there. Until then it was `world.ts`'s `treeLineMetres`, which still colours the ground and starts the snow |
 * | {@link BOREAL_LATITUDE_DEGREES} | Anchored on the published fact that the boreal/taiga belt dominates roughly 50–60° of latitude. **The ramp to it is this repository's own**, not anybody's table |
 * | {@link STEEP_GRADE_PERCENT} | **This repository's own.** A pitch at which a road is cut into the hillside rather than laid on it, so the planting beside it is scrub rather than standing timber |
 * | {@link TIGHT_BEND_RADIANS_PER_METRE} | **This repository's own**, stated as a radius: 1/50 m⁻¹, a bend tight enough that a real road would be posted |
 * | {@link SETTLEMENT_TREE_LINE_FRACTION}, {@link SETTLEMENT_GRADE_PERCENT} | **This repository's own.** People build on the valley floor and not on the pitch |
 * | {@link SCATTER_VERGE_METRES}, {@link SCATTER_BAND_METRES} | **This repository's own**, and the verge is a requirement rather than a taste — see the criterion it discharges on {@link SCATTER_VERGE_METRES} |
 * | {@link BEND_INNER_SHARE} | **Derived, not chosen.** Its two bounds come from the geometry of placing by a local normal and from {@link MINIMUM_SCATTER_SEPARATION_METRES}; the measurement that shows why it is needed is on the constant |
 * | {@link SIGHTLINE_BEND_RADIUS_METRES}, {@link SIGHTLINE_CLEARING_METRES} | **The owner's ruling of 2026-11-02 on #545**, not a measurement: the inside of a tight bend is cleared like a real road's sightline |
 * | {@link AMBIGUOUS_TURN_RADIUS_METRES}, {@link AMBIGUOUS_CHORD_SHARE} | **Derived, not chosen.** The radius at which a {@link CURVATURE_WINDOW_METRES} chord subtends more than π is `30 / π`; the first is a margin below it and the second is `\|sin θ\| / θ` at that radius, computed rather than written down |
 * | {@link SCATTER_CELL_METRES}, {@link CELL_FILL}, {@link CLUSTER_SPAN_METRES}, {@link OPEN_GROUND_SHARE}, {@link PLANTED_GROUND_SHARE} | **This repository's own**, and judged by eye on the device rather than measured — #348, whose whole content is that the numbers said the scenery was fine and it looked like a village. ⚠️ Since **#351** they also carry a *proxy* measurement, because #348 overshot far enough to empty the world and nothing here could see it: how many items stand in the nearest 60 m of road, and how often that is none. A proxy is not the device, and #351's own criterion is still by eye |
 * | The weights and densities | **This repository's own**, chosen so that each of the three named places — valley floor, above the trees, a steep pitch — reads as a different place, which is what `scatter.test.ts` asserts |
 * | `seeded.ts` §`fmix32` | MurmurHash3's 32-bit finaliser, Austin Appleby, **placed in the public domain by its author**. Arithmetic, and the one piece of this file that is anybody else's idea. ⚠️ Moved to `seeded.ts` by #458, unchanged, because the landform, the water and the settlements hash from it too |
 *
 * ## What it deliberately does not model
 *
 * Land use, field boundaries, buildings that are actually there, and the
 * difference between a lane and a motorway. None of them is in a `RouteProfile`
 * and reaching for one would be #240's "merely expensive" list item 1 — the
 * first outbound request `apps/web/src` has ever made. That is #248's decision
 * to take, not this file's.
 *
 * ⚠️ **Land use is read since #1546 and #1542**, from the ride's land-class
 * mask, handed in rather than fetched here: built-up land and water carry
 * nothing, and a wood, farmland and a park are planted as what they are
 * ({@link landPlanting}). Where the mask is `unknown` this file is what the
 * paragraph above describes, item for item.
 */

import {
  distanceOnRoute,
  elevationAt,
  gradeAt,
  positionAt,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';

import {
  atClassEdge,
  COUNTRYSIDE,
  NO_LAND_CLASS,
  nothingGrowsAt,
  type Countryside,
  type LandClass,
  type LandClassMask,
  type ParkLook,
} from './land-class';
import { terrainHeightAt } from './landform';
import {
  routeOf,
  sceneryAnchor,
  sceneryGrid,
  wrappedCell,
  type SceneryGrid,
} from './scenery-anchor';
import { distanceToDrawnRoad } from './road-grid';
import { exposureOf, regionalVariant, type ScenerySetting } from './scenery-plan';
import { mixInto, slotHash, uniformFrom } from './seeded';
import { drawnOver, nthLowest, type DrawnSteps } from './steady-budget';
import { inWater, waterways } from './waterways';
import {
  ROAD_WIDTH_METRES,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
  drawnRoadFrame,
  drawnRoadPosition,
  localGroundPosition,
  type CorridorOrigin,
} from './terrain';
import { treesStopMetres } from './tree-line';
import { treeLineMetres } from './world';

/**
 * What can stand beside the road.
 *
 * ⚠️ A **kind**, never a colour and never a mesh — the same reasoning
 * `port.ts` §`RiderMarker` gives. A caller handed a colour can pass the same one
 * twice; a caller handed a kind leaves the renderer responsible for telling a
 * conifer from a rock, which is where that responsibility belongs.
 */
export type ScatterKind = 'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'rock' | 'post';

/**
 * What stands beside the road because somebody BUILT it there — #460.
 *
 * ⚠️ **`building` used to be a {@link ScatterKind}, and a reviewer who
 * remembers six scatter kinds is reading the old file.** It was scattered by
 * the same field as the trees, so a house stood anywhere a tree could: alone,
 * at any angle, at any distance from the road. #460 moved it here, where
 * `settlements.ts` places it in villages and farmsteads, facing the road at one
 * setback, beside four more kinds of building and the walls, hedges and fences
 * that divide the fields.
 */
export type StructureKind =
  'building' | 'barn' | 'church' | 'shop-row' | 'shed' | 'wall' | 'hedge' | 'fence' | 'signpost';

/** Everything a frame's scenery can be. */
export type SceneryKind = ScatterKind | StructureKind;

/**
 * Where a building stands, as the stylised world draws it — #3287: on a
 * rural stretch, a suburban one or a commercial one, from the ride's urban
 * class (`stylised-shapes.ts` §`buildingSettingOf`).
 */
export type BuildingSetting = 'rural' | 'suburban' | 'commercial';

/**
 * Every kind THIS file places, in a fixed order.
 *
 * The order is load-bearing: {@link pickKind} walks it to turn one uniform
 * number into a kind, so reordering it changes every world. It is also what
 * `scatter.test.ts` iterates to assert that no member is dead code.
 *
 * ⚠️ **Five since #460**: `building` went to {@link STRUCTURE_KINDS}. It was
 * last, and carried no weight anywhere but a level valley floor, so the other
 * five kinds are picked exactly as before everywhere else.
 */
export const SCATTER_KINDS: readonly ScatterKind[] = [
  'tree-broadleaf',
  'tree-conifer',
  'shrub',
  'rock',
  'post',
];

/** Every kind `settlements.ts` places — #460. */
export const STRUCTURE_KINDS: readonly StructureKind[] = [
  'building',
  'barn',
  'church',
  'shop-row',
  'shed',
  'wall',
  'hedge',
  'fence',
  'signpost',
];

/** Every kind the renderer draws: the scattered ones and the built ones. */
export const SCENERY_KINDS: readonly SceneryKind[] = [...SCATTER_KINDS, ...STRUCTURE_KINDS];

/**
 * How many distinct shapes one kind's items are spread across: **6**.
 *
 * ⚠️ **A slot count, not a variant count — #367.** {@link ScatterItem.variant}
 * is drawn from this range and the renderer takes it modulo however many shapes
 * the kind actually has, so this file never has to know what
 * `scenery-models.ts` holds and a kind with two shapes and a kind with three
 * both get an even split. Six is the smallest number divisible by every count
 * up to `MAXIMUM_SCENERY_VARIANTS`, which is what makes that true.
 *
 * ⚠️ It is deliberately **not** `MAXIMUM_SCENERY_VARIANTS`. Using the ceiling
 * directly would give a two-shape kind a 2:1 split — two thirds of the trees
 * one shape — and the imbalance would look like a placement bug rather than
 * arithmetic.
 */
export const SCATTER_VARIANT_SLOTS = 6;

/** One thing standing beside the road. */
export interface ScatterItem {
  readonly kind: SceneryKind;
  /** Local metres, the same frame `terrain.ts` builds the corridor in. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw, radians. */
  readonly rotation: number;
  /** {@link SCATTER_SCALE_LOWEST} to {@link SCATTER_SCALE_HIGHEST}. */
  readonly scale: number;
  /**
   * Which of its kind's shapes this one is drawn as — #367.
   *
   * An integer in `[0, {@link SCATTER_VARIANT_SLOTS})`, from this item's own
   * slot hash on a stream of its own. So it is a function of **where the item
   * stands**, exactly as its kind, rotation and scale already are: stable
   * across frames, stable across runs, and the same on lap two as on lap one.
   *
   * ⚠️ **A number, never a file and never a mesh** — the same reasoning
   * {@link ScatterKind} carries. `scenery-models.ts` decides what shape a
   * conifer's variant 1 actually is, and this file could not name one without
   * choosing a rendering library.
   *
   * ⚠️ It plays **no part in where anything is**, which is #367's own
   * criterion: variants change what stands somewhere, not where.
   * `arrangement-unchanged.test.ts` §"places the same scenery" is what says so,
   * and it is unmoved by this field precisely because each quantity draws from
   * its own hash stream.
   */
  readonly variant: number;
  /**
   * What a procedural lot is painted — #1581, `building-paint.ts`
   * §`lotPaint`'s packed wall and roof. #1550's lots carry one, and since
   * #1566 a village's houses and shops; every other item is drawn as its
   * photographs are. Like the variant it changes what stands somewhere,
   * never where.
   */
  readonly paint?: number;
  /**
   * The house model a village plot may be drawn as in the realistic world —
   * #1566, its place in `house-models.ts` §`HOUSE_MODELS`, only where the
   * model's whole length clears every stretch of the road and stands out of
   * the water. The stylised world draws the item as its kind and variant;
   * the realistic world draws the model where the structure term has room
   * for it (`three-renderer.ts` §`VillageHouseBelt`) and the kind elsewhere.
   */
  readonly house?: number;
  /**
   * A `fence` that is a chain-link fence — #1274, `chain-link.ts`: beside an
   * industrial, school or sports ground on a ride's corridor, never a field's.
   * The realistic world draws it as Poly Haven's chain-link inside the field
   * fence's own draw (`three-renderer.ts` §`RealisticStructureBelts`). Like
   * the variant it changes what stands somewhere, never where.
   */
  readonly chainLink?: true;
  /**
   * A `fence` that is a close-board timber fence or a highway noise barrier —
   * #3252, `chain-link.ts` §`timberFencePieces` and §`noiseBarrierPieces`.
   * Its `variant` is the shape the realistic world draws it as
   * (`scenery-plan.ts` §`FENCE_VARIANTS`), the built fences' one mesh; the
   * stylised world has one fence and draws that. Like the variant it changes what
   * stands somewhere, never where.
   */
  readonly boundary?: 'timber-fence' | 'noise-barrier';
  /**
   * A `hedge` that is a clipped garden hedge, square and level — #3320,
   * `chain-link.ts` §`clippedHedgePieces`: beside a mapped garden, never a
   * field's. The realistic world draws it folded into the field hedge's own
   * mesh (`scenery-plan.ts` §`hedgeFoldOf`); the stylised world has one hedge
   * and draws that. Like the variant it changes what stands somewhere, never
   * where.
   */
  readonly clipped?: true;
  /**
   * What the ground is where a tree, shrub or rock stands — #3252: the
   * mapped land it grows on, which decides the SPECIES its variant is drawn
   * as and how big it stands there (`scenery-plan.ts` §`SCENERY_PLAN`,
   * §`ageScale`). Absent where no map data says: the procedural world, drawn
   * as it was. A word, never a shape, for {@link ScatterKind}'s reason, and
   * like the variant it changes what stands somewhere, never where.
   */
  readonly setting?: ScenerySetting;
  /**
   * How exposed the place a planted item grows in is, 0 to 1 — #3321,
   * `scenery-plan.ts` §`exposureOf`: toward the tree line and the far north,
   * where `scenery-plan.ts` §`drawnScale` draws a tree smaller and wind-cut.
   * Only on an item with a {@link setting}, and only where it is more than
   * nought, so the world with no map data and every lowland place are drawn as
   * they were. Like the variant it changes what stands somewhere, never where.
   */
  readonly exposure?: number;
  /**
   * The setting a mapped town's lot stands in — #3287, `settlements.ts`
   * §`lotsAt`, a `building` only, and only where it is not `rural`: absent is
   * rural, which is every building of a ride with no urban class. The
   * stylised world draws a suburban lot as a modern house and a commercial
   * one as a shop or a low block of flats over one (`stylised-shapes.ts`
   * §`stylisedFoldOf`); the realistic world does not read it. Like the
   * variant it changes what stands somewhere, never where.
   */
  readonly lotSetting?: BuildingSetting;
  /**
   * How far from the rider a composed tree is carried, in metres — #4645
   * (`composed/composed-scenery.ts`): the realistic world fades it in over the
   * last of it (`near-tree-fade.ts` §`farTreeKeep`), where one placed nearer
   * than the frame's far end would otherwise arrive whole, in one frame. Since
   * #4833 also on a tree the scatter budget first has room for nearer than the
   * end of the view ({@link SteadyBudget}), in metres along the road there. On
   * nothing else; what is carried as far as a frame reaches needs none.
   */
  readonly carried?: number;
}

/**
 * How much scenery a caller will accept, and where the rider is.
 *
 * ⚠️ **The rider's odometer is here rather than a seventh positional parameter**,
 * because it is only ever read by the thinning — it plays no part in deciding
 * *what* is placed, and putting it in the budget says so. Everything in this
 * object is about how much of the world survives, and nothing in it changes
 * where anything is.
 */
export interface ScatterBudget {
  /** The most items one call may return. */
  readonly maxItems: number;
  /**
   * The rider's odometer, in route metres. **Unwrapped**, like every other
   * distance that crosses `scene.ts` — see `terrain.ts` §`CorridorPoint.along`.
   */
  readonly riderMetres: number;
  /**
   * #4983: a tree the rider has passed is whole however far back it is
   * ({@link ScatterItem.carried}): a film shot's, which looks back.
   */
  readonly wholeBehind?: boolean | undefined;
  /**
   * #4982: how far on along the road the span asked for stands from the rider's
   * own view (`terrain.ts` §`RoadCorridor.offView`), which the budget is shared
   * over: by the span's own reach, two budgets took turns every 5 m of a winding
   * road, and what only one of them held came and went. None, where absent.
   */
  readonly offView?: number | undefined;
  /**
   * What is planted along the same road out of the same budget — #4833. The
   * two share it as {@link SteadyBudget} says; none, where it is absent.
   */
  readonly planted?: PlantedRoad | undefined;
  /**
   * The most of what the budget draws there is room for in THIS frame, where
   * something has taken a part of it that nobody can tell the future of: a
   * mapped town's trees (`scene.ts`). What is over goes by this frame alone,
   * the furthest most readily, so it may come back.
   */
  readonly room?: number | undefined;
}

/**
 * The trees planted along a route, wherever they are on it: the same object
 * for as long as they are the same trees.
 */
export interface PlantedRoad {
  /** First-lap distances of the trees between two of them, in the road's order. */
  between(fromMetres: number, toMetres: number): readonly number[];
}

/**
 * The most items a frame carries **at the target quality**: **240**.
 *
 * ⚠️ **Since #245 this is one rung's figure rather than every device's**, and a
 * reviewer who remembers this comment saying *"one number for every device"* is
 * reading the old one. `quality.ts`'s `QUALITY_LADDER` carries a `scatterItems`
 * per level and takes **this constant** for level 0; a phone that is throttling
 * is handed a smaller one, which is the whole of #245. Nothing here chooses
 * between them — a budget arrives as {@link ScatterBudget.maxItems} and this
 * file spends it.
 *
 * ⚠️ **This repository's own, and still a placeholder in the sense it always
 * was**: ADR 0008 D-2's measurement was waived rather than passed and #247 is
 * the run that would settle it, so a number that claimed to be tuned would be
 * claiming a measurement nobody has made. The same warning covers the three
 * figures #245 wrote below it.
 *
 * ⚠️ **#351 left it at 240, per that issue, and changed whether it binds.**
 * Between #348 and #351 a planted stretch supplied about 162 items into this
 * budget, so the cap never came into play and {@link SCATTER_NEAR_BIAS} did
 * nothing at all. A budget nothing reaches is not a cheaper world; it is a
 * quality ladder whose top rung has quietly stopped being a rung.
 */
export const SCATTER_MAX_ITEMS = 240;

/**
 * The nominal spacing of the placement grid, in metres: **12**.
 *
 * ⚠️ **10 before #348, 20 in #348, and 12 since #351** — a reviewer who
 * remembers this comment defending a doubling is reading the old one. #348 took
 * it to 20 to break a ten-metre rhythm the eye could find in a second or two,
 * and that half was right; what it cost is the half #351 was filed for.
 *
 * ⚠️ **This is the one constant that sets the density of the *foreground*, and
 * {@link SCATTER_BANDS_PER_SIDE} is not.** The nearest band gets exactly one
 * candidate position per cell per side, so what stands in the first few metres
 * of the verge is `2 / SCATTER_CELL_METRES` per metre of road **whatever the
 * band count is**. Doubling the cell halved it, and no other number could put
 * it back: adding depth bands only adds items further away.
 *
 * ⚠️ **It is not free to shrink**, and {@link CELL_FILL} is where the price is
 * paid: the margin that separates two items in one band in adjacent cells is
 * `(1 − CELL_FILL) · cellSpan`, so a smaller cell needs a smaller fill to keep
 * {@link MINIMUM_SCATTER_SEPARATION_METRES}. At 12 m and a fill of 0.55 that
 * margin is 5.4 m and the jitter is 6.6 m — five times the 1.25 m an item had
 * before #348, and still enough of a margin that the bend compression cannot
 * take it under two metres.
 *
 * It is deliberately **not** a reference to `profile.resolution`, which is the
 * route's *actual* sample spacing and differs from one import to the next:
 * scenery whose density followed that field would be a property of the file's
 * sampling rather than of the place. That is the same argument `terrain.ts`
 * gives for `CENTRE_LINE_PERIOD_METRES`. What it is no longer is
 * `packages/domain`'s `PROFILE_RESOLUTION_METRES` — a reviewer who remembers
 * this comment saying the two agree is reading the old one.
 *
 * ⚠️ It is nominal. {@link cellSpanMetres} stretches it so a loop tiles exactly
 * — see there for why the seam depends on it.
 */
export const SCATTER_CELL_METRES = 12;

/**
 * How many things may stand in one cell, on one side of the road: **5**.
 *
 * ⚠️ **Seven until #351**, which asked whether seven depths is more variation
 * than a rider can perceive at speed behind a fixed camera (ADR 0008 D-5). It
 * is: what the extra two bought was two more removes past 25 m, where an item
 * is a few pixels wide. They are not what a band count costs, though — see
 * {@link SCATTER_CELL_METRES} — so dropping them was nearly free in the
 * foreground and paid for a narrower {@link SCATTER_BAND_METRES} at an
 * unchanged band width.
 *
 * ⚠️ **#353 narrowed the band and left this at five**, which is the half of
 * #351's trade that no longer holds: a band is three metres deep now rather
 * than five, and {@link MINIMUM_SCATTER_SEPARATION_METRES} followed it down.
 * Dropping a depth instead of narrowing the band would have kept the
 * separation and left the far items exactly where #353 was filed to move them
 * from, which is why the issue names this one as settled at five.
 *
 * ⚠️ **A band is a *depth*, and since #348 it is no longer also a position
 * along the road** — which is the change that actually removes the rhythm. Each
 * band owns its own lateral sub-band of the verge and takes its position along
 * the cell from a stream of its own, so a near item is as likely to be at the
 * end of a cell as at the start. Before #348 the two were the same index: band
 * 0 was always both the nearest to the road *and* the first along it, which
 * drew a receding staircase that repeated every ten metres.
 *
 * ⚠️ Must be at least two — {@link bandsAt} divides the reach by it, and the
 * lateral separation {@link MINIMUM_SCATTER_SEPARATION_METRES} rests on is the
 * width of one band.
 */
export const SCATTER_BANDS_PER_SIDE = 5;

/**
 * How far from the road's edge the nearest thing may stand: **3 m**.
 *
 * ⚠️ **THE VERGE IS ALSO A VISIBILITY CONSTANT, and that is the whole of
 * #355.** A perspective camera's cone has an apex, so what a rider can see to
 * the side grows with depth and is *nothing* at the camera. An item standing
 * `across` metres from the centreline is off the side of the screen until it is
 * `across / spread` metres ahead of the **camera** — where `spread` is
 * `camera.ts` §`horizontalSpread`, the frame's aspect ratio times the tangent
 * of half the lens — and the camera sits `CAMERA_BEHIND_METRES` behind the
 * rider. So, in one line a future change to any of those numbers has to read:
 *
 * > **an item at the verge is invisible until `(ROAD_WIDTH_METRES / 2 +
 * > SCATTER_VERGE_METRES) / spread − CAMERA_BEHIND_METRES` metres ahead of the
 * > rider.** Negative means it is already in shot beside them.
 * > `camera.ts` §`vergeEntersFrameMetres` is that sentence as a function.
 *
 * ⚠️ **Every number that used to follow this sentence was taken through a
 * camera 8 m back on a 60° lens in a 16 : 9 letterbox, and #423 and #424 moved
 * all three** — a reviewer who remembers +1.26 m at a 6 m verge, −1.67 m at
 * three and a break-even verge of 4.7 m is reading the old file. Through the
 * camera that ships, at 16 : 9: **+0.72 m** at this 3 m verge and **+3.13 m** at
 * the 6 m one #355 replaced. It is no longer negative, and `camera.ts`'s header
 * is where that is argued rather than apologised for: a rider who fills a fifth
 * of the frame and scenery in shot level with them cannot both be had on a
 * 16 : 10 tablet, by any camera.
 *
 * ⚠️ Widening the verge, narrowing the lens or moving the camera nearer the
 * rider all push it the wrong way, and **all three are gated** in
 * `three-renderer.test.ts` §"the verge and the camera cone" rather than left to
 * this paragraph — because the geometry was written down beside
 * `lateralReachMetres` for three tuning passes before anyone computed it. Each
 * floor there is held from BOTH sides: the verge that ships must clear it and
 * the 6 m verge must not, through today's camera, so a floor cannot be quietly
 * re-pinned to whatever a new constant produces.
 *
 * ⚠️ **What #355's own arithmetic overstates, measured rather than repeated.**
 * That issue says roughly fifteen items fall in the first 25 m and *"are simply
 * not in frame"*. On a 12 km level fixture at the 6 m verge, **13.7** items a
 * frame stood in the first 25 m of road and **9.3** of them were already in a
 * 16 : 9 frame; that change took it to 10.6 (and #424's camera, on its wider
 * lens, holds 10.1). So the near field was never
 * bare by geometry — a bit under a third of it was off the side of the screen,
 * and a bit under a quarter still is. ⚠️ **The frames that carry nothing in
 * shot in the near field are NOT this**: 14 in 100, identical at verges of 6,
 * 5, 4, 3, 2 and 1.5 m, because thirteen of them have nothing *placed* there
 * at all. That is {@link OPEN_GROUND_SHARE} doing what #348 asked for, and it
 * is the fifth candidate cause in this chain rather than a sixth.
 *
 * ⚠️ **1.5 m until #348, 6 m from #348 to #355, and 3 m since** — a reviewer
 * who remembers this comment quoting #351's *"keep the 6 m verge — that part
 * solved the reported problem"* is reading the old one, and #355 is explicit
 * that the claim was wrong and that #353 repeated it. One and a half metres is
 * a hedge: the first thing a rider saw beside the road was a trunk a metre and
 * a half off the tarmac, for the whole ride. Three is far enough that there is
 * open ground before the planting starts, which is what the owner asked for,
 * and near enough to be inside the cone, which is what the owner was not
 * getting.
 *
 * ⚠️ **A requirement, not a taste.** #243's fifth criterion is that nothing is
 * placed on the road, and the carriageway is `ROAD_WIDTH_METRES` wide, so the
 * nearest lateral offset any item can take is
 * `ROAD_WIDTH_METRES / 2 + SCATTER_VERGE_METRES`. A tree in the carriageway is
 * the defect a rider notices first, and it is the one a lateral offset drawn
 * from `[0, band)` rather than `[verge, verge + band)` would produce on about
 * one item in fifteen. **That is unaffected by the number above** — three
 * metres of verge is still three metres of open ground, and `scatter.test.ts`
 * asserts the carriageway against the constant rather than against a literal.
 *
 * ⚠️ **It moves how much is placed not at all**, the same property
 * {@link SCATTER_BAND_METRES} has and for the same reason: nothing in
 * {@link fillCell} reads it. Measured either side of this change, the supply is
 * 245.2 items a frame, the budget binds on 62 frames in 100, the nearest 60 m
 * carries 32.3 items and 6 frames in 100 are bare — identical figures. What
 * moves is where everything stands: the median item is **13.9 m** from the
 * centreline rather than 16.9 m, and the whole arrangement slides three metres
 * toward the road with its spread untouched at 6.7 m.
 */
export const SCATTER_VERGE_METRES = 3;

/**
 * How deep the band scenery is scattered into is, beyond the verge: **15 m**.
 *
 * ⚠️ **16 m before #348, 35 m in #348, 25 m in #351, and 15 m since #353** — a
 * reviewer who remembers this comment defending twenty-five is reading the old
 * one. Sixteen metres shared between four depths put everything at much the
 * same remove, so the scenery read as a wall at a fixed distance; thirty-five
 * put the *median* item 27.2 m from the centreline, which is the far field.
 * Twenty-five brought that median to 21.9 m and #353's verdict on it was
 * *"clusters on the horizon with empty ground either side of the rider"*.
 * Fifteen over five depths puts the median at **16.9 m** and the upper quartile
 * at **20.4 m**, measured over a 6 km level fixture, and leaves the band three
 * metres deep.
 *
 * ⚠️ **This is the ONLY constant #353 moves, and the reason it is the only one
 * that could be** — quoted from this file's own answer to #351, which #353
 * quotes back: nothing here biases an item's *lateral* offset, so narrowing the
 * band is the whole of the mechanism. {@link ScatterBudget} exists to keep it
 * that way.
 *
 * ⚠️ **It changes where scenery stands and NOT how much of it there is**, and
 * #353's own model of its mechanism says otherwise — *"a narrower band raises
 * supply per unit of road, which pushes the budget back into play"*. It does
 * not. {@link fillCell} offers one candidate per cell, per side, per band and
 * keeps it on a stream that reads {@link densityAt} and {@link clusterAt};
 * {@link bandsAt} returns every band on a road that is not bending; the depth
 * is spent on the lateral offset, **after** the item has been kept. Measured on
 * the #351 fixture at band depths of 25, 22, 20, 18, 16, 15, 14 and 12, the
 * supply is 245.2 items a frame and the budget binds on 62 frames in 100 at
 * every one of them. `scatter.test.ts` §"how much is placed does not depend on
 * how deep the band is — #353" is where that is asserted rather than recorded.
 * The consolation is that this change structurally **cannot** empty the world
 * the way #348 did.
 *
 * ⚠️ Widening it widens `three-renderer.ts`'s `SCATTER_BAND_REACH_METRES`,
 * which that file **derives** from this one rather than restating, so the cull
 * follows automatically. It is also why {@link bandsAt} exists: a band this
 * deep folds through the inside of a bend, and the cull is not what stops that.
 * ⚠️ Narrowing it **loosens** {@link bandsAt}: a three-metre band fits inside a
 * tighter turn than a five-metre one, so the radius below which a bend carries
 * nothing at all falls from about 24 m to about 22 m. The verge bound that
 * function takes is untouched, so the guard is exactly as absolute as it was —
 * `scatter.test.ts` sweeps both sides of the new threshold. ⚠️ **#355 loosened
 * it again and from the other term**, to about 16 m: `bandsAt` measures its
 * reach off {@link SCATTER_VERGE_METRES} twice over, so narrowing the verge
 * moves that threshold as surely as narrowing this does.
 */
export const SCATTER_BAND_METRES = 15;

/** The smallest an item is drawn. @see ScatterItem.scale */
export const SCATTER_SCALE_LOWEST = 0.7;

/** The largest an item is drawn — so a stand of trees is not a row of clones. */
export const SCATTER_SCALE_HIGHEST = 1.4;

/**
 * How much of its cell an item may be placed along: the middle **55 %**.
 *
 * ⚠️ **This is the jitter**, and the margin it leaves is what separates two
 * items in the same band in adjacent cells: `(1 − CELL_FILL) · cellSpan` =
 * 5.4 m at the nominal span. Before #348 a cell was divided into four fixed
 * sub-intervals and an item moved within the middle half of *one* of them —
 * 1.25 m of freedom inside a 10 m cell. It is now 6.6 m inside a 12 m one.
 *
 * ⚠️ **It was 0.7 until #351, and it moved because the cell did.** The two are
 * not independent: what {@link MINIMUM_SCATTER_SEPARATION_METRES} needs is the
 * *margin in metres*, and the bend compression can take 40 % of it, so the
 * margin has to stay above 5 m. A 12 m cell at 0.7 leaves 3.6 m, which is
 * 1.44 m on the tightest bend this file will plant on — under the two metres
 * the separation promises. Shrinking the cell without this is the mistake that
 * looks like it only affects density.
 */
export const CELL_FILL = 0.55;

/**
 * How much of its own band's depth an item may be placed across: the middle
 * **55 %**.
 *
 * The lateral half of {@link CELL_FILL}, and the half
 * {@link MINIMUM_SCATTER_SEPARATION_METRES} ultimately rests on, because a
 * lateral separation is the one that does **not** compress on a bend.
 */
export const BAND_FILL = 0.55;

/**
 * How far into a bend's own radius the scenery may reach: **0.6**.
 *
 * ⚠️ **This is what keeps #348's "the verge rule must still hold absolutely"
 * true at a wider band, and it repairs a defect that predates the issue.**
 * `terrain.ts` §`drawnRoadFrame` places an item by the road's local normal, so on the inside of a
 * bend of radius `R` an offset of `d` puts the item `R − d` from the centre of
 * the turn: the whole band folds inward, and at `d > R` it comes out the other
 * side of the road. Measured against the committed code on a circular fixture,
 * a 10 m radius put items **1.0 m** from the centreline — inside a 3.5 m
 * half-carriageway — and a 12 m radius put them 1.3 m. The band was 21 m then;
 * at 34.5 m the same fold reaches radii up to about 17 m.
 *
 * Two bounds, and {@link bandsAt} takes the smaller:
 *
 * - **The verge, measured from the centre of the turn**: `R − (ROAD_WIDTH /
 *   2 + SCATTER_VERGE_METRES)`. This says the clearance a straight road gets
 *   is the clearance a bend gets, which is the whole content of the rule.
 * - **This share of the radius**, which bounds how much the *along*
 *   separations compress: an offset of `d` shrinks them by `(R − d) / R`, so
 *   capping `d` at `0.6 R` keeps at least 40 % of the 6 m cell-boundary
 *   margin — 2.16 m — and {@link MINIMUM_SCATTER_SEPARATION_METRES} holds at
 *   any radius.
 *
 * ⚠️ **It is applied to BOTH sides of the road, and only the inside needs it.**
 * Telling the two apart needs a *signed* curvature, and `Place.curvature` is a
 * magnitude because that is all the kind weights ever wanted. Narrowing the
 * outside of a bend as well costs a shallower band where the road turns, which
 * is what a cutting looks like anyway — a cost worth paying to keep the
 * geometry that guards the carriageway down to one number.
 */
export const BEND_INNER_SHARE = 0.6;

/**
 * The radius under which the inside of a bend is a cleared sightline: **30 m**.
 *
 * The owner's ruling of 2026-11-02 on #545 (option B): no scatter within
 * {@link SIGHTLINE_CLEARING_METRES} of the road's edge on the inside of a bend
 * whose radius is under this, like the cleared sightline of a real road. It
 * became necessary because #2011 turns the chase camera to look round a bend,
 * and on the owner's course that brought a tree 3.6 m beyond the edge of a
 * 17 m bend into the near-left view, 6.1–9.6 m from the eye — beyond the reach
 * of the near-camera fade (`near-tree-fade.ts`), which stays as the safety net.
 *
 * ⚠️ **The DRAWN road's radius at the item, not {@link curvatureAt}'s.** That
 * one is read over {@link CURVATURE_WINDOW_METRES} either side of a cell, so a
 * bend shorter than the window reads as gentler than it is: measured over 90°
 * and 180° bends of 14–29 m on 12 seeds, a rule read off it left a third or
 * more of the clearing planted on every 25 m and 29 m bend, and all of it on a
 * 90° bend of 29 m. {@link inTheSightline} reads the drawn road over
 * {@link SIGHTLINE_WINDOW_METRES} about the item's own route distance instead.
 * A straight road and the outside of every bend are untouched, item for item:
 * `scatter.test.ts` holds both to digests taken before this rule existed.
 */
export const SIGHTLINE_BEND_RADIUS_METRES = 30;

/**
 * How far from the road's edge the inside of a tight bend is cleared: **8 m**,
 * the owner's ruling of 2026-11-02 on #545. @see SIGHTLINE_BEND_RADIUS_METRES
 *
 * Measured from the carriageway's edge to the item's own lateral offset from
 * the drawn road, so with {@link SCATTER_VERGE_METRES} it clears the whole of
 * the nearest band and four fifths of the second.
 */
export const SIGHTLINE_CLEARING_METRES = 8;

/**
 * How far apart the drawn road is read for {@link SIGHTLINE_BEND_RADIUS_METRES}:
 * **10 m**, the drawn road's own smoothing (`terrain.ts`
 * §`BEND_SMOOTHING_METRES`). On a circle of radius `R` two consecutive 10 m
 * chords turn through exactly `10 / R`, however the averaging has shrunk the
 * drawn circle, so the radius read inside a bend is the route's own.
 */
export const SIGHTLINE_WINDOW_METRES = 10;

/**
 * How long a stretch of road shares one clustering, in metres: **150**.
 *
 * ⚠️ **#348's third bullet — "let cells be empty" — and the reason it is a
 * field rather than a coin.** An independent per-cell chance of being empty is
 * salt and pepper: it thins everything evenly and leaves no stretch of open
 * road, so nothing reads as a cluster. {@link clusterAt} instead interpolates
 * between hashed values every 150 m, which is long enough that a rider passes
 * through open ground and then through trees rather than through a uniform
 * thinning of both.
 *
 * **This repository's own**, in the sense the provenance table means: it is the
 * distance over which the planting beside a road plausibly changes character,
 * and nobody has measured it.
 */
export const CLUSTER_SPAN_METRES = 150;

/**
 * How open the ground has to read before anything is placed on it: **0.15**.
 *
 * {@link clusterAt}'s field runs `[0, 1)`; everything below this is bare
 * ground. Raising it opens the road out and lowering it closes the road in.
 *
 * ⚠️ **0.25 until #351, and this pair is the multiplier that issue's own table
 * does not list.** #348 added the clustering, and a ramp from 0.25 to 0.6
 * leaves the field at **zero** over roughly a quarter of a route and at about
 * 0.57 on average — so it scaled *every* cell's density by a little over a
 * half, on top of the grid change. Measured over a 12 km fixture at 100 rider
 * positions, 15 frames in 100 had **nothing at all** in the nearest 60 m of
 * road, which is the literal *"empty plain"* #351 was filed about. The ramp
 * from 0.15 to {@link PLANTED_GROUND_SHARE} leaves 6 frames in 100 bare, which
 * is open ground a rider rides through rather than a world that failed to
 * arrive.
 */
export const OPEN_GROUND_SHARE = 0.15;

/**
 * How closed the ground has to read before it is as planted as the geography
 * allows: **0.45**.
 *
 * ⚠️ **0.6 until #351.** @see OPEN_GROUND_SHARE for the measurement. Bringing
 * the top of the ramp down is what makes a planted stretch actually planted:
 * with a 12 m cell a fully planted valley floor now carries 0.75 items per
 * metre of road, which is *more* than the 0.72 a stretch carried before #348 —
 * so the woods are woods, and the open ground is open, instead of everything
 * being uniformly thin.
 *
 * ⚠️ **The ramp saturates, and it has to.** A field that only reached full
 * density at its own maximum would put almost every stretch somewhere in the
 * middle, which is a route that is uniformly *thinner* rather than one that is
 * sometimes open and sometimes wooded — the same "salt and pepper" failure
 * {@link CLUSTER_SPAN_METRES} describes, arrived at from the other end. With a
 * ceiling, a good share of a route is planted to exactly what
 * {@link densityAt} says, which is also what keeps
 * {@link SCATTER_MAX_ITEMS} — and with it #245's quality ladder — something
 * that still binds somewhere rather than a cap nothing ever reaches.
 */
export const PLANTED_GROUND_SHARE = 0.45;

/**
 * The closest two items are ever placed: **1.3 m**.
 *
 * Not a check performed at runtime — a **property of the cell layout**, stated
 * here so `scatter.test.ts` can assert it, and derived rather than guessed.
 * ⚠️ Since #348 the derivation is different in both halves, because a band is
 * no longer also a position along the road — a reviewer who remembers this
 * comment talking about slots is reading the old one.
 *
 * ⚠️ **2 m until #353, and it moved because it is a measurement rather than a
 * setting** — a reviewer who remembers two metres is reading the old file.
 * #351 narrowed the band and dropped two of its depths *together*, which left
 * a band five metres deep and this figure untouched; #353 narrows the band
 * alone, so the band is three metres deep and the lateral separation below
 * follows it to 1.35 m. Nothing in the placer reads this constant — it carries
 * `@unwired` for that reason — so re-deriving it changes where nothing stands.
 * ⚠️ **What it costs is real and is stated rather than glossed**: two items in
 * adjacent bands at the same point along the road can now stand 1.35 m apart
 * where they stood 2.25 m apart, and the widest kind is a little over three
 * metres across, so a pair of them can overlap. That is a copse rather than a
 * duplicate, and #243's fourth criterion is about the same item being placed
 * twice at the loop seam, which is unaffected. Measured over a 12 km fixture,
 * the closest pair anywhere is **1.49 m**; the worst case is rare because the
 * two items' positions *along* the road are drawn independently over 6.6 m.
 *
 * - Two items **in one cell on one side** are in different bands, so they are
 *   at least `(1 − BAND_FILL) · bandWidthMetres()` = 1.35 m apart **laterally**.
 *   Their positions along the road are drawn independently and may coincide,
 *   which is exactly the point: the lateral separation is the one that holds.
 * - Two items **in adjacent cells in the same band** are at least
 *   `(1 − CELL_FILL) · cellSpan` = 5.4 m apart **along** at the nominal span.
 * - The **two sides** of the road are `ROAD_WIDTH_METRES + 2 ·
 *   SCATTER_VERGE_METRES` = 13 m apart. ⚠️ **19 m until #355**, which narrowed
 *   the verge; it is still an order of magnitude clear of the bound above, so
 *   the separation is decided by the two cases before it exactly as it was.
 *
 * ⚠️ **The along-separations compress on the inside of a bend**, by `(R − d) /
 * R`, and that is what {@link BEND_INNER_SHARE} bounds: the offset can never
 * exceed 0.6 of the radius, so 5.4 m of cell-boundary margin never falls below
 * 2.16 m however tight the road turns. **The lateral separations do not
 * compress at all** — {@link bandsAt} answers a tight bend by dropping whole
 * bands rather than by squeezing them, so a band is three metres deep at every
 * radius. Squeezing them is the version of this that looks equivalent and is
 * not: it would put two items eight centimetres apart on a 20 m bend.
 *
 * @test-facing a bound, not a setting: `scatter.test.ts` measures the placement
 * against it and no scenery decision reads it. Wiring it into the placer would
 * make the test assert the code against itself.
 */
export const MINIMUM_SCATTER_SEPARATION_METRES = 1.3;

/**
 * The latitude by which conifer has entirely displaced broadleaf: **60°**.
 *
 * @see the provenance table in this file's header.
 */
export const BOREAL_LATITUDE_DEGREES = 60;

/** The gradient at which a road reads as cut into the hill: 8 %. */
export const STEEP_GRADE_PERCENT = 8;

/** The curvature at which a bend reads as tight: 1/50 m⁻¹. */
export const TIGHT_BEND_RADIANS_PER_METRE = 1 / 50;

/** How far either side of a point the bend is measured over, in metres. */
export const CURVATURE_WINDOW_METRES = 30;

/**
 * The tightest radius {@link curvatureAt} will name rather than measure: **12 m**.
 *
 * ⚠️ **This is what makes {@link bandsAt}'s guard absolute rather than
 * absolute-above-a-radius**, and it closes a hole the first version of #348
 * left. `curvatureAt` reads a turn as an angle between two chord directions and
 * wraps it into `(-π, π]`, which it must — a bend either side of due north is
 * not a U-turn. But the angle a {@link CURVATURE_WINDOW_METRES} chord subtends
 * on a circle of radius `R` is `30 / R`, and that passes π at
 * `R = 30 / π ≈ 9.55 m`. Below that the wrap reports a *small* curvature for a
 * road that folds hard, `bandsAt` reads it as open and places every band, and
 * scenery lands well inside the verge: measured on circular fixtures, radii of
 * 4.75 m to 5.5 m stood things **4.7 m** from the centreline against a promised
 * 9.5 m — 6.5 m since #355, which the measurement is still inside. #243's hard
 * rule — nothing in the 3.5 m carriageway — still held, and #348's verge rule
 * did not.
 *
 * Two directions cannot tell a turn of `θ` from one of `θ + 2π`, so the repair
 * is not a better angle; it is a **second reading that does not wrap**. The
 * straight-line distance between the two ends of the window is `2R·sin(θ)`
 * against a straight road's `2 · CURVATURE_WINDOW_METRES`, so their ratio is
 * `|sin θ| / θ` — and that is below {@link AMBIGUOUS_CHORD_SHARE} for **every**
 * `θ > π`, with no ambiguity of its own: `|sin θ| / θ` is monotone decreasing
 * on `(0, π]` and its largest value anywhere above π is 0.217, at `θ ≈ 4.49`.
 * So a road the wrap could misreport is always caught here.
 *
 * ⚠️ **What it reports is a bound, not a measurement**, and it is honest about
 * the direction: below the threshold the only true statement is *"at least this
 * tight"*. 12 m is far inside the ~24 m radius {@link bandsAt} already refuses,
 * so a road caught here was going to be refused anyway and this only stops it
 * being refused for the wrong reason.
 */
export const AMBIGUOUS_TURN_RADIUS_METRES = 12;

/**
 * The share of a straight road's window span a chord may close to before the
 * reading is ambiguous.
 *
 * ⚠️ **Derived from {@link AMBIGUOUS_TURN_RADIUS_METRES}, not written down**,
 * so the two cannot come to disagree about which radius the threshold names.
 */
export const AMBIGUOUS_CHORD_SHARE =
  Math.abs(Math.sin(CURVATURE_WINDOW_METRES / AMBIGUOUS_TURN_RADIUS_METRES)) /
  (CURVATURE_WINDOW_METRES / AMBIGUOUS_TURN_RADIUS_METRES);

/**
 * How far up the local tree line people still build: a fifth of the way —
 * ⚠️ up `world.ts` §`treeLineMetres`, which it was set by eye against, and not
 * up the line trees are planted to since #5214.
 * Read by `settlements.ts` since #460, which places every building; it stays
 * here beside the tree line it is a share of.
 */
export const SETTLEMENT_TREE_LINE_FRACTION = 0.2;

/** The gradient above which nobody builds beside the road, in percent. */
export const SETTLEMENT_GRADE_PERCENT = 3;

/**
 * How much more readily a near item survives the budget than a far one.
 *
 * ⚠️ **The whole of #243's sixth criterion.** Thinning has to remove items when
 * the geography argues for more than the budget allows, and the tempting way to
 * do that — take the first `maxItems` of the list — empties the far half of the
 * view and reads as a wall across the road. So each item carries a uniform rank
 * and the rank is *inflated* by how far the item is from the rider: a far item
 * is three times less likely to survive than a near one, and is never simply
 * excluded. See {@link SteadyBudget}.
 *
 * ⚠️ **It is a bias along the ROAD, not across the verge**, and #351 reads it
 * as the second. *"Narrow the band, or bias placement toward its near edge —
 * `SCATTER_NEAR_BIAS` already exists for this"*: it does not. Nothing here
 * biases an item's **lateral** offset, which is uniform across the band it is
 * drawn in, and a constant that did would change *where* things are placed —
 * which {@link ScatterBudget} exists to say this one cannot. So #351's third
 * bullet is discharged by its first alternative, a narrower
 * {@link SCATTER_BAND_METRES}.
 *
 * ⚠️ **And it is inert whenever the supply is under the budget**, which is the
 * quiet half of what #348 did. A budget leaves everything it was given
 * when there is no more of it than `maxItems`, so a world that supplies 161.9 items a frame
 * into a budget of 240 — measured, over a 12 km fixture, with #348's constants
 * — never sorts, never ranks and never concentrates anything near the rider.
 * It oversubscribed on 11 frames in 100 and now does on 62. Density and this
 * bias are therefore not independent knobs: below the budget there is no bias
 * at all, and `scatter.test.ts` §"#351" counts how often the budget binds
 * rather than whether it ever does.
 */
export const SCATTER_NEAR_BIAS = 2;

/** Density in the trees: nine cells in ten carry something in every slot. */
const DENSITY_IN_TREES = 0.9;

/** Density on a steep pitch: cleared once, and only scrub came back. */
const DENSITY_ON_A_PITCH = 0.45;

/** Density above the trees: a quarter. Rock, and not much of it. */
const DENSITY_ABOVE_THE_TREES = 0.25;

/** The weight the trees carry between them on the valley floor. */
const WEIGHT_TREES = 7;

/** What is placed between the trees. */
const WEIGHT_SHRUB_IN_TREES = 2;
const WEIGHT_ROCK_IN_TREES = 0.5;

/** A pitch: scrub and exposed rock, with the last of the trees. */
const WEIGHT_SHRUB_ON_A_PITCH = 5;
const WEIGHT_ROCK_ON_A_PITCH = 3;
const WEIGHT_TREES_ON_A_PITCH = 1;

/** Above the trees. */
const WEIGHT_ROCK_ABOVE_THE_TREES = 6;
const WEIGHT_SHRUB_ABOVE_THE_TREES = 2;

/** How much of a place a tight bend's posts take, at full curvature. */
const WEIGHT_POST_AT_A_TIGHT_BEND = 4;

/** Every uniform this file draws, one stream each, so none of them correlate. */
const STREAM_KEEP = 0;
const STREAM_ALONG = 1;
const STREAM_LATERAL = 2;
const STREAM_ROTATION = 3;
const STREAM_SCALE = 4;
const STREAM_KIND = 5;
const STREAM_RANK = 6;
const STREAM_CLUSTER = 7;
/**
 * #367's variant. ⚠️ **Appended, and that is what keeps the arrangement
 * unmoved**: {@link uniform} derives each stream from the slot's base hash and
 * the stream index alone, so a new stream reads a part of the hash none of the
 * seven above it reads and changes none of their answers.
 * `arrangement-unchanged.test.ts`' digest is the evidence rather than this
 * sentence.
 */
const STREAM_VARIANT = 8;

/**
 * The cell index {@link clusterAt} hashes its nodes under.
 *
 * ⚠️ It is a **band** index in {@link hash}'s third argument, and the band
 * indices a cell uses run `−SCATTER_BANDS_PER_SIDE` to `SCATTER_BANDS_PER_SIDE
 * − 1`. Anything outside that range will do; this one is far enough outside it
 * that widening the band count can never reach it, because a collision would
 * correlate a stretch's openness with one item's own draws inside it.
 */
const CLUSTER_KEY = 0x1_0000;

/**
 * The slot {@link golfStandAt} hashes a stand's square under — #2685. Past
 * every band's slot, like {@link CLUSTER_KEY}, so a stand is not correlated
 * with any one item's draws.
 */
const GOLF_STAND_KEY = 0x1_0001;

/** An arbitrary non-zero start, so a route at (0, 0) of length 0 still mixes. */
const SEED_BASIS = 0x6f79_6c00;

/** Where the route's own coordinates are rounded to, before they are mixed. */
const SEED_COORDINATE_SCALE = 1e5;

/**
 * The seed a route implies.
 *
 * ⚠️ **From the route's own first coordinate and its length, and from nothing
 * else.** Not from the store id — a route can be ridden before it is saved, and
 * seeding from an id would give the same road two different worlds either side
 * of a save. Not from a clock, which would give it a different world every ride.
 *
 * The coordinates are rounded to {@link SEED_COORDINATE_SCALE} — about a metre —
 * before they are mixed, so that two imports of the same ride whose floating
 * point differs in the last bit still seed the same world.
 *
 * ⚠️ **An open-world view's is the ride's** (#3055, `scenery-anchor.ts`): a
 * view is a new profile, of a new length, after every change, and seeding
 * from it regenerated the world on each.
 *
 * #3336: and a route drawn past its end seeds as the route, or its scenery
 * would all be placed afresh as the frame began to draw the extension.
 */
export function scatterSeed(profile: RouteProfile): number {
  return sceneryAnchor(profile)?.seed ?? routeSeed(routeOf(profile));
}

/**
 * The seed {@link scatterSeed} gives a route: its first coordinate and its
 * length. `open-world/road.ts` seeds a ride from its first view with it.
 */
export function routeSeed(profile: RouteProfile): number {
  const first = profile.positions[0] as GeographicPosition;
  let seed = SEED_BASIS;
  seed = mix(seed, Math.round(first.latitude * SEED_COORDINATE_SCALE));
  seed = mix(seed, Math.round(first.longitude * SEED_COORDINATE_SCALE));
  seed = mix(seed, Math.round(profile.totalDistance));
  return seed >>> 0;
}

/**
 * #2902: the seed an open-world ride's frame implies — its start, rounded as
 * {@link scatterSeed} rounds a route's first coordinate. An open-world ride's
 * view changes every kilometre or so, and with it the view's
 * {@link scatterSeed}; the frame does not, so what is seeded from it stays.
 */
export function frameSeed(frame: {
  readonly latitude: number;
  readonly longitude: number;
}): number {
  let seed = SEED_BASIS;
  seed = mix(seed, Math.round(frame.latitude * SEED_COORDINATE_SCALE));
  seed = mix(seed, Math.round(frame.longitude * SEED_COORDINATE_SCALE));
  return seed >>> 0;
}

/**
 * Everything standing beside the road between two odometer readings.
 *
 * Pure, total and **stateless**: the answer for a span depends on the span and
 * on nothing that was asked for before it. See this file's header for why that
 * is the contract rather than an implementation detail.
 *
 * `fromMetres` and `toMetres` are odometer readings — unwrapped, like
 * `CorridorPoint.along` — so on a loop the caller passes the same
 * ever-increasing numbers the simulation produces and the wrap is handled here.
 *
 * `land` is the ride's land-class mask (#1546): no tree, shrub or rock stands
 * on mapped built-up land or water. {@link NO_LAND_CLASS}, the default, is
 * today's world. Since #1542 a wood, farmland and a park are planted as what
 * they are ({@link landPlanting}), each lever of `countryside` switching one
 * change off; where the mask is `unknown` nothing here reads it.
 *
 * `ways` is an open-world ride's ways out of the junctions in view that its
 * route does not take (#3051, {@link ScatterWay}): what stands along each is
 * placed as it is along the road, and the ONE budget is thinned over them
 * all, so what a frame carries does not depend on which of them the route
 * takes. None, the default, is every ride but an open-world one.
 */
export function scatterAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  budget: ScatterBudget,
  land: LandClassMask = NO_LAND_CLASS,
  countryside: Countryside = COUNTRYSIDE,
  ways: readonly ScatterWay[] = NO_WAYS,
): readonly ScatterItem[] {
  const standing = standingAlong(profile, origin, seed, land, countryside);
  if (ways.length === 0) return steadyBetween(standing, fromMetres, toMetres, budget);
  // #3051. Every candidate, the road's first: its item, rank, and distance on
  // `profile` through its junction. Both views count ride distance from their
  // own first sample.
  const items: ScatterItem[] = [];
  const ranks: number[] = [];
  const alongs: number[] = [];
  for (const { item, rank, along } of placedBetween(standing, fromMetres, toMetres)) {
    items.push(item);
    ranks.push(rank);
    alongs.push(along);
  }
  const own = items.length;
  const rides = sceneryAnchor(profile)?.origin ?? 0;
  for (const way of ways) {
    const shift = (sceneryAnchor(way.profile)?.origin ?? 0) - rides;
    for (const placed of placedOnWay(way, origin, seed, toMetres - shift, land, countryside)) {
      // No way reaches back past the span by more than a look: its junction
      // is handed on only while the view still reaches it
      // (`open-world/road.ts` §`WAYS_OUT_LOOK_METRES`).
      const along = placed.along + shift;
      if (along < toMetres) {
        items.push(placed.item);
        ranks.push(placed.rank);
        alongs.push(along);
      }
    }
  }
  // The budget first, over the road's and the ways' alike ({@link thinned}),
  // and only then each of the ways' held off THIS road by the
  // clearance an item keeps from its own: a way leaves the road at its
  // junction, and its first cells lie across it. Several times the budget
  // stands along the ways in view, so the budget's items are picked out
  // without sorting them all.
  // #4833: by this frame alone, as every ride was until it: which ways are
  // still to come, and what stands along them, is the rider's to choose.
  if (items.length === own) return steadyBetween(standing, fromMetres, toMetres, budget);
  const most = Math.min(budget.maxItems, budget.room ?? Number.POSITIVE_INFINITY);
  const kept = thinned(ranks, alongs, { ...budget, maxItems: most });
  const clearance = ROAD_WIDTH_METRES / 2 + SCATTER_VERGE_METRES;
  const out: ScatterItem[] = [];
  for (const index of kept) {
    const item = items[index] as ScatterItem;
    if (
      index < own ||
      !(distanceToDrawnRoad(profile, origin, item.x, item.z, clearance) < clearance)
    ) {
      out.push(item);
    }
  }
  return out;
}

/**
 * Which of the candidates a budget spent on ONE frame keeps, by index, the
 * ones it wants most first: each rank inflated by the distance from the rider
 * ({@link SCATTER_NEAR_BIAS}). Every frame's rule until #4833, and still the
 * one where what is ahead is not known ({@link scatterAt}'s ways,
 * {@link ScatterBudget.room}). The budget's lowest priorities are found by
 * selection, and only those are put in order.
 */
function thinned(
  ranks: readonly number[],
  alongs: readonly number[],
  budget: ScatterBudget,
): readonly number[] {
  const count = ranks.length;
  const keep = Math.max(0, budget.maxItems);
  const all: number[] = [];
  if (count <= keep) {
    for (let index = 0; index < count; index += 1) all.push(index);
    return all;
  }
  if (keep === 0) return all;
  let reach = 1;
  for (let index = 0; index < count; index += 1) {
    reach = Math.max(reach, Math.abs((alongs[index] as number) - budget.riderMetres));
  }
  const priority = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    priority[index] =
      (ranks[index] as number) *
      (1 + (SCATTER_NEAR_BIAS * Math.abs((alongs[index] as number) - budget.riderMetres)) / reach);
  }
  const most = nthLowest(priority, count, keep);
  for (let index = 0; index < count; index += 1) {
    if ((priority[index] as number) < most) all.push(index);
  }
  // And those level with the last of them, in placing order, to the budget.
  for (let index = 0; index < count && all.length < keep; index += 1) {
    if (priority[index] === most) all.push(index);
  }
  return all.sort(
    (first, second) => (priority[first] as number) - (priority[second] as number) || first - second,
  );
}

/**
 * A way out of a junction that an open-world ride's route does not take —
 * #3051. `open-world/road.ts` §`OpenWorldRoad.waysOut` hands the scene each
 * as the view the route would hand out were it taken, keyed on the ride as
 * every view is (`scenery-anchor.ts`), so the cells past the junction are the
 * ones that view's own scenery is placed on: a choice at the junction moves
 * nothing that stands along either way.
 *
 * ⚠️ **An item along a way carries the height of the way's own ground**,
 * which is not the ground a frame of the road draws there. `scene.ts`
 * §`sceneFrame` stands every item on the frame's own mesh, and drops what the
 * mesh does not reach (`landform.ts` §`standingOnGround`); a caller that
 * draws {@link scatterAt}'s items without that would float them.
 */
export interface ScatterWay {
  /** The view that takes this way: the same object for as long as the way is handed on, until its heights are refilled (#3139). */
  readonly profile: RouteProfile;
  /** The junction's distance on {@link profile}: the way's scenery starts there. */
  readonly fromMetres: number;
}

const NO_WAYS: readonly ScatterWay[] = [];

/**
 * How far along a way out from its junction scenery is placed, metres:
 * **400**, the view's reach ahead (`terrain.ts` §`VIEW_AHEAD_METRES`), which
 * no frame draws past.
 */
export const SCATTER_WAY_REACH_METRES = 400;

/**
 * How much further along a way out its scenery is placed at a time, metres:
 * **48**, four cells. A way's scenery is placed as the view's reach comes to
 * it, never all at once, so a junction coming into view costs a frame a few
 * cells and not 400 m of them.
 */
const SCATTER_WAY_STEP_METRES = 4 * SCATTER_CELL_METRES;

/**
 * How many ways out a frame of an open-world ride may place the scenery of
 * for the first time — #3119: **2**. @see WaysOutPlacing
 *
 * A way's first frame builds its villages, farmsteads and field boundaries
 * for {@link SCATTER_WAY_REACH_METRES} (`settlements.ts` §`structuresOnWay`),
 * its billboards and its first cells of scenery. In a town with a street
 * every 100 m a junction coming into reach hands on some twenty ways at once,
 * its own and those of the junctions along them (`open-world/road.ts`
 * §`WAYS_OUT_DEPTH`), and placing them all was 15 to 30 ms of one frame on a
 * laptop (PR #3117's measurements, and #3119's). Two a frame is about a
 * tenth of that, and twenty ways are placed in ten frames, a sixth of a
 * second at 60 frames a second: a junction comes into reach at the view's
 * far edge, so the ways are placed before the rider is near them.
 */
export const WAYS_PLACED_A_FRAME = 2;

/**
 * **One open-world ride's ways out, their scenery placed a few a frame** —
 * #3119. `scene.ts` hands every way out through {@link placing} before it
 * places anything along one.
 *
 * - A way whose scenery an earlier frame placed is handed on: what stands
 *   along it is kept for as long as its view is (`placedOnWay`,
 *   `settlements.ts` §`structuresOnWay`), so it costs a frame a lookup.
 * - Of the others, at most {@link WAYS_PLACED_A_FRAME} are handed on a
 *   frame, the junctions nearest the rider first, and the rest wait for the
 *   frames after: until a way is handed on, the frame draws nothing past its
 *   junction along it, as it did before the junction came into reach.
 * - **The ride's first call hands on every way**, behind the ride's first
 *   frame, which the loading screen covers: a ride does not start with the
 *   scenery along its ways out coming in one by one. The scene calls it on
 *   every open-world frame, one with no ways too, so the first call is the
 *   ride's first frame and not the first frame that has ways.
 *
 * Keyed on the way's view, which `open-world/road.ts` §`waysOut` keeps the
 * same object for as long as the way is handed on, until a height tile it
 * lacked arrives (#3139, {@link WaysOutPlacing.replaced}).
 */
export class WaysOutPlacing {
  readonly #placed = new WeakSet<RouteProfile>();
  /** #3139: each refilled way's profile, to the way it was last placed as. @see replaced */
  readonly #before = new WeakMap<RouteProfile, ScatterWay>();
  #first = true;
  #waiting = 0;

  /** How many ways the last call held back for a later frame. */
  get waiting(): number {
    return this.#waiting;
  }

  /**
   * The ways of `ways` a frame may place the scenery along: every one placed
   * before, and at most {@link WAYS_PLACED_A_FRAME} more, the nearest the
   * rider first; on the ride's first call, all. `ways` itself where that is
   * every one of them.
   *
   * @param riderMetres the rider's ride distance, which every view counts
   * from its own first sample (`scenery-anchor.ts`)
   */
  placing(ways: readonly ScatterWay[], riderMetres: number): readonly ScatterWay[] {
    let fresh: ScatterWay[] | undefined;
    for (const way of ways) {
      if (this.#placed.has(way.profile)) continue;
      fresh ??= [];
      fresh.push(way);
    }
    this.#waiting = 0;
    // PR #3125's review: the first call is spent here whether or not it has
    // ways, or a ride whose first frames hand none places its first junction whole.
    const first = this.#first;
    this.#first = false;
    if (fresh === undefined) return ways;
    const most = first ? fresh.length : WAYS_PLACED_A_FRAME;
    if (fresh.length > most) {
      const away = (way: ScatterWay): number =>
        Math.abs(way.fromMetres + (sceneryAnchor(way.profile)?.origin ?? 0) - riderMetres);
      fresh.sort((first, second) => away(first) - away(second));
    }
    for (const way of fresh.slice(0, most)) this.#placed.add(way.profile);
    this.#waiting = Math.max(0, fresh.length - most);
    if (this.#waiting === 0) return ways;
    const handed: ScatterWay[] = [];
    for (const way of ways) {
      // #3139: a refilled way still waiting is drawn as it was until it is placed.
      const shown = this.#placed.has(way.profile) ? way : this.#before.get(way.profile);
      if (shown !== undefined) handed.push(shown);
    }
    return handed;
  }

  /**
   * #3139: `now` is the profile of `before`'s way, refilled with heights a
   * tile has since given (`open-world/road.ts` §`waysOut`). Until a frame
   * places `now`, the way is handed on as it was last placed, so a tile
   * arriving takes no way's scenery away while its ways wait their turn.
   */
  replaced(before: ScatterWay, now: RouteProfile): void {
    const shown = this.#placed.has(before.profile) ? before : this.#before.get(before.profile);
    if (shown !== undefined) this.#before.set(now, shown);
  }
}

/** Whether two frames of reference are the same one: a view with no fixed frame makes its own each time it is asked. */
export function sameOrigin(a: CorridorOrigin, b: CorridorOrigin): boolean {
  return (
    a === b ||
    (a.latitude === b.latitude && a.longitude === b.longitude && a.elevation === b.elevation)
  );
}

/**
 * Whether two sets of the countryside's levers are the same set: `scene.ts`
 * makes one each frame (`land-class.ts` §`countrysideWithout`), so what is
 * kept for a way is kept by what the levers say, not by the object.
 */
export function sameCountryside(a: Countryside, b: Countryside): boolean {
  return (
    a === b ||
    (a.planting === b.planting &&
      a.boundaries === b.boundaries &&
      a.clutter === b.clutter &&
      a['hedge-breaks'] === b['hedge-breaks'] &&
      a['small-stones'] === b['small-stones'])
  );
}

/** What stands along a way out, as placed on the way's own view. @see placedOnWay */
const placedAlongWays = new WeakMap<
  RouteProfile,
  {
    readonly origin: CorridorOrigin;
    readonly seed: number;
    readonly fromMetres: number;
    readonly land: LandClassMask;
    readonly countryside: Countryside;
    readonly placed: Placed[];
    /** How far along the way's own view {@link placed} reaches. */
    upTo: number;
  }
>();

/**
 * What stands along `way` from its junction as far as `toMetres` on its own
 * view, and no further than {@link SCATTER_WAY_REACH_METRES} past the
 * junction: **placed on the way's own view**, so each item is where that
 * view's own scenery puts it. Kept for as long as the way's view is, and
 * placed {@link SCATTER_WAY_STEP_METRES} further at a time as `toMetres`
 * grows: {@link placedBetween} is stateless, so two spans placed one after
 * the other are the one span.
 */
function placedOnWay(
  way: ScatterWay,
  origin: CorridorOrigin,
  seed: number,
  toMetres: number,
  land: LandClassMask,
  countryside: Countryside,
): readonly Placed[] {
  let held = placedAlongWays.get(way.profile);
  if (
    held === undefined ||
    !sameOrigin(held.origin, origin) ||
    held.seed !== seed ||
    held.fromMetres !== way.fromMetres ||
    held.land !== land ||
    !sameCountryside(held.countryside, countryside)
  ) {
    held = {
      origin,
      seed,
      fromMetres: way.fromMetres,
      land,
      countryside,
      placed: [],
      upTo: way.fromMetres,
    };
    placedAlongWays.set(way.profile, held);
  }
  const last = way.fromMetres + SCATTER_WAY_REACH_METRES;
  const standing = standingAlong(way.profile, origin, seed, land, countryside);
  while (held.upTo < toMetres && held.upTo < last) {
    const next = Math.min(last, held.upTo + SCATTER_WAY_STEP_METRES);
    held.placed.push(...placedBetween(standing, held.upTo, next));
    held.upTo = next;
  }
  return held.placed;
}

/** One route's scenery as it is placed, a cell at a time, and what each budget leaves of it. */
interface Standing {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly countryside: Countryside;
  readonly grid: SceneryGrid;
  /** What stands in each cell, by its wrapped number. */
  readonly cells: Map<number, readonly PlacedInCell[]>;
  /** The last few budgets asked for, the latest first. */
  budgets: readonly SteadyBudget[];
}

/** How many cells of a route are kept, twelve kilometres of it: **1 024**. The oldest go first. */
const CELLS_KEPT = 1_024;

/** What stands along each route, on the ground it was last asked for on. */
const standings = new WeakMap<RouteProfile, Standing>();

/**
 * `profile`'s scenery, placed as it is asked for and **kept**: a frame asks
 * for the same forty cells as the frame before it, and one more every twelve
 * metres. Kept by everything a cell is placed from, as {@link placedOnWay}
 * keeps a way's, so it is still an answer to the question and not a memory of
 * the rides before it.
 */
function standingAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  countryside: Countryside,
): Standing {
  const held = standings.get(profile);
  if (
    held !== undefined &&
    sameOrigin(held.origin, origin) &&
    held.seed === seed &&
    held.land === land &&
    sameCountryside(held.countryside, countryside)
  ) {
    return held;
  }
  // #3055: on an open-world view, cells of the nominal span counted in ride
  // distance, so a change of view keeps every cell short of the change.
  const grid = sceneryGrid(profile, SCATTER_CELL_METRES);
  const made: Standing = {
    profile,
    origin,
    seed,
    land,
    countryside,
    grid,
    cells: new Map(),
    budgets: [],
  };
  standings.set(profile, made);
  return made;
}

/** `map`'s value for `key`, made where it has none; past {@link CELLS_KEPT} the oldest is let go. */
function kept<T>(map: Map<number, T>, key: number, make: () => T): T {
  const known = map.get(key);
  if (known !== undefined) return known;
  const made = make();
  if (map.size >= CELLS_KEPT) {
    for (const oldest of map.keys()) {
      map.delete(oldest);
      break;
    }
  }
  map.set(key, made);
  return made;
}

/** What stands in one cell, by its wrapped number. */
function placedIn(standing: Standing, wrapped: number): readonly PlacedInCell[] {
  return kept(standing.cells, wrapped, () => fillCell(standing, wrapped));
}

/** Every item placed beside a route between two odometer readings, before the budget. */
function placedBetween(standing: Standing, fromMetres: number, toMetres: number): Placed[] {
  const { grid } = standing;
  const found: Placed[] = [];
  eachCell(standing.profile, grid, fromMetres, toMetres, (cell, wrapped) => {
    for (const { item, rank, into } of placedIn(standing, wrapped)) {
      const along = alongOf(grid, cell, into);
      if (along >= fromMetres && along < toMetres) found.push({ item, rank, along });
    }
  });
  return found;
}

/** The odometer reading `into` metres into `cell`, which is unwrapped. */
function alongOf({ span, shift }: SceneryGrid, cell: number, into: number): number {
  return cell * span - shift + into;
}

/**
 * Every cell that can hold an item inside `[from, to)`, each place once.
 *
 * ⚠️ **An item is admitted on its own distance along, half-open, rather than
 * by which cell it came from**, and by the caller. A cell straddles the end of
 * a span, so handing on whole cells makes `[0, 200)` and `[200, 400)` both
 * claim the cell at 200 — which is eight items placed twice, and it is exactly
 * what #243's call-order criterion catches. Half-open is what makes two
 * adjacent queries a partition rather than an overlap.
 */
function eachCell(
  profile: RouteProfile,
  grid: SceneryGrid,
  fromMetres: number,
  toMetres: number,
  visit: (cell: number, wrapped: number) => void,
): void {
  // ⚠️ **There is deliberately no early return for a degenerate call**, and
  // three of them were written here and then removed because no mutation could
  // turn any of them red:
  //
  // - *A route of no length.* `routeProfile` refuses one outright — *"this
  //   route is less than a metre long"* — so {@link cellSpanMetres} is always
  //   positive. `scatter.test.ts` asserts the refusal, against the
  //   function that actually makes the promise.
  // - *A span of no length, or one that runs backwards.* The cell count below
  //   comes out zero, so the loop does not run.
  // - *A budget of nothing.* {@link SteadyBudget} takes none.
  //
  // The behaviour is still asserted — it is the *guards* that were redundant,
  // and a guard that cannot be observed is a line that hides which code is
  // really responsible for an answer.
  const { span, shift } = grid;
  const cellCount = grid.count;
  // Every cell that can hold an item inside `[from, to)`. A cell's items lie in
  // `[cell · span, (cell + 1) · span)`, so the range is wider than the span at
  // both ends and each item is admitted on its own `along`.
  //
  // ⚠️ A route that does not loop is **clamped to its own cells**, rather than
  // the cells beyond its end being generated and discarded. That is the same
  // choice `distanceOnRoute` makes — there is no terrain past the end of a route
  // nobody surveyed — and it is also what stops a span far beyond the end from
  // costing anything at all.
  const firstCell = profile.loop
    ? Math.floor(fromMetres / span)
    : Math.max(grid.first, Math.floor((fromMetres + shift) / span));
  const lastCell = profile.loop
    ? Math.ceil(toMetres / span) - 1
    : Math.min(grid.last, Math.ceil((toMetres + shift) / span) - 1);

  // ⚠️ **Never more cells than the route has**, and this is the whole of the
  // loop-seam de-duplication: consecutive cell indices wrap onto distinct places
  // for exactly `cellCount` of them, so a lap's worth is also *one* of every
  // place. A loop shorter than the view would otherwise come round inside a
  // single span and be placed twice, which is the "doubled up" half of #243's
  // fourth criterion.
  //
  // ⚠️ It is also the bound that keeps this loop's cost off a hostile file. A
  // `RouteProfile` is built from an imported GPX, and a route a few centimetres
  // long has a cell span to match: without the `cellCount` cap, a 460 m view
  // over a 1 cm route is forty-six thousand iterations **per frame**, on the
  // thread GATT notifications arrive on. `terrain.ts`'s `MAXIMUM_CORRIDOR_QUADS`
  // and `world.ts`'s `WORLD_SAMPLE_LIMIT` are the same bound one layer down and
  // for the same reason. A `NaN` span makes this `NaN`, and `0 < NaN` is false,
  // so the loop does not run rather than not terminating.
  const cells = Math.min(cellCount, Math.max(0, lastCell - firstCell + 1));

  for (let step = 0; step < cells; step += 1) {
    visit(firstCell + step, wrappedCell(grid, firstCell + step));
  }
}

/** An item, with the odometer reading it was placed at. @see thinned */
interface Placed {
  readonly item: ScatterItem;
  /** The uniform rank the thinning sorts on, before the distance bias. */
  readonly rank: number;
  /** Unwrapped, so the distance to the rider is a subtraction. */
  readonly along: number;
}

/** An item as its cell holds it, the same on every lap. */
interface PlacedInCell {
  readonly item: ScatterItem;
  /** @see Placed.rank */
  readonly rank: number;
  /** How far into its cell it stands, in metres along the road. */
  readonly into: number;
}

/**
 * The grid spacing that tiles this route exactly.
 *
 * ⚠️ **Why the nominal spacing is stretched rather than used.** On a loop the
 * cell at the seam would otherwise be a partial one, and an item placed in it
 * at a fraction of a whole cell would land past `totalDistance` — which wraps,
 * and lands on top of whatever cell zero put there. Dividing the route into a
 * whole number of equal cells makes the seam an ordinary cell boundary, which
 * is what "does not double up or leave a bare gap" means in code.
 *
 * A route shorter than one nominal cell gets exactly one cell rather than none.
 * An open-world view, which never loops, is not stretched (#3055).
 *
 * @test-facing `scatter.test.ts` and `scenery-anchor.test.ts` hold the cells to
 * it; {@link scatterAt} reads `scenery-anchor.ts` §`sceneryGrid` itself, which
 * also says where an open-world view's cells are counted from.
 */
export function cellSpanMetres(profile: RouteProfile): number {
  return sceneryGrid(profile, SCATTER_CELL_METRES).span;
}

/** What the geography at one cell says about what grows there. */
interface Place {
  readonly altitude: number;
  readonly treeLine: number;
  /** The height every tree is a conifer from: `world.ts` §`treeLineMetres`, which the share was set by. */
  readonly coniferLine: number;
  readonly latitude: number;
  /** Magnitude, in percent. Which way the road tilts does not change the trees. */
  readonly steepness: number;
  /** Magnitude, in radians per metre. */
  readonly curvature: number;
}

/** One cell of the placement grid. */
interface Cell {
  /** Wrapped onto the route. What the hash and the geography are read at. */
  readonly wrapped: number;
  /** How many cells the whole route has. @see clusterAt */
  readonly cellCount: number;
  readonly span: number;
  /** An open-world view's cells, which nothing wraps. @see clusterAt */
  readonly anchored: boolean;
}

/** Everything that stands in one cell, by its wrapped number. */
function fillCell(standing: Standing, wrapped: number): readonly PlacedInCell[] {
  const { profile, origin, seed, land, countryside, grid } = standing;
  const { span, shift } = grid;
  const cell: Cell = { wrapped, cellCount: grid.count, span, anchored: grid.anchored };
  const found: PlacedInCell[] = [];
  // ⚠️ The **wrapped** cell, and this one is belt and braces rather than load
  // bearing: every profile reader below goes through `distanceOnRoute`, which
  // wraps a loop and clamps a point-to-point route, so passing the unwrapped
  // index here produces the same answer. It is spelled `wrapped` because the
  // geography of a place is a property of the place, and a reader should not
  // have to follow three functions into `packages/domain` to satisfy themselves
  // that lap two reads the same hill. The hash below is a different matter — it
  // goes through nothing, and `wrapped` there is the whole seam.
  //
  // ⚠️ #4894: an open-world view may end part way through a cell, whose middle is
  // then past its road and reads as a bend, so its last ten metres are planted a
  // little thinner: 807 plants for 869 over 200 ends of a straight road. Read
  // half a cell in they were all there, but where a road ends in a tight bend a
  // post or two stood where its ground comes and goes, and blinked 23 times each
  // on `windingRoute(1_500, 60, 160)` and `(1_500, 45, 160)`: left so.
  const centreOfCell = (wrapped + 0.5) * span - shift;
  const place = placeAt(profile, origin, centreOfCell);
  // ⚠️ **Two independent reasons a cell can be empty, and they multiply.** The
  // geography says how much grows here; the clustering says whether this
  // stretch of road is planted at all. Before #348 there was only the first,
  // and a route at one altitude on one gradient had the same density from end
  // to end — every cell filled to the same fraction, which is what makes a
  // hashed placement still read as a grid.
  const plain = densityAt(place);
  const density = plain * clusterAt(seed, cell);
  // #459. Cached per profile, so this is a lookup. @see waterways
  const ways = waterways(profile, seed, land);
  const weights = kindWeights(place);
  // ⚠️ **Whole bands, dropped rather than squeezed.** @see MINIMUM_SCATTER_SEPARATION_METRES
  const bands = bandsAt(place.curvature);
  // #1542: whether anything here reads what the ground is. Absent a mask, or
  // with both levers off, a cell is kept and picked exactly as before.
  const mapped = land !== NO_LAND_CLASS && (countryside.planting || countryside.clutter);
  // The most any class keeps is the geography's own `plain` density and its
  // stones, so a slot over that is dropped before its place is worked out.
  const ceiling = mapped ? Math.max(density, plain * (1 + CLUTTER_SHARE)) : density;
  const plantings = mapped && countryside.planting ? landPlantings(place, weights) : undefined;
  // #3321: how exposed this cell's place is, for every planted item in it.
  const exposure = exposureOf(place);

  for (const side of [-1, 1]) {
    for (let band = 0; band < bands; band += 1) {
      // ⚠️ Hashed on the WRAPPED cell, so the same place on lap two is the same
      // place. Hashing the unwrapped cell would reseed the whole world every lap.
      const base = hash(seed, wrapped, side * SCATTER_BANDS_PER_SIDE + band);
      const keep = uniform(base, STREAM_KEEP);
      if (keep >= ceiling) {
        continue;
      }

      // ⚠️ **Two draws from two streams, and nothing ties them together** —
      // which is the whole of #348's "jitter within the cell". The position
      // along the road is anywhere in the middle {@link CELL_FILL} of the cell;
      // the depth into the verge is the band's own, filled to
      // {@link BAND_FILL}. @see MINIMUM_SCATTER_SEPARATION_METRES
      const alongInCell = inCell(uniform(base, STREAM_ALONG)) * span;
      const lateral =
        ROAD_WIDTH_METRES / 2 +
        SCATTER_VERGE_METRES +
        (band + inBand(uniform(base, STREAM_LATERAL))) * bandWidthMetres();

      const at = distanceOnRoute(profile, wrapped * span - shift + alongInCell);
      // ⚠️ **Nothing stands in water — #459.** Dropped after every draw is
      // made, so a stream or a lake takes the items that would have stood in
      // it and moves no other: every quantity is its own hash stream, and the
      // plan of what survives is unchanged. `waterways.ts` §`inWater` is the
      // rule, with its clearance.
      if (inWater(ways, profile, at, lateral * side)) {
        continue;
      }
      // ⚠️ Beside the DRAWN road, not the route — #571. At a planner's 90°
      // corner the ribbon runs 3.5 m inside the route's vertex, more than the
      // verge, and a tree placed from the route stood in the carriageway.
      // `undefined` only where the drawn road has no direction at all.
      const frame = drawnRoadFrame(profile, origin, at);
      if (frame === undefined) {
        continue;
      }

      // ⚠️ **The inside of a tight bend is a cleared sightline — #545**, the
      // owner's ruling of 2026-11-02. @see SIGHTLINE_BEND_RADIUS_METRES. Every
      // kind is cleared, posts too: the ruling places "no roadside scatter".
      // Dropped after every draw, like the water above, so nothing else moves.
      if (
        inTheSightline(
          profile,
          origin,
          at,
          {
            x: frame.x,
            z: frame.z,
            outwardX: frame.normalX * side,
            outwardZ: frame.normalZ * side,
          },
          lateral,
        )
      ) {
        continue;
      }

      const x = frame.x + frame.normalX * lateral * side;
      const z = frame.z + frame.normalZ * lateral * side;
      // ⚠️ **Off EVERY stretch of the drawn road, not only its own — #613.**
      // {@link bandsAt} guards the inside of a bend through
      // {@link CURVATURE_WINDOW_METRES}, and a corner a planner exported in
      // one sample and sharper than about 110° is drawn at a radius (~10 m at
      // 120°) the window reads as half again as wide, so a band folded across
      // the other leg and stood a post 0.14 m from the centreline. This is the
      // whole-road rule `settlements.ts` §`structureClearance` already holds a
      // building to, at the clearance a straight road gives. Dropped after
      // every draw, like the water above, so no other item moves; and before
      // the budget, so it is not spent on an item nobody will see.
      const clearance = ROAD_WIDTH_METRES / 2 + SCATTER_VERGE_METRES;
      if (distanceToDrawnRoad(profile, origin, x, z, clearance) < clearance) {
        continue;
      }

      // #1542: what the map says grows here, where it says anything; the
      // procedural mix and the clustering field where it does not.
      const cover: LandClass = mapped ? land.classAt(x, z) : 'unknown';
      const planting =
        plantings === undefined
          ? undefined
          : landPlanting(plantings, land, cover, x, z, band, seed);
      const kept = planting?.density ?? density;
      // #2685: a nature reserve is natural ground, stones and all.
      const natural = cover === 'park' && land.parkLookAt(x, z) === 'natural';
      const stones =
        countryside.clutter && (cover === 'farmland' || cover === 'wood' || natural)
          ? plain * CLUTTER_SHARE
          : 0;
      if (keep >= kept + stones) {
        continue;
      }
      const kind =
        keep >= kept ? 'rock' : pickKind(planting?.weights ?? weights, uniform(base, STREAM_KIND));
      // #3252: what the ground is here, for the species drawn on it. Mapped
      // land no land use names is open countryside; no map at all is nothing.
      const setting: ScenerySetting | undefined =
        planting?.setting ??
        (mapped && countryside.planting && cover === 'other' ? 'open' : undefined);
      // #1546: nothing grows on mapped built-up land or water, nor since #2662
      // on bare ground (sand, rock, ice, an airfield, a pier). Dropped after
      // every draw and before the budget, as the water and the road above.
      // A post marks a bend, which built-up land may have, so it stays.
      if (kind !== 'post' && nothingGrowsAt(land, x, z)) {
        continue;
      }
      // #1542's `small-stones`, the owner's ruling of 2026-10-24: on mapped
      // farmland and a wood, no rock in the nearest bands and every one smaller.
      const stone =
        countryside['small-stones'] &&
        kind === 'rock' &&
        (cover === 'farmland' || cover === 'wood' || natural);
      if (stone && band < STONE_FIRST_BAND) {
        continue;
      }

      // ⚠️ `Math.min` rather than trusting the multiply: `uniform` returns
      // a value in `[0, 1)` by construction, but a float at the very top of
      // that range can floor to the slot count on some inputs, and an
      // out-of-range variant is an item drawn as the wrong kind's shape.
      const variant = Math.min(
        SCATTER_VARIANT_SLOTS - 1,
        Math.floor(uniform(base, STREAM_VARIANT) * SCATTER_VARIANT_SLOTS),
      );
      found.push({
        item: {
          kind,
          x,
          // ⚠️ **On the ground, not at the road's height — #458.** It was
          // `elevationAt(at)` until then, which was right while the ground was
          // a flat quad 0.25 m under the road and is wrong on a landform: a
          // tree 18 m up a hillside would float over it or be buried in it.
          // `terrainHeightAt` is the surface `landform.ts` builds the mesh
          // from, column for column. Plan positions are untouched, and
          // `arrangement-unchanged.test.ts`' plan digest is what says so.
          y: terrainHeightAt(profile, origin, seed, at, lateral * side, land),
          z,
          rotation: uniform(base, STREAM_ROTATION) * Math.PI * 2,
          scale:
            (SCATTER_SCALE_LOWEST +
              uniform(base, STREAM_SCALE) * (SCATTER_SCALE_HIGHEST - SCATTER_SCALE_LOWEST)) *
            (stone ? STONE_SCALE : 1),
          // #3321: spruce over fir in the boreal belt, where the setting grows one.
          // #4669: and a hardy bush over a tender one there.
          variant:
            kind === 'tree-conifer' || kind === 'shrub'
              ? regionalVariant(kind, setting, variant, place.latitude)
              : variant,
          // ⚠️ Always the key, `undefined` where nothing planted it — #3319:
          // so an item with a setting and one without are ONE shape of object
          // to the engine, as `street-trees.ts`' street trees are too. A frame
          // whose scatter met one shape more read every item's numbers boxed
          // in the per-frame loops over it, allocating every frame
          // (`mapped-blobs.test.ts` §"allocates nothing filling the casters").
          setting,
          // #3321: smaller and wind-cut toward the tree line and the far north.
          // Always the key too, `undefined` where nought, for `setting`'s reason.
          exposure: setting === undefined || exposure === 0 ? undefined : exposure,
          // #4833: and the key a budget may write. @see SteadyBudget
          carried: undefined,
        },
        rank: uniform(base, STREAM_RANK),
        into: alongInCell,
      });
    }
  }
  return found;
}

/**
 * How a wood, farmland and a park are planted — #1542, the owner's "repetitive
 * and sparse" (2026-10-21). **This repository's own**, judged against the
 * look of lowland countryside rather than measured, like every density above.
 *
 * The geography still says how much CAN grow ({@link densityAt}); the map says
 * how much of that does, and what:
 *
 * | Class | Kept, of the geography's density | What |
 * |---|--:|---|
 * | `wood` | all of it, with no open stretch ({@link clusterAt} is not read) | the procedural mix; within {@link WOOD_EDGE_METRES} of its edge, broadleaf and scrub — trees mostly, because a shrub past the nearest `REALISTIC_NEAR_MESHES.shrub` (8) is not drawn at all |
 * | `farmland`, nearest band or within {@link HEDGEROW_EDGE_METRES} of its edge | {@link HEDGEROW_TREE_SHARE} | hedgerow trees |
 * | `farmland`, elsewhere | {@link PASTURE_TREE_SHARE} | open pasture: a lone field tree |
 * | `park`, `mown` | {@link PARK_TREE_SHARE} | specimen trees on mown grass, no rock |
 * | `park`, `natural` (#2685) | {@link PASTURE_TREE_SHARE}, and the stones farmland has | meadow: natural ground, not mown |
 * | `park`, `golf` (#2685) | {@link GOLF_STAND_TREE_SHARE} in a stand ({@link golfStandAt}), none between | open fairway with trees in groups |
 * | `park`, `cemetery` (#2685) | {@link CEMETERY_TREE_SHARE} | short grass, a few trees |
 * | `park`, `playground` (#2685) | {@link PLAYGROUND_TREE_SHARE} | a few trees |
 * | `park`, `pitch` (#2685) | none | a flat, even green |
 * | `other`, `unknown` | the procedural world, clustering and all | |
 *
 * ⚠️ **No new kind, shape, material or mesh**: every item is one the
 * procedural world already places, so the cost of a frame is bounded where it
 * was — the trees by `realistic-budget.ts` §`REALISTIC_TREE_LEVELS`, shrubs
 * and rocks by §`REALISTIC_NEAR_MESHES`, all of it by {@link ScatterBudget}.
 */
interface LandPlanting {
  readonly density: number;
  readonly weights: readonly number[];
  /** #3252: what its items say they stand on. @see ScatterItem.setting */
  readonly setting: ScenerySetting;
}

/** One cell's plantings, built once a cell so an item allocates nothing. */
interface LandPlantings {
  readonly wood: LandPlanting;
  readonly woodEdge: LandPlanting;
  readonly hedgerow: LandPlanting;
  readonly pasture: LandPlanting;
  readonly park: LandPlanting;
  // #2685: a park's look, by the kind that made it park (`land-class.ts` §`ParkLook`).
  readonly golfStand: LandPlanting;
  readonly cemetery: LandPlanting;
  readonly playground: LandPlanting;
}

/** Nothing grows: a pitch's even green, and a golf course's fairway between its stands. */
const BARE: LandPlanting = Object.freeze({
  density: 0,
  weights: Object.freeze([1, 0, 0, 0, 0]),
  setting: 'park',
});

/** How far into a wood its edge's scrub reaches, in metres: **8**. */
export const WOOD_EDGE_METRES = 8;

/** How near a field's edge a hedgerow tree stands, in metres: **6**. */
export const HEDGEROW_EDGE_METRES = 6;

/** The share of the geography's density a hedgerow keeps: **0.6**. */
export const HEDGEROW_TREE_SHARE = 0.6;

/** The share open pasture keeps: **0.06** — a lone tree every few fields. */
export const PASTURE_TREE_SHARE = 0.06;

/** The share a park keeps: **0.3**. */
export const PARK_TREE_SHARE = 0.3;

/**
 * The side of the square a golf course's stand of trees is drawn on, in
 * metres: **40** — #2685, this repository's own. About the width of a
 * fairway, so a stand reads as the rough between two holes, not a wood.
 */
export const GOLF_STAND_METRES = 40;

/**
 * How many of a golf course's {@link GOLF_STAND_METRES} squares are a stand:
 * **0.25** — #2685, this repository's own. The rest is open fairway.
 */
export const GOLF_STAND_SHARE = 0.25;

/**
 * A golf course's trees in a stand, of the geography's density: **0.6** —
 * #2685. Over the course that is 0.6 × {@link GOLF_STAND_SHARE} = 0.15, half a
 * mown park's {@link PARK_TREE_SHARE}, gathered into groups.
 */
export const GOLF_STAND_TREE_SHARE = 0.6;

/**
 * A cemetery's trees, of the geography's density: **0.1** — #2685, this
 * repository's own. Short grass and a few trees.
 */
export const CEMETERY_TREE_SHARE = 0.1;

/**
 * A playground's trees, of the geography's density: **0.1** — #2685, this
 * repository's own. Open ground with a few trees for shade.
 */
export const PLAYGROUND_TREE_SHARE = 0.1;

/**
 * Ground clutter — #1542's third bullet: the share of the geography's density
 * kept as a field stone on farmland or a rock on a wood's floor, ON TOP of
 * what is planted: **0.03**.
 *
 * ⚠️ **Rocks only, because they are the clutter that is cheap**: opaque, one
 * of the shapes already drawn, and drawn as a mesh only for the nearest
 * `realistic-budget.ts` §`REALISTIC_NEAR_MESHES.rock` (12), so a frame's rock
 * triangles cannot rise past 12 × 2 500 however many are placed. Tall grass is
 * NOT here: no grass card is in ADR 0049's admitted set, and an alpha-tested
 * card is the overdraw the tablet's GPU has no room for (#1523).
 */
export const CLUTTER_SHARE = 0.03;

/**
 * How big a rock on mapped farmland or a wood is drawn, of the procedural
 * rock's size, under #1542's `small-stones`: **0.5** — `boulder_01` fitted to
 * 0.45 m to 0.9 m rather than a metre or more. The owner's ruling of
 * 2026-10-24: the rocks read as boulders. The same mesh, drawn smaller.
 */
export const STONE_SCALE = 0.5;

/**
 * The nearest band a rock on mapped farmland or a wood stands in, under
 * `small-stones`: **2** — none in the two bands nearest the road, so none
 * nearer than {@link ROAD_WIDTH_METRES}/2 + {@link SCATTER_VERGE_METRES} + 6 m
 * (12.5 m) to the centreline. The same ruling: fewer near the road.
 */
export const STONE_FIRST_BAND = 2;

function landPlantings(place: Place, procedural: readonly number[]): LandPlantings {
  const post = procedural[4] as number;
  // Above the trees the geography's rock and scrub stand, whatever the map says.
  // ⚠️ Planted and farmed land's trees are broadleaf below the boreal belt —
  // {@link plantedConiferShare} — where the procedural share is 0.86 conifer
  // at 51.5° and a hedgerow of firs is not lowland countryside. A wood keeps
  // the procedural mix: plantations are conifer.
  const mix = (trees: number, shrub: number): readonly number[] => {
    if (aboveTheTrees(place)) return procedural;
    const conifer = plantedConiferShare(place);
    return [trees * (1 - conifer), trees * conifer, shrub, 0, post];
  };
  const plain = densityAt(place);
  return {
    wood: { density: plain, weights: procedural, setting: 'wood' },
    woodEdge: { density: plain, weights: mix(5, 2), setting: 'wood-edge' },
    hedgerow: { density: plain * HEDGEROW_TREE_SHARE, weights: mix(7, 1), setting: 'hedgerow' },
    pasture: { density: plain * PASTURE_TREE_SHARE, weights: mix(5, 1), setting: 'pasture' },
    park: { density: plain * PARK_TREE_SHARE, weights: mix(6, 1), setting: 'park' },
    golfStand: { density: plain * GOLF_STAND_TREE_SHARE, weights: mix(7, 1), setting: 'park' },
    cemetery: { density: plain * CEMETERY_TREE_SHARE, weights: mix(1, 0), setting: 'park' },
    playground: { density: plain * PLAYGROUND_TREE_SHARE, weights: mix(1, 0), setting: 'park' },
  };
}

/**
 * The latitude below which a hedgerow, a field and a park are wholly
 * broadleaf: **55°** — #1542, this repository's own. From it to
 * {@link BOREAL_LATITUDE_DEGREES} the share rises to all conifer, as
 * {@link coniferShare}'s does from the equator.
 */
export const PLANTED_BROADLEAF_LATITUDE_DEGREES = 55;

/**
 * {@link coniferShare} for planted and farmed land: the altitude term as it is,
 * the latitude term from {@link PLANTED_BROADLEAF_LATITUDE_DEGREES}. Called
 * below the tree line only, for {@link coniferShare}'s reason.
 */
function plantedConiferShare(place: Place): number {
  return clamp01(
    Math.max(
      (place.latitude - PLANTED_BROADLEAF_LATITUDE_DEGREES) /
        (BOREAL_LATITUDE_DEGREES - PLANTED_BROADLEAF_LATITUDE_DEGREES),
      place.altitude / place.coniferLine,
    ),
  );
}

/**
 * The planting at `(x, z)`, or `undefined` for the procedural world. `band` is
 * the item's depth from the road: the nearest band of a field is its roadside
 * hedgerow.
 */
function landPlanting(
  plantings: LandPlantings,
  land: LandClassMask,
  cover: LandClass,
  x: number,
  z: number,
  band: number,
  seed: number,
): LandPlanting | undefined {
  switch (cover) {
    case 'wood':
      return atClassEdge(land, 'wood', x, z, WOOD_EDGE_METRES)
        ? plantings.woodEdge
        : plantings.wood;
    case 'farmland':
      return band === 0 || atClassEdge(land, 'farmland', x, z, HEDGEROW_EDGE_METRES)
        ? plantings.hedgerow
        : plantings.pasture;
    case 'park':
      return parkPlanting(plantings, land.parkLookAt(x, z), seed, x, z);
    default:
      return undefined;
  }
}

/** A park's planting by its look — #2685, `land-class.ts` §`ParkLook`. */
function parkPlanting(
  plantings: LandPlantings,
  look: ParkLook,
  seed: number,
  x: number,
  z: number,
): LandPlanting {
  switch (look) {
    case 'natural':
      return plantings.pasture;
    case 'golf':
      return golfStandAt(seed, x, z) ? plantings.golfStand : BARE;
    case 'cemetery':
      return plantings.cemetery;
    case 'playground':
      return plantings.playground;
    case 'pitch':
      return BARE;
    case 'mown':
      return plantings.park;
  }
}

/**
 * Whether `(x, z)` on a golf course is in a stand of trees — #2685: its
 * {@link GOLF_STAND_METRES} square is one of {@link GOLF_STAND_SHARE} of them,
 * by a hash of the square and the route's seed. Read on the ground's own
 * coordinates, not the road's, so a stand is a stand whichever band reaches it.
 */
export function golfStandAt(seed: number, x: number, z: number): boolean {
  const square = mix(Math.floor(x / GOLF_STAND_METRES), Math.floor(z / GOLF_STAND_METRES));
  return uniform(hash(seed, square, GOLF_STAND_KEY), STREAM_KEEP) < GOLF_STAND_SHARE;
}

/**
 * Where along its cell a uniform number `unit` puts something, as a fraction.
 *
 * ⚠️ **The middle {@link CELL_FILL} of the cell, not the whole of it.** A cell
 * that filled its whole interval would *touch* the next one: the top of cell
 * `k` is the bottom of cell `k + 1`, so two items in the same band could be
 * placed a millimetre apart and the separation guarantee would be worth
 * nothing. Leaving a margin at each end turns "different cells" into "separated
 * by at least the margin".
 */
function inCell(unit: number): number {
  return (1 - CELL_FILL) / 2 + unit * CELL_FILL;
}

/** Where across its own band a uniform number puts something, as a fraction. */
function inBand(unit: number): number {
  return (1 - BAND_FILL) / 2 + unit * BAND_FILL;
}

/**
 * How deep one band is, in metres.
 *
 * ⚠️ **A constant of the band, never of the reach.** {@link bandsAt} answers a
 * bend by returning fewer bands, so this stays three metres at every radius —
 * and the lateral separation {@link MINIMUM_SCATTER_SEPARATION_METRES} rests on
 * stays what it says. Deriving it from the reach instead is the version that
 * looks equivalent and silently puts two items eight centimetres apart on a
 * 20 m bend.
 */
function bandWidthMetres(): number {
  return SCATTER_BAND_METRES / SCATTER_BANDS_PER_SIDE;
}

/**
 * How many bands a place with this curvature may carry, nearest first.
 *
 * @see BEND_INNER_SHARE for the two bounds and why they are both needed, and
 * for the measurement of what the committed code did on a 10 m bend before
 * this function existed.
 *
 * ⚠️ A bend too tight to hold even the first band gets **nothing** — the
 * honest answer, rather than something inside the carriageway. At the values
 * here that is a radius under about 24 m, which is a switchback or a
 * roundabout; `CURVATURE_WINDOW_METRES` smooths anything shorter than 60 m of
 * arc, so a single tight corner on an otherwise open road keeps its scenery.
 *
 * ⚠️ **That smoothing is also where this guard could stop being absolute, and
 * it is the reason {@link AMBIGUOUS_TURN_RADIUS_METRES} exists.** This function
 * is only ever as good as the curvature it is handed, and a window measured as
 * an angle cannot read a road that turns through more than half a circle inside
 * it. Below about 9.55 m of radius the reading used to come back *small*, the
 * straight-road branch was taken, and all seven bands were placed on a road
 * folding hard — measured, 4.7 m from the centreline where 9.5 m was promised
 * and 6.5 m is promised since #355. `curvatureAt` now reports a bound rather
 * than a wrapped angle there, so the refusal holds at every radius;
 * `scatter.test.ts` sweeps 1 m to 25 m in quarter-metre steps rather than
 * sampling four round radii, because the failure fell on particular radii and
 * not on a band of them.
 *
 * ⚠️ Written as `!(curvature > 0)` rather than `curvature <= 0` so a `NaN`
 * takes the straight-road branch instead of falling through it into a `NaN`
 * band count, which would make the loop below run zero times on a route that
 * merely has a hole in its positions. ⚠️ **{@link curvatureAt} no longer hands
 * one over** — the chord reading catches a hole before the angle is taken — so
 * this is now a guard against a second caller rather than against the only one.
 */
function bandsAt(curvature: number): number {
  if (!(curvature > 0)) {
    return SCATTER_BANDS_PER_SIDE;
  }
  const radius = 1 / curvature;
  const verge = ROAD_WIDTH_METRES / 2 + SCATTER_VERGE_METRES;
  const reach = Math.min(radius - verge, radius * BEND_INNER_SHARE);
  return Math.max(
    0,
    Math.min(SCATTER_BANDS_PER_SIDE, Math.floor((reach - verge) / bandWidthMetres())),
  );
}

/**
 * Whether an item `lateral` metres out from the drawn road at `at`, on the side
 * `outward` points to, stands in the cleared sightline on the inside of a
 * tight bend — #545. @see SIGHTLINE_BEND_RADIUS_METRES
 *
 * The drawn road is read at five points {@link SIGHTLINE_WINDOW_METRES} apart,
 * centred on the item. The bend is tight if the turn between two consecutive
 * chords exceeds `window / 30 m` at ANY of the three inner points, and the
 * inside is the side the two outermost points lie on.
 *
 * ⚠️ **Three turns, not the one at the item, and that is what clears a bend's
 * ends.** The drawn road is the route averaged over 10 m either side, so its
 * turn ramps up over the first 10 m of a bend and down over the last: read at
 * the item alone, measured over 90° and 180° bends of 25 m, items 5–7 m into
 * either end stood on a stretch reading about 33 m and kept their place. The
 * turn one window further on is the bend's own. A turn never reads tighter
 * than the tightest stretch it spans, so a 40 m bend and a straight are
 * untouched however they are read.
 *
 * A chord of no length — the clamped end of a point-to-point route — reads as
 * no turn. ⚠️ **Strict at both bounds**: a radius of exactly 30 m and an item
 * exactly 8 m from the edge are kept, the ruling's "under" and "within" read
 * literally. ⚠️ **The lateral test first**, so a candidate past 8 m — most of
 * them — costs one subtraction; one nearer costs four reads of the drawn road,
 * which are table lookups (`terrain.ts` §`centrelineIntegral`). Nothing
 * reaches the renderer.
 */
function inTheSightline(
  profile: RouteProfile,
  origin: CorridorOrigin,
  at: number,
  here: {
    readonly x: number;
    readonly z: number;
    readonly outwardX: number;
    readonly outwardZ: number;
  },
  lateral: number,
): boolean {
  if (!(lateral - ROAD_WIDTH_METRES / 2 < SIGHTLINE_CLEARING_METRES)) {
    return false;
  }
  const window = SIGHTLINE_WINDOW_METRES;
  const farBehind = drawnRoadPosition(profile, origin, at - 2 * window);
  const behind = drawnRoadPosition(profile, origin, at - window);
  const ahead = drawnRoadPosition(profile, origin, at + window);
  const farAhead = drawnRoadPosition(profile, origin, at + 2 * window);
  const inX = (farBehind.x + farAhead.x) / 2 - here.x;
  const inZ = (farBehind.z + farAhead.z) / 2 - here.z;
  if (!(here.outwardX * inX + here.outwardZ * inZ > 0)) {
    return false;
  }
  const tight = window / SIGHTLINE_BEND_RADIUS_METRES;
  return (
    turnAt(farBehind, behind, here) > tight ||
    turnAt(behind, here, ahead) > tight ||
    turnAt(here, ahead, farAhead) > tight
  );
}

/** The angle between the chords `from → via` and `via → to`, in `[0, π]`. */
function turnAt(
  from: { readonly x: number; readonly z: number },
  via: { readonly x: number; readonly z: number },
  to: { readonly x: number; readonly z: number },
): number {
  const inX = via.x - from.x;
  const inZ = via.z - from.z;
  const outX = to.x - via.x;
  const outZ = to.z - via.z;
  return Math.atan2(Math.abs(inX * outZ - inZ * outX), inX * outX + inZ * outZ);
}

/**
 * How planted this stretch of road is, from 0 (bare) to 1 (as the geography
 * allows).
 *
 * ⚠️ **A smooth field along the route, not a per-cell coin** — see
 * {@link CLUSTER_SPAN_METRES} for why that distinction is the whole of the
 * effect. Values are hashed at nodes about {@link CLUSTER_SPAN_METRES} apart
 * and interpolated between them, then the bottom {@link OPEN_GROUND_SHARE} of
 * the range is flattened to nothing so that some stretches are genuinely empty
 * rather than merely thinner.
 *
 * ⚠️ **Nodes are counted in cells and wrapped on the node count, which is what
 * keeps the loop seam invisible.** The route is divided into a whole number of
 * nodes exactly as {@link cellSpanMetres} divides it into a whole number of
 * cells, and the node after the last is the first — so a rider crossing the
 * start of a loop rides out of the same planting they rode into. Interpolating
 * against an unwrapped node index would put a visible step at the seam, on a
 * route where every other property is continuous across it.
 */
function clusterAt(seed: number, cell: Cell): number {
  // #3055: on an open-world view, nodes every {@link CLUSTER_SPAN_METRES} of
  // ride distance, which nothing wraps, so no view change moves one.
  if (cell.anchored) {
    const at = (cell.wrapped * cell.span) / CLUSTER_SPAN_METRES;
    const node = Math.floor(at);
    return openness(nodeOpenness(seed, node), nodeOpenness(seed, node + 1), at - node);
  }
  // ⚠️ **At least two**, and one is what a first draft had. A single node makes
  // the field constant — `(0 + 1) % 1` is `0`, so it interpolates a value
  // against itself — and a route shorter than two cluster spans then comes out
  // uniformly planted or **uniformly bare**, one seed in three. A route is
  // divided into a whole number of nodes for the reason {@link cellSpanMetres}
  // divides it into a whole number of cells: so the last node's neighbour is
  // the first, and the seam has no step in it.
  const nodes = Math.max(2, Math.round((cell.cellCount * cell.span) / CLUSTER_SPAN_METRES));
  const at = (cell.wrapped / cell.cellCount) * nodes;
  const node = Math.floor(at);
  return openness(
    nodeOpenness(seed, node % nodes),
    nodeOpenness(seed, (node + 1) % nodes),
    at - node,
  );
}

/** The clustering field `ramp` of the way from one node's openness to the next's. */
function openness(from: number, to: number, ramp: number): number {
  // Smoothstep, so the field has no corner at a node — a linear ramp between
  // hashed values reads as a run of straight lines, which is its own rhythm.
  const between = from + (to - from) * ramp * ramp * (3 - 2 * ramp);
  return clamp01((between - OPEN_GROUND_SHARE) / (PLANTED_GROUND_SHARE - OPEN_GROUND_SHARE));
}

/** How open one node of the clustering field is, in `[0, 1)`. */
function nodeOpenness(seed: number, node: number): number {
  return uniform(hash(seed, node, CLUSTER_KEY), STREAM_CLUSTER);
}

/**
 * What the route says about one point on it.
 *
 * Read once per cell rather than once per item: the geography of one cell is one
 * answer, and asking for it ten times would make the cost of a frame ten times
 * what it needs to be for no change in the result.
 */
function placeAt(profile: RouteProfile, origin: CorridorOrigin, at: number): Place {
  const latitude = Math.abs(positionAt(profile, at).latitude);
  return {
    altitude: elevationAt(profile, at),
    treeLine: treesStopMetres(latitude, origin),
    coniferLine: treeLineMetres(latitude),
    latitude,
    steepness: Math.abs(gradeAt(profile, at)),
    curvature: curvatureAt(profile, origin, at),
  };
}

/**
 * How tightly the road turns at a point, in radians per metre.
 *
 * Measured over {@link CURVATURE_WINDOW_METRES} either side rather than between
 * adjacent grid points, because a grid point is ten metres and the angle between
 * two ten-metre chords is mostly the file's own sampling noise. `RouteProfile`
 * has no bearing channel, so this is computed from the positions — which is why
 * it is here and not in `packages/domain`: one consumer.
 *
 * ⚠️ **In local metres, and until #348 it was in degrees** — a reviewer who
 * remembers `atan2` over a latitude and a longitude here is reading the old
 * file. A degree of longitude is `cos(latitude)` of a degree of latitude, so a
 * bearing taken in degree space is sheared: at 45° the same circular bend read
 * as a radius anywhere between 13 m and 26 m depending on which way it happened
 * to be pointing. That was a curiosity while the only consumer was a weight for
 * signposts, and it is not one now — {@link bandsAt} decides how far scenery
 * may stand from a bending road from this number, and a bend that reads as
 * half again its radius puts scenery correspondingly too far in.
 */
function curvatureAt(profile: RouteProfile, origin: CorridorOrigin, at: number): number {
  const sample = (metres: number): { readonly x: number; readonly z: number } =>
    localGroundPosition(origin, positionAt(profile, distanceOnRoute(profile, metres)));
  const before = sample(at - CURVATURE_WINDOW_METRES);
  const here = sample(at);
  const after = sample(at + CURVATURE_WINDOW_METRES);

  // ⚠️ **Read before the angle is, because below a radius of about 9.55 m the
  // angle cannot be read at all.** @see AMBIGUOUS_TURN_RADIUS_METRES for why
  // the wrap below has to lie there, why a chord cannot, and why the answer is
  // a bound rather than a number.
  //
  // ⚠️ Written as `!(spanned > …)` rather than `spanned <= …` for the reason
  // `terrain.ts` §`drawnRoadFrame` gives, and **that half is a form rather than a guarantee**:
  // rewriting it the other way round leaves every test in this repository green,
  // measured rather than assumed. A `RouteProfile`'s positions are validated
  // before it exists, so nothing here can reach a `NaN` chord to assert on — do
  // not read the negated form as evidence one is handled.
  const spanned = Math.hypot(after.x - before.x, after.z - before.z);
  if (!(spanned > AMBIGUOUS_CHORD_SHARE * 2 * CURVATURE_WINDOW_METRES)) {
    return 1 / AMBIGUOUS_TURN_RADIUS_METRES;
  }

  const incoming = Math.atan2(after.z - here.z, after.x - here.x);
  const outgoing = Math.atan2(here.z - before.z, here.x - before.x);
  let turn = incoming - outgoing;
  // Into (-π, π], so a bend either side of due north is not read as a U-turn.
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn <= -Math.PI) turn += Math.PI * 2;
  // ⚠️ **Over `CURVATURE_WINDOW_METRES`, not twice it, and it was twice it
  // until #348** — a reviewer who remembers the doubled baseline is reading the
  // old file. Each chord's direction is the tangent at its own **midpoint**, so
  // the two midpoints are one window apart along the road and not two: dividing
  // by the whole baseline reported exactly **half** the true curvature, and a
  // circular fixture of 40 m radius read as 79.7 m. That was invisible while
  // the only consumer was {@link TIGHT_BEND_RADIANS_PER_METRE} — signposts
  // merely appeared on bends twice as open as that constant's own comment
  // claims — and it stopped being invisible when {@link bandsAt} started
  // deciding how far scenery may stand from a bending road.
  //
  // ⚠️ **And by the road between those midpoints, not always one window —
  // #4882.** A point-to-point route ends inside a window near its start and
  // its finish, so that chord is shorter and its midpoint nearer. Divided by
  // the whole window, a bend of 25 m read as 38 m ten metres before the
  // finish, and scenery was planted 20 m inside it where the ground reaches
  // 17 to 21: a conifer there blinked every other metre up to the finish.
  const spans = profile.loop
    ? CURVATURE_WINDOW_METRES
    : (distanceOnRoute(profile, at + CURVATURE_WINDOW_METRES) -
        distanceOnRoute(profile, at - CURVATURE_WINDOW_METRES)) /
      2;
  return Math.abs(turn) / spans;
}

/** How much of each cell is filled, where this route runs. */
function densityAt(place: Place): number {
  if (aboveTheTrees(place)) {
    return DENSITY_ABOVE_THE_TREES;
  }
  if (place.steepness >= STEEP_GRADE_PERCENT) {
    return DENSITY_ON_A_PITCH;
  }
  return DENSITY_IN_TREES;
}

/**
 * Whether this point is above the local tree line.
 *
 * The same test the realistic ground's scree goes by (`ground-blend.ts`
 * §`treeLineHeight`), so no tree stands on scree. ⚠️ Not `world.ts`'s, which
 * still shades the bare ground toward rock by its own, lower line: since #5214
 * a high forest stands on stony ground.
 */
function aboveTheTrees(place: Place): boolean {
  return place.altitude >= place.treeLine;
}

/**
 * How much of a place each kind takes, before it is normalised.
 *
 * Three places rather than a blend, because they are genuinely different
 * places and a blend would make every route somewhere in the middle: the
 * valley floor, a pitch cut into the hill, and above the trees. The posts are
 * added on top of all three because they follow the **road** rather than the
 * ground — a bend is posted at any altitude.
 */
function kindWeights(place: Place): readonly number[] {
  // In SCATTER_KINDS order.
  const weights = [0, 0, 0, 0, 0];

  if (aboveTheTrees(place)) {
    weights[3] = WEIGHT_ROCK_ABOVE_THE_TREES;
    weights[2] = WEIGHT_SHRUB_ABOVE_THE_TREES;
  } else if (place.steepness >= STEEP_GRADE_PERCENT) {
    const conifer = coniferShare(place);
    weights[2] = WEIGHT_SHRUB_ON_A_PITCH;
    weights[3] = WEIGHT_ROCK_ON_A_PITCH;
    weights[1] = WEIGHT_TREES_ON_A_PITCH * conifer;
    weights[0] = WEIGHT_TREES_ON_A_PITCH * (1 - conifer);
  } else {
    const conifer = coniferShare(place);
    weights[1] = WEIGHT_TREES * conifer;
    weights[0] = WEIGHT_TREES * (1 - conifer);
    weights[2] = WEIGHT_SHRUB_IN_TREES;
    weights[3] = WEIGHT_ROCK_IN_TREES;
    // ⚠️ **No building here since #460.** A valley floor used to take one in
    // about seventeen of its items, anywhere a tree could stand; buildings are
    // `settlements.ts`'s now, in villages and farmsteads facing the road.
  }

  weights[4] =
    WEIGHT_POST_AT_A_TIGHT_BEND * clamp01(place.curvature / TIGHT_BEND_RADIANS_PER_METRE);
  return weights;
}

/**
 * How much of the standing timber here is conifer rather than broadleaf.
 *
 * Two axes, and the larger wins: **latitude**, because the boreal belt displaces
 * broadleaf entirely by {@link BOREAL_LATITUDE_DEGREES}; and **altitude as a
 * fraction of the local tree line**, because the last trees below any tree line
 * are conifers whatever latitude they are at. A sea-level route at 55° and a
 * 1 200 m route at 45° both come out almost entirely conifer, by two different
 * routes, which is the behaviour wanted.
 *
 * ⚠️ Called only from the branches that use it, which is what keeps a tree line
 * of exactly zero out of the division: at and above
 * `world.ts` §`TREE_LINE_SEA_LEVEL_LATITUDE_DEGREES` the tree line *is* zero, and any
 * altitude at or above zero takes the above-the-trees branch instead. What is
 * left is polar land **below** sea level, where `-430 / 0` is `-Infinity`, the
 * latitude term wins outright and the answer is 1. That is the same
 * two-steps-not-one reasoning `world.ts` §`groundColour` writes down, and it is
 * here for the same reason: a reader checking this line for a divide-by-zero
 * finds one.
 */
function coniferShare(place: Place): number {
  return clamp01(
    Math.max(place.latitude / BOREAL_LATITUDE_DEGREES, place.altitude / place.coniferLine),
  );
}

/**
 * One uniform number, and a weight table, into a kind.
 *
 * The last kind is returned by falling out of the loop rather than by a test of
 * its own, which is not a micro-optimisation: `unit · total` compared against a
 * running sum of the same floats can land a hair the wrong side of the last
 * boundary, and a loop that tested every kind would need an unreachable
 * `return` after it to satisfy the compiler. An unreachable line is one no
 * mutation can turn red, which is the shape §5 exists to keep out.
 */
function pickKind(weights: readonly number[], unit: number): ScatterKind {
  let total = 0;
  for (const weight of weights) {
    total += weight;
  }
  let running = unit * total;
  for (let index = 0; index < weights.length - 1; index += 1) {
    running -= weights[index] as number;
    if (running < 0) {
      return SCATTER_KINDS[index] as ScatterKind;
    }
  }
  return SCATTER_KINDS[weights.length - 1] as ScatterKind;
}

/**
 * What one budget leaves of a route's scenery, wherever the rider is on it —
 * #4833. An item is in a frame **where it is within the budget there and at
 * every place the rider has still to pass before it is behind the camera**, so
 * it comes into a frame once and goes once, out of sight. Before that the
 * budget was spent on each frame alone, and the last few places in it changed
 * hands and changed back as the rider moved: a tree there, gone, and there.
 *
 * ⚠️ **#243's sixth criterion, and the one with a tempting wrong answer.**
 * `found.slice(0, maxItems)` is in cell order, so it keeps everything behind the
 * rider and nothing in front — a wall across the road at whatever distance the
 * budget ran out. A rank that is *inflated by distance ahead of the rider*
 * ({@link SCATTER_NEAR_BIAS}) keeps the near world dense, thins the far world,
 * and never empties it: a far item with a low rank still beats a near item with
 * a high one.
 *
 * ## How
 *
 * The rider's place is read to the cell. At each one the budget has a **bar**:
 * the lowest priority it has no room for, among everything a frame there can
 * hold. An item is drawn while it is under the bar of every place from the
 * rider's to where the camera has gone by it, so no more than the budget ever
 * are, and how far ahead that starts is a fact about the item ({@link Shown.over}). A tree
 * that starts nearer than the end of the view fades in there
 * ({@link ScatterItem.carried}).
 *
 * ## Beside planted trees
 *
 * A village's street trees come out of the same budget ({@link PlantedRoad}),
 * and where they are is known ahead of the rider too, so both are shared out
 * the same way at every place: the generated scenery has what the trees do not
 * want, and never less than {@link NATURAL_SCATTER_SHARE} of the budget where
 * it wants that much; the trees have the rest, the nearest along the road
 * first ({@link plantedInBudget}).
 *
 * Nothing is remembered from the frame before: the same place on the same
 * route has the same scenery however the rider came to it. What it costs is
 * that an item kept out of a frame ahead is kept out of this one too, so a
 * frame may carry a little less than its budget; `scatter.test.ts` §"the
 * budget" says how much.
 */
interface SteadyBudget {
  readonly most: number;
  readonly planted: PlantedRoad | undefined;
  /** How many cells ahead of the rider's and behind it a frame may reach. */
  readonly ahead: number;
  readonly behind: number;
  /** How it is shared at each of the rider's cells. These four are by a cell's wrapped number. */
  readonly rooms: Map<number, Room>;
  /** What of each cell's is ever drawn. */
  readonly shown: Map<number, readonly Shown[]>;
  /** Where along each cell a tree is planted. */
  readonly trees: Map<number, readonly number[]>;
  /** @see treesOver */
  readonly over: Map<number, readonly (DrawnSteps | undefined)[]>;
}

/** What a budget has room for at one place. */
interface Room {
  /** The lowest priority of the generated scenery it has no room for; `Infinity` where it has room for all. */
  readonly bar: number;
  /** How many planted trees. */
  readonly trees: number;
}

/** An item a budget draws, and over which cells ahead of the rider's own and behind it. */
interface Shown extends PlacedInCell {
  readonly over: DrawnSteps;
}

/**
 * The share of the scatter budget the natural scenery keeps, where it wants
 * that much, ahead of the planted street and town trees: **0.5** — PR #3578's
 * review. Measured at the 60-item rung at the edge of `mixedTownFixture`
 * before it: the town's trees took 55 slots and left the countryside 5.
 */
export const NATURAL_SCATTER_SHARE = 0.5;

/** Where the camera has gone by something: **two** cells behind the rider's, 12 m at least. */
const PASSED_CELLS = -2;

/** How many budgets of one route are kept: **4**, a quality ladder's rungs. */
const BUDGETS_KEPT = 4;

/** What stands between two odometer readings under a budget, in the road's order. @see SteadyBudget */
function steadyBetween(
  standing: Standing,
  fromMetres: number,
  toMetres: number,
  budget: ScatterBudget,
): readonly ScatterItem[] {
  const { profile, grid } = standing;
  const { riderMetres, room = Number.POSITIVE_INFINITY, wholeBehind = false } = budget;
  const steady = budgetOf(standing, fromMetres, toMetres, budget);
  const rider = cellOf(grid, riderMetres);
  const out: ScatterItem[] = [];
  const ranks: number[] = [];
  const alongs: number[] = [];
  eachCell(profile, grid, fromMetres, toMetres, (cell, wrapped) => {
    for (const { item, rank, into, over } of shownIn(standing, steady, wrapped)) {
      const along = alongOf(grid, cell, into);
      if (cell - rider > over.ahead || cell - rider < over.behind) continue;
      if (along < fromMetres || along >= toMetres) continue;
      out.push(wholeBehind && along < riderMetres ? wholeOf(item) : item);
      ranks.push(rank);
      alongs.push(along);
    }
  });
  if (out.length <= room) return out;
  return thinned(ranks, alongs, { maxItems: room, riderMetres }).map(
    (index) => out[index] as ScatterItem,
  );
}

/** `item` with no distance it is carried to, so whole at any. The same object where it has none. */
export function wholeOf(item: ScatterItem): ScatterItem {
  return item.carried === undefined ? item : { ...item, carried: undefined };
}

/**
 * Which trees of a budget's {@link ScatterBudget.planted} a frame draws, asked
 * by where along the road each stands: the nearest along it, those behind
 * among them, as many as the generated scenery leaves room for wherever the
 * rider has still to pass with the tree in view. @see SteadyBudget
 */
export function plantedInBudget(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  budget: ScatterBudget,
  land: LandClassMask = NO_LAND_CLASS,
  countryside: Countryside = COUNTRYSIDE,
): (along: number) => boolean {
  const standing = standingAlong(profile, origin, seed, land, countryside);
  const { grid } = standing;
  const steady = budgetOf(standing, fromMetres, toMetres, budget);
  const rider = cellOf(grid, budget.riderMetres);
  return (along) => {
    const at: number = distanceOnRoute(profile, along);
    const cell = cellOf(grid, at);
    // How far ahead that place is on the lap the rider is on; behind, below nought.
    const ahead = profile.loop
      ? modulo(cell - rider + steady.behind, grid.count) - steady.behind
      : cell - rider;
    const wrapped = wrappedCell(grid, cell);
    const order = plantedIn(standing, steady, wrapped).lastIndexOf(at);
    const over = treesOver(standing, steady, wrapped)[order];
    return over !== undefined && ahead <= over.ahead && ahead >= over.behind;
  };
}

/** How many cells `metres` reach over, a rounding error of one not counted. */
function cellsIn(metres: number, span: number): number {
  return Math.ceil(metres / span - 1e-6);
}

/** The unwrapped cell an odometer reading is in. */
function cellOf({ span, shift }: SceneryGrid, metres: number): number {
  return Math.floor((metres + shift) / span);
}

function modulo(value: number, by: number): number {
  return ((value % by) + by) % by;
}

/**
 * A budget over a view that reaches as far as the span asked for, or as far as
 * a frame's own where that is longer: a view cut short at a route's end is the
 * same view.
 */
function budgetOf(
  standing: Standing,
  fromMetres: number,
  toMetres: number,
  { maxItems, riderMetres, offView = 0, planted }: ScatterBudget,
): SteadyBudget {
  const { span } = standing.grid;
  // ⚠️ **Clamped at zero**: a caller asking for no scenery gets none.
  const most = Math.max(0, maxItems);
  // One cell more ahead: the rider is anywhere in theirs.
  const ahead = cellsIn(Math.max(VIEW_AHEAD_METRES, toMetres - offView - riderMetres), span) + 1;
  const behind = cellsIn(Math.max(VIEW_BEHIND_METRES, riderMetres - (fromMetres - offView)), span);
  const known = standing.budgets.find(
    (each) =>
      each.most === most &&
      each.planted === planted &&
      each.ahead === ahead &&
      each.behind === behind,
  );
  if (known !== undefined) return known;
  const made: SteadyBudget = {
    most,
    planted,
    ahead,
    behind,
    rooms: new Map(),
    shown: new Map(),
    trees: new Map(),
    over: new Map(),
  };
  standing.budgets = [made, ...standing.budgets].slice(0, BUDGETS_KEPT);
  return made;
}

/** What `steady` ever draws of one cell. */
function shownIn(standing: Standing, steady: SteadyBudget, wrapped: number): readonly Shown[] {
  return kept(steady.shown, wrapped, () => {
    const { grid } = standing;
    const { ahead, behind, most } = steady;
    const placed = placedIn(standing, wrapped);
    // Room for everything a frame has places for: nothing to share out.
    if (most >= (ahead + behind + 1) * 2 * SCATTER_BANDS_PER_SIDE && steady.planted === undefined) {
      const over: DrawnSteps = { ahead, behind: -behind };
      return placed.map((each) => ({ ...each, over }));
    }
    const last = lastAhead(standing, steady);
    const shown: Shown[] = [];
    for (const each of placed) {
      const { item, rank, into } = each;
      const over = drawnOver(
        last,
        PASSED_CELLS,
        -behind,
        (cells) =>
          priorityOf(rank, cells * grid.span + into) <
          roomAt(standing, steady, wrappedCell(grid, wrapped - cells)).bar,
      );
      if (over === undefined) continue;
      // A tree fades in where it starts nearer than the end of the view.
      const from = over.ahead * grid.span + into;
      const late = over.ahead < last && from < VIEW_AHEAD_METRES;
      const fades = late && (item.kind === 'tree-broadleaf' || item.kind === 'tree-conifer');
      shown.push({ ...each, item: fades ? { ...item, carried: from } : item, over });
    }
    return shown;
  });
}

/**
 * How many cells ahead a place is first in view: the view's own, or on a loop
 * shorter than it, a lap less what is still in view behind, because a frame
 * holds each place once.
 */
function lastAhead({ profile, grid }: Standing, { ahead, behind }: SteadyBudget): number {
  return profile.loop ? Math.min(ahead, grid.count - behind) : ahead;
}

/** The rank a budget is spent by: worse the further ahead of the rider, and no worse behind. */
function priorityOf(rank: number, aheadMetres: number): number {
  return rank * (1 + (SCATTER_NEAR_BIAS * Math.max(0, aheadMetres)) / VIEW_AHEAD_METRES);
}

/** Every cell a frame with the rider in the cell `rider` can hold, wrapped, and how far ahead it is. */
function eachInView(
  standing: Standing,
  steady: SteadyBudget,
  rider: number,
  visit: (wrapped: number, cells: number) => void,
): void {
  const { profile, grid } = standing;
  const last = lastAhead(standing, steady);
  for (let cells = -steady.behind; cells <= last; cells += 1) {
    const cell = rider + cells;
    if (!profile.loop && (cell < grid.first || cell > grid.last)) continue;
    visit(wrappedCell(grid, cell), cells);
  }
}

/** How a budget is shared with the rider in one cell. */
function roomAt(standing: Standing, steady: SteadyBudget, rider: number): Room {
  return kept(steady.rooms, rider, () => {
    let count = 0;
    let trees = 0;
    eachInView(standing, steady, rider, (wrapped, cells) => {
      trees += plantedIn(standing, steady, wrapped).length;
      for (const { rank, into } of placedIn(standing, wrapped)) {
        if (count === PRIORITIES.length) PRIORITIES = grown(PRIORITIES);
        PRIORITIES[count] = priorityOf(rank, cells * standing.grid.span + into);
        count += 1;
      }
    });
    const { most } = steady;
    const reserved = Math.min(count, Math.floor(most * NATURAL_SCATTER_SHARE));
    const natural = Math.max(most - trees, reserved);
    return {
      bar: count <= natural ? Number.POSITIVE_INFINITY : nthLowest(PRIORITIES, count, natural + 1),
      trees: most - Math.min(count, natural),
    };
  });
}

/** The first-lap distances of the trees planted along one cell. */
function plantedIn(standing: Standing, steady: SteadyBudget, wrapped: number): readonly number[] {
  const { planted } = steady;
  if (planted === undefined) return NO_TREES;
  const { grid } = standing;
  return kept(steady.trees, wrapped, () =>
    planted.between(alongOf(grid, wrapped, 0), alongOf(grid, wrapped + 1, 0)),
  );
}

const NO_TREES: readonly number[] = [];

/** Over which cells ahead of the rider and behind each tree planted along one cell is drawn, if ever. */
function treesOver(
  standing: Standing,
  steady: SteadyBudget,
  wrapped: number,
): readonly (DrawnSteps | undefined)[] {
  return kept(steady.over, wrapped, () => {
    const { grid } = standing;
    const last = lastAhead(standing, steady);
    return plantedIn(standing, steady, wrapped).map((_, order) =>
      drawnOver(last, PASSED_CELLS, -steady.behind, (cells) => {
        const rider = wrappedCell(grid, wrapped - cells);
        let nearer = order;
        eachInView(standing, steady, rider, (other, at) => {
          if (at < cells) nearer += plantedIn(standing, steady, other).length;
        });
        return nearer < roomAt(standing, steady, rider).trees;
      }),
    );
  });
}

/** {@link roomAt}'s scratch, grown and never shrunk. */
let PRIORITIES = new Float64Array(512);

function grown(values: Float64Array): Float64Array<ArrayBuffer> {
  const larger = new Float64Array(values.length * 2);
  larger.set(values);
  return larger;
}

/** Fold one integer into a running hash. @see mixInto */
function mix(running: number, value: number): number {
  return mixInto(running, value);
}

/** The hash of one slot. @see slotHash */
function hash(seed: number, cell: number, slot: number): number {
  return slotHash(seed, cell, slot);
}

/** One uniform number in `[0, 1)` from a slot's hash. @see uniformFrom */
function uniform(base: number, stream: number): number {
  return uniformFrom(base, stream);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
