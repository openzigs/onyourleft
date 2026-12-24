// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The small things on the ground beside the road — #4642, and #631's
 * measurement settled: grass tufts, wild flowers, fallen leaves and small
 * stones close to the rider, fading out with distance, in the realistic
 * world. The ground there was a photograph of grass and nothing stood on it.
 *
 * ## What is drawn: cards, and why
 *
 * A piece is a **card**: one quad of two triangles wearing one tile of a
 * small picture this file paints ({@link coverAtlas}), cut out by its alpha. A
 * tuft's card stands; a card of leaves or of stones lies on the ground. Each
 * card shows a whole tuft, a cluster of flower heads or a scatter of leaves,
 * so a frame's {@link GROUND_COVER_MAX} cards read as some thousands of
 * blades, and they are **one instanced draw call**
 * (`three-renderer.ts` §`GroundCoverBelt`).
 *
 * ⚠️ **Why 460 cards and not more.** `realistic-budget.ts`
 * §`REALISTIC_FRAME_TRIANGLES` (300 000) had 936 triangles left with every
 * term at its ceiling (`realistic-budget.test.ts` §"#3494"), and #4642's scope
 * raises no budget. 460 cards are 920 triangles. A card is what makes that
 * enough: three blades modelled as triangles would have been 300 tufts.
 *
 * ⚠️ **No file is added.** The picture is painted here from seeded numbers,
 * as the world's generated trees are grown in code, so there is no model, no
 * photograph and no licence to record.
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
 * ## How it fades: by the road between it and the rider
 *
 * Every piece has a reach of its own ({@link coverReach}), from
 * {@link COVER_REACH_METRES}' least to its most, and shrinks into its own
 * foot from {@link COVER_FADE_FROM} of that reach to all of it
 * ({@link coverScale}), measured along the road from the rider. So the detail
 * thins out a piece at a time with no ring where it ends, and a piece joins
 * the frame's list only while it is still nothing ({@link coverListed}).
 * Behind the rider a metre counts as {@link COVER_BEHIND_STRETCH}.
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
 * {@link coverShown}: flowers until autumn, fallen leaves in it, more dry
 * grass as the year goes on, and little of anything under snow.
 *
 * Pure: no three, no DOM, no clock.
 */

import type { RouteProfile } from '@onyourleft/domain';

import type { LandClass, LandClassMask } from './land-class';
import type { TerrainMesh } from './landform';
import { TERRAIN_COLUMN_OFFSETS } from './landform';
import type { LinearColour } from './realistic-light';
import type { Nature } from './season';
import { sceneryAnchor } from './scenery-anchor';
import { slotHash, uniformFrom } from './seeded';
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

/** What a candidate may become. The season decides the rest. @see coverShown */
export const COVER_FAMILIES = ['grass', 'flower', 'leaf', 'stone'] as const;

/** One of {@link COVER_FAMILIES}. */
export type CoverFamily = (typeof COVER_FAMILIES)[number];

/**
 * The picture's tiles, in the order they lie in it, {@link COVER_ATLAS_COLUMNS}
 * to a row from the bottom: two green tufts, a dry one with seed heads, three
 * flowers, the fallen leaves and the stones.
 */
export const COVER_TILES = [
  'tuft',
  'tuft-broad',
  'tuft-dry',
  'flowers-white',
  'flowers-yellow',
  'flowers-violet',
  'leaves',
  'stones',
] as const;

/** One of {@link COVER_TILES}. */
export type CoverTile = (typeof COVER_TILES)[number];

/** The tiles that lie on the ground; every other stands. */
export const LYING_TILES: ReadonlySet<CoverTile> = new Set(['leaves', 'stones']);

/**
 * How a land class's candidates divide between the families, and how many of
 * them it keeps at all — this project's own numbers, for the owner's pictures
 * to settle.
 *
 * - Open country (farmland, unmapped and unclassed ground): mostly grass.
 * - A wood: half the grass, and most of the leaves.
 * - A park: mown, so shorter grass ({@link COVER_HEIGHT_SHARE}), and daisies.
 * - Built-up land: **0.4** of the pieces, the maintainer's "fewer pieces in a
 *   street of houses than in open country".
 * - Bare ground: stones only, and none on ice, sand or paving
 *   ({@link BARE_WITHOUT_STONES}).
 * - Water: nothing.
 */
export const COVER_MIX: Readonly<
  Record<LandClass, { readonly keep: number; readonly shares: readonly number[] }>
