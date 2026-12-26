// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a free ride draws of a town it has not reached** — #4829.
 *
 * `tile-buildings.ts` plans whole every building within 600 m of the rider that
 * stands in a tile of the road ahead. The skyline (`skyline.ts`) draws a town
 * from 1 300 m, and a tower from 1 800, and a route's town is planned that far
 * off before it is ridden. This plans the rest of a free ride's, in the tile
 * worker, for the skyline alone (`far-town.ts`).
 *
 * ## Out of what is held, and nothing more
 *
 * ⚠️ **No map data is asked for here.** The area reader already holds the 3 × 3
 * blocks round the rider (`world-data/area.ts`, ADR 0090 D-2.2), and this reads
 * those and no other. So the distance ends where they do: at least one block
 * from the rider's own on every side, which is 1 880 m at 40° of latitude,
 * 1 520 m at 51½° and 1 220 m at 60°, less what is ridden into a new block
 * before the next ones are read.
 *
 * ## The same building, from far and from near
 *
 * A building is planned by the one planner (`footprint-buildings.ts`), on its
 * own footprint and the ride's seed, so its shape from afar lies on the walls
 * the belt draws. Only its walls, roof and spire are kept, about an eighth of a
 * whole plan. ⚠️ **It keeps its paint**: a building is painted off its
 * neighbours (`footprint-buildings.ts` §`paintTown`), and those planned with it
 * from afar are not those planned with it near, so each plan of it takes the
 * paint of the last, and its neighbours are painted off that
 * ({@link FarPlans.painted}). It has **one number for the ride** ({@link FootprintPlan.place}),
 * known by where it stands and its mapped heights, whichever tile's copy of it
 * is read. ⚠️ **But not a copy that a tile's edge cuts short**
 * (`world-data/tile-copies.ts`), which stands elsewhere: where the tile that
 * holds the whole of it is not planned yet, the belt draws the cut copy and
 * the whole one's shape stands with it.
 *
 * ## A little at a time
 *
 * The page asks for one step ({@link FarPlans.next}), and for the next when it
 * has the answer. A step plans at most {@link FAR_STEP_BUILDINGS} buildings, of
 * one square of ground, so what the rider's own street needs is planned between
 * two of them; and what the page does with one is add its few buildings.
 *
 * ## The nearest that will be seen, and no city whole
 *
 * The skyline draws at most `REALISTIC_SKYLINE_TRIANGLES`, the nearest first,
 * a tower counted nearer than it is. So buildings are planned in that order and
 * only until there are {@link FAR_ROOMS} times that many triangles of them,
 * which is all of any country town and the near part of a dense city; and those
 * that fall behind twice that are let go.
 *
 * ## The ground
 *
 * The ground a building stands on is read beside the road nearest it, and a
 * free ride's road is a view that changes. A building planned already is
 * **moved** to the ground of a new view rather than planned again.
 *
 * Names no coordinate and formats no string but its own keys, which never leave
 * the worker (ADR 0004 D).
 */

import type { RouteProfile } from '@onyourleft/domain';
import type {
  Box,
  BuildingFeature,
  CorridorFrame,
  Ring,
  StreetFeature,
} from '@onyourleft/map-features';

import { skylinePlanOf, type FarBuilding, type SkylinePlan } from '../far-town';
import {
  FOOTPRINT_MAX_VERTICES,
  footprintPlans,
  groundBesideRoad,
  paintedPlanOf,
  SETBACK_SEARCH_METRES,
  STOREY_METRES,
  type FootprintPlan,
  type PaintedPlan,
} from '../footprint-buildings';
import { NO_LAND_CLASS } from '../land-class';
import { mappedBuildingsOf } from '../mapped-buildings';
import { REALISTIC_SKYLINE_TRIANGLES } from '../realistic-budget';
import { frameSeed } from '../scatter';
import {
  SKYLINE_FURTHEST_METRES,
  SKYLINE_REACH_METRES,
  skylineTallness,
  skylineTriangles,
} from '../skyline';
import type { WorldCorridor } from '../world-data/corridor';
import { withoutPartOutlines } from '../world-data/part-outlines';
import { withoutTileCopies } from '../world-data/tile-copies';
import { openWorldStreetCorridor } from './street-corridor';
import { OPEN_WORLD_BUILDINGS_REPLAN_METRES, type BuildingsRequest } from './tile-buildings';
import type { TileBlockFeatures } from './tile-plan';

