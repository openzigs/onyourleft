// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The town in the distance — #4643: the ride's own mapped buildings past
 * where the realistic world draws them whole, as plain hazed shapes at their
 * true place, size and height.
 *
 * Pure: no three, no DOM, no clock. `three-renderer.ts` §`SkylineBelt` draws
 * what {@link SkylineShapes} writes, in one draw call.
 *
 * ## Nothing here is invented
 *
 * What is drawn is a building the ride has already planned from the map
 * (`footprint-buildings.ts`), in its own walls and roof and at the height the
 * plan gives it. Where the map shows no town there is no skyline, and a tower
 * a kilometre off stands exactly as far up the sky as one would.
 *
 * ## Nothing pops
 *
 * A shape's cover, from 0 to 1, is worked out from distances alone
 * ({@link skylineCover}), so it changes as the rider rides and never in a step:
 *
 * - **far off** it fades in over the last fifth of the reach. A taller building
 *   is counted nearer than it is ({@link skylineTallness}), so a tower is seen
 *   before the houses round it. Where there are more buildings than may be
 *   drawn the reach is drawn in, and it moves no faster than
 *   {@link SKYLINE_REACH_PACE} says for a metre ridden;
 * - **near to**, a building the belt draws whole is taken over from its own
 *   shape, which lies exactly on it, over ninety metres
 *   ({@link SKYLINE_HANDOVER_METRES}); and one the belt has no room for fades
 *   out before it would be near enough to read as a plain block;
 * - **where the belt takes a building up nearer than that**, or lets one go,
 *   which it does at a refill in a thick town, the shape passes from the cover
 *   it had to the one it now has over {@link SKYLINE_SWAP_METRES} of riding.
 *   A building taken up stands under the shape already there. ⚠️ **One let go
 *   is gone in that frame**, so its shape stands up whole in the same frame and
 *   is eased from there: coming slowly, it would leave a hole. That change of
 *   form is the one step there is.
 *
 * ## A free ride
 *
 * A free ride plans its buildings as it goes, so its distance is drawn from
 * what is planned for that alone (`far-town.ts`, #4829), to the same reach:
 *
 * - **a building planned after the ride began comes out of the haze**, over
 *   {@link SKYLINE_ARRIVES_METRES} of riding, wherever it stands
 *   ({@link skylineArrived});
 * - **and only where there is room for it.** A town that arrives where the room
 *   is full pushes nothing out: its buildings wait while the reach is drawn in
 *   at its own pace, and come as that leaves room;
 * - **one whose ground a later plan puts elsewhere** rises or sinks to it over
 *   {@link SKYLINE_SETTLES_METRES} ({@link skylineRise}): how high a far
 *   building stands is read off the road nearest it, and the road ahead is not
 *   known until the ride has got that far.
 *
 * ## The air
 *
 * It is `far-air.ts`' over both forms, so a building only ever comes clearer
 * as the rider nears it, in every weather.
 */

import {
  FACADE_OFFSET,
  FOOTPRINT_VERTEX_FLOATS,
  STYLE_GLAZED,
  STYLE_OFFSET,
  type FootprintPlan,
} from './footprint-buildings';
import { glsl } from './far-hills';
import type { FarTown, SkylinePlan, SkylineRole } from './far-town';
import { tintedLinear, unpackInstanceTint } from './instance-tint';
import type { MappedBuildings } from './mapped-buildings';
import type { StructureSurface } from './realistic-assets';
import { REALISTIC_SKYLINE_TRIANGLES } from './realistic-budget';

/** How far off a building of ordinary height is still drawn, in metres. A taller one, further. */
export const SKYLINE_REACH_METRES = 1_300;

/**
 * The furthest anything is drawn, whatever its height, in metres: inside the
 * camera's far plane (2 000 m, `three-renderer.ts` §`ThreeGameView`) with a
 * building's own width to spare.
 */
export const SKYLINE_FURTHEST_METRES = 1_800;

/** The part of the reach, at its far end, over which a building fades in. */
export const SKYLINE_FADE_SHARE = 0.2;

/** How far the camera goes before the skyline is chosen again, in metres. */
export const SKYLINE_STRIDE_METRES = 20;

/**
 * How many metres the reach may move for each one the camera does: outwards,
 * and drawn in. Quicker in, because a town thickens round a rider faster than
 * that, and a reach still on its way when the room gives out is cut short; it
 * takes a far block some twenty metres of road to go. Drawn in by no more than
 * a sixtieth of itself (`share`), because the edge a building fades over is a
 * share of it too ({@link SKYLINE_FADE_SHARE}).
 */
export const SKYLINE_REACH_PACE = { out: 3, in: 10, share: 1 / 60 } as const;

/**
 * The part of the room for triangles the reach is chosen to fill. What is left
 * is for the reach to be drawn in slowly while a town thickens round the rider.
 */
export const SKYLINE_FILL = 0.8;

/**
 * Between what distances a building the belt draws whole passes from the
 * skyline's shape to its own, in metres: over the last hundred metres of the
 * belt's reach (400), where the air has taken most of what they differ by.
 */
export const SKYLINE_HANDOVER_METRES = [290, 380] as const;

/** The same for one the belt has no room for, which fades out instead. */
export const SKYLINE_LEAVES_METRES = [170, 240] as const;

/**
 * Over how many metres of riding a building's shape is eased once the belt has
 * taken the building up or let it go — see the header.
 */
export const SKYLINE_SWAP_METRES = 40;

/** Over how many metres of riding a building planned mid-ride comes out of the haze — #4829. */
export const SKYLINE_ARRIVES_METRES = 60;

/**
 * Over how many metres of riding a building rises or sinks to the ground a
 * later plan puts it on — #4829: **40**, less than the rider goes between where
 * one is first planned whole (450 m off at the least, `open-world/
 * tile-buildings.ts`) and where the belt may draw it (400 m).
 */
export const SKYLINE_SETTLES_METRES = 40;

/** A building's height, in metres, at which it is counted neither nearer nor further than it is. */
const ORDINARY_HEIGHT_METRES = 9;

/** A tower's height, in metres, past which it is counted nearer by the square root of its height. */
const TOWER_HEIGHT_METRES = 22.5;

/**
 * How many times nearer a building of `height` metres counts than it stands:
 * by its height up to 2.5 times at {@link TOWER_HEIGHT_METRES}, and past that
 * by its square root, so 5 times at 90 m — #4881.
 *
 * It was 2.5 for every tower, so where a city's towers fill the room for
 * triangles they all went at one distance, and a landmark behind them with the
 * rest: on the densest built-in route 3 in 100 of those over 80 m stood, and
 * now 13 do. By the whole of the height 26 would, and more of the blocks of
 * ten storeys nearer to would go for them.
 */
export function skylineTallness(height: number): number {
  const most = TOWER_HEIGHT_METRES / ORDINARY_HEIGHT_METRES;
  return height > TOWER_HEIGHT_METRES
    ? most * Math.sqrt(height / TOWER_HEIGHT_METRES)
    : Math.max(1, height / ORDINARY_HEIGHT_METRES);
}

const smooth = (from: number, to: number, at: number): number => {
  const share = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/**
 * How much of a building's shape is drawn, from 0 to 1, at `distance` metres:
 * `tallness` is {@link skylineTallness}'s, `reach` and `furthest` the belt's
 * now, `whole` whether the mapped buildings' belt draws it whole, and `since`
 * how many metres have been ridden since that last changed.
 * {@link SKYLINE_COVER_GLSL} is the same arithmetic on the GPU.
 *
 * @test-facing held by `skyline.test.ts`, which walks a rider past a building
 * and reads that it never steps; the shader applies its own copy
 */
export function skylineCover(
  distance: number,
  tallness: number,
  reach: number,
  furthest: number,
  whole: boolean,
  since = SKYLINE_SWAP_METRES,
): number {
  const fades = 1 - SKYLINE_FADE_SHARE;
  const left = smooth(...SKYLINE_LEAVES_METRES, distance);
  const was = whole ? left : 1;
  const is = whole ? smooth(...SKYLINE_HANDOVER_METRES, distance) : left;
  return (
    (was + (is - was) * smooth(0, SKYLINE_SWAP_METRES, since)) *
    (1 - smooth(reach * fades, reach, distance / tallness)) *
    (1 - smooth(furthest * fades, furthest, distance))
  );
}

/** {@link skylineCover} for a shader. `whole` is 1 or 0. */
export const SKYLINE_COVER_GLSL = /* glsl */ `
float oylSkylineCover( float away, float tallness, float reach, float furthest, float whole, float since ) {
	float left = smoothstep( ${glsl(SKYLINE_LEAVES_METRES[0])}, ${glsl(SKYLINE_LEAVES_METRES[1])}, away );
	float handed = smoothstep( ${glsl(SKYLINE_HANDOVER_METRES[0])}, ${glsl(SKYLINE_HANDOVER_METRES[1])}, away );
	float near = mix( mix( 1.0, left, whole ), mix( left, handed, whole ), smoothstep( 0.0, ${glsl(SKYLINE_SWAP_METRES)}, since ) );
	float far = smoothstep( reach * ${glsl(1 - SKYLINE_FADE_SHARE)}, reach, away / tallness );
	return near * ( 1.0 - far ) * ( 1.0 - smoothstep( furthest * ${glsl(1 - SKYLINE_FADE_SHARE)}, furthest, away ) );
}
`;

/**
 * How much of a building planned mid-ride is drawn, `since` metres after it was
 * first given room, from 0 to 1 — #4829. Multiplies {@link skylineCover}, and
 * {@link SKYLINE_COMING_GLSL} is the same on the GPU.
 *
 * @test-facing held by `skyline.test.ts`, as {@link skylineCover} is
 */
export function skylineArrived(since: number): number {
  return smooth(0, SKYLINE_ARRIVES_METRES, since);
}

/** What is left of a rise of `metres`, `since` metres of riding after it began — #4829. */
export function skylineRise(metres: number, since: number): number {
  return metres * (1 - smooth(0, SKYLINE_SETTLES_METRES, since));
}

/** {@link skylineArrived} and {@link skylineRise} for a shader. */
export const SKYLINE_COMING_GLSL = /* glsl */ `
float oylSkylineArrived( float since ) {
	return smoothstep( 0.0, ${glsl(SKYLINE_ARRIVES_METRES)}, since );
}
float oylSkylineRise( float metres, float since ) {
	return metres * ( 1.0 - smoothstep( 0.0, ${glsl(SKYLINE_SETTLES_METRES)}, since ) );
}
`;

/** Which of a plan's triangles the skyline draws: its walls, its roof and its spire. */
export const SKYLINE_ROLES: readonly SkylineRole[] = ['wall', 'roof', 'spire'];

/** How many triangles a plan's shape is. */
export function skylineTriangles(plan: SkylinePlan): number {
  let floats = 0;
  for (const role of SKYLINE_ROLES) floats += plan.triangles[role].length;
  return floats / (3 * FOOTPRINT_VERTEX_FLOATS);
}

/**
 * What each surface's photograph comes to from a kilometre off, in linear
 * light: the mean of its colour texture, measured. A plan's paint is laid over
 * it (`building-paint.ts`).
 */
const SEEN_FROM_AFAR: Readonly<
  Partial<Record<StructureSurface, readonly [number, number, number]>>
> = {
  brick: [0.39, 0.3, 0.21],
  render: [0.52, 0.52, 0.51],
  concrete: [0.36, 0.32, 0.24],
  corrugated: [0.41, 0.45, 0.43],
  planks: [0.13, 0.12, 0.1],
  stone: [0.25, 0.19, 0.13],
  'roof-tiles': [0.3, 0.09, 0.03],
  slate: [0.2, 0.2, 0.2],
  'flat-roof': [0.23, 0.23, 0.21],
};

/** A tower's curtain wall, glass and frames together. *By eye, against the belt's own.* */
const GLAZED: readonly [number, number, number] = [0.13, 0.15, 0.18];

/** Whether a plan's walls are a curtain wall, off their first vertex. */
const drawnGlazed = (role: SkylineRole, floats: Float32Array): boolean =>
  role === 'wall' && ((floats[STYLE_OFFSET + 1] ?? 0) & STYLE_GLAZED) !== 0;

const ANY_SURFACE: readonly [number, number, number] = [0.35, 0.33, 0.3];

/** A plan's paint by role, laid over its surface's own colour. */
export type SkylinePaint = (
  plan: SkylinePlan,
  role: SkylineRole,
) => readonly [number, number, number];

/** How wide a band of distance the choice is made in, in metres. */
const BAND_METRES = 10;

/**
 * How many plans' facts are worked out a frame: **1 500**, under half a
 * millisecond on a desktop. A city's route has thousands, and a map can be
 * taken up while it is ridden (#4408), so that frame does not do them all.
 */
export const SKYLINE_FACTS_A_FRAME = 1_500;

/** What a choice reads of every plan, side by side, worked out once a set of buildings. */
interface SkylineFacts extends Pick<FarTown, 'x' | 'z' | 'tallness'> {
  /** How many of the plans are worked out. */
  done: number;
  /** How many triangles each one's shape is. */
  readonly triangles: Uint16Array;
}

const factsOf = new WeakMap<MappedBuildings, SkylineFacts>();

/** The facts of `buildings`, up to `most` more of them worked out than there were. */
function skylineFacts(buildings: MappedBuildings, most: number): SkylineFacts {
  const { plans } = buildings;
  let facts = factsOf.get(buildings);
  if (facts === undefined) {
    facts = {
      done: 0,
      x: new Float64Array(plans.length),
      z: new Float64Array(plans.length),
      tallness: new Float32Array(plans.length),
      triangles: new Uint16Array(plans.length),
    };
    factsOf.set(buildings, facts);
  }
  for (const end = Math.min(plans.length, facts.done + most); facts.done < end; facts.done += 1) {
    const plan = plans[facts.done] as FootprintPlan;
    // #4861: a building mapped in parts is one place and one height, its foot's
    // and its top's, so its crown comes and goes with what it stands on.
    const foot = buildings.foot[facts.done] as number;
    const { x, z } = (plans[foot] as FootprintPlan).centroid;
    facts.x[facts.done] = x;
    facts.z[facts.done] = z;
    facts.tallness[facts.done] = skylineTallness(buildings.height[foot] as number);
    facts.triangles[facts.done] = skylineTriangles(plan);
  }
  return facts;
}

/**
 * Whether {@link SkylineShapes.choose} may be asked for `buildings` on this
 * frame, having worked out {@link SKYLINE_FACTS_A_FRAME} more of what it
 * reads. A set of that many or fewer is ready the first time it is asked after.
 * A route's can be more. A free ride's are ready as they come (`far-town.ts`).
 */
export function skylineReady(buildings: MappedBuildings): boolean {
  if (buildings.far !== undefined) return true;
  return skylineFacts(buildings, SKYLINE_FACTS_A_FRAME).done === buildings.plans.length;
}

/** A building, by its number in a free ride's distance or by where a route's stands. */
type SkylineKey = number | string;

/** What the belt last did with a building: took it up (`whole`) or let it go, and when. */
interface Swap {
  /** Its place in the set of buildings it was last seen in. */
  readonly index: number;
  readonly whole: boolean;
  /** What {@link SkylineShapes.ridden} was. */
  readonly at: number;
}

/** Where a building stands, as a key: no two parts of one share a base and a middle. */
const placeOf = ({ centroid, base }: FootprintPlan): string =>
  `${String(centroid.x)},${String(centroid.z)},${String(base)}`;

/** How a building of a free ride's distance came to be drawn as it is — #4829. */
interface Stand {
  /** What {@link SkylineShapes.ridden} was when it was given room. */
  readonly arrived: number;
  /** The ground it is drawn on; and what is left to rise or sink to it, from when. */
  ground: number;
  rise: number;
  since: number;
}

/** What the skyline is chosen out of: a route's plans, or a free ride's distance. */
interface Town {
  readonly count: number;
  readonly facts: Pick<SkylineFacts, 'x' | 'z' | 'tallness'> & {
    readonly triangles: Uint16Array | Uint32Array;
  };
  readonly plans: readonly SkylinePlan[];
  key(index: number): SkylineKey;
  /** Where the building of `key` is, last seen at `was`; `undefined` where it is not here. */
  find(key: SkylineKey, was: number): number | undefined;
}

function townOf(buildings: MappedBuildings): Town {
  const { far, plans } = buildings;
  if (far !== undefined) {
    return {
      count: far.count,
      facts: far,
      plans: far.plans,
      key: (index) => far.numbers[index] as number,
      find: (key) => far.at(key as number),
    };
  }
  return {
    count: plans.length,
    facts: skylineFacts(buildings, Number.POSITIVE_INFINITY),
    plans,
    key: (index) => placeOf(plans[index] as FootprintPlan),
    // Its index is this set's, or it is another set's and not looked for.
    find: (key, was) => {
      const plan = plans[was];
      return plan !== undefined && placeOf(plan) === key ? was : undefined;
    },
  };
}

/** How far `room` triangles reach over `bands` of {@link BAND_METRES}, the nearest first. */
function reachOf(bands: Uint32Array, room: number): number {
  let held = 0;
  let reach = 0;
  for (const band of bands) {
    held += band;
    if (held > room) break;
    reach += BAND_METRES;
  }
  return reach;
}

/** A building a choice may draw: which it is, how far off, and how far it is counted. */
interface Seen {
  readonly index: number;
  readonly away: number;
  readonly counted: number;
}

/**
 * The skyline as the numbers it is drawn from, chosen again every
 * {@link SKYLINE_STRIDE_METRES} and written furthest building first, so that
 * each is painted over those behind it.
 */
export class SkylineShapes {
  /** Three a vertex, local metres. */
  readonly position = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 9);
  /** Three a vertex, unit length. */
  readonly normal = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 9);
  /** Three a vertex, linear, unlit. */
  readonly colour = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 9);
  /**
   * Three a vertex: windows along the wall, storeys up it, and how many
   * storeys up the last window ends, which is nought on a face with none. The
   * first counts on from a whole number of the building's own, by which
   * `facade.ts`' hash lights the same rooms at dusk as it lights near to.
   */
  readonly windows = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 9);
  /**
   * Two a vertex: the whole number the storeys count on from, for the same
   * hash; and what {@link ridden} was when the belt took the building up or
   * let it go.
   */
  readonly seed = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 6);
  /**
   * Four a vertex, the same all over a building: its middle's `x`, the ground
   * under it, its middle's `z`, and its {@link skylineTallness}, under nought where the
   * mapped buildings' belt draws it whole. A raised part's middle is its foot's (#4861).
   */
  readonly place = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 12);
  /**
   * Three a vertex, the same all over a building — #4829: what {@link ridden}
   * was when it was given room ({@link skylineArrived}), and how far it has to
   * rise or sink to the ground it is written on, and from when
   * ({@link skylineRise}). Of a route's, which has it all from the start, the
   * first is long ago and the second nought.
   */
  readonly coming = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 9);
  /** How many vertices are written, and of how many buildings. */
  vertices = 0;
  buildings = 0;
  /** Where the fade ends now: for ordinary buildings, and for any at all. */
  reach = 0;
  furthest = 0;
  /** How far the camera has gone since the first choice, in metres. */
  ridden = 0;

  readonly #paint: SkylinePaint;
  /** Where the reach is going. */
  #wanted = 0;
  #of: MappedBuildings | undefined;
  /** Where the last choice was made, and where the camera was last frame. */
  #choseX = 0;
  #choseZ = 0;
  #lastX = 0;
  #lastZ = 0;
  /** Every building the belt draws, and those it let go in the last {@link SKYLINE_SWAP_METRES}, by {@link placeOf}. */
  #swaps = new Map<SkylineKey, Swap>();
  /** Every building of a free ride's distance that has been given room. */
  readonly #stands = new WeakMap<SkylinePlan, Stand>();

  constructor(paint: SkylinePaint) {
    this.#paint = paint;
  }

  /** Whether {@link choose} is due: another set of buildings, or a stride gone. */
  due(buildings: MappedBuildings, x: number, z: number): boolean {
    return (
      buildings !== this.#of ||
      Math.hypot(x - this.#choseX, z - this.#choseZ) >= SKYLINE_STRIDE_METRES
    );
  }

  /** Moves the reach towards where the last choice put it, for a camera now at `(x, z)`. */
  ride(x: number, z: number): void {
    const ridden = Math.hypot(x - this.#lastX, z - this.#lastZ);
    this.#lastX = x;
    this.#lastZ = z;
    this.ridden += ridden;
    // A short reach has a narrow edge, so it is drawn in more slowly.
    const inwards = Math.min(SKYLINE_REACH_PACE.in, this.reach * SKYLINE_REACH_PACE.share);
    this.reach += Math.min(
      SKYLINE_REACH_PACE.out * ridden,
      Math.max(-inwards * ridden, this.#wanted - this.reach),
    );
  }

  /**
   * Chooses the skyline seen from `(x, z)` out of `buildings` and writes it,
   * in at most `triangles`. Every building whose {@link skylineCover} can be
   * more than nought before the next choice is written; `whole` holds the
   * places of the plans the mapped buildings' belt draws. `late` says that the
   * ride was drawn without its buildings before now, so that its first skyline
   * comes out of the haze as they ride, and does not stand up at once.
   */
  choose(
    buildings: MappedBuildings,
    whole: ReadonlySet<number>,
    x: number,
    z: number,
    triangles: number,
    late = false,
  ): void {
    const town = townOf(buildings);
    const { facts } = town;
    const { far } = buildings;
    const first = this.#of === undefined;
    const swaps = this.#swapped(town, wholeIn(buildings, whole), x, z, first);
    const room = Math.max(0, Math.min(triangles, REALISTIC_SKYLINE_TRIANGLES));
    // How many triangles each band of counted distance holds; and of those given room before.
    const bands = new Uint32Array(Math.ceil(SKYLINE_REACH_METRES / BAND_METRES) + 1);
    const standing = far === undefined ? bands : new Uint32Array(bands.length);
    const seen: Seen[] = [];
    const waiting: Seen[] = [];
    for (let index = 0; index < town.count; index += 1) {
      const dx = (facts.x[index] as number) - x;
      const dz = (facts.z[index] as number) - z;
      const away = Math.sqrt(dx * dx + dz * dz);
      if (away > SKYLINE_FURTHEST_METRES + SKYLINE_STRIDE_METRES) continue;
      const swap = swaps.get(index);
      const eased = swap === undefined || this.ridden - swap.at >= SKYLINE_SWAP_METRES;
      const [from] = swap?.whole === true ? SKYLINE_HANDOVER_METRES : SKYLINE_LEAVES_METRES;
      if (eased && away < from - SKYLINE_STRIDE_METRES) continue;
      // #4881: at the nearest it is counted before the next choice, by when the camera may be
      // a stride nearer to it. Of a tower's counted distance that is less than of a house's.
      const counted = Math.max(0, away - SKYLINE_STRIDE_METRES) / (facts.tallness[index] as number);
      if (counted > SKYLINE_REACH_METRES) continue;
      const band = Math.floor(counted / BAND_METRES);
      bands[band] = (bands[band] as number) + (facts.triangles[index] as number);
      if (far === undefined || this.#stands.has(town.plans[index] as SkylinePlan)) {
        seen.push({ index, away, counted });
        if (far === undefined) continue;
        standing[band] = (standing[band] as number) + (facts.triangles[index] as number);
      } else {
        waiting.push({ index, away, counted });
      }
    }
    // How far the room reaches: all of it, and the part the reach is chosen by.
    const full = reachOf(standing, room);
    this.#wanted = Math.min(SKYLINE_REACH_METRES, reachOf(bands, room * SKYLINE_FILL));
    // A ride's first skyline is simply there; after that the reach only moves.
    this.reach = first && !late ? this.#wanted : Math.min(this.reach, full);
    this.furthest = SKYLINE_FURTHEST_METRES;
    this.#of = buildings;
    this.#choseX = x;
    this.#choseZ = z;
    if (first) {
      this.#lastX = x;
      this.#lastZ = z;
    }
    const kept = Math.min(full, Math.max(this.reach, this.#wanted));
    const drawn = seen.filter((each) => each.counted < kept);
    if (waiting.length > 0) {
      const taken = drawn.reduce((sum, { index }) => sum + (facts.triangles[index] as number), 0);
      const now = first && !late ? -SKYLINE_ARRIVES_METRES : this.ridden;
      for (const each of roomLeftFor(waiting, facts.triangles, room - taken, kept)) {
        const plan = town.plans[each.index] as SkylinePlan;
        const ground = far?.ground[each.index] ?? plan.ground;
        // One the belt draws, or has just let go, has been there: its shape is owed at once.
        const arrived = swaps.has(each.index) ? -SKYLINE_ARRIVES_METRES : now;
        this.#stands.set(plan, { arrived, ground, rise: 0, since: 0 });
        drawn.push(each);
      }
    }
    this.vertices = 0;
    this.buildings = 0;
    for (const { index } of drawn.sort((a, b) => b.away - a.away)) {
      const plan = town.plans[index] as SkylinePlan;
      const swap = swaps.get(index);
      const stand = far === undefined ? undefined : this.#settled(plan, far, index, swap);
      this.#write(plan, facts, index, swap, stand);
      this.buildings += 1;
    }
  }

  /**
   * How the building of a free ride's distance at `index` stands, moved to the
   * ground a later plan has put it on — #4829: from where it is drawn now, and
   * over {@link SKYLINE_SETTLES_METRES}. At once where the belt draws it whole,
   * which draws it on that ground.
   */
  #settled(plan: SkylinePlan, far: FarTown, index: number, swap: Swap | undefined): Stand {
    const stand = this.#stands.get(plan) as Stand;
    const ground = far.ground[index] as number;
    if (ground !== stand.ground) {
      const left = skylineRise(stand.rise, this.ridden - stand.since);
      stand.rise = swap?.whole === true ? 0 : stand.ground + left - ground;
      stand.ground = ground;
      stand.since = this.ridden;
    }
    return stand;
  }

  /**
   * When each plan was taken up or let go by the belt, by its index in
   * `town`: at this choice, where it was not drawn as it is at the last. Kept
   * by its key and not by its index, which is another as a free ride goes on.
   * What a ride's first choice finds drawn has been there all along, and one
   * let go nearer than a shape is ever drawn whole just goes.
   */
  #swapped(
    town: Town,
    whole: Iterable<number>,
    x: number,
    z: number,
    first: boolean,
  ): ReadonlyMap<number, Swap> {
    const { facts } = town;
    const before = this.#swaps;
    this.#swaps = new Map();
    const swaps = new Map<number, Swap>();
    const keep = (index: number, key: SkylineKey, swap: Swap): void => {
      this.#swaps.set(key, swap);
      swaps.set(index, swap);
    };
    for (const index of whole) {
      const key = town.key(index);
      const was = before.get(key);
      const at = first ? -SKYLINE_SWAP_METRES : this.ridden;
      keep(index, key, was?.whole === true ? was : { index, whole: true, at });
      before.delete(key);
    }
    for (const [key, was] of before) {
      const index = town.find(key, was.index);
      if (index === undefined) continue;
      const away = Math.hypot((facts.x[index] as number) - x, (facts.z[index] as number) - z);
      if (
        was.whole ? away >= SKYLINE_LEAVES_METRES[0] : this.ridden - was.at < SKYLINE_SWAP_METRES
      ) {
        keep(index, key, was.whole ? { index, whole: false, at: this.ridden } : was);
      }
    }
    return swaps;
  }

  #write(
    plan: SkylinePlan,
    facts: Town['facts'],
    index: number,
    swap: Swap | undefined,
    stand: Stand | undefined,
  ): void {
    const x = facts.x[index] as number;
    const z = facts.z[index] as number;
    const tallness = facts.tallness[index] as number;
    const tint = unpackInstanceTint(plan.tint);
    const across = Math.floor((tint.hueDegrees * Math.PI * 1_000) / 180);
    const up = Math.floor(tint.saturation * 1_000);
    const ground = stand?.ground ?? plan.ground;
    const lift = ground - plan.ground;
    const swappedAt = swap?.at ?? -SKYLINE_SWAP_METRES;
    const shownTallness = swap?.whole === true ? -tallness : tallness;
    const arrived = stand?.arrived ?? -SKYLINE_ARRIVES_METRES;
    const rise = stand?.rise ?? 0;
    const since = stand?.since ?? 0;
    for (const role of SKYLINE_ROLES) {
      const floats = plan.triangles[role];
      const surface = role === 'wall' ? plan.surfaces.wall : plan.surfaces.roof;
      // A shingled roof's paint is its whole colour; every other's is laid over its surface.
      const bare = role === 'roof' && plan.cladding.roof === 'shingle';
      const seen = bare ? ([1, 1, 1] as const) : (SEEN_FROM_AFAR[surface] ?? ANY_SURFACE);
      const paint = this.#paint(plan, role);
      const [red, green, blue] = tintedLinear(
        drawnGlazed(role, floats)
          ? GLAZED
          : [seen[0] * paint[0], seen[1] * paint[1], seen[2] * paint[2]],
        tint,
      );
      const { position, normal, colour, windows, seed, place, coming } = this;
      let to = this.vertices;
      for (let from = 0; from < floats.length; from += FOOTPRINT_VERTEX_FLOATS) {
        const by3 = to * 3;
        position[by3] = floats[from] as number;
        position[by3 + 1] = (floats[from + 1] as number) + lift;
        position[by3 + 2] = floats[from + 2] as number;
        normal[by3] = floats[from + 3] as number;
        normal[by3 + 1] = floats[from + 4] as number;
        normal[by3 + 2] = floats[from + 5] as number;
        colour[by3] = red;
        colour[by3 + 1] = green;
        colour[by3 + 2] = blue;
        windows[by3] = (floats[from + FACADE_OFFSET] as number) + across;
        windows[by3 + 1] = floats[from + FACADE_OFFSET + 1] as number;
        windows[by3 + 2] =
          role === 'wall' ? Math.max(0, floats[from + FACADE_OFFSET + 2] as number) : 0;
        seed[to * 2] = up;
        seed[to * 2 + 1] = swappedAt;
        place[to * 4] = x;
        place[to * 4 + 1] = ground;
        place[to * 4 + 2] = z;
        place[to * 4 + 3] = shownTallness;
        coming[by3] = arrived;
        coming[by3 + 1] = rise;
        coming[by3 + 2] = since;
        to += 1;
      }
      this.vertices = to;
    }
  }
}

/** Which of the skyline's own buildings the belt draws whole: `whole` holds its plans. */
function wholeIn({ far, plans }: MappedBuildings, whole: ReadonlySet<number>): Iterable<number> {
  if (far === undefined) return whole;
  const found: number[] = [];
  for (const index of whole) {
    const at = far.at(plans[index]?.place);
    if (at !== undefined) found.push(at);
  }
  return found;
}

/**
 * Those of `waiting` there is room for — #4829: the nearest counted, up to
 * `kept` metres and in at most `room` triangles; the pieces of one building,
 * which are counted alike, together or not at all.
 */
function roomLeftFor(
  waiting: readonly Seen[],
  triangles: ArrayLike<number>,
  room: number,
  kept: number,
): readonly Seen[] {
  const near = waiting.filter((each) => each.counted < kept).sort((a, b) => a.counted - b.counted);
  let taken = 0;
  let left = room;
  for (let from = 0; from < near.length; from = taken) {
    const { counted } = near[from] as Seen;
    let to = from;
    for (; near[to]?.counted === counted; to += 1) {
      left -= triangles[(near[to] as Seen).index] as number;
    }
    if (left < 0) break;
    taken = to;
  }
  return near.slice(0, taken);
}

/**
 * How much of the sky's light a wall is lit by: **0.5**. A wall sees half the
 * sky, and ground under it. *By eye, laid over the belt's own walls.*
 */
const SKY_SHARE = 0.5;

/** What grime, joints and the shade of eaves leave of a clean wall's light. *By eye, the same way.* */
const WEATHERED = 0.88;

/** How much of the light a pane of glass gives back, by day, against its wall. */
const PANE = 0.35;

/** A window's part of its bay and its storey: from, to, sill and head. */
const PANE_IN_CELL = [0.35, 0.65, 0.32, 0.74] as const;

/** The vertex shader's declarations, and its part after `begin_vertex`. */
export const SKYLINE_VERTEX_PARS_GLSL = /* glsl */ `
attribute vec3 oylSkyWindows;
attribute vec2 oylSkySeed;
attribute vec4 oylSkyPlace;
attribute vec3 oylSkyComing;
uniform float oylSkyReach;
uniform float oylSkyFurthest;
uniform float oylSkyRidden;
varying vec3 vOylSkyWindows;
varying vec4 vOylSkyAt;
varying vec3 vOylSkyNormal;
${SKYLINE_COVER_GLSL}
${SKYLINE_COMING_GLSL}
`;

export const SKYLINE_VERTEX_GLSL = /* glsl */ `
	float oylAway = distance( cameraPosition.xz, oylSkyPlace.xz );
	vOylSkyWindows = oylSkyWindows;
	vOylSkyAt = vec4( position.y - oylSkyPlace.y, oylAway, oylSkylineCover( oylAway, abs( oylSkyPlace.w ), oylSkyReach, oylSkyFurthest, step( oylSkyPlace.w, 0.0 ), oylSkyRidden - oylSkySeed.y ), oylSkySeed.x );
	vOylSkyAt.z *= oylSkylineArrived( oylSkyRidden - oylSkyComing.x );
	transformed.y += oylSkylineRise( oylSkyComing.y, oylSkyRidden - oylSkyComing.z );
	vOylSkyNormal = normal;
`;

/** The fragment shader's declarations. */
export const SKYLINE_FRAGMENT_PARS_GLSL = /* glsl */ `
uniform float oylSunAmbient;
uniform float oylSunDirect;
uniform vec3 oylSunToward;
uniform vec3 oylImpostorSun;
uniform vec3 oylWindowGlow;
varying vec3 vOylSkyWindows;
varying vec4 vOylSkyAt;
varying vec3 vOylSkyNormal;
`;

/**
 * The fragment shader's part in place of `color_fragment`: the wall or roof,
 * lit by the frame's sun as the far trees are (`three-renderer.ts` §`FOLIAGE`),
 * and its windows, which melt into the wall's own shade as they come down to a
 * pixel, so nothing glitters. `litShare` is `weather-look.ts`
 * §`DUSK_LIT_ROOM_SHARE`: the rooms lit at dusk are the ones lit near to.
 */
export const skylineFragmentGlsl = (litShare: number): string => {
  const [left, right, sill, head] = PANE_IN_CELL;
  return /* glsl */ `
	diffuseColor.rgb = ${glsl(WEATHERED)} * vColor.rgb * oylImpostorSun * ( ${glsl(SKY_SHARE)} * oylSunAmbient + oylSunDirect * max( dot( normalize( vOylSkyNormal ), oylSunToward ), 0.0 ) ) / max( oylSunAmbient + oylSunDirect * 0.5, 1e-4 );
	{
		vec2 oylCell = floor( vOylSkyWindows.xy );
		vec2 oylIn = vOylSkyWindows.xy - oylCell;
		vec2 oylWide = max( fwidth( vOylSkyWindows.xy ), 1e-4 );
		float oylHas = step( 0.0, vOylSkyWindows.y ) * step( oylCell.y + ${glsl(head)}, vOylSkyWindows.z );
		vec2 oylPane = clamp( ( oylIn - vec2( ${glsl(left)}, ${glsl(sill)} ) ) / oylWide + 0.5, 0.0, 1.0 ) * clamp( ( vec2( ${glsl(right)}, ${glsl(head)} ) - oylIn ) / oylWide + 0.5, 0.0, 1.0 );
		float oylFine = smoothstep( 0.3, 0.7, max( oylWide.x, oylWide.y ) );
		float oylGlass = oylHas * mix( oylPane.x * oylPane.y, ${glsl(Number(((right - left) * (head - sill)).toFixed(4)))}, oylFine );
		float oylHash = fract( sin( dot( oylCell + vec2( 0.0, vOylSkyAt.w ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
		float oylLit = mix( step( ${glsl(1 - litShare)}, oylHash ), ${glsl(litShare)}, oylFine );
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ${glsl(PANE)} + oylWindowGlow * oylLit, oylGlass );
	}
	diffuseColor.a = vOylSkyAt.z;
`;
};