> = {
  unknown: { keep: 1, shares: [0.6, 0.18, 0.14, 0.08] },
  other: { keep: 1, shares: [0.6, 0.18, 0.14, 0.08] },
  farmland: { keep: 1, shares: [0.62, 0.2, 0.1, 0.08] },
  wood: { keep: 1, shares: [0.36, 0.08, 0.46, 0.1] },
  park: { keep: 0.8, shares: [0.44, 0.24, 0.26, 0.06] },
  'built-up': { keep: 0.4, shares: [0.48, 0.1, 0.32, 0.1] },
  bare: { keep: 0.5, shares: [0, 0, 0, 1] },
  water: { keep: 0, shares: [1, 0, 0, 0] },
};

/** How tall a class's standing pieces are, as a share of open country's: a park's grass is mown. */
export const COVER_HEIGHT_SHARE: Readonly<Partial<Record<LandClass, number>>> = {
  park: 0.6,
  'built-up': 0.7,
};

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
 * How many candidates a chunk has, both sides together: **60**, seven and a
 * half a metre a side — as many as open country can list without one being
 * left out (`ground-cover.test.ts` holds that it lists 434 of the 460).
 */
export const COVER_CHUNK_CANDIDATES = 60;

/**
 * How far from the road's edge a piece's middle stands, in metres: from
 * **0.35** to **8**, and most of them near the edge
 * ({@link coverOffset}): the verge and the first metres of grass are what a
 * rider looks at.
 */
export const COVER_BAND_METRES: readonly [number, number] = [0.35, 8];

/**
 * Inside this far of the road's edge, in metres, nothing lies flat and
 * nothing flowers: **0.9**, the verge of earth and gravel
 * (`ground-blend.ts` §`VERGE_BLEND_METRES`), which falls away from the road
 * (`landform.ts` §`VERGE_DROP_METRES`). What stands there is grass.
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

/** The share of its reach at which a piece begins to shrink: **0.55**. */
export const COVER_FADE_FROM = 0.55;

/**
 * How many metres ahead a metre behind the rider counts as: **4**, so the
 * detail behind reaches no further than the camera, which follows the rider,
 * sees of it (7.5 m at the most).
 */
export const COVER_BEHIND_STRETCH = 4;

/**
 * How far either way a standing card is turned from square to the road, in
 * radians: **0.7**, forty degrees.
 *
 * ⚠️ **Square to the road, and not to the camera.** A card turned to face the
 * camera swivels as the rider passes it, which is the crawling #4642's scope
 * rules out; a card turned any way at all is seen edge-on a third of the
 * time, a line and not a tuft. The rider looks along the road, so a card
 * across it faces them near enough, and it never moves.
 */
export const COVER_FACING_SPREAD = 0.7;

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
  /**
   * Which way it is turned, in radians: the card's width runs along
   * `(cos yaw, sin yaw)` on the ground's `x` and `z`. @see COVER_FACING_SPREAD
   */
  readonly yaw: number;
  /** A standing piece's width, or a lying one's side, in metres. */
  readonly width: number;
  /** A standing piece's height in metres. */
  readonly height: number;
  /** How much road from the rider it is still drawn at. @see coverReach */
  readonly reach: number;
  /** A number in [0, 1) of its own, for the season's share and its tint. */
  readonly roll: number;
}

/** A length of road's pieces. */
export interface CoverChunk {
  /** Which length: `floor(along / COVER_CHUNK_METRES)`. */
  readonly index: number;
  readonly pieces: readonly CoverPiece[];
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
} as const;

/** Where on the route a reading is: wrapped on a loop, and itself on a road that is not one. */
function wrapped(profile: RouteProfile, along: number): number {
  const lap: number = profile.totalDistance;
  if (!profile.loop || !(lap > 0)) return along;
  return ((along % lap) + lap) % lap;
}

/**
 * How far from the road's edge a candidate's middle stands, from a number
 * `u` in [0, 1): the square of it across {@link COVER_BAND_METRES}, so half
 * of them stand in the nearest quarter of the band.
 */
export function coverOffset(u: number): number {
  const [from, to] = COVER_BAND_METRES;
  return from + (to - from) * u * u;
}

/**
 * How much road from the rider a piece is drawn at, from a number `u` in
 * [0, 1): {@link COVER_REACH_METRES}' least and, by the square of `u`, up to
 * its most. So every piece is drawn inside eight metres and one in four past
 * nineteen, and the detail thins with distance without an edge.
 */
export function coverReach(u: number): number {
  const [least, most] = COVER_REACH_METRES;
  return least + (most - least) * u * u;
}