/** The most buildings one step plans: **32**, 5 ms of a desktop's worker in a made-up city. */
export const FAR_STEP_BUILDINGS = 32;

/** How many buildings' ground one step reads again on a new view: **256**. */
export const FAR_STEP_GROUNDS = 256;

/**
 * How many times over the skyline's room is planned: **4**. What is nearest
 * from where the rider asked is not what is nearest a step of the ride later,
 * and in a dense city the ring they ride into holds three times the rest.
 */
export const FAR_ROOMS = 4;

/**
 * How far the rider may go before the far buildings are chosen again, metres:
 * what is ridden before the buildings are asked for again, and 50 m of riding
 * while they are planned.
 */
const RIDDEN_METRES = OPEN_WORLD_BUILDINGS_REPLAN_METRES + 50;

/** The side of the square one step's buildings stand in, metres. */
const SQUARE_METRES = 128;

/**
 * How far round a step's buildings the others are read, metres, for a tile's
 * copy, the parts that make up one building (`held-parts.ts`), the house a
 * garage belongs to, a party wall, and a neighbour to be painted off. The
 * streets are read too, which a building's setback is measured from.
 */
const BESIDE_METRES = 60;
const STREETS_METRES = BESIDE_METRES + SETBACK_SEARCH_METRES;

/** How wide a band of counted distance is, metres. */
const BAND_METRES = 10;

/** How far the ground must move for a building to be moved with it, metres. */
const MOVED_METRES = 0.05;

/** What one step hands the page. */
export interface FarStep {
  readonly buildings: readonly FarBuilding[];
  /** The numbers of the buildings let go. */
  readonly dropped: readonly number[];
  /** A number and the ground it now stands on, one after the other. */
  readonly grounds: Float64Array;
  /** Whether there is another step to ask for. */
  readonly more: boolean;
}

/** Every buffer of `step`: what a worker transfers. */
export function farStepBuffers({ buildings, grounds }: FarStep): ArrayBuffer[] {
  return [
    grounds.buffer as ArrayBuffer,
    ...buildings.flatMap(({ plan }) =>
      Object.values(plan.triangles).map((array) => array.buffer as ArrayBuffer),
    ),
  ];
}

/** A held block, and what is read of each of its buildings before any is planned. */
interface BlockTown {
  readonly buildings: readonly BuildingFeature[];
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Its outline's farthest corner from its middle; under nought where it has no outline. */
  readonly radius: Float32Array;
  readonly tallness: Float32Array;
  /** About how many triangles its shape will be. */
  readonly triangles: Float32Array;
  readonly keys: (string | undefined)[];
  readonly streets: readonly Boxed<StreetFeature>[];
}

interface Boxed<T> {
  readonly feature: T;
  readonly box: Box;
}

/** A building that is to be planned: which it is, and how far it is counted. */
interface Wanted {
  readonly town: BlockTown;
  readonly at: number;
  readonly counted: number;
}

/** A building that has been planned. */
interface Planned {
  /** Its number, or `undefined` for one the planner drops: it is not planned again on this view. */
  place: number | undefined;
  readonly x: number;
  readonly z: number;
  readonly tallness: number;
  ground: number;
  /** The view {@link ground} was read on. */
  view: RouteProfile;
}

function boxOf(line: Ring): Box {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i + 1 < line.length; i += 2) {
    minX = Math.min(minX, line[i] as number);
    maxX = Math.max(maxX, line[i] as number);
    minZ = Math.min(minZ, line[i + 1] as number);
    maxZ = Math.max(maxZ, line[i + 1] as number);
  }
  return { minX, maxX, minZ, maxZ };
}

/** Whether two boxes come within `beside` metres of each other. */
function near(a: Box, b: Box, beside: number): boolean {
  return (
    a.minX <= b.maxX + beside &&
    a.maxX >= b.minX - beside &&
    a.minZ <= b.maxZ + beside &&
    a.maxZ >= b.minZ - beside
  );
}

/** How tall the map says a building is, metres; two storeys where it does not. */
function heightOf({ heightMetres, levels }: BuildingFeature): number {
  return heightMetres ?? (levels ?? 2) * STOREY_METRES;
}

