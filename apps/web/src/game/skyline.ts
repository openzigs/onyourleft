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
  type FootprintRole,
} from './footprint-buildings';
import { glsl } from './far-hills';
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
 * How far the skyline of `buildings` may reach. A route's are all planned
 * before it is ridden. A free ride plans its own as it goes, and only those
 * within {@link MappedBuildings.plannedReach} are sure to have been: past it a
 * building would stand up out of nothing as a plan arrived.
 */
export function skylineLimits(buildings: MappedBuildings): {
  /** For a building of ordinary height, and for any at all, in metres. */
  readonly reach: number;
  readonly furthest: number;
} {
  if (buildings.plannedReach === undefined) {
    return { reach: SKYLINE_REACH_METRES, furthest: SKYLINE_FURTHEST_METRES };
  }
  const sure = Math.max(0, buildings.plannedReach - SKYLINE_STRIDE_METRES);
  return { reach: sure, furthest: sure };
}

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

/** Which of a plan's triangles the skyline draws: its walls, its roof and its spire. */
export const SKYLINE_ROLES: readonly FootprintRole[] = ['wall', 'roof', 'spire'];

/** How many triangles a plan's shape is. */
export function skylineTriangles(plan: FootprintPlan): number {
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
const drawnGlazed = (role: FootprintRole, floats: Float32Array): boolean =>
  role === 'wall' && ((floats[STYLE_OFFSET + 1] ?? 0) & STYLE_GLAZED) !== 0;

const ANY_SURFACE: readonly [number, number, number] = [0.35, 0.33, 0.3];

/** A plan's paint by role, laid over its surface's own colour. */
export type SkylinePaint = (
  plan: FootprintPlan,
  role: FootprintRole,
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
interface SkylineFacts {
  /** How many of the plans are worked out. */
  done: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly tallness: Float32Array;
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
 * A route's can be more, and so can a free ride's in a dense city, which plans
 * every building within 600 m and is another set every 150 m.
 */
export function skylineReady(buildings: MappedBuildings): boolean {
  return skylineFacts(buildings, SKYLINE_FACTS_A_FRAME).done === buildings.plans.length;
}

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
  #swaps = new Map<string, Swap>();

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
    const { plans } = buildings;
    const facts = skylineFacts(buildings, Number.POSITIVE_INFINITY);
    const limits = skylineLimits(buildings);
    const first = this.#of === undefined;
    const swaps = this.#swapped(plans, facts, whole, x, z, first);
    const room = Math.max(0, Math.min(triangles, REALISTIC_SKYLINE_TRIANGLES));
    // How many triangles each band of counted distance holds.
    const bands = new Uint32Array(Math.ceil(limits.reach / BAND_METRES) + 1);
    const seen: { readonly plan: number; readonly away: number; readonly counted: number }[] = [];
    for (let plan = 0; plan < plans.length; plan += 1) {
      const dx = (facts.x[plan] as number) - x;
      const dz = (facts.z[plan] as number) - z;
      const away = Math.sqrt(dx * dx + dz * dz);
      if (away > limits.furthest + SKYLINE_STRIDE_METRES) continue;
      const swap = swaps.get(plan);
      const eased = swap === undefined || this.ridden - swap.at >= SKYLINE_SWAP_METRES;
      const [from] = swap?.whole === true ? SKYLINE_HANDOVER_METRES : SKYLINE_LEAVES_METRES;
      if (eased && away < from - SKYLINE_STRIDE_METRES) continue;
      // #4881: at the nearest it is counted before the next choice, by when the camera may be
      // a stride nearer to it. Of a tower's counted distance that is less than of a house's.
      const counted = Math.max(0, away - SKYLINE_STRIDE_METRES) / (facts.tallness[plan] as number);
      if (counted > limits.reach) continue;
      const band = Math.floor(counted / BAND_METRES);
      bands[band] = (bands[band] as number) + (facts.triangles[plan] as number);
      seen.push({ plan, away, counted });
    }
    // How far the room reaches: all of it, and the part the reach is chosen by.
    let held = 0;
    let filled = 0;
    let full = 0;
    for (const band of bands) {
      held += band;
      if (held > room) break;
      full += BAND_METRES;
      if (held <= room * SKYLINE_FILL) filled += BAND_METRES;
    }
    this.#wanted = Math.min(limits.reach, filled);
    // A ride's first skyline is simply there; after that the reach only moves.
    this.reach = first && !late ? this.#wanted : Math.min(this.reach, full);
    this.furthest = limits.furthest;
    this.#of = buildings;
    this.#choseX = x;
    this.#choseZ = z;
    if (first) {
      this.#lastX = x;
      this.#lastZ = z;
    }
    const kept = Math.min(full, Math.max(this.reach, this.#wanted));
    this.vertices = 0;
    this.buildings = 0;
    for (const { plan } of seen
      .filter((each) => each.counted < kept)
      .sort((a, b) => b.away - a.away)) {
      this.#write(plans[plan] as FootprintPlan, facts, plan, swaps.get(plan));
      this.buildings += 1;
    }
  }

  /**
   * When each plan was taken up or let go by the belt, by its index in
   * `plans`: at this choice, where it was not drawn as it is at the last. Kept
   * by where a building stands and not by its index, which is another with
   * every plan of a free ride. What a ride's first choice finds drawn has been
   * there all along, and one let go nearer than a shape is ever drawn whole
   * just goes.
   */
  #swapped(
    plans: readonly FootprintPlan[],
    facts: SkylineFacts,
    whole: ReadonlySet<number>,
    x: number,
    z: number,
    first: boolean,
  ): ReadonlyMap<number, Swap> {
    const before = this.#swaps;
    this.#swaps = new Map();
    const swaps = new Map<number, Swap>();
    const keep = (index: number, place: string, swap: Swap): void => {
      this.#swaps.set(place, swap);
      swaps.set(index, swap);
    };
    for (const index of whole) {
      const place = placeOf(plans[index] as FootprintPlan);
      const was = before.get(place);
      const at = first ? -SKYLINE_SWAP_METRES : this.ridden;
      keep(index, place, was?.whole === true ? was : { index, whole: true, at });
      before.delete(place);
    }
    for (const [place, was] of before) {
      // Its index is this set's, or it is another set's and not looked for: a
      // free ride plans again as it refills, and lets few go as it does.
      const plan = plans[was.index];
      if (plan === undefined || placeOf(plan) !== place) continue;
      const away = Math.hypot(
        (facts.x[was.index] as number) - x,
        (facts.z[was.index] as number) - z,
      );
      if (
        was.whole ? away >= SKYLINE_LEAVES_METRES[0] : this.ridden - was.at < SKYLINE_SWAP_METRES
      ) {
        keep(
          was.index,
          place,
          was.whole ? { index: was.index, whole: false, at: this.ridden } : was,
        );
      }
    }
    return swaps;
  }

  #write(plan: FootprintPlan, facts: SkylineFacts, index: number, swap: Swap | undefined): void {
    const x = facts.x[index] as number;
    const z = facts.z[index] as number;
    const tallness = facts.tallness[index] as number;
    const tint = unpackInstanceTint(plan.tint);
    const across = Math.floor((tint.hueDegrees * Math.PI * 1_000) / 180);
    const up = Math.floor(tint.saturation * 1_000);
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
      for (let from = 0; from < floats.length; from += FOOTPRINT_VERTEX_FLOATS) {
        const to = this.vertices;
        for (let axis = 0; axis < 3; axis += 1) {
          this.position[to * 3 + axis] = floats[from + axis] as number;
          this.normal[to * 3 + axis] = floats[from + 3 + axis] as number;
        }
        this.colour[to * 3] = red;
        this.colour[to * 3 + 1] = green;
        this.colour[to * 3 + 2] = blue;
        this.windows[to * 3] = (floats[from + FACADE_OFFSET] as number) + across;
        this.windows[to * 3 + 1] = floats[from + FACADE_OFFSET + 1] as number;
        this.windows[to * 3 + 2] =
          role === 'wall' ? Math.max(0, floats[from + FACADE_OFFSET + 2] as number) : 0;
        this.seed[to * 2] = up;
        this.seed[to * 2 + 1] = swap?.at ?? -SKYLINE_SWAP_METRES;
        this.place[to * 4] = x;
        this.place[to * 4 + 1] = plan.ground;
        this.place[to * 4 + 2] = z;
        this.place[to * 4 + 3] = swap?.whole === true ? -tallness : tallness;
        this.vertices += 1;
      }
    }
  }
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
uniform float oylSkyReach;
uniform float oylSkyFurthest;
uniform float oylSkyRidden;
varying vec3 vOylSkyWindows;
varying vec4 vOylSkyAt;
varying vec3 vOylSkyNormal;
${SKYLINE_COVER_GLSL}
`;

export const SKYLINE_VERTEX_GLSL = /* glsl */ `
	float oylAway = distance( cameraPosition.xz, oylSkyPlace.xz );
	vOylSkyWindows = oylSkyWindows;
	vOylSkyAt = vec4( position.y - oylSkyPlace.y, oylAway, oylSkylineCover( oylAway, abs( oylSkyPlace.w ), oylSkyReach, oylSkyFurthest, step( oylSkyPlace.w, 0.0 ), oylSkyRidden - oylSkySeed.y ), oylSkySeed.x );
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
