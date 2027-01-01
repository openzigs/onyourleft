// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground beside the road, as a landform the route's own gradient shows on
 * — #458.
 *
 * ## What was wrong, and what this replaces
 *
 * Until #458 the ground was **one flat quad at the rider's own height that
 * moved with them** (`three-renderer.ts` §`GROUND_RADIUS_METRES`, deleted). On
 * a climb the road lifted off a plane that stayed level with the rider, and on
 * a descent it dived through it, so a 10 % hill did not look like a hill: the
 * world beside the road stayed flat whatever the road did. The owner's words
 * are the issue's — *"we also want to ensure the road gradients visually
 * show."*
 *
 * What replaces it is a **corridor of ground either side of the road**, built
 * from the SAME centreline and the SAME normals as the road (`terrain.ts`
 * §`ribbonNormals`), whose height is the road's own height at that point of
 * the route plus a synthesised lateral profile. So on a climb the ground ahead
 * is a hillside at the height of the road ahead, and on a descent it falls
 * away into a valley in front of the rider.
 *
 * ## ⚠️ Where every height comes from — ADR 0009 and #248
 *
 * **From the route profile, and from a seeded hash of where you are, and from
 * nothing else.** There is no elevation off the road in this program: a
 * `RouteProfile` is a line, and an external elevation model is
 * [#248](https://github.com/openzigs/onyourleft/issues/248)'s decision rather
 * than this file's. So the lateral profile is **invented, deterministically**:
 * a smooth field hashed from the route's own seed at nodes
 * {@link RELIEF_SPAN_METRES} apart, read at the WRAPPED route distance — the
 * same principle `scatter.ts` §`scatterAt` states, and for the same reason: a
 * place looks the same on lap two as on lap one, and a route ridden twice looks
 * the same twice.
 *
 * ## ⚠️ An open-world view's ground is the place's — #3094
 *
 * A route's relief is keyed on "this far along the road, this far to its
 * side". An open-world view's road is the street the route takes, so a
 * junction choice made another street the road past the junction and redrew
 * every hill along every way out on the frame of the press. So on a view
 * `scenery-anchor.ts` keys (every open-world view, never a route) the relief
 * is read at the PLACE, in the ride's frame ({@link placeFields}), and measured
 * from the nearest street the ride holds where that is nearer than this road
 * ({@link levelledAt}, `street-levels.ts`): levelled beside every street, the
 * road's and the side streets' alike. What is still the road's: its own
 * height under the verge, which is level on the open world's flat streets
 * until #2899, and the verge itself. A route reads what it always read;
 * `arrangement-unchanged.test.ts` says so.
 *
 * ## ⚠️ The ground never rises into the carriageway
 *
 * Three rules, each with its own constant, and `landform.test.ts` holds every
 * vertex of a sweep over bending and hilly routes to them:
 *
 * 1. **The innermost column IS the road's edge.** Same point, same height, to
 *    the bit — which is the no-crack guarantee, at distance 0 and across a
 *    loop's wrap (#440's lesson). The ground then drops
 *    {@link VERGE_DROP_METRES} over {@link VERGE_METRES}, which is the verge.
 * 2. **Nothing rises above the road within {@link RELIEF_CLEAR_METRES} of its
 *    centreline.** The invented relief is zero there and grows with distance,
 *    so a cutting or a hillside starts beyond the scenery's own near band.
 * 3. **On the inside of a bend the ground is folded in, never through.** A
 *    cross-section longer than the bend's radius would cross the centre of
 *    curvature and stand on the far side of the road; {@link BEND_FOLD_SHARE}
 *    of the radius is the most it reaches. Since #2096 the fold also tapers
 *    back out, {@link REACH_TAPER_PER_METRE} metres of reach a metre of road,
 *    rather than jumping from the fold to the full 420 m between two rows —
 *    which stood the relief up on end as a wall beside the road. The scenery
 *    is placed from the route and knows nothing of either, so since #2099 a
 *    frame keeps only what stands over its own triangles
 *    ({@link standingOnGround}).
 *
 * ⚠️ **What it does not cover, stated rather than hidden:** two stretches of
 * the same corridor that pass within the ground's reach of each other other
 * than through a bend — a road that doubles back across itself without
 * turning. The ground of one could then stand over the other's, though since
 * #4970 not over its road ({@link sinkUnderRoads}). Nothing in a
 * `RouteProfile` can say which of two crossing roads is on top, which is the
 * same reason a tunnel is impossible here (`waterways.ts`).
 *
 * ⚠️ **A road ridden twice — an out-and-back's shared stretch — is #1996's.**
 * Where a later pass runs along an earlier one within a road's width (half a
 * road until #3140; `terrain.ts` §`retracedRows`), the pass further from where the camera
 * looks has no road drawn, and its ground is either sunk out of sight with
 * the turning point closed round the end of the road ({@link retracedRoles},
 * {@link retracedGround}) or, where it only lies alongside, drawn
 * {@link RETRACE_UNDER_METRES} under the nearer pass's. Both passes read one
 * height field ({@link reliefFields}), so changing pass at the turn changes
 * nothing in view. ⚠️ **Under the nearer pass's ROAD, since #3103**, not its
 * own: a recorded way back need not be at the way out's height
 * ({@link nearerRoadHeight}), and its lake is not drawn there either
 * (`waterways.ts` §`waterSurface`).
 *
 * ⚠️ **The inside of a very sharp bend, where the two legs' ground overlaps**
 * (#2096), is #2101's: past the line between the legs each one's ground sinks
 * under the other's ({@link seamReach}), so the leg nearer a point is the
 * one drawn there. Only where the road has turned through more than
 * {@link SEAM_TURN_RADIANS} between them: the legs of a gentler bend still
 * overlap as they did, two sheets at different invented heights, and where
 * the corridor ends past one leg they are held to the road's height at the
 * line and lie within a metre or so of each other.
 *
 * ## ⚠️ A mapped town stands on the flat — #1547
 *
 * Where the ride's land-class mask (`land-class.ts`, #1546) maps built-up
 * land, the invented relief is held to {@link RELIEF_SLOPE} times the distance
 * to it ({@link LandClassMask.builtUpDistances}): **none on the town itself**,
 * so it is the road's own height less the verge, and rising from its edge no
 * faster than the relief rises from the road's clear band. That is the same
 * rule as rule 2 above, with the town's edge for the road's, and it is what
 * keeps a mapped footprint off an invented 20 m bank without a step at the
 * town's edge. A fixed blend margin cannot do both: the relief is up to 45 m,
 * and 45 m over #1547's proposed 30 m is a slope of 1.5, far past anything the
 * relief makes by itself. The water's ceiling is applied after, so a stream's
 * bed is still cut through a town; the road, and the grade a trainer is sent,
 * are untouched. Where nothing is mapped — `NO_LAND_CLASS`, every ride with no
 * corridor — the distance is `Infinity` and every height is today's, to the
 * bit.
 *
 * ## The trainer is untouched
 *
 * **Visual only.** The grade #362 writes to a trainer comes from `gradeAt` on
 * the route profile, and nothing in this file reads or writes a profile. A
 * landform that changed what the rider felt would be the ground telling the
 * trainer something the route did not.
 *
 * Pure, and names no rendering library: `three-renderer.ts` turns what is
 * built here into pixels, and `game.browser.spec.ts` reads those pixels back.
 */

import {
  distanceOnRoute,
  gradeAt,
  type GeographicPosition,
  type RouteProfile,
} from '@onyourleft/domain';

import { hillsLand, type HillsLand } from './far-hills';
import { treeLineHeight } from './ground-blend';
import {
  BARE_ACROSS_MAX_METRES,
  BARE_SURFACES,
  type BareSurface,
  type LandClassMask,
} from './land-class';
import { routeOf, sceneryAnchor, sceneryGrid, type SceneryAnchor } from './scenery-anchor';
import { slotHash, uniformFrom } from './seeded';
import {
  DRY,
  LAKE_BELOW_ROAD_METRES,
  TURNED_ROW,
  waterNearRoute,
  waterShaping,
  waterways,
  type TurnedRows,
  type WaterShaping,
  type Waterways,
} from './waterways';
import {
  drawnElevationAt,
  RETRACE_HEADING_COSINE,
  RETRACE_OVERLAP_METRES,
  RETRACE_RATIO,
  ROAD_WIDTH_METRES,
  corridorNormals,
  corridorOrigin,
  drawnRoadFrame,
  localGroundPosition,
  reframedGround,
  VIEW_BEHIND_METRES,
  type CorridorOrigin,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';

/** Half the road, which is where the ground starts. */
const ROAD_HALF_WIDTH_METRES = ROAD_WIDTH_METRES / 2;

/**
 * How far out from the road's edge the verge drops, in metres: **0.6**.
 *
 * This repository's own choice: enough that the road reads as a raised
 * surface from a camera 2 m up (`camera.ts`), short enough to stay inside the
 * 3 m verge `scatter.ts` keeps bare.
 */
export const VERGE_METRES = 0.6;

/**
 * How far below the road the ground beside it is, in metres: **0.25** — the
 * figure the flat quad this replaces sat under the road by
 * (`GROUND_BELOW_ROAD_METRES`), kept so that the near ground reads as it did.
 */
export const VERGE_DROP_METRES = 0.25;

/**
 * How far from the centreline the invented relief starts, in metres: **12**.
 *
 * ⚠️ **The rule that keeps the ground out of the carriageway**, and it is set
 * past the road (3.5 m), the verge (0.6 m) and the first two of `scatter.ts`'s
 * five bands, so the near scenery stands on level ground beside the road and a
 * hillside begins behind it. Within it the ground is the road's own height less
 * the verge drop, and never above it.
 */
export const RELIEF_CLEAR_METRES = 12;

/**
 * How fast the invented relief may grow with distance from the road: **0.18**
 * of a metre up or down per metre out — about 10°.
 *
 * This repository's own choice, and a slope rather than a height because what
 * the eye reads as a landform is the angle: a ground that rose 45 m at the edge
 * of the fog and nothing near the road would read as a wall at the horizon.
 */
export const RELIEF_SLOPE = 0.18;

/** The most the invented relief may rise or fall, in metres: **45**. */
export const RELIEF_MAX_METRES = 45;

/**
 * How far apart along the route the relief field's hashed nodes are, in
 * metres: **180**.
 *
 * Long against the corridor's ten-metre rows, so that the ground's shape is
 * carried by the field rather than by the rows sampling it — the rows slide
 * with the rider (`terrain.ts` §`roadCorridor` builds them from the odometer),
 * and a field that varied inside one row spacing would visibly wobble as they
 * moved.
 */
export const RELIEF_SPAN_METRES = 180;

/**
 * How steeply the ground crosses the road where the road climbs, as a share of
 * the road's own gradient: **2**.
 *
 * ⚠️ **What makes a climb read as a hillside rather than as a ramp.** A road up
 * a hill is cut into the side of it, so the ground rises on one side and falls
 * away on the other; a landform that only followed the road's height would
 * tilt the whole view with the camera and look level. So beyond
 * {@link RELIEF_CLEAR_METRES} the ground takes a cross-slope of this many times
 * the road's own gradient, UP on one side and DOWN on the other — which side is
 * a seeded field along the route, so it is the same side every lap. On the
 * level there is none. This repository's own number, by eye against #458's
 * first screenshots, where a 10 % climb without it read as a flat field.
 */
export const CROSS_SLOPE_PER_GRADE = 2;

/**
 * Over how much gradient the cross-slope's corner at a crest is rounded, as a
 * fraction: **0.02** — two percent, under which a road is as good as level.
 */
const TILT_ROUNDING_GRADE = 0.02;

/**
 * How sharply the uphill side is chosen: the side field is multiplied by
 * **3** and clamped, so most of a route has one side fully uphill and the
 * change from one side to the other takes a third of a node's span rather
 * than a single row.
 */
const UPHILL_STEEPNESS = 3;

/**
 * Where the near relief field hands over to the far one, in metres from the
 * centreline: from **40** to **300**. Two fields rather than one, so that a
 * hillside beside the road can fall into a valley further out.
 */
export const RELIEF_BLEND_METRES = [40, 300] as const;

/** Its two ends, by name: {@link groundHeight} reads them at every vertex of every frame. */
const [BLEND_FROM_METRES, BLEND_TO_METRES] = RELIEF_BLEND_METRES;

/**
 * The share of a bend's radius the ground may reach on its inside: **0.9**.
 *
 * A cross-section longer than the radius crosses the centre of curvature and
 * stands on the far side of the road. `scatter.ts` §`BEND_INNER_SHARE` keeps
 * its scenery to 0.6 of the radius, measured over a longer window; this is the
 * ground's own bound and it only has to stop a fold.
 */
export const BEND_FOLD_SHARE = 0.9;

/**
 * How far from the centreline each column of the ground stands, in metres.
 *
 * The first two are the road's edge and the foot of the verge; the rest
 * roughly double, because a metre of ground 300 m away is a fraction of a pixel
 * and a metre beside the road is a great many. The last, **420 m**, is past
 * the corridor's own 400 m, where `world.ts` has faded everything by at least
 * three-quarters into the horizon.
 */
export const TERRAIN_COLUMN_OFFSETS: readonly number[] = [
  ROAD_HALF_WIDTH_METRES,
  ROAD_HALF_WIDTH_METRES + VERGE_METRES,
  8,
  RELIEF_CLEAR_METRES,
  18,
  27,
  40,
  60,
  90,
  135,
  200,
  300,
  420,
];

/**
 * How many bands of ground each side has: the gaps between the columns, **12**.
 *
 * ⚠️ **The unit `quality.ts` spends terrain in.** A rung draws the innermost
 * so many bands and no more — `three-renderer.ts` draws a prefix of the index
 * list, which {@link terrainCorridor} orders innermost band first for exactly
 * that reason. The columns themselves never change, so a rung moves no vertex
 * and scenery standing on the ground stands on the same ground at every rung.
 */
export const TERRAIN_BANDS = TERRAIN_COLUMN_OFFSETS.length - 1;

/** Columns per side. */
const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

/**
 * The band indices {@link slotHash} hashes the relief under, well outside
 * anything `scatter.ts` hashes a band as, so a place's ground and the trees on
 * it do not correlate.
 */
const RELIEF_KEY = 0x2_0000;

/** How much the ground's own colour varies, either way, as a share: **6 %**. */
export const TERRAIN_MOTTLE = 0.06;

/**
 * How long a field beside the road is, nominally, in metres: **90** — #460.
 *
 * Here rather than in `settlements.ts`, which walls the fields, because the
 * ground's own patchwork (#425) is drawn on the same grid and the two must not
 * disagree about where a field ends: a wall that stood across the middle of a
 * field of one colour would be a wall between nothing.
 */
export const FIELD_SPAN_METRES = 90;

/**
 * The field length that divides this route evenly — {@link FIELD_SPAN_METRES}
 * stretched, as `scatter.ts` §`cellSpanMetres` stretches its cells, so a loop's
 * seam is a field boundary and lap two's fields are lap one's. An open-world
 * view's is {@link FIELD_SPAN_METRES} itself, counted in ride distance (#3055,
 * `scenery-anchor.ts`).
 */
export function fieldSpanMetres(profile: RouteProfile): number {
  return sceneryGrid(profile, FIELD_SPAN_METRES).span;
}

/**
 * How many fields the ground's patchwork wraps by — {@link TerrainMesh.fieldCount}:
 * a lap's, on a route; on an open-world view, which wraps nothing, more fields
 * than any ride has (2²⁴ of them, 1.5 million km).
 */
const UNWRAPPED_FIELD_COUNT = 2 ** 24;

/** The ground beside the road for one frame, ready to become a vertex buffer. */
export interface TerrainMesh {
  /** Three floats a vertex. @see TerrainMesh.rows for the layout */
  readonly vertices: Float32Array;
  /**
   * Three floats a vertex, unit length and pointing up.
   *
   * ⚠️ **Computed here, from the grid**, because the ground is LIT since #458
   * — the one decision the issue asks to be recorded. The flat quad was unlit,
   * which was right for a horizontal plane (`world.ts` makes a horizontal
   * surface receive exactly 1) and is exactly the defect for a slope: an unlit
   * hillside is the same colour as a level field, and the hill does not read.
   */
  readonly normals: Float32Array;
  /** Three floats a vertex, linear, multiplying the ground colour: the mottle. */
  readonly colours: Float32Array;
  /**
   * One byte a vertex: what mapped bare ground it stands on — #2700. 0 where
   * the ground is not `bare` (it grows), else one more than its surface's
   * index in `land-class.ts` §`BARE_SURFACES` ({@link surfaceByte}).
   * `three-renderer.ts` §`TerrainBelt` draws each in its own colour.
   *
   * ⚠️ **Not a vertex attribute**: the renderer folds it into the colours it
   * uploads, so the ground's program reads what it always read.
   */
  readonly surfaces: Uint8Array;
  /**
   * Two floats a vertex: the row's ODOMETER and the signed lateral offset, in
   * metres. Where on the route a vertex stands, in the route's own frame, for a
   * shader that draws something tied to the route rather than to the screen
   * (#425's surface detail, #460's field patchwork).
   */
  readonly fields: Float32Array;
  /**
   * Triangles, innermost band first — both sides, every row — then the next
   * band out. @see TERRAIN_BANDS for why the order is load-bearing.
   * ⚠️ **Borrowed**: shared by every mesh of the same row count, except in a
   * frame with {@link undrawn} rows, where it is lent with the vertices, the
   * six indices of every quad not drawn are one vertex, and a turned row's
   * step to its anchor is filled. Its length and its bands are the same
   * either way. @see withoutPairs
   */
  readonly indices: Uint32Array;
  /**
   * #4599: one byte a row, {@link LEFT_OUT} (1) where the quads between that
   * row and the next are NOT drawn, both sides and every band. Any other
   * byte that is not 0 is a pair that IS drawn and carries a riser. Absent
   * where {@link indices} is the shared list. The bytes say everything the
   * lent list holds, so two frames with the same bytes have the same list.
   * Lent with the rest of the mesh. @see undrawnPairs
   *
   * ⚠️ **Whoever walks the ground's quads by row reads it**, as
   * {@link indices} already leaves them out: {@link standingOnGround} and
   * its kin here, and `ground-blob.ts`. A quad left out stands nothing and
   * shades nothing.
   */
  readonly undrawn?: Uint8Array | undefined;
  /**
   * #4703: `true` where the last row's outer columns were moved off its
   * cross-section, along the edge of another leg's ground
   * ({@link joinFarEnd}); absent in every other frame. Said by the join
   * itself, where it is done, and not read back off the vertices: a Float32
   * position 20 km from the origin cannot tell a moved row from one that was
   * rounded.
   *
   * ⚠️ **Whoever reads the ground by pairs of cross-sections reads it**: the
   * last pair's ground lies past both of its rows' cross-sections.
   * @see fannedPairs
   */
  readonly joined?: true | undefined;
  /**
   * #4594: `true` where the FIRST row was moved back off its cross-section, in
   * under another pass's ground ({@link runOnBehind}); absent in every other
   * frame. Read as {@link joined} is, and said the same way, by who moved it.
   */
  readonly ranOn?: true | undefined;
  /**
   * #4970: `true` where some of this ground was sunk under another stretch of
   * the road ({@link sinkUnderRoads}); absent in every other frame.
   */
  readonly sunken?: true | undefined;
  /**
   * How many cross-sections there are: the corridor's own centreline points.
   * Vertex `(row, side, column)` is at `row · 2 · columns + side · columns +
   * column`, side 0 the normal's — the RIGHT, since #583 — and 1 the left,
   * column 0 the road's edge. ⚠️ Side 0 was called the left until #583, when
   * the world was a mirror of its map and the normal pointed at the map's
   * left; on the screen it was always the right.
   */
  readonly rows: number;
  /** Indices a band spends, both sides, every row: for a draw range. */
  readonly indicesPerBand: number;
  /**
   * How long this route's fields are, in metres — {@link fieldSpanMetres}.
   * The ground's patchwork is drawn on it, and the walls stand on it.
   */
  readonly fieldSpan: number;
  /**
   * How many fields a lap of this route has, each side: `totalDistance /
   * fieldSpan`, a whole number by construction.
   *
   * ⚠️ **What makes lap two's patchwork lap one's** — #468's review, B3.
   * {@link TerrainMesh.fields} carries the ODOMETER, which keeps counting on
   * lap two, and the shader picked each field's colour from
   * `floor(odometer / fieldSpan)`: the same field was a different colour every
   * lap while the walls between them, which `settlements.ts` places on the
   * wrapped field, stayed put. The shader now wraps that index by this count.
   * The odometer rather than the wrapped distance stays in the attribute
   * because the attribute is INTERPOLATED: a triangle across a loop's seam
   * with 4 995 at one corner and 5 at the next would sweep through every
   * field between them — #440's lesson, in a varying.
   */
  readonly fieldCount: number;
  /**
   * The tree line as a height in this corridor's frame — #627: where the
   * realistic ground turns to scree. `ground-blend.ts` §`treeLineHeight`.
   */
  readonly treeLine: number;
  /**
   * #4065: the rows turned round a turning point ({@link retracedRoles}'
   * `CAP`), each one's anchor, angle and way — absent where no row is. Lent
   * with the rest of the mesh. `waterways.ts` §`waterSurface` reads it to
   * draw a lake's water over the ground {@link retracedGround} shapes there
   * for it.
   */
  readonly turned?: TurnedRows | undefined;
  /**
   * Which build lent {@link vertices}, {@link normals}, {@link colours} and
   * {@link fields} — #469 — and, since #2700, {@link surfaces}. Absent on a
   * mesh somebody owns outright (a copy, or one built by hand in a test).
   *
   * ⚠️ **Those arrays are BORROWED, and valid until the next
   * {@link terrainCorridor}.** They are storage this module keeps and writes
   * again on the next build, for the reason {@link indices} already was: a
   * frame that allocates four fresh arrays sixty times a second is a GC pause
   * every few seconds on a phone, which is #323's stutter arriving from the
   * other side. So a mesh held across another build reads the NEWER build's
   * ground. `three-renderer.ts` §`TerrainBelt.update` refuses a stale lease
   * rather than drawing it, and `frame-testing.ts` §`retainedFrame` is how a
   * caller that must hold two frames at once takes a copy.
   */
  readonly lease?: number | undefined;
}

/**
 * The distant hills — #458's "distant relief silhouette".
 *
 * A ring of {@link HORIZON_SEGMENTS} tops at {@link HORIZON_RADIUS_METRES}
 * around the camera, heights relative to the route's first point. It is drawn
 * unfogged (at its distance fog would take all of it) and hazed toward the
 * horizon colour instead, and it reaches down to {@link HorizonRelief.base} so
 * that nothing below the horizon is ever sky once the corridor's own ground has
 * ended.
 */
export interface HorizonRelief {
  /** Heights of the ridge, in local metres, one per segment round the ring. */
  readonly tops: Float32Array;
  /** Just below the lowest point of the route: where the ridge's haze ends. */
  readonly foot: number;
  /**
   * The middle of the route's own elevation range, in local metres — what the
   * ridge stands above, and since #622 where the realistic world's valley haze
   * begins (`realistic-light.ts` §`valleyHazeFactor`).
   */
  readonly middle: number;
  /** Far below everything: where the ring's skirt ends. */
  readonly base: number;
  /**
   * #4065: how much of each segment's direction past the ground is the map's
   * open water, from 0 to 1, one per segment ({@link horizonSea}). All zero
   * on a ride with no mask. {@link horizonTop} lowers a segment toward
   * {@link seaLevel} by it, and the renderer hazes its ridge toward the foot
   * by it, so the map's sea runs on to the horizon rather than to a hill.
   */
  readonly sea: Float32Array;
  /**
   * #4065: where a segment that is all sea stands, in local metres: the
   * route's lowest point less `waterways.ts` §`LAKE_BELOW_ROAD_METRES`, the
   * level of the lowest water drawn beside it. The realistic world's crest
   * floor holds it up to the photograph's skyline (#544).
   */
  readonly seaLevel: number;
  /** #4643: how much of the country each way is wood, and how much fields (`far-hills.ts`). */
  readonly land: HillsLand;
}

/** How many tops the ring has. Enough to read as hills rather than as teeth. */
export const HORIZON_SEGMENTS = 48;

/**
 * How far out the ring stands, in metres: **1 100**. Past the corridor's
 * ground (420 m), inside the camera's 2 000 m far plane at every corner of the
 * ring's segments.
 */
export const HORIZON_RADIUS_METRES = 1_100;

/**
 * How high the ridge stands above the middle of the route's own elevation
 * range, in metres: from **30** to **150**. A flat route still has hills on its
 * horizon — a dead-flat skyline reads as the edge of the world rather than as
 * distance — and a mountain route's ridge is lifted by its own range. That is
 * the stylised world's picture; the realistic world moves the whole ridge to
 * the rider's own height (`realistic-light.ts` §`ridgeLift`, #5026).
 */
export const HORIZON_RISE_METRES = [30, 150] as const;

/** The most elevation samples the ring reads to find a route's range. */
const HORIZON_SAMPLE_LIMIT = 256;

/**
 * #4065: the step {@link horizonSea} takes along each segment's line from the
 * camera, in metres: **20**, four mask cells (`land-class.ts`
 * §`LAND_CLASS_CELL_METRES`). 55 steps to the ring, so 2 640 points each
 * time the lines are walked, which is once a place the camera is in
 * ({@link HORIZON_SEA_PLACE_METRES}), not once a frame.
 */
export const HORIZON_SEA_STEP_METRES = 20;

/**
 * #4065: how long a stretch of open water a line must have held, up to the
 * last point the map read, for that water to run on whole past the end of the
 * tiles, in metres: **160**, eight steps; a shorter stretch runs on in
 * proportion ({@link horizonSea}).
 *
 * *This repository's choice*, between two pulls. On a coast road where the sea
 * begins 60 to 180 m from the road and the tiles end 300 to 600 m out, the
 * shortest stretch is about 120 m, and a longer length leaves a low swell over
 * the sea there. A river at the tiles' edge is rarely 60 m across, and a
 * shorter length sinks more of the hill behind it, in bigger steps.
 */
export const HORIZON_SEA_RUN_ON_METRES = 160;

/**
 * #4065: the grid the camera's place is rounded to before {@link horizonSea}
 * walks its lines, in metres: **5**, one mask cell (`land-class.ts`
 * §`LAND_CLASS_CELL_METRES`). At most 3.6 m from the camera, which at the
 * ring is under a fifth of a degree.
 */
export const HORIZON_SEA_PLACE_METRES = 5;

/**
 * The ground's height at a point, in local metres — what a thing standing
 * there stands on.
 *
 * `routeDistance` is where on the route the point is BESIDE, and
 * `signedLateral` how far from the centreline, positive on the normal's side
 * — the RIGHT, since #583 — the frame `terrain.ts` builds the road's columns
 * in. Piecewise-linear across
 * {@link TERRAIN_COLUMN_OFFSETS}, which is what the mesh is, so a tree placed at
 * this height stands on the triangles the renderer draws rather than on a
 * smoother surface nobody sees. `landform.test.ts` samples the mesh itself to
 * say so.
 */
export function terrainHeightAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  routeDistance: number,
  signedLateral: number,
  /**
   * The ride's land-class mask — #1547: the ground is levelled under mapped
   * built-up land, so a thing standing there stands on the levelled ground.
   * Required, so no caller can forget it: `NO_LAND_CLASS` is passed, never
   * defaulted.
   */
  land: LandClassMask,
): number {
  const wrapped = distanceOnRoute(profile, routeDistance);
  const road = drawnElevationAt(profile, wrapped) - origin.elevation;
  const side = signedLateral >= 0 ? 0 : 1;
  const lateral = Math.abs(signedLateral);
  if (lateral <= ROAD_HALF_WIDTH_METRES) {
    return road;
  }
  const ways = waterways(profile, seed, land);
  // ⚠️ **Inside the clear band there is no relief to read**, so the hashed
  // fields are not drawn at all: the ground there is the road less the verge,
  // under whatever ceiling water puts on it. A third of the scenery stands in
  // that band, and this is the whole of what it costs to stand it there.
  if (lateral <= RELIEF_CLEAR_METRES && ways.crossings.length + ways.lakes.length === 0) {
    return groundHeight(
      road,
      NO_RELIEF,
      lateral,
      DRY,
      Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    );
  }
  // #3094: an open-world view's relief is the place's, not the road's.
  const anchor = sceneryAnchor(profile);
  // The far field starts to count at the blend's near end; a bracket that
  // ends inside it reads only the near field, and no bracket reads the mottle.
  const fields =
    anchor === undefined
      ? reliefFields(
          profile,
          seed,
          wrapped,
          side,
          lateral < (RELIEF_BLEND_METRES[0] as number) ? 'height-near-the-road' : 'everything',
        )
      : NO_RELIEF;
  const sign = side === 0 ? 1 : -1;
  const shaped = (offset: number): WaterShaping =>
    waterShaping(ways, profile, origin, wrapped, offset * sign, road);
  let column = 0;
  while (column < COLUMNS - 2 && lateral > (TERRAIN_COLUMN_OFFSETS[column + 1] as number)) {
    column += 1;
  }
  const inner = TERRAIN_COLUMN_OFFSETS[column] as number;
  const outer = TERRAIN_COLUMN_OFFSETS[column + 1] as number;
  const share = Math.min(1, (lateral - inner) / (outer - inner));
  // #1547: each column's own hold, at where that column stands beside the
  // drawn road — the point the mesh's vertex is built at.
  const levelsLand = land.levellingBytes > 0 && lateral > RELIEF_CLEAR_METRES;
  // #4065: and no hill on the map's water, as the mesh's column there has none.
  const mappedRoute = land.bytes > 0 && anchor === undefined && lateral > RELIEF_CLEAR_METRES;
  const frame =
    levelsLand || mappedRoute || anchor !== undefined
      ? drawnRoadFrame(profile, origin, wrapped)
      : undefined;
  if (frame === undefined || !levelsLand) {
    LEVEL_HOLDS[0] = Number.POSITIVE_INFINITY;
    LEVEL_HOLDS[1] = Number.POSITIVE_INFINITY;
  } else {
    LEVEL_POINTS[0] = frame.x + frame.normalX * inner * sign;
    LEVEL_POINTS[1] = frame.z + frame.normalZ * inner * sign;
    LEVEL_POINTS[2] = frame.x + frame.normalX * outer * sign;
    LEVEL_POINTS[3] = frame.z + frame.normalZ * outer * sign;
    reliefHolds(land, 2);
  }
  const fromHold = LEVEL_HOLDS[0] as number;
  const toHold = LEVEL_HOLDS[1] as number;
  if (anchor !== undefined && frame !== undefined) {
    // #3094: each column's own place, where the mesh's vertex is built.
    const height = (offset: number, hold: number): number => {
      const x = frame.x + frame.normalX * offset * sign;
      const z = frame.z + frame.normalZ * offset * sign;
      const here = atPlace(anchor, origin, seed, x, z, offset);
      return groundHeight(road, here, offset, shaped(offset), hold, hold, placeLevelled);
    };
    const near = height(inner, fromHold);
    return near + (height(outer, toHold) - near) * share;
  }
  const crest = (offset: number, hold: number): number =>
    frame !== undefined &&
    onMappedWater(
      land,
      mappedRoute,
      frame.x + frame.normalX * offset * sign,
      frame.z + frame.normalZ * offset * sign,
    )
      ? 0
      : hold;
  const from = groundHeight(road, fields, inner, shaped(inner), fromHold, crest(inner, fromHold));
  const to = groundHeight(road, fields, outer, shaped(outer), toHold, crest(outer, toHold));
  return from + (to - from) * share;
}

/**
 * Whether the ground at `(x, z)` beside a route is on the map's water — #4065:
 * the mask's `water`, open water or wetland. There the invented relief may
 * fall but not rise (`groundHeight`'s `crest`), so no hill of grass stands on
 * the map's sea where no lake is drawn over it: water further out than a
 * nearer lake or wetland beside the road ({@link waterways}' mapped lakes
 * take the first water out from the road on each side), or a wetland shorter
 * than a lake. Measured on 2026-12-09 on the owner's coastal route (the
 * place is not named): beside the way home from a turning point, wetland
 * from 16 m out with the sea behind it from 250 m, and the relief stood 16 to
 * 19 m high on the sea there. `mapped` is false where it does not apply: no
 * mask, or an open-world view, whose relief is its place's.
 */
function onMappedWater(land: LandClassMask, mapped: boolean, x: number, z: number): boolean {
  return mapped && land.classAt(x, z) === 'water';
}

/**
 * The ground either side of this frame's road.
 *
 * Built from the corridor itself — its centreline and {@link corridorNormals} —
 * so its innermost column coincides with the road's outermost to the bit.
 */
export function terrainCorridor(
  profile: RouteProfile,
  origin: CorridorOrigin,
  corridor: RoadCorridor,
  seed: number,
  /**
   * The ride's land-class mask — #1547: the ground is levelled under mapped
   * built-up land. Required: `scene.ts` passes the ride's, or `NO_LAND_CLASS`
   * explicitly, so an optional parameter nobody supplies cannot pass for
   * wiring (`check-wiring.mjs` §Limits).
   */
  land: LandClassMask,
): TerrainMesh {
  // #459. The streams and lakes, as a ceiling on the ground and a damping of
  // its relief. @see waterShaping
  const ways = waterways(profile, seed, land);
  const hasWater = ways.crossings.length + ways.lakes.length > 0;
  // #3055: the patchwork's odometer is ride distance on an open-world view,
  // so its fields are the walls' (`settlements.ts`) on every view.
  const anchor = sceneryAnchor(profile);
  const shift = anchor?.origin ?? 0;
  const centre = corridor.centre;
  const rows = centre.length;
  // #4594: the road's own, the route's where the drawn points were moved.
  const normals2d = corridorNormals(corridor);
  const lent = terrainScratchFor(rows);
  // #1996: which points of another pass of this road drawn elsewhere have
  // no ground of their own (@see retracedRoles). Nothing here reads those as
  // road: not the fold, not the clearance, not a seam. Every other row's
  // role is `KEPT`, 0.
  const roles = retracedRoles(centre, normals2d, corridor.retraced, lent);
  const retraced = lent.roles;
  // #4703: a frame that holds two passes of one road, with the corridor
  // ending on a stretch of drawn road. Nothing this asks for is done in any
  // other, so a ride with no turnaround is built as it was. @see joinFarEnd
  const endsOnRoad =
    rows > 2 &&
    corridor.retraced.includes(1) &&
    corridor.retraced[rows - 1] !== 1 &&
    corridor.retraced[rows - 2] !== 1 &&
    retraced[rows - 1] === KEPT &&
    retraced[rows - 2] === KEPT;
  // ⚠️ **The erosion and the taper run BEFORE `clearReach`** (#2097's review).
  // `clearReach` only vouches for the laterals it probes, and a taper after it
  // lowered a row's reach to one it never did: ground stood 8.6 m over a
  // hairpin's far leg. On the tapered reach it probes the very laterals the
  // ground is built at. Its own cuts are not tapered: they are the clearance,
  // and are what they were before #2096.
  const reach = clearReach(
    centre,
    normals2d,
    tapered(
      centre,
      keptFolds(
        steadied(foldReach(centre, normals2d, lent.reach, retraced), lent.steadied),
        lent.folds,
      ),
    ),
    retraced,
    stepsOffTheRoad(corridor),
    corridor.unmoved !== undefined,
    endsOnRoad,
  );
  // #2101: where another leg of this road takes over each side, from the
  // reach every side ends up with — the other leg's ground has to be there.
  // `clearReach` probes the columns' own offsets, and a column drawn in
  // towards a seam stands between the seam and its offset, sunk.
  // How far the corridor turns, for this and for {@link sinkUnderRoads}.
  const turned = turnOf(normals2d, rows, lent.turns);
  const seams = seamReach(
    centre,
    normals2d,
    reach,
    lent.seams,
    lent.shallow,
    lent.meets,
    lent.holds,
    retraced,
    corridor.retraced,
    turned,
    corridor.steadied === true,
  );
  const { shallow, meets } = lent;
  // And how far each side may sink past its seam: a metre where it has
  // only the shallow seam, deepening along the road from there.
  const depths = roadToNone(centre, seams, lent.depths);
  // And how far each side is along the road from a row whose side has any
  // seam: the relief may stand up again only away from one. @see SEAM_CREST_FADE_METRES
  const away = roadToSeam(centre, shallow, lent.holds, lent.away);
  // And the line each side is held to, let out along the road from the rows
  // that have a seam rather than dropped where they stop having one, and
  // the height each side moves by to meet the other leg. @see meetingRises
  const lines = tapered(centre, heldLines(shallow, lent.holds, lent.lines));
  const rises = meetingRises(centre, shallow, meets, lent.rises);
  const perRow = COLUMNS * 2;
  const { vertices, colours, fields, normals, surfaces } = lent;
  // #1547: asked only where the mask levels anything, so a ride with no
  // corridor pays nothing for it and builds today's ground to the bit.
  const levelled = land.levellingBytes > 0;
  // #2700: and the bare ground only where the mask holds any class at all.
  // Lent, so a row no pass below writes — a sunk one — must read as grown.
  const mapped = land.bytes > 0;
  // #4065: a route's ground stands no hill on the map's water.
  const mappedRoute = mapped && anchor === undefined;
  surfaces.fill(0);

  // #4703: 0 until the undrawn rows between two passes are behind us.
  let farPassUnder = 0;
  for (let row = 0; row < rows; row += 1) {
    if (corridor.retraced[row] === 1) farPassUnder = FAR_PASS_UNDER_METRES;
    if (retraced[row] !== KEPT) continue;
    const point = centre[row] as CorridorPoint;
    const normalX = normals2d[row * 2] as number;
    const normalZ = normals2d[row * 2 + 1] as number;
    // #569: whether any water reaches this cross-section at all, asked once a
    // row. Where none does, `waterShaping` would answer DRY at every column.
    const wetRow = hasWater && waterNearRoute(ways, profile, point.distance);
    // #1996: a pass alongside a nearer one keeps its ground, under the
    // nearer one's. @see RETRACE_UNDER_METRES
    // #3103: under the nearer one's ROAD, not its own: two passes of one place
    // need not have one height (@see nearerRoadHeight). And let in from the
    // ends of the run, where the row beside it is drawn (@see UNDER_RAMP_METRES).
    // #3122: and only as far under it as the nearer pass's own ground covers
    // this one's: where it does not — the inside of its U-turn, folded —
    // this pass's ground is the ground, met at the nearer road's height.
    // @see coveredShare
    const alongside = corridor.retraced[row] === 1;
    const overNearer = alongside ? point.y - nearerRoadHeight(centre, corridor.retraced, row) : 0;
    const letIn = alongside
      ? smoothstep01(fromDrawnRow(centre, corridor.retraced, row) / UNDER_RAMP_METRES)
      : 0;
    for (let side = 0; side < 2; side += 1) {
      const sign = side === 0 ? 1 : -1;
      // #3094: on an open-world view, each vertex reads its own place's.
      const relief =
        anchor === undefined ? reliefFields(profile, seed, point.distance, side) : NO_RELIEF;
      const limit = reach[row * 2 + side] as number;
      const seam = seams[row * 2 + side] as number;
      const held = shallow[row * 2 + side] as number;
      const line = lines[row * 2 + side] as number;
      // How far this side moves towards the other leg's road height by the
      // line, and from where: a side lowered from the verge's foot, a side
      // raised from the clear band's edge, each its share of the difference
      // by the width it has, so the two meet on the line at one slope.
      // Nothing far from any seam, where `line` is `Infinity` and `rise`
      // nought, and `rise` fades along the road past it. @see meetingRises
      const rise = rises[row * 2 + side] as number;
      const from = rise < 0 ? ROAD_CLEARANCE_METRES : RELIEF_CLEAR_METRES;
      const ramp = Math.max(
        1,
        Math.max(0, line - ROAD_CLEARANCE_METRES) + Math.max(0, line - RELIEF_CLEAR_METRES),
      );
      const meet = rise === 0 ? 0 : (rise * Math.max(0, line - from)) / ramp;
      // And sunk past the seam faster than the other leg's ground falls away
      // from it towards its own road, which it does at `rise` over `ramp`, on
      // top of the relief.
      const sinking = SEAM_SINK_PER_METRE + (2 * Math.abs(rise)) / ramp;
      const deepest =
        SHALLOW_SINK_METRES + SEAM_DEEPEN_PER_METRE * (depths[row * 2 + side] as number);
      const tint = 1 + TERRAIN_MOTTLE * relief.mottle;
      // How much of the hold on the relief's rising part is let go: none on
      // a row with a seam, all of it {@link SEAM_CREST_FADE_METRES} of road on.
      const crestShare = Math.min(1, (away[row * 2 + side] as number) / SEAM_CREST_FADE_METRES);
      columnLaterals(limit, line);
      // #1547: every column's hold, asked in one call where anything is levelled.
      if (levelled) {
        for (let column = 0; column < COLUMNS; column += 1) {
          const lateral = LATERALS[column] as number;
          LEVEL_POINTS[column * 2] = point.x + normalX * lateral * sign;
          LEVEL_POINTS[column * 2 + 1] = point.z + normalZ * lateral * sign;
        }
        reliefHolds(land, COLUMNS);
      }
      // #4986: and across the bed of a road not drawn, which nothing covers.
      if (alongside) LATERALS[0] = bedEdge(centre, row, sign, normalX, normalZ);
      for (let column = 0; column < COLUMNS; column += 1) {
        const lateral = LATERALS[column] as number;
        const at = row * perRow + side * COLUMNS + column;
        const x = point.x + normalX * lateral * sign;
        const z = point.z + normalZ * lateral * sign;
        vertices[at * 3] = x;
        const shaping = wetRow
          ? waterShaping(ways, profile, origin, point.distance, lateral * sign, point.y)
          : DRY;
        // Column 0 is `point.y` exactly: `groundHeight` drops nothing and adds
        // no relief at the road's half-width, so the edge needs no special case.
        const hold = levelled ? (LEVEL_HOLDS[column] as number) : Number.POSITIVE_INFINITY;
        // #2101: held to the seam with another leg as to a town's edge, so
        // the two meet on it at the road's own height rather than at two
        // invented ones, and sunk past it under that leg's ground — by no
        // more than a metre where that leg's ground does not cover the rest
        // (`held`, the shallow seam), and deepening from there along the
        // road. Neither where no other leg takes over: both are `Infinity`.
        // The relief is held to `line`, the seam let out along the road, which
        // is `held` or nearer, and `Infinity` only far from any seam.
        const flat = Math.min(hold, RELIEF_SLOPE * Math.max(0, line - lateral));
        // And no higher than the road within it, near a seam, while past it
        // the relief may fall as it did before #2101: the owner's ruling of
        // 2026-11-04. @see SEAM_CREST_FADE_METRES
        // #4065: and none at all on the map's water. @see onMappedWater
        // Asked only past the clear band, where the relief is zero and `crest`
        // cannot change the height: as `terrainHeightAt` does.
        // #4970: the class is read once a vertex, for this and for the surface.
        const lies = mapped ? land.classAt(x, z) : undefined;
        const crest =
          mappedRoute && lateral > RELIEF_CLEAR_METRES && lies === 'water' ? 0 : flat * crestShare;
        const fall = Math.min(hold, RELIEF_SLOPE * Math.abs(line - lateral));
        // #3094: an open-world view's relief is its place's, levelled beside
        // every street the ride holds as well as this road.
        const here = anchor === undefined ? relief : atPlace(anchor, origin, seed, x, z, lateral);
        const measured = anchor === undefined ? lateral : placeLevelled;
        const met = Math.min(
          shaping.ceiling,
          groundHeight(point.y, here, lateral, shaping, fall, crest, measured) +
            meet * towardsSeam(lateral, line, from),
        );
        const height = Number.isFinite(held)
          ? met -
            Math.max(
              Math.min(deepest, sunk(lateral - seam, sinking)),
              Math.min(SHALLOW_SINK_METRES, sunk(lateral - held, sinking)),
            )
          : met;
        // Its road's edge is not a road's edge, its road not being drawn: it
        // is held at the verge's foot with the rest of the verge.
        const under = alongside
          ? (RETRACE_UNDER_METRES * coveredShare(centre, normals2d, reach, x, z) +
              overNearer +
              (column === 0 ? VERGE_DROP_METRES : 0)) *
            letIn
          : 0;
        vertices[at * 3 + 1] = height - under - (column === 0 ? 0 : farPassUnder);
        vertices[at * 3 + 2] = z;
        // #501: the wet margin. Column 0 is the road's own edge and is never
        // wet, so the road's verge stays the road's. And only on the shore:
        // ground far from the water is dry however low it lies (#501 review).
        const wet = column === 0 ? 0 : wetness(height, shaping.level) * shaping.shore;
        const shade = anchor === undefined ? tint : 1 + TERRAIN_MOTTLE * here.mottle;
        colours[at * 3] = shade * (1 + (WET_GROUND_TINT[0] - 1) * wet);
        colours[at * 3 + 1] = shade * (1 + (WET_GROUND_TINT[1] - 1) * wet);
        colours[at * 3 + 2] = shade * (1 + (WET_GROUND_TINT[2] - 1) * wet);
        fields[at * 2] = point.along + shift;
        fields[at * 2 + 1] = lateral * sign;
        if (lies === 'bare') surfaces[at] = surfaceByte(land.bareSurfaceAt(x, z));
      }
    }
  }

  // #2149: and the inside of a sharp bend closed where the fold stops it
  // short of the bend's centre. @see closeFans
  closeFans(centre, normals2d, reach, lent.folds, vertices, fields);

  // #4970: and no ground over another stretch of the road. @see sinkUnderRoads
  const sunken =
    turned > ROAD_OVER_TURN_RADIANS &&
    sinkUnderRoads(centre, normals2d, reach, retraced, corridor.retraced, lent)
      ? true
      : undefined;

  // #4703: and the far pass's ground brought round to the nearer pass's
  // where the corridor ends on it. @see joinFarEnd
  const joined =
    endsOnRoad && joinFarEnd(centre, normals2d, corridor.retraced, retraced, lent, land)
      ? true
      : undefined;

  // #4594: and the ground of the pass behind the rider run on past the
  // corridor's start, under the ground of the one ridden. @see runOnBehind
  const atATurnaround = corridor.steadied === true || corridor.retraced.includes(1);
  const ranOn =
    atATurnaround && runOnBehind(centre, normals2d, retraced, lent, land) ? true : undefined;

  // #1996: and the other pass's points, sunk out of sight, and the ground
  // round the turning point. ⚠️ **Last, after `closeFans`** (#2205): it is
  // the one writer of a row another pass takes, and writes the whole row.
  // The two touch no row in common today only because no quad within
  // `UNFOLDED_NEAR_TURN_ROWS` of a taken row folds, so no fan reaches one;
  // `landform-passes.test.ts` §"the passes' order" holds the order itself,
  // which no drawn ground can tell apart while that holds.
  if (roles !== undefined) {
    retracedGround(profile, origin, seed, land, ways, centre, normals2d, roles, lent);
  }
  // #4922: and no patch of bare ground the columns are too far apart to hold.
  if (mapped) leaveOutSmallPatches(land, vertices, surfaces, rows);
  // #4599: and the quads that join two different sheets of it are not drawn.
  const undrawn = roles === undefined ? undefined : undrawnPairs(roles, lent.capAnchor, lent);
  const indices =
    undrawn === undefined
      ? terrainIndices(rows)
      : withoutPairs(terrainIndices(rows), undrawn, lent);
  gridNormals(vertices, rows, normals, roles);
  terrainLease += 1;
  return {
    vertices,
    normals,
    colours,
    fields,
    surfaces,
    indices,
    undrawn,
    joined,
    ranOn,
    sunken,
    rows,
    indicesPerBand: Math.max(0, rows - 1) * 2 * 6,
    fieldSpan: fieldSpanMetres(profile),
    fieldCount:
      anchor === undefined
        ? // #3336: a route drawn past its end has the route's fields, on.
          Math.max(1, Math.round(routeOf(profile).totalDistance / FIELD_SPAN_METRES))
        : UNWRAPPED_FIELD_COUNT,
    treeLine: treeLineHeight(origin),
    // #4065: so the water drawn on this ground meets it round a turning point.
    turned:
      roles === undefined
        ? undefined
        : { roles, anchor: lent.capAnchor, angle: lent.capAngle, way: lent.capWay },
    lease: terrainLease,
  };
}

/**
 * Lay the outer side of the corridor's last row along the edge of the other
 * leg's ground that its road ends beside — #4703.
 *
 * ⚠️ **What closes the wedge beside the far end of the corridor.** Coming up
 * to a turnaround the corridor runs to the turn and back down the far pass,
 * and ends on it, beside the rider's own pass and ahead of the rider. Every
 * row's ground is a cross-section of its own leg, and the two legs' are not
 * parallel: 8° apart at a 172° turn. The rider's rows whose cross-section
 * meets the far pass's road stop a clearance short of it ({@link clearReach}),
 * and past that road the ground is the far pass's, which begins at its last
 * row's cross-section. So between that cross-section and the last of the
 * rider's rows that the road does not stop there was a wedge with no ground,
 * from the end of the far pass's road out to the ground's reach: 42 m wide
 * 300 m out at 172°, 90 m at 163°. With the rider 230 m before a 172° turn it
 * is 60 m ahead and to the side; a sunk row's skirt stood in it until #4599
 * stopped drawing those, and then the sky's colour did.
 *
 * The rider's ground ends there on one straight edge. A stopped row's columns
 * past its reach all stand on its reach (@see columnLaterals), so the quads
 * between the last row the road does not stop and the first it does are a fan
 * from the stopped row's end, and the fan's far edge runs from that end to the
 * other row's outermost point. So the last row's outer columns stand ALONG
 * THAT EDGE, from where it is as far out as the far road's own verge to its
 * far end, the outermost on the corner itself. The quads between the
 * corridor's last two rows then cover the wedge.
 *
 * ⚠️ **And at a turn of 167° and less, more than the wedge: some of them fold
 * back.** The edge leaves the far road at the angle between the two legs, so
 * at the wider angles it starts on the turn's side of the last two rows'
 * cross-sections and crosses them on its way out: up to nine of the last
 * row's columns then stand behind the row before, by up to 30 m, and the
 * quads to them are turned over. Measured every 2 m from 300 m to 200 m
 * before the turn, in plan: 2 m² at most in a frame at 177°, 16 m² at 172°,
 * 378 m² at 167°, 2 037 m² at 163°, 1 713 m² at 156° and 1 725 m² at 151°.
 * They are not seen: the ground's material is one-sided, so a quad turned
 * over draws nothing, and it lies over ground the far pass's earlier rows
 * already draw. The reader does take them for ground ({@link fannedPairs}
 * flags the pair), at the edge's heights. Not stopped here: starting the
 * columns where the edge crosses the row before moves every triangle of the
 * wedge, and nothing measured says that is no worse. #4769.
 *
 * ⚠️ **On the edge and not on the unstopped row's cross-section.** Laid along
 * the row itself the far pass's ground lay under the whole fan, the two a few
 * millimetres apart beside the row: 18 more points within depth-fight
 * distance on `reversalRoute(168)`, measured.
 *
 * The patchwork's own co-ordinates are left as the last row's: its columns'
 * offsets, which are the edge's to within the angle between the two legs.
 * The bare ground a moved column stands on (#2700) is read again where it now
 * lies: left as it was, a mapped beach beside the last row's old cross-section
 * was drawn across the wedge.
 *
 * Only in a frame that holds two passes of one road and ends on drawn road.
 *
 * @returns Whether the row was moved: {@link TerrainMesh.joined}. Every
 * `return false` is before the first write.
 */
function joinFarEnd(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  pass: Uint8Array,
  roles: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
  land: LandClassMask,
): boolean {
  const { vertices, colours, surfaces } = lent;
  const mapped = land.bytes > 0;
  const last = centre.length - 1;
  const perRow = COLUMNS * 2;
  const end = centre[last] as CorridorPoint;
  const endX = normals2d[last * 2] as number;
  const endZ = normals2d[last * 2 + 1] as number;
  const drawn = (row: number): boolean => roles[row] === KEPT && pass[row] !== 1;
  // The run of drawn road the corridor ends on: its last two rows at least.
  let run = last - 1;
  while (run > 0 && drawn(run - 1)) run -= 1;
  // The first row, in order, whose cross-section meets the line of the last
  // stretch of road short of its end.
  const ahead = centre[last - 1] as CorridorPoint;
  const alongX = end.x - ahead.x;
  const alongZ = end.z - ahead.z;
  const meets = (row: number): boolean => {
    const point = centre[row] as CorridorPoint;
    const nx = normals2d[row * 2] as number;
    const nz = normals2d[row * 2 + 1] as number;
    const across = nx * alongZ - nz * alongX;
    // `u` along the stretch to where the two lines meet: 1 at its end.
    return across !== 0 && ((ahead.x - point.x) * nz - (ahead.z - point.z) * nx) / across <= 1;
  };
  let first = 0;
  while (first < run && !(drawn(first) && meets(first))) first += 1;
  const point = centre[first] as CorridorPoint;
  // That row's side that the end of the road is on, and the last row's side
  // that faces away from that row's road.
  const side =
    (end.x - point.x) * (normals2d[first * 2] as number) +
      (end.z - point.z) * (normals2d[first * 2 + 1] as number) >=
    0
      ? 0
      : 1;
  const outer = (point.x - end.x) * endX + (point.z - end.z) * endZ > 0 ? 1 : 0;
  const sign = outer === 0 ? 1 : -1;
  const outermost = (row: number): number => (row * perRow + side * COLUMNS + COLUMNS - 1) * 3;
  // Whether a row's ground on that side ends short of the far road's own
  // verge: the road stopped it (@see clearReach).
  const out = (row: number): number =>
    (((vertices[outermost(row)] as number) - end.x) * endX +
      ((vertices[outermost(row) + 2] as number) - end.z) * endZ) *
    sign;
  const short = (row: number): boolean => out(row) < ROAD_CLEARANCE_METRES;
  // The last row before it that is not stopped: a row whose cross-section
  // passes within a clearance of the road is stopped without meeting it. None
  // where the corridor's first row meets it or is stopped: the road ends
  // beside ground this frame does not hold, as a return 3 m over does 120 m
  // before its turn, 160 m behind the rider.
  let before = first - 1;
  while (before >= 0 && drawn(before) && short(before)) before -= 1;
  if (before < 0 || !drawn(before)) return false;
  // And on from it to the first that is: a row whose probes passed either
  // side of the road is not stopped by it, and its ground runs on beyond.
  while (before + 1 < run && drawn(before + 1) && !short(before + 1)) before += 1;
  if (before + 1 >= run || !drawn(before + 1)) return false;
  // Every column of a stopped row past its reach stands on its reach, so the
  // ground between the two rows ends on the straight edge from the one row's
  // outermost point to the other's.
  const far = outermost(before);
  const near = outermost(before + 1);
  const farOut = out(before);
  const nearOut = out(before + 1);
  const to = last * perRow + outer * COLUMNS;
  // The last row's columns along that edge, from where it is as far out as
  // the far road's own verge to its far end: on one line with it, so the two
  // edges are one, and the outermost on the corner itself.
  const reached = (ROAD_CLEARANCE_METRES - nearOut) / (farOut - nearOut);
  const inner = TERRAIN_COLUMN_OFFSETS[2] as number;
  const width = (TERRAIN_COLUMN_OFFSETS[COLUMNS - 1] as number) - inner;
  for (let column = 2; column < COLUMNS; column += 1) {
    const across = ((TERRAIN_COLUMN_OFFSETS[column] as number) - inner) / width;
    const share = reached + (1 - reached) * across;
    for (let k = 0; k < 3; k += 1) {
      vertices[(to + column) * 3 + k] =
        (vertices[near + k] as number) +
        ((vertices[far + k] as number) - (vertices[near + k] as number)) * share;
      colours[(to + column) * 3 + k] =
        (colours[near + k] as number) +
        ((colours[far + k] as number) - (colours[near + k] as number)) * share;
    }
    // #2700: and the bare ground it stands on now, not where it stood.
    if (mapped) {
      surfaces[to + column] = surfaceByte(
        land.bareSurfaceAt(
          vertices[(to + column) * 3] as number,
          vertices[(to + column) * 3 + 2] as number,
        ),
      );
    }
  }
  return true;
}

/**
 * How far the ground is run on behind the corridor's first row, in metres:
 * **25** — #4594. Measured just after turns of 165° to 170°, at 12 m, 25 m and
 * 40 m: 12 m left a view through the ground that 25 m closes, and 40 m closes
 * no more. @see runOnBehind
 */
const RUN_ON_METRES = 25;

/**
 * How far under the other pass's ground the ground run on stands, in metres:
 * **0.7** — #4594: under what its rows make of a hillside between two of them,
 * so neither shows through the other. @see runOnBehind
 */
const RUN_ON_UNDER_METRES = 0.7;

/**
 * Moves the corridor's first row back along its own road by
 * {@link RUN_ON_METRES}, and under the ground of the other pass wherever that
 * is drawn there — #4594.
 *
 * ⚠️ **What closes the ground beside a rider who has just turned round.** The
 * corridor starts 60 m behind the rider, which after a turnaround is on the
 * pass just ridden, beside them or ahead and to the side: 12 m past the turn
 * it is 36 m ahead. That pass's ground ends there on a straight edge, and the
 * ground of the pass being ridden is stopped short of its road beside it and
 * reaches past only from a few metres on, so the rider looked between the two
 * and under both. Nothing else of the frame is the height of that edge, so no
 * row is added: the quads between the first two rows are made longer, and end
 * out of sight.
 *
 * The ground is open where the road lies, and past the road's end there is no
 * road: so each side's first two columns go to the line of the road's middle,
 * the edge at the road's end and the verge's foot at the far end of the run,
 * and the two sides meet along it. What is left open is under the road.
 *
 * Only in a frame at a turnaround, whether or not it hides a pass (#4605),
 * where the first row's ground is drawn and the rider faces the other way: before the turn that row
 * is behind them, and each reading of the ground would look in its longer
 * quads for nothing (`landform-rows.test.ts`).
 *
 * @returns Whether the row was moved: {@link TerrainMesh.ranOn}.
 */
function runOnBehind(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  roles: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
  land: LandClassMask,
): boolean {
  if (roles[0] !== KEPT || roles[1] !== KEPT) return false;
  const first = centre[0] as CorridorPoint;
  if (!hasTurnedRound(centre, normals2d)) return false;
  const { vertices, surfaces } = lent;
  const next = centre[1] as CorridorPoint;
  const length = Math.hypot(first.x - next.x, first.z - next.z);
  if (!(length > SEAM_EPSILON)) return false;
  const backX = ((first.x - next.x) / length) * RUN_ON_METRES;
  const backZ = ((first.z - next.z) / length) * RUN_ON_METRES;
  // Every height before any is written: the sheet asked is the other pass's.
  const placed = lentPlaces;
  for (let vertex = 0; vertex < COLUMNS * 2; vertex += 1) {
    const column = vertex % COLUMNS;
    if (column === 0) {
      // Where the road ends, in its middle, and out of sight under it.
      placed[vertex * 3] = first.x;
      placed[vertex * 3 + 1] = (vertices[vertex * 3 + 1] as number) - VERGE_DROP_METRES;
      placed[vertex * 3 + 2] = first.z;
      continue;
    }
    // The verge's foot on the same line, so the two sides' meet along it.
    const x = (column === 1 ? first.x : (vertices[vertex * 3] as number)) + backX;
    const z = (column === 1 ? first.z : (vertices[vertex * 3 + 2] as number)) + backZ;
    const over = oncomingGround(centre, normals2d, roles, vertices, x, z);
    placed[vertex * 3] = x;
    placed[vertex * 3 + 1] = Number.isNaN(over)
      ? (vertices[vertex * 3 + 1] as number)
      : over - RUN_ON_UNDER_METRES;
    placed[vertex * 3 + 2] = z;
    // #2700: the bare ground it stands on now.
    if (land.bytes > 0) surfaces[vertex] = surfaceByte(land.bareSurfaceAt(x, z));
  }
  vertices.set(placed);
  return true;
}

/** Where {@link runOnBehind} puts the first row, before it is put there. */
const lentPlaces = new Float64Array(COLUMNS * 2 * 3);

/**
 * Whether the rider faces against the road the corridor starts on, 60 m of road
 * behind them: they have just turned round — #4594.
 */
function hasTurnedRound(centre: readonly CorridorPoint[], normals2d: Float64Array): boolean {
  const start = (centre[0] as CorridorPoint).along;
  const rider = centre.findIndex(({ along }) => along - start >= VIEW_BEHIND_METRES);
  return facing(normals2d, 0, rider) < 0;
}

/** How far row `a` and row `b` face one way: 1 the same, −1 opposite. */
function facing(normals2d: Float64Array, a: number, b: number): number {
  return (
    (normals2d[a * 2] as number) * (normals2d[b * 2] as number) +
    (normals2d[a * 2 + 1] as number) * (normals2d[b * 2 + 1] as number)
  );
}

/**
 * The highest of the ground at `(x, z)` between two drawn rows that face
 * against the corridor's first, in local metres, or not a number where there
 * is none — #4594. Read along the two rows' own cross-sections, as the ground is
 * laid. @see runOnBehind
 */
function oncomingGround(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  roles: Uint8Array,
  vertices: Float32Array,
  x: number,
  z: number,
): number {
  let top = Number.NaN;
  // How far past a row's cross-section the point is, along that row's road.
  const past = (row: number): number => {
    const point = centre[row] as CorridorPoint;
    return (
      (z - point.z) * (normals2d[row * 2] as number) -
      (x - point.x) * (normals2d[row * 2 + 1] as number)
    );
  };
  for (let row = 2; row + 1 < centre.length; row += 1) {
    if (roles[row] !== KEPT || roles[row + 1] !== KEPT) continue;
    if (facing(normals2d, 0, row) > 0) continue;
    const from = past(row);
    const to = past(row + 1);
    if (from * to > 0 || from === to) continue;
    const share = from / (from - to);
    const near = heightAcross(centre, normals2d, vertices, row, x, z);
    const far = heightAcross(centre, normals2d, vertices, row + 1, x, z);
    const height = near + (far - near) * share;
    if (!Number.isNaN(height) && !(height <= top)) top = height;
  }
  return top;
}

/** The height of `row`'s ground as far out from its road as `(x, z)` is, or not a number past its reach. */
function heightAcross(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  vertices: Float32Array,
  row: number,
  x: number,
  z: number,
): number {
  const point = centre[row] as CorridorPoint;
  const out =
    (x - point.x) * (normals2d[row * 2] as number) +
    (z - point.z) * (normals2d[row * 2 + 1] as number);
  const edge = (row * 2 + (out > 0 ? 0 : 1)) * COLUMNS;
  const lateral = Math.abs(out);
  let inner = 0;
  let height = vertices[edge * 3 + 1] as number;
  for (let column = 0; column < COLUMNS; column += 1) {
    const at = (edge + column) * 3;
    const outer = Math.hypot(
      (vertices[at] as number) - point.x,
      (vertices[at + 2] as number) - point.z,
    );
    const here = vertices[at + 1] as number;
    if (outer >= lateral) {
      return column === 0 || outer === inner
        ? here
        : height + ((here - height) * (lateral - inner)) / (outer - inner);
    }
    inner = outer;
    height = here;
  }
  return Number.NaN;
}

/** {@link retracedGround}'s roles: a row drawn as it always was, sunk, or turned round a turning point. */
const KEPT = 0;
const SUNK = 1;
/** #4065: `waterways.ts` reads it, to draw a lake's water on a turned row. */
const CAP = TURNED_ROW;

/**
 * How far under its own road a point of another pass is sunk, in metres:
 * **200** — #1996. @see retracedGround
 *
 * Each sunk row is one point, so the triangles between it and a drawn row are
 * a skirt from that row's cross-section down to it, under the ground drawn
 * there. Deep, so the skirt falls away from the cross-section faster than any
 * ground beside it can: it is at most a grid step, ten metres, from the
 * cross-section, and the relief stands no more than {@link RELIEF_MAX_METRES}
 * from the road.
 */
export const RETRACE_SINK_METRES = 200;

/**
 * How far under its own height the later pass's ground is laid beyond its
 * road's edge, metres, in a frame that holds two passes of one road — #4703:
 * **3 cm**. The later pass: every row past the corridor's first undrawn one,
 * which is the far pass coming up to the turn and the rider's own past it, so
 * that ground goes down by 3 cm once, as the frame changes pass.
 *
 * Where no seam is claimed between the two roads, each pass's ground reaches
 * across to the other's verge foot, both 0.25 m under their roads, and the two
 * lie at one height: on a level out-and-back, to the bit. Which is seen is
 * then the depth buffer's rounding, and changes with every frame. 3 cm is more
 * than that rounding out to about 350 m (2·d²/(0.5 m · 2²⁴)), and too little
 * to see as a step. The road's own edge is not moved.
 */
const FAR_PASS_UNDER_METRES = 0.03;

/**
 * How far under its own heights the ground of a pass lying ALONGSIDE a nearer
 * one is drawn, in metres: **1.5** — #1996, #2469. @see retracedRoles
 *
 * Both passes read one height field, so their grounds are the same ground but
 * for the passes' distance apart, which moves the relief's clear band by as
 * much: up to {@link RELIEF_SLOPE} times that a metre near the road. Drawn
 * level with the nearer pass's, they fought for the same depth; drawn under
 * it, the nearer pass's ground is on top wherever it is, and the other's
 * covers the inside of the nearer pass's U-turn, where it is folded away.
 *
 * ⚠️ **Why 1.5 and not #1996's 1** — #2469. The nearer pass has a seam at
 * its own U-turn (#2101) and the pass alongside it, a pass of its own, has
 * none, so for {@link SEAM_CREST_FADE_METRES} of road past the turn the
 * nearer pass's relief is held down and the other's is not. Measured on
 * `outAndBackRoute({ offset: 3 })`, every 2 m of the 16 : 10 view out to
 * 100 m in 26 frames from both chase cameras: the other pass's own ground
 * stood up to 0.755 m over the nearer one's — 0.406 m with the hold taken
 * away, inside the clear band's 0.18 × 3 m — so at 1 m under it was 0.245 m
 * clear, and the drawn-path camera (#2422) looked at it 32 m ahead. 0.755 m
 * plus `out-and-back.test.ts`' half-metre floor is 1.255 m; 1.5 is the next
 * half metre, not a measured optimum.
 *
 * ⚠️ **Under the nearer pass's road height, and let in over
 * {@link UNDER_RAMP_METRES}** — #3103: see {@link nearerRoadHeight}.
 */
export const RETRACE_UNDER_METRES = 1.5;

/**
 * The height of the drawn road nearest a point of a pass that is not drawn,
 * in plan — #3103: the nearest segment of the corridor whose two ends are
 * both drawn ({@link RoadCorridor.retraced} 0), read where the point falls
 * on it. The point's own height where no drawn segment lies within twice
 * {@link RETRACE_OVERLAP_METRES} of it.
 *
 * ⚠️ **Why the ground of a pass alongside is held to this, and not to its
 * own road.** {@link RETRACE_UNDER_METRES} keeps that ground under the nearer
 * pass's only while the two passes are at one height, which `outAndBackRoute`
 * is by construction and a recorded ride is not: a GPS file's way out and way
 * back over the same road carry their own elevations. On a synthetic
 * out-and-back climbing 2.7 % to its turning point and falling 0.5 % from it,
 * the way back stood 4.4 m over the way out 200 m short of the turn, and its
 * ground, drawn 1.5 m under its OWN road, stood 2.7 m over the drawn road at
 * 6.6 m from its centre: a step from the verge up onto a plain above the
 * road — the owner's tablet ride of 2026-11-23.
 */
function nearerRoadHeight(
  centre: readonly CorridorPoint[],
  retraced: Uint8Array,
  row: number,
): number {
  const point = centre[row] as CorridorPoint;
  let nearest = (2 * RETRACE_OVERLAP_METRES) ** 2;
  let height = point.y;
  NEARER_SEGMENT.segment = -1;
  for (let segment = 0; segment + 1 < centre.length; segment += 1) {
    if (retraced[segment] === 1 || retraced[segment + 1] === 1) continue;
    const from = centre[segment] as CorridorPoint;
    const to = centre[segment + 1] as CorridorPoint;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const span = dx * dx + dz * dz;
    const t =
      span > 0
        ? Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.z - from.z) * dz) / span))
        : 0;
    const across = (point.x - from.x - dx * t) ** 2 + (point.z - from.z - dz * t) ** 2;
    if (across < nearest) {
      nearest = across;
      height = from.y + (to.y - from.y) * t;
      NEARER_SEGMENT.segment = segment;
      NEARER_SEGMENT.share = t;
    }
  }
  return height;
}

/**
 * The drawn segment {@link nearerRoadHeight} last found, and where along it:
 * `segment` −1 where it found none. Module scratch, so the build allocates
 * nothing per row (`landform-levelling.test.ts`). @see coveredShare
 */
const NEARER_SEGMENT = { segment: -1, share: 0 };

/**
 * How far out from its own centre the ground of a point not drawn starts, on
 * its right (`sign` 1) or its left (−1), in metres — #4986, beside the drawn
 * segment {@link nearerRoadHeight} last found.
 *
 * Ground is drawn from a road's edge outwards, its road covering the seven
 * metres between. A road not drawn covers nothing, so its bed was a hole in
 * the ground wherever the nearer pass's road does not lie on it. The side
 * towards that road starts where it did. The side away from it starts at that
 * road's edge, or, clear of it, where the other side does: the bed is closed,
 * and no ground is brought onto the nearer road. With no road beside it the two
 * meet along the bed's middle.
 */
function bedEdge(
  centre: readonly CorridorPoint[],
  row: number,
  sign: number,
  normalX: number,
  normalZ: number,
): number {
  const { segment, share } = NEARER_SEGMENT;
  if (segment < 0) return 0;
  const point = centre[row] as CorridorPoint;
  const from = centre[segment] as CorridorPoint;
  const to = centre[segment + 1] as CorridorPoint;
  const x = from.x + (to.x - from.x) * share - point.x;
  const z = from.z + (to.z - from.z) * share - point.z;
  const apart = Math.hypot(x, z);
  const towards = (x * normalX + z * normalZ) * sign;
  // Ahead or behind and not beside: this road's own, where it is drawn again.
  if (Math.abs(towards) < apart / 2) return 0;
  return towards > 0
    ? ROAD_HALF_WIDTH_METRES
    : Math.max(-ROAD_HALF_WIDTH_METRES, ROAD_HALF_WIDTH_METRES - apart);
}

/**
 * How far, nought to one, the ground of the drawn pass covers the point
 * `(x, z)` of a pass alongside it — #3122: one from
 * {@link RETRACE_COVER_METRES} inside the reach of the drawn segment
 * {@link nearerRoadHeight} last found on that side, nought at the reach and
 * past it, and one where it found none. Read off the same `reach` the drawn
 * rows' columns stop at.
 *
 * ⚠️ **Why the pass alongside is not simply drawn under everywhere.** It was,
 * {@link RETRACE_UNDER_METRES} under the nearer pass's road (#1996, #3103),
 * and that is right wherever the nearer pass's ground is over it. Inside the
 * nearer pass's own U-turn it is not: there the nearer pass's ground is folded
 * in ({@link BEND_FOLD_SHARE}), and the pass alongside is the only ground. On
 * the synthetic 174° coast turnaround (`turnaround-coast.test.ts`) it showed
 * as a pit up to 1.65 m under the road, 6 m from the road's edge beside the
 * turn, walled by the folded edge of the nearer pass's ground — the owner's
 * trench and wall of 2026-11-24 — and it came and went as the folded edge
 * moved with the corridor from frame to frame, 1.6 m between frames at one
 * place: the flashing. Covered, it is drawn under as before, so the two
 * sheets never lie at one height where both are drawn; uncovered, it meets
 * the nearer road as that pass's own ground would.
 */
function coveredShare(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  reach: Float64Array,
  x: number,
  z: number,
): number {
  const { segment, share } = NEARER_SEGMENT;
  if (segment < 0) return 1;
  const from = centre[segment] as CorridorPoint;
  const to = centre[segment + 1] as CorridorPoint;
  const keep = 1 - share;
  const normalX =
    (normals2d[segment * 2] as number) * keep + (normals2d[segment * 2 + 2] as number) * share;
  const normalZ =
    (normals2d[segment * 2 + 1] as number) * keep + (normals2d[segment * 2 + 3] as number) * share;
  const lateral =
    (x - (from.x * keep + to.x * share)) * normalX + (z - (from.z * keep + to.z * share)) * normalZ;
  const side = lateral >= 0 ? 0 : 1;
  const fromReach = reach[segment * 2 + side] as number;
  const toReach = reach[segment * 2 + 2 + side] as number;
  // A side nothing limits is not folded at all.
  if (!(Number.isFinite(fromReach) && Number.isFinite(toReach))) return 1;
  const drawn = fromReach * keep + toReach * share;
  return Math.min(1, Math.max(0, (drawn - Math.abs(lateral)) / RETRACE_COVER_METRES));
}

/**
 * Over how far inside the reach of the nearer pass's ground a pass alongside
 * it goes from meeting the nearer road to {@link RETRACE_UNDER_METRES} under
 * it, in metres: **40** — #3122. @see coveredShare
 *
 * The pass alongside is a grid of its own columns, 4 to 13 m apart out to
 * 40 m, so a triangle of it that spans the folded edge of the nearer pass's
 * ground is under that edge by the drop at its inner vertex times that
 * vertex's share of the span: a groove along the edge. Measured on the coast
 * turnaround's return 3 m over, seen from 80 m and 120 m back, the deepest
 * ground within 9.5 m of the drawn road was 0.50 m under it at 12 m, 0.37 at
 * 24 and 0.32 at 40, against the verge's 0.25. Wider still, the two sheets
 * lie close over more of the nearer one's edge: at 40 they are within 2 cm of
 * each other only in the 53 cm inside it, where 2 cm is what a 24-bit depth
 * buffer with the chase camera's 0.5 m near plane tells apart at 300 m.
 */
const RETRACE_COVER_METRES = 40;

/**
 * Over how much road a pass alongside takes on its whole drop under the
 * nearer pass, from a point of its own whose road IS drawn: **10 m** — #3103.
 *
 * The rows of one corridor are one route in order, so the row beside the
 * first or last point of a run not drawn is the same pass, drawn at its own
 * height. Dropped all at once, the ground stood 1.5 m over the next row's at
 * the road's edge, 4 cm apart in plan, where the way back's road began at the
 * tip of the U-turn: the straight vertical step beside the road on the
 * owner's tablet. Ten metres is five {@link CORRIDOR_STEP_METRES} rows, and
 * a drop of {@link RETRACE_UNDER_METRES} over it is a slope of 0.15, under
 * the relief's own {@link RELIEF_SLOPE}; not a measured optimum.
 */
const UNDER_RAMP_METRES = 10;

/**
 * How far along the road row `row` is from the nearest row whose `retraced`
 * differs from its neighbour's — the end of a run of rows not drawn — in
 * metres, `Infinity` where there is none. @see UNDER_RAMP_METRES
 */
function fromDrawnRow(centre: readonly CorridorPoint[], retraced: Uint8Array, row: number): number {
  const along = (centre[row] as CorridorPoint).along;
  let nearest = Number.POSITIVE_INFINITY;
  for (let edge = 0; edge + 1 < centre.length; edge += 1) {
    if (retraced[edge] === retraced[edge + 1]) continue;
    const at = retraced[edge] === 1 ? edge : edge + 1;
    nearest = Math.min(nearest, Math.abs((centre[at] as CorridorPoint).along - along));
  }
  return nearest;
}

/**
 * The most rows the ground round a turning point is drawn with: **8** — #1996,
 * from the anchor's right round to its left, a turn of about 26° each, whose
 * chord at the ground's 420 m reach runs 11 m inside the arc. Fewer where the
 * other pass has fewer points in the corridor; none under three, which could
 * not turn the half circle without a row's cross-section lying across the
 * road. @see retracedRoles
 */
export const TURNING_CAP_ROWS = 8;

/**
 * What each row's ground is where the corridor holds another pass of the road
 * — {@link RoadCorridor.retraced} — into the lent `roles`, and each turning
 * row's anchor, angle and way; `undefined` where every row is `KEPT` — #1996.
 * {@link retracedGround} then writes the rows that are not.
 *
 * ⚠️ **`SUNK`: not drawn, because the nearer pass's ground is already there.** Each
 * point becomes one point {@link RETRACE_SINK_METRES} under its road, so its
 * quads have no area and the skirt to a drawn row lies under that row's
 * ground. Until #1996 both passes were built at the heights their own route
 * distances invent, and on an out-and-back's shared stretch the two grounds
 * pierced each other by up to 11 m (`out-and-back.test.ts`).
 *
 * ⚠️ **And the turning point is closed, rather than left open.** Every row's
 * ground is a cross-section of the road, so where the road turns back on
 * itself the last drawn row's cross-section is the end of the world: past it
 * there was no ground at all, and through the hole the horizon's skirt
 * (`HorizonRelief`) stood up as a wall of hillside until the camera turned —
 * the owner's report. So where a pass doubles back, the first
 * {@link TURNING_CAP_ROWS} of the other pass's rows are turned round the
 * last drawn row's centre instead (`CAP`; the anchor, {@link unbunched}),
 * through half a circle from its right to its left on the side beyond it,
 * with the relief of its right blended into its left's: ground out to the
 * full 420 m past the end of the road, and a verge where the road stops.
 * Their left side is the anchor's, so it draws nothing.
 *
 * ⚠️ **Only a pass that turns back is taken away**: see the loop below.
 */
function retracedRoles(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  retraced: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
): Uint8Array | undefined {
  const rows = centre.length;
  const { roles, capAnchor, capAngle, capWay } = lent;
  roles.fill(KEPT);
  if (!retraced.includes(1)) return undefined;
  let any = false;
  // Each run of the other pass's rows, and a cap at either end that turns back.
  for (let first = 0; first < rows; first += 1) {
    if (retraced[first] !== 1 || (first > 0 && retraced[first - 1] === 1)) continue;
    let last = first;
    while (last + 1 < rows && retraced[last + 1] === 1) last += 1;
    const length = last - first + 1;
    const atEnd = first > 0 && doublesBack(centre, normals2d, retraced, first - 1, 1);
    const atStart = last + 1 < rows && doublesBack(centre, normals2d, retraced, last + 1, -1);
    const ending = atEnd ? Math.min(TURNING_CAP_ROWS, atStart ? length >> 1 : length) : 0;
    const starting = atStart ? Math.min(TURNING_CAP_ROWS, length - ending) : 0;
    // ⚠️ **Only a pass that turns back is taken away.** Where it only lies
    // alongside — a recorded return a lane over, whose own U-turn has an
    // inside — the nearer pass's ground is folded on that inside, and the
    // other's is what covers it: sunk, it left a hole 60 m across beside the
    // road, measured. There both are drawn as before, on the one height field
    // (@see reliefFields), and only the road is drawn once.
    if (ending < 3 && starting < 3) continue;
    any = true;
    roles.fill(SUNK, first, last + 1);
    const cap = (row: number, anchor: number, step: number, steps: number): void => {
      roles[row] = CAP;
      capAnchor[row] = anchor;
      capAngle[row] = (Math.PI * step) / steps;
      capWay[row] = anchor < row ? 1 : -1;
    };
    if (ending >= 3) {
      const anchor = unbunched(centre, retraced, roles, first - 1, -1);
      for (let step = 0; step < ending; step += 1) cap(first + step, anchor, step, ending - 1);
    }
    if (starting >= 3) {
      const anchor = unbunched(centre, retraced, roles, last + 1, 1);
      for (let step = 0; step < starting; step += 1) cap(last - step, anchor, step, starting - 1);
    }
  }
  return any ? roles : undefined;
}

/**
 * The ground of the rows {@link retracedRoles} took away, written into the
 * lent mesh — #1996: a `SUNK` row one point {@link RETRACE_SINK_METRES} under
 * its road, a `CAP` row turned round its anchor. Pure but for the lent
 * arrays, as the rest of {@link terrainCorridor}.
 */
function retracedGround(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  /** {@link terrainCorridor}'s own, so the rows it takes back see the same water (#2658). */
  ways: Waterways,
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  roles: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
): void {
  const rows = centre.length;
  const { capAnchor, capAngle, capWay, vertices, colours, fields, surfaces } = lent;
  // #3055: ride distance on an open-world view, as {@link terrainCorridor}'s own rows.
  const placed = sceneryAnchor(profile);
  const shift = placed?.origin ?? 0;
  const perRow = COLUMNS * 2;
  const hasWater = ways.crossings.length + ways.lakes.length > 0;
  const levelled = land.levellingBytes > 0;
  const mapped = land.bytes > 0;
  for (let row = 0; row < rows; row += 1) {
    const role = roles[row];
    if (role === KEPT) continue;
    if (role === SUNK) {
      const point = centre[row] as CorridorPoint;
      for (let each = 0; each < perRow; each += 1) {
        const at = row * perRow + each;
        vertices[at * 3] = point.x;
        vertices[at * 3 + 1] = point.y - RETRACE_SINK_METRES;
        vertices[at * 3 + 2] = point.z;
        colours.fill(1, at * 3, at * 3 + 3);
        fields[at * 2] = point.along + shift;
        fields[at * 2 + 1] = 0;
      }
      continue;
    }
    const anchor = capAnchor[row] as number;
    const angle = capAngle[row] as number;
    const way = capWay[row] as number;
    const point = centre[anchor] as CorridorPoint;
    const normalX = normals2d[anchor * 2] as number;
    const normalZ = normals2d[anchor * 2 + 1] as number;
    // The anchor's heading is `(z, −x)` of its normal; the beyond side is
    // ahead of an end and behind a start.
    const cos = Math.cos(angle);
    const sin = Math.sin(angle) * way;
    const towardsX = normalX * cos + normalZ * sin;
    const towardsZ = normalZ * cos - normalX * sin;
    // Read at the anchor: on the later pass that is the earlier pass's
    // relief at the same place, its sides swapped (@see reliefFields), so the
    // ground past the road's end is the same whichever pass the frame draws.
    const right = reliefFields(profile, seed, point.distance, 0);
    const left = reliefFields(profile, seed, point.distance, 1);
    const share = angle / Math.PI;
    const relief: ReliefFields = {
      near: right.near + (left.near - right.near) * share,
      far: right.far + (left.far - right.far) * share,
      mottle: right.mottle + (left.mottle - right.mottle) * share,
      tilt: right.tilt + (left.tilt - right.tilt) * share,
    };
    const tint = 1 + TERRAIN_MOTTLE * relief.mottle;
    const wetRow = hasWater && waterNearRoute(ways, profile, point.distance);
    if (levelled) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const lateral = column === 0 ? 0 : (TERRAIN_COLUMN_OFFSETS[column] as number);
        LEVEL_POINTS[column * 2] = point.x + towardsX * lateral;
        LEVEL_POINTS[column * 2 + 1] = point.z + towardsZ * lateral;
      }
      reliefHolds(land, COLUMNS);
    }
    for (let column = 0; column < COLUMNS; column += 1) {
      // From the anchor's centre, so the road's end has its verge.
      const lateral = column === 0 ? 0 : (TERRAIN_COLUMN_OFFSETS[column] as number);
      const at = row * perRow + column;
      const shaping = wetRow
        ? waterShaping(ways, profile, origin, point.distance, lateral * Math.sign(cos), point.y)
        : DRY;
      const hold = levelled ? (LEVEL_HOLDS[column] as number) : Number.POSITIVE_INFINITY;
      const x = point.x + towardsX * lateral;
      const z = point.z + towardsZ * lateral;
      // #3094: an open-world view's ground past the road's end is its place's too.
      const here = placed === undefined ? relief : atPlace(placed, origin, seed, x, z, lateral);
      const measured = placed === undefined ? lateral : placeLevelled;
      vertices[at * 3] = x;
      vertices[at * 3 + 1] =
        column === 0
          ? Math.min(shaping.ceiling, point.y - VERGE_DROP_METRES)
          : groundHeight(point.y, here, lateral, shaping, hold, hold, measured);
      vertices[at * 3 + 2] = z;
      colours.fill(
        placed === undefined ? tint : 1 + TERRAIN_MOTTLE * here.mottle,
        at * 3,
        at * 3 + 3,
      );
      fields[at * 2] = point.along + shift + lateral * sin;
      fields[at * 2 + 1] = lateral * cos;
      surfaces[at] = mapped ? surfaceByte(land.bareSurfaceAt(x, z)) : 0;
    }
    // The left side is the anchor's own, so every quad it makes is nothing.
    const from = anchor * perRow + COLUMNS;
    const to = row * perRow + COLUMNS;
    vertices.copyWithin(to * 3, from * 3, (from + COLUMNS) * 3);
    colours.copyWithin(to * 3, from * 3, (from + COLUMNS) * 3);
    fields.copyWithin(to * 2, from * 2, (from + COLUMNS) * 2);
    surfaces.copyWithin(to, from, from + COLUMNS);
  }
  for (let first = 0; first < rows; first += 1) {
    if (roles[first] !== CAP) continue;
    const last = lastOfCap(roles, capAnchor, first);
    meetAnchor(centre, normals2d, vertices, capAnchor, first, last);
    first = last;
  }
}

/** The last row of the cap that starts at row `first`: the rows turned round one anchor. */
function lastOfCap(roles: Uint8Array, capAnchor: Int32Array, first: number): number {
  let last = first;
  while (
    last + 1 < roles.length &&
    roles[last + 1] === CAP &&
    capAnchor[last + 1] === capAnchor[first]
  ) {
    last += 1;
  }
  return last;
}

/**
 * Over how much of its sweep the ground turned round a turning point comes
 * from its anchor's own height to its own, at each end: **60°** — #4599.
 *
 * Measured over the reversals of 150° to 179° each way and the returns 0 m to
 * 12 m over, from the chase camera: at 40° and at 60° no opening within 150 m
 * that the step left standing does not have. Wider, the ground is let down so
 * far round that openings behind it come into view: at 120° on ten of the
 * reversals of 153° to 161° (up to 58 pixels a fixture, of 256 × 160 over 73
 * frames), and one pixel already at 90°. The wider of the two that open
 * nothing, for the gentler slope.
 */
const CAP_MEETS_RADIANS = Math.PI / 3;

/** {@link meetAnchor}'s two ends: how far each column of the cap is from its anchor's ground. */
const CAP_GAPS = new Float64Array(COLUMNS * 2);

/**
 * Bring the ground of the cap of rows `first` to `last` to its anchor's own
 * height at each end — #4599.
 *
 * The cap is built from the anchor's bare relief, and the anchor's ground is
 * that relief held to its seams with the other pass, so the two stood apart
 * at the cross-section they share: by 3 m at 40 m out and by up to 38 m at
 * the far edge. That step is a cliff across the fields, 4 % of the view at
 * 156°, with the ground's texture drawn out down it in stripes. Moved by the
 * whole of it at the end and by less round the sweep, it is a slope. Water
 * near the road is as it was: within 60° of an end the cap is shaped by the
 * ceiling of that end's side, which is the anchor's own.
 *
 * ⚠️ **Only a cap with a row inside {@link CAP_MEETS_RADIANS} of its end.**
 * One of three or four rows would be let down over a whole wedge of 60° or
 * 90°, and the ground behind it has openings that it hides: at 151° and 152°
 * they were seen. There the step stays, and its riser fills it
 * (@see undrawnPairs).
 */
function meetAnchor(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  vertices: Float32Array,
  capAnchor: Int32Array,
  first: number,
  last: number,
): void {
  const turn = Math.PI / (last - first);
  // By an epsilon, so a cap of four rows, exactly 60° apart, is out.
  if (!(turn < CAP_MEETS_RADIANS - 1e-9)) return;
  const perRow = COLUMNS * 2;
  const anchor = capAnchor[first] as number;
  const after = anchor < first;
  const point = centre[anchor] as CorridorPoint;
  const normalX = normals2d[anchor * 2] as number;
  const normalZ = normals2d[anchor * 2 + 1] as number;
  for (let side = 0; side < 2; side += 1) {
    // The cap's first row is on the anchor's right and its last on the left.
    const end = (side === 0) === after ? first : last;
    // Outwards along both: the anchor's columns stand where its seam and its
    // reach put them, the cap's at their offsets.
    let next = 0;
    let inner = 0;
    let innerY = 0;
    let outer = 0;
    let outerY = 0;
    for (let column = 1; column < COLUMNS; column += 1) {
      const lateral = TERRAIN_COLUMN_OFFSETS[column] as number;
      while (next < COLUMNS && outer < lateral) {
        const at = (anchor * perRow + side * COLUMNS + next) * 3;
        inner = outer;
        innerY = outerY;
        outer = Math.abs(
          ((vertices[at] as number) - point.x) * normalX +
            ((vertices[at + 2] as number) - point.z) * normalZ,
        );
        outerY = vertices[at + 1] as number;
        next += 1;
      }
      const own = vertices[(end * perRow + column) * 3 + 1] as number;
      CAP_GAPS[side * COLUMNS + column] =
        outer >= lateral
          ? innerY + ((outerY - innerY) * (lateral - inner)) / (outer - inner) - own
          : // Past where the anchor's ground stops, less the further out.
            ((outerY - own) * outer) / lateral;
    }
  }
  for (let row = first; row <= last; row += 1) {
    const angle = turn * (after ? row - first : last - row);
    const right = 1 - smoothstep01(angle / CAP_MEETS_RADIANS);
    const left = 1 - smoothstep01((Math.PI - angle) / CAP_MEETS_RADIANS);
    for (let column = 1; column < COLUMNS; column += 1) {
      const at = (row * perRow + column) * 3 + 1;
      vertices[at] =
        (vertices[at] as number) +
        (CAP_GAPS[column] as number) * right +
        (CAP_GAPS[COLUMNS + column] as number) * left;
    }
  }
}

/** {@link TerrainMesh.undrawn}: nothing is drawn between this row and the next. */
const LEFT_OUT = 1;
/** A riser from a pair's second row, a cap's last, up its own right side to its left. @see withoutPairs */
const RISER_LAST_AFTER = 2;
/** The same for a cap that ends at its anchor: from the pair's first row. */
const RISER_LAST_BEFORE = 3;
/** A riser from a cap's first row to its anchor, this many rows (added) before the pair. */
const RISER_FIRST_AFTER = 16;
/** The same to an anchor this many rows (added) after the pair. More than {@link BUNCHED_WALK_ROWS} on. */
const RISER_FIRST_BEFORE = 32;

/**
 * Which pairs of neighbouring rows have no ground drawn between them, by the
 * pair's first row, into the lent `undrawn` — #4599 — and which carry a
 * riser. `undefined` where every pair is drawn and there is no cap.
 *
 * ⚠️ **The grid joins every row to the next, and where {@link retracedRoles}
 * took rows away the two are not always one sheet of ground.** A pair is
 * drawn only where they are:
 *
 * - two rows drawn as they always were (`KEPT`);
 * - two rows turned round the same anchor (`CAP`);
 * - a turned row and its own anchor, next to it: the cap's first row lies on
 *   its anchor's cross-section, so the quads between them have no area in
 *   plan. ⚠️ They are not nothing: they are upright faces as tall as the
 *   step between the two sheets, and they are what fills it (the risers,
 *   below). The innermost is the verge's face under the end of the road.
 *
 * Every other pair was drawn until #4599, and each was seen:
 *
 * - **A `SUNK` row and its neighbour.** The row is one point
 *   {@link RETRACE_SINK_METRES} under its road, so the triangles to a drawn
 *   row were a skirt from that row's cross-section down to the point, meant to
 *   lie under drawn ground. Where the ground beside it had a hole, the skirt
 *   stood in it 200 m to 235 m tall with the field patchwork running up it:
 *   the owner's "piece of ground stood on its edge" (#4594). On
 *   `reversalRoute(172)` 51 triangles of it were in view over the 73 frames
 *   from 300 m before the turn to 100 m after it.
 * - **A cap's last row and the drawn row after it** (or its first and the one
 *   before a cap at a run's start), where the other pass's run is so short
 *   that the cap takes all of it — a one-point reversal, whose passes part
 *   within 50 m. The cap's last row lies on its anchor's LEFT, and the row
 *   after it is the far pass where its road is drawn again, so the quads
 *   between them were a sheet from the one to the other across the way out's
 *   own ground, a few millimetres from it: most of the 531 points of the
 *   view within depth-fight distance of other ground on `reversalRoute(172)`,
 *   summed over those frames (`turnaround-sheets.test.ts`).
 * - **Two caps' last rows**, where a run has a turning point at each end.
 *
 * ⚠️ **And a cap has a riser at each of its two ends.** Its first row lies on
 * its anchor's right cross-section and its last on the left, and it is not
 * at the anchor's height there: the anchor's own ground is held to its seams
 * and its reach, and the cap's is not. {@link meetAnchor} takes most of the
 * step away, but not from a cap of few rows, nor past where the anchor's
 * ground stops. Only the quads of the third line above filled that step, at
 * one end, and only where {@link unbunched} had sunk no row between. The
 * quads left out used to stand behind the rest of it by accident; without them the camera saw through, from 15 m ahead: up
 * to 2.4 % of the view on the reversals of 156° to 178° and on the returns
 * 0.5 m to 2.5 m over. So the end that nothing joins is joined, across the
 * step and nowhere else. Upright, it has no area in plan: it lies on no
 * other ground, nothing stands on it, and readers that go by row need not
 * know of it.
 *
 * The riser is carried in the left side of one of the cap's own pairs. Every
 * row of a cap has its anchor's left side, so those quads drew nothing, and
 * a cap has two pairs at least ({@link retracedRoles}) wherever it lies in
 * the corridor, its ends included.
 *
 * Nothing is moved here: a sunk row's vertices are what they were, so every
 * reader of its point ({@link groundEdgeHeightNear}) finds it.
 */
function undrawnPairs(
  roles: Uint8Array,
  capAnchor: Int32Array,
  lent: NonNullable<typeof terrainScratch>,
): Uint8Array | undefined {
  const { undrawn } = lent;
  const rows = roles.length;
  let any = false;
  for (let row = 0; row + 1 < rows; row += 1) {
    const here = roles[row];
    const next = roles[row + 1];
    const drawn =
      here === KEPT
        ? next === KEPT || (next === CAP && capAnchor[row + 1] === row)
        : here === CAP &&
          (next === CAP
            ? capAnchor[row + 1] === capAnchor[row]
            : next === KEPT && capAnchor[row] === row + 1);
    undrawn[row] = drawn ? 0 : LEFT_OUT;
    any ||= !drawn;
  }
  for (let first = 0; first < rows; first += 1) {
    if (roles[first] !== CAP) continue;
    const anchor = capAnchor[first] as number;
    const last = lastOfCap(roles, capAnchor, first);
    // The cap turns away from its anchor: the row nearest it is the cap's first.
    const after = anchor < first;
    undrawn[after ? last - 1 : first] = after ? RISER_LAST_AFTER : RISER_LAST_BEFORE;
    const from = after ? first - anchor : anchor - last;
    // Next to its anchor, the pair between them is the riser.
    if (from > 1) {
      undrawn[after ? first : last - 1] = (after ? RISER_FIRST_AFTER : RISER_FIRST_BEFORE) + from;
    }
    any = true;
    first = last;
  }
  return any ? undrawn : undefined;
}

/**
 * `shared` — {@link terrainIndices}' list — into the lent `indices`, with the
 * six indices of every quad of an `undrawn` pair made one vertex: a triangle
 * with no area, which nothing rasterises — #4599. And the left side of a pair
 * that carries a riser is that riser: a strip from one row's columns to
 * another's, band by band. The list keeps its length and its bands, so a
 * quality rung's draw range (`three-renderer.ts` §`TerrainBelt.setBands`) is
 * what it was.
 */
function withoutPairs(
  shared: Uint32Array,
  undrawn: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
): Uint32Array {
  const { indices } = lent;
  indices.set(shared);
  const pairs = undrawn.length - 1;
  const perRow = COLUMNS * 2;
  for (let row = 0; row < pairs; row += 1) {
    const byte = undrawn[row] as number;
    if (byte === 0) continue;
    if (byte === LEFT_OUT) {
      for (let strip = 0; strip < TERRAIN_BANDS * 2; strip += 1) {
        const at = (strip * pairs + row) * 6;
        indices.fill(indices[at] as number, at, at + 6);
      }
      continue;
    }
    // The riser's two edges, by their innermost vertices, in the order the
    // cap sweeps. ⚠️ Wound as the grid's right side is, so its front is
    // towards the lower of the two sheets whichever that is: the ground's
    // material draws no back, and only from the lower one is the step seen.
    const here = row * perRow;
    const next = here + perRow;
    let from: number;
    let to: number;
    if (byte === RISER_LAST_AFTER) {
      from = next;
      to = next + COLUMNS;
    } else if (byte === RISER_LAST_BEFORE) {
      from = here + COLUMNS;
      to = here;
    } else if (byte < RISER_FIRST_BEFORE) {
      from = here - (byte - RISER_FIRST_AFTER) * perRow;
      to = here;
    } else {
      from = next;
      to = next + (byte - RISER_FIRST_BEFORE) * perRow;
    }
    for (let band = 0; band < TERRAIN_BANDS; band += 1) {
      const at = ((band * 2 + 1) * pairs + row) * 6;
      const a = from + band;
      const c = to + band;
      indices[at] = a;
      indices[at + 1] = a + 1;
      indices[at + 2] = c;
      indices[at + 3] = a + 1;
      indices[at + 4] = c + 1;
      indices[at + 5] = c;
    }
  }
  return indices;
}

/** Each surface's byte in {@link TerrainMesh.surfaces}: one more than its index. */
const SURFACE_BYTES: Readonly<Record<BareSurface, number>> = Object.freeze(
  Object.fromEntries(BARE_SURFACES.map((surface, index) => [surface, index + 1])) as Record<
    BareSurface,
    number
  >,
);

/** A vertex's {@link TerrainMesh.surfaces} byte: 0 where nothing bare is mapped. */
function surfaceByte(surface: BareSurface | undefined): number {
  return surface === undefined ? 0 : SURFACE_BYTES[surface];
}

/**
 * Takes the bare ground off every vertex that stands too far from its
 * neighbours to draw it — #4922.
 *
 * A vertex's colour runs out to the next column on each side, so what is drawn
 * of the ground at one vertex is as wide as half the way to both: 5 m beside
 * the road, 38 m at 90 m out and 110 m at 300. A ball field's sand infield is
 * 45 m across, and one vertex 200 m out that fell on it drew a pale slope
 * 80 m wide on the hill the relief stands there. So a patch smaller than
 * that ({@link LandClassMask.bareAcrossAt}) is not drawn at that vertex, and the
 * ground there is what grows round it. Nearer the road, where the columns are
 * close enough, the same patch is drawn, so one lying across two columns can be
 * drawn at the nearer and not at the farther.
 *
 * **A long thin patch is held to its length** (#4925), so a beach 15 m wide and
 * 400 m long is drawn at every vertex it is under, as it was before #4922: too
 * wide far from the road, but a shoreline is missed where it is not drawn at
 * all. One shorter than the columns are apart is left out as a small sand pit is.
 *
 * **Mapped rock is drawn as it was**, however small the patch: an outcrop on a
 * mountain stands among slopes that are rock too, and its edge there is no
 * line anybody would miss. What is mapped is not changed: nothing is planted on
 * a patch that is not drawn.
 */
function leaveOutSmallPatches(
  land: LandClassMask,
  vertices: Float32Array,
  surfaces: Uint8Array,
  rows: number,
): void {
  for (let at = 0; at < rows * 2 * COLUMNS; at += 1) {
    if (surfaces[at] === 0 || surfaces[at] === SURFACE_BYTES.stone) continue;
    const x = vertices[at * 3] as number;
    const z = vertices[at * 3 + 2] as number;
    const across = land.bareAcrossAt(x, z);
    if (across >= BARE_ACROSS_MAX_METRES) continue;
    if (across < (toNextColumn(vertices, at, -1) + toNextColumn(vertices, at, 1)) / 2) {
      surfaces[at] = 0;
    }
  }
}

/**
 * How far it is to the next column inward (`step` -1) or outward (1), in
 * metres in plan. Columns a bend or a seam has drawn onto one point are one
 * column. 0 past the last.
 */
function toNextColumn(vertices: Float32Array, at: number, step: number): number {
  const first = at - (at % COLUMNS);
  for (let next = at + step; next >= first && next < first + COLUMNS; next += step) {
    const away = Math.hypot(
      (vertices[next * 3] as number) - (vertices[at * 3] as number),
      (vertices[next * 3 + 2] as number) - (vertices[at * 3 + 2] as number),
    );
    if (away > 0) return away;
  }
  return 0;
}

/**
 * The row the ground round a turning point turns about — #1996: `row`, the
 * drawn row beside the other pass's run, or the first drawn row `by` from it
 * whose neighbour towards the run is not bunched up against it. The rows
 * walked past are sunk; the road is still drawn over them.
 *
 * ⚠️ **Why the turning point is not the anchor.** The drawn road is the mean
 * of the route over 10 m either side, so where the route turns back the last
 * few metres of road before the turn are drawn in the last metre or so of
 * plan: rows two metres apart along the road and centimetres apart on the
 * ground. The relief is keyed on the distance along the road, so between
 * those rows it stepped by up to a metre and a half in a few centimetres — a
 * crease across the fields at the turn, measured on `outAndBackRoute`. Turned
 * about the first row clear of the bunch, the ground there is the cap's.
 */
function unbunched(
  centre: readonly CorridorPoint[],
  retraced: Uint8Array,
  roles: Uint8Array,
  row: number,
  by: number,
): number {
  let anchor = row;
  for (let walked = 0; walked < BUNCHED_WALK_ROWS; walked += 1) {
    const next = anchor + by;
    if (next < 0 || next >= centre.length || retraced[next] === 1) break;
    const here = centre[anchor] as CorridorPoint;
    const there = centre[next] as CorridorPoint;
    const ground = Math.hypot(here.x - there.x, here.z - there.z);
    if (!(ground < BUNCHED_SHARE * Math.abs(here.along - there.along))) break;
    roles[anchor] = SUNK;
    anchor = next;
  }
  return anchor;
}

/**
 * Two rows are bunched up where they are less than **half** as far apart on
 * the ground as along the road, and at most **8** are walked past — 16 m of
 * road, more than the 10 m either side of the turn that the drawn road
 * gathers into its last metres. @see unbunched
 */
const BUNCHED_SHARE = 0.5;
const BUNCHED_WALK_ROWS = 8;

/**
 * Whether the road doubles back at `anchor`, the last drawn row before a run
 * of another pass's (`way` 1) or the first after one (`way` −1) — #1996: the
 * nearest of that pass's points more than a metre from it lies behind it
 * (ahead of it, for a start). Where the later pass only joins or leaves the
 * road, it runs on past the anchor, and the drawn road is there to meet it.
 */
function doublesBack(
  centre: readonly CorridorPoint[],
  normals2d: Float64Array,
  retraced: Uint8Array,
  anchor: number,
  way: number,
): boolean {
  const point = centre[anchor] as CorridorPoint;
  const headingX = normals2d[anchor * 2 + 1] as number;
  const headingZ = -(normals2d[anchor * 2] as number);
  for (let step = 1; step <= 4; step += 1) {
    const row = anchor + step * way;
    if (row < 0 || row >= centre.length || retraced[row] !== 1) break;
    const each = centre[row] as CorridorPoint;
    const dx = each.x - point.x;
    const dz = each.z - point.z;
    if (!(Math.hypot(dx, dz) > 1)) continue;
    const before = centre[row - way] as CorridorPoint;
    const isFar = Math.abs(each.along - before.along) > NEAR_POINTS_METRES;
    const behind = isFar ? FAR_TURNS_BACK_COSINE : 0;
    return (dx * headingX + dz * headingZ) * way < behind * Math.hypot(dx, dz);
  }
  return true;
}

/**
 * How far behind an anchor the other pass's nearest point must lie for the road
 * to double back there, as the cosine of its bearing, where the corridor's
 * points are the far ones, 10 m apart: **120°** off the way the road runs —
 * #4605. Anywhere behind will do among the near ones. Half-way round a U-turn
 * 7 m wide the far points lie just past abreast or just short of it as the
 * rider comes on, so its way back's ground went and came back within 4 m of
 * riding, 155 places at once. @see doublesBack
 */
const FAR_TURNS_BACK_COSINE = -0.5;

/**
 * The corridor's near points are about 2 m apart along the road and its far
 * ones 10 m: a point more than **3** from the one before it is a far one.
 */
const NEAR_POINTS_METRES = 3;

/**
 * The least a corridor turns, in radians, for any of its ground to be asked
 * whether it lies over its road: **60°** — #4970. A row's ground runs square
 * to its road, so it can meet another stretch of that road only where the
 * two have turned a right angle apart. The 30° under that is for the road's
 * width, 3.5 m either side of the line that is true of: enough from 6 m out.
 */
const ROAD_OVER_TURN_RADIANS = Math.PI / 3;

/**
 * How far under a road the ground that lay over it is sunk, in metres:
 * **0.5** — #4970, twice {@link VERGE_DROP_METRES}. That road's own ground
 * starts one verge's drop under it and runs on level, so a sheet sunk by one
 * would lie IN that ground beside the road, and stood 0.35 m over a house's
 * doorstep there.
 */
const SUNK_UNDER_ROAD_METRES = 0.5;

/**
 * Sinks the ground that lies over another stretch of this corridor's road
 * until it is {@link SUNK_UNDER_ROAD_METRES} under it, in place — #4970.
 *
 * ⚠️ **What left a hill over the road on a tight winding road.**
 * {@link clearReach} keeps every COLUMN of a cross-section off the road, and
 * asks nothing of what is drawn between two of them: 45 m from the ninth to
 * the tenth, and as much again between a row it stopped and the next, which
 * it did not. Another stretch of the road can run through either. On
 * `windingRoute(1_500, 60, 160)` ground lay up to 15 m over the road within
 * 100 m ahead in 1 605 of 2 775 frames a metre apart, and over the rider in
 * 677; and on a built-in mountain road up to 12 m, over the rider for 40 m.
 *
 * So the triangles are asked, and not the columns: of each that lies over one
 * of the road's two edges, every corner that stands higher comes down to that
 * depth under it, so it lies level with that road and not as steep as it was.
 * What is lowered is let back up along the road and towards its own at a slope
 * ({@link easeSinks}), and past the road it went over it stays down: that is
 * the other stretch's land, and it stands on its own ground. What is a wall
 * even so is lowered until it is none ({@link levelSinks}).
 *
 * ⚠️ **Only heights change, and only downwards.** Cutting the reach back
 * instead, as {@link clearReach} does, takes away ground that nothing else
 * may cover. The road's own edge and the foot of its verge never move, so no
 * gap opens beside it. A row with no ground of its own (#1996) is left as it
 * is, and so is every corridor that turns less than
 * {@link ROAD_OVER_TURN_RADIANS}.
 *
 * ⚠️ Asked each frame, so the road far off a cross-section is passed over a run
 * at a time, and nothing is allocated.
 *
 * @returns Whether any was sunk: {@link TerrainMesh.sunken}.
 */
function sinkUnderRoads(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  roles: Uint8Array,
  /** {@link RoadCorridor.retraced}: a stretch with an end that is 1 is not drawn. */
  pass: Uint8Array,
  lent: NonNullable<typeof terrainScratch>,
): boolean {
  const rows = centre.length;
  const { vertices, fields, sinks, edges, tops, widths, sunkSides, runs, turns } = lent;
  for (let row = 0; row < rows; row += 1) {
    const point = centre[row] as CorridorPoint;
    for (let edge = 0; edge < 2; edge += 1) {
      const out = edge === 0 ? ROAD_HALF_WIDTH_METRES : -ROAD_HALF_WIDTH_METRES;
      const at = (row * 2 + edge) * 3;
      edges[at] = point.x + (normals[row * 2] as number) * out;
      edges[at + 1] = point.y;
      edges[at + 2] = point.z + (normals[row * 2 + 1] as number) * out;
    }
    for (let side = 0; side < 2; side += 1) {
      const last = (row * 2 + side + 1) * COLUMNS - 1;
      let top = Number.NEGATIVE_INFINITY;
      for (let at = last - COLUMNS + 2; at <= last; at += 1) {
        top = Math.max(top, vertices[at * 3 + 1] as number);
      }
      tops[row * 2 + side] = top;
      // Its reach, or the point its bend's fan closed on.
      const fan = Math.abs(fields[last * 2 + 1] as number);
      widths[row * 2 + side] = Math.max(reach[row * 2 + side] as number, fan);
    }
  }
  roadRuns(centre, turns, runs);
  const count = Math.ceil((rows - 1) / RUN_STRETCHES);
  let any = false;
  for (let row = 0; row + 1 < rows; row += 1) {
    if (roles[row] !== KEPT || roles[row + 1] !== KEPT) continue;
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    const nx = normals[row * 2] as number;
    const nz = normals[row * 2 + 1] as number;
    // How high each side's ground stands between the two, and how far out from
    // the first of them it goes at most.
    const right = row * 2;
    const rightTop = Math.max(tops[right] as number, tops[right + 2] as number);
    const leftTop = Math.max(tops[right + 1] as number, tops[right + 3] as number);
    const step = Math.abs(to.x - from.x) + Math.abs(to.z - from.z);
    const rightOut = Math.max(widths[right] as number, (widths[right + 2] as number) + step);
    const leftOut = Math.max(widths[right + 1] as number, (widths[right + 3] as number) + step);
    // The road from here to its first run that has turned enough, either way.
    const turned = turns[row] as number;
    const own = Math.floor(row / RUN_STRETCHES);
    let before = own;
    let after = own;
    while (before >= 0 && facesAs(runs, before, turned)) before -= 1;
    while (after < count && facesAs(runs, after, turned)) after += 1;
    for (let each = 0; each < count; each += 1) {
      if (each > before && each < after) each = after;
      if (each >= count) break;
      // None of a run that is all to one side of the two cross-sections, or
      // past the end of their ground, or over it, on both sides of their road.
      const run = each * RUN_NUMBERS;
      const x = runs[run] as number;
      const z = runs[run + 1] as number;
      const round = runs[run + 2] as number;
      if (alongFrom(centre, normals, row, x, z) < -round) continue;
      if (alongFrom(centre, normals, row + 1, x, z) > round) continue;
      const out = (x - from.x) * nx + (z - from.z) * nz;
      const low = runs[run + 3] as number;
      const near = ROAD_CLEARANCE_METRES - round;
      if (
        !(out > near && out - round < rightOut && low < rightTop) &&
        !(-out > near && -out - round < leftOut && low < leftTop)
      ) {
        continue;
      }
      const first = each * RUN_STRETCHES;
      const last = Math.min(rows - 1, first + RUN_STRETCHES);
      let past = pastOf(centre, normals, row, first);
      for (let stretch = first; stretch < last; stretch += 1) {
        // Nor is a stretch that is, its whole width, to one side of them.
        const was = past;
        past = pastOf(centre, normals, row, stretch + 1);
        if (was !== 0 && was === past) continue;
        if (pass[stretch] === 1 || pass[stretch + 1] === 1) continue;
        for (let edge = 0; edge < 2; edge += 1) {
          if (sinkUnderEdge(centre, normals, lent, row, stretch * 2 + edge)) any = true;
        }
      }
    }
  }
  if (!any) return false;
  easeSinks(vertices, sinks, rows);
  sunkSides.fill(0);
  for (let index = 0; index < sinks.length; index += 1) {
    if (sinks[index] === 0) continue;
    sinks[index] = Math.min(sinks[index] as number, mostSunk(vertices, index));
    sunkSides[Math.floor(index / COLUMNS)] = 1;
  }
  // Twice where a fan was: its rows joined stand higher than they were levelled to.
  for (let time = 0; time < 2; time += 1) {
    levelSinks(vertices, sinks, sunkSides, rows);
    if (!joinFans(vertices, sinks, sunkSides, rows)) break;
  }
  for (let index = 0; index < sinks.length; index += 1) {
    const sink = sinks[index] as number;
    if (sink === 0) continue;
    vertices[index * 3 + 1] = (vertices[index * 3 + 1] as number) - sink;
    // Lent, and all nought again for the next build.
    sinks[index] = 0;
  }
  return true;
}

/**
 * Where the whole width of the road at its point `at` is, of the ground between
 * `row` and the next: −1 before it, 1 past it, and 0 for neither.
 */
function pastOf(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  row: number,
  at: number,
): -1 | 0 | 1 {
  const { x, z } = centre[at] as CorridorPoint;
  if (alongFrom(centre, normals, row, x, z) < -ROAD_HALF_WIDTH_METRES) return -1;
  return alongFrom(centre, normals, row + 1, x, z) > ROAD_HALF_WIDTH_METRES ? 1 : 0;
}

/** How many stretches of road {@link roadRuns} takes together. */
const RUN_STRETCHES = 8;

/** How many numbers it says of each. */
const RUN_NUMBERS = 6;

/**
 * Each {@link RUN_STRETCHES} stretches of the road, {@link RUN_NUMBERS} a run,
 * into `out`: the middle of a circle in plan, how far from it any of the
 * road's width is at most, the road's lowest height, and the least and the
 * most of its `turns`.
 */
function roadRuns(centre: readonly CorridorPoint[], turns: Float64Array, out: Float64Array): void {
  for (let first = 0; first + 1 < centre.length; first += RUN_STRETCHES) {
    const last = Math.min(centre.length - 1, first + RUN_STRETCHES);
    const { x, z } = centre[(first + last) >> 1] as CorridorPoint;
    let [far, lowest] = [0, Number.POSITIVE_INFINITY];
    let [least, most] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let row = first; row <= last; row += 1) {
      const point = centre[row] as CorridorPoint;
      const [dx, dz] = [point.x - x, point.z - z];
      far = Math.max(far, dx * dx + dz * dz);
      lowest = Math.min(lowest, point.y);
      least = Math.min(least, turns[row] as number);
      most = Math.max(most, turns[row] as number);
    }
    const run = (first / RUN_STRETCHES) * RUN_NUMBERS;
    out[run] = x;
    out[run + 1] = z;
    out[run + 2] = Math.sqrt(far) + ROAD_HALF_WIDTH_METRES;
    out[run + 3] = lowest;
    out[run + 4] = least;
    out[run + 5] = most;
  }
}

/** Whether all of a run of road faces within {@link ROAD_OVER_TURN_RADIANS} of `turned`. @see roadRuns */
function facesAs(runs: Float64Array, run: number, turned: number): boolean {
  const at = run * RUN_NUMBERS;
  return (
    turned - (runs[at + 4] as number) < ROAD_OVER_TURN_RADIANS &&
    (runs[at + 5] as number) - turned < ROAD_OVER_TURN_RADIANS
  );
}

/**
 * Sinks what of the ground between `row` and the next lies over the road's
 * edge from its point `from` to the one after it on that side, two on
 * ({@link sinkTriangle}).
 *
 * @returns Whether any must sink.
 */
function sinkUnderEdge(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  { vertices, sinks, edges }: NonNullable<typeof terrainScratch>,
  row: number,
  from: number,
): boolean {
  const a = from * 3;
  const b = a + 6;
  const ax = edges[a] as number;
  const az = edges[a + 2] as number;
  const bx = edges[b] as number;
  const bz = edges[b + 2] as number;
  // Between the two cross-sections, or neither triangle there is over it.
  if (alongFrom(centre, normals, row, ax, az) < 0 && alongFrom(centre, normals, row, bx, bz) < 0) {
    return false;
  }
  if (
    alongFrom(centre, normals, row + 1, ax, az) > 0 &&
    alongFrom(centre, normals, row + 1, bx, bz) > 0
  ) {
    return false;
  }
  const { x, z } = centre[row] as CorridorPoint;
  const nx = normals[row * 2] as number;
  const nz = normals[row * 2 + 1] as number;
  const outA = (ax - x) * nx + (az - z) * nz;
  const outB = (bx - x) * nx + (bz - z) * nz;
  let any = false;
  for (let side = 0; side < 2; side += 1) {
    // Within its own verge's foot is the row's own road.
    if ((side === 0 ? Math.max(outA, outB) : -Math.min(outA, outB)) < ROAD_CLEARANCE_METRES) {
      continue;
    }
    // The two rows' corners at each column, as far out as the edge is told: what
    // lies between two columns is passed over where the edge is all to one side.
    let near = (row * 2 + side) * COLUMNS + 1;
    let far = near + COLUMNS * 2;
    let nearOut = outOf(vertices, near, x, z, nx, nz);
    let farOut = outOf(vertices, far, x, z, nx, nz);
    const inner = Math.min(outA, outB);
    const outer = Math.max(outA, outB);
    for (let column = 1; column + 1 < COLUMNS; column += 1, near += 1, far += 1) {
      const nearIn = nearOut;
      const farIn = farOut;
      nearOut = outOf(vertices, near + 1, x, z, nx, nz);
      farOut = outOf(vertices, far + 1, x, z, nx, nz);
      if (Math.max(nearIn, farIn, nearOut, farOut) < inner) continue;
      if (Math.min(nearIn, farIn, nearOut, farOut) > outer) continue;
      // The two triangles of {@link terrainIndices}, whichever way wound.
      if (sinkTriangle(vertices, sinks, edges, a, b, near, near + 1, far)) any = true;
      if (sinkTriangle(vertices, sinks, edges, a, b, near + 1, far + 1, far)) any = true;
    }
  }
  return any;
}

/** How far vertex `at` stands from `(x, z)` the way `(nx, nz)` points, in metres. */
function outOf(
  vertices: Float32Array,
  at: number,
  x: number,
  z: number,
  nx: number,
  nz: number,
): number {
  return ((vertices[at * 3] as number) - x) * nx + ((vertices[at * 3 + 2] as number) - z) * nz;
}

/** How far along the road from `row`'s cross-section `(x, z)` lies, in metres: under nought before it. */
function alongFrom(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  row: number,
  x: number,
  z: number,
): number {
  const from = centre[row] as CorridorPoint;
  // The row's heading is `(z, −x)` of its normal.
  return (
    (x - from.x) * (normals[row * 2 + 1] as number) - (z - from.z) * (normals[row * 2] as number)
  );
}

/** The part of a line inside a triangle, as shares along it. @see sinkTriangle */
const INSIDE = new Float64Array(2);

/**
 * How far each corner of the triangle of vertices `i`, `j` and `k` must sink to
 * be no higher than {@link SUNK_UNDER_ROAD_METRES} under the road's edge from
 * `edges[a]` to `edges[b]`, into those three of `sinks`, where the triangle
 * lies above it and they hold less. Both are straight, so it is most over it at
 * one end of the part inside the triangle, and so is the edge lowest.
 *
 * ⚠️ **Each corner by its own height**, and not all three by one amount: a
 * hill 30 m high between a corner on the level and one on its top took the
 * first down with it, and dug a pit with walls 12 m tall.
 *
 * @returns Whether it must sink at all.
 */
function sinkTriangle(
  vertices: Float32Array,
  sinks: Float64Array,
  edges: Float64Array,
  a: number,
  b: number,
  i: number,
  j: number,
  k: number,
): boolean {
  const iy = vertices[i * 3 + 1] as number;
  const jy = vertices[j * 3 + 1] as number;
  const ky = vertices[k * 3 + 1] as number;
  if (Math.max(iy, jy, ky) <= Math.min(edges[a + 1] as number, edges[b + 1] as number))
    return false;
  const ax = edges[a] as number;
  const az = edges[a + 2] as number;
  const bx = edges[b] as number;
  const bz = edges[b + 2] as number;
  const ix = vertices[i * 3] as number;
  const iz = vertices[i * 3 + 2] as number;
  const jx = vertices[j * 3] as number;
  const jz = vertices[j * 3 + 2] as number;
  const kx = vertices[k * 3] as number;
  const kz = vertices[k * 3 + 2] as number;
  if (Math.max(ax, bx) < Math.min(ix, jx, kx) || Math.min(ax, bx) > Math.max(ix, jx, kx)) {
    return false;
  }
  if (Math.max(az, bz) < Math.min(iz, jz, kz) || Math.min(az, bz) > Math.max(iz, jz, kz)) {
    return false;
  }
  const area = (jx - ix) * (kz - iz) - (kx - ix) * (jz - iz);
  if (Math.abs(area) < SEAM_EPSILON) return false;
  // Each corner's share of the triangle at the line's two ends.
  const iA = ((jx - ax) * (kz - az) - (kx - ax) * (jz - az)) / area;
  const iB = ((jx - bx) * (kz - bz) - (kx - bx) * (jz - bz)) / area;
  const jA = ((kx - ax) * (iz - az) - (ix - ax) * (kz - az)) / area;
  const jB = ((kx - bx) * (iz - bz) - (ix - bx) * (kz - bz)) / area;
  INSIDE[0] = 0;
  INSIDE[1] = 1;
  if (!keepsInside(iA, iB) || !keepsInside(jA, jB) || !keepsInside(1 - iA - jA, 1 - iB - jB)) {
    return false;
  }
  const overA = iA * iy + jA * jy + (1 - iA - jA) * ky - (edges[a + 1] as number);
  const overB = iB * iy + jB * jy + (1 - iB - jB) * ky - (edges[b + 1] as number);
  const first = overA + (overB - overA) * INSIDE[0];
  const last = overA + (overB - overA) * INSIDE[1];
  const over = Math.max(first, last);
  if (!(over > 0)) return false;
  const ay = edges[a + 1] as number;
  const by = edges[b + 1] as number;
  const top =
    Math.min(ay + (by - ay) * INSIDE[0], ay + (by - ay) * INSIDE[1]) - SUNK_UNDER_ROAD_METRES;
  sinks[i] = Math.max(sinks[i] as number, iy - top);
  sinks[j] = Math.max(sinks[j] as number, jy - top);
  sinks[k] = Math.max(sinks[k] as number, ky - top);
  return true;
}

/** Cuts {@link INSIDE} to where a share that is `from` at a line's start and `to` at its end is no less than nought, and says whether any is left. */
function keepsInside(from: number, to: number): boolean {
  if (from < 0 && to < 0) return false;
  if (from < 0) INSIDE[0] = Math.max(INSIDE[0] as number, from / (from - to));
  else if (to < 0) INSIDE[1] = Math.min(INSIDE[1] as number, from / (from - to));
  return (INSIDE[0] as number) <= (INSIDE[1] as number);
}

/**
 * How fast the ground {@link sinkUnderRoads} sank is let back up along the
 * road, in metres a metre: **0.25** — #4970. Which rows' triangles lie over a
 * road changes as the rows slide with the rider, so the steeper the ground
 * stands beside those the more of it goes up and down every ten metres of
 * riding: at 0.5 half as much again did on a 10 % climb, and a house stood 1.6 m
 * in it for two frames. At 0.18 the inside of a 143° corner stood on end.
 */
const SUNK_RISE_PER_METRE = 0.25;

/**
 * Lets the ground {@link sinkUnderRoads} sinks back up, in place, over as many
 * vertices as it takes: along the road by {@link SUNK_RISE_PER_METRE} and
 * towards its own by {@link SEAM_SINK_PER_METRE} ({@link easeSink}). Outwards
 * not at all: past the road it went under it is no higher than there.
 */
function easeSinks(vertices: Float32Array, sinks: Float64Array, rows: number): void {
  const perRow = COLUMNS * 2;
  for (let at = perRow; at < rows * perRow; at += 1) {
    easeSink(vertices, sinks, at, at - perRow, SUNK_RISE_PER_METRE);
  }
  for (let at = (rows - 1) * perRow - 1; at >= 0; at -= 1) {
    easeSink(vertices, sinks, at, at + perRow, SUNK_RISE_PER_METRE);
  }
  for (let first = 0; first < rows * perRow; first += COLUMNS) {
    for (let at = first + 1; at < first + COLUMNS; at += 1) {
      const deep = sinks[at - 1] as number;
      if (deep === 0) continue;
      const higher = (vertices[at * 3 + 1] as number) - (vertices[at * 3 - 2] as number);
      sinks[at] = Math.max(sinks[at] as number, deep + higher);
    }
    for (let at = first + COLUMNS - 2; at >= first; at -= 1) {
      easeSink(vertices, sinks, at, at + 1, SEAM_SINK_PER_METRE);
    }
  }
}

/**
 * Sinks vertex `at` as far as its neighbour `by`, less `rate` a metre between
 * them, and never to stand lower than that leaves it: ground that was low
 * already is not dug out because a hill beside it came down.
 */
function easeSink(
  vertices: Float32Array,
  sinks: Float64Array,
  at: number,
  by: number,
  rate: number,
): void {
  const deep = sinks[by] as number;
  const own = sinks[at] as number;
  if (!(deep > own)) return;
  const higher = (vertices[at * 3 + 1] as number) - (vertices[by * 3 + 1] as number);
  const sink = deep + Math.min(0, higher);
  if (!(sink > own)) return;
  sinks[at] = Math.max(own, sink - rate * apartInPlan(vertices, at, by));
}

/**
 * Where a bend's rows close on one point ({@link closeFans}) each has a vertex
 * there and its own {@link mostSunk}: they are kept at one height, the highest,
 * or the ground is torn there.
 *
 * @returns Whether any stood apart.
 */
function joinFans(
  vertices: Float32Array,
  sinks: Float64Array,
  sunkSides: Uint8Array,
  rows: number,
): boolean {
  const perRow = COLUMNS * 2;
  const last = (rows - 1) * 2;
  let any = false;
  // Along the road and back, so that every row of a fan has the least of them.
  for (let step = 0; step < last * 2; step += 1) {
    const side = step < last ? step : last * 2 - 1 - step;
    if (sunkSides[side] === 0 && sunkSides[side + 2] === 0) continue;
    for (let at = side * COLUMNS + 2; at < (side + 1) * COLUMNS; at += 1) {
      const by = at + perRow;
      if (sinks[at] === sinks[by]) continue;
      if (vertices[at * 3] !== vertices[by * 3]) continue;
      if (vertices[at * 3 + 2] !== vertices[by * 3 + 2]) continue;
      const least = Math.min(sinks[at] as number, sinks[by] as number);
      sinks[at] = least;
      sinks[by] = least;
      any = true;
    }
  }
  return any;
}

/** How far apart two vertices stand in plan, in metres. */
function apartInPlan(vertices: Float32Array, a: number, b: number): number {
  const dx = (vertices[a * 3] as number) - (vertices[b * 3] as number);
  const dz = (vertices[a * 3 + 2] as number) - (vertices[b * 3 + 2] as number);
  return Math.sqrt(dx * dx + dz * dz);
}

/**
 * The most vertex `index` may be sunk, in metres. The road's own edge and the
 * foot of its verge are where they are, and nothing is dug deeper than a bank
 * falling {@link SEAM_SINK_PER_METRE} a metre from that foot.
 */
function mostSunk(vertices: Float32Array, index: number): number {
  const column = index % COLUMNS;
  if (column < 2) return 0;
  const foot = index - column + 1;
  const higher = (vertices[index * 3 + 1] as number) - (vertices[foot * 3 + 1] as number);
  return Math.max(0, higher + SEAM_SINK_PER_METRE * apartInPlan(vertices, index, foot));
}

/**
 * How steep a triangle of ground {@link sinkUnderRoads} lowered may be left, as
 * the square of its rise over its run: **2.9**, a hair under 60°, the slope
 * `landform.test.ts` calls a wall.
 */
const WALL_SLOPE_SQUARED = 2.9;

/** And how steep one that was steeper is made: **2.6**, 58°, so that a few rounds of {@link levelSinks} are enough. */
const LEVELLED_SLOPE_SQUARED = 2.6;

/**
 * The most rounds {@link levelSinks} takes: **32**. Most frames need one to
 * six, and of 2 990 on six roads up to a 15 % climb none needed as many.
 */
const LEVEL_ROUNDS = 32;

/**
 * Lowers what the sinking left standing as a wall, into `sinks`, until none of
 * it is one: a hill cut off beside a road it lay over, or a corner that came
 * down further than the next. Each round goes along the road the other way.
 */
function levelSinks(
  vertices: Float32Array,
  sinks: Float64Array,
  /** Which sides of which rows have any vertex sunk: no other has a triangle to ask. */
  sunkSides: Uint8Array,
  rows: number,
): void {
  const perRow = COLUMNS * 2;
  for (let round = 0; round < LEVEL_ROUNDS; round += 1) {
    let lowered = false;
    for (let each = 0; each + 1 < rows; each += 1) {
      const row = round % 2 === 0 ? each : rows - 2 - each;
      for (let side = 0; side < 2; side += 1) {
        const at = row * 2 + side;
        if (sunkSides[at] === 0 && sunkSides[at + 2] === 0) continue;
        const first = at * COLUMNS;
        let here = false;
        for (let near = first + 1; near + 1 < first + COLUMNS; near += 1) {
          const far = near + perRow;
          if (levelTriangle(vertices, sinks, near, near + 1, far)) here = true;
          if (levelTriangle(vertices, sinks, near + 1, far + 1, far)) here = true;
        }
        if (!here) continue;
        lowered = true;
        sunkSides[at] = 1;
        sunkSides[at + 2] = 1;
      }
    }
    if (!lowered) return;
  }
}

/**
 * Lowers the higher corners of one triangle towards its lowest until it is no
 * steeper than {@link LEVELLED_SLOPE_SQUARED}, where any of it is sunk and it
 * is steeper than {@link WALL_SLOPE_SQUARED}.
 *
 * @returns Whether any corner came down.
 */
function levelTriangle(
  vertices: Float32Array,
  sinks: Float64Array,
  i: number,
  j: number,
  k: number,
): boolean {
  const si = sinks[i] as number;
  const sj = sinks[j] as number;
  const sk = sinks[k] as number;
  if (si === 0 && sj === 0 && sk === 0) return false;
  const ix = vertices[i * 3] as number;
  const iy = (vertices[i * 3 + 1] as number) - si;
  const iz = vertices[i * 3 + 2] as number;
  const jx = (vertices[j * 3] as number) - ix;
  const jy = (vertices[j * 3 + 1] as number) - sj - iy;
  const jz = (vertices[j * 3 + 2] as number) - iz;
  const kx = (vertices[k * 3] as number) - ix;
  const ky = (vertices[k * 3 + 1] as number) - sk - iy;
  const kz = (vertices[k * 3 + 2] as number) - iz;
  // Its slope, times twice its area in plan.
  const sx = jy * kz - ky * jz;
  const sz = ky * jx - jy * kx;
  const slope = sx * sx + sz * sz;
  const area = jx * kz - kx * jz;
  // And nothing under a quarter of a square metre, which no rider sees.
  if (slope <= WALL_SLOPE_SQUARED * area * area || slope + area * area < 0.25) return false;
  const kept = Math.sqrt((LEVELLED_SLOPE_SQUARED * area * area) / slope);
  const low = iy + Math.min(0, jy, ky);
  const first = lowerTo(vertices, sinks, i, low + kept * (iy - low));
  const second = lowerTo(vertices, sinks, j, low + kept * (iy + jy - low));
  return lowerTo(vertices, sinks, k, low + kept * (iy + ky - low)) || first || second;
}

/** Sinks vertex `at` to stand at `height`, or as near as {@link mostSunk} lets it, and says whether that is a millimetre lower. */
function lowerTo(vertices: Float32Array, sinks: Float64Array, at: number, height: number): boolean {
  const sink = (vertices[at * 3 + 1] as number) - height;
  if (!(sink > (sinks[at] as number) + 1e-3)) return false;
  const most = Math.min(sink, mostSunk(vertices, at));
  if (!(most > (sinks[at] as number) + 1e-3)) return false;
  sinks[at] = most;
  return true;
}

/** Each column's lateral offset for the side {@link columnLaterals} was last asked about. */
const LATERALS = new Float64Array(COLUMNS);

/**
 * Where each column of one side of one row stands, out from the road, into
 * {@link LATERALS}, for a side reaching `limit` with its seam at `seam`.
 *
 * ⚠️ The first two columns are never folded: the road's edge and the foot of
 * its verge are where they are on any bend. (Under a bridge they are
 * LOWERED, into the channel — the bridge's opening — but never moved.) The
 * rest stop at the side's `limit`.
 *
 * ⚠️ **And since #2101 the columns past the `seam` with another leg are drawn
 * in towards it** ({@link seamReach}): a column `d` past it stands `d² / s`
 * past it, `s` being the outermost column's distance past it. So the first
 * column past the line stands a few metres from it rather than tens, and the
 * ground starts to sink under the other leg's there rather than dragging the
 * triangles that span the line down from a column far beyond it. Every
 * column moves smoothly with the seam and keeps its order, so a seam that
 * moves from one row to the next twists no quad — snapping the nearest column
 * onto the line instead changed column where the seam crossed a midpoint,
 * and stood a triangle up between rows (|ny| 0.143, measured). The outermost
 * column stays where it is: it is the ground's reach.
 */
function columnLaterals(limit: number, seam: number): void {
  const outermost = TERRAIN_COLUMN_OFFSETS[COLUMNS - 1] as number;
  const span = outermost - seam;
  for (let column = 0; column < COLUMNS; column += 1) {
    const offset = TERRAIN_COLUMN_OFFSETS[column] as number;
    const past = offset - seam;
    const drawn = column >= 2 && past > 0 && span > 0 ? seam + (past * past) / span : offset;
    LATERALS[column] = column < 2 ? offset : Math.min(drawn, limit);
  }
}

/**
 * How far each side of each row is from the other leg's road height at its
 * seam, other minus own, into `out` — #2101: nought where a side has no seam.
 *
 * ⚠️ **What stopped a bank standing on the inside of a very sharp bend** —
 * the owner's ruling of 2026-11-03, on frames of #2101's first fix: a raised
 * green bank inside a 143° bend with a hard straight edge, hiding part of the
 * far leg's road, and a smaller hump leaving it. Two things stood it up, each
 * measured on a planner's 140° to 150° corner:
 *
 * 1. **The hold stopped dead.** A side is held to {@link RELIEF_SLOPE} a metre
 *    from its seam; where a row's seam ended — the other leg's rows run out
 *    at the corridor's end — the next row had its relief back in full, 3 m
 *    beside a row held to the road's height, two metres of road away: the
 *    straight edge, at |ny| 0.47 to 0.59 on the level. So the seam is let out
 *    along the road at {@link REACH_TAPER_PER_METRE} ({@link tapered}, the
 *    reach's own taper), and the hold, the meeting ramp and the columns
 *    drawn in to the line all read the line it gives.
 * 2. **Both legs met halfway, each from its clear band's edge**, and near
 *    the bend the seam is centimetres past that edge, so the step between the
 *    legs stood on end (|ny| 0.11 at 143° descending at 6 %) and the upper
 *    leg's ground hid the lower leg's road (by up to 1.8 m descending at
 *    6 %). Rule 2 of this file's header forbids only rising inside the clear
 *    band, so a side lowered now starts from the verge's foot, a side raised
 *    from the clear band's edge, and each takes the share of the difference
 *    its width gives: the two meet on the line at one slope.
 * 3. **And the height each moves by stopped dead** where the hold no longer
 *    did (#2117's review): nought on the first row past the last seam, beside
 *    a row moved by up to half the roads' difference — a crease across the
 *    leaving leg's ground. So it too is let out along the road, fading at
 *    {@link MEET_TAPER_PER_METRE}, a row with a seam keeping its own.
 */
function meetingRises(
  centre: readonly CorridorPoint[],
  shallow: Float64Array,
  meets: Float64Array,
  out: Float64Array,
): Float64Array {
  const rows = centre.length;
  for (let index = 0; index < rows * 2; index += 1) {
    out[index] = Number.isFinite(shallow[index])
      ? (meets[index] as number) - (centre[index >> 1] as CorridorPoint).y
      : 0;
  }
  // Let out along the road from the rows that have a seam, as the line is,
  // rather than dropped to nought on the first row without one: one pass
  // forward and one back, as `tapered`'s, a row with a seam keeping its own.
  const gap = (row: number): number => {
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    return MEET_TAPER_PER_METRE * Math.hypot(to.x - from.x, to.z - from.z);
  };
  const carried = (at: number, from: number, fade: number): void => {
    if (Number.isFinite(shallow[at])) return;
    const near = out[from] as number;
    const left = Math.max(0, Math.abs(near) - fade);
    if (left > Math.abs(out[at] as number)) out[at] = Math.sign(near) * left;
  };
  for (let row = 1; row < rows; row += 1) {
    const fade = gap(row - 1);
    for (let side = 0; side < 2; side += 1) carried(row * 2 + side, row * 2 + side - 2, fade);
  }
  for (let row = rows - 2; row >= 0; row -= 1) {
    const fade = gap(row);
    for (let side = 0; side < 2; side += 1) carried(row * 2 + side, row * 2 + side + 2, fade);
  }
  return out;
}

/**
 * How fast the height a side moves to meet the other leg fades along the
 * road from the last row with a seam, in metres of it per metre of road:
 * **0.25** — #2117's review. @see meetingRises
 *
 * ⚠️ **What stops a crease across the leaving leg.** Until the review it fell
 * to nought on the first row without a seam, while the line it moves the
 * ground to was let out along the road, so every column past the line
 * stepped by up to half the two roads' difference between two rows: up to
 * 4.8 m over 2 m of road, 62 to 165 m ahead, on a 147° bend at 6 % — where
 * the owner saw a smaller hump leaving the bend. A side moves about half of
 * it by the line, so at 0.25 its ground there fades no faster than 0.125 m a
 * metre along the road, under {@link RELIEF_SLOPE}. Without the fade 18 of
 * the 28 graded corners step by more than a metre a metre.
 *
 * Held both ways since #2117's re-review, which found nought left every test
 * green: `landform.test.ts` §"lets the meeting height go along the road"
 * goes red on all 28 graded corners at 0.05 and below and on 12 at 0.1, and
 * §"…where a seam starts" on 4 at 1 and at 2 (at 6 %, measured). 0.15 and
 * 0.2 pass as well: nothing tells them from 0.25, kept for the reason above.
 */
const MEET_TAPER_PER_METRE = 0.25;

/**
 * The road from each side of each row to the nearest row whose side has no
 * seam in `seams`, in metres, into `out`: nought on a row with none, and
 * `Infinity` where every row has one. One pass forward and one back, as
 * {@link tapered}'s.
 */
function roadToNone(
  centre: readonly CorridorPoint[],
  seams: Float64Array,
  out: Float64Array,
): Float64Array {
  const rows = centre.length;
  for (let index = 0; index < rows * 2; index += 1) {
    out[index] = Number.isFinite(seams[index]) ? Number.POSITIVE_INFINITY : 0;
  }
  return roadToNearest(centre, out);
}

/**
 * The road from each side of each row to the nearest row whose side has a
 * seam in `seams`, in metres, into `out`: nought on a row with one, and
 * `Infinity` where no row has one — {@link roadToNone}'s other half. A seam
 * that only partly holds (`holds`, 1 for all of it) counts as that much of
 * {@link SEAM_CREST_FADE_METRES} away. @see END_HOLD_FADE_METRES
 */
function roadToSeam(
  centre: readonly CorridorPoint[],
  seams: Float64Array,
  holds: Float64Array,
  out: Float64Array,
): Float64Array {
  const rows = centre.length;
  for (let index = 0; index < rows * 2; index += 1) {
    out[index] = Number.isFinite(seams[index])
      ? SEAM_CREST_FADE_METRES * (1 - (holds[index] as number))
      : Number.POSITIVE_INFINITY;
  }
  return roadToNearest(centre, out);
}

/**
 * Each entry of `out`, no more than any other row's on its side plus the
 * road between them, in place: one pass forward and one back, as
 * {@link tapered}'s.
 */
function roadToNearest(centre: readonly CorridorPoint[], out: Float64Array): Float64Array {
  const rows = centre.length;
  const gap = (row: number): number => {
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    return Math.sqrt(dx * dx + dz * dz);
  };
  for (let row = 1; row < rows; row += 1) {
    const apart = gap(row - 1);
    for (let side = 0; side < 2; side += 1) {
      const at = row * 2 + side;
      out[at] = Math.min(out[at] as number, (out[at - 2] as number) + apart);
    }
  }
  for (let row = rows - 2; row >= 0; row -= 1) {
    const apart = gap(row);
    for (let side = 0; side < 2; side += 1) {
      const at = row * 2 + side;
      out[at] = Math.min(out[at] as number, (out[at + 2] as number) + apart);
    }
  }
  return out;
}

/**
 * How much deeper a side may sink past its seam for each metre of road it is
 * from a row whose side has only the shallow seam, or none: **2** — #2101,
 * as the reach's own taper is ({@link REACH_TAPER_PER_METRE}).
 *
 * ⚠️ Rule 3 of {@link seamReach} holds on one row and fails on the next, so
 * a side sunk tens of metres stood beside one sunk a metre at most, and the
 * triangles between them stood on end: |ny| 0.029, measured on a road with a
 * 100° bend before a 145° one.
 *
 * ⚠️ **1.5, not the taper's 2, since the owner's ruling of 2026-11-03**: where
 * a deep side met a shallow one, two metres of road apart, 2 stood the
 * ground between them at |ny| 0.44 in view, on a 147° bend at 3 %, and
 * 1.75 still did. 0.75 and 0.5 stood triangles on end on the graded corners
 * too (|ny| 0.141 at 140° and 6 %), measured. 1 and 1.25 pass every test:
 * 1.5 is kept for the deeper sinking under the other leg's ground, which is
 * not measured (#2117's review; `landform.test.ts` says so where it holds it).
 */
const SEAM_DEEPEN_PER_METRE = 1.5;

/**
 * How far along the road from a row whose side has a seam the relief takes to
 * be let rise above the road again inside the line, in metres: **100** —
 * #2101, the owner's ruling of 2026-11-04. @see terrainCorridor
 *
 * ⚠️ **What stopped a bank standing beyond the bend on the approach.** Within
 * the line each side's relief was held to {@link RELIEF_SLOPE} a metre from
 * it, both ways, so between a leg's clear band and the line it could still
 * rise a few metres and fall back to the line: a ridge along the far leg,
 * between it and the rider coming up to the bend, whose face towards the
 * rider is front-facing and drawn. Before #2101 the same ground rose all the
 * way out, so that face looked away from the rider and was culled, and the
 * far leg's road showed through: the owner's frames at 143°. So beside a seam
 * the relief may fall but not rise, and the hold on its rising part is let go
 * along the road from the last row with a seam rather than dropped there — a
 * dropped hold is the crease #2117's review found on the meeting height.
 * Past the line the relief may fall again as it did before #2101, rather
 * than being held flat: on a descent the approach's ground past its line,
 * flat at the meeting height, stood over the lower far leg's road.
 *
 * Measured on the graded corners: 10 and 30 step the ground by more than a
 * metre a metre between rows where a seam ends (35 and 13 tests red), and
 * holding the rise everywhere a corridor has a seam reds 114. 50 passes,
 * and so does 400: nothing measured holds it from above, so 100 is twice
 * the least that passes, not a measured optimum.
 */
const SEAM_CREST_FADE_METRES = 100;

/**
 * The storage {@link terrainCorridor} writes into, and the row count it is
 * sized for — #469.
 *
 * ⚠️ **Lent, not owned**, which is {@link terrainIndices}' pattern extended to
 * the four arrays that change every frame and the two a frame works in. A
 * corridor's row count is fixed for its configuration (`terrain.ts`
 * §`roadCorridor` strides to stay inside `MAXIMUM_CORRIDOR_QUADS`), so after
 * the first frame of a ride nothing here is allocated again; a row count that
 * does change — a different route, a different corridor — replaces the lot.
 * Until #469 a frame allocated all six, about 66 KiB, measured.
 */
let terrainScratch:
  | {
      readonly rows: number;
      readonly vertices: Float32Array;
      readonly normals: Float32Array;
      readonly colours: Float32Array;
      readonly fields: Float32Array;
      /** @see TerrainMesh.surfaces */
      readonly surfaces: Uint8Array;
      /** {@link foldReach}'s answer, which {@link clearReach} then tightens in place. */
      readonly reach: Float64Array;
      /** {@link steadied}'s answer. */
      readonly steadied: Float64Array;
      /** {@link seamReach}'s answer. */
      readonly seams: Float64Array;
      /** {@link seamReach}'s shallow answer. */
      readonly shallow: Float64Array;
      /** The other leg's road height at each shallow seam. @see seamReach */
      readonly meets: Float64Array;
      /** {@link roadToNone}'s answer over the full seams. */
      readonly depths: Float64Array;
      /** The shallow seams, {@link tapered} along the road. @see meetingRises */
      readonly lines: Float64Array;
      /** {@link meetingRises}' answer. */
      readonly rises: Float64Array;
      /** {@link roadToSeam}'s answer over the shallow seams. */
      readonly away: Float64Array;
      /** #4594: how much of each shallow seam holds, 0 to 1. @see END_HOLD_FADE_METRES */
      readonly holds: Float64Array;
      /** What each row's ground is, #1996. @see retracedGround */
      readonly roles: Uint8Array;
      /** Each cap row's anchor, the angle it is turned through and which way. @see retracedGround */
      readonly capAnchor: Int32Array;
      readonly capAngle: Float64Array;
      readonly capWay: Int8Array;
      /** The fold's own reach, steadied, before the taper: {@link closeFans}'. */
      readonly folds: Float64Array;
      /** How far each vertex is sunk under a road, metres. @see sinkUnderRoads */
      readonly sinks: Float64Array;
      /** The road's two edges, two points a row and three numbers a point. @see sinkUnderRoads */
      readonly edges: Float64Array;
      /** The highest each side of each row's ground stands past the road's edge. @see sinkUnderRoads */
      readonly tops: Float64Array;
      /** And how far out it goes. */
      readonly widths: Float64Array;
      /** And whether any of it is sunk. */
      readonly sunkSides: Uint8Array;
      /** {@link roadRuns}' answer. */
      readonly runs: Float64Array;
      /** How far the road has turned by each row. @see turnOf */
      readonly turns: Float64Array;
      /** {@link undrawnPairs}' answer. */
      readonly undrawn: Uint8Array;
      /** {@link withoutPairs}' answer: this frame's own index list. */
      readonly indices: Uint32Array;
    }
  | undefined;

/** The build that lent {@link terrainScratch} last. @see TerrainMesh.lease */
let terrainLease = 0;

function terrainScratchFor(rows: number): NonNullable<typeof terrainScratch> {
  if (terrainScratch?.rows === rows) {
    return terrainScratch;
  }
  const vertexCount = rows * COLUMNS * 2;
  terrainScratch = {
    rows,
    vertices: new Float32Array(vertexCount * 3),
    normals: new Float32Array(vertexCount * 3),
    colours: new Float32Array(vertexCount * 3),
    fields: new Float32Array(vertexCount * 2),
    surfaces: new Uint8Array(vertexCount),
    reach: new Float64Array(rows * 2),
    steadied: new Float64Array(rows * 2),
    seams: new Float64Array(rows * 2),
    shallow: new Float64Array(rows * 2),
    meets: new Float64Array(rows * 2),
    depths: new Float64Array(rows * 2),
    lines: new Float64Array(rows * 2),
    rises: new Float64Array(rows * 2),
    away: new Float64Array(rows * 2),
    holds: new Float64Array(rows * 2),
    roles: new Uint8Array(rows),
    capAnchor: new Int32Array(rows),
    capAngle: new Float64Array(rows),
    capWay: new Int8Array(rows),
    folds: new Float64Array(rows * 2),
    sinks: new Float64Array(vertexCount),
    edges: new Float64Array(rows * 6),
    tops: new Float64Array(rows * 2),
    widths: new Float64Array(rows * 2),
    sunkSides: new Uint8Array(rows * 2),
    runs: new Float64Array(Math.ceil(rows / RUN_STRETCHES) * RUN_NUMBERS),
    turns: new Float64Array(rows),
    undrawn: new Uint8Array(rows),
    indices: new Uint32Array(Math.max(0, rows - 1) * 2 * TERRAIN_BANDS * 6),
  };
  return terrainScratch;
}

/** What {@link groundBuiltAside} builds and reads in, in the place of a frame's own. */
let aside = {
  terrainScratch: undefined as typeof terrainScratch,
  lastIndices: undefined as typeof lastIndices,
  crossings: new Float64Array(0),
  fannedRows: new Uint8Array(0),
  blocks: new Float64Array(0),
  limitsLent: new Float64Array(0),
};

/**
 * The ground a frame of `corridor` would draw, read a point at a time as
 * {@link groundHeightReader} reads one, and good for as long as the reader is
 * kept — #4907, for `settled-ground.ts`.
 *
 * ⚠️ **It is asked for in the middle of a frame**, from inside
 * {@link standingOnGround}'s own walk, so all that a build and a reading lend
 * is changed for storage of its own meanwhile and put back: the mesh, its
 * index list, its lease, and the four tables the walk is reading.
 */
export function groundBuiltAside(
  profile: RouteProfile,
  origin: CorridorOrigin,
  corridor: RoadCorridor,
  seed: number,
  land: LandClassMask,
): (x: number, z: number) => number {
  const frames = { terrainScratch, lastIndices, crossings, fannedRows, blocks, limitsLent };
  const [lease, table] = [terrainLease, tabled];
  ({ terrainScratch, lastIndices, crossings, fannedRows, blocks, limitsLent } = aside);
  try {
    const mesh = terrainCorridor(profile, origin, corridor, seed, land);
    return groundHeightReader({
      ...mesh,
      vertices: mesh.vertices.slice(),
      undrawn: mesh.undrawn?.slice(),
      lease: undefined,
    });
  } finally {
    aside = { terrainScratch, lastIndices, crossings, fannedRows, blocks, limitsLent };
    ({ terrainScratch, lastIndices, crossings, fannedRows, blocks, limitsLent } = frames);
    terrainLease = lease;
    tabled = table;
  }
}

/** Whether a mesh's buffers are still the ones its build wrote. @see TerrainMesh.lease */
export function terrainMeshIsCurrent(mesh: TerrainMesh): boolean {
  return mesh.lease === undefined || mesh.lease === terrainLease;
}

/**
 * The things in `items` that stand over a triangle of `mesh`, in order, each
 * at the height of the ground drawn under it — #2099 and #2101.
 *
 * ⚠️ **What keeps scenery off ground that is not drawn — #2099.** Everything
 * beside the road is placed by a function of the ROUTE (`scatter.ts`,
 * `settlements.ts`), and the ground's reach is a function of the FRAME:
 * {@link foldReach} pulls a sharp bend's inside in, and since #2096
 * {@link tapered} lets it back out at {@link REACH_TAPER_PER_METRE}, so for
 * some way before and after the bend the inside's ground stops short of where
 * the scenery stands. Measured on a planner's 90° corner before this existed:
 * 26 items of about 6 000 (14 mirrored), 12 to 42 m from the road, standing
 * over sky. Only this frame's triangles can say where the ground is, so they
 * are what is asked.
 *
 * ⚠️ **And what stands each on the ground a rider sees — #2101.** An item's
 * own `y` is `terrainHeightAt`'s, which knows nothing of a fold, the taper, or
 * {@link seamReach}'s hold, and nothing of which leg's ground is under it on
 * the inside of a very sharp bend: on the owner's course a boulder stood 4 m
 * over the ground there, and a fir 1.7 m. So `y` is replaced by the height of
 * the highest triangle under the item, which is the one drawn on top. A place
 * where the two agree, which is nearly everywhere, keeps the item as it is.
 *
 * Each item is tested against the triangles between the two rows whose
 * cross-sections it lies between, both sides and every band: the same
 * triangles {@link terrainIndices} hands the renderer. A row's cross-section
 * is the line through its right road edge and verge foot, so which side of it a point
 * lies on is one product; a point is only ever measured against the few pairs
 * of rows whose cross-sections it lies between, which on a straight road is
 * one. Nothing moves in plan: an item is kept or dropped, and lifted or
 * lowered onto the ground.
 *
 * ⚠️ **And a building's whole foot, not its middle — #2761.** A building
 * set into the ground ({@link GroundedFootprint}, `footprintOf`) stands at
 * the ground under its middle as everything else does, and its walls reach
 * `depth` below that. Where this frame's ground under its outline falls
 * further than that below its middle, its downhill side would stand in the
 * air — on the owner's coast a house stood on stilts above the ground — so
 * it is lowered until its foot meets the lowest ground under it, by at most
 * another `depth`, and dropped where that is not enough. Lowering buries its
 * uphill side a little; dropping it leaves a gap in a street, so a small
 * fall is lowered: a village church on a gentle slope, 0.2 m. What is
 * dropped is where the drawn ground is not the ground beside the road at all
 * — another leg's, under a lot on the inside of a hairpin, 1.7 m to 7.4 m
 * below it. `settlements.ts` §`lotsAt` keeps a lot off ground that falls
 * away under it before this is asked.
 *
 * ⚠️ **But not an item `onItsOwn` says stands on a surface of its own — #3319**:
 * a city's street tree on a pavement's top, which is laid over this ground and
 * stands above it. It is kept or dropped as any other item is, and keeps its
 * own `y`, the same object. Where `onItsOwn` answers a height instead, the
 * item stands at that — #4907: a plant's, which is the ground's under it as it
 * is ridden up to and not this frame's (`settled-ground.ts`). Where that is
 * `NaN` nothing stands there: a village house's plot left empty (#4810). Where
 * it answers `'planned'`, the item stands on whichever of this frame's sheets
 * there is nearest its own `y` — #4894: an open-world view's plant, whose ride
 * has no road known ahead to ask the ground of ({@link sheetNearest}).
 *
 * ⚠️ **And a long piece along the ground under its two ends — #4740, #4774.**
 * A wall, hedge or fence is one 8 m piece ({@link GroundedRuns}, `runs`).
 * Stood level at the ground under its middle, its downhill end left the
 * ground on anything steeper than one in ten: a piece of drystone wall on a
 * 22 % hillside hung 0.34 m in the air, a grey object beside a house. #4740
 * lowered it onto its lower end and dropped it past a limit, so a wall
 * stepped down a hill and a piece was missing across a bank. Since #4774 it
 * follows the slope instead ({@link runAlong}): it stands at the middle of
 * the line between the ground under its two ends, and the belt that draws it
 * shears it by that line's slope (`slopes`, {@link RunSlopes}), so each end
 * meets its ground and the next piece's end, and its uprights stay plumb.
 * Nothing is dropped for a slope, so nothing comes and goes at a limit. One
 * is left out only where an end would hang over another leg's sheet. Since
 * #4882 it stands on its OWN ground, by the height it was planned at, where
 * another leg's lies over that for a frame or two ({@link ownGround}).
 * ⚠️ The slope is NOT a field on the item: an eighth optional field is one
 * more shape of object in a frame's scenery, and the renderer's reads of an
 * item's place then allocate on every frame (`mapped-blobs.test.ts`
 * §"allocates nothing" went red). Nor does the belt ask the ground again:
 * every height read here is a number allocated. It is written beside the
 * kept list, in its order, into storage the caller lends.
 *
 * Lent storage, like {@link terrainCorridor}'s: valid for the mesh it was
 * asked about, and asked about in the same frame it was built in.
 */
export function standingOnGround<
  T extends {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly rotation?: number;
  },
>(
  items: readonly T[],
  mesh: TerrainMesh,
  footprintOf?: (item: T) => GroundedFootprint | undefined,
  onItsOwn?: (item: T) => boolean | number | 'planned',
  runs?: GroundedRuns<T>,
  slopes?: RunSlopes,
): readonly T[] {
  if (slopes !== undefined && slopes.values.length < items.length) {
    slopes.values = new Float32Array(Math.max(items.length, slopes.values.length * 2));
  }
  groundTables(mesh);
  const across = crossings;
  const fanned = fannedRows;
  const bounds = blocks;
  const limits = limitsLent;
  const kept: T[] = [];
  for (const item of items) {
    const y = groundTop(mesh, across, fanned, bounds, limits, item.x, item.z);
    if (Number.isNaN(y)) continue;
    if (slopes !== undefined) slopes.values[kept.length] = 0;
    const said = onItsOwn?.(item) ?? false;
    // #4894: on the sheet by the height it was planned at.
    const own =
      said === 'planned'
        ? sheetNearest(mesh, across, fanned, bounds, limits, item.x, item.z, y, item.y)
        : said;
    // #4810: a house whose place this pass of the road does not hold it on.
    if (Number.isNaN(own)) continue;
    if (own !== false) {
      kept.push(own === true || own === item.y ? item : { ...item, y: own });
      continue;
    }
    let stands = y;
    const footprint = footprintOf?.(item);
    if (footprint?.cut !== undefined) {
      // #4928: and left out where the ground falls further than it may, if anything says so.
      if (
        footprint.fall !== undefined &&
        y - lowestUnder(mesh, across, fanned, bounds, limits, item, footprint) > footprint.fall
      ) {
        continue;
      }
      // #4775: a level floor on a footing. @see footedOn
      stands = footedOn(item, footprint, y, (x, z) =>
        groundTop(mesh, across, fanned, bounds, limits, x, z),
      );
    } else if (footprint !== undefined) {
      // How far its foot would stand above the lowest ground under its corners.
      const fall =
        y - footprint.depth - lowestUnder(mesh, across, fanned, bounds, limits, item, footprint);
      if (fall > footprint.depth) continue;
      if (fall > 0) stands = y - fall;
    }
    const half = runs?.halfOf(item);
    if (runs !== undefined && half !== undefined) {
      // #4774: along the ground under its two ends. @see runAlong
      // #4882: its own ground, where another leg's lies over it. @see ownGround
      const ownTop = ownGround(
        mesh,
        across,
        fanned,
        bounds,
        limits,
        item.x,
        item.z,
        y,
        item.y,
        mesh.sunken === true ? OWN_BY_SUNKEN_METRES : OWN_GROUND_METRES,
        runs.steepest * half,
      );
      if (!runAlong(mesh, across, fanned, bounds, limits, item, half, ownTop, runs)) continue;
      stands = RUN[0] as number;
      if (slopes !== undefined) slopes.values[kept.length] = RUN[1] as number;
    }
    kept.push(stands === item.y ? item : { ...item, y: stands });
  }
  return kept;
}

/**
 * The height of this frame's ground under each point of `points` — two
 * numbers a point, `x` then `z` — written into `into`, one a point, and
 * `into` handed back: the highest triangle drawn over it, as
 * {@link standingOnGround} stands an item, or `NaN` where none is — #4333.
 *
 * For a surface laid ON the ground — `footway-surfaces.ts`' ribbons — whose
 * every vertex wants the drawn ground's height and not
 * {@link terrainHeightAt}'s beside the nearest stretch of the route: that
 * stretch may be another pass of the route the frame does not draw, at
 * another height altogether, and a footway between the two passes rose 100 m
 * off the ground to it. The same reading as {@link standingOnGround}'s, with
 * no item allocated a point.
 *
 * Lent storage is read, as {@link standingOnGround} reads it: valid for the
 * mesh asked about, in the frame it was built in.
 */
export function groundHeightsUnder(
  mesh: TerrainMesh,
  points: ArrayLike<number>,
  into: Float64Array,
): Float64Array {
  groundTables(mesh);
  const across = crossings;
  const fanned = fannedRows;
  const bounds = blocks;
  const limits = limitsLent;
  const count = Math.min(into.length, Math.floor(points.length / 2));
  for (let point = 0; point < count; point += 1) {
    into[point] = groundTop(
      mesh,
      across,
      fanned,
      bounds,
      limits,
      points[point * 2] as number,
      points[point * 2 + 1] as number,
    );
  }
  return into;
}

/** Each ground mesh's {@link groundHeightReader}: `terrainCorridor` hands a new mesh object each frame. */
const readers = new WeakMap<TerrainMesh, (x: number, z: number) => number>();

/**
 * {@link groundHeightsUnder} a point at a time — #4349: the height of `mesh`'s
 * highest triangle over `(x, z)`, `NaN` where none is. For what stands on a
 * side street and asks one point at a time (`parked-cars.ts`, a crossing car,
 * a street name), so it stands on the street as `nearby-streets.ts`
 * §`layOnDrawnGround` lays it. The row crossings, block boxes and row limits
 * (#4709) are copied out of the lent storage once, so the reader stays valid
 * through the frame whatever else reads the ground in between; the mesh itself
 * is lent, so not past the frame it was built in.
 *
 * One reader a mesh (#4355's review): the parked cars, the crossing cars and
 * the street names of one frame share it, and the copies and the pass over
 * the ground's vertices are made once a frame, not once a reader.
 */
export function groundHeightReader(mesh: TerrainMesh): (x: number, z: number) => number {
  const known = readers.get(mesh);
  if (known !== undefined) return known;
  groundTables(mesh);
  const across = Float64Array.from(crossings);
  const fanned = Uint8Array.from(fannedRows);
  const bounds = Float64Array.from(blocks);
  const limits = Float64Array.from(limitsLent);
  const reader = (x: number, z: number): number =>
    groundTop(mesh, across, fanned, bounds, limits, x, z);
  readers.set(mesh, reader);
  return reader;
}

/**
 * The ground the four lent tables a reading goes by — {@link crossings},
 * {@link fannedRows}, {@link blocks} and {@link limitsLent} — were last made
 * for, unless one of them has been made for another since — #4768.
 */
let tabled: TerrainMesh | undefined;

/**
 * Makes the four lent tables for `mesh`, once for each build of the ground
 * and not once a reading — #4768. A frame reads its one ground four to eight
 * times ({@link standingOnGround} for the scatter, the footways and the
 * people, {@link groundHeightsUnder} for the footways' ribbons, a
 * {@link groundHeightReader}), and each reading made all four again from the
 * same vertices: 8.5 µs a time on the made-up street grid's 135 rows, 27 to
 * 37 µs a frame after the first, which was 1.2 to 1.5 % of the frame's scene
 * mid-town and 3.1 % at its road's end.
 *
 * ⚠️ **Kept only while the ground's {@link TerrainMesh.lease} is the last
 * build's**: its vertices are what that build wrote until the next one, and
 * the next one is a new lease and a new mesh. A mesh with no lease is
 * somebody's own and may be written between two readings, and one with an
 * older lease shows a newer build's ground: the tables of either are made at
 * every reading, as they were for every ground. So every reading is the same
 * to the bit: a table that is kept is the one that would have been made. A
 * copy that is to be written drops the lease, as `frame-testing.ts`
 * §`retainedFrame` does.
 */
function groundTables(mesh: TerrainMesh): void {
  if (mesh === tabled && mesh.lease === terrainLease) return;
  const across = rowCrossings(mesh);
  const fanned = fannedPairs(mesh);
  rowLimits(mesh, across, fanned, blockBounds(mesh));
  tabled = mesh;
}

/**
 * The height of the vertex of `mesh`'s edges nearest `(x, z)` — its first and
 * last rows, its outermost column each side and its innermost, along the
 * road's edge — or `NaN` for a mesh with no rows. #4355's review: for what is
 * laid on the ground (`nearby-streets.ts` §`layOnDrawnGround`,
 * §`drawnStreetGround`) where {@link groundHeightsUnder} finds nothing under
 * it — past the ground's ends, beyond its last column, over the carriageway:
 * the drawn ground's own height where it stops, and not a height read beside
 * another pass of the route.
 */
export function groundEdgeHeightNear(mesh: TerrainMesh, x: number, z: number): number {
  const { vertices, rows } = mesh;
  let best = Number.POSITIVE_INFINITY;
  let height = Number.NaN;
  const consider = (vertex: number): void => {
    const dx = (vertices[vertex * 3] as number) - x;
    const dz = (vertices[vertex * 3 + 2] as number) - z;
    const gap = dx * dx + dz * dz;
    if (gap < best) {
      best = gap;
      height = vertices[vertex * 3 + 1] as number;
    }
  };
  // #4357: a `SUNK` row (#1996) is collapsed to one point
  // {@link RETRACE_SINK_METRES} under its road and draws nothing, so it is no
  // edge: the drawn ground ends at the first and last rows that are not.
  let firstDrawn = 0;
  while (firstDrawn < rows && collapsedRow(vertices, firstDrawn)) firstDrawn += 1;
  let lastDrawn = rows - 1;
  while (lastDrawn > firstDrawn && collapsedRow(vertices, lastDrawn)) lastDrawn -= 1;
  if (firstDrawn >= rows) return height;
  for (const row of lastDrawn === firstDrawn ? [firstDrawn] : [firstDrawn, lastDrawn]) {
    for (let vertex = row * 2 * COLUMNS; vertex < (row + 1) * 2 * COLUMNS; vertex += 1) {
      consider(vertex);
    }
  }
  for (let row = firstDrawn + 1; row < lastDrawn; row += 1) {
    if (collapsedRow(vertices, row)) continue;
    for (let side = 0; side < 2; side += 1) {
      const first = (row * 2 + side) * COLUMNS;
      consider(first);
      consider(first + COLUMNS - 1);
    }
  }
  return height;
}

/**
 * Whether `row` of a mesh's `vertices` is collapsed to one point — #4357: a
 * `SUNK` row, which {@link retracedGround} writes as every vertex at its
 * road's point, so its first vertex and its last are the same place. A drawn
 * row reaches the ground's whole width.
 */
function collapsedRow(vertices: Float32Array, row: number): boolean {
  const first = row * 2 * COLUMNS;
  const last = first + 2 * COLUMNS - 1;
  return (
    vertices[first * 3] === vertices[last * 3] && vertices[first * 3 + 2] === vertices[last * 3 + 2]
  );
}

/**
 * A building's outline in its own frame — #2761, as `settlements.ts`
 * §`STRUCTURE_FOOTPRINTS` writes one: `x` its half-width across, `back` and
 * `front` how far behind and ahead of its point its ends are along the way it
 * faces — and how far its walls reach below that point, which is also the
 * most {@link standingOnGround} lowers it.
 */
export interface GroundedFootprint {
  readonly x: number;
  readonly back: number;
  readonly front: number;
  readonly depth: number;
  /**
   * #4775: for a building with a level floor and a footing under it, how far
   * the ground may stand above that floor at a corner. With it the outline
   * is stood by {@link footedOn}, and `depth` is how far its footing reaches
   * below its floor; without it, as #2761 stands one.
   */
  readonly cut?: number;
  /**
   * The same at its two BACK corners, where it is more than `cut`: a house
   * whose ground floor is raised over its base may have the ground behind it
   * up to just under that floor, where its front has a door at the foot of
   * its steps. `cut` where it is not given.
   */
  readonly cutBehind?: number;
  /**
   * #4928: how far the ground at a corner may fall below the ground under its
   * middle, with a `cut`, before the building is left out as one without a
   * `cut` is. Where it is not given none is.
   */
  readonly fall?: number;
}

/**
 * The floor of a building on a footing — #4775, the one rule the frame
 * ({@link footedOn}) and the plan (`settlements.ts` §`modelStands`) both
 * apply: on the `lowest` ground under it while that buries its front no
 * more than `cut` and its back no more than `cutBehind`, otherwise that far
 * under the higher of them — and never further above the lowest than its
 * footing reaches, `depth`, so nothing under it is over air.
 *
 * `front` and `behind` are the highest ground at its two front corners and
 * its two back ones; `-Infinity` for a pair with no ground under it.
 */
export function footedFloor(
  lowest: number,
  front: number,
  behind: number,
  depth: number,
  cut: number,
  cutBehind: number,
): number {
  return Math.min(Math.max(lowest, front - cut, behind - cutBehind), lowest + depth);
}

/**
 * Where a building with a footing stands on `ground`, a height at a point in
 * plan and `NaN` where there is none — #4775, as a house on a sloping plot
 * does: its floor level, by {@link footedFloor} over the ground under its four
 * corners and its point, `middle` — its low side on its footing, its front in
 * the ground by no more than `footprint.cut` and its back by no more than
 * `footprint.cutBehind`, and no corner of it over air whatever the ground does.
 *
 * ⚠️ **Never left out by a frame, unlike a building drawn as its kind
 * (#2761).** `settlements.ts` §`modelStands` keeps a model off a plot that
 * falls more than its cut and its footing hold when the plot is PLANNED, and
 * since #4810 §`plotOnRoad` one along a way out of an open-world junction off
 * the road being ridden. What is past that here is on ground those two did not
 * see, another leg's sheet or a corner's fan. Left out for it, 17 of a frame's
 * 57 models went, and came back as the rider moved; set deeper into its uphill
 * ground than `cut`, a house stays. Since #4928 a building with no model along
 * such a way is stood here too (`settlements.ts` §`footingOnWay`), for the same
 * reason: none of those is left out but where another building stands in its
 * place (`footprint.fall`).
 *
 * ⚠️ **Continuous in each height it reads, but the heights are not in the
 * ride** — #4810. On a FRAME's ground a corner gains or loses its ground, or
 * another leg's sheet comes over it, from one metre to the next, and the whole
 * house steps with it: on `windingRoute(2_000)` 1.8 m up, and a metre of riding
 * on down again, in view. So a route's houses are stood on the ground of their
 * place, which is one for the ride (`settled-ground.ts` §`settledHeightAt`), and
 * only the open world's, whose road is not known ahead, on the frame's.
 * There a house still steps, 0.46 m at most on the lowland test grid, but not
 * in the camera's view (0.16 m there, 400 m off). `house-steps.test.ts` holds
 * the routes, `open-world/ways-out.test.ts` the grid. A corner over no ground is
 * no evidence either way. @see lowestUnder
 */
export function footedOn(
  item: { readonly x: number; readonly z: number; readonly rotation?: number },
  footprint: GroundedFootprint,
  middle: number,
  ground: (x: number, z: number) => number,
): number {
  const { cut = 0 } = footprint;
  const rotation = item.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  let lowest = middle;
  let front = Number.NEGATIVE_INFINITY;
  let behind = Number.NEGATIVE_INFINITY;
  for (let corner = 0; corner < 4; corner += 1) {
    const ahead = corner < 2 ? footprint.back : footprint.front;
    const sideways = corner % 2 === 0 ? -footprint.x : footprint.x;
    const under = ground(
      item.x + sideways * cos + ahead * sin,
      item.z - sideways * sin + ahead * cos,
    );
    // Over no ground it is `NaN`, which is neither lower nor higher.
    if (under < lowest) lowest = under;
    if (corner < 2) {
      if (under > behind) behind = under;
    } else if (under > front) {
      front = under;
    }
  }
  return footedFloor(lowest, front, behind, footprint.depth, cut, footprint.cutBehind ?? cut);
}

/**
 * Which items are long pieces that follow the ground along their length —
 * #4740, #4774, as `settlements.ts` §`BOUNDARY_RUNS` writes it: `halfOf` an
 * item is half its length along the way it faces, either side of its point,
 * or `undefined` for an item that is no such piece; `footPerMetre` is how far
 * above the ground under its middle its point may stand and its foot still be
 * in that ground; and `steepest` is the steepest ground it follows, as a rise
 * for a metre along it. The first is for every metre of that half.
 * @see runAlong
 */
export interface GroundedRuns<T> {
  readonly halfOf: (item: T) => number | undefined;
  readonly footPerMetre: number;
  readonly steepest: number;
}

/** Where {@link runAlong} writes a piece: the height of its point, then its slope. Lent. */
const RUN = new Float64Array(2);

/**
 * Where `end` of a long piece goes so that its foot is in the ground half way
 * to it — #4810: `end` itself where it is already, and lower where it is not.
 * `under` is that ground, and is no dip of the piece's own more than `near`
 * below its middle, nor where it is `NaN`. @see runAlong
 */
function overDip(end: number, other: number, under: number, foot: number, near: number): number {
  const over = (3 * end + other) / 4 - under - foot;
  return over > 0 && under >= -near ? end - (over * 4) / 3 : end;
}

/**
 * Where a long piece stands along this frame's ground — #4774: written into
 * {@link RUN}, the height of its point and the slope it is drawn sheared by,
 * a rise for a metre toward its front. `middle` is the ground under its
 * point, which the caller has read and found. `false`, and nothing written,
 * for a piece to be left out. @see RunSlopes
 *
 * Its line runs from the ground under its back end to the ground under its
 * front, so a piece's end is on the same ground as the end of the piece that
 * follows it. Three things bend that, and a fourth below:
 *
 * - **An end more than `steepest` off its middle is no evidence.** On the
 *   inside of a hairpin the ground under an end may be another leg's sheet,
 *   18 m below; a piece that followed it would be a sail.
 * - **Nor is an end over no ground.** With one end's evidence the line runs
 *   straight through the middle from the other, and level with neither's.
 * - **A dip under its middle deeper than its foot is not bridged**: the
 *   higher end is lowered into its ground until the middle's foot meets the
 *   ground there, as far as level with the lower end and then the two
 *   together. The higher end first, and not the whole piece: the lower end
 *   stays where the next piece's is, and where one end's ground steps up
 *   between two frames (a sheet of ground that comes over it at a bend) the
 *   piece moves by twice its foot at most, and its other end not at all.
 *
 * ⚠️ **An end with no evidence and its ground further below it than the foot
 * reaches is in the air, and the piece is left out** — #4774's review. That is
 * the edge of one leg's sheet over a lower one, where no straight piece has
 * both its ends in the ground: drawn on through its middle, one stood 17.5 m
 * up on a 40 m hairpin. Ground ABOVE such an end hides it, and it stays.
 *
 * **Nor is a dip half way to an end bridged** — #4810: that end is lowered
 * into its ground until the foot is in the ground there too ({@link overDip}).
 * Beside a tight bend a fold in the ground lay under a quarter of a piece whose
 * two ends and middle were on the bank: a hedge 21 m from the rider on
 * `hairpinRoute(12, 'left')` had a point 2 m over the grass. Of the 896 398
 * pieces laid on eight roads ridden a metre at a time, those in the camera's
 * frame with a point more than half a metre over the drawn ground went from
 * 582 to 167, for two more heights read a piece. ⚠️ What is left is over
 * another leg's sheet, too far down to be a dip of the piece's own. Leaving
 * those pieces out as well, as an end in the air is, made pieces come and go in
 * view 181 times where they did 89.
 *
 * ⚠️ Every part of that is continuous in the five heights it reads, but for
 * the evidence of one coming or going. #4740's limit was on a slope, which
 * drifts, so a piece came and went at it between frames, close ahead of the
 * rider. A sheet comes over an end by a step, metres at once
 * (`boundary-ends.test.ts` §"frame by frame").
 *
 * Ahead is `(sin, cos)`, as three turns a yaw. @see lowestUnder
 */
function runAlong<T extends { readonly x: number; readonly z: number; readonly rotation?: number }>(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  item: T,
  half: number,
  middle: number,
  runs: GroundedRuns<T>,
): boolean {
  const dx = Math.sin(item.rotation ?? 0) * half;
  const dz = Math.cos(item.rotation ?? 0) * half;
  const most = runs.steepest * half;
  // Each end's ground above its middle's.
  const underBack =
    endGround(mesh, across, fanned, bounds, limits, item.x - dx, item.z - dz, middle, most) -
    middle;
  const underFront =
    endGround(mesh, across, fanned, bounds, limits, item.x + dx, item.z + dz, middle, most) -
    middle;
  // Over no ground it is `NaN`, which is within no limit.
  const backKnown = Math.abs(underBack) <= most;
  const frontKnown = Math.abs(underFront) <= most;
  let back = backKnown ? underBack : frontKnown ? -underFront : 0;
  let front = frontKnown ? underFront : -back;
  const foot = runs.footPerMetre * half;
  const over = back + front - 2 * foot;
  if (over > 0) {
    // The higher end down to the lower, and then the two together.
    const lean = Math.min(over, Math.abs(back - front));
    if (back > front) back -= lean;
    else front -= lean;
    back -= (over - lean) / 2;
    front -= (over - lean) / 2;
  }
  // #4810: half way to an end the line is a quarter of the way to the other.
  const halfX = dx / 2;
  const halfZ = dz / 2;
  const near = most / 2;
  const halfBack =
    endGround(mesh, across, fanned, bounds, limits, item.x - halfX, item.z - halfZ, middle, near) -
    middle;
  back = overDip(back, front, halfBack, foot, near);
  const halfFront =
    endGround(mesh, across, fanned, bounds, limits, item.x + halfX, item.z + halfZ, middle, near) -
    middle;
  front = overDip(front, back, halfFront, foot, near);
  // An end with evidence is on its ground or in it. One without may be over a
  // sheet far below: in the air. Over no ground it is `NaN`, which is no more
  // than anything.
  if (back - underBack > foot || front - underFront > foot) return false;
  RUN[0] = middle + (back + front) / 2;
  RUN[1] = (front - back) / (2 * half);
  return true;
}

/**
 * How far above the height it was planned at a long piece's ground may be and
 * still be its own, in metres: **1** — #4882. The mesh runs straight between
 * its columns and rows where the surface it is built from bends, so the two
 * differ by a little. Over the whole of `windingRoute(1_500, 60, 160)` a piece
 * hopped more than a metre up or down 1 324 times at 4, 323 at 2, 224 at 1
 * and 224 at 0.5.
 */
const OWN_GROUND_METRES = 1;

/**
 * And in a frame that sank ground under a road ({@link TerrainMesh.sunken}):
 * **0.5** — #4970. A sheet of another leg's that stood metres over a piece is
 * by it once sunk, and goes up and down there with the rider: a fence 90 m
 * ahead on `windingRoute(1_500, 60, 160)` stepped 0.77 m on to it and off.
 */
const OWN_BY_SUNKEN_METRES = 0.5;

/**
 * The ground a long piece's point is on — #4882: `top`, the highest over it;
 * or, where `top` is more than `above` over `near`, the height it is looked
 * for by, the highest that is not, if that is within `below` under `near`; or,
 * with none there, the lowest that is over it.
 *
 * ⚠️ **On a tight bend a sheet of another leg's ground comes over the ground
 * beside the road, metres above it, for two frames in ten**: the coarse rows
 * go with the rider, and one 230 m further on reached back over a fence 65 m
 * ahead on `windingRoute(1_500, 60, 160)`. Read as the fence's ground it stood
 * the fence 5 m up, or left it out where one end was still on the road's own,
 * 11 and 14 times in the first 100 m. But a piece knows its height: it is
 * planned on the surface the mesh is built from ({@link terrainHeightAt}). So
 * it stays on the sheet by that height, under the other, as it stood a metre
 * of riding before. An end is looked for by the ground under the middle.
 *
 * Its own may be further under its planned height than over it: where two legs
 * meet each is drawn towards the other and sunk past it (@see seamReach). But
 * no further than `below`: ground deeper than that is another leg's, 30 m down
 * and more on some roads, and the piece is not dropped on to it.
 *
 * ⚠️ **With none by that height the LOWEST over it stands, not `top`**: that is
 * its own, risen past the limit. Beside a bend another leg reaches, a piece's
 * own ground moves with the coarse rows. Under the fence at x −16.8, z 248 of
 * `windingRoute(1_500, 80, 200)` it goes from 0.3 m to 2 m over the planned
 * height and back every 10 m of riding, and `top`, 5 m over that height, threw
 * the fence up by 4 m each time.
 *
 * ⚠️ **What that still costs**: a piece goes up and down with its own ground
 * where on `top` it stood still, on the wrong leg. Over the whole road, moves
 * of more than a metre between two frames: that fence 23, of 2.1 m at most, 11
 * of them in the camera's frame; the hedge at x −14.3, z 210 of
 * `windingRoute(1_500, 70, 160)` 37, of 4.4 m at most, 4 in the frame; and the
 * fence at x 1.3, z 64 of the first road 81, of 1.1 m, none in it. Before #4882,
 * when every piece stood on `top`, they made 0, 1 and 0. Held in its own ground,
 * a metre over the planned height, the first made none and the hedge 18, but on
 * a 40 m hairpin a hedge was then 2.1 m deep in the ground, and by a 143° corner
 * a fence stood 1.7 m off it.
 */
function ownGround(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  x: number,
  z: number,
  top: number,
  near: number,
  above: number,
  below: number,
): number {
  if (!(top - near > above)) return top;
  const own = groundTop(mesh, across, fanned, bounds, limits, x, z, false, near + above);
  if (near - own <= below) return own;
  // Down through the sheets over that height, to the lowest of them.
  let sheet = top;
  for (;;) {
    const under = sheet - END_SHEET_METRES;
    const next = groundTop(mesh, across, fanned, bounds, limits, x, z, false, under);
    if (!(next - near > above)) return sheet;
    sheet = next;
  }
}

/**
 * The sheet of this frame's ground over a point that is nearest the height
 * `near` a plant was planned at — #4894. `top` is the highest there, and the
 * answer wherever one sheet is all there is.
 *
 * ⚠️ **What an open-world view's plants stand on**, where a route's have one
 * height for the ride (`settled-ground.ts`). On the highest, a frame that drew
 * another leg's ground over a plant for a moment threw it up there and down
 * again: over the whole of `windingRoute(1_500, 60, 160)` as such a view, a
 * frame a metre, trees, shrubs, posts and rocks moved by more than a metre
 * 3 329 times, 985 of them in the camera's frame and within 100 m. Now 134, and
 * none. What is left is mostly a plant some 210 m ahead whose own ground the
 * frame did not draw until then.
 *
 * ⚠️ **What that costs**: under the other leg's ground a low plant is hidden, as
 * the walls beside it are ({@link ownGround}) and as some of a route's plants
 * are. Of those in the camera's frame within 100 m there, 2.2 in a hundred are
 * hidden where 0.7 were. ⚠️ That is more than a route hides: ridden as one, that
 * road hides 1 223 near and in view, a frame a metre, and by this rule it would
 * hide 1 575. Accepted by the maintainer on #4894, and `own-sheet.test.ts` holds
 * how many are covered.
 *
 * ⚠️ **The nearest, and not {@link ownGround}'s limits**: a plant has no ends
 * that may hang, so it needs no rule for ground too far down. By those limits
 * the hops over four winding roads and a hairpin were 1 177, and are 619.
 */
function sheetNearest(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  x: number,
  z: number,
  top: number,
  near: number,
): number {
  let nearest = top;
  let sheet = top;
  // Down through the sheets until one is under that height, or none is left.
  while (sheet > near) {
    const under = sheet - END_SHEET_METRES;
    const next = groundTop(mesh, across, fanned, bounds, limits, x, z, false, under);
    if (!(next < sheet)) break;
    sheet = next;
    if (Math.abs(sheet - near) < Math.abs(nearest - near)) nearest = sheet;
  }
  return nearest;
}

/**
 * The ground under a long piece's end, for {@link runAlong}: its own by the
 * height of the ground under its `middle` ({@link ownGround}), or `NaN`, no
 * ground, where it is behind the line this frame's ground starts on — #4882.
 *
 * ⚠️ **What lies under an end behind that line is another leg's ground, and
 * says nothing.** The line goes with the rider, 60 m behind, so a fence across
 * it had nothing under its end in one frame and a sheet 40 m down in the next,
 * and was left out as a piece in the air. Its own ground is drawn as far back
 * as the frame draws any. So an end is behind the line only where the piece's
 * ground is at the line beside it: the edge of one leg's sheet over a lower one
 * is no line of the frame's, and a piece out over that is still left out.
 *
 * ⚠️ **Not the line the ground ends on**, some 400 m of road ahead: past a
 * hairpin that can be 110 m from the camera and in its view, where a piece let
 * hang over a lower leg is seen to. Behind, an end hung 1 482 times over the
 * whole of eleven winding roads and hairpins, a frame a metre, and was in the
 * camera's view for one of them, 95 m away.
 *
 * ⚠️ **Nor a piece whose MIDDLE has no ground**, which goes, as everything
 * does. Kept at its planned height while either end had some, it came and went
 * at the edge 4 m further out instead: 116 times became 137 on
 * `windingRoute(1_500, 70, 160)`, and 8 became 45 on `(1_500, 60, 200)`.
 */
function endGround(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  x: number,
  z: number,
  middle: number,
  most: number,
): number {
  const top = groundTop(mesh, across, fanned, bounds, limits, x, z);
  const own = ownGround(mesh, across, fanned, bounds, limits, x, z, top, middle, most, most);
  // Only an end over ground far below asks where the frame's ground starts.
  if (!(middle - own > most)) return own;
  const headingX = across[2] as number;
  const headingZ = across[3] as number;
  const behind = (x - (across[0] as number)) * headingX + (z - (across[1] as number)) * headingZ;
  if (!(behind < 0 && behind >= -most)) return own;
  // The ground just inside the line, beside the end.
  const inward = 2 * CROSSING_SLACK_METRES - behind;
  const inX = x + headingX * inward;
  const inZ = z + headingZ * inward;
  const edge = groundTop(mesh, across, fanned, bounds, limits, inX, inZ, true);
  return Math.abs(edge - middle) <= most ? Number.NaN : own;
}

/**
 * Where {@link standingOnGround} writes the slope each item it keeps is drawn
 * sheared by, one number an item in the kept list's order — #4774: a long
 * piece's ({@link GroundedRuns}) rise for a metre toward its front, and
 * nought for everything else. The caller's own storage, lent to whoever it
 * hands it: `values` is replaced by a longer array, doubling, when a list
 * outgrows it, and otherwise written in place, so nothing is allocated a
 * frame. Numbers past the list's length are an earlier list's.
 */
export interface RunSlopes {
  values: Float32Array;
}

/**
 * The lowest of this frame's ground under `footprint`'s four corners about
 * `item`, or `+Infinity` where none of them is over ground: a corner over no
 * ground is no evidence either way. Turned as three turns a yaw: `x` across
 * is `(cos, −sin)` and ahead is `(sin, cos)`.
 *
 * ⚠️ **The corners, and nothing between them**: this runs for every building
 * in every frame. A bank falls one way, so its lowest under an outline is at
 * a corner; a dip under the middle of a wall — a ditch between two corners —
 * is not looked for.
 */
function lowestUnder(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  item: { readonly x: number; readonly z: number; readonly rotation?: number },
  footprint: GroundedFootprint,
): number {
  const rotation = item.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  let lowest = Number.POSITIVE_INFINITY;
  for (const ahead of [footprint.back, footprint.front]) {
    for (const sideways of [-footprint.x, footprint.x]) {
      const x = item.x + sideways * cos + ahead * sin;
      const z = item.z - sideways * sin + ahead * cos;
      const ground = groundTop(mesh, across, fanned, bounds, limits, x, z);
      if (ground < lowest) lowest = ground;
    }
  }
  return lowest;
}

/**
 * Each row's cross-section, four numbers a row: the road's right edge and
 * the unit heading along the road there. Lent, like
 * {@link terrainScratch}.
 */
let crossings = new Float64Array(0);

function rowCrossings(mesh: TerrainMesh): Float64Array {
  const { vertices, rows } = mesh;
  if (crossings.length !== rows * 4) {
    crossings = new Float64Array(rows * 4);
  }
  for (let row = 0; row < rows; row += 1) {
    // Columns 0 and 1 of side 0: the road's right edge and the foot of its
    // verge, which lie on the row's own normal through its centreline point.
    // ⚠️ Not the road's two edges since #1996: a row turned round a turning
    // point (@see retracedGround) has its right side's cross-section and its
    // anchor's left, and only the right is where its triangles are.
    const right = row * COLUMNS * 2 * 3;
    const out = right + 3;
    const rx = vertices[right] as number;
    const rz = vertices[right + 2] as number;
    const nx = (vertices[out] as number) - rx;
    const nz = (vertices[out + 2] as number) - rz;
    const length = Math.sqrt(nx * nx + nz * nz);
    crossings[row * 4] = rx;
    crossings[row * 4 + 1] = rz;
    // The normal is `(−z, x)` of the heading (`terrain.ts`), so the heading
    // is `(z, −x)` of the normal. A collapsed row has none: 0, which puts
    // every point on its cross-section, and the triangles decide.
    crossings[row * 4 + 2] = length > 0 ? nz / length : 0;
    crossings[row * 4 + 3] = length > 0 ? -nx / length : 0;
  }
  return crossings;
}

/**
 * Which pairs of rows have a triangle {@link closeFan} drew, by the pair's
 * first row: 1 if so. Lent, like {@link crossings}.
 *
 * Exported for `landform-passes.test.ts` §"fannedPairs", which holds that it
 * flags a fan and nothing at a turning point (#2205); the product's one
 * caller is {@link standingOnGround}, in this module.
 *
 * ⚠️ **A fan's triangles lie off the cross-sections of their rows** — #2149:
 * its point is not between the cross-sections of every pair it closes on, so
 * asking only the pairs a point lies between never reaches them, and scenery
 * over a fan stood on the ground of another leg, or was dropped. A pair is a
 * fan's when a side's outermost column is one point on a row and its
 * neighbour, which a fold alone never does: it collapses a row's columns onto
 * that row's own end. The pair before a fan's first row and the one after
 * its last are its, too: their quads end on the point.
 *
 * ⚠️ **And only while the side's column 0 is NOT one point too** — #2205. A
 * row turned round a turning point carries its anchor's left side whole
 * (@see retracedGround), and a sunk row is one point, so neighbouring rows
 * of either share every column of a side, the outermost included: on
 * `outAndBackRoute` seven pairs a frame near the turn were flagged, asked of
 * every item and placing none differently. A fan never moves column 0, the
 * road's edge ({@link closeFan} moves from column 3 out), so two rows whose
 * road edges are one point are not a fan's.
 *
 * ⚠️ **And the corridor's last pair, where its last row was laid along
 * another leg's edge** — #4703, {@link joinFarEnd}. Its columns stand up to
 * 90 m past its own cross-section, so for the pair's drawn ground the reader
 * found none: 13 126 m² of it 230 m before `reversalRoute(172)`'s turn.
 * ⚠️ **By {@link TerrainMesh.joined}, which the join sets, and not by where
 * the row's vertices stand.** It was first read off the row, by how far its
 * outermost column stood from the line of its first two with half a metre
 * allowed: two Float32 points 0.6 m apart followed 420 m out, so 20 km from
 * the origin and more, on a road not square to the axes, an ordinary last
 * row was off by more than that from rounding alone. Its pair was flagged on
 * every frame, {@link rowLimits} gives a flagged pair's box no limit, and a
 * reading cost twice as much a point: 160 ns against 82, 30 km out at 33°.
 */
let fannedRows = new Uint8Array(0);

export function fannedPairs(mesh: TerrainMesh): Uint8Array {
  // #4768: whoever asks, the lent table is this mesh's from here on.
  tabled = undefined;
  const { vertices, rows } = mesh;
  if (fannedRows.length !== rows) fannedRows = new Uint8Array(rows);
  fannedRows.fill(0);
  for (let side = 0; side < 2; side += 1) {
    for (let row = 0; row + 1 < rows; row += 1) {
      const a = ((row * 2 + side) * COLUMNS + COLUMNS - 1) * 3;
      const b = a + COLUMNS * 2 * 3;
      if (vertices[a] !== vertices[b] || vertices[a + 2] !== vertices[b + 2]) continue;
      // #2205: a side copied whole, or sunk to a point, is no fan.
      const edge = (row * 2 + side) * COLUMNS * 3;
      const next = edge + COLUMNS * 2 * 3;
      if (vertices[edge] === vertices[next] && vertices[edge + 2] === vertices[next + 2]) continue;
      // Rows `row` and `row + 1` share the point: the pair between them, the
      // one before `row` and the one after `row + 1` are the fan's.
      fannedRows[row] = 1;
      if (row > 0) fannedRows[row - 1] = 1;
      if (row + 2 < rows) fannedRows[row + 1] = 1;
    }
  }
  // #4703: the join says so itself, so no ordinary row is taken for one.
  if (mesh.joined === true && rows > 1) fannedRows[rows - 2] = 1;
  // #4594: and the first pair, where its first row was run on behind.
  if (mesh.ranOn === true) fannedRows[0] = 1;
  return fannedRows;
}

/**
 * How far past a cross-section, in metres, a point still counts as between
 * two rows: **1 cm**, for Float32 vertices a kilometre from the origin. Only
 * which triangles are asked depends on it; the triangles decide. And how near
 * the line the ground ends on a point is still on it (@see groundAtEnd).
 */
const CROSSING_SLACK_METRES = 1e-2;

/**
 * Row pairs one box of {@link blockBounds} holds: **4** — #1688, and #4709,
 * which made it 4 where it was 8. Any number gives the same answer; this one
 * decides how many rows a point is tested against once {@link groundTop} has
 * found the box it lies in, how many steps finding it takes, and how long
 * {@link rowLimits} takes for each ground that is read. Measured over fourteen
 * shapes of road: 8 is a tenth to a fifth slower a point; 2 is within a
 * twentieth of 4 a point, either way, and takes a quarter longer for each
 * ground.
 */
const BLOCK_PAIRS = 4;

/**
 * How far outside a box of {@link blockBounds} an item may lie and its rows
 * still be asked, in metres: **1** — #1688. {@link heightIn} takes a point up
 * to a millionth of a triangle's own size outside it, so a metre is a
 * triangle hundreds of kilometres across, which no corridor draws.
 */
const BLOCK_SLACK_METRES = 1;

/**
 * Three sets of boxes in plan, four numbers a box — the least and most `x`, and
 * the least and most `z`, of every vertex of its rows, both sides, every
 * column, widened by {@link BLOCK_SLACK_METRES}: first one for each run of
 * {@link BLOCK_PAIRS} row pairs, then one for each pair (#4701). Then, since
 * #4749, two for each pair, its right side's and its left's: the box of that
 * side's vertices of the pair's two rows, not widened. Lent, like
 * {@link crossings}.
 *
 * ⚠️ **What lets {@link groundTop} skip a run of pairs, or a pair, without
 * changing its answer** (#1688): an item outside a box is in none of its
 * pairs' triangles, so {@link topOfRowPair} would hand back the height it was
 * given. A box with a coordinate in it that is not a number is not one either,
 * and nothing is outside it: its pairs are asked, and {@link heightIn} leaves
 * out every triangle with such a corner; an infinite coordinate makes the box
 * infinite, and its pairs are asked too.
 * Before the boxes every item was measured against every row of the frame,
 * which under the nightly coverage run was the largest share of every test
 * that draws frames (`people.test.ts`, `simulated-rider-wiring.test.tsx`,
 * `corridor-wiring.test.tsx`), past their 5 s timeout on the slower runners.
 *
 * ⚠️ **What lets {@link topOfRowPair} leave out a side of a pair without
 * changing its answer** (#4749): it tests each quad by the box of the quad's
 * four corners, and that box is inside its side's. A point further than
 * {@link QUAD_SLACK_METRES} outside the side's box is further than that
 * outside every quad's, so every quad of the side would be left out one at a
 * time. A coordinate that is not a number makes the side's box not one, and
 * the side is gone through as before. A point beside a road is on one side of
 * it, so half of a pair's quads are left out by one test: on thirteen made-up
 * roads a reading took a seventh to a third less time a point (108 to 81 ns
 * beside a road running north), and `topOfRowPair`, the scene's largest named
 * cost in the made-up street grid (#4748), went from 7.4 to 9.0 % of its
 * profile to 5.0 to 6.2 %. Making the boxes adds about 1 µs to each reading
 * of a ground, of which a frame made four or five until #4768
 * ({@link groundTables}), and 8.6 kB to a frame's
 * table. Two boxes a side were measured too: a point took 3 to 22 % less
 * again, under 6 % on half of the roads, a reading 1.4 µs more and the table
 * twice as much more, on a machine busy enough that one reading compiled two
 * ways differed by a tenth; with three or four boxes a point took no less
 * than with two.
 *
 * ⚠️ **`Math.min` and `Math.max`, not a branch a coordinate, here and in
 * {@link topOfRowPair}** (#4701): V8's block coverage counts every branch
 * taken, and these loops are most of a frame drawn under it.
 */
let blocks = new Float64Array(0);

/** The row before's box on each side, as {@link blockBounds} goes up the rows: four numbers a side. */
const SIDE_BEFORE = new Float64Array(8);

function blockBounds(mesh: TerrainMesh): Float64Array {
  const { vertices, rows } = mesh;
  const pairs = Math.max(0, rows - 1);
  const count = Math.ceil(pairs / BLOCK_PAIRS);
  if (blocks.length !== (count + pairs * 3) * 4) {
    blocks = new Float64Array((count + pairs * 3) * 4);
  }
  for (let block = 0; block < count; block += 1) {
    blocks[block * 4] = Number.POSITIVE_INFINITY;
    blocks[block * 4 + 1] = Number.NEGATIVE_INFINITY;
    blocks[block * 4 + 2] = Number.POSITIVE_INFINITY;
    blocks[block * 4 + 3] = Number.NEGATIVE_INFINITY;
  }
  const perSide = COLUMNS * 3;
  // The row before's own box, for the pair the two make.
  let lastLeastX = Number.NaN;
  let lastMostX = Number.NaN;
  let lastLeastZ = Number.NaN;
  let lastMostZ = Number.NaN;
  for (let row = 0; row < rows; row += 1) {
    let leastX = Number.POSITIVE_INFINITY;
    let mostX = Number.NEGATIVE_INFINITY;
    let leastZ = Number.POSITIVE_INFINITY;
    let mostZ = Number.NEGATIVE_INFINITY;
    for (let side = 0; side < 2; side += 1) {
      let sideLeastX = Number.POSITIVE_INFINITY;
      let sideMostX = Number.NEGATIVE_INFINITY;
      let sideLeastZ = Number.POSITIVE_INFINITY;
      let sideMostZ = Number.NEGATIVE_INFINITY;
      const from = (row * 2 + side) * perSide;
      for (let at = from; at < from + perSide; at += 3) {
        const x = vertices[at] as number;
        const z = vertices[at + 2] as number;
        sideLeastX = Math.min(sideLeastX, x);
        sideMostX = Math.max(sideMostX, x);
        sideLeastZ = Math.min(sideLeastZ, z);
        sideMostZ = Math.max(sideMostZ, z);
      }
      if (row > 0) {
        // #4749: the pair's box on this side alone, with no slack of its own.
        const box = (count + pairs + (row - 1) * 2 + side) * 4;
        blocks[box] = Math.min(SIDE_BEFORE[side * 4] as number, sideLeastX);
        blocks[box + 1] = Math.max(SIDE_BEFORE[side * 4 + 1] as number, sideMostX);
        blocks[box + 2] = Math.min(SIDE_BEFORE[side * 4 + 2] as number, sideLeastZ);
        blocks[box + 3] = Math.max(SIDE_BEFORE[side * 4 + 3] as number, sideMostZ);
      }
      SIDE_BEFORE[side * 4] = sideLeastX;
      SIDE_BEFORE[side * 4 + 1] = sideMostX;
      SIDE_BEFORE[side * 4 + 2] = sideLeastZ;
      SIDE_BEFORE[side * 4 + 3] = sideMostZ;
      leastX = Math.min(leastX, sideLeastX);
      mostX = Math.max(mostX, sideMostX);
      leastZ = Math.min(leastZ, sideLeastZ);
      mostZ = Math.max(mostZ, sideMostZ);
    }
    leastX -= BLOCK_SLACK_METRES;
    mostX += BLOCK_SLACK_METRES;
    leastZ -= BLOCK_SLACK_METRES;
    mostZ += BLOCK_SLACK_METRES;
    if (row > 0) {
      const pair = (count + row - 1) * 4;
      const block = Math.floor((row - 1) / BLOCK_PAIRS) * 4;
      blocks[pair] = Math.min(lastLeastX, leastX);
      blocks[pair + 1] = Math.max(lastMostX, mostX);
      blocks[pair + 2] = Math.min(lastLeastZ, leastZ);
      blocks[pair + 3] = Math.max(lastMostZ, mostZ);
      blocks[block] = Math.min(blocks[block] as number, blocks[pair]);
      blocks[block + 1] = Math.max(blocks[block + 1] as number, blocks[pair + 1] as number);
      blocks[block + 2] = Math.min(blocks[block + 2] as number, blocks[pair + 2] as number);
      blocks[block + 3] = Math.max(blocks[block + 3] as number, blocks[pair + 3] as number);
    }
    lastLeastX = leastX;
    lastMostX = mostX;
    lastLeastZ = leastZ;
    lastMostZ = mostZ;
  }
  return blocks;
}

/**
 * How much of the ground's own size in plan a limit of {@link rowLimits} is
 * loosened by: **a billionth** — #4709. A limit, and the distance that is held
 * to it, are each worked out in floating point from differences no bigger than
 * the ground's box, so each is right to about 10⁻¹⁵ of that size. This is a
 * million times that, and on a frame's ground a thousandth of a millimetre.
 * `landform-rows.test.ts` has the ground that needs it: rows that head the
 * same way to the last bit, where 78 of 20 000 points on the very edge of a
 * pair were over no ground without it.
 */
const LIMIT_MARGIN_SHARE = 1e-9;

/**
 * How far past a row's cross-section a point may be, along the road, and still
 * lie between two rows of a run of them, in metres, two numbers a run — #4709.
 * Lent, like {@link crossings}.
 *
 * First two for each box of {@link BLOCK_PAIRS} pairs: the least that a point
 * between two of its rows is past its first row, and the most that it is past
 * its last. Then {@link CUT_NUMBERS} for each place {@link groundTop} cuts a
 * run of boxes in two, filed under the box the second half starts with. The
 * first two are the least that a point between two rows of the second half is
 * past that box's first row, and the most that a point between two rows of
 * the first half is. The other eight are the box of the first half's boxes
 * and the box of the second half's ({@link boxOfRun}). {@link groundTop} reads
 * the cuts' alone; the boxes' two are what the cuts' are made from.
 *
 * ⚠️ **What lets {@link groundTop} leave out half of the rows at a step
 * without changing its answer.** A pair of rows is asked for its triangles
 * only where the point is inside the pair's box of {@link blockBounds} and
 * between the two rows' cross-sections, give or take
 * {@link CROSSING_SLACK_METRES}. How far past a row a point is, is a plane
 * over the plan, so how much further it is past one row than past another is
 * a plane too, and its least over a box is at a corner of the box
 * ({@link leastGap}). A point between rows `r` and `r + 1` is not behind `r`
 * by more than the slack, so it is not behind another row `f` by more than
 * the slack less that least over the pair's box. The least of those over a
 * box's pairs is the box's limit: a point further behind the box's first row
 * is between no two of its rows. A cut's limit is made from the boxes' in the
 * same way, since a point between two rows of a box is inside the box and
 * within the box's limit of its first row. The other side is the same with
 * the signs turned.
 *
 * ⚠️ **Two kinds of pair are not as the rest.** A fan's (#2149) is asked
 * wherever the point is, so a run with one has no limit on either side. One
 * with nothing drawn between its rows (#4599) is never asked, and sets none:
 * a sunk row has no cross-section, and no point is ever far from it.
 *
 * ⚠️ **The two boxes are for where neither limit says which half.** A road
 * with square corners has a fan at each, so half its cuts have no limit; and
 * a road that crosses itself has rows on both sides of a cut that a point is
 * between. A half whose box the point is outside is left out, as a box of
 * {@link blockBounds} is: no pair in it would be asked. Without them such a
 * road cost more to read than it did before the halving, by a tenth to two
 * fifths, by going down into both halves of most cuts.
 *
 * ⚠️ **Each box's limit is loosened by {@link LIMIT_MARGIN_SHARE} of the
 * ground's size**, because the planes are worked out in floating point. A
 * cut's limit is made from limits that already are, and has no margin of its
 * own. A ground whose box is not finite has a margin that is not, which takes
 * every limit with it; and a limit that is not a number leaves nothing out, a
 * comparison with it being false.
 *
 * Before this the rows were found by their boxes alone (#1688), and a box is
 * square to the axes: it is narrow along a road that runs north or east, and
 * on any other road it covers most of the frame, so that every row was
 * tested. Measured on the made-up street grid (`footprint-fixtures-testing.ts`
 * §`neighbourhoodFixture`), 4 590 points a frame: finding the rows took
 * 0.26 ms a frame with the road running north, 0.87 ms with the same road
 * turned 20° and 1.44 ms at 45°, which was two fifths of the frame's scene.
 */
let limitsLent = new Float64Array(0);

/** How many numbers of {@link rowLimits} a cut has: its two limits, and the boxes of its two halves. */
const CUT_NUMBERS = 10;

function rowLimits(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
): Float64Array {
  const { undrawn } = mesh;
  const pairs = Math.max(0, mesh.rows - 1);
  const count = Math.ceil(pairs / BLOCK_PAIRS);
  if (limitsLent.length !== count * (2 + CUT_NUMBERS)) {
    limitsLent = new Float64Array(count * (2 + CUT_NUMBERS));
  }
  let leastX = Number.POSITIVE_INFINITY;
  let mostX = Number.NEGATIVE_INFINITY;
  let leastZ = Number.POSITIVE_INFINITY;
  let mostZ = Number.NEGATIVE_INFINITY;
  for (let block = 0; block < count; block += 1) {
    leastX = Math.min(leastX, bounds[block * 4] as number);
    mostX = Math.max(mostX, bounds[block * 4 + 1] as number);
    leastZ = Math.min(leastZ, bounds[block * 4 + 2] as number);
    mostZ = Math.max(mostZ, bounds[block * 4 + 3] as number);
  }
  const margin = LIMIT_MARGIN_SHARE * (mostX - leastX + (mostZ - leastZ));
  for (let block = 0; block < count; block += 1) {
    const first = block * BLOCK_PAIRS;
    const last = Math.min(pairs, first + BLOCK_PAIRS);
    let least = Number.POSITIVE_INFINITY;
    let most = Number.NEGATIVE_INFINITY;
    for (let row = first; row < last; row += 1) {
      if (undrawn?.[row] === LEFT_OUT) continue;
      const box = (count + row) * 4;
      const fan = fanned[row] === 1;
      least = Math.min(
        least,
        fan ? Number.NEGATIVE_INFINITY : leastGap(across, first, row, bounds, box),
      );
      most = Math.max(
        most,
        fan ? Number.POSITIVE_INFINITY : -leastGap(across, row + 1, last, bounds, box),
      );
    }
    limitsLent[block * 2] = least - CROSSING_SLACK_METRES - margin;
    limitsLent[block * 2 + 1] = most + CROSSING_SLACK_METRES + margin;
  }
  cutLimits(across, bounds, 0, count);
  return limitsLent;
}

/**
 * {@link rowLimits}' two numbers for the cut of the boxes from `from` up to
 * `to` into two halves, and for every cut inside each half: the cuts
 * {@link groundTop} makes, which halves the same way.
 */
function cutLimits(across: Float64Array, bounds: Float64Array, from: number, to: number): void {
  if (to - from < 2) return;
  const middle = (from + to) >> 1;
  const row = middle * BLOCK_PAIRS;
  let least = Number.POSITIVE_INFINITY;
  for (let block = middle; block < to; block += 1) {
    least = Math.min(
      least,
      (limitsLent[block * 2] as number) +
        leastGap(across, row, block * BLOCK_PAIRS, bounds, block * 4),
    );
  }
  let most = Number.NEGATIVE_INFINITY;
  for (let block = from; block < middle; block += 1) {
    // Never past the ground's last pair: its short last box is in no earlier half.
    const last = (block + 1) * BLOCK_PAIRS;
    most = Math.max(
      most,
      (limitsLent[block * 2 + 1] as number) - leastGap(across, last, row, bounds, block * 4),
    );
  }
  const cut = (limitsLent.length / (2 + CUT_NUMBERS)) * 2 + middle * CUT_NUMBERS;
  limitsLent[cut] = least;
  limitsLent[cut + 1] = most;
  boxOfRun(bounds, from, middle, cut + 2);
  boxOfRun(bounds, middle, to, cut + 6);
  cutLimits(across, bounds, from, middle);
  cutLimits(across, bounds, middle, to);
}

/**
 * Writes the box of the boxes from `from` up to `to` into {@link rowLimits}'
 * numbers at `at`: the least and most `x`, then the least and most `z`. A
 * coordinate that is not a number in any of them is not one in this, so that
 * nothing is outside it, as nothing is outside that box.
 */
function boxOfRun(bounds: Float64Array, from: number, to: number, at: number): void {
  let leastX = Number.POSITIVE_INFINITY;
  let mostX = Number.NEGATIVE_INFINITY;
  let leastZ = Number.POSITIVE_INFINITY;
  let mostZ = Number.NEGATIVE_INFINITY;
  for (let block = from; block < to; block += 1) {
    leastX = Math.min(leastX, bounds[block * 4] as number);
    mostX = Math.max(mostX, bounds[block * 4 + 1] as number);
    leastZ = Math.min(leastZ, bounds[block * 4 + 2] as number);
    mostZ = Math.max(mostZ, bounds[block * 4 + 3] as number);
  }
  limitsLent[at] = leastX;
  limitsLent[at + 1] = mostX;
  limitsLent[at + 2] = leastZ;
  limitsLent[at + 3] = mostZ;
}

/**
 * The least, over the box at `box` of `bounds`, of how much further past row
 * `a`'s cross-section a point is than past row `b`'s — #4709. Both are planes
 * over the plan, so their difference is one, and it is least at the corner its
 * slope each way points away from.
 */
function leastGap(
  across: Float64Array,
  a: number,
  b: number,
  bounds: Float64Array,
  box: number,
): number {
  const x =
    (across[a * 4 + 2] as number) >= (across[b * 4 + 2] as number)
      ? (bounds[box] as number)
      : (bounds[box + 1] as number);
  const z =
    (across[a * 4 + 3] as number) >= (across[b * 4 + 3] as number)
      ? (bounds[box + 2] as number)
      : (bounds[box + 3] as number);
  return (
    (x - (across[a * 4] as number)) * (across[a * 4 + 2] as number) +
    (z - (across[a * 4 + 1] as number)) * (across[a * 4 + 3] as number) -
    ((x - (across[b * 4] as number)) * (across[b * 4 + 2] as number) +
      (z - (across[b * 4 + 1] as number)) * (across[b * 4 + 3] as number))
  );
}

/**
 * The runs of boxes {@link groundTop} has still to look in, the first box of
 * each and one past its last. A run is cut in half at each step, so there are
 * never more waiting than a ground has halvings: 32 is a ground of four
 * thousand million boxes.
 */
const WAITING_RUNS = new Int32Array(64);

/**
 * How far outside the box of a quad's four corners a point may lie and its two
 * triangles still be asked, in metres: **0.01** — #4701. {@link heightIn}
 * takes a point up to a millionth of a triangle's size outside it, and no
 * triangle a corridor draws is a kilometre across: two millimetres at most.
 */
const QUAD_SLACK_METRES = 1e-2;

/**
 * The highest ground triangle's height over a point in plan, or `NaN` where there is none.
 *
 * ⚠️ **The rows a point lies between are looked for by halving, not by going
 * through them** — #4709. The boxes of {@link BLOCK_PAIRS} pairs are cut in
 * two, and a half is left out where {@link rowLimits} says the point is too far
 * behind the cut's row to be between two rows after it, or too far past it to
 * be between two before it. Where it says neither, a half is left out if the
 * point is outside the box of its boxes, and otherwise both are looked in, the
 * earlier first, so the pairs are still asked in their order: on a bend, at a
 * fan, where two passes of the route lie on each other. A box that is reached
 * is tested as every box was before, and so is each of its rows. A ground of
 * one row or none has no box: the one that is then looked in has no pair, and
 * nothing is asked.
 *
 * `ceiling` leaves out every triangle higher than it over the point — #4882.
 * @see ownGround
 */
function groundTop(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  x: number,
  z: number,
  within = false,
  ceiling = Number.POSITIVE_INFINITY,
): number {
  let top = Number.NaN;
  const { undrawn } = mesh;
  const pairs = mesh.rows - 1;
  const blockCount = Math.ceil(pairs / BLOCK_PAIRS);
  WAITING_RUNS[0] = 0;
  WAITING_RUNS[1] = blockCount;
  let waiting = 1;
  let endBox = false;
  while (waiting > 0) {
    waiting -= 1;
    let from = WAITING_RUNS[waiting * 2] as number;
    let to = WAITING_RUNS[waiting * 2 + 1] as number;
    while (to - from > 1) {
      const middle = (from + to) >> 1;
      const row = middle * BLOCK_PAIRS * 4;
      // How far past a row's cross-section the point is along the road,
      // written out rather than a function called for each row (#1688).
      const past =
        (x - (across[row] as number)) * (across[row + 2] as number) +
        (z - (across[row + 1] as number)) * (across[row + 3] as number);
      const cut = blockCount * 2 + middle * CUT_NUMBERS;
      if (past < (limits[cut] as number)) {
        to = middle;
      } else if (past > (limits[cut + 1] as number)) {
        from = middle;
      } else if (
        Math.max(
          (limits[cut + 6] as number) - x,
          x - (limits[cut + 7] as number),
          (limits[cut + 8] as number) - z,
          z - (limits[cut + 9] as number),
        ) > 0
      ) {
        // No limit says which half, and the point is outside the later one's box.
        to = middle;
      } else if (
        Math.max(
          (limits[cut + 2] as number) - x,
          x - (limits[cut + 3] as number),
          (limits[cut + 4] as number) - z,
          z - (limits[cut + 5] as number),
        ) > 0
      ) {
        from = middle;
      } else {
        WAITING_RUNS[waiting * 2] = middle;
        WAITING_RUNS[waiting * 2 + 1] = to;
        waiting += 1;
        to = middle;
      }
    }
    endBox ||= from === 0 || to === blockCount;
    const first = from * BLOCK_PAIRS;
    const box = from * 4;
    const outside = Math.max(
      (bounds[box] as number) - x,
      x - (bounds[box + 1] as number),
      (bounds[box + 2] as number) - z,
      z - (bounds[box + 3] as number),
    );
    if (outside > 0) continue;
    const last = Math.min(pairs, first + BLOCK_PAIRS);
    let behind =
      (x - (across[first * 4] as number)) * (across[first * 4 + 2] as number) +
      (z - (across[first * 4 + 1] as number)) * (across[first * 4 + 3] as number);
    for (let row = first; row < last; row += 1) {
      const next = (row + 1) * 4;
      const ahead =
        (x - (across[next] as number)) * (across[next + 2] as number) +
        (z - (across[next + 1] as number)) * (across[next + 3] as number);
      // #4599: a pair with nothing drawn between its rows is no ground.
      if (
        undrawn?.[row] !== LEFT_OUT &&
        ((behind >= -CROSSING_SLACK_METRES && ahead <= CROSSING_SLACK_METRES) || fanned[row] === 1)
      ) {
        const pair = (blockCount + row) * 4;
        const beyond = Math.max(
          (bounds[pair] as number) - x,
          x - (bounds[pair + 1] as number),
          (bounds[pair + 2] as number) - z,
          z - (bounds[pair + 3] as number),
        );
        if (!(beyond > 0)) {
          top = topOfRowPair(
            mesh.vertices,
            bounds,
            (blockCount + pairs + row * 2) * 4,
            row,
            x,
            z,
            top,
            ceiling,
          );
        }
      }
      behind = ahead;
    }
  }
  // #4863: `within` is a point the ground's edge asked about, asked once. A
  // point on the ground's end has looked in that end's box, which is wider than
  // its rows, so one over ground that looked in neither pays for no plane.
  if (within || (!endBox && !Number.isNaN(top))) return top;
  return groundAtEnd(mesh, across, fanned, bounds, limits, x, z, top, ceiling);
}

/**
 * How far the ground's own edge must be above what is already over a point to
 * be another stretch's ground and not the same one read 2 cm further on, in
 * metres: **0.03** (@see groundAtEnd). A valley's side reaches 0.021 in the
 * tests; under this an item can change height by as much, which is not seen.
 */
const END_SHEET_METRES = 0.03;

/**
 * `top`, or the height of the ground's own edge where the point is within
 * {@link CROSSING_SLACK_METRES} of the line the first row or the last lies on
 * and nothing covers it, or only ground more than {@link END_SHEET_METRES}
 * lower. The edge's height is the ground's twice the slack in along the road —
 * #4863.
 *
 * ⚠️ **A triangle over the point is not enough to stop at**: where the road
 * comes back by its own start, that may be the other stretch's ground, metres
 * below, and the edge has missed. A hedge there stood at the one height and the
 * other every other metre.
 *
 * ⚠️ **A field's fence stands exactly on that line.** `settlements.ts` runs one
 * out from where a point-to-point route starts, square to the road, and the
 * ground starts on the same cross-section. The rows go with the rider, so the
 * first triangle there is another one every frame, and Float32 puts its edge a
 * few micrometres to one side of the fence or the other: beside the start of a
 * winding road every piece of it was there and gone every other metre, until
 * the corridor let the start go. {@link heightIn}'s own slack is a share of its
 * triangle, a micrometre or two of one that may be next to no length at all.
 */
function groundAtEnd(
  mesh: TerrainMesh,
  across: Float64Array,
  fanned: Uint8Array,
  bounds: Float64Array,
  limits: Float64Array,
  x: number,
  z: number,
  top: number,
  ceiling: number,
): number {
  const last = (mesh.rows - 1) * 4;
  let highest = top;
  for (let end = 0; end < 2; end += 1) {
    const at = end === 0 ? 0 : last;
    const headingX = across[at + 2] as number;
    const headingZ = across[at + 3] as number;
    const past =
      (x - (across[at] as number)) * headingX + (z - (across[at + 1] as number)) * headingZ;
    if (!(Math.abs(past) <= CROSSING_SLACK_METRES)) continue;
    const inward = (end === 0 ? 2 : -2) * CROSSING_SLACK_METRES;
    const inX = x + headingX * inward;
    const inZ = z + headingZ * inward;
    const edge = groundTop(mesh, across, fanned, bounds, limits, inX, inZ, true, ceiling);
    if (Number.isNaN(highest) || edge - highest > END_SHEET_METRES) highest = edge;
  }
  return highest;
}

/**
 * The higher of `top` and every ground triangle's height over a point between
 * `row` and the next, either side. `NaN` stays `NaN` only where none is under it.
 * `sides` is where the pair's two side boxes are in `bounds`
 * ({@link blockBounds}): a side whose box the point is outside is left out
 * whole (#4749).
 */
function topOfRowPair(
  vertices: Float32Array,
  bounds: Float64Array,
  sides: number,
  row: number,
  x: number,
  z: number,
  top: number,
  ceiling: number,
): number {
  const perRow = COLUMNS * 2;
  let highest = top;
  for (let side = 0; side < 2; side += 1) {
    const box = sides + side * 4;
    const beside = Math.max(
      (bounds[box] as number) - x,
      x - (bounds[box + 1] as number),
      (bounds[box + 2] as number) - z,
      z - (bounds[box + 3] as number),
    );
    if (beside > QUAD_SLACK_METRES) continue;
    const first = row * perRow + side * COLUMNS;
    // The box of the two rows' vertices at the band's inner column.
    let innerLeastX = Math.min(
      vertices[first * 3] as number,
      vertices[(first + perRow) * 3] as number,
    );
    let innerMostX = Math.max(
      vertices[first * 3] as number,
      vertices[(first + perRow) * 3] as number,
    );
    let innerLeastZ = Math.min(
      vertices[first * 3 + 2] as number,
      vertices[(first + perRow) * 3 + 2] as number,
    );
    let innerMostZ = Math.max(
      vertices[first * 3 + 2] as number,
      vertices[(first + perRow) * 3 + 2] as number,
    );
    for (let band = 0; band < TERRAIN_BANDS; band += 1) {
      const a = first + band;
      const b = a + 1;
      const c = a + perRow;
      const d = c + 1;
      const bx = vertices[b * 3] as number;
      const bz = vertices[b * 3 + 2] as number;
      const dx = vertices[d * 3] as number;
      const dz = vertices[d * 3 + 2] as number;
      const leastX = Math.min(bx, dx);
      const mostX = Math.max(bx, dx);
      const leastZ = Math.min(bz, dz);
      const mostZ = Math.max(bz, dz);
      const outside = Math.max(
        Math.min(innerLeastX, leastX) - x,
        x - Math.max(innerMostX, mostX),
        Math.min(innerLeastZ, leastZ) - z,
        z - Math.max(innerMostZ, mostZ),
      );
      innerLeastX = leastX;
      innerMostX = mostX;
      innerLeastZ = leastZ;
      innerMostZ = mostZ;
      if (outside > QUAD_SLACK_METRES) continue;
      // {@link terrainIndices}' two triangles of the quad, whichever way wound.
      highest = heightIn(vertices, a, b, c, x, z, highest, ceiling);
      highest = heightIn(vertices, b, d, c, x, z, highest, ceiling);
    }
  }
  return highest;
}

/**
 * The higher of `top` and a triangle's height over a point, if the point lies
 * in it in plan, edges included; `top` if it does not, or if that height is
 * over `ceiling`.
 */
function heightIn(
  vertices: Float32Array,
  a: number,
  b: number,
  c: number,
  x: number,
  z: number,
  top: number,
  ceiling: number,
): number {
  const ax = vertices[a * 3] as number;
  const az = vertices[a * 3 + 2] as number;
  const bx = vertices[b * 3] as number;
  const bz = vertices[b * 3 + 2] as number;
  const cx = vertices[c * 3] as number;
  const cz = vertices[c * 3 + 2] as number;
  const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  // A folded row's outer columns are one point: a triangle with no area
  // covers nothing.
  if (!(Math.abs(area) > 1e-9)) return top;
  const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
  const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
  const w = 1 - u - v;
  if (u < -1e-6 || v < -1e-6 || w < -1e-6) return top;
  const height =
    u * (vertices[a * 3 + 1] as number) +
    v * (vertices[b * 3 + 1] as number) +
    w * (vertices[c * 3 + 1] as number);
  return height <= ceiling && !(height <= top) ? height : top;
}

/**
 * The distant hills, for a route.
 *
 * Seeded and stateless like the rest of this file, and lifted by the route's
 * own elevation range so that a mountain route's horizon is a mountain one.
 *
 * ⚠️ **On an open-world view, by the ride's range, not the view's** — #3065.
 * A view's range moves as road is added ahead and dropped behind, and the
 * hills, standing on its middle, rose or sank at a view change. Their middle
 * is the ride's (`scenery-anchor.ts` §`SceneryAnchor.band`). Their foot and
 * the skirt's base are still the view's, under the ground in view.
 */
export function horizonRelief(
  drawn: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  camera: { readonly x: number; readonly z: number },
): HorizonRelief {
  // #3336: a route drawn past its end stands its horizon on the route's range.
  const profile = routeOf(drawn);
  const stride = Math.max(1, Math.ceil(profile.elevations.length / HORIZON_SAMPLE_LIMIT));
  let lowest = Number.POSITIVE_INFINITY;
  let highest = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < profile.elevations.length; index += stride) {
    const each = profile.elevations[index] as number;
    lowest = Math.min(lowest, each);
    highest = Math.max(highest, each);
  }
  const band = sceneryAnchor(profile)?.band;
  const low = lowest - origin.elevation;
  const middle =
    (band === undefined ? (lowest + highest) / 2 : (band.lowest + band.highest) / 2) -
    origin.elevation;
  const [rise, most] = HORIZON_RISE_METRES;
  const tops = new Float32Array(HORIZON_SEGMENTS);
  // Eight coarse hills round the ring, smoothed, with a little of each
  // segment's own on top — the same two-scale shape the relief field has.
  const HILLS = 8;
  for (let segment = 0; segment < HORIZON_SEGMENTS; segment += 1) {
    const at = (segment / HORIZON_SEGMENTS) * HILLS;
    const hill = Math.floor(at);
    const ramp = smoothstep01(at - hill);
    const from = uniformFrom(slotHash(seed, hill % HILLS, RELIEF_KEY + 8), 0);
    const to = uniformFrom(slotHash(seed, (hill + 1) % HILLS, RELIEF_KEY + 8), 0);
    const coarse = from + (to - from) * ramp;
    const fine = uniformFrom(slotHash(seed, segment, RELIEF_KEY + 9), 0);
    tops[segment] = middle + rise + (most - rise) * (0.8 * coarse + 0.2 * fine);
  }
  return {
    tops,
    foot: low - 20,
    middle,
    base: low - 1_000,
    sea: horizonSea(land, camera.x, camera.z),
    seaLevel: low - LAKE_BELOW_ROAD_METRES,
    land: hillsLand(land, camera.x, camera.z, HORIZON_SEGMENTS),
  };
}

/**
 * #4065: how much of each segment's direction past the ground is the map's
 * open water — the share of the points from the ground's last column (420 m)
 * out to the ring ({@link HORIZON_RADIUS_METRES}), every
 * {@link HORIZON_SEA_STEP_METRES} along the segment's line from the camera,
 * where the mask says `water` and not wetland. The 420 m is measured from the
 * camera, where the ground's is from the road: along the road the ground
 * reaches further, and hides the ring there whatever this answers.
 *
 * ⚠️ **Until #4065 every segment was a hill**, 30 to 150 m over the middle of
 * the route, and the map's sea ended at the ground's last column against a
 * hazed hillside. Measured on 2026-12-10 from the owner's coastal route's
 * kept corridor (the place is not named): 9 km in, the map's open water runs
 * out to the edge of what was read in about 20 of the 48 directions, where
 * the minimap draws open sea; the world drew a ridge there.
 *
 * ## Past the end of what the map read
 *
 * A route's tiles end, often 300 to 600 m out, and past them the mask holds
 * nothing. A point there takes what the line held just before it: land is
 * land, and open water runs on **by how long a stretch of it the line held**,
 * whole at {@link HORIZON_SEA_RUN_ON_METRES} and in proportion under it. A
 * line with nothing held on it is land, so a ride with no mask has the hills
 * it always had.
 *
 * ⚠️ **Until PR #4206's review the whole tail took the ONE point before it.**
 * A river or a pond that was the last thing the tiles held on a line sank its
 * hill whole, and stood it up whole again as one 20 m point slid off the
 * bank: the pop the share is there to prevent.
 *
 * ⚠️ **`unknown` is not always "nothing read"**: an open-world ride's mask
 * (`open-world/water-mask.ts`) answers `unknown` for all LAND, and `covered`
 * only within its buffer of the water. So a point is held, and land, where
 * the class is known and not open water **or** the mask says `covered`. Read
 * as "nothing read", the far bank of every river and pond an open-world ride
 * passed ran that water on to the ring, and the hills over the land beyond it
 * went. That buffer reaches 200 m past the tiles too, so an open-world ride's
 * sea is the water its tiles hold and does not run on past them.
 *
 * ## Read once a cell
 *
 * The lines are walked from the camera's place rounded to
 * {@link HORIZON_SEA_PLACE_METRES}, and the answer is kept against the mask
 * for as long as the camera stays there: 2 640 points and up to three reads
 * of the mask each, about once in thirty frames at 30 km/h rather than on
 * every one. A fresh array each time it is worked out, never written again,
 * so a frame that holds one keeps what it was handed.
 *
 * A share, not a yes or no, so a hill sinks by steps of 1/35 as the camera
 * moves rather than standing up whole between two frames; the run-on adds
 * steps of {@link HORIZON_SEA_STEP_METRES} in {@link HORIZON_SEA_RUN_ON_METRES}.
 */
export function horizonSea(land: LandClassMask, x: number, z: number): Float32Array {
  if (land.bytes === 0) return NO_HORIZON_SEA;
  const placeX = Math.round(x / HORIZON_SEA_PLACE_METRES) * HORIZON_SEA_PLACE_METRES;
  const placeZ = Math.round(z / HORIZON_SEA_PLACE_METRES) * HORIZON_SEA_PLACE_METRES;
  const kept = horizonSeas.get(land);
  if (kept?.x === placeX && kept.z === placeZ) return kept.sea;
  const sea = new Float32Array(HORIZON_SEGMENTS);
  const edge = TERRAIN_COLUMN_OFFSETS[COLUMNS - 1] as number;
  for (let segment = 0; segment < HORIZON_SEGMENTS; segment += 1) {
    // The renderer's own bearing for this segment (`three-renderer.ts` §`HorizonRing`).
    const angle = (segment / HORIZON_SEGMENTS) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    let open = 0;
    let counted = 0;
    /** The unbroken open water the line held up to its last held point, in metres. */
    let run = 0;
    for (
      let reach = HORIZON_SEA_STEP_METRES;
      reach <= HORIZON_RADIUS_METRES;
      reach += HORIZON_SEA_STEP_METRES
    ) {
      const px = placeX + dx * reach;
      const pz = placeZ + dz * reach;
      const kind = land.classAt(px, pz);
      let share: number;
      if (kind === 'water' && !land.wetlandAt(px, pz)) {
        run += HORIZON_SEA_STEP_METRES;
        share = 1;
      } else if (kind !== 'unknown' || land.covered(px, pz)) {
        run = 0;
        share = 0;
      } else {
        share = Math.min(1, run / HORIZON_SEA_RUN_ON_METRES);
      }
      if (reach < edge) continue;
      counted += 1;
      open += share;
    }
    sea[segment] = counted === 0 ? 0 : open / counted;
  }
  horizonSeas.set(land, { x: placeX, z: placeZ, sea });
  return sea;
}

/** {@link horizonSea} with no mask: every segment land. Never written. */
const NO_HORIZON_SEA = new Float32Array(HORIZON_SEGMENTS);

/** {@link horizonSea}'s last answer for each mask, and the place it was worked out at. */
const horizonSeas = new WeakMap<
  LandClassMask,
  { readonly x: number; readonly z: number; readonly sea: Float32Array }
>();

/**
 * #4065: the height a segment's crest is drawn at, in local metres — its hill
 * ({@link HorizonRelief.tops}) moved by `lift` (`realistic-light.ts`
 * §`ridgeLift`), lowered toward {@link HorizonRelief.seaLevel} by its
 * {@link HorizonRelief.sea} share, and never under `floor`, the realistic
 * world's crest floor (`realistic-light.ts` §`skylineCrestFloor`), so the
 * photograph's own field is never drawn over the sea. `three-renderer.ts`
 * §`HorizonRing.update` draws with it and the browser gate's probe aims with
 * it, so the two cannot disagree about where a crest is.
 */
export function horizonTop(
  relief: HorizonRelief,
  segment: number,
  lift: number,
  floor: number,
): number {
  const index = segment % HORIZON_SEGMENTS;
  const hill = (relief.tops[index] as number) + lift;
  const sea = relief.sea[index] as number;
  if (!(sea > 0)) return hill;
  return hill + (Math.max(relief.seaLevel, floor) - hill) * sea;
}

/** Relief fields that contribute nothing — for the clear band, where there is none. */
const NO_RELIEF: ReliefFields = { near: 0, far: 0, mottle: 0, tilt: 0 };

/**
 * The band {@link slotHash} hashes an open-world view's relief nodes under —
 * #3094: past {@link RELIEF_KEY}'s own layers and the horizon's.
 */
const PLACE_KEY = RELIEF_KEY + 16;

/** How many fields a place node holds: the near and far relief, and the mottle. */
const PLACE_LAYERS = 3;

/** The most place nodes {@link placeNode} keeps: a view reads some thirty. */
const PLACE_NODE_LIMIT = 4_096;

/** The place nodes read, by column and row, for {@link placeNodesSeed}. */
const placeNodes = new Map<number, Float64Array>();
let placeNodesSeed = Number.NaN;

/** One node of the place lattice: its three fields, each in [0, 1). */
function placeNode(seed: number, column: number, row: number): Float64Array {
  if (seed !== placeNodesSeed) {
    placeNodes.clear();
    placeNodesSeed = seed;
  }
  const key = column * 100_003 + row;
  let node = placeNodes.get(key);
  if (node === undefined) {
    if (placeNodes.size >= PLACE_NODE_LIMIT) placeNodes.clear();
    node = new Float64Array(PLACE_LAYERS);
    const base = slotHash(seed, column, PLACE_KEY);
    for (let layer = 0; layer < PLACE_LAYERS; layer += 1) {
      node[layer] = uniformFrom(slotHash(base, row, PLACE_KEY + 1 + layer), 0);
    }
    placeNodes.set(key, node);
  }
  return node;
}

/** Where {@link atPlace} reads a place, in the ride's frame. */
const PLACE_AT = { x: 0, z: 0 };

/** How far from a street {@link atPlace}'s place is measured. @see levelledAt */
let placeLevelled = 0;

/**
 * The relief fields at `(x, z)` of an anchored view drawn about `origin`, and,
 * into {@link placeLevelled}, how far from a street they are measured — #3094.
 * The place is read in the ride's frame ({@link SceneryAnchor.frame}): every
 * open-world view of a session is drawn in that frame already, and a view
 * drawn about its own first point is read there too, so a place is the same
 * place on every view.
 */
function atPlace(
  anchor: SceneryAnchor,
  origin: CorridorOrigin,
  seed: number,
  x: number,
  z: number,
  lateral: number,
): ReliefFields {
  const frame = anchor.frame;
  if (
    frame === undefined ||
    (frame.latitude === origin.latitude && frame.longitude === origin.longitude)
  ) {
    PLACE_AT.x = x;
    PLACE_AT.z = z;
  } else {
    reframedGround(origin, frame, x, z, PLACE_AT);
  }
  placeLevelled =
    lateral <= RELIEF_CLEAR_METRES ? lateral : levelledAt(anchor, PLACE_AT.x, PLACE_AT.z, lateral);
  return placeFields(seed, PLACE_AT.x, PLACE_AT.z);
}

/** The cell {@link placeFields} last read, and its four nodes. */
const PLACE_CELL: {
  seed: number;
  column: number;
  row: number;
  a: Float64Array;
  b: Float64Array;
  c: Float64Array;
  d: Float64Array;
} = {
  seed: Number.NaN,
  column: Number.NaN,
  row: Number.NaN,
  a: new Float64Array(PLACE_LAYERS),
  b: new Float64Array(PLACE_LAYERS),
  c: new Float64Array(PLACE_LAYERS),
  d: new Float64Array(PLACE_LAYERS),
};

/** What {@link placeFields} writes and hands back: read before the next call. */
const PLACE_FIELDS = { near: 0, far: 0, mottle: 0, tilt: 0 };

/**
 * The relief fields at a place `(x, z)` in an open-world ride's frame — #3094.
 *
 * ⚠️ **The place's, not the road's.** A route's fields are keyed on how far
 * along the road a point is beside and on which side ({@link reliefFields}),
 * and an open-world view's road is the street the route takes: a junction
 * choice made another street the road past the junction, and every hill along
 * every way out was redrawn on the frame of the press (35–49 % of the ground
 * from 110 m to 300 m moved, by up to 32 m). So an open-world view's fields
 * are a smooth lattice over the ride's own frame, nodes
 * {@link RELIEF_SPAN_METRES} apart east and north, hashed from the ride's seed
 * — the same hills whichever street a frame is built along. No cross-slope:
 * that is the road's gradient's, and the open world's streets are flat until
 * #2899.
 */
function placeFields(seed: number, x: number, z: number): ReliefFields {
  const u = x / RELIEF_SPAN_METRES;
  const v = z / RELIEF_SPAN_METRES;
  const column = Math.floor(u);
  const row = Math.floor(v);
  const s = smoothstep01(u - column);
  const t = smoothstep01(v - row);
  // The cell's four nodes, kept from the last place read: a cross-section's
  // columns fall in two or three cells, so most reads are the last one's.
  const cell = PLACE_CELL;
  if (cell.seed !== seed || cell.column !== column || cell.row !== row) {
    cell.seed = seed;
    cell.column = column;
    cell.row = row;
    cell.a = placeNode(seed, column, row);
    cell.b = placeNode(seed, column + 1, row);
    cell.c = placeNode(seed, column, row + 1);
    cell.d = placeNode(seed, column + 1, row + 1);
  }
  const { a, b, c, d } = cell;
  const field = (layer: number): number => {
    const south = (a[layer] as number) + ((b[layer] as number) - (a[layer] as number)) * s;
    const north = (c[layer] as number) + ((d[layer] as number) - (c[layer] as number)) * s;
    return (south + (north - south) * t) * 2 - 1;
  };
  PLACE_FIELDS.near = field(0);
  PLACE_FIELDS.far = field(1);
  PLACE_FIELDS.mottle = field(2);
  return PLACE_FIELDS;
}

/**
 * How far from a street the relief at `(x, z)` is measured, on an open-world
 * view — #3094: `lateral`, from this view's road, or from the nearest street
 * the ride holds where that is nearer (`street-levels.ts`). So the ground is
 * levelled beside every street drawn, the road's and the side streets' alike,
 * and a choice that swaps which of them is the road levels none of it afresh.
 */
function levelledAt(anchor: SceneryAnchor, x: number, z: number, lateral: number): number {
  const levels = anchor.levels;
  return levels === undefined ? lateral : Math.min(lateral, levels.distance(x, z));
}

/** The relief fields beside one point of the route, on one side. */
interface ReliefFields {
  /** The field near the road, in [−1, 1]. */
  readonly near: number;
  /** The field far from it, in [−1, 1]. */
  readonly far: number;
  /** The ground's own colour variation here, in [−1, 1]. */
  readonly mottle: number;
  /**
   * The cross-slope here, rise per metre out, signed: up on one side and down
   * on the other. @see CROSS_SLOPE_PER_GRADE
   */
  readonly tilt: number;
}

/** How many relief layers {@link reliefFields} reads a node's hash under. */
const RELIEF_LAYERS = 7;

/**
 * The last two relief nodes' hashes — #569. A relief node is
 * {@link RELIEF_SPAN_METRES} of road, so the 135 rows of a corridor since #543
 * fall on three or four of them, and every row used to hash its two nodes
 * afresh: up to twelve hashes a row and side. A value here is the same pure
 * function of the seed, the node and the layer it always was; only the
 * repetition is gone.
 */
const reliefNodes = [0, 1].map(() => ({
  seed: Number.NaN,
  node: Number.NaN,
  values: new Float64Array(RELIEF_LAYERS),
}));
let reliefNodeVictim = 0;

function reliefNodeValue(seed: number, node: number, layer: number): number {
  for (let slot = 0; slot < reliefNodes.length; slot += 1) {
    const entry = reliefNodes[slot] as (typeof reliefNodes)[number];
    if (entry.seed === seed && entry.node === node) {
      // The other slot is the one to evict next, so a row's two nodes never
      // push each other out.
      reliefNodeVictim = 1 - slot;
      return entry.values[layer] as number;
    }
  }
  const slot = reliefNodeVictim;
  const entry = reliefNodes[slot] as (typeof reliefNodes)[number];
  entry.seed = seed;
  entry.node = node;
  for (let each = 0; each < RELIEF_LAYERS; each += 1) {
    entry.values[each] = uniformFrom(slotHash(seed, node, RELIEF_KEY + each), 0);
  }
  reliefNodeVictim = 1 - slot;
  return entry.values[layer] as number;
}

/**
 * The relief fields beside one point of the route, on one side — read, since
 * #1996, where the route rides a stretch of road AGAIN, at the place it first
 * rode it. @see retraceOf
 *
 * ⚠️ **One height field for one road, however often it is ridden.** The
 * fields are keyed on the route distance, so the two passes of an
 * out-and-back invented two landscapes in one place, and which one a frame
 * drew changed with the pass the rider was on: at the turning point every hill
 * in view would have become a valley. A later pass reads its earlier pass's
 * fields at the same place, its sides swapped where it runs the other way,
 * so either pass's ground is the same ground. Blended in over
 * {@link RETRACE_BLEND_METRES} where a later pass joins or leaves the road
 * rather than turns back along it, so no stretch of ground steps there.
 */
function reliefFields(
  profile: RouteProfile,
  seed: number,
  wrapped: number,
  side: number,
  reading: 'everything' | 'height-near-the-road' = 'everything',
): ReliefFields {
  const retrace = retraceOf(profile);
  if (retrace === undefined) return ownReliefFields(profile, seed, wrapped, side, reading);
  const segments = retrace.slope.length;
  const at = wrapped / profile.resolution;
  const segment = Math.min(segments - 1, Math.max(0, Math.floor(at)));
  const slope = retrace.slope[segment] as number;
  if (slope === 0 || wrapped < (retrace.from[segment] as number)) {
    return ownReliefFields(profile, seed, wrapped, side, reading);
  }
  const share = Math.min(1, Math.max(0, at - segment));
  const from = retrace.weight[segment] as number;
  const weight = from + ((retrace.weight[segment + 1] as number) - from) * share;
  const first = Math.min(
    profile.totalDistance,
    Math.max(0, (retrace.offset[segment] as number) + slope * wrapped),
  );
  const theirs = ownReliefFields(
    profile,
    seed,
    first,
    retrace.mirrored[segment] === 1 ? 1 - side : side,
    reading,
  );
  if (weight >= 1) return theirs;
  const mine = ownReliefFields(profile, seed, wrapped, side, reading);
  return {
    near: mine.near + (theirs.near - mine.near) * weight,
    far: mine.far + (theirs.far - mine.far) * weight,
    mottle: mine.mottle + (theirs.mottle - mine.mottle) * weight,
    tilt: mine.tilt + (theirs.tilt - mine.tilt) * weight,
  };
}

/**
 * Where a route rides a stretch of road it has already ridden, and where it
 * first rode it — #1996: per grid segment of the profile, the earlier route
 * distance at the same place as an affine map of this one, `offset + slope ·
 * distance` (`slope` ±1, 0 for none), whether the two run opposite ways, and
 * per grid point how much of the earlier pass's relief is read. `undefined`
 * for a route that never rides a road twice, which is almost every one.
 *
 * The same test as `terrain.ts` §`retracedRows`, on the route's own grid:
 * within {@link RETRACE_OVERLAP_METRES} of an earlier segment, and more than
 * {@link RETRACE_RATIO} times that further along the route, running along it.
 * Built once a route, kept against the profile as `waterways.ts` keeps its
 * crossings.
 */
interface Retrace {
  readonly slope: Int8Array;
  readonly offset: Float64Array;
  readonly mirrored: Uint8Array;
  /** Where in its segment the map starts: the turning point, in the one a route turns back in. */
  readonly from: Float64Array;
  readonly weight: Float32Array;
}

const retraces = new WeakMap<RouteProfile, Retrace | null>();

/**
 * Over how much road the relief turns from a later pass's own to its earlier
 * pass's, where it joins or leaves that road other than by turning back along
 * it, in metres: **180**, {@link RELIEF_SPAN_METRES} — no steeper than the
 * field itself changes along the road. @see reliefFields
 */
export const RETRACE_BLEND_METRES = RELIEF_SPAN_METRES;

/** The side of one cell of {@link retraceOf}'s grid, in metres. */
const RETRACE_CELL_METRES = 20;

/**
 * The most earlier segments one cell of {@link retraceOf}'s grid holds:
 * **256** — #1996. A road through a cell twenty metres across leaves a few
 * segments in it each pass, so this is dozens of passes of one place; it
 * bounds the work a route that never leaves a few metres of ground could ask
 * of a frame — the route is the rider's own file, untrusted (SECURITY.md) —
 * to 256 distances a segment, where it was every earlier segment.
 */
const RETRACE_CELL_LIMIT = 256;

/**
 * Whether `profile` rides a stretch of road it has already ridden — #3140,
 * for `footprint-buildings.ts` §`groundOfAnotherPass`. Never an open-world
 * view, which is level (`open-world/session.ts`).
 */
export function ridesARoadTwice(profile: RouteProfile): boolean {
  return sceneryAnchor(profile) === undefined && retraceOf(profile) !== undefined;
}

function retraceOf(drawn: RouteProfile): Retrace | undefined {
  // #3336: a route drawn past its end retraces where the route does.
  const profile = routeOf(drawn);
  const known = retraces.get(profile);
  if (known !== undefined) return known ?? undefined;
  const found = foundRetrace(profile);
  retraces.set(profile, found ?? null);
  return found;
}

const NO_SEGMENTS: readonly number[] = [];

/** How much further than the nearest so far, squared, {@link foundRetrace} still measures one. */
const NEARER_MARGIN = 1 + 1e-9;

function foundRetrace(profile: RouteProfile): Retrace | undefined {
  const count = profile.positions.length;
  const segments = count - 1;
  if (segments < 2) return undefined;
  const origin = corridorOrigin(profile);
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    const local = localGroundPosition(origin, profile.positions[index] as GeographicPosition);
    xs[index] = local.x;
    zs[index] = local.z;
  }
  const resolution: number = profile.resolution;
  const slope = new Int8Array(segments);
  const offset = new Float64Array(segments);
  const mirrored = new Uint8Array(segments);
  const cells = new Map<number, number[]>();
  const cellOf = (value: number): number => Math.floor(value / RETRACE_CELL_METRES);
  const key = (column: number, row: number): number => column * 100_003 + row;
  const reach = RETRACE_OVERLAP_METRES;
  let any = false;
  for (let segment = 0; segment < segments; segment += 1) {
    const midX = ((xs[segment] as number) + (xs[segment + 1] as number)) / 2;
    const midZ = ((zs[segment] as number) + (zs[segment + 1] as number)) / 2;
    const middle = (segment + 0.5) * resolution;
    let best = Number.POSITIVE_INFINITY;
    let bestEarlier = -1;
    let bestFoot = 0;
    const ownX = (xs[segment + 1] as number) - (xs[segment] as number);
    const ownZ = (zs[segment + 1] as number) - (zs[segment] as number);
    const own = Math.hypot(ownX, ownZ);
    const near = cells.get(key(cellOf(midX), cellOf(midZ))) ?? NO_SEGMENTS;
    // Past this, squared, one is no nearer than the best so far or the reach:
    // loosened by far more than rounding, so `across` below still decides (#5173).
    let furthest = reach * reach * NEARER_MARGIN;
    for (let place = 0; place < near.length; place += 1) {
      const earlier = near[place] as number;
      const ax = xs[earlier] as number;
      const az = zs[earlier] as number;
      const dx = (xs[earlier + 1] as number) - ax;
      const dz = (zs[earlier + 1] as number) - az;
      const span = dx * dx + dz * dz;
      const raw = span > 0 ? ((midX - ax) * dx + (midZ - az) * dz) / span : 0;
      const t = Math.min(1, Math.max(0, raw));
      const offX = midX - (ax + dx * t);
      const offZ = midZ - (az + dz * t);
      if (offX * offX + offZ * offZ > furthest) continue;
      if (!(Math.abs(ownX * dx + ownZ * dz) > RETRACE_HEADING_COSINE * own * Math.sqrt(span))) {
        continue;
      }
      const across = Math.hypot(offX, offZ);
      // #3140: beside it, not past its end, once it is further off than half
      // a road — where a loop's last segment runs on into its first.
      if (across >= ROAD_HALF_WIDTH_METRES && raw !== t) continue;
      const foot = (earlier + t) * resolution;
      const apart = middle - foot;
      if (
        across < reach &&
        apart > RETRACE_RATIO * across + RETRACE_SLACK_METRES &&
        across < best
      ) {
        best = across;
        furthest = across * across * NEARER_MARGIN;
        bestEarlier = earlier;
        bestFoot = foot;
      }
    }
    if (bestEarlier >= 0) {
      const sameWay =
        ownX * ((xs[bestEarlier + 1] as number) - (xs[bestEarlier] as number)) +
          ownZ * ((zs[bestEarlier + 1] as number) - (zs[bestEarlier] as number)) >=
        0;
      const theirs = slope[bestEarlier] as number;
      const at = theirs === 0 ? bestFoot : (offset[bestEarlier] as number) + theirs * bestFoot;
      const mine = (sameWay ? 1 : -1) * (theirs === 0 ? 1 : theirs);
      slope[segment] = mine;
      offset[segment] = at - mine * middle;
      mirrored[segment] = (mirrored[bestEarlier] as number) ^ (sameWay ? 0 : 1);
      any = true;
    }
    const lowX = cellOf(Math.min(xs[segment] as number, xs[segment + 1] as number) - reach);
    const highX = cellOf(Math.max(xs[segment] as number, xs[segment + 1] as number) + reach);
    const lowZ = cellOf(Math.min(zs[segment] as number, zs[segment + 1] as number) - reach);
    const highZ = cellOf(Math.max(zs[segment] as number, zs[segment + 1] as number) + reach);
    for (let column = lowX; column <= highX; column += 1) {
      for (let row = lowZ; row <= highZ; row += 1) {
        const list = cells.get(key(column, row));
        if (list === undefined) cells.set(key(column, row), [segment]);
        else if (list.length < RETRACE_CELL_LIMIT) list.push(segment);
      }
    }
  }
  if (!any) return undefined;
  // ⚠️ **The turning point is inside a segment.** The grid's points fall
  // where they fall, so the segment the route turns back in runs part of the
  // way out and part of the way back, and its middle — all the test above
  // reads — is on one or the other: the later pass's first metres read their
  // own relief, 30 m from the earlier pass's at the same place, measured.
  // Turning back, the place read is `offset − distance`, which is the
  // distance itself at the turn, `offset / 2`: from there on in that segment.
  const from = new Float64Array(segments).fill(Number.NEGATIVE_INFINITY);
  for (let segment = 0; segment < segments; segment += 1) {
    if (slope[segment] !== -1) continue;
    const turn = (offset[segment] as number) / 2;
    const own = (at: number): boolean => turn > at * resolution && turn < (at + 1) * resolution;
    if (own(segment)) {
      from[segment] = turn;
    } else if (segment > 0 && slope[segment - 1] === 0 && own(segment - 1)) {
      slope[segment - 1] = -1;
      offset[segment - 1] = offset[segment] as number;
      mirrored[segment - 1] = mirrored[segment] as number;
      from[segment - 1] = turn;
    }
  }
  // Where the place read jumps between two segments — a later pass joining or
  // leaving the road, not turning back along it — and from there the share of
  // the earlier pass's relief grows over {@link RETRACE_BLEND_METRES}.
  const mapped = (segment: number, distance: number): number =>
    slope[segment] === 0 || distance < (from[segment] as number)
      ? distance
      : (offset[segment] as number) + (slope[segment] as number) * distance;
  const fromJump = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  for (let point = 1; point < segments; point += 1) {
    const distance = point * resolution;
    if (Math.abs(mapped(point - 1, distance) - mapped(point, distance)) > 2 * resolution) {
      fromJump[point] = 0;
    }
  }
  for (let point = 1; point < count; point += 1) {
    fromJump[point] = Math.min(
      fromJump[point] as number,
      (fromJump[point - 1] as number) + resolution,
    );
  }
  for (let point = count - 2; point >= 0; point -= 1) {
    fromJump[point] = Math.min(
      fromJump[point] as number,
      (fromJump[point + 1] as number) + resolution,
    );
  }
  const weight = new Float32Array(count);
  for (let point = 0; point < count; point += 1) {
    weight[point] = Math.min(1, (fromJump[point] as number) / RETRACE_BLEND_METRES);
  }
  return { slope, offset, mirrored, from, weight };
}

/** Below this much route between them two points are never two passes, in metres: 5 cm. */
const RETRACE_SLACK_METRES = 0.05;

function ownReliefFields(
  profile: RouteProfile,
  seed: number,
  wrapped: number,
  side: number,
  /**
   * How far out anything will be read. The far field and the mottle cost two
   * hashes each and a tree beside the road never reads either — its column
   * bracket ends well inside the far field's blend, and a height has no colour
   * — so a caller that knows says so, and the fields are not drawn.
   */
  reading: 'everything' | 'height-near-the-road' = 'everything',
): ReliefFields {
  // #3055: on an open-world view, a node every RELIEF_SPAN_METRES of ride
  // distance, which nothing wraps, so no view change moves a hill.
  const anchor = sceneryAnchor(profile);
  // #3336: a route drawn past its end has the route's nodes, wrapped on past it.
  const lap: number = routeOf(profile).totalDistance;
  const nodes = Math.max(2, Math.round(lap / RELIEF_SPAN_METRES));
  const at =
    anchor === undefined ? (wrapped / lap) * nodes : (wrapped + anchor.origin) / RELIEF_SPAN_METRES;
  const node = Math.floor(at);
  const ramp = smoothstep01(at - node);
  const wrap = (index: number): number => (anchor === undefined ? index % nodes : index);
  const field = (layer: number): number => {
    const from = reliefNodeValue(seed, wrap(node), layer);
    const to = reliefNodeValue(seed, wrap(node + 1), layer);
    return (from + (to - from) * ramp) * 2 - 1;
  };
  // Which side is uphill: one smooth field for both sides, used with opposite
  // signs, so the two sides always disagree — a road cut across a slope.
  // ⚠️ **Steepened and clamped, never its sign.** A sign flips between two
  // rows, and the ground then swaps its hillside for its valley across ten
  // metres of road: a cliff that walks as the rows slide. The first version
  // did exactly that, and `landform.test.ts` §"the scenery stands on the
  // ground" found a shrub half a metre off the triangles under it.
  const uphill = Math.min(1, Math.max(-1, field(6) * UPHILL_STEEPNESS));
  // ⚠️ **A soft magnitude, not `Math.abs`.** The gradient's magnitude has a
  // corner at every crest and trough, and a mesh row that spans a corner cuts
  // it — measured at 15 cm under the scenery on a rolling road. Rounding the
  // corner over {@link TILT_ROUNDING_GRADE} of gradient removes it and changes
  // nothing on a real climb.
  const slope = gradeAt(profile, wrapped) / 100;
  const grade = Math.hypot(slope, TILT_ROUNDING_GRADE) - TILT_ROUNDING_GRADE;
  const nearOnly = reading === 'height-near-the-road';
  return {
    near: field(side),
    far: nearOnly ? 0 : field(2 + side),
    mottle: nearOnly ? 0 : field(4 + side),
    tilt: CROSS_SLOPE_PER_GRADE * grade * (side === 0 ? uphill : -uphill),
  };
}

/**
 * What the ground is multiplied by where it is wet, linear RGB — #501: darker,
 * and browner, the colour of the mud at a stream's edge. This repository's
 * own, like every other ground colour here (`world.ts` §Provenance).
 */
export const WET_GROUND_TINT: readonly [number, number, number] = [0.5, 0.44, 0.34];

/**
 * How far above the water the ground is still wet, in metres: **1.2** — #501.
 *
 * ⚠️ **A height, not a distance from the shore**, and that is the point: the
 * ground's rows are ten metres apart and slide with the rider, so where the
 * drawn ground comes up out of the water moves with them, and a margin placed
 * by distance would sit beside the shoreline rather than on it. A margin by
 * height is wherever the ground IS just above the water, however the rows fall.
 */
export const WET_MARGIN_METRES = 1.2;

/**
 * How wet the ground is at `height`, beside water whose surface is at `level`,
 * from 1 at the water's surface (and under it) to 0 at {@link WET_MARGIN_METRES}
 * above it — #501. `level` is `-Infinity` where no water is near: dry.
 */
export function wetness(height: number, level: number): number {
  if (!Number.isFinite(level)) return 0;
  return 1 - smoothstep01((height - level) / WET_MARGIN_METRES);
}

/**
 * The points {@link reliefHolds} is asked about, `x, z` pairs — a column each
 * of one cross-section — and its answers. Module storage, so a build
 * allocates nothing for them (#469).
 */
const LEVEL_POINTS = new Float64Array(COLUMNS * 2);
const LEVEL_HOLDS = new Float64Array(COLUMNS);

/**
 * The most the relief may rise or fall at each of the first `count` of
 * {@link LEVEL_POINTS}, in metres, into {@link LEVEL_HOLDS} — #1547:
 * {@link RELIEF_SLOPE} times the distance to mapped built-up land, so none on
 * it. `Infinity` where none is near. @see LandClassMask.builtUpDistances
 */
function reliefHolds(land: LandClassMask, count: number): void {
  land.builtUpDistances(LEVEL_POINTS, count, LEVEL_HOLDS);
  for (let index = 0; index < count; index += 1) {
    LEVEL_HOLDS[index] = RELIEF_SLOPE * (LEVEL_HOLDS[index] as number);
  }
}

/**
 * The ground's height at a lateral offset beside a road at height `road`.
 *
 * ⚠️ **Never above the road inside {@link RELIEF_CLEAR_METRES}**: the drop is
 * at least zero, and the relief is exactly zero there. `hold` is
 * {@link reliefHolds}': the relief is held within it, and `Infinity` holds
 * nothing. `crest` holds only its rising part, and no more loosely than `hold`
 * does — #2101's ruling of 2026-11-04 (@see SEAM_CREST_FADE_METRES).
 */
function groundHeight(
  road: number,
  fields: ReliefFields,
  lateral: number,
  water: WaterShaping,
  hold: number,
  crest: number,
  /**
   * #3094: how far from a street the relief is measured: `lateral`, this
   * road's, but on an open-world view the nearest street the ride holds where
   * one is nearer ({@link levelledAt}). The verge is this road's alone.
   */
  levelled: number = lateral,
): number {
  const drop =
    lateral <= ROAD_HALF_WIDTH_METRES
      ? 0
      : Math.min(1, (lateral - ROAD_HALF_WIDTH_METRES) / VERGE_METRES) * VERGE_DROP_METRES;
  const blend = smoothstep01(
    (levelled - BLEND_FROM_METRES) / (BLEND_TO_METRES - BLEND_FROM_METRES),
  );
  const field = fields.near + (fields.far - fields.near) * blend;
  const beyond = Math.max(0, levelled - RELIEF_CLEAR_METRES);
  const amplitude = Math.min(RELIEF_MAX_METRES, beyond * RELIEF_SLOPE);
  const relief = (amplitude * field + fields.tilt * beyond) * water.relief;
  // #1547: held to the town's; `Math.min` of `Infinity` is the relief's own
  // bound, so where nothing is mapped this is the line it always was.
  const most = Math.min(RELIEF_MAX_METRES, hold);
  // #459: the water's bed is a ceiling. Under a bridge that includes the road's
  // own edge, which is the bridge's opening.
  return Math.min(
    water.ceiling,
    road - drop + Math.min(Math.min(most, crest), Math.max(-most, relief)),
  );
}

/**
 * How far each row's ground may reach on each side before a bend folds it —
 * two numbers a row, the normal's side (the right, since #583) then the other.
 *
 * The turn is read from the corridor's own normals either side of the row, so
 * it is the bend the road is actually drawn round.
 */
function foldReach(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  /** #1996: a row whose role is not `KEPT` has no ground of its own, so a quad with one folds nothing. */
  retraced: Uint8Array,
): Float64Array {
  reach.fill(Number.POSITIVE_INFINITY);
  // #1996: and no quad within {@link UNFOLDED_NEAR_TURN_ROWS} of one folds
  // either. @see UNFOLDED_NEAR_TURN_ROWS
  let lastTaken = Number.NEGATIVE_INFINITY;
  let nextTaken = retraced.findIndex((role) => role !== KEPT);
  if (nextTaken === -1) nextTaken = Number.POSITIVE_INFINITY;
  // ⚠️ **Per quad, since #543.** Each pair of neighbouring rows is a strip of
  // quads, and it folds on the inside wherever its two cross-sections meet —
  // `apart / turn` out from the road, and both of its rows are held inside
  // that. This used to read one curvature per row from the rows either side,
  // which is the same thing while the rows are evenly spaced; #543 made them
  // two metres apart near the rider and a grid step beyond, and at that seam
  // a two-metre quad whose far cross-section is a ten-metre chord's turns
  // three times as sharply as the window around it said — measured, as a
  // triangle wound towards the ground 27 m inside an 80 m circuit. Since
  // #4789 it turns a third more sharply than the bend and not three times as
  // sharply (`terrain.ts` §`ribbonNormals`).
  for (let row = 0; row + 1 < centre.length; row += 1) {
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    const apart = Math.hypot(to.x - from.x, to.z - from.z);
    if (retraced[row] !== KEPT) lastTaken = row;
    if (nextTaken <= row + 1) {
      const after = retraced.findIndex((role, at) => at > row + 1 && role !== KEPT);
      nextTaken = after === -1 ? Number.POSITIVE_INFINITY : after;
      if (retraced[row + 1] !== KEPT) lastTaken = row + 1;
    }
    const nearTurn =
      row - lastTaken <= UNFOLDED_NEAR_TURN_ROWS || nextTaken - row <= UNFOLDED_NEAR_TURN_ROWS;
    if (!(apart > 0) || nearTurn) {
      continue;
    }
    const ax = normals[row * 2] as number;
    const az = normals[row * 2 + 1] as number;
    const bx = normals[(row + 1) * 2] as number;
    const bz = normals[(row + 1) * 2 + 1] as number;
    // Positive when the road turns toward its normal: that side is inside.
    const turn = Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
    const curvature = turn / apart;
    if (curvature === 0) {
      continue;
    }
    const limit = BEND_FOLD_SHARE / Math.abs(curvature);
    // ⚠️ The sign convention is `terrain.ts`'s: the normal is `(−z, x)` of
    // the heading — the rider's RIGHT, on the screen and, since #583, on the
    // map — and a bend toward it is a POSITIVE cross product, so side 0 is the
    // inside. It was called the LEFT normal until #583, when the world was a
    // mirror of its map. `landform.test.ts` §"folds the inside of a bend in,
    // on the correct side" pins which is which.
    // Written on the pair's first row only: {@link steadied} takes each row's
    // reach down to the least of its neighbours', which carries it to the
    // second.
    const at = row * 2 + (curvature > 0 ? 0 : 1);
    reach[at] = Math.min(reach[at] as number, limit);
  }
  return reach;
}

/**
 * How many rows either side of the ground's turn round a turning point no
 * quad folds: **8** — #1996.
 *
 * ⚠️ **What stops a hole beside the road coming up to a U-turn.** The drawn
 * road starts to bend into a U-turn ten metres before it — the mean it is
 * drawn as — and a return a lane or two over makes that a real bend, a few
 * degrees a row: its inside folded in to 22 m, tapered back out over 200 m of
 * road, and the other pass's ground, which covered it, is sunk there. Past
 * the anchor the ground round the turn covers it; before, the full reach.
 * A fold's crossing cross-sections lie past the anchor, under the turn's.
 */
const UNFOLDED_NEAR_TURN_ROWS = 8;

/**
 * How near the point where two neighbouring rows' cross-sections meet a side
 * must reach, on both rows, for {@link closeFan} to start a fan from that
 * pair: at least **0.75** of the way. {@link BEND_FOLD_SHARE} stops a folded
 * side at 0.9 of it, and {@link steadied} at the least of three rows'.
 * Measured: at 1 the pocket stays open on 18 of `landform.test.ts`' 24
 * corners; 0.5 passes too, so it is held from above only.
 */
const FAN_SHARE = 0.75;

/**
 * How far either way of where a fan's first pair of rows meet
 * {@link closeFan} may close it, in metres: **2**. Measured: at 0.2 one of
 * `landform.test.ts`' 24 corners keeps its pocket; 10 passes too, so it is
 * held from below only.
 */
const FAN_BOX_METRES = 2;

/**
 * Twice the area in plan, in square metres, that every triangle
 * {@link closeFan} makes is held to at least: **1e-3**, so none is left on
 * its edge by the point's rounding to a `Float32Array`. ⚠️ A guard, not a
 * measured bound: nought passes every test.
 */
const FAN_MARGIN = 1e-3;

/**
 * How steep a triangle {@link closeFan} makes may stand, as the upward share
 * of its normal: |ny| no less than **0.5**, 60° — the bound `landform.test.ts`
 * holds the ground a rider sees to on a level road or at 3 %
 * (`GENTLE_STEEPEST`). A row whose end is sunk past a seam, under another
 * leg's ground, stands at another height from its neighbours', and gathering
 * it would stand a wall between them. Measured without it: 25 more triangles
 * near the apex steeper than this on the 140° bends of 6 m climbing at 10 %
 * (`landform.test.ts` §"closes the apex on one point").
 */
const FAN_STEEPEST = 0.5;

/**
 * Closes the inside of every bend whose fold stops the ground short of the
 * bend's centre, near the road — #2149 — in place, on the columns of each
 * side that the reach collapsed onto the side's end.
 *
 * ⚠️ **What left the pocket at a very sharp bend's apex.** {@link foldReach}
 * stops each row's inside short of where its cross-section meets the next
 * row's, so the rows round a bend end on a ring short of the bend's centre,
 * and inside that ring no ground lay at all. The legs' ground, square to the
 * straights, covers its own side of the centre and not the bend's. On the
 * owner's 143° bend the inside reach fell to 4.3–5.1 m and the ring left a
 * pocket about 0.3 × 1.3 m, where the horizon ring, drawn first and writing
 * no depth, showed as a flat grey shape. `landform.test.ts` reproduces it on
 * a corner sampled every 10 m, as the owner's course is.
 *
 * So every run of neighbouring rows whose side the fold stops — its reach is
 * `folds`', the fold's own, steadied, and nothing nearer stopped it — is
 * handed to {@link closeFan}, which moves those columns of as many of them as
 * it can to one point, closing their quads on it as a fan. Nothing else
 * moves, so nothing the ground covered is uncovered, and no triangle or draw
 * call is added.
 *
 * ⚠️ **Only within the clear band** ({@link RELIEF_CLEAR_METRES}), where the
 * ground has no relief and every end a fan gathers stands at about one
 * height. A bend whose centre lies further out keeps its pocket there, and
 * that is stated rather than closed. Measured without that bound: the ground
 * `landform-levelling.test.ts` holds to main's digests moved, and on a
 * planner's route `standingOnGround` disagreed with the triangles and a
 * side's reach stepped faster than {@link REACH_TAPER_PER_METRE} allows.
 */
function closeFans(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  folds: Float64Array,
  vertices: Float32Array,
  fields: Float32Array,
): void {
  const rows = centre.length;
  const outermost = TERRAIN_COLUMN_OFFSETS[COLUMNS - 1] as number;
  for (let side = 0; side < 2; side += 1) {
    let first = -1;
    for (let row = 0; row <= rows; row += 1) {
      const limit = row < rows ? (reach[row * 2 + side] as number) : Number.POSITIVE_INFINITY;
      if (limit < outermost && limit >= (folds[row * 2 + side] as number)) {
        if (first < 0) first = row;
        continue;
      }
      if (first >= 0 && row - 1 > first) {
        closeFan(centre, normals, reach, vertices, fields, side, first, row - 1);
      }
      first = -1;
    }
  }
}

/**
 * {@link closeFans}' one run of rows, `start` to `stop`: as many of them as
 * can be closed on one point, grown out a row at a time from the pair whose
 * cross-sections meet nearest the road for as long as {@link fanFits} finds
 * a point for them.
 *
 * ⚠️ **Every column a row's reach collapsed onto its end moves, not only the
 * outermost**, so the fan is drawn in the band just past that end, which
 * every rung draws, and not in the outermost band, which `quality.ts`' rungs
 * below level 0 leave out: they draw ten bands or fewer of the twelve.
 * `landform.test.ts` holds the pocket at the fewest bands any rung draws, and
 * with the outermost column alone moved it is red on 19 of its 24 corners.
 */
function closeFan(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  vertices: Float32Array,
  fields: Float32Array,
  side: number,
  start: number,
  stop: number,
): void {
  const sign = side === 0 ? 1 : -1;
  // The seed: the pair whose cross-sections meet nearest the road, of the
  // pairs that reach {@link FAN_SHARE} of the way there.
  let seed = -1;
  let nearest = Number.POSITIVE_INFINITY;
  for (let row = start; row < stop; row += 1) {
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    // `from + a·t = to − b·u`, `a` and `−b` the two rows' normals on this side.
    const ax = sign * (normals[row * 2] as number);
    const az = sign * (normals[row * 2 + 1] as number);
    const bx = -sign * (normals[(row + 1) * 2] as number);
    const bz = -sign * (normals[(row + 1) * 2 + 1] as number);
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const det = ax * bz - az * bx;
    if (!(Math.abs(det) > SEAM_EPSILON)) continue;
    const t = (dx * bz - dz * bx) / det;
    const u = (ax * dz - az * dx) / det;
    if (!(t > 0 && u > 0 && t < nearest)) continue;
    if ((reach[row * 2 + side] as number) < FAN_SHARE * t) continue;
    if ((reach[(row + 1) * 2 + side] as number) < FAN_SHARE * u) continue;
    nearest = t;
    seed = row;
    FAN_SEED[0] = from.x + ax * t;
    FAN_SEED[1] = from.z + az * t;
  }
  if (seed < 0) return;
  // Each row's first column to move: the one after the first that its
  // reach collapsed onto its end, or the outermost if none did.
  if (fanFrom.length < centre.length) fanFrom = new Int32Array(centre.length);
  for (let row = start; row <= stop; row += 1) {
    const outer = groundVertex(side, row, COLUMNS - 1);
    let from = COLUMNS - 1;
    for (let column = COLUMNS - 2; column >= 2; column -= 1) {
      const at = groundVertex(side, row, column);
      if (vertices[at] !== vertices[outer] || vertices[at + 2] !== vertices[outer + 2]) break;
      from = column + 1;
    }
    fanFrom[row] = from;
  }
  let first = seed;
  let end = seed + 1;
  if (!fanFits(centre, normals, vertices, side, first, end)) return;
  for (let grown = true; grown;) {
    grown = false;
    if (end < stop && fanFits(centre, normals, vertices, side, first, end + 1)) {
      end += 1;
      grown = true;
    }
    if (first > start && fanFits(centre, normals, vertices, side, first - 1, end)) {
      first -= 1;
      grown = true;
    }
  }
  // `FAN_POINT` holds the point of the last `(first, end)` that fitted, which
  // is the current one: a call that fails returns before it writes.
  const x = FAN_POINT[0] as number;
  const y = FAN_POINT[1] as number;
  const z = FAN_POINT[2] as number;
  for (let row = first; row <= end; row += 1) {
    const point = centre[row] as CorridorPoint;
    const lateral = sign * Math.hypot(x - point.x, z - point.z);
    for (let column = fanFrom[row] as number; column < COLUMNS; column += 1) {
      const at = groundVertex(side, row, column);
      vertices[at] = x;
      vertices[at + 1] = y;
      vertices[at + 2] = z;
      fields[(at / 3) * 2 + 1] = lateral;
    }
  }
}

/**
 * Whether rows `first` to `end` of a side can close on one point, and where,
 * into {@link FAN_POINT}: `x`, height, `z` — each row's columns from
 * {@link fanFrom} on standing at it.
 *
 * Each triangle that the point is one corner of faces up on one side of the
 * line through its other two, so the points that turn none over are the
 * inside of a convex polygon. It is clipped from a box {@link FAN_BOX_METRES}
 * either way of {@link FAN_SEED} by those lines, and by each moved row's own:
 * no further out along its cross-section than {@link RELIEF_CLEAR_METRES}.
 * The point is the mean of the polygon's corners, inside it, at the mean
 * height of the rows' ends; and no triangle it makes may stand steeper than
 * {@link FAN_STEEPEST}. Only columns at or past a row's end move, so nothing
 * the ground covered is uncovered.
 */
function fanFits(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  vertices: Float32Array,
  side: number,
  first: number,
  end: number,
): boolean {
  const rows = centre.length;
  const sign = side === 0 ? 1 : -1;
  const seedX = FAN_SEED[0] as number;
  const seedZ = FAN_SEED[1] as number;
  // A box's four corners, and at most one more for each line: two for each
  // band of each quad, and one for each row.
  const most = 4 + (end - first + 2) * TERRAIN_BANDS * 2 + (end - first + 1);
  if (fanPolygon.length < most * 2) {
    fanPolygon = new Float64Array(most * 2);
    fanClipped = new Float64Array(most * 2);
  }
  fanPolygon[0] = seedX - FAN_BOX_METRES;
  fanPolygon[1] = seedZ - FAN_BOX_METRES;
  fanPolygon[2] = seedX + FAN_BOX_METRES;
  fanPolygon[3] = seedZ - FAN_BOX_METRES;
  fanPolygon[4] = seedX + FAN_BOX_METRES;
  fanPolygon[5] = seedZ + FAN_BOX_METRES;
  fanPolygon[6] = seedX - FAN_BOX_METRES;
  fanPolygon[7] = seedZ + FAN_BOX_METRES;
  let count = 4;
  // Each quad from the row before the run to its last row, band by band, as
  // its two triangles (`a b c` and `b d c`), a moved column standing for the
  // point: `-1`.
  for (let row = Math.max(0, first - 1); row <= end && row + 1 < rows; row += 1) {
    for (let band = 0; band < TERRAIN_BANDS; band += 1) {
      const a = fanCorner(side, first, end, row, band);
      const b = fanCorner(side, first, end, row, band + 1);
      const c = fanCorner(side, first, end, row + 1, band);
      const d = fanCorner(side, first, end, row + 1, band + 1);
      for (let half = 0; half < 2; half += 1) {
        const p = half === 0 ? a : b;
        const q = half === 0 ? b : d;
        // A triangle with the point at two corners, or none, has no say.
        if ((p < 0 ? 1 : 0) + (q < 0 ? 1 : 0) + (c < 0 ? 1 : 0) !== 1) continue;
        const at = fanTurn(vertices, side, p, q, c, 0, 0);
        const alongX = fanTurn(vertices, side, p, q, c, 1, 0) - at;
        const alongZ = fanTurn(vertices, side, p, q, c, 0, 1) - at;
        // Nor does one whose other two corners are one point: it has no area
        // wherever the point is.
        if (!(Math.abs(alongX) + Math.abs(alongZ) > SEAM_EPSILON)) continue;
        count = clipped(count, alongX, alongZ, at - FAN_MARGIN);
        if (count === 0) return false;
      }
    }
  }
  for (let row = first; row <= end; row += 1) {
    const point = centre[row] as CorridorPoint;
    const nx = sign * (normals[row * 2] as number);
    const nz = sign * (normals[row * 2 + 1] as number);
    const out = nx * point.x + nz * point.z;
    count = clipped(count, -nx, -nz, RELIEF_CLEAR_METRES + out);
    if (count === 0) return false;
  }
  let x = 0;
  let z = 0;
  for (let k = 0; k < count; k += 1) {
    x += fanPolygon[k * 2] as number;
    z += fanPolygon[k * 2 + 1] as number;
  }
  x /= count;
  z /= count;
  let y = 0;
  for (let row = first; row <= end; row += 1) {
    y += vertices[groundVertex(side, row, COLUMNS - 1) + 1] as number;
  }
  y /= end - first + 1;
  // The same triangles, each with its other two corners and the point.
  for (let row = Math.max(0, first - 1); row <= end && row + 1 < rows; row += 1) {
    for (let band = 0; band < TERRAIN_BANDS; band += 1) {
      const a = fanCorner(side, first, end, row, band);
      const b = fanCorner(side, first, end, row, band + 1);
      const c = fanCorner(side, first, end, row + 1, band);
      const d = fanCorner(side, first, end, row + 1, band + 1);
      for (let half = 0; half < 2; half += 1) {
        const p = half === 0 ? a : b;
        const q = half === 0 ? b : d;
        if ((p < 0 ? 1 : 0) + (q < 0 ? 1 : 0) + (c < 0 ? 1 : 0) !== 1) continue;
        const one = p < 0 ? q : p;
        const two = p < 0 || q < 0 ? c : q;
        if (!fanGentle(vertices, one, two, x, y, z)) return false;
      }
    }
  }
  FAN_POINT[0] = x;
  FAN_POINT[1] = y;
  FAN_POINT[2] = z;
  return true;
}

/** The index into `vertices` of a row's column on a side. */
function groundVertex(side: number, row: number, column: number): number {
  return (row * COLUMNS * 2 + side * COLUMNS + column) * 3;
}

/**
 * {@link groundVertex}, or `-1` for a column that rows `first` to `end` of a
 * fan move to its point ({@link fanFrom}).
 */
function fanCorner(side: number, first: number, end: number, row: number, column: number): number {
  return row >= first && row <= end && column >= (fanFrom[row] as number)
    ? -1
    : groundVertex(side, row, column);
}

/**
 * Twice a triangle's signed area in plan, its corners indices into
 * `vertices` and `-1` for `(x, z)`, wound as {@link terrainIndices} winds this
 * side's: positive faces up.
 */
function fanTurn(
  vertices: Float32Array,
  side: number,
  p: number,
  q: number,
  r: number,
  x: number,
  z: number,
): number {
  const second = side === 0 ? q : r;
  const third = side === 0 ? r : q;
  const ax = p < 0 ? x : (vertices[p] as number);
  const az = p < 0 ? z : (vertices[p + 2] as number);
  const bx = second < 0 ? x : (vertices[second] as number);
  const bz = second < 0 ? z : (vertices[second + 2] as number);
  const cx = third < 0 ? x : (vertices[third] as number);
  const cz = third < 0 ? z : (vertices[third + 2] as number);
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

/**
 * Whether the triangle between two vertices and `(x, y, z)` stands no
 * steeper than {@link FAN_STEEPEST}: one with no area stands no way.
 */
function fanGentle(
  vertices: Float32Array,
  p: number,
  q: number,
  x: number,
  y: number,
  z: number,
): boolean {
  const e1x = (vertices[p] as number) - x;
  const e1y = (vertices[p + 1] as number) - y;
  const e1z = (vertices[p + 2] as number) - z;
  const e2x = (vertices[q] as number) - x;
  const e2y = (vertices[q + 1] as number) - y;
  const e2z = (vertices[q + 2] as number) - z;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return !(length > FAN_MARGIN) || Math.abs(ny) / length >= FAN_STEEPEST;
}

/** Where a fan's first pair of rows meet, `x` then `z`: {@link closeFan}'s, for {@link fanFits}. */
const FAN_SEED = new Float64Array(2);

/** {@link fanFits}' point: `x`, height, `z`. */
const FAN_POINT = new Float64Array(3);

/**
 * Each row's first column {@link closeFan} moves, by row. Lent, like
 * {@link terrainScratch}: grown to the row count, never shrunk.
 */
let fanFrom = new Int32Array(0);

/**
 * {@link fanFits}' polygon, two numbers a corner, and the one {@link clipped}
 * clips it into: a box's four corners, and at most one more for each line.
 * Lent, like {@link terrainScratch}: grown to the most a run needs, never shrunk.
 */
let fanPolygon = new Float64Array(0);
let fanClipped = new Float64Array(0);

/**
 * {@link fanPolygon}'s first `count` corners, clipped IN PLACE to where
 * `a·x + b·z + c` is no less than nought: how many corners are left.
 */
function clipped(count: number, a: number, b: number, c: number): number {
  let kept = 0;
  for (let k = 0; k < count; k += 1) {
    const x1 = fanPolygon[k * 2] as number;
    const z1 = fanPolygon[k * 2 + 1] as number;
    const next = k + 1 === count ? 0 : k + 1;
    const x2 = fanPolygon[next * 2] as number;
    const z2 = fanPolygon[next * 2 + 1] as number;
    const v1 = a * x1 + b * z1 + c;
    const v2 = a * x2 + b * z2 + c;
    if (v1 >= 0) {
      fanClipped[kept * 2] = x1;
      fanClipped[kept * 2 + 1] = z1;
      kept += 1;
    }
    if (v1 >= 0 !== v2 >= 0) {
      const share = v1 / (v1 - v2);
      fanClipped[kept * 2] = x1 + (x2 - x1) * share;
      fanClipped[kept * 2 + 1] = z1 + (z2 - z1) * share;
      kept += 1;
    }
  }
  for (let k = 0; k < kept * 2; k += 1) fanPolygon[k] = fanClipped[k] as number;
  return kept;
}

/**
 * How far from the road the ground must stop short of ANY stretch of it, in
 * metres: the road's half-width and its verge, **4.1**.
 *
 * ⚠️ **The rule a hairpin needs and a bend does not.** {@link foldReach} stops
 * a cross-section crossing the centre of its own bend; it knows nothing about
 * the OTHER leg of a hairpin, 30 m away across the inside of the turn, whose
 * straight has no curvature at all. `landform.test.ts` §"never stands over ANY
 * part of the road" found ground 17 cm above the far leg's tarmac on a 4 %
 * climb before this existed.
 */
export const ROAD_CLEARANCE_METRES = ROAD_HALF_WIDTH_METRES + VERGE_METRES;

/** The side of one cell of {@link clearReach}'s grid, in metres: a segment's own length. */
const CLEAR_CELL_METRES = 12;

/** How many halvings {@link clearReach} spends finding where a side must stop. */
const CLEAR_REACH_STEPS = 8;

/**
 * {@link clearReach}'s grid and the lists it empties into it, kept from one
 * frame to the next — #569. The grid's contents are rebuilt every call; only
 * the storage is kept, as `terrainScratch` keeps the ground's (#469).
 *
 * ⚠️ **Module scratch makes {@link clearReach} NON-REENTRANT** (#581, from
 * #569's review). One grid serves every call, so two calls interleaved — a
 * second landform built from inside the first, or from a worker sharing this
 * module instance — would empty each other's lists mid-walk. Nothing does
 * either today: a landform is built synchronously, start to finish, on one
 * thread. Anything that changes that owes this grid a per-caller copy.
 */
let clearCells = new Int32Array(0);
/** The next entry of an entry's cell, and the segment it names, two numbers an entry; entry 0 is none. */
let clearEntries = new Int32Array(1_024);
/**
 * Each segment's first point, the way to its second, the square of its length,
 * and the square of how far from that first point anything within the clearance
 * of it is at most: six numbers a segment.
 */
let clearSegments = new Float64Array(0);

/** {@link stepsOffTheRoad}' answer, kept from one frame to the next — #4594's review. NON-REENTRANT, as {@link clearCells}. */
let lentSteps = new Uint8Array(0);

/**
 * The stretches of a corridor that are no road, by their first row, for
 * {@link clearReach} to pass over — #4594: where the frame moved any point
 * (`terrain.ts` §`towardTheRidersPass`), each stretch with an end whose road
 * is not drawn ({@link RoadCorridor.retraced} 1). `undefined` in any other
 * frame, so nothing else changes.
 *
 * ⚠️ **Why only where a point was moved.** A pass whose road is not drawn but
 * which only lies alongside the drawn one keeps its own ground (@see
 * retracedRoles: `KEPT`), and its stretches lie within a road's width of the
 * drawn road, so stopping short of them stopped no column the drawn road did
 * not. Coming up to a turn the drawn points beside them are moved and they
 * are not, so the stretch between the last of them and the first moved point
 * runs across the drawn road, up to 7 m sideways in 2 m on a return 8 m over,
 * and every cross-section of the moved points crossed it and stopped 4 m
 * out: a wedge with no ground in it from 140 m before the turn to the pass
 * change, where the frames before the move drew it all.
 */
function stepsOffTheRoad(
  corridor: Pick<RoadCorridor, 'centre' | 'unmoved' | 'retraced'>,
): Uint8Array | undefined {
  const { centre, unmoved, retraced } = corridor;
  if (unmoved === undefined) return undefined;
  if (lentSteps.length < centre.length) lentSteps = new Uint8Array(centre.length);
  const steps = lentSteps.subarray(0, centre.length);
  steps.fill(0);
  for (let row = 0; row + 1 < centre.length; row += 1) {
    if (retraced[row] === 1 || retraced[row + 1] === 1) steps[row] = 1;
  }
  return steps;
}

/**
 * {@link foldReach}'s answer, tightened IN PLACE so that no column of the
 * ground stands within {@link ROAD_CLEARANCE_METRES} of any other stretch of
 * this corridor's road.
 *
 * For each row and side, the columns are walked outward; the first that comes
 * too close to the road stops the side, at the furthest lateral offset between
 * it and the column before that is still clear. The two innermost columns are
 * never stopped — they are the road's own edge and verge.
 *
 * About 60 000 point-to-segment distances a frame at the corridor's usual 47
 * rows, and none once every column is clear, which is almost every row.
 *
 * Exported for `landform-passes.test.ts` §"clearReach", which holds its
 * contract on a taken pass directly (#2205). Until #3140 nothing through
 * {@link terrainCorridor} could: a pass was taken only within half a road of
 * the road, 4.5 m inside the first column probed, 8 m out. Since #3140 it is
 * taken within a road's width (`terrain.ts` §`RETRACE_OVERLAP_METRES`), so
 * that column can come within the 4.1 m clearance of a taken road, and only
 * the role test above keeps a kept side from stopping there. A taken row's
 * own reach is overwritten by `retracedGround`. The product's one caller is
 * {@link terrainCorridor}.
 */
export function clearReach(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  /** #1996: a row whose role is not `KEPT` is another pass, whose road is not drawn: nothing stops short of it. */
  retraced: Uint8Array,
  /** #4594: stretches, by their first row, that are no road: nothing stops short of them either. @see stepsOffTheRoad */
  roadless?: Uint8Array,
  /**
   * #4703: the frame moved points of this road (`RoadCorridor.unmoved`), so a
   * stretch need not run square to the normals its road is laid across, and
   * its verge stands nearer its centreline than the clearance. @see vergeShare
   */
  moved = false,
  /**
   * #4703: the corridor's last point ends its road square, as the first
   * point of a drawn run does, so a row whose cross-section passes beyond
   * the end of the road is not stopped by it. @see joinFarEnd
   */
  endsSquare = false,
): Float64Array {
  // ⚠️ **A grid of the segments, so a point is only ever measured against the
  // few whose boxes — grown by the clearance — reach its cell.** Nearly every
  // point on nearly every row is in an empty cell and is refused in one
  // lookup. The first cut projected every column of every row onto every
  // segment, 0.50 ms of a frame; a box test on each took it to 0.15 ms, and the
  // grid to about a third of that again — measured, and the JS thread's cost
  // is the one #240's NFR-2 names.
  //
  // ⚠️ **Since #569 the grid and its lists are lent, a probe outside the whole
  // road's box is clear without a lookup, and the distance is compared
  // squared.** #543 made the corridor 135 rows of two-metre segments rather
  // than 47 of ten, so a cell beside the road holds about four times the
  // segments and there are three times the rows probing it: this function
  // became the largest single cost of a scene frame. None of the three moves
  // an answer — a list is emptied before it is reused, the box is grown by
  // the clearance, and `d² < c²` is `d < c` for the non-negative numbers
  // here. `landform.test.ts` §"does not depend on what was built before it"
  // is what holds the first.
  //
  // ⚠️ **Since #4970 the grid is one array over the road's box and not a `Map`
  // of lists, and a segment's numbers are read from another**: what
  // `sinkUnderRoads` costs a frame has to come from somewhere, and the answers
  // are the same.
  //
  // The whole road's box, grown by the clearance: a probe outside it is clear
  // without a lookup, which is most of the outer columns on most roads.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const point of centre) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  minX -= ROAD_CLEARANCE_METRES;
  maxX += ROAD_CLEARANCE_METRES;
  minZ -= ROAD_CLEARANCE_METRES;
  maxZ += ROAD_CLEARANCE_METRES;
  const wide = Math.floor((maxX - minX) / CLEAR_CELL_METRES) + 1;
  const deep = Math.floor((maxZ - minZ) / CLEAR_CELL_METRES) + 1;
  if (clearCells.length < wide * deep) clearCells = new Int32Array(wide * deep);
  else clearCells.fill(0, 0, wide * deep);
  if (clearSegments.length < centre.length * 6) clearSegments = new Float64Array(centre.length * 6);
  const cells = clearCells;
  const segments = clearSegments;
  let entries = 1;
  for (let segment = 0; segment + 1 < centre.length; segment += 1) {
    if (retraced[segment] !== KEPT || retraced[segment + 1] !== KEPT) continue;
    if (roadless?.[segment] === 1) continue;
    const from = centre[segment] as CorridorPoint;
    const to = centre[segment + 1] as CorridorPoint;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    segments[segment * 6] = from.x;
    segments[segment * 6 + 1] = from.z;
    segments[segment * 6 + 2] = dx;
    segments[segment * 6 + 3] = dz;
    segments[segment * 6 + 4] = dx * dx + dz * dz;
    const round = ROAD_CLEARANCE_METRES + Math.sqrt(dx * dx + dz * dz);
    segments[segment * 6 + 5] = round * round;
    const reachX = ROAD_CLEARANCE_METRES - minX;
    const reachZ = ROAD_CLEARANCE_METRES - minZ;
    // The box is grown by the clearance, so no cell here is off it but by a
    // rounding.
    const lowX = Math.max(
      0,
      Math.floor((Math.min(from.x, to.x) - ROAD_CLEARANCE_METRES - minX) / CLEAR_CELL_METRES),
    );
    const highX = Math.min(
      wide - 1,
      Math.floor((Math.max(from.x, to.x) + reachX) / CLEAR_CELL_METRES),
    );
    const lowZ = Math.max(
      0,
      Math.floor((Math.min(from.z, to.z) - ROAD_CLEARANCE_METRES - minZ) / CLEAR_CELL_METRES),
    );
    const highZ = Math.min(
      deep - 1,
      Math.floor((Math.max(from.z, to.z) + reachZ) / CLEAR_CELL_METRES),
    );
    for (let cellRow = lowZ; cellRow <= highZ; cellRow += 1) {
      for (let column = lowX; column <= highX; column += 1) {
        if ((entries + 1) * 2 > clearEntries.length) {
          const grown = new Int32Array(clearEntries.length * 2);
          grown.set(clearEntries);
          clearEntries = grown;
        }
        const cell = cellRow * wide + column;
        clearEntries[entries * 2] = cells[cell] as number;
        clearEntries[entries * 2 + 1] = segment;
        cells[cell] = entries;
        entries += 1;
      }
    }
  }
  const listed = clearEntries;
  const clearance = ROAD_CLEARANCE_METRES * ROAD_CLEARANCE_METRES;
  const clearOf = (x: number, z: number): boolean => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return true;
    const cell =
      Math.floor((z - minZ) / CLEAR_CELL_METRES) * wide +
      Math.floor((x - minX) / CLEAR_CELL_METRES);
    for (let entry = cells[cell] as number; entry !== 0; entry = listed[entry * 2] as number) {
      const segment = listed[entry * 2 + 1] as number;
      const fromX = segments[segment * 6] as number;
      const fromZ = segments[segment * 6 + 1] as number;
      const dx = segments[segment * 6 + 2] as number;
      const dz = segments[segment * 6 + 3] as number;
      const span = segments[segment * 6 + 4] as number;
      const px = x - fromX;
      const pz = z - fromZ;
      if (px * px + pz * pz > (segments[segment * 6 + 5] as number)) continue;
      const along = span > 0 ? (px * dx + pz * dz) / span : 0;
      // ⚠️ #4599: **a drawn run of road starts square, at its first drawn
      // point.** Until then a segment was a capsule, so another pass's
      // ground was also cut where its cross-section passed BEFORE the start
      // of a run, within the clearance of its first point and across no
      // road: a wedge of no ground beside the far pass's first drawn point,
      // 4 m by 20 m on `reversalRoute(168)`, which only the sheet
      // {@link undrawnPairs} stopped drawing lay over. Where the segment
      // before this one is drawn too, its own round end still keeps the
      // joint clear. Not the corridor's first point, before which there is
      // road the frame does not hold; and the END of a run is as it was, no
      // frame measured asking.
      if (along < 0 && segment > 0) continue;
      // #4703: and, where asked, the corridor ends square at its last point.
      if (along > 1 && endsSquare && segment + 2 === centre.length) continue;
      const t = Math.min(1, Math.max(0, along));
      const ox = x - (fromX + dx * t);
      const oz = z - (fromZ + dz * t);
      const square = ox * ox + oz * oz;
      if (square < clearance) {
        // #4703: only a probe inside the whole clearance asks how much of it
        // the verge takes, which is never more than all of it.
        if (!moved || span === 0) return false;
        const share = vergeShare(normals, segment, dx, dz, span, t);
        if (square < clearance * share * share) return false;
      }
    }
    return true;
  };
  for (let row = 0; row < centre.length; row += 1) {
    if (retraced[row] !== KEPT) continue;
    const point = centre[row] as CorridorPoint;
    const normalX = normals[row * 2] as number;
    const normalZ = normals[row * 2 + 1] as number;
    for (let side = 0; side < 2; side += 1) {
      const sign = side === 0 ? 1 : -1;
      const limit = reach[row * 2 + side] as number;
      const at = (lateral: number): boolean =>
        clearOf(point.x + normalX * lateral * sign, point.z + normalZ * lateral * sign);
      let previous = TERRAIN_COLUMN_OFFSETS[1] as number;
      for (let column = 2; column < COLUMNS; column += 1) {
        const offset = Math.min(TERRAIN_COLUMN_OFFSETS[column] as number, limit);
        if (at(offset)) {
          previous = offset;
          if (offset >= limit) break;
          continue;
        }
        let clear = previous;
        let blocked = offset;
        for (let step = 0; step < CLEAR_REACH_STEPS; step += 1) {
          const middle = (clear + blocked) / 2;
          if (at(middle)) clear = middle;
          else blocked = middle;
        }
        reach[row * 2 + side] = clear;
        break;
      }
    }
  }
  return reach;
}

/**
 * How far from a stretch of road its verge's foot stands, square to the
 * stretch, as a share of {@link ROAD_CLEARANCE_METRES}: `t` of the way along
 * the stretch that starts at point `segment` and runs `(dx, dz)` — #4703.
 *
 * A road is laid across its route's normals (`terrain.ts` §`corridorNormals`),
 * and coming up to a turnaround the far pass's drawn points are moved towards
 * the pass the rider is on while those normals stay the route's (#4594). So
 * where the moved points run at an angle to the route, up to 48° on
 * `reversalRoute(163)`, the road is drawn sheared: its verge's foot is 4.1 m
 * from the centreline ALONG the normal and only the cosine of the shear of
 * that square to the stretch, 3.5 m there. {@link clearReach} kept the other
 * pass's ground the whole 4.1 m from the centreline, so a strip up to 0.7 m
 * wide between the two verges had no ground: a hole beside the road 5 m from
 * the camera, 0.27 % of the view with the rider 34 m before a 163° turn,
 * which a sunk row's skirt stood behind until #4599 stopped drawing those.
 */
function vergeShare(
  normals: Float64Array,
  segment: number,
  dx: number,
  dz: number,
  span: number,
  t: number,
): number {
  const from = Math.abs(
    (normals[segment * 2] as number) * dz - (normals[segment * 2 + 1] as number) * dx,
  );
  const to = Math.abs(
    (normals[segment * 2 + 2] as number) * dz - (normals[segment * 2 + 3] as number) * dx,
  );
  return (from + (to - from) * t) / Math.sqrt(span);
}

/** {@link seamReach}'s: how far each row faces the way the row asked about does. Lent, #469. */
let lentFacing = new Float64Array(0);

/**
 * {@link seamReach}'s: the two ends of the run of drawn road each row is in, two numbers a
 * row, −1 where nothing is refused for lying past that end. Lent, #469. @see runEndsOf
 */
let lentRunEnds = new Int32Array(0);

/** {@link seamReach}'s: each stretch's first point, heading and length, five numbers a stretch. Lent, #469. */
let lentStretches = new Float64Array(0);

/**
 * How far out along each row's normal, each side, the ground stays nearer to
 * that row's own point of the road than to another leg of it whose ground
 * covers the rest — #2101. Two numbers a row, as {@link foldReach}'s, into
 * `out`; `Infinity` where no other leg does. And into `shallow`, the same for
 * another leg whose ground reaches the seam whether or not it covers the
 * rest, with that leg's road height there into `meets`.
 *
 * ⚠️ **What stops one leg's ground rising through another's.** On the inside
 * of a very sharp bend, and between a hairpin's legs, each leg's ground
 * reaches out across the other's: two sheets at two invented heights, since
 * the relief is keyed on the distance along the route, so where one stood
 * higher it rose through the other — seen on the owner's course leaving a
 * 143° bend. The seam is the line between the two legs, which both legs
 * find. {@link terrainCorridor} holds each leg's relief to
 * {@link RELIEF_SLOPE} times the distance to it — #1547's rule for a town's
 * edge — and moves each leg half the way to the other's road height
 * ({@link towardsSeam}), so the two meet on it at one height; and past it
 * sinks each leg's ground under the other's ({@link sunk}), drawing the
 * columns past it in towards it ({@link columnLaterals}). Nothing is taken
 * away, so the ground covers all it covered: cutting each leg back to the
 * line instead left sky where the other's ground did not reach. The reach,
 * the taper, the clearance and the draw calls are as they were.
 *
 * ⚠️ **A side only sinks under ground that is there**, or it would open a
 * pit where the overlap used to be. So a point `Q` of another leg takes over
 * only if all three hold:
 *
 * 1. **It is another leg**: the road there has turned through more than
 *    {@link SEAM_TURN_RADIANS} from the road here.
 * 2. **Its own ground reaches the seam**, by `reach` — the fold's, steadied,
 *    tapered and cleared of the road ({@link clearReach}).
 * 3. **Its ground covers the rest of this side's reach past the seam**: the
 *    rest of the ray runs to that leg's road, or to this side's reach, within
 *    the corridor along that leg and within its reach out from it. Past the
 *    two ends of the corridor there is no ground at all: measured, a leg cut
 *    back against the corridor's first rows left sky 40 m ahead of the camera
 *    at a 143° bend's apex. Where 1 and 2 hold and 3 does not, the side is
 *    held to the line and sunk no more than {@link SHALLOW_SINK_METRES} past
 *    it: the `shallow` answer. And from a row where 3 fails the sinking
 *    deepens only {@link SEAM_DEEPEN_PER_METRE} a metre along the road.
 *
 * And no seam nearer the road than {@link ROAD_CLEARANCE_METRES}: the other
 * road is then within twice that, which is `clearReach`'s, and it is where a
 * point-to-point route's rows, collapsed onto its first point, found a seam
 * at nought on the road ahead of them.
 *
 * Exact for the polyline, not probed. A point `t` out along the normal `n`
 * from the row's point `C` is as near a point `Q` as `C` is once
 * `t = |CQ|² / (2 n·CQ)`, and as `t` grows its distance to a stretch shrinks
 * no faster than `t` grows, so the first such `t` over a stretch is the least
 * of its two ends' and of the one where the stretch's own line comes within
 * `t`, if the foot then lies on the stretch. On a straight nothing answers.
 *
 * ⚠️ O(rows²): about 18 000 stretch-and-row pairs at the usual 135 rows,
 * nearly all refused on a sign or on the row's own reach. Allocates nothing.
 */
function seamReach(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  out: Float64Array,
  /** Where rules 1 and 2 hold and 3 does not: {@link SHALLOW_SINK_METRES}. */
  shallow: Float64Array,
  /** The other leg's road height at each `shallow` seam, in local metres. */
  meets: Float64Array,
  /** How much of each `shallow` seam holds. @see END_HOLD_FADE_METRES */
  holds: Float64Array,
  /** #1996: a row whose role is not `KEPT` is no leg at all, its ground not being drawn. */
  retraced: Uint8Array,
  /**
   * {@link RoadCorridor.retraced} — #1996: two passes of a road ridden twice
   * are one road, not two legs, so neither takes the other's ground over.
   */
  pass: Uint8Array,
  /** {@link turnOf} the corridor. */
  turned: number,
  /** {@link RoadCorridor.steadied}: the frame is at a turnaround, whether or not it hides a pass. */
  steadied: boolean,
): Float64Array {
  out.fill(Number.POSITIVE_INFINITY);
  shallow.fill(Number.POSITIVE_INFINITY);
  const last = centre.length - 1;
  // ⚠️ **Nothing to do unless the corridor turns past rule 1's angle**, which
  // is most frames of most rides: no two rows can face further apart than the
  // whole corridor turns, and that is a sum along it. Without this a build on
  // a straight road took 40 % longer, measured.
  if (!(turned > SEAM_TURN_RADIANS)) return out;
  // #4594: whether the frame holds two passes of one road, one of them not
  // drawn. Nothing that asks it is done in any other frame.
  const holdsTwoPasses = pass.includes(1);
  const isPastTheTurn = (holdsTwoPasses || steadied) && hasTurnedRound(centre, normals);
  // ⚠️ Where no pass is hidden, only past the turn: on the way to a hairpin of
  // 140° the line to the corridor's end is what keeps a bank off the far leg's
  // road (`landform.test.ts`: "over no bank beyond the bend").
  const ends = runEndsOf(retraced, pass, holdsTwoPasses || isPastTheTurn);
  if (lentFacing.length < centre.length) lentFacing = new Float64Array(centre.length);
  const facing = lentFacing;
  // #4970: each stretch's own numbers once, and not once a row.
  if (lentStretches.length < last * 5) lentStretches = new Float64Array(last * 5);
  const stretches = lentStretches;
  for (let segment = 0; segment < last; segment += 1) {
    const from = centre[segment] as CorridorPoint;
    const to = centre[segment + 1] as CorridorPoint;
    const ex = to.x - from.x;
    const ez = to.z - from.z;
    // A square root rather than `Math.hypot`, which returns a fresh number
    // every call: with it a build allocated enough to collect inside every
    // window `landform-levelling.test.ts` §"allocates no more" measures in.
    const length = Math.sqrt(ex * ex + ez * ez);
    stretches[segment * 5] = from.x;
    stretches[segment * 5 + 1] = from.z;
    stretches[segment * 5 + 2] = ex / length;
    stretches[segment * 5 + 3] = ez / length;
    stretches[segment * 5 + 4] = length;
  }
  for (let row = 0; row <= last; row += 1) {
    if (retraced[row] !== KEPT) continue;
    const point = centre[row] as CorridorPoint;
    const nx = normals[row * 2] as number;
    const nz = normals[row * 2 + 1] as number;
    // How far each row faces this one's way. First of all, since rule 1
    // refuses whatever faces within a right angle of it: on a bend that is
    // most of them, refused on one number (#4701).
    for (let k = 0; k <= last; k += 1) {
      facing[k] = (normals[k * 2] as number) * nx + (normals[k * 2 + 1] as number) * nz;
    }
    // #4594: and a side that leads away from a road this row stands on. @see awaySide
    const away = holdsTwoPasses ? awaySide(centre, normals, row, retraced, pass) : -1;
    // Every point but the row's own and the corridor's two ends.
    for (let k = 1; k < last; k += 1) {
      if ((facing[k] as number) > 0) continue;
      if (k === row || retraced[k] !== KEPT || pass[k] !== pass[row]) continue;
      const each = centre[k] as CorridorPoint;
      const dx = each.x - point.x;
      const dz = each.z - point.z;
      const outward = nx * dx + nz * dz;
      if (!(Math.abs(outward) > SEAM_EPSILON)) continue;
      const t = (dx * dx + dz * dz) / (2 * Math.abs(outward));
      if (!(t >= ROAD_CLEARANCE_METRES)) continue;
      const side = outward > 0 ? 0 : 1;
      if (side === away) continue;
      claim(
        centre,
        normals,
        reach,
        out,
        shallow,
        meets,
        holds,
        ends,
        isPastTheTurn,
        row,
        side,
        k,
        0,
        t,
      );
    }
    // Every stretch but the row's own two, either side of it.
    for (let segment = 0; segment < last; segment += 1) {
      // No stretch whose both ends face within a right angle of it.
      if (Math.min(facing[segment] as number, facing[segment + 1] as number) > 0) continue;
      if (segment === row || segment === row - 1) continue;
      if (retraced[segment] !== KEPT || retraced[segment + 1] !== KEPT) continue;
      if (pass[segment] !== pass[row] || pass[segment + 1] !== pass[row]) continue;
      const length = stretches[segment * 5 + 4] as number;
      if (!(length > SEAM_EPSILON)) continue;
      const fromX = stretches[segment * 5] as number;
      const fromZ = stretches[segment * 5 + 1] as number;
      const ux = stretches[segment * 5 + 2] as number;
      const uz = stretches[segment * 5 + 3] as number;
      // `offset` is the row's point off the stretch's line and `closing` how
      // fast walking out along the normal changes it; `foot0` and `drift` the
      // same for where the foot falls along the stretch.
      const offset = (point.x - fromX) * -uz + (point.z - fromZ) * ux;
      const closing = nx * -uz + nz * ux;
      const foot0 = (point.x - fromX) * ux + (point.z - fromZ) * uz;
      const drift = nx * ux + nz * uz;
      for (let side = 0; side < 2; side += 1) {
        if (side === away) continue;
        const sign = side === 0 ? 1 : -1;
        const rate = offset >= 0 ? 1 - closing * sign : 1 + closing * sign;
        if (!(rate > SEAM_EPSILON)) continue;
        const t = Math.abs(offset) / rate;
        if (!(t >= ROAD_CLEARANCE_METRES)) continue;
        const foot = foot0 + t * drift * sign;
        if (!(foot >= 0 && foot <= length)) continue;
        claim(
          centre,
          normals,
          reach,
          out,
          shallow,
          meets,
          holds,
          ends,
          isPastTheTurn,
          row,
          side,
          segment,
          foot / length,
          t,
        );
      }
    }
  }
  return out;
}

/**
 * The two ends of the run of drawn road each row is in, into
 * {@link lentRunEnds} — #4594: a run is rows one after another that are all
 * ground of their own and all of one pass. −1 at the corridor's own two ends
 * unless the frame is `atATurnaround` — it holds two passes of one road, or
 * since #4605 is just past a turn it hides no pass of (`RoadCorridor.steadied`)
 * — so every other frame's seams are as they were.
 */
function runEndsOf(roles: Uint8Array, pass: Uint8Array, atATurnaround: boolean): Int32Array {
  const rows = roles.length;
  if (lentRunEnds.length < rows * 2) lentRunEnds = new Int32Array(rows * 2);
  const ends = lentRunEnds;
  const joined = (row: number, next: number): boolean =>
    roles[next] === roles[row] && pass[next] === pass[row];
  for (let row = 0; row < rows; row += 1) {
    const from = row === 0 ? (atATurnaround ? 0 : -1) : row;
    ends[row * 2] = row > 0 && joined(row, row - 1) ? (ends[row * 2 - 2] as number) : from;
  }
  for (let row = rows - 1; row >= 0; row -= 1) {
    const to = row === rows - 1 ? (atATurnaround ? row : -1) : row;
    ends[row * 2 + 1] = row + 1 < rows && joined(row, row + 1) ? (ends[row * 2 + 3] as number) : to;
  }
  return ends;
}

/**
 * The side of `row` that leads away from a stretch of road running the other
 * way that the row stands on, or −1 where it stands on none — #4594.
 *
 * ⚠️ **Two passes laid on one place are one road, not two legs.** Coming up
 * to a turnaround the far pass's drawn points are moved onto the rider's pass
 * (`terrain.ts` §`towardTheRidersPass`) and laid across their own normals, a
 * few degrees off the rider's. Walking out from such a point, away from the
 * road beside it, that road's line comes to be as near as the point itself
 * only because of those few degrees: 18 m out at 165°, 1 m from the pass
 * change, where the whole hillside past the turn was then held to the road's
 * height for some frames, and stood 10 m higher on the next.
 */
function awaySide(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  row: number,
  roles: Uint8Array,
  pass: Uint8Array,
): number {
  const point = centre[row] as CorridorPoint;
  const nx = normals[row * 2] as number;
  const nz = normals[row * 2 + 1] as number;
  for (let segment = 0; segment + 1 < centre.length; segment += 1) {
    if (
      !((lentFacing[segment] as number) < SEAM_TURN_COSINE) ||
      !((lentFacing[segment + 1] as number) < SEAM_TURN_COSINE) ||
      roles[segment] !== KEPT ||
      roles[segment + 1] !== KEPT ||
      pass[segment] !== pass[row] ||
      pass[segment + 1] !== pass[row]
    ) {
      continue;
    }
    const ux = lentStretches[segment * 5 + 2] as number;
    const uz = lentStretches[segment * 5 + 3] as number;
    const fromX = point.x - (lentStretches[segment * 5] as number);
    const fromZ = point.z - (lentStretches[segment * 5 + 1] as number);
    const foot = fromX * ux + fromZ * uz;
    if (!(foot >= 0 && foot <= (lentStretches[segment * 5 + 4] as number))) continue;
    const offset = fromZ * ux - fromX * uz;
    if (!(Math.abs(offset) < ROAD_CLEARANCE_METRES)) continue;
    return offset * (nz * ux - nx * uz) > 0 ? 0 : 1;
  }
  return -1;
}

/**
 * How far apart, in radians, the two most different ways a corridor's rows
 * face are: a sum along it, each row's into `sums`.
 */
function turnOf(normals: Float64Array, rows: number, sums: Float64Array): number {
  sums[0] = 0;
  let turned = 0;
  let least = 0;
  let most = 0;
  for (let row = 1; row < rows; row += 1) {
    const ax = normals[(row - 1) * 2] as number;
    const az = normals[(row - 1) * 2 + 1] as number;
    const bx = normals[row * 2] as number;
    const bz = normals[row * 2 + 1] as number;
    turned += Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
    least = Math.min(least, turned);
    most = Math.max(most, turned);
    sums[row] = turned;
  }
  return most - least;
}

/**
 * A point of another leg's claim on `row`'s `side` from `t` out, written to
 * whichever of {@link seamReach}'s answers it beats.
 */
function claim(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  seams: Float64Array,
  shallow: Float64Array,
  meets: Float64Array,
  holds: Float64Array,
  ends: Int32Array,
  isPastTheTurn: boolean,
  row: number,
  side: number,
  k: number,
  share: number,
  t: number,
): void {
  const at = row * 2 + side;
  // Nothing past the side's own reach is any claim at all; and a claim no
  // nearer than both answers so far changes neither.
  if (!(t < (reach[at] as number))) return;
  if (!(t < (shallow[at] as number)) && !(t < (seams[at] as number))) return;
  const hold = runEndHold(centre, normals, ends, isPastTheTurn, row, side, k, t);
  if (hold === 0) return;
  const grade = takesOver(centre, normals, reach, row, side, k, share, t);
  if (grade === OVER && t < (seams[at] as number)) seams[at] = t;
  if (grade !== NOT_OVER && t < (shallow[at] as number)) {
    shallow[at] = t;
    holds[at] = hold;
    const from = centre[k] as CorridorPoint;
    const to = centre[Math.min(centre.length - 1, k + 1)] as CorridorPoint;
    meets[at] = from.y + (to.y - from.y) * share;
  }
}

/**
 * How much the seam `t` out on `row`'s `side`, claimed by a point of the run
 * of drawn road that row `k` is in, holds the ground to the line between the
 * two legs — #4594: nought past an end of that run, where the end is as near
 * the seam as the point that claims it, and 1 anywhere else but near the
 * corridor's own start past the turn. @see END_HOLD_FADE_METRES
 *
 * ⚠️ **What made the hills jump up and down coming up to a turnaround.** The
 * far pass's road is drawn from where the corridor's start stops hiding it, or
 * from where the two passes part. Its first drawn row is beside the rider's own
 * pass or behind it, on the same road, not across any ground from it: the line
 * between the two runs ACROSS the road and out over the fields, tens or
 * hundreds of metres from it. Taken as the line between two legs it held the
 * relief of that whole side to the road's height, for
 * {@link SEAM_CREST_FADE_METRES} along the road; and which rows it reached
 * turned on where the rows fell, so it came and went every metre or two. A
 * hillside 60 m ahead fell 9.3 m in one frame and stood up again in another.
 *
 * The line between two legs is drawn by points that face each other. One that
 * is nearest the END of a run faces nothing: past it there is no road, and no
 * ground of that leg to give way to.
 */
function runEndHold(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  ends: Int32Array,
  isPastTheTurn: boolean,
  row: number,
  side: number,
  k: number,
  t: number,
): number {
  let hold = 1;
  const point = centre[row] as CorridorPoint;
  const out = side === 0 ? t : -t;
  const x = point.x + (normals[row * 2] as number) * out;
  const z = point.z + (normals[row * 2 + 1] as number) * out;
  for (let each = 0; each < 2; each += 1) {
    const end = ends[k * 2 + each] as number;
    if (end < 0) continue;
    const dx = (centre[end] as CorridorPoint).x - x;
    const dz = (centre[end] as CorridorPoint).z - z;
    if (dx * dx + dz * dz <= t * t * (1 + RUN_END_ROUNDING)) return 0;
    // The corridor's start, beside the rider now and going along with them.
    if (end === 0 && isPastTheTurn) {
      hold = Math.min(1, (Math.sqrt(dx * dx + dz * dz) - t) / END_HOLD_FADE_METRES);
    }
  }
  return hold;
}

/**
 * How much nearer a seam the leg that claims it must be than the corridor's
 * start is for the seam to hold all it holds, in metres: **40** — #4594.
 *
 * ⚠️ **What stopped a hillside standing up in one frame after a sharp turn.**
 * Past a turnaround the corridor starts on the pass just ridden, beside the
 * rider's, and its start goes along it as they ride away. The last row with a
 * seam lost it from one frame to the next, and with it went the hold on the
 * relief for {@link SEAM_CREST_FADE_METRES} of road and the line the ground is
 * sunk from: 24 m past a 167° turn a hillside 85 m off rose 10 m in a frame,
 * and 20 m past a 168° one 12.8 m. So a seam lets go of both as the start
 * comes up to it. At 20 m it was measured too: nearly twice as many places
 * moved by more than half a metre in a frame.
 */
const END_HOLD_FADE_METRES = 40;

/**
 * How far out a seam's line goes as half of its hold is let go, in metres:
 * **30** — #4594. All of it gone, there is no line.
 */
const END_HOLD_LINE_METRES = 30;

/**
 * The line each side is held to from its seam in `shallow`, into `out`: the
 * seam itself where all of it holds, and further out the less of it does.
 * @see END_HOLD_FADE_METRES
 */
function heldLines(shallow: Float64Array, holds: Float64Array, out: Float64Array): Float64Array {
  for (let index = 0; index < out.length; index += 1) {
    const seam = shallow[index] as number;
    if (!Number.isFinite(seam)) {
      out[index] = seam;
      continue;
    }
    const hold = holds[index] as number;
    out[index] = seam + (END_HOLD_LINE_METRES * (1 - hold)) / hold;
  }
  return out;
}

/** How much of a square {@link runEndHold} gives to rounding: an end is as near as itself. */
const RUN_END_ROUNDING = 1e-9;

/**
 * Whether the point `share` of the way from point `k` of the road to the next
 * takes over `row`'s `side` from `t` out — {@link seamReach}'s rules 1 to 3.
 */
function takesOver(
  centre: readonly CorridorPoint[],
  normals: Float64Array,
  reach: Float64Array,
  row: number,
  side: number,
  k: number,
  share: number,
  t: number,
): typeof NOT_OVER | typeof SHALLOW | typeof OVER {
  const last = centre.length - 1;
  const point = centre[row] as CorridorPoint;
  const from = centre[k] as CorridorPoint;
  const ahead = Math.min(last, k + 1);
  const to = centre[ahead] as CorridorPoint;
  const along = from.along + (to.along - from.along) * share;
  const sign = side === 0 ? 1 : -1;
  const nx = (normals[row * 2] as number) * sign;
  const nz = (normals[row * 2 + 1] as number) * sign;
  // That leg's own normal there, and its heading: `(z, −x)` of the normal.
  let mx = (normals[k * 2] as number) * (1 - share) + (normals[ahead * 2] as number) * share;
  let mz =
    (normals[k * 2 + 1] as number) * (1 - share) + (normals[ahead * 2 + 1] as number) * share;
  const length = Math.sqrt(mx * mx + mz * mz);
  if (!(length > SEAM_EPSILON)) return NOT_OVER;
  mx /= length;
  mz /= length;
  // 1. Another leg: the road there has turned past {@link SEAM_TURN_RADIANS}
  // from the road here.
  const turned = (normals[row * 2] as number) * mx + (normals[row * 2 + 1] as number) * mz;
  if (!(turned < SEAM_TURN_COSINE)) return NOT_OVER;
  const qx = from.x + (to.x - from.x) * share;
  const qz = from.z + (to.z - from.z) * share;
  // Where this row's ray is against that leg: `across` out from its road and
  // `down` along it, each a value at the row's point and a rate per metre out.
  const across0 = (point.x - qx) * mx + (point.z - qz) * mz;
  const acrossRate = nx * mx + nz * mz;
  const down0 = (point.x - qx) * mz - (point.z - qz) * mx;
  const downRate = nx * mz - nz * mx;
  const across = across0 + t * acrossRate;
  const facing = across >= 0 ? 0 : 1;
  const theirs =
    (reach[k * 2 + facing] as number) * (1 - share) + (reach[ahead * 2 + facing] as number) * share;
  // 2. That leg's ground reaches the seam.
  if (!(t <= theirs + SEAM_SLACK_METRES)) return NOT_OVER;
  // 3. And the rest of the ray: to that leg's road if it runs towards it,
  // else to this side's own reach and no further out than that leg reaches,
  // and in either case beside the corridor rather than past one of its ends.
  const ours = reach[row * 2 + side] as number;
  const approaching = across * acrossRate < 0;
  const stop = approaching ? Math.min(ours, -across0 / acrossRate) : ours;
  if (!approaching && !(Math.abs(across0 + stop * acrossRate) <= theirs + SEAM_SLACK_METRES)) {
    return SHALLOW;
  }
  const end = along + down0 + stop * downRate;
  return end >= (centre[0] as CorridorPoint).along && end <= (centre[last] as CorridorPoint).along
    ? OVER
    : SHALLOW;
}

/** {@link takesOver}'s answers: no, as far as rule 2, all three rules. */
const NOT_OVER = 0;
const SHALLOW = 1;
const OVER = 2;

/**
 * How far the road must have turned between a row and a point of it for that
 * point to be ANOTHER LEG, in radians: **3π/4**, 135° — #2101. @see seamReach
 *
 * ⚠️ **What scopes #2101 to very sharp bends.** The owner's bend was 143°,
 * and between the legs of a bend that sharp, and of a hairpin, the two
 * grounds face each other across a narrow wedge. A point of the row's own
 * bend, turned through less, is the fold's ({@link foldReach}); and the legs
 * of a right angle, or of the 100° and 120° bends of `plannerRoute`, are as
 * they were before #2101. Measured by the normals rather than the distance
 * along the road: on a circle every point of the arc is as near the bend's
 * centre as the row is, so no distance along it tells the legs from the arc,
 * where the angle does.
 */
const SEAM_TURN_RADIANS = (3 * Math.PI) / 4;

/** {@link SEAM_TURN_RADIANS}' cosine, which the normals' dot product is compared with. */
const SEAM_TURN_COSINE = Math.cos(SEAM_TURN_RADIANS);

/**
 * How fast a leg's ground sinks past its seam, under the other leg's, in
 * metres a metre once {@link sunk} has rounded in: **0.5** — #2101.
 *
 * Under the other leg's ground, which within its own seam is held to
 * {@link RELIEF_SLOPE} a metre from the line, by nearly three times that
 * margin. Not steeper: where the seam moves a few metres between two rows
 * that converge on the inside of a bend, a sink of 1 stood a triangle at
 * |ny| 0.10 — the wall #2096's test refuses near the road.
 */
const SEAM_SINK_PER_METRE = 0.5;

/**
 * The most a side sinks past a seam where the other leg's ground does not
 * cover the rest of it, in metres: **1** — #2101. @see seamReach
 *
 * ⚠️ Where rule 3 fails — the rest of the ray runs past one end of the
 * corridor, where the other leg has no ground — sinking all the way would
 * open a pit there. Not sinking at all left the other leg standing up to
 * 1.2 m over this one's, measured leaving a 143° bend, where the other leg's
 * first rows are the corridor's. Held to the road's height at the seam and a
 * metre under it past, it is under the other leg's ground near the line and
 * a metre's dip in the open past the corridor's end.
 */
const SHALLOW_SINK_METRES = 1;

/**
 * How far a side's ground is sunk `past` metres beyond its seam: none at the
 * seam, and no slope there either, rising to `rate` metres a metre over the
 * first {@link SEAM_SOFT_METRES} or so — {@link SEAM_SINK_PER_METRE}, and
 * more where the two legs' roads are at different heights. @see seamReach
 *
 * ⚠️ **Rounded, so the ground a rider sees does not dip at the line.** The
 * triangles that span the seam are drawn between a column before it and one
 * past it; sunk at the full rate from the line, they sloped the visible side
 * down towards it, and `ground-blob.ts` carried that slope from a tree's
 * foot to its shadow and laid the shadow on the sunk sheet under the other
 * leg's ground.
 */
function sunk(past: number, rate: number): number {
  return past > 0 ? (rate * past * past) / (past + SEAM_SOFT_METRES) : 0;
}

/**
 * How much of the way to the seam's meeting height a side's ground is moved,
 * at `lateral` out with its seam at `seam`: none `from` the road in, all of
 * it at the seam and past it — #2101. @see seamReach
 *
 * ⚠️ **What makes two legs at different heights meet.** On a climbing bend
 * the other leg's road is higher or lower than this one's — 14 m, a 25 m
 * hairpin's legs at 4 % — so holding each leg's relief to nought at the line
 * left a step as tall between them. Each moves its share of the difference,
 * from nothing at `from` to all of it at the line, where they then meet; the
 * road and the ground beside it are where they were. Since the owner's ruling
 * of 2026-11-03 a side lowered starts at the verge's foot rather than the
 * clear band's edge, and the shares follow the widths ({@link meetingRises}).
 */
function towardsSeam(lateral: number, seam: number, from: number): number {
  // A side raised from the clear band's edge, never inside it: rule 2 of
  // this file's header, nothing above the road within it, holds whatever the
  // other leg's height. A side lowered from the verge's foot, which rule 2
  // allows.
  if (!(seam > from) || !(lateral > from)) return 0;
  return Math.min(1, (lateral - from) / (seam - from));
}

/** Over about how far past a seam the sinking rounds in, in metres: **4**. @see sunk */
const SEAM_SOFT_METRES = 4;

/** Below this a length or a product in {@link seamReach} is taken as none: a micrometre. */
const SEAM_EPSILON = 1e-6;

/** How far past its own reach another leg's ground still counts as reaching a point: 1 cm. */
const SEAM_SLACK_METRES = 1e-2;

/**
 * How fast the ground's reach may change from one row to the next, in metres
 * of reach per metre of road between them: **2** — #2096.
 *
 * ⚠️ **What stops a fold standing up as a wall.** On a folded row every outer
 * column collapses onto one point, and until #2096 the row two metres on could
 * reach the full 420 m again: the triangles between the two then lay in one
 * cross-section's plane, nearly vertical, as tall as the invented relief on
 * that row (up to {@link RELIEF_MAX_METRES}) — a flat green wall beside the
 * road after a sharp bend, with the grass smeared down it. Capping the change
 * tapers the ground back out over many rows instead, so no two neighbouring
 * rows' outer columns stand far enough apart for a triangle between them to
 * stand up. 2 is the issue's upper bound, chosen because it gives back the
 * most ground: a fold at 20 m reaches 420 m again 200 m of road later.
 */
export const REACH_TAPER_PER_METRE = 2;

/**
 * Each row's reach, no further than {@link REACH_TAPER_PER_METRE} times the
 * road between it and ANY other row past that row's own, in place.
 *
 * ⚠️ **It runs BEFORE {@link clearReach}, and must.** Taking reach away moves
 * a collapsed vertex to a lateral nobody probed, and the far leg of a hairpin
 * can lie between two columns that are both clear: run after `clearReach`, the
 * outer columns collapsed onto its tarmac, 8.6 m above it (#2097's review).
 * `clearReach` probes `min(offset, limit)`, so on the tapered reach it vouches
 * for the very laterals the ground is built at. Only the fold's bound survives
 * a decrease on its own; the clearance is re-established by running after.
 *
 * One pass forward and one back is the whole of it: on a chain of rows the
 * least of `reach[j] + k · (road from j to r)` over every `j` is what the two
 * passes leave, because the road between two rows is the sum of the gaps
 * between them.
 */
function tapered(centre: readonly CorridorPoint[], reach: Float64Array): Float64Array {
  const rows = reach.length / 2;
  // Each gap is asked by both passes, once per row: about 135 hypots, not worth a store.
  const gap = (row: number): number => {
    const from = centre[row] as CorridorPoint;
    const to = centre[row + 1] as CorridorPoint;
    return REACH_TAPER_PER_METRE * Math.hypot(to.x - from.x, to.z - from.z);
  };
  for (let row = 1; row < rows; row += 1) {
    const most = gap(row - 1);
    for (let side = 0; side < 2; side += 1) {
      const at = row * 2 + side;
      reach[at] = Math.min(reach[at] as number, (reach[at - 2] as number) + most);
    }
  }
  for (let row = rows - 2; row >= 0; row -= 1) {
    const most = gap(row);
    for (let side = 0; side < 2; side += 1) {
      const at = row * 2 + side;
      reach[at] = Math.min(reach[at] as number, (reach[at + 2] as number) + most);
    }
  }
  return reach;
}

/** `reach`, copied into `out`, and `reach` returned. */
function keptFolds(reach: Float64Array, out: Float64Array): Float64Array {
  out.set(reach);
  return reach;
}

/**
 * Each row's reach, no further than either neighbour's — an erosion over the
 * rows, per side.
 *
 * ⚠️ **The erosion is what stops a quad twisting where a reach changes.** A
 * row stopped short beside a row that was not makes a quad whose outer edge
 * runs back past its inner one, and that triangle turns over: wound towards
 * the ground and culled — a hole — or overlapping the one beside it. On a 25 m
 * hairpin the reaches alone left one such triangle; taking the least of three
 * rows removes it, at the cost of stopping the ground one row early either side
 * of a bend. It is also what carries {@link foldReach}'s limit, written on a
 * pair's first row, to the pair's second.
 *
 * It runs before {@link tapered}, which must see the reach it carries to a
 * pair's second row, and both before {@link clearReach}, which then vouches
 * for the laterals the ground is built at.
 */
function steadied(reach: Float64Array, out: Float64Array): Float64Array {
  const rows = reach.length / 2;
  for (let row = 0; row < rows; row += 1) {
    for (let side = 0; side < 2; side += 1) {
      const at = (index: number): number =>
        reach[Math.min(rows - 1, Math.max(0, index)) * 2 + side] as number;
      out[row * 2 + side] = Math.min(at(row - 1), at(row), at(row + 1));
    }
  }
  return out;
}

/**
 * The last index list built, and the row count it was built for.
 *
 * ⚠️ **Borrowed, not owned**, exactly as `terrain.ts` §`roadIndices` lends the
 * road's: for a corridor of one shape the list is identical frame after frame,
 * and rebuilding 6 624 indices sixty times a second is an allocation on the
 * thread GATT notifications arrive on (#240's NFR-2/NFR-3). The renderer copies
 * what it is handed and nothing mutates it.
 */
let lastIndices: { readonly rows: number; readonly indices: Uint32Array } | undefined;

/** Innermost band first, both sides and every row, then the next band out. */
function terrainIndices(rows: number): Uint32Array {
  if (lastIndices !== undefined && lastIndices.rows === rows) {
    return lastIndices.indices;
  }
  const perRow = COLUMNS * 2;
  const indices = new Uint32Array(Math.max(0, rows - 1) * 2 * TERRAIN_BANDS * 6);
  let at = 0;
  for (let band = 0; band < TERRAIN_BANDS; band += 1) {
    for (let side = 0; side < 2; side += 1) {
      for (let row = 0; row + 1 < rows; row += 1) {
        const a = row * perRow + side * COLUMNS + band;
        const b = a + 1;
        const c = a + perRow;
        const d = c + 1;
        // ⚠️ **Wound per side, so every triangle faces UP.** The two sides are
        // mirror images — the columns run one way on one and the other way on
        // the other —
        // so one winding for both puts one side's faces towards the ground,
        // where a front-face-culled material does not draw them at all. The
        // first browser run of #458 found exactly that: the left hillside hid
        // nothing, because it was not there. `landform.test.ts` §"faces every
        // triangle up" holds the order to it.
        if (side === 0) {
          indices.set([a, b, c, b, d, c], at);
        } else {
          indices.set([a, c, b, b, c, d], at);
        }
        at += 6;
      }
    }
  }
  lastIndices = { rows, indices };
  return indices;
}

/**
 * Upward unit normals from the height grid: across the columns and along the
 * rows, one step either side, crossed.
 */
function gridNormals(
  vertices: Float32Array,
  rows: number,
  normals: Float32Array,
  /**
   * {@link retracedGround}'s roles, where there are any — #1996: a row is
   * read against no neighbour that is not drawn with it. A drawn row beside
   * a cap or a sunk row takes the one-sided difference, a cap beside a sunk
   * row likewise, and a sunk row faces up.
   */
  roles?: Uint8Array,
): void {
  const perRow = COLUMNS * 2;
  const along = (row: number, by: number): number => {
    const next = Math.min(rows - 1, Math.max(0, row + by));
    if (roles === undefined) return next;
    const role = roles[row] as number;
    const theirs = roles[next] as number;
    return theirs === SUNK || (role === KEPT && theirs !== KEPT) ? row : next;
  };
  // Vertex `(row, side, column)` starts at `(row · perRow + side · COLUMNS +
  // column) · 3`. Written out as offsets rather than through a helper, and the
  // length taken as a square root rather than `Math.hypot`, since #569: this
  // runs on every vertex of the ground every frame, and #543 nearly tripled
  // the rows.
  for (let row = 0; row < rows; row += 1) {
    const back = along(row, -1) * perRow;
    const ahead = along(row, 1) * perRow;
    const here = row * perRow;
    for (let side = 0; side < 2; side += 1) {
      const sideOffset = side * COLUMNS;
      for (let column = 0; column < COLUMNS; column += 1) {
        const inner = (here + sideOffset + Math.max(0, column - 1)) * 3;
        const outer = (here + sideOffset + Math.min(COLUMNS - 1, column + 1)) * 3;
        const before = (back + sideOffset + column) * 3;
        const after = (ahead + sideOffset + column) * 3;
        const ax = (vertices[after] as number) - (vertices[before] as number);
        const ay = (vertices[after + 1] as number) - (vertices[before + 1] as number);
        const az = (vertices[after + 2] as number) - (vertices[before + 2] as number);
        const cx = (vertices[outer] as number) - (vertices[inner] as number);
        const cy = (vertices[outer + 1] as number) - (vertices[inner + 1] as number);
        const cz = (vertices[outer + 2] as number) - (vertices[inner + 2] as number);
        let nx = ay * cz - az * cy;
        let ny = az * cx - ax * cz;
        let nz = ax * cy - ay * cx;
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
        const at = (here + sideOffset + column) * 3;
        if (!(length > 0)) {
          // A collapsed cross-section — behind the start of a point-to-point
          // route, where every row is the same point. Straight up is what a
          // surface there would face. ⚠️ All three written: the array is
          // lent again every frame (#469), so an unwritten component holds
          // whatever the last frame put there rather than a zero.
          normals[at] = 0;
          normals[at + 1] = 1;
          normals[at + 2] = 0;
          continue;
        }
        const up = ny >= 0 ? 1 : -1;
        nx = (nx / length) * up;
        ny = (ny / length) * up;
        nz = (nz / length) * up;
        normals[at] = nx;
        normals[at + 1] = ny;
        normals[at + 2] = nz;
      }
    }
  }
}

function smoothstep01(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}