/** What a building is known by for the ride: where it stands, to 10 cm, and its mapped heights. */
function keyOf(building: BuildingFeature): string {
  const { minX, maxX, minZ, maxZ } = boxOf(building.rings[0] ?? new Float32Array(0));
  const middle = (from: number, to: number): string => ((from + to) / 2).toFixed(1);
  return [
    middle(minX, maxX),
    middle(minZ, maxZ),
    building.kind,
    String(building.minHeightMetres),
    String(building.heightMetres),
  ].join();
}

function townOf(features: TileBlockFeatures): BlockTown {
  const { buildings } = features;
  const count = buildings.length;
  const town: BlockTown = {
    buildings,
    x: new Float64Array(count),
    z: new Float64Array(count),
    radius: new Float32Array(count),
    tallness: new Float32Array(count),
    triangles: new Float32Array(count),
    keys: new Array<string | undefined>(count),
    streets: features.tiles.flatMap(({ streets }) =>
      streets.map(({ kind, kindDetail, grade, line }) => ({
        feature: { kind, kindDetail, grade, line },
        box: boxOf(line),
      })),
    ),
  };
  buildings.forEach((building, at) => {
    const outer = building.rings[0];
    if (outer === undefined || outer.length < 6) {
      town.radius[at] = -1;
      return;
    }
    const { minX, maxX, minZ, maxZ } = boxOf(outer);
    town.x[at] = (minX + maxX) / 2;
    town.z[at] = (minZ + maxZ) / 2;
    town.radius[at] = Math.hypot(maxX - minX, maxZ - minZ) / 2;
    town.tallness[at] = skylineTallness(heightOf(building));
    // Two a wall, and a roof about as many again as it has corners past two.
    town.triangles[at] = 1.5 * Math.min(outer.length, 2 * FOOTPRINT_MAX_VERTICES);
  });
  return town;
}

/** The far buildings of one free ride, planned as it goes. See the file's header. */
export class FarPlans {
  readonly #frame: CorridorFrame;
  readonly #blocks = new Map<string, BlockTown>();
  readonly #planned = new Map<string, Planned>();
  /** How each building planned so far, near or far, is painted. */
  readonly #painted = new Map<string, PaintedPlan>();
  #next = 0;
  #view: BuildingsRequest | undefined;
  /** What is to be planned from where the rider last asked, the nearest counted first. */
  #wanted: readonly Wanted[] = [];
  #wantedKeys: ReadonlySet<string> = new Set();
  /** How far down {@link #wanted} every building is planned. */
  #done = 0;
  /** How far a planned building is counted at most, or it is let go. */
  #keptTo = 0;
  /** Whether what is held has changed since {@link #wanted} was chosen. */
  #stale = false;
  /** The planned buildings whose ground was read on another view. */
  #unsettled: Planned[] = [];

  constructor(frame: CorridorFrame) {
    this.#frame = frame;
  }

  hold(block: string, features: TileBlockFeatures): void {
    this.#blocks.set(block, townOf(features));
    this.#stale = true;
  }

  /** What was planned of a block let go is kept: it is still in sight behind the rider. */
  drop(block: string): void {
    this.#blocks.delete(block);
    this.#stale = true;
  }

