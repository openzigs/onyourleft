// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The map's swimming pools and fountains, drawn as pools — #2974.
 *
 * A `water` polygon of `kind` `swimming_pool` or `fountain` (Protomaps v4
 * writes OSM's `leisure=swimming_pool`, `amenity=swimming_pool` and
 * `amenity=fountain` so: protomaps/basemaps `Water.java`, read 2026-11-21) is
 * kept by the decoder with its kind already (ADR 0054 D-2.2), and until #2974
 * it reached the world only as the land mask's `water`, which keeps trees off
 * it. Now each one round the camera is drawn with a pool's look: its water
 * lighter and bluer than a lake's, and a pale stone edge round it, a coping
 * standing a hand over the water, with a skirt down to the ground.
 *
 * ⚠️ **Not a `basin`.** Protomaps' `basin` is OSM's `landuse=basin`, a
 * retention or infiltration basin: an earth pond, which is water and is drawn
 * as the mask's water, not a built pool.
 *
 * How it reaches the screen: `waterways.ts` §`waterSurface` writes each
 * {@link PoolSurface} into the water's one mesh, marked by its shore weight
 * (`POOL_WATER_SHORE`, `POOL_EDGE_SHORE`, `POOL_SIDE_SHORE`), and the water
 * shader colours it by that mark (`three-renderer.ts` §`WATER_FRAGMENT`). No
 * draw call, texture or attribute is added.
 *
 * Pure: names no rendering library, and formats no coordinate into a string.
 * Built once a corridor; each pool's ground is read the first time it comes
 * into reach and kept.
 *
 * ## On the ground the frame draws — #4357
 *
 * That first reading is `landform.ts` §`terrainHeightAt` beside the nearest
 * stretch of the WHOLE route. Where the route passes close twice — a tight
 * hairpin's two legs, 40 m apart and climbing — that stretch can be the
 * other pass, whose ground the frame does not draw there: measured on
 * `hairpinRoute(20)`, a pool's water stood up to 33 m over the drawn ground
 * and 33 m under it, and 25.8 m under it on the stacked `switchbacks()`. So
 * since #4357, where a frame hands {@link poolsInView} its ground, each pool
 * is laid on that ground: its water {@link POOL_WATER_LIFT_METRES} over the
 * highest drawn ground under its outline and its skirt's foot under the
 * lowest, as #4333 laid the footways and #4349 the side streets. A pool with
 * no drawn ground under any point of its outline is not drawn that frame:
 * its own stretch of road is not drawn either. The kept surface is handed
 * again while the drawn ground under it stays within
 * {@link POOL_GROUND_HOLD_METRES} of the ground it was laid on, so a frame
 * whose ground has not moved allocates nothing.
 *
 * ⚠️ **Under its whole footprint, not its outline's points.** The drawn
 * ground is flat only between its own vertices, 2 m apart along the road
 * near the camera, and a pool's side is longer than that. Read under the
 * outline's points alone, measured over ordinary rolling ground (no close
 * pass at all): a 12 m by 6 m pool's skirt ended up to 1.3 m over the ground
 * at its coping's outer edge, the ground stood up to 0.9 m over its coping,
 * and up to 0.2 m through its water. So the ground is read at
 * {@link poolProbes}: the outline, the coping's outer edge and along it, and
 * across the water — the outline's points every frame, and the rest when
 * the ground under those has moved ({@link POOL_OUTLINE_HOLD_METRES}) or the
 * pool's turn comes ({@link POOL_REREAD_FRAMES}), which is what keeps a
 * frame of sixteen pools near the cost it had (measured: twice the outlines'
 * alone, where the whole footprints every frame were nine times). And a pool
 * whose coping would stand more than {@link POOL_STAND_MAX_METRES} over the
 * lowest of that ground is not drawn: a level pool on ground that falls so
 * far under it is a tower, not a pool (25 m of one, measured, where two
 * passes' ground overlaps).
 */

import type { RouteProfile } from '@onyourleft/domain';
import { triangulate, type LandUseFeature } from '@onyourleft/map-features';

import { insideRing } from './footprint-grid';
import type { LandClassMask } from './land-class';
import { groundHeightReader, terrainHeightAt, type TerrainMesh } from './landform';
import { nearestOnDrawnRoad } from './road-grid';
import { sameOrigin } from './scatter';
import { ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import type { PoolSurface } from './waterways';
import { CORRIDOR_HALF_WIDTH_METRES, type WorldCorridor } from './world-data/corridor';

/** The `water` polygon kinds drawn as a pool. @see the header for why `basin` is not one. */
export const POOL_KINDS: ReadonlySet<string> = new Set(['swimming_pool', 'fountain']);

/** How far from the camera a pool is drawn, in metres: **200**. Past it a pool is a few pixels. */
export const POOL_REACH_METRES = 200;

/** The most pools a frame draws, nearest the camera first: **16**. */
export const POOLS_DRAWN = 16;

/**
 * The most points a pool's outline may have: **64**. A pool is a rectangle,
 * a kidney or a circle; an outline of more is drawn as no pool rather than
 * costing a frame its triangles.
 */
export const POOL_RING_MAX_POINTS = 64;

/**
 * The widest a pool may be across its box, in metres: **60** — past an
 * Olympic pool's 50 m. A larger `swimming_pool` polygon is a lido's grounds,
 * and is left to the mask's water.
 */
export const POOL_MAX_SPAN_METRES = 60;

/** The most pools one corridor holds: **2 048**, a bound on a corridor of hostile polygons. */
export const POOLS_MAX = 2_048;

/** How wide a pool's coping is, in metres: **0.4**. */
export const POOL_EDGE_METRES = 0.4;

/** How far its coping stands over its water, in metres: **0.12**. */
export const POOL_EDGE_RISE_METRES = 0.12;

/** How far its water stands over the highest ground under its outline, in metres: **0.03**. */
export const POOL_WATER_LIFT_METRES = 0.03;

/** How far its coping's skirt reaches under the lowest ground under its outline, in metres. */
const POOL_SKIRT_METRES = 0.1;

/**
 * The nearest a pool's outline may come to the drawn road's centreline, in
 * metres: the road's half-width and **1** more. A pool mapped on the road is
 * a mapping error, and a pool drawn there would stand in the rider's way.
 */
export const POOL_ROAD_CLEARANCE_METRES = ROAD_WIDTH_METRES / 2 + 1;

/**
 * How far the drawn ground under a pool may move before the pool is laid on
 * it again, in metres: **0.05** — #4357. Under the coping's 0.12 m rise, so
 * water never shows under its own edge.
 */
export const POOL_GROUND_HOLD_METRES = 0.05;

/**
 * The least a kept pool's water may stand over the highest drawn ground under
 * it, in metres: **0.01**. The ground under a fixed point moves a few
 * millimetres a frame as the drawn rows move with the camera, so a pool is
 * not laid again for that; but {@link POOL_GROUND_HOLD_METRES} is more than
 * {@link POOL_WATER_LIFT_METRES}, and a pool kept through a rise of the whole
 * hold had its water 0.02 m UNDER the ground. A centimetre is twice what the
 * depth buffer resolves at {@link POOL_REACH_METRES} (`camera.ts`
 * §`NEAR_PLANE_METRES`, a 2 km far plane, 24 bits: 5 mm).
 */
export const POOL_WATER_CLEAR_METRES = 0.01;

/**
 * The highest a pool's coping may stand over the lowest drawn ground under
 * its footprint, in metres: **3**, a storey: a pool on a terrace, its wall as
 * tall as the house's beside it. Past it the pool is not drawn that frame
 * (the header says why), and a pool already drawn is kept
 * {@link POOL_GROUND_HOLD_METRES} further, so the ground's few millimetres a
 * frame do not blink it.
 */
export const POOL_STAND_MAX_METRES = 3;

/**
 * The widest gap between two readings of the ground under a pool, in metres:
 * **2**, the drawn ground's own row spacing near the camera. A pool wider
 * than eight of them is read at an eighth of its span.
 */
export const POOL_PROBE_SPACING_METRES = 2;

/** The most readings of the ground one pool takes a frame: **256**. */
export const POOL_PROBES_MAX = 256;

/**
 * How far the drawn ground under a pool's outline may move before its whole
 * footprint is read again, in metres: **0.01**. Every frame reads the
 * outline's own points, as #4357 first did, and only a frame that finds them
 * moved reads the rest: sixteen pools' whole footprints are some 480 readings
 * where their outlines are 64, measured at nine times the time. A centimetre
 * is what a kept pool's water has over its {@link POOL_WATER_CLEAR_METRES}.
 */
export const POOL_OUTLINE_HOLD_METRES = 0.01;

/**
 * How many frames a pool may go before its whole footprint is read again
 * whether or not its outline's ground has moved: **8**, each pool on its own
 * frame of the eight, so two of sixteen a frame. The ground can move under a
 * pool's side and not under its corners — another pass's ground coming under
 * one end of it on a hairpin, measured: a skirt 8 m off the ground until the
 * outline's own ground moved — and this is what bounds that to an eighth of a
 * second at 60 frames a second.
 */
export const POOL_REREAD_FRAMES = 8;

/** One mapped pool, before its ground is read. */
interface Pool {
  /** Which of its corridor's pools it is, from 0: what staggers {@link POOL_REREAD_FRAMES}. */
  readonly order: number;
  /** Its outline, `x, z` pairs, open (no repeated last point). */
  readonly ring: Float32Array;
  /** Its water's triangles, as indices into {@link ring}'s points. */
  readonly indices: Uint32Array;
  /** Its coping's outer edge. @see PoolSurface.outer */
  readonly outer: Float32Array;
  /** Where the drawn ground is read under it, once asked. @see poolProbes */
  probes: Float32Array | undefined;
  readonly x: number;
  readonly z: number;
  /** Its surface, once read; `null` where it stands off the ground or on the road. */
  surface: PoolSurface | null | undefined;
  /**
   * #4357: its surface as last laid on a frame's drawn ground; `undefined`
   * where it was not laid, or stood too high to draw. @see layOnDrawnGround
   */
  drawn: PoolSurface | undefined;
  /**
   * The highest and lowest drawn ground under its outline's points when its
   * whole footprint was last read; `NaN` before. @see POOL_OUTLINE_HOLD_METRES
   */
  outlineHigh: number;
  outlineLow: number;
}

interface Pools {
  /** How many frames have laid these pools on their drawn ground. @see POOL_REREAD_FRAMES */
  turn: number;
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly pools: readonly Pool[];
}

const built = new WeakMap<WorldCorridor, Pools>();

/**
 * The pools a frame draws round the camera — at most {@link POOLS_DRAWN}
 * within {@link POOL_REACH_METRES}, nearest first, each on the ground under
 * it: since #4357 the frame's drawn `ground` where one is handed, and none
 * with no drawn ground under its whole footprint or standing too high over it
 * (the header says why). None where the corridor maps none.
 */
export function poolsInView(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  cameraX: number,
  cameraZ: number,
  /** #4357: the ground the frame draws, which each pool is laid on. */
  ground?: TerrainMesh,
): readonly PoolSurface[] {
  const all = poolsOf(corridor, profile, origin, seed, land);
  const { pools } = all;
  if (pools.length === 0) return NO_POOLS;
  const reach = POOL_REACH_METRES * POOL_REACH_METRES;
  const near: { readonly pool: Pool; readonly squared: number }[] = [];
  for (const pool of pools) {
    const squared = (pool.x - cameraX) ** 2 + (pool.z - cameraZ) ** 2;
    if (squared <= reach) near.push({ pool, squared });
  }
  if (near.length === 0) return NO_POOLS;
  near.sort((a, b) => a.squared - b.squared);
  const drawn: PoolSurface[] = [];
  const reader = ground === undefined ? undefined : groundHeightReader(ground);
  const turn = all.turn;
  if (reader !== undefined) all.turn = (turn + 1) % POOL_REREAD_FRAMES;
  for (const { pool } of near) {
    if (drawn.length >= POOLS_DRAWN) break;
    pool.surface ??= surfaceOf(pool, profile, origin, seed, land);
    if (pool.surface === null) continue;
    if (reader === undefined) {
      drawn.push(pool.surface);
      continue;
    }
    const laid = layOnDrawnGround(
      pool,
      pool.surface,
      reader,
      (turn + pool.order) % POOL_REREAD_FRAMES === 0,
    );
    if (laid !== undefined) drawn.push(laid);
  }
  return drawn;
}

/**
 * `pool` laid on the drawn ground `reader` reads — #4357: its water
 * {@link POOL_WATER_LIFT_METRES} over the highest ground under its footprint
 * ({@link poolProbes}), its skirt's foot under the lowest; the surface it was
 * last laid as while the ground under it holds within
 * {@link POOL_GROUND_HOLD_METRES} and its water stays
 * {@link POOL_WATER_CLEAR_METRES} over the ground; and `undefined` where any
 * reading has no drawn ground under it, or the coping would stand more than
 * {@link POOL_STAND_MAX_METRES} over the lowest. What it answered last, with
 * no more read, while the ground under its outline's own points holds within
 * {@link POOL_OUTLINE_HOLD_METRES} and the frame is not its `reread`.
 */
function layOnDrawnGround(
  pool: Pool,
  surface: PoolSurface,
  reader: (x: number, z: number) => number,
  /** Whether this is the pool's frame of {@link POOL_REREAD_FRAMES}. */
  reread: boolean,
): PoolSurface | undefined {
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  // {@link poolProbes} begins with the outline's own points.
  const probes = (pool.probes ??= poolProbes(pool.ring, pool.outer));
  for (let at = 0; at < pool.ring.length; at += 2) {
    const ground = reader(probes[at] as number, probes[at + 1] as number);
    if (Number.isNaN(ground)) return offTheGround(pool);
    high = Math.max(high, ground);
    low = Math.min(low, ground);
  }
  // The ground under its outline is where it was when the rest was read: as it was laid.
  if (
    !reread &&
    Math.abs(high - pool.outlineHigh) <= POOL_OUTLINE_HOLD_METRES &&
    Math.abs(low - pool.outlineLow) <= POOL_OUTLINE_HOLD_METRES
  ) {
    return pool.drawn;
  }
  const outlineHigh = high;
  const outlineLow = low;
  for (let at = pool.ring.length; at < probes.length; at += 2) {
    const ground = reader(probes[at] as number, probes[at + 1] as number);
    if (Number.isNaN(ground)) return offTheGround(pool);
    high = Math.max(high, ground);
    low = Math.min(low, ground);
  }
  pool.outlineHigh = outlineHigh;
  pool.outlineLow = outlineLow;
  const water = high + POOL_WATER_LIFT_METRES;
  const foot = low - POOL_SKIRT_METRES;
  const last = pool.drawn;
  const stands = water + POOL_EDGE_RISE_METRES - low;
  if (stands > POOL_STAND_MAX_METRES + (last === undefined ? 0 : POOL_GROUND_HOLD_METRES)) {
    pool.drawn = undefined;
    return undefined;
  }
  if (
    last !== undefined &&
    Math.abs(last.water - water) <= POOL_GROUND_HOLD_METRES &&
    // Clear of the ground still after the outline's own hold is spent.
    last.water - high >= POOL_WATER_CLEAR_METRES + POOL_OUTLINE_HOLD_METRES &&
    Math.abs(last.foot - foot) <= POOL_GROUND_HOLD_METRES &&
    // The limit is on the surface handed back, whose water may be the higher.
    last.edge - low <= POOL_STAND_MAX_METRES + POOL_GROUND_HOLD_METRES
  ) {
    return last;
  }
  pool.drawn = { ...surface, water, edge: water + POOL_EDGE_RISE_METRES, foot };
  return pool.drawn;
}

/**
 * A pool with no drawn ground under some reading: not drawn, and nothing of
 * how it was last laid kept, so the next frame reads its whole footprint
 * again. Kept, a pool with its corners on the ground and its side off it was
 * drawn for seven frames in eight over ground that is not there, its outline
 * holding and the surface it once had handed back.
 */
function offTheGround(pool: Pool): undefined {
  pool.drawn = undefined;
  pool.outlineHigh = Number.NaN;
  pool.outlineLow = Number.NaN;
  return undefined;
}

const NO_POOLS: readonly PoolSurface[] = Object.freeze([]);

function poolsOf(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): Pools {
  const known = built.get(corridor);
  if (
    known !== undefined &&
    known.profile === profile &&
    sameOrigin(known.origin, origin) &&
    known.seed === seed &&
    known.land === land
  ) {
    return known;
  }
  const pools: Pool[] = [];
  for (const feature of corridor.landUse) {
    if (pools.length >= POOLS_MAX) break;
    const pool = poolOf(feature, pools.length);
    if (pool !== undefined) pools.push(pool);
  }
  const made: Pools = { profile, origin, seed, land, pools, turn: 0 };
  built.set(corridor, made);
  return made;
}

/** One polygon as a pool, or `undefined` where it is not one or cannot be drawn as one. */
function poolOf(feature: LandUseFeature, order: number): Pool | undefined {
  if (feature.layer !== 'water' || !POOL_KINDS.has(feature.kind)) return undefined;
  const outer = feature.rings[0];
  if (outer === undefined) return undefined;
  let points = outer.length / 2;
  // An outline closed by repeating its first point is the same outline open.
  if (points > 3 && outer[0] === outer[outer.length - 2] && outer[1] === outer[outer.length - 1]) {
    points -= 1;
  }
  if (points < 3 || points > POOL_RING_MAX_POINTS) return undefined;
  const ring = outer.slice(0, points * 2);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let sumX = 0;
  let sumZ = 0;
  for (let point = 0; point < points; point += 1) {
    const x = ring[point * 2] as number;
    const z = ring[point * 2 + 1] as number;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return undefined;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    sumX += x;
    sumZ += z;
  }
  if (maxX - minX > POOL_MAX_SPAN_METRES || maxZ - minZ > POOL_MAX_SPAN_METRES) return undefined;
  const indices = triangulate({ rings: [ring] });
  if (indices.length === 0) return undefined;
  return {
    order,
    ring,
    indices,
    outer: copingOf(ring),
    probes: undefined,
    x: sumX / points,
    z: sumZ / points,
    surface: undefined,
    drawn: undefined,
    outlineHigh: Number.NaN,
    outlineLow: Number.NaN,
  };
}

/**
 * The outer edge of a pool's coping: each point of its outline moved out
 * {@link POOL_EDGE_METRES} square to both its sides — the mitre of the two
 * sides' own offsets, held to twice the width at a sharp corner — whichever
 * way the outline winds.
 */
function copingOf(ring: Float32Array): Float32Array {
  const points = ring.length / 2;
  let area = 0;
  for (let point = 0; point < points; point += 1) {
    const next = (point + 1) % points;
    area +=
      (ring[point * 2] as number) * (ring[next * 2 + 1] as number) -
      (ring[next * 2] as number) * (ring[point * 2 + 1] as number);
  }
  const outward = area > 0 ? 1 : -1;
  /** A side's outward unit normal, from point `from` to the next. */
  const normal = (from: number): readonly [number, number] => {
    const to = (from + 1) % points;
    const dx = (ring[to * 2] as number) - (ring[from * 2] as number);
    const dz = (ring[to * 2 + 1] as number) - (ring[from * 2 + 1] as number);
    const length = Math.hypot(dx, dz);
    return length > 0 ? [(dz / length) * outward, (-dx / length) * outward] : [0, 0];
  };
  const outer = new Float32Array(ring.length);
  for (let point = 0; point < points; point += 1) {
    const [ax, az] = normal((point + points - 1) % points);
    const [bx, bz] = normal(point);
    let mx = ax + bx;
    let mz = az + bz;
    const length = Math.hypot(mx, mz);
    if (length > 0) {
      mx /= length;
      mz /= length;
    }
    // How far along the mitre the offset is: the width over the cosine of half the turn.
    const cosine = mx * bx + mz * bz;
    const reach = POOL_EDGE_METRES / Math.max(0.5, cosine);
    outer[point * 2] = (ring[point * 2] as number) + mx * reach;
    outer[point * 2 + 1] = (ring[point * 2 + 1] as number) + mz * reach;
  }
  return outer;
}

/**
 * Where the drawn ground is read under a pool, `x, z` pairs — #4357: every
 * point of its outline `ring`; every point of its coping's `outer` edge,
 * where its skirt stands; points along that edge and across its water no
 * more than a spacing apart — {@link POOL_PROBE_SPACING_METRES}, or an eighth
 * of the pool's span where that is more. At most {@link POOL_PROBES_MAX}
 * points: the outline's and the edge's own always, then the water's, then
 * the points along the edge while there is room. Exported for the tests.
 */
export function poolProbes(ring: Float32Array, outer: Float32Array): Float32Array {
  const points = ring.length / 2;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let point = 0; point < points; point += 1) {
    minX = Math.min(minX, ring[point * 2] as number);
    maxX = Math.max(maxX, ring[point * 2] as number);
    minZ = Math.min(minZ, ring[point * 2 + 1] as number);
    maxZ = Math.max(maxZ, ring[point * 2 + 1] as number);
  }
  const spacing = Math.max(POOL_PROBE_SPACING_METRES, Math.max(maxX - minX, maxZ - minZ) / 8);
  const probes: number[] = [...ring, ...outer];
  // Across the water: a grid a spacing apart, centred on the outline's box.
  const columns = Math.ceil((maxX - minX) / spacing);
  const rows = Math.ceil((maxZ - minZ) / spacing);
  for (let row = 0; row < rows; row += 1) {
    const z = minZ + ((row + 0.5) * (maxZ - minZ)) / rows;
    for (let column = 0; column < columns; column += 1) {
      const x = minX + ((column + 0.5) * (maxX - minX)) / columns;
      if (probes.length < POOL_PROBES_MAX * 2 && insideRing(ring, x, z)) probes.push(x, z);
    }
  }
  // Along the coping's outer edge, each side cut into equal parts.
  for (let point = 0; point < points; point += 1) {
    const next = (point + 1) % points;
    const fromX = outer[point * 2] as number;
    const fromZ = outer[point * 2 + 1] as number;
    const toX = outer[next * 2] as number;
    const toZ = outer[next * 2 + 1] as number;
    const parts = Math.ceil(Math.hypot(toX - fromX, toZ - fromZ) / spacing);
    for (let part = 1; part < parts && probes.length < POOL_PROBES_MAX * 2; part += 1) {
      probes.push(fromX + ((toX - fromX) * part) / parts, fromZ + ((toZ - fromZ) * part) / parts);
    }
  }
  return Float32Array.from(probes);
}

/**
 * A pool on the ground: its water {@link POOL_WATER_LIFT_METRES} over the
 * highest ground under its outline, its coping's foot under the lowest, read
 * through `landform.ts` §`terrainHeightAt` — the ground the renderer draws.
 * `null` where any point of its outline is off the corridor's ground or
 * within {@link POOL_ROAD_CLEARANCE_METRES} of the road.
 */
function surfaceOf(
  pool: Pool,
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): PoolSurface | null {
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  const points = pool.ring.length / 2;
  for (let point = 0; point < points; point += 1) {
    const x = pool.ring[point * 2] as number;
    const z = pool.ring[point * 2 + 1] as number;
    const near = nearestOnDrawnRoad(profile, origin, x, z, CORRIDOR_HALF_WIDTH_METRES);
    if (near === undefined || near.distance < POOL_ROAD_CLEARANCE_METRES) return null;
    const ground = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
    if (!Number.isFinite(ground)) return null;
    high = Math.max(high, ground);
    low = Math.min(low, ground);
  }
  const water = high + POOL_WATER_LIFT_METRES;
  return {
    ring: pool.ring,
    indices: pool.indices,
    centreX: pool.x,
    centreZ: pool.z,
    water,
    edge: water + POOL_EDGE_RISE_METRES,
    foot: low - POOL_SKIRT_METRES,
    outer: pool.outer,
  };
}