/**
 * How far the rider is from a piece `ahead` metres of road in front of them
 * (behind, where it is under 0), as the fade counts it.
 * @see COVER_BEHIND_STRETCH
 *
 * @test-facing a step of {@link coverScale}, the shader's arithmetic written again; the product runs the GLSL
 */
export function coverDistance(ahead: number): number {
  return ahead >= 0 ? ahead : -ahead * COVER_BEHIND_STRETCH;
}

/**
 * How large a piece of reach `reach` is drawn with `ahead` metres of road to
 * it, 0 to 1: whole to {@link COVER_FADE_FROM} of its reach and nothing at
 * its reach.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_SCALE_GLSL} to it, and the suites that ask how large a piece is drawn read it; the product runs the GLSL
 */
export function coverScale(ahead: number, reach: number): number {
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
 * {@link coverScale} in GLSL: `float oylCoverScale( float ahead, float reach )`.
 * `max( ahead, -ahead * stretch )` is {@link coverDistance}: the second is
 * the larger exactly where `ahead` is under 0.
 */
export const COVER_SCALE_GLSL = `float oylCoverScale( float ahead, float reach ) {
	float along = max( ahead, -ahead * ${glsl(COVER_BEHIND_STRETCH)} );
	return 1.0 - smoothstep( reach * ${glsl(COVER_FADE_FROM)}, reach, along );
}`;

/** A point. */
type Point = readonly [number, number, number];

/**
 * Where one corner of a STANDING card is: `corner` is the quad's own corner
 * (across from -0.5 to 0.5, up from 0 to 1), `foot` the piece's place on the
 * ground, `shape` its width, height and yaw, and `ground` the ground's slope
 * along `x` and `z` there and the card's size (0 to 1).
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
): Point {
  const [width, height, yaw] = shape;
  const [slopeX, slopeZ, size] = ground;
  const acrossX = Math.cos(yaw);
  const acrossZ = Math.sin(yaw);
  const side = corner[0] * width * size;
  const rise =
    side * (acrossX * slopeX + acrossZ * slopeZ) + (corner[1] * height - COVER_SINK_METRES) * size;
  return [foot[0] + acrossX * side, foot[1] + rise, foot[2] + acrossZ * side];
}

/**
 * Where one corner of a LYING card is, the arguments {@link coverStandingCorner}'s
 * (a lying card's side is its width, and its height is not read): flat on the
 * ground's own slope about its middle, {@link COVER_LIFT_METRES} above it.
 *
 * @test-facing the shader's arithmetic written again, so `ground-cover.test.ts` holds {@link COVER_CARD_GLSL} to it; the product runs the GLSL
 */
export function coverLyingCorner(corner: Point, foot: Point, shape: Point, ground: Point): Point {
  const [width, , yaw] = shape;
  const [slopeX, slopeZ, size] = ground;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const across = corner[0] * width * size;
  const forward = (corner[1] - 0.5) * width * size;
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
 * `vec3 oylCoverStanding( vec3 corner, vec3 foot, vec3 shape, vec3 ground )`
 * and `vec3 oylCoverLying( … )`.
 */
export const COVER_CARD_GLSL = `vec3 oylCoverStanding( vec3 corner, vec3 foot, vec3 shape, vec3 ground ) {
	vec3 across = vec3( cos( shape.z ), 0.0, sin( shape.z ) );
	float side = corner.x * shape.x * ground.z;
	float rise = side * dot( across, vec3( ground.x, 0.0, ground.y ) ) + ( corner.y * shape.y - ${glsl(COVER_SINK_METRES)} ) * ground.z;
	return foot + across * side + vec3( 0.0, rise, 0.0 );
}
vec3 oylCoverLying( vec3 corner, vec3 foot, vec3 shape, vec3 ground ) {
	vec3 across = vec3( cos( shape.z ), 0.0, sin( shape.z ) );
	vec3 forward = vec3( -sin( shape.z ), 0.0, cos( shape.z ) );
	vec3 laid = ( across * corner.x + forward * ( corner.y - 0.5 ) ) * shape.x * ground.z;
	float rise = dot( laid, vec3( ground.x, 0.0, ground.y ) ) + ${glsl(COVER_LIFT_METRES)} * ground.z;
	return foot + laid + vec3( 0.0, rise, 0.0 );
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
 * as nothing ({@link coverScale}).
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
    : Math.max(0, -gap - 1) * COVER_CHUNK_METRES * COVER_BEHIND_STRETCH;
}

/** The chunks a rider in `riderChunk` can have a piece of, first and last. */
export function coverChunksAbout(riderChunk: number): readonly [number, number] {
  const most = COVER_REACH_METRES[1];
  const ahead = Math.ceil(most / COVER_CHUNK_METRES);
  const behind = Math.ceil(most / COVER_BEHIND_STRETCH / COVER_CHUNK_METRES);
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

/**
 * The candidates of one length of road, before any is asked about the ground
 * it stands on but the land class: {@link COVER_CHUNK_CANDIDATES} draws from
 * a hash of the seed and which length of the ride's road it is
 * ({@link coverChunkAt}), so a frame's are the last frame's and the next
 * ride's are this one's. Each piece's `along` is in `profile`'s own distance.
 */
export function coverCandidates(
  ground: Pick<CoverGround, 'profile' | 'origin' | 'seed' | 'land'>,
  index: number,
): readonly CoverPiece[] {
  const { profile, origin, seed, land } = ground;
  const start = index * COVER_CHUNK_METRES - rideShift(profile);
  const pieces: CoverPiece[] = [];
  const total: number = profile.totalDistance;
  for (let slot = 0; slot < COVER_CHUNK_CANDIDATES; slot += 1) {
    const base = slotHash(seed ^ COVER_SEED, index, slot);
    const along = start + uniformFrom(base, STREAM.along) * COVER_CHUNK_METRES;
    // A road that is not a loop has no ground before its start or past its end.
    if (!profile.loop && (along < 0 || along > total)) continue;
    const frame = drawnRoadFrame(profile, origin, along);
    if (frame === undefined) continue;
    const side = uniformFrom(base, STREAM.side) < 0.5 ? -1 : 1;
    const drawn = coverOffset(uniformFrom(base, STREAM.offset));
    const here = land.classAt(
      frame.x + frame.normalX * side * (ROAD_EDGE_METRES + drawn),
      frame.z + frame.normalZ * side * (ROAD_EDGE_METRES + drawn),
    );
    const mix = COVER_MIX[here];
    if (!(uniformFrom(base, STREAM.keep) < mix.keep)) continue;
    let family = familyOf(mix.shares, uniformFrom(base, STREAM.family));
    // The verge falls away from the road and is worn to earth: grass stands on it, and nothing else.
    if (drawn < COVER_VERGE_METRES && here !== 'bare') family = 'grass';
    const size = uniformFrom(base, STREAM.size);
    const tall = COVER_HEIGHT_SHARE[here] ?? 1;
    const lying = family === 'leaf' || family === 'stone';
    // Shorter on the verge, where a road's grass is cut and worn.
    const near = Math.min(1, drawn / 2.5);
    // A card is a CLUMP, not a blade: there are few of them (the header's "Why 460").
    const width = lying ? 0.7 + 0.6 * size : 0.5 + 0.45 * size;
    const height = lying ? 0 : (0.2 + 0.14 * size + 0.2 * near) * tall;
    // The fringe at the road's edge is the densest of it, so a card too wide
    // for where it was drawn is moved out to fit, not dropped: its own edge
    // is never nearer the carriageway than COVER_EDGE_FIT_METRES.
    const fromEdge = Math.max(drawn, width / 2 + COVER_EDGE_FIT_METRES);
    const lateral = side * (ROAD_EDGE_METRES + fromEdge);
    const x = frame.x + frame.normalX * lateral;
    const z = frame.z + frame.normalZ * lateral;
    if (here === 'bare' && BARE_WITHOUT_STONES.has(land.bareSurfaceAt(x, z) ?? '')) continue;
    pieces.push({
      along,
      lateral,
      x,
      z,
      tangentX: frame.normalZ,
      tangentZ: -frame.normalX,
      family,
      yaw: lying
        ? uniformFrom(base, STREAM.yaw) * Math.PI * 2
        : Math.atan2(frame.normalZ, frame.normalX) +
          (uniformFrom(base, STREAM.yaw) * 2 - 1) * COVER_FACING_SPREAD,
      width,
      height,
      reach: coverReach(uniformFrom(base, STREAM.reach)),
      roll: uniformFrom(base, STREAM.roll),
    });
  }
  return pieces;
}

/** Mixed into the ride's seed, so the cover's draws are not the scenery's. */
const COVER_SEED = 0x4642_c0e5;

/** How far a piece reaches over the ground about its middle, in metres. */
export function coverRadius(piece: Pick<CoverPiece, 'width'>): number {
  return piece.width / 2;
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
 */
export function coverChunk(ground: CoverGround, index: number): CoverChunk {
  const kept = coverCandidates(ground, index).filter((piece) => {
    const radius = coverRadius(piece);
    const own = Math.abs(piece.lateral);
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
 * The share of the flowers that are out: all of them until autumn or winter
 * begins, and none at the height of either or under snow.
 */
export function flowerShare(nature: Nature, snow: number): number {
  return (1 - nature.autumn) * (1 - nature.winter) * (1 - snow);
}

/** The share of the fallen leaves that lie: **0.06** all year, and all of them in autumn; none under snow. */
export function leafShare(nature: Nature, snow: number): number {
  return Math.max(0.06, nature.autumn) * (1 - snow);
}

/**
 * The share of the grass that is dry and gone to seed: **0.15**, more through
 * autumn and winter, and all of what stands out of snow.
 */
export function dryShare(nature: Nature, snow: number): number {
  return Math.min(1, 0.15 + 0.5 * nature.autumn + 0.6 * nature.winter + snow);
}

/** The share of the tufts and the stones that still show under `snow` of snow cover: all, down to **0.15**. */
export function snowShare(snow: number): number {
  return 1 - 0.85 * Math.min(1, Math.max(0, snow));
}

/**
 * The tile a piece is drawn with in this season, or `undefined` where it is
 * not drawn at all: a flower out of season, a leaf before autumn, most things
 * under snow. A function of the piece's own roll, so a piece that is drawn in
 * one frame of a ride is drawn in every frame of it.
 */
export function coverShown(
  piece: Pick<CoverPiece, 'family' | 'roll'>,
  nature: Nature,
  snow: number,
): CoverTile | undefined {
  const { family, roll } = piece;
  // A second number from the same roll, so which pieces the snow hides is not which are dry.
  const second = (roll * 7.31) % 1;
  if (family === 'flower') {
    if (!(second < flowerShare(nature, snow))) return undefined;
    return roll < 0.5 ? 'flowers-white' : roll < 0.8 ? 'flowers-yellow' : 'flowers-violet';
  }
  if (family === 'leaf') return second < leafShare(nature, snow) ? 'leaves' : undefined;
  if (!(second < snowShare(snow))) return undefined;
  if (family === 'stone') return 'stones';
  if (roll < dryShare(nature, snow)) return 'tuft-dry';
  return (roll * 13.7) % 1 < 0.5 ? 'tuft' : 'tuft-broad';
}

/** Dry grass, linear: what a dry tuft is tinted, whatever the route's ground. */
export const DRY_GRASS: LinearColour = [0.36, 0.3, 0.14];

/**
 * What a piece's tile is multiplied by, linear: a green tuft takes the
 * route's own grass (`ground`, which `world.ts` chose), so the cover is the
 * colour of the ground it stands on; a dry one {@link DRY_GRASS}; the
 * flowers, leaves and stones are painted in their own colours and only
 * varied. Each by up to 15 % either way from the piece's roll.
 */
export function coverTint(tile: CoverTile, roll: number, ground: LinearColour): LinearColour {
  const vary = 0.85 + 0.3 * ((roll * 3.17) % 1);
  if (tile === 'tuft' || tile === 'tuft-broad') {
    // The tile's blades average under 1, so the tint is lifted to land on the ground's colour.
    const lift = 1.35 * vary;
    return [ground[0] * lift, ground[1] * lift, ground[2] * lift];
  }
  if (tile === 'tuft-dry') return [DRY_GRASS[0] * vary, DRY_GRASS[1] * vary, DRY_GRASS[2] * vary];
  return [vary, vary, vary];
}

/** What {@link writeCover} fills: a frame's cards as the belt's attributes hold them. */
export interface CoverCards {
  /** Four floats a card: its `x` and `z`, its distance along the road from {@link base}, and its reach. */
  readonly place: Float32Array;
  /** Four floats a card: its width, its height (0 where it lies), its yaw and its tile in {@link COVER_TILES}. */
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
 */
export function writeCover(
  list: CoverList,
  nature: Nature,
  snow: number,
  ground: LinearColour,
  into: CoverCards,
): void {
  // A piece's own distance, so in the profile's as every `along` is: a chunk's index is the ride's.
  into.base = list.pieces[0]?.along ?? 0;
  into.pieces.length = 0;
  for (const piece of list.pieces) {
    const tile = coverShown(piece, nature, snow);
    if (tile === undefined) continue;
    const at = into.pieces.length;
    if (at >= GROUND_COVER_MAX) break;
    into.pieces.push(piece);
    into.place[at * 4] = piece.x;
    into.place[at * 4 + 1] = piece.z;
    into.place[at * 4 + 2] = piece.along - into.base;
    into.place[at * 4 + 3] = piece.reach;
    into.shape[at * 4] = piece.width;
    into.shape[at * 4 + 1] = LYING_TILES.has(tile) ? 0 : piece.height;
    into.shape[at * 4 + 2] = piece.yaw;
    into.shape[at * 4 + 3] = COVER_TILES.indexOf(tile);
    const tint = coverTint(tile, piece.roll, ground);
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
 * THE PICTURE
 * ========================================================================== */

/** The side of one tile of the picture, in pixels: **128**. */
export const COVER_TILE_PIXELS = 128;

/** How many tiles lie in a row of the picture: **4**, so {@link COVER_TILES}' eight are two rows. */
export const COVER_ATLAS_COLUMNS = 4;

/** How many rows of tiles the picture has. */
export const COVER_ATLAS_ROWS = Math.ceil(COVER_TILES.length / COVER_ATLAS_COLUMNS);

/** The pixels left clear at each edge of a tile, so one tile's mips do not bleed into the next. */
const TILE_MARGIN = 5;

/** A colour of the picture: sRGB, each channel 0 to 1, as it is written to a byte. */
type Paint = readonly [number, number, number];

/** A picture being painted: sRGB bytes with alpha, row 0 at the bottom. */
interface Canvas {
  readonly data: Uint8Array;
  readonly width: number;
  /** The tile being painted's corner. */
  left: number;
  bottom: number;
}

/** One pixel of the tile being painted, covered `alpha` of the way (0 to 1) by `colour`. */
function plot(canvas: Canvas, px: number, py: number, colour: Paint, alpha: number): void {
  if (px < TILE_MARGIN || py < 0 || px >= COVER_TILE_PIXELS - TILE_MARGIN) return;
  if (py >= COVER_TILE_PIXELS - TILE_MARGIN || !(alpha > 0)) return;
  const at = ((canvas.bottom + py) * canvas.width + canvas.left + px) * 4;
  const under = (canvas.data[at + 3] as number) / 255;
  const over = Math.min(1, alpha);
  const total = over + under * (1 - over);
  for (let channel = 0; channel < 3; channel += 1) {
    const mixed =
      ((colour[channel] as number) * over +
        ((canvas.data[at + channel] as number) / 255) * under * (1 - over)) /
      total;
    canvas.data[at + channel] = Math.round(Math.min(1, Math.max(0, mixed)) * 255);
  }
  canvas.data[at + 3] = Math.round(total * 255);
}

/** A filled ellipse, turned by `turn`, soft over its last pixel. */
function ellipse(
  canvas: Canvas,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  turn: number,
  colour: (u: number, v: number) => Paint,
): void {
  const reach = Math.ceil(Math.max(rx, ry)) + 1;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      const inside = 1 - Math.hypot(u, v);
      if (inside <= 0) continue;
      const edge = Math.min(1, inside * Math.min(rx, ry));
      plot(canvas, Math.round(cx) + dx, Math.round(cy) + dy, colour(u, v), edge);
    }
  }
}

/** A blade: from its foot to its tip along a curve, wide at the foot and a point at the tip. */
function blade(
  canvas: Canvas,
  footX: number,
  tipX: number,
  tipY: number,
  width: number,
  tone: number,
  base: Paint,
): void {
  const steps = Math.ceil(tipY * 2);
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    // It bends more towards its tip.
    const x = footX + (tipX - footX) * t * t;
    const y = tipY * t;
    const half = (width * (1 - t) * (1 - 0.3 * t)) / 2 + 0.35;
    // Darker in the foot of the tuft, where the blades shade one another. These
    // are the bytes of an sRGB picture: 0.7 there is half as bright as 1.
    const light = tone * (0.7 + 0.3 * t);
    const colour: Paint = [base[0] * light, base[1] * light, base[2] * light];
    for (let dx = Math.floor(-half - 1); dx <= Math.ceil(half + 1); dx += 1) {
      const cover = Math.min(1, half + 0.5 - Math.abs(dx));
      plot(canvas, Math.round(x + dx), Math.round(y), colour, cover);
    }
  }
}

/** A tile's own numbers: `uniform(n)` is in [0, 1), and the same every time. */
function numbersFor(tile: number): (stream: number) => number {
  const base = slotHash(COVER_SEED, tile, 0);
  return (stream) => uniformFrom(base, stream);
}

const WHITE: Paint = [1, 1, 1];
const STEM: Paint = [0.42, 0.56, 0.26];

function paintTuft(
  canvas: Canvas,
  tile: number,
  blades: number,
  width: number,
  dry: boolean,
): void {
  const number = numbersFor(tile);
  const middle = COVER_TILE_PIXELS / 2;
  const top = COVER_TILE_PIXELS - TILE_MARGIN - 2;
  for (let at = 0; at < blades; at += 1) {
    const spread = (number(at * 4) - 0.5) * 2;
    const foot = middle + spread * COVER_TILE_PIXELS * 0.2;
    const lean = spread * COVER_TILE_PIXELS * 0.22 + (number(at * 4 + 1) - 0.5) * 26;
    // Taller in the middle of the tuft.
    const tall = top * (0.42 + 0.58 * number(at * 4 + 2)) * (1 - 0.3 * Math.abs(spread));
    const tone = 0.8 + 0.2 * number(at * 4 + 3);
    blade(canvas, foot, foot + lean, tall, dry ? width * 0.6 : width, tone, WHITE);
    if (dry && at % 2 === 0) {
      // A seed head at the tip.
      ellipse(canvas, foot + lean, tall, 2.2, 5.5, lean * -0.01, () => [tone, tone, tone * 0.92]);
    }
  }
}

function paintFlowers(canvas: Canvas, tile: number, petal: Paint, eye: Paint): void {
  const number = numbersFor(tile);
  const middle = COVER_TILE_PIXELS / 2;
  const top = COVER_TILE_PIXELS - TILE_MARGIN - 9;
  // A little grass under them.
  for (let at = 0; at < 7; at += 1) {
    const foot = middle + (number(100 + at * 3) - 0.5) * 52;
    const tall = top * (0.25 + 0.3 * number(101 + at * 3));
    blade(canvas, foot, foot + (number(102 + at * 3) - 0.5) * 30, tall, 4.5, 0.8, STEM);
  }
  for (let at = 0; at < 6; at += 1) {
    const foot = middle + (number(at * 4) - 0.5) * 44;
    const head = foot + (number(at * 4 + 1) - 0.5) * 50;
    const tall = top * (0.5 + 0.5 * number(at * 4 + 2));
    blade(canvas, foot, head, tall, 2.4, 0.9, STEM);
    const radius = 7 + 4 * number(at * 4 + 3);
    ellipse(canvas, head, tall, radius, radius * 0.8, 0, (u, v) =>
      Math.hypot(u, v) < 0.38 ? eye : petal,
    );
  }
}

/**
 * A place in a LYING tile for a thing `reach` pixels long, from two numbers
 * in [0, 1): anywhere in the circle inside the tile, evenly, and the whole of
 * the thing inside it.
 *
 * ⚠️ **The circle, not the square.** A lying card is a square on the ground,
 * and what {@link coverChunk} keeps clear of a road or a path is the circle
 * inside it ({@link coverRadius}). A leaf painted in the square's corner
 * would lie up to 0.4 of the card's width nearer the surface than was
 * measured: on a pavement.
 */
function inTheRound(u: number, v: number, reach: number): readonly [number, number] {
  const middle = COVER_TILE_PIXELS / 2;
  const radius = (middle - TILE_MARGIN - reach - 1) * Math.sqrt(u);
  const turn = v * Math.PI * 2;
  return [middle + radius * Math.cos(turn), middle + radius * Math.sin(turn)];
}

const LEAF_COLOURS: readonly Paint[] = [
  [0.62, 0.4, 0.16],
  [0.52, 0.27, 0.12],
  [0.68, 0.53, 0.2],
  [0.42, 0.27, 0.14],
  [0.58, 0.34, 0.13],
];

function paintLeaves(canvas: Canvas, tile: number): void {
  const number = numbersFor(tile);
  for (let at = 0; at < 13; at += 1) {
    const long = 6 + 5 * number(at * 5 + 2);
    const [cx, cy] = inTheRound(number(at * 5), number(at * 5 + 1), long);
    const base = LEAF_COLOURS[at % LEAF_COLOURS.length] as Paint;
    ellipse(canvas, cx, cy, long, long * 0.48, number(at * 5 + 3) * Math.PI, (u, v) => {
      // A darker midrib, and a leaf a little paler towards its edge.
      const rib = Math.abs(v) < 0.12 ? 0.72 : 0.9 + 0.1 * Math.abs(u);
      return [base[0] * rib, base[1] * rib, base[2] * rib];
    });
  }
}

function paintStones(canvas: Canvas, tile: number): void {
  const number = numbersFor(tile);
  for (let at = 0; at < 11; at += 1) {
    const long = 3.5 + 6.5 * number(at * 5 + 2) * number(at * 5 + 2);
    const [cx, cy] = inTheRound(number(at * 5), number(at * 5 + 1), long);
    const grey = 0.4 + 0.22 * number(at * 5 + 4);
    ellipse(canvas, cx, cy, long, long * 0.72, number(at * 5 + 3) * Math.PI, (u, v) => {
      // Lit from one corner and dark at its rim, so it reads as a stone and not a spot.
      const light = (0.78 + 0.3 * (-u * 0.6 + v * 0.6)) * (Math.hypot(u, v) > 0.82 ? 0.6 : 1);
      return [grey * light, grey * light * 0.98, grey * light * 0.93];
    });
  }
}

/**
 * Gives the clear pixels of the tile being painted the mean colour of its
 * painted ones, their alpha still 0: a smaller mip level averages a clear
 * pixel with its neighbours, and black there drew a dark rim round every
 * blade at a distance.
 */
function bleed(canvas: Canvas): void {
  const sum = [0, 0, 0];
  let weight = 0;
  const each = (visit: (at: number) => void): void => {
    for (let py = 0; py < COVER_TILE_PIXELS; py += 1) {
      for (let px = 0; px < COVER_TILE_PIXELS; px += 1) {
        visit(((canvas.bottom + py) * canvas.width + canvas.left + px) * 4);
      }
    }
  };
  each((at) => {
    const alpha = canvas.data[at + 3] as number;
    for (let channel = 0; channel < 3; channel += 1) {
      sum[channel] = (sum[channel] as number) + (canvas.data[at + channel] as number) * alpha;
    }
    weight += alpha;
  });
  if (weight === 0) return;
  each((at) => {
    if ((canvas.data[at + 3] as number) > 0) return;
    for (let channel = 0; channel < 3; channel += 1) {
      canvas.data[at + channel] = Math.round((sum[channel] as number) / weight);
    }
  });
}

/**
 * The picture the cards wear: {@link COVER_TILES}' eight tiles,
 * {@link COVER_TILE_PIXELS} square each, as sRGB bytes with alpha, row 0 at
 * the bottom. Painted from seeded numbers: the same bytes on every device and
 * in every run.
 *
 * The tufts are painted in greys, because their colour is the route's own
 * ground ({@link coverTint}); the flowers, leaves and stones in their own.
 */
export function coverAtlas(): {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
} {
  const width = COVER_TILE_PIXELS * COVER_ATLAS_COLUMNS;
  const height = COVER_TILE_PIXELS * COVER_ATLAS_ROWS;
  const canvas: Canvas = { data: new Uint8Array(width * height * 4), width, left: 0, bottom: 0 };
  COVER_TILES.forEach((tile, at) => {
    canvas.left = (at % COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
    canvas.bottom = Math.floor(at / COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
    if (tile === 'tuft') paintTuft(canvas, at, 15, 7, false);
    else if (tile === 'tuft-broad') paintTuft(canvas, at, 10, 10, false);
    else if (tile === 'tuft-dry') paintTuft(canvas, at, 12, 5, true);
    else if (tile === 'flowers-white')
      paintFlowers(canvas, at, [0.97, 0.96, 0.92], [0.92, 0.72, 0.1]);
    else if (tile === 'flowers-yellow')
      paintFlowers(canvas, at, [0.96, 0.8, 0.12], [0.86, 0.56, 0.06]);
    else if (tile === 'flowers-violet')
      paintFlowers(canvas, at, [0.62, 0.36, 0.72], [0.4, 0.2, 0.5]);
    else if (tile === 'leaves') paintLeaves(canvas, at);
    else paintStones(canvas, at);
    bleed(canvas);
  });
  return { data: canvas.data, width, height };
}

/**
 * The picture's bytes on the GPU, every mip level: a third more than its first.
 *
 * @test-facing held to `realistic-budget.ts` §`REALISTIC_GROUND_COVER_BYTES` by `ground-cover.test.ts` and `realistic-budget.test.ts`; nothing in the product asks what its picture weighs
 */
export function coverAtlasBytes(): number {
  const first = COVER_TILE_PIXELS * COVER_ATLAS_COLUMNS * COVER_TILE_PIXELS * COVER_ATLAS_ROWS * 4;
  return Math.ceil((first * 4) / 3);
}