  /** The rider is where `request` says, on its view, which is keyed already (`tile-buildings.ts` §`keyView`). */
  around(request: BuildingsRequest): void {
    // A worker is handed a copy of the view each time: the same road is the same view.
    const before = this.#view;
    if (before !== undefined && sameRoad(before.profile, request.profile)) {
      this.#view = { ...request, profile: before.profile };
    } else {
      this.#unsettled = [];
      for (const [key, planned] of this.#planned) {
        // One the planner dropped may stand on this road: its ground, past the
        // end of the last one, was a guess.
        if (planned.place === undefined) this.#planned.delete(key);
        else this.#unsettled.push(planned);
      }
      this.#view = request;
    }
    // What is out of sight may be painted anew when it is met again.
    for (const [key, { centroid }] of this.#painted) {
      const away = Math.hypot(centroid.x - request.x, centroid.z - request.z);
      if (away <= SKYLINE_FURTHEST_METRES + RIDDEN_METRES) continue;
      if (this.#planned.get(key)?.place === undefined) this.#painted.delete(key);
    }
    this.#choose();
  }

  /** How those of `buildings` that were planned before are painted, by their place in it. */
  painted(buildings: readonly BuildingFeature[]): ReadonlyMap<number, PaintedPlan> {
    const painted = new Map<number, PaintedPlan>();
    buildings.forEach((building, at) => {
      const paint = this.#painted.get(keyOf(building));
      if (paint !== undefined) painted.set(at, paint);
    });
    return painted;
  }

  /**
   * `plans`, planned whole round the rider out of `buildings`, each that the
   * distance draws with its number ({@link FootprintPlan.place}) in place of its
   * place in `buildings`. The page takes the shape of one it does not hold from
   * the plan itself (`tile-planner.ts`), so none is planned twice.
   */
  numbered(
    plans: readonly FootprintPlan[],
    buildings: readonly BuildingFeature[],
  ): readonly FootprintPlan[] {
    const view = this.#view;
    if (view === undefined) return plans.map(unnumbered);
    const stood = this.#take(plans, buildings, view);
    return plans.map((plan) => {
      const planned = stood.get(plan);
      if (planned?.place === undefined) return unnumbered(plan);
      planned.ground = plan.ground;
      planned.view = view.profile;
      return { ...plan, place: planned.place };
    });
  }

  /** The next step. @see FarStep */
  next(): FarStep {
    const view = this.#view;
    if (view === undefined) {
      return { buildings: [], dropped: [], grounds: new Float64Array(0), more: false };
    }
    if (this.#stale) this.#choose();
    const dropped = this.#dropped(view);
    const grounds = this.#grounds(view);
    // One or the other: a step is short whatever the view has done.
    const buildings = grounds === undefined ? this.#step(view) : [];
    while (
      this.#done < this.#wanted.length &&
      this.#planned.has(this.#keyAt(this.#wanted[this.#done] as Wanted))
    ) {
      this.#done += 1;
    }
    return {
      buildings,
      dropped,
      grounds: grounds ?? new Float64Array(0),
      more: this.#unsettled.length > 0 || this.#done < this.#wanted.length,
    };
  }

  #keyAt({ town, at }: Wanted): string {
    return (town.keys[at] ??= keyOf(town.buildings[at] as BuildingFeature));
  }

  /**
   * How far a building is counted by the skyline from where the rider may be
   * before the next choice, or `undefined` where it is not drawn from there.
   */
  #counted(x: number, z: number, tallness: number): number | undefined {
    const view = this.#view as BuildingsRequest;
    const away = Math.max(0, Math.hypot(x - view.x, z - view.z) - RIDDEN_METRES);
    const counted = away / tallness;
    return away > SKYLINE_FURTHEST_METRES || counted > SKYLINE_REACH_METRES ? undefined : counted;
  }

