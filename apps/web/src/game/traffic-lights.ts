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
 * or apron, by the rules that already keep a road sign off them. A light is
 * never moved somewhere else.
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
import { roadSegmentsNear } from './road-grid';
import { footprintClearance, type Footprint } from './settlements';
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

/** The pole's side, square: **12 cm**. */
export const TRAFFIC_LIGHT_POLE_METRES = 0.12;

/** How far into the ground the pole is set: **0.3 m**, so it never floats over a dip. */
export const TRAFFIC_LIGHT_FOOTING_METRES = 0.3;

/** The signal head's housing: **0.34 m** wide, **0.9 m** tall and **0.3 m** deep. */
export const TRAFFIC_LIGHT_HEAD = { width: 0.34, height: 0.9, depth: 0.3 } as const;

/** How high the housing's top stands above the ground: **3.25 m**, the pole's top. */
export const TRAFFIC_LIGHT_TOP_METRES = 3.25;

/** Each lamp's side: **0.22 m**, three in a column, red over amber over green. */
export const TRAFFIC_LIGHT_LAMP_METRES = 0.22;

/**
 * A light seen from above, in its own frame (its `z` the way its lamps face):
 * the housing's width across and its depth in front of the pole, the pole's
 * behind. What the footprint rules hold off the road, the side roads and the
 * driveways.
 */
export const TRAFFIC_LIGHT_FOOTPRINT: Footprint = {
  x: TRAFFIC_LIGHT_HEAD.width / 2,
  back: -TRAFFIC_LIGHT_POLE_METRES / 2,
  front: TRAFFIC_LIGHT_POLE_METRES / 2 + TRAFFIC_LIGHT_HEAD.depth,
};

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
 * `lights`, less every one that stands on a side road in view or on a mapped
 * building's driveway or apron — the frame's half of the module's "never on"
 * rule, by each surface's own existing rule. The same array where nothing is
 * in the way.
 */
export function trafficLightsClearOf(
  lights: readonly SignalPost[],
  sideRoads: readonly SideRoad[],
  clearance: SideRoadClearance,
  buildings: MappedBuildings | undefined,
): readonly SignalPost[] {
  if (lights.length === 0) return lights;
  const offRoads = boardsClearOfSideRoads(lights, sideRoads, TRAFFIC_LIGHT_FOOTPRINT, clearance);
  const kept =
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
  return kept.length === lights.length ? lights : kept;
}
