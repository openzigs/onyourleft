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
 *   out before it would be near enough to read as a plain block.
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
 * takes a far block some twenty metres of road to go.
 */
export const SKYLINE_REACH_PACE = { out: 3, in: 10 } as const;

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
 * skyline's shape to its own, in metres. Over the last hundred metres of the
 * belt's reach (400), where the fog has taken four fifths of it.
 */
export const SKYLINE_HANDOVER_METRES = [290, 380] as const;

/** The same for one the belt has no room for, which fades out instead. */
export const SKYLINE_LEAVES_METRES = [170, 240] as const;

/** The most of a building the air takes at the skyline, near end and far end: never the whole of it, or a town is a bank of fog. */
export const SKYLINE_HAZE = [0.72, 0.84] as const;

/** A building's height, in metres, at which it is counted neither nearer nor further than it is. */
const ORDINARY_HEIGHT_METRES = 9;

/** How many times nearer the tallest is counted, at the most. */
const MOST_TALLNESS = 2.5;

/** How many times nearer a building of `height` metres counts than it stands: 1 to 2.5. */
export function skylineTallness(height: number): number {
  return Math.min(MOST_TALLNESS, Math.max(1, height / ORDINARY_HEIGHT_METRES));
}

const smooth = (from: number, to: number, at: number): number => {
  const share = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/**
 * How much of a building's shape is drawn, from 0 to 1, at `distance` metres:
 * `tallness` is {@link skylineTallness}'s, `reach` and `furthest` the belt's
 * now, and `whole` whether the mapped buildings' belt draws it whole.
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
): number {
  const [from, to] = whole ? SKYLINE_HANDOVER_METRES : SKYLINE_LEAVES_METRES;
  const near = 1 - SKYLINE_FADE_SHARE;
  return (
    smooth(from, to, distance) *
    (1 - smooth(reach * near, reach, distance / tallness)) *
    (1 - smooth(furthest * near, furthest, distance))
  );
}

/** {@link skylineCover} for a shader. `whole` is 1 or 0. */
export const SKYLINE_COVER_GLSL = /* glsl */ `
float oylSkylineCover( float away, float tallness, float reach, float furthest, float whole ) {
	float near = mix( smoothstep( ${glsl(SKYLINE_LEAVES_METRES[0])}, ${glsl(SKYLINE_LEAVES_METRES[1])}, away ), smoothstep( ${glsl(SKYLINE_HANDOVER_METRES[0])}, ${glsl(SKYLINE_HANDOVER_METRES[1])}, away ), whole );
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

/** How each plan's height counts and how many triangles its shape is, worked out once a set of buildings. */
interface SkylineFacts {
  /** The height of the ground each stands on. @see groundBeneath */
  readonly ground: Float32Array;
  readonly tallness: Float32Array;
  readonly triangles: Uint16Array;
}

const factsOf = new WeakMap<MappedBuildings, SkylineFacts>();

/**
 * How high the ground is under each plan: its own base, but for a part mapped
 * on a `min_height`, which has no plinth and whose base is in the air. That
 * one's is the nearest building's that does stand on the ground, so the top of
 * a tower mapped in parts comes into sight with the rest of it.
 */
function groundBeneath(plans: readonly FootprintPlan[]): Float32Array {
  const stands = (plan: FootprintPlan): boolean => plan.triangles.plinth.length > 0;
  return Float32Array.from(plans, (plan) => {
    if (stands(plan)) return plan.base;
    let nearest = Number.POSITIVE_INFINITY;
    let ground = plan.base;
    for (const other of plans) {
      if (!stands(other)) continue;
      const apart = Math.hypot(
        other.centroid.x - plan.centroid.x,
        other.centroid.z - plan.centroid.z,
      );
      if (apart < nearest) {
        nearest = apart;
        ground = Math.min(plan.base, other.base);
      }
    }
    return ground;
  });
}

function skylineFacts(buildings: MappedBuildings): SkylineFacts {
  const known = factsOf.get(buildings);
  if (known !== undefined) return known;
  const { plans } = buildings;
  const ground = groundBeneath(plans);
  const facts = {
    ground,
    tallness: Float32Array.from(plans, (plan, at) =>
      skylineTallness(plan.eaves - (ground[at] as number)),
    ),
    triangles: Uint16Array.from(plans, skylineTriangles),
  };
  factsOf.set(buildings, facts);
  return facts;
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
  /** One a vertex: the whole number the storeys count on from, for the same hash. */
  readonly seed = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 3);
  /**
   * Four a vertex, the same all over a building: its middle's `x`, the ground
   * under it, its middle's `z`, and its {@link skylineTallness}, under nought where the
   * mapped buildings' belt draws it whole.
   */
  readonly place = new Float32Array(REALISTIC_SKYLINE_TRIANGLES * 12);
  /** How many vertices are written, and of how many buildings. */
  vertices = 0;
  buildings = 0;
  /** Where the fade ends now: for ordinary buildings, and for any at all. */
  reach = 0;
  furthest = 0;

  readonly #paint: SkylinePaint;
  /** Where the reach is going. */
  #wanted = 0;
  #of: MappedBuildings | undefined;
  /** Where the last choice was made, and where the camera was last frame. */
  #choseX = 0;
  #choseZ = 0;
  #lastX = 0;
  #lastZ = 0;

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
    this.reach += Math.min(
      SKYLINE_REACH_PACE.out * ridden,
      Math.max(-SKYLINE_REACH_PACE.in * ridden, this.#wanted - this.reach),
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
    const facts = skylineFacts(buildings);
    const limits = skylineLimits(buildings);
    const room = Math.max(0, Math.min(triangles, REALISTIC_SKYLINE_TRIANGLES));
    // How many triangles each band of counted distance holds.
    const bands = new Uint32Array(
      Math.ceil((limits.reach + SKYLINE_STRIDE_METRES) / BAND_METRES) + 1,
    );
    const seen: { readonly plan: number; readonly away: number; readonly counted: number }[] = [];
    for (let plan = 0; plan < plans.length; plan += 1) {
      const { centroid } = plans[plan] as FootprintPlan;
      const away = Math.hypot(centroid.x - x, centroid.z - z);
      if (away > limits.furthest + SKYLINE_STRIDE_METRES) continue;
      const [from] = whole.has(plan) ? SKYLINE_HANDOVER_METRES : SKYLINE_LEAVES_METRES;
      if (away < from - SKYLINE_STRIDE_METRES) continue;
      const counted = away / (facts.tallness[plan] as number);
      if (counted > limits.reach + SKYLINE_STRIDE_METRES) continue;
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
    const most = (kept: number): number =>
      Math.max(0, Math.min(limits.reach, kept - SKYLINE_STRIDE_METRES));
    this.#wanted = most(filled);
    // A ride's first skyline is simply there; after that the reach only moves.
    const first = this.#of === undefined;
    this.reach = first && !late ? this.#wanted : Math.min(this.reach, most(full));
    this.furthest = limits.furthest;
    this.#of = buildings;
    this.#choseX = x;
    this.#choseZ = z;
    if (first) {
      this.#lastX = x;
      this.#lastZ = z;
    }
    const kept = Math.min(full, Math.max(this.reach, this.#wanted) + SKYLINE_STRIDE_METRES);
    this.vertices = 0;
    this.buildings = 0;
    for (const { plan } of seen
      .filter((each) => each.counted < kept)
      .sort((a, b) => b.away - a.away)) {
      this.#write(
        plans[plan] as FootprintPlan,
        facts.ground[plan] as number,
        facts.tallness[plan] as number,
        whole.has(plan),
      );
      this.buildings += 1;
    }
  }

  #write(plan: FootprintPlan, ground: number, tallness: number, whole: boolean): void {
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
        this.seed[to] = up;
        this.place[to * 4] = plan.centroid.x;
        this.place[to * 4 + 1] = ground;
        this.place[to * 4 + 2] = plan.centroid.z;
        this.place[to * 4 + 3] = whole ? -tallness : tallness;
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

/** Over how many metres up from its foot a far building comes out of the haze, a third at a time. */
const FOOT_MIST_METRES = 2.5;

/** The vertex shader's declarations, and its part after `begin_vertex`. */
export const SKYLINE_VERTEX_PARS_GLSL = /* glsl */ `
attribute vec3 oylSkyWindows;
attribute float oylSkySeed;
attribute vec4 oylSkyPlace;
uniform float oylSkyReach;
uniform float oylSkyFurthest;
varying vec3 vOylSkyWindows;
varying vec4 vOylSkyAt;
varying vec3 vOylSkyNormal;
${SKYLINE_COVER_GLSL}
`;

export const SKYLINE_VERTEX_GLSL = /* glsl */ `
	float oylAway = distance( cameraPosition.xz, oylSkyPlace.xz );
	vOylSkyWindows = oylSkyWindows;
	vOylSkyAt = vec4( position.y - oylSkyPlace.y, oylAway, oylSkylineCover( oylAway, abs( oylSkyPlace.w ), oylSkyReach, oylSkyFurthest, step( oylSkyPlace.w, 0.0 ) ), oylSkySeed );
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

/**
 * What the air takes, in the lines just before the fog is mixed in
 * (`three-renderer.ts` §`ATMOSPHERE_FRAGMENT`'s `fogFactor`): the fog as it
 * is, until that would hide a building altogether; and the foot of a far one
 * is in the haze the ground there has gone into.
 */
export const SKYLINE_HAZE_GLSL = /* glsl */ `
  fogFactor = min( fogFactor, mix( ${glsl(SKYLINE_HAZE[0])}, ${glsl(SKYLINE_HAZE[1])}, smoothstep( 300.0, 1500.0, vOylSkyAt.y ) ) );
  fogFactor = mix( fogFactor, 1.0, smoothstep( 300.0, 420.0, vOylSkyAt.y ) * exp( - max( vOylSkyAt.x, 0.0 ) / ${glsl(FOOT_MIST_METRES)} ) );
`;