  /** Chooses what is to be planned from where the rider is, out of what is held now. */
  #choose(): void {
    this.#stale = false;
    this.#done = 0;
    if (this.#view === undefined) return;
    const bands = new Float64Array(Math.ceil(SKYLINE_REACH_METRES / BAND_METRES) + 1);
    const seen: Wanted[] = [];
    for (const town of this.#blocks.values()) {
      for (let at = 0; at < town.buildings.length; at += 1) {
        if ((town.radius[at] as number) < 0) continue;
        const counted = this.#counted(
          town.x[at] as number,
          town.z[at] as number,
          town.tallness[at] as number,
        );
        if (counted === undefined) continue;
        const band = Math.floor(counted / BAND_METRES);
        bands[band] = (bands[band] as number) + (town.triangles[at] as number);
        seen.push({ town, at, counted });
      }
    }
    const most = FAR_ROOMS * REALISTIC_SKYLINE_TRIANGLES;
    const reach = (room: number): number => {
      let held = 0;
      const past = bands.findIndex((band) => (held += band) > room);
      return past < 0 ? Number.POSITIVE_INFINITY : (past + 1) * BAND_METRES;
    };
    const planTo = reach(most);
    this.#keptTo = reach(2 * most);
    this.#wanted = seen
      .filter(({ counted }) => counted <= planTo)
      .sort((a, b) => a.counted - b.counted);
    this.#wantedKeys = new Set(this.#wanted.map((each) => this.#keyAt(each)));
  }

  /** The numbers of the planned buildings that are now too far off to be drawn. */
  #dropped(view: BuildingsRequest): number[] {
    const dropped: number[] = [];
    for (const [key, planned] of this.#planned) {
      const counted = this.#counted(planned.x, planned.z, planned.tallness);
      if (counted !== undefined && counted <= this.#keptTo) continue;
      this.#planned.delete(key);
      if (planned.place !== undefined) dropped.push(planned.place);
      // Not read again on this view, where it was still to be.
      planned.view = view.profile;
    }
    return dropped;
  }

  /** The next buildings whose ground this view puts elsewhere, or `undefined` where none is left to read. */
  #grounds(view: BuildingsRequest): Float64Array | undefined {
    if (this.#unsettled.length === 0) return undefined;
    const moved: number[] = [];
    const origin = originOf(this.#frame);
    for (const planned of this.#unsettled.splice(0, FAR_STEP_GROUNDS)) {
      if (planned.place === undefined || planned.view === view.profile) continue;
      const { x, z } = planned;
      const was = groundBesideRoad(planned.view, origin, x, z, NO_LAND_CLASS);
      const is = groundBesideRoad(view.profile, origin, x, z, NO_LAND_CLASS);
      planned.view = view.profile;
      if (was === undefined || is === undefined || Math.abs(is - was) < MOVED_METRES) continue;
      planned.ground += is - was;
      moved.push(planned.place, planned.ground);
    }
    return Float64Array.from(moved);
  }

  /** Plans the next few: the nearest not yet planned, and others wanted in its square. */
  #step(view: BuildingsRequest): readonly FarBuilding[] {
    const square = ({ town, at }: Wanted): string =>
      [town.x[at], town.z[at]]
        .map((metres) => Math.floor((metres as number) / SQUARE_METRES))
        .join();
    const chosen = new Set<string>();
    let box: Box | undefined;
    let where: string | undefined;
    for (let index = this.#done; index < this.#wanted.length; index += 1) {
      const each = this.#wanted[index] as Wanted;
      if (where !== undefined && square(each) !== where) continue;
      const key = this.#keyAt(each);
      if (this.#planned.has(key)) continue;
      where ??= square(each);
      chosen.add(key);
      const own = this.#boxAt(each.town, each.at);
      box = box === undefined ? own : around(box, own);
      if (chosen.size >= FAR_STEP_BUILDINGS) break;
    }
    if (box === undefined) return [];
    const corridor = this.#corridorNear(box);
    const { buildings } = corridor;
    const keys = buildings.map(keyOf);
    const only = new Set<number>();
    keys.forEach((key, at) => {
      if (chosen.has(key)) only.add(at);
    });
    withItsParts(buildings, only);
    const { plans } = footprintPlans(
      corridor,
      NO_LAND_CLASS,
      view.profile,
      corridor.origin,
      FOOTPRINT_MAX_VERTICES,
      undefined,
      // The same choices as the near plan's; an apron is not seen from here.
      {
        seed: frameSeed(this.#frame),
        placed: true,
        only,
        painted: this.painted(buildings),
        shopAprons: false,
      },
    );
    const found: FarBuilding[] = [];
    for (const [plan, planned] of this.#take(plans, buildings, view)) {
      if (planned.place === undefined) continue;
      const slim = copied(skylinePlanOf(plan));
      found.push({
        place: planned.place,
        x: planned.x,
        z: planned.z,
        tallness: planned.tallness,
        triangles: skylineTriangles(slim),
        plan: slim,
      });
    }
    // What was chosen and not planned: a tile's copy of another, or one the
    // planner drops.
    for (const key of chosen) {
      if (this.#planned.has(key)) continue;
      const at = this.#wanted.find((each) => this.#keyAt(each) === key) as Wanted;
      this.#planned.set(key, {
        place: undefined,
        x: at.town.x[at.at] as number,
        z: at.town.z[at.at] as number,
        tallness: at.town.tallness[at.at] as number,
        ground: 0,
        view: view.profile,
      });
    }
    return found;
  }

  #boxAt(town: BlockTown, at: number): Box {
    const x = town.x[at] as number;
    const z = town.z[at] as number;
    const radius = town.radius[at] as number;
    return { minX: x - radius, maxX: x + radius, minZ: z - radius, maxZ: z + radius };
  }

  /** What of the map held stands near `box`, each building once. */
  #corridorNear(box: Box): WorldCorridor {
    const buildings: BuildingFeature[] = [];
    const streets: StreetFeature[] = [];
    for (const town of this.#blocks.values()) {
      for (let at = 0; at < town.buildings.length; at += 1) {
        if ((town.radius[at] as number) < 0) continue;
        if (!near(this.#boxAt(town, at), box, BESIDE_METRES)) continue;
        buildings.push(town.buildings[at] as BuildingFeature);
      }
      for (const { feature, box: own } of town.streets) {
        if (near(own, box, STREETS_METRES)) streets.push(feature);
      }
    }
    return {
      // Its land use is read by nothing here: a free ride has no land class to plan on.
      ...openWorldStreetCorridor(this.#frame, []),
      streets,
      buildings: withoutTileCopies(withoutPartOutlines(buildings)),
    };
  }

  /**
   * What each of `plans` that the distance draws is known as, numbered here if
   * it was not before: those wanted, those numbered already, and every part of
   * a building one of whose parts is (#4861), so that none is drawn without what
   * it stands on.
   */
  #take(
    plans: readonly FootprintPlan[],
    buildings: readonly BuildingFeature[],
    view: BuildingsRequest,
  ): ReadonlyMap<FootprintPlan, Planned> {
    const stacked = mappedBuildingsOf(plans);
    const keys = stacked.plans.map((plan) =>
      keyOf(buildings[plan.place as number] as BuildingFeature),
    );
    // One not numbered yet is drawn near, and may be numbered later.
    stacked.plans.forEach((plan, at) => {
      this.#painted.set(keys[at] as string, paintedPlanOf(plan));
    });
    const drawn = new Set<number>();
    keys.forEach((key, at) => {
      if (this.#wantedKeys.has(key) || this.#planned.get(key)?.place !== undefined) {
        drawn.add(stacked.foot[at] as number);
      }
    });
    const stood = new Map<FootprintPlan, Planned>();
    stacked.plans.forEach((plan, at) => {
      const foot = stacked.foot[at] as number;
      if (!drawn.has(foot)) return;
      const key = keys[at] as string;
      let planned = this.#planned.get(key);
      if (planned?.place === undefined) {
        const { x, z } = (stacked.plans[foot] as FootprintPlan).centroid;
        planned = {
          place: this.#next,
          x,
          z,
          tallness: skylineTallness(stacked.height[foot] as number),
          ground: plan.ground,
          view: view.profile,
        };
        this.#next += 1;
        this.#planned.set(key, planned);
      }
      stood.set(plan, planned);
    });
    return stood;
  }
}

