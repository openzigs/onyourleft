// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Traffic lights at the roadside where the map has them — #4365.
 *
 * The owner, 2026-12-14: *"I don't want the riders to obey them but could we
 * render them if they are there."* So a light here is **scenery only**. It is
 * a place, a heading and a fixed look handed to the view
 * (`port.ts` §`SceneFrame.signalPosts`), and nothing else reads it: not the
 * rider's motion, the pacer, a bot, a scenery cyclist, a moving car, a score,
 * the announcer or the trainer (`traffic-lights.test.ts` walks the importers).
 * No phase changes: the lamp shown is green and stays green, so nothing a
 * rider sees suggests stopping (`three-renderer.ts` §`SignalPostBelt`).
 *
 * ## Where a light stands — from the map's signal points
 *
 * The corridor's signals are `highway=traffic_signals` points, kept by
 * `@onyourleft/map-features` as a kind and a point (`WorldCorridor.signals`,
 * ADR 0054's entry of 2026-12-14). A signal **near the route** is one within
 * {@link TRAFFIC_LIGHT_REACH_METRES} of the drawn road's centreline, read off
 * the same two-metre chords every other placer reads (`road-grid.ts`).
 *
 * **One light per arm the route uses.** Each time the route passes a signal —
 * a run of the drawn road within reach of it — is one approach, and gets one
 * light: on an out-and-back through a junction the rider meets a light going
 * out and another coming back, each facing them. A junction mapped as a node
 * on each of its approaches gives one light an approach, not one a node: of
 * the lights the passes would stand nearer than
 * {@link TRAFFIC_LIGHT_MERGE_METRES} apart along the road, the first stays.
 *
 * The light stands {@link TRAFFIC_LIGHT_SETBACK_METRES} before the signal's
 * place on the road, on the rider's RIGHT — the side the racing line keeps,
 * as a road sign's is (`road-signs.ts`) — {@link TRAFFIC_LIGHT_LATERAL_METRES}
 * from the centreline: half a metre behind the kerb, on the bollards' line
 * where a pavement is laid (`streets.ts` §`WALK_FROM_KERB_METRES` keeps the
 * people walking 0.9 m out, clear of it). Its lamps face back along the road,
 * toward the rider who rides at it.
 *
 * ⚠️ **Never on a carriageway, a side road's mouth, a driveway or in water.**
 * A light whose footprint comes nearer than {@link TRAFFIC_LIGHT_ROAD_CLEAR_METRES}
 * to ANY stretch of the drawn road (a hairpin's other leg), or stands in the
 * water, is not built; and {@link trafficLightsClearOf} drops, a frame at a
 * time, one on a side road the frame draws or on a mapped building's driveway
 * or apron, by the rules that already keep a road sign off them, and one
 * within {@link TRAFFIC_LIGHT_STANDING_GAP_METRES} of a road sign, a piece of
 * street furniture, a marker post, a guard rail, a parked car or a scenery
 * item the frame draws. A light is never moved somewhere else.
 *
 * ## Cost
 *
 * The lights are found once a route, corridor, seed and mask
 * ({@link trafficLightsAt}' cache), at one short grid lookup a signal. A
 * frame takes the ones between its road's ends and keeps the
 * {@link TRAFFIC_LIGHTS_PER_FRAME} nearest the rider; `three-renderer.ts`
 * §`SignalPostBelt` draws them in one instanced call, inside
 * `realistic-budget.ts` §`REALISTIC_TRAFFIC_LIGHT_TRIANGLES`, on a rung that
 * draws the optional scenery (`quality.ts` §`SCENERY_STOPS_AT`).
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message.
 *
 * Pure, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';
import type { SignalFeature } from '@onyourleft/map-features';

import {
  boardsClearOfSideRoads,
  SIDE_ROAD_STRUCTURE_MARGIN_METRES,
  type SideRoad,
  type SideRoadClearance,
} from './cross-streets';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { terrainHeightAt } from './landform';
import { onDriveway, type MappedBuildings } from './mapped-buildings';
import { PARKED_CAR_BOX, type ParkedCar } from './parked-cars';
import { roadSegmentsNear } from './road-grid';
import { SIGN_FOOTPRINT, type RoadSign } from './road-signs';
import type { GuardRailPart } from './roadside-safety';
import type { ScatterItem } from './scatter';
import { footprintClearance, STRUCTURE_FOOTPRINTS, type Footprint } from './settlements';
import type { VillageStreet } from './streets';
import { drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import { inWater, waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/* ============================================================================
 * The rules
 * ========================================================================== */

/**
 * How near the drawn road's centreline a mapped signal must be to be the
 * route's: **12 m**. A signal is mapped on the road it controls, and the
 * route's line and the map's may sit a few metres apart; a signal on a
 * parallel street a block away is not the route's.
 */
export const TRAFFIC_LIGHT_REACH_METRES = 12;

/**
 * How far before a signal's place on the road its light stands: **10 m** —
 * behind the corner of a side road whose mouth the signal is mapped at, so
 * the light is not on it (`trafficLightsClearOf` drops one that still is).
 */
export const TRAFFIC_LIGHT_SETBACK_METRES = 10;

/**
 * The least distance along the road between two lights: **30 m**. A junction
 * mapped with a node on each approach is one light an approach, not four.
 */
export const TRAFFIC_LIGHT_MERGE_METRES = 30;

/**
 * How far from the centreline a light's pole stands: **3.85 m**, half a
 * metre behind the 3.5 m kerb (`streets.ts` §`KERB_LATERAL_METRES`), on the
 * line the bollards stand on.
 */
export const TRAFFIC_LIGHT_LATERAL_METRES = ROAD_WIDTH_METRES / 2 + 0.35;

/**
 * The least distance a light's footprint keeps from ANY stretch of the drawn
 * road's centreline: **3.6 m**, the carriageway's half-width and 0.1 m, so no
 * part of it — the housing's inner edge is 3.68 m out — overhangs a kerb.
 */
export const TRAFFIC_LIGHT_ROAD_CLEAR_METRES = ROAD_WIDTH_METRES / 2 + 0.1;

/** The most lights one frame carries: **16**, the nearest the rider. @see nearestTrafficLights */
export const TRAFFIC_LIGHTS_PER_FRAME = 16;

/* ============================================================================
 * The kit's dimensions — what `three-renderer.ts` §`signalPostGeometry` builds
 * ========================================================================== */

/** The pole's shaft, across: **12 cm**, eight-sided. */
export const TRAFFIC_LIGHT_POLE_METRES = 0.12;

/** How far into the ground the pole is set: **0.3 m**, so it never floats over a dip. */
export const TRAFFIC_LIGHT_FOOTING_METRES = 0.3;

/**
 * The pole's cast base: **0.11 m** in radius to **0.38 m** above the ground,
 * then drawn in to the shaft by **0.5 m**. Narrower across than the housing,
 * so it adds nothing to {@link TRAFFIC_LIGHT_FOOTPRINT}'s width; behind the
 * pole it stands {@link TRAFFIC_LIGHT_MODEL_OVERHANG}'s `back` outside it.
 */
export const TRAFFIC_LIGHT_BASE = { radius: 0.11, shoulder: 0.38, neck: 0.5 } as const;

/** How tall the pole's pointed cap is, the last of it under the light's top: **0.04 m**. */
export const TRAFFIC_LIGHT_CAP_METRES = 0.04;

/**
 * The two brackets that hold the head off the pole: each a square arm
 * **0.03 m** from its middle to a side, **0.1 m** in from the housing's top
 * and from its foot.
 */
export const TRAFFIC_LIGHT_BRACKET = { half: 0.03, inset: 0.1 } as const;

/**
 * The signal head: **0.34 m** wide and **0.9 m** tall, three sections of
 * 0.3 m, and **0.3 m** from the pole's face to the visors' tips.
 */
export const TRAFFIC_LIGHT_HEAD = { width: 0.34, height: 0.9, depth: 0.3 } as const;

/**
 * How {@link TRAFFIC_LIGHT_HEAD}'s depth is spent, from the pole outward:
 * the brackets' **0.04 m** stand-off, the housing's **0.12 m**, and the
 * visors' **0.14 m** over each lens. They sum to the head's depth.
 */
export const TRAFFIC_LIGHT_HEAD_DEPTHS = { standoff: 0.04, housing: 0.12, visor: 0.14 } as const;

/**
 * How far the backplate stands out round the housing: **0.07 m**, its outer
 * half the yellow reflective border.
 *
 * ⚠️ **Wider than {@link TRAFFIC_LIGHT_FOOTPRINT}, and still behind the
 * kerb.** The footprint is the housing's, as it was, so that no light moves
 * or is dropped for the plate. The plate's edge is this far nearer the road,
 * which is inside the 0.1 m {@link TRAFFIC_LIGHT_ROAD_CLEAR_METRES} keeps
 * between the footprint and the kerb (`traffic-lights-belt.test.ts`).
 */
export const TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES = 0.07;

/**
 * A visor's cut: bent **0.02 m** clear of its lens's rim, at its full length
 * (`TRAFFIC_LIGHT_HEAD_DEPTHS.visor`) over the lens's top, and cut away to
 * **0.45** of that at and below the lens's middle.
 */
export const TRAFFIC_LIGHT_VISOR = { clearance: 0.02, least: 0.45 } as const;

/** How high the head's top stands above the ground: **3.25 m**, the backplate's top and the pole's. */
export const TRAFFIC_LIGHT_TOP_METRES = 3.25;

/** Each lens, across: **0.22 m**, round, three in a column, red over amber over green. */
export const TRAFFIC_LIGHT_LAMP_METRES = 0.22;

/**
 * A light seen from above, in its own frame (its `z` the way its lamps face):
 * the housing's width across and its depth in front of the pole, the pole's
 * behind. What the footprint rules hold off the road, the side roads and the
 * driveways.
 *
 * ⚠️ **The housing's and the shaft's, not the whole model's.** Two parts
 * stand outside it, by no more than {@link TRAFFIC_LIGHT_MODEL_OVERHANG}:
 * the backplate across, and the base behind the pole. It is not widened for
 * them, so that no light moves or is dropped for the model.
 */
export const TRAFFIC_LIGHT_FOOTPRINT: Footprint = {
  x: TRAFFIC_LIGHT_HEAD.width / 2,
  back: -TRAFFIC_LIGHT_POLE_METRES / 2,
  front: TRAFFIC_LIGHT_POLE_METRES / 2 + TRAFFIC_LIGHT_HEAD.depth,
};

/**
 * How far the drawn model may stand outside {@link TRAFFIC_LIGHT_FOOTPRINT}:
 * **0.07 m** across, the backplate's border
 * ({@link TRAFFIC_LIGHT_BACKPLATE_BORDER_METRES}); **0.05 m** behind the
 * pole, the base's flare ({@link TRAFFIC_LIGHT_BASE}); and **nothing** in
 * front, where the visors' tips are the footprint's own front.
 *
 * Each is less than every margin a footprint rule keeps: the 0.1 m
 * {@link TRAFFIC_LIGHT_ROAD_CLEAR_METRES} leaves between the footprint and a
 * kerb, and the 0.5 m `cross-streets.ts` §`SIDE_ROAD_STRUCTURE_MARGIN_METRES`
 * the side-road and driveway rules use. So no part of a kept light is on a
 * carriageway, a side road or a driveway. `traffic-lights-belt.test.ts`
 * holds every vertex of the model to it, and it to those margins: a part
 * modelled wider is a red test, not a light over a kerb.
 *
 * @test-facing held by `traffic-lights-belt.test.ts`, which measures the
 * model the renderer builds against it; the product builds the model from
 * the kit's dimensions above and does not read this limit
 */
export const TRAFFIC_LIGHT_MODEL_OVERHANG = { across: 0.07, back: 0.05, front: 0 } as const;

/* ============================================================================
 * What a light is
 * ========================================================================== */

/** A light, placed in the corridor's frame. A place and a heading: nothing to obey. */
export interface SignalPost {
  /** Local metres; `y` is the ground at the pole's foot. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw, radians: the lamps face `(sin, cos)` of it. */
  readonly rotation: number;
  /** The odometer it stands at, unwrapped. */
  readonly along: number;
}

/* ============================================================================
 * Where the lights are on a route
 * ========================================================================== */

/** How far apart two route distances are along the road: round the line on a loop. */
function apart(profile: RouteProfile, one: number, other: number): number {
  const gap = Math.abs(one - other);
  return profile.loop ? Math.min(gap, (profile.totalDistance as number) - gap) : gap;
}

/** The segment indices the grid named, each once and in route order. */
function distinctSorted(segments: readonly number[]): number[] {
  return [...new Set(segments)].sort((a, b) => a - b);
}

/**
 * Each pass of the drawn road within {@link TRAFFIC_LIGHT_REACH_METRES} of
 * `(x, z)`: the route distance, on the first lap, where the pass comes
 * nearest. Two runs of segments within reach are two passes where they are
 * not consecutive: the road left the signal's reach between them.
 */
function passesBy(profile: RouteProfile, origin: CorridorOrigin, x: number, z: number): number[] {
  const found: number[] = [];
  const road = roadSegmentsNear(profile, origin, x, z, TRAFFIC_LIGHT_REACH_METRES, found);
  const points = road.points;
  const reachSquared = TRAFFIC_LIGHT_REACH_METRES * TRAFFIC_LIGHT_REACH_METRES;
  const passes: number[] = [];
  let lastSegment = Number.NEGATIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  let bestAlong = 0;
  const close = (): void => {
    if (Number.isFinite(best)) passes.push(bestAlong);
    best = Number.POSITIVE_INFINITY;
  };
  for (const segment of distinctSorted(found)) {
    const ax = points[segment * 2] as number;
    const az = points[segment * 2 + 1] as number;
    const bx = points[segment * 2 + 2];
    const bz = points[segment * 2 + 3];
    // The last point has no segment after it.
    if (bx === undefined || bz === undefined) continue;
    const dx = bx - ax;
    const dz = bz - az;
    const span = dx * dx + dz * dz;
    const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
    const ox = x - (ax + dx * t);
    const oz = z - (az + dz * t);
    const squared = ox * ox + oz * oz;
    if (squared > reachSquared) continue;
    if (segment !== lastSegment + 1) close();
    lastSegment = segment;
    if (squared < best) {
      best = squared;
      bestAlong = Math.min(road.total, (segment + t) * road.step);
    }
  }
  close();
  return passes;
}

/**
 * Every light a route carries, by route distance, before any is placed: one
 * {@link TRAFFIC_LIGHT_SETBACK_METRES} before each pass of each signal, none
 * nearer another than {@link TRAFFIC_LIGHT_MERGE_METRES}. Pure; the same
 * route and signals, the same lights.
 */
export function routeTrafficLights(
  profile: RouteProfile,
  origin: CorridorOrigin,
  signals: readonly SignalFeature[],
): readonly number[] {
  const total = profile.totalDistance as number;
  const candidates: number[] = [];
  for (const signal of signals) {
    for (const along of passesBy(profile, origin, signal.x, signal.z)) {
      let at = along - TRAFFIC_LIGHT_SETBACK_METRES;
      if (at < 0) {
        // Before the start of a line there is no road to stand it beside.
        if (!profile.loop) continue;
        at += total;
      }
      candidates.push(at);
    }
  }
  candidates.sort((a, b) => a - b);
  const kept: number[] = [];
  for (const at of candidates) {
    const last = kept[kept.length - 1];
    if (last === undefined || at - last >= TRAFFIC_LIGHT_MERGE_METRES) kept.push(at);
  }
  // On a loop the last may stand just before the first, across the line.
  const first = kept[0];
  const last = kept[kept.length - 1];
  if (
    kept.length > 1 &&
    first !== undefined &&
    last !== undefined &&
    apart(profile, first, last) < TRAFFIC_LIGHT_MERGE_METRES
  ) {
    kept.pop();
  }
  return kept;
}

/* ============================================================================
 * Placed in the corridor, and kept off the road and the water
 * ========================================================================== */

/** A route light stood behind the kerb, or none where the road or the water leaves no room. */
function placed(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  distance: number,
): Omit<SignalPost, 'along'> | undefined {
  const frame = drawnRoadFrame(profile, origin, distance);
  if (frame === undefined) return undefined;
  const lateral = TRAFFIC_LIGHT_LATERAL_METRES;
  // Facing back along the road, toward a rider riding at it: the road runs
  // `(normalZ, −normalX)`, as a road sign's plate faces (`road-signs.ts`).
  const rotation = Math.atan2(-frame.normalZ, frame.normalX);
  const at = {
    x: frame.x + frame.normalX * lateral,
    z: frame.z + frame.normalZ * lateral,
    rotation,
  };
  if (
    footprintClearance(profile, origin, at, TRAFFIC_LIGHT_FOOTPRINT) <
    TRAFFIC_LIGHT_ROAD_CLEAR_METRES
  ) {
    return undefined;
  }
  if (inWater(waterways(profile, seed, land), profile, distance, lateral)) return undefined;
  return { ...at, y: terrainHeightAt(profile, origin, seed, distance, lateral, NO_LAND_CLASS) };
}

/** One route's placed lights, worked out once. */
interface Placed {
  readonly corridor: WorldCorridor;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly lights: readonly {
    readonly distance: number;
    readonly light: Omit<SignalPost, 'along'>;
  }[];
}

const placedByProfile = new WeakMap<RouteProfile, Placed>();

function placedLights(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  corridor: WorldCorridor,
  land: LandClassMask,
): Placed['lights'] {
  const known = placedByProfile.get(profile);
  if (
    known !== undefined &&
    known.corridor === corridor &&
    known.seed === seed &&
    known.land === land &&
    known.origin.latitude === origin.latitude &&
    known.origin.longitude === origin.longitude &&
    known.origin.elevation === origin.elevation
  ) {
    return known.lights;
  }
  const lights = routeTrafficLights(profile, origin, corridor.signals ?? []).flatMap((distance) => {
    const stood = placed(profile, origin, seed, land, distance);
    return stood === undefined ? [] : [{ distance, light: stood }];
  });
  placedByProfile.set(profile, { corridor, origin, seed, land, lights });
  return lights;
}

/**
 * Every light beside the road between two odometer readings, in order along
 * it. Half-open, as `road-signs.ts` §`roadSignsAt` is; on a loop every lap's
 * copy in the span, each at its own odometer.
 */
export function trafficLightsAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  corridor: WorldCorridor,
  fromMetres: number,
  toMetres: number,
  land: LandClassMask = NO_LAND_CLASS,
): readonly SignalPost[] {
  if ((corridor.signals ?? []).length === 0 || !(toMetres > fromMetres)) return NO_TRAFFIC_LIGHTS;
  const lights = placedLights(profile, origin, seed, corridor, land);
  if (lights.length === 0) return NO_TRAFFIC_LIGHTS;
  const total = profile.totalDistance as number;
  const found: SignalPost[] = [];
  const firstLap = profile.loop ? Math.floor(fromMetres / total) : 0;
  const lastLap = profile.loop ? Math.floor(toMetres / total) : 0;
  for (let lap = firstLap; lap <= lastLap; lap += 1) {
    for (const { distance, light } of lights) {
      const along = distance + lap * total;
      if (along >= fromMetres && along < toMetres) found.push({ ...light, along });
    }
  }
  return found;
}

/** No lights: a frame with none in reach. */
export const NO_TRAFFIC_LIGHTS: readonly SignalPost[] = [];

/** The {@link TRAFFIC_LIGHTS_PER_FRAME} lights nearest the rider, in order along the road. */
export function nearestTrafficLights(
  lights: readonly SignalPost[],
  riderMetres: number,
): readonly SignalPost[] {
  if (lights.length <= TRAFFIC_LIGHTS_PER_FRAME) return lights;
  return lights
    .slice()
    .sort((one, other) => Math.abs(one.along - riderMetres) - Math.abs(other.along - riderMetres))
    .slice(0, TRAFFIC_LIGHTS_PER_FRAME)
    .sort((one, other) => one.along - other.along);
}

/**
 * How far a light's pole is held from anything else that stands beside the
 * road, past that thing's own reach: **1 m**. A light shares the kerb's line
 * with the bollards and stands where a road sign, a lamp post, a guard rail, a
 * parked car or a street tree may be, and the housing alone reaches 0.42 m in
 * front of the pole; a metre keeps the two apart, not merely unintersected.
 */
export const TRAFFIC_LIGHT_STANDING_GAP_METRES = 1;

/**
 * What else stands beside the road in a frame — the frame's own signs, street
 * furniture, marker posts, guard rails, parked cars and scenery — that a light
 * must not stand inside (#4369's review). Each list is the one the frame hands
 * the view.
 */
export interface StandingBesideTheRoad {
  readonly signs?: readonly RoadSign[] | undefined;
  readonly streets?: readonly VillageStreet[] | undefined;
  readonly markerPosts?: readonly ScatterItem[] | undefined;
  readonly guardRails?: readonly GuardRailPart[] | undefined;
  readonly parkedCars?: readonly ParkedCar[] | undefined;
  readonly scatter?: readonly ScatterItem[] | undefined;
}

/** Nothing else beside the road. */
const NOTHING_BESIDE: StandingBesideTheRoad = Object.freeze({});

/** The distance in plan from `(x, z)` to the segment `a`–`b`. */
function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const squared = dx * dx + dz * dz;
  const t = squared > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / squared)) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

/** A structure's footprint (`settlements.ts` §`STRUCTURE_FOOTPRINTS`), or `undefined` for a scattered kind. */
function structureFootprintOf(item: ScatterItem): Footprint | undefined {
  return Object.hasOwn(STRUCTURE_FOOTPRINTS, item.kind)
    ? STRUCTURE_FOOTPRINTS[item.kind as keyof typeof STRUCTURE_FOOTPRINTS]
    : undefined;
}

/**
 * The distance in plan from `(x, z)` to a footprint standing at `at`, turned
 * as `settlements.ts` §`footprintClearance` turns one: nought inside it.
 */
function toFootprint(
  point: { readonly x: number; readonly z: number },
  at: { readonly x: number; readonly z: number; readonly rotation: number },
  footprint: Footprint,
): number {
  const dx = point.x - at.x;
  const dz = point.z - at.z;
  const cos = Math.cos(at.rotation);
  const sin = Math.sin(at.rotation);
  const across = Math.abs(dx * cos - dz * sin) - footprint.x;
  const along = dx * sin + dz * cos;
  const beyond = Math.max(footprint.back - along, along - footprint.front);
  return Math.hypot(Math.max(0, across), Math.max(0, beyond));
}

/** Whether a light's pole stands within {@link TRAFFIC_LIGHT_STANDING_GAP_METRES} of anything in `beside`. */
function crowded(light: SignalPost, beside: StandingBesideTheRoad): boolean {
  const gap = TRAFFIC_LIGHT_STANDING_GAP_METRES;
  const near = (x: number, z: number, reach: number): boolean =>
    Math.hypot(light.x - x, light.z - z) < reach + gap;
  for (const sign of beside.signs ?? []) {
    // The plate's width, square to the road, as `road-signs.ts` measures it.
    const acrossX = Math.cos(sign.rotation) * SIGN_FOOTPRINT.x;
    const acrossZ = -Math.sin(sign.rotation) * SIGN_FOOTPRINT.x;
    const apart = toSegment(
      light.x,
      light.z,
      sign.x - acrossX,
      sign.z - acrossZ,
      sign.x + acrossX,
      sign.z + acrossZ,
    );
    if (apart < gap) return true;
  }
  for (const street of beside.streets ?? []) {
    for (const item of street.furniture) if (near(item.x, item.z, 0)) return true;
  }
  for (const post of beside.markerPosts ?? []) if (near(post.x, post.z, 0)) return true;
  for (const item of beside.scatter ?? []) {
    // A building, a wall, a hedge or a fence by its whole footprint, which may
    // reach metres from where it stands; a tree, a shrub, a rock or a post at
    // its foot, as a light's pole stands beside a street tree's trunk.
    const footprint = structureFootprintOf(item);
    if (
      footprint === undefined ? near(item.x, item.z, 0) : toFootprint(light, item, footprint) < gap
    ) {
      return true;
    }
  }
  for (const part of beside.guardRails ?? []) {
    const halfX = (part.axisX * part.length) / 2;
    const halfZ = (part.axisZ * part.length) / 2;
    const apart = toSegment(
      light.x,
      light.z,
      part.x - halfX,
      part.z - halfZ,
      part.x + halfX,
      part.z + halfZ,
    );
    if (apart < part.width / 2 + gap) return true;
  }
  for (const car of beside.parkedCars ?? []) {
    // The light in the car's own frame: its nose along `(sin, cos)` of its heading.
    const dx = light.x - car.x;
    const dz = light.z - car.z;
    const sin = Math.sin(car.heading);
    const cos = Math.cos(car.heading);
    const lengthwise = Math.abs(dx * sin + dz * cos) - PARKED_CAR_BOX.halfLength;
    const across = Math.abs(dx * cos - dz * sin) - PARKED_CAR_BOX.halfWidth;
    if (Math.hypot(Math.max(0, lengthwise), Math.max(0, across)) < gap) return true;
  }
  return false;
}

/**
 * `lights`, less every one that stands on a side road in view or on a mapped
 * building's driveway or apron — the frame's half of the module's "never on"
 * rule, by each surface's own existing rule — or within
 * {@link TRAFFIC_LIGHT_STANDING_GAP_METRES} of anything else `beside` the
 * road. The same array where nothing is in the way.
 *
 * Given `riderMetres`, and more lights than a frame carries, it checks what
 * stands beside the road nearest the rider first and stops at
 * {@link TRAFFIC_LIGHTS_PER_FRAME} kept, in order along the road: the lights
 * {@link nearestTrafficLights} would keep of the whole answer, without the
 * check on the ones it would drop (#4369's review).
 */
export function trafficLightsClearOf(
  lights: readonly SignalPost[],
  sideRoads: readonly SideRoad[],
  clearance: SideRoadClearance,
  buildings: MappedBuildings | undefined,
  beside: StandingBesideTheRoad = NOTHING_BESIDE,
  riderMetres?: number,
): readonly SignalPost[] {
  if (lights.length === 0) return lights;
  const offRoads = boardsClearOfSideRoads(lights, sideRoads, TRAFFIC_LIGHT_FOOTPRINT, clearance);
  const offDriveways =
    buildings === undefined || buildings.plans.length === 0
      ? offRoads
      : offRoads.filter(
          (light) =>
            !onDriveway(
              buildings,
              light,
              TRAFFIC_LIGHT_FOOTPRINT,
              SIDE_ROAD_STRUCTURE_MARGIN_METRES,
            ),
        );
  if (riderMetres !== undefined && offDriveways.length > TRAFFIC_LIGHTS_PER_FRAME) {
    // A stable sort, as `nearestTrafficLights`' is, so a tie falls the same way.
    const nearest = offDriveways
      .slice()
      .sort(
        (one, other) => Math.abs(one.along - riderMetres) - Math.abs(other.along - riderMetres),
      );
    const capped: SignalPost[] = [];
    for (const light of nearest) {
      if (capped.length === TRAFFIC_LIGHTS_PER_FRAME) break;
      if (!crowded(light, beside)) capped.push(light);
    }
    return capped.sort((one, other) => one.along - other.along);
  }
  const kept = offDriveways.filter((light) => !crowded(light, beside));
  return kept.length === lights.length ? lights : kept;
}