/** Whether two views are drawn on one road. */
function sameRoad(a: RouteProfile, b: RouteProfile): boolean {
  return (
    a === b ||
    (a.totalDistance === b.totalDistance &&
      a.positions.length === b.positions.length &&
      a.elevations.every((elevation, at) => elevation === b.elevations[at]) &&
      a.positions.every(({ latitude, longitude }, at) => {
        const other = b.positions[at];
        return latitude === other?.latitude && longitude === other.longitude;
      }))
  );
}

function originOf(frame: CorridorFrame): WorldCorridor['origin'] {
  return { latitude: frame.latitude, longitude: frame.longitude, elevation: 0 };
}

/** The box round two. */
function around(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minZ: Math.min(a.minZ, b.minZ),
    maxZ: Math.max(a.maxZ, b.maxZ),
  };
}

/** Adds to `only` every one of `buildings` that is one building with one there: it, or it and the other, is a part. */
function withItsParts(buildings: readonly BuildingFeature[], only: Set<number>): void {
  if (!buildings.some(({ kind }) => kind === 'building_part')) return;
  const boxes = buildings.map(({ rings }) => boxOf(rings[0] ?? new Float32Array(0)));
  // A set grows while it is walked, so what is added is looked round in its turn.
  for (const at of only) {
    const part = buildings[at]?.kind === 'building_part';
    boxes.forEach((box, other) => {
      if (only.has(other) || !(part || buildings[other]?.kind === 'building_part')) return;
      if (near(box, boxes[at] as Box, 0)) only.add(other);
    });
  }
}

function unnumbered(plan: FootprintPlan): FootprintPlan {
  const rest: { -readonly [Key in keyof FootprintPlan]: FootprintPlan[Key] } = { ...plan };
  delete rest.place;
  return rest;
}

/** `plan` with triangles of its own, which can be handed to the page. */
function copied(plan: SkylinePlan): SkylinePlan {
  const { wall, roof, spire } = plan.triangles;
  return {
    ...plan,
    triangles: { wall: wall.slice(), roof: roof.slice(), spire: spire.slice() },
  };
}
