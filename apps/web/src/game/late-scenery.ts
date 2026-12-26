// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a ride draws from its map data, and a ride that gets it late — #4408,
 * ADR 0116.
 *
 * {@link rideScenerySteps} plans a ride's world from its corridor: the ground's
 * classes, the urban class, the mapped buildings, the lots' town and the street
 * names (#1546, #1549, #1550, #1633, #3245). `GameView` runs it once at the
 * start of the ride, behind the loading screen, from whatever corridor is ready.
 *
 * Until #4408 that was the ride's world for its whole length (ADR 0054 D-2.4):
 * a rider who pressed *Start without scenery* rode without it, however soon the
 * corridor arrived. {@link prepareLateScenery} is how such a ride takes it up:
 *
 * - **Nothing the rider can see changes.** The world is planned from the
 *   corridor with a box left out of it (`world-data/corridor-outside.ts`): all
 *   the road the rider covers while it is being planned, and
 *   {@link LATE_SCENERY_CLEAR_METRES} beyond on every side, which is past
 *   everything a frame draws or reads. The box stays the procedural world for
 *   the rest of the ride, a second lap included. What lies past it comes into
 *   view at the fog, as every other thing on a ride does.
 * - **No frame waits for it.** The same planners the start runs in one go are
 *   run {@link LATE_SCENERY_SLICE_MS} at a time while the browser is idle
 *   (`steps.ts`), and what the first frame would look up is looked up here.
 * - **It happens once.** A ride takes up one corridor, or none.
 *
 * Scenery only: no simulation, gradient, room or race reads any of it.
 *
 * Since #4932 the last ride's plan is drawn again by a ride of the same route
 * and map ({@link sceneryAgain}): a city route's is a quarter of a gigabyte,
 * which the game screen has always held until the next ride's was planned
 * beside it, so keeping it is no more memory than before. The screen lets go
 * of it before another is planned, but two can still be held: modules that
 * keep what they build by the route's profile (`composed-scenery.ts`,
 * `town-trees.ts`, `parapet-mouths.ts`) hold the buildings with it, for as
 * long as the profile lives.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { courseJunctionsTurned } from './course-junctions';
import { mappedJunctionsSteps, mappedTracks, routeBridgesSteps } from './cross-streets';
import { FOOTPRINT_MAX_VERTICES, footprintPlansSteps, mappedTown } from './footprint-buildings';
import { fieldLifeSiteSteps } from './field-life';
import { composedSteps, openLand } from './composed/composed-scenery';
import type { Composition } from './composed/composition-file';
import { footwayGround, footwayGroundSteps, footwaySurfacesSteps } from './footway-surfaces';
import { pavementSides } from './footways';
import { landClassMaskSteps, type LandClassMask } from './land-class';
import { streetMapCellsSteps } from './hud/street-map';
import { HORIZON_RADIUS_METRES } from './landform';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import { mappedGradeCrossings } from './overpasses';
import { parkDressingInView } from './park-dressing';
import { footwayWalksSteps } from './people';
import { railTrack } from './rail-track';
import { routeStreetNameLabels } from './route-street-names';
import { scatterSeed } from './scatter';
import type { MappedTown } from './settlements';
import type { Steps } from './steps';
import type { StreetNameLabel } from './street-names';
import { corridorOrigin, drawnRoadPosition } from './terrain';
import { urbanClassMapSteps } from './urban-class';
import { waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';
import { corridorOutside, type CorridorBox } from './world-data/corridor-outside';

/** Everything a ride draws from its corridor, planned. @see rideScenerySteps */
export interface RideScenery {
  readonly corridor: WorldCorridor;
  /** #1546: what the ground is, which every placement rule reads. */
  readonly land: LandClassMask;
  /** #1549: the buildings planned from the corridor's footprints. */
  readonly buildings: MappedBuildings;
  /** #1550, #1583, #1637: the lots' town, from the same plans, with the urban class. */
  readonly town: MappedTown;
  /** #3245: where the names of the route's streets are painted. */
  readonly streetNames: readonly StreetNameLabel[];
}

/** What of a ride's scenery depends on the ride and not on its map. */
export interface RideSceneryChoice {
  /** #3334: the downtown kit's wraps, planned only for a ride that asked for the realistic world. */
  readonly facadeKit: boolean;
  /** #3245: whether the route's street names are painted: never on a built-in circuit or level. */
  readonly streetNames: boolean;
  /** #4645: what is planted by eye beside a built-in route, stood here so no frame does it. */
  readonly composition?: Composition | undefined;
}

/** A ride's scenery from its start, and what it was planned from. @see sceneryAgain */
export interface PlannedRide {
  readonly scenery: RideScenery;
  readonly profile: RouteProfile;
  readonly choice: RideSceneryChoice;
}

/**
 * The scenery `last` was planned with, for a ride that would plan the very
 * same: from the same corridor, over the same line, with the same choice —
 * #4932. Else `undefined`. The same OBJECTS, never merely alike: comparing two
 * maps is itself work, and a map read afresh may differ anywhere.
 */
export function sceneryAgain(
  last: PlannedRide | undefined,
  corridor: WorldCorridor,
  profile: RouteProfile,
  choice: RideSceneryChoice,
): RideScenery | undefined {
  return last?.scenery.corridor === corridor &&
    last.profile === profile &&
    last.choice.facadeKit === choice.facadeKit &&
    last.choice.streetNames === choice.streetNames &&
    last.choice.composition === choice.composition
    ? last.scenery
    : undefined;
}

/**
 * How far past the rider the kept-out box reaches, in metres: **1 200**. The
 * furthest anything in a frame reads the map is the horizon's ring,
 * {@link HORIZON_RADIUS_METRES} from the camera; the rest is the camera's own
 * distance behind the rider, and how far a rider is drawn from their distance.
 */
export const LATE_SCENERY_CLEAR_METRES = HORIZON_RADIUS_METRES + 100;

/**
 * How much road ahead of the rider is kept out for them to ride while the
 * scenery is planned, in metres: **1 000**, some two minutes at 30 km/h. A
 * dense town is some four seconds of planning on a laptop, and a slice at a
 * time on a tablet about a minute. A rider who goes further is planned for
 * again from where they are, with twice the road.
 */
export const LATE_SCENERY_AHEAD_METRES = 1_000;

/** The longest one slice of the planning holds the main thread, in milliseconds, but for one step's end. */
export const LATE_SCENERY_SLICE_MS = 4;

/** How often the road is read for the box, and for whether the map reaches it, in metres. */
const ROAD_SAMPLE_METRES = 25;

/** A ride's scenery from its corridor, put down between its parts. @see the header */
export function* rideScenerySteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  choice: RideSceneryChoice,
): Steps<RideScenery> {
  const origin = corridorOrigin(profile);
  const read = yield* landClassMaskSteps(corridor);
  const land =
    choice.composition === undefined ? read : openLand(choice.composition, profile, read);
  const urban = yield* urbanClassMapSteps(corridor, land, profile);
  const streetNames = choice.streetNames
    ? routeStreetNameLabels(corridor.streets, profile, origin)
    : [];
  yield undefined;
  const { plans } = yield* footprintPlansSteps(
    corridor,
    land,
    profile,
    origin,
    FOOTPRINT_MAX_VERTICES,
    urban,
    { facadeKit: choice.facadeKit },
  );
  const buildings = mappedBuildingsOf(plans);
  yield undefined;
  if (choice.composition !== undefined) {
    const seed = scatterSeed(profile);
    yield* footwayGroundSteps(corridor, profile, origin, seed, land);
    const footways = footwayGround(corridor, profile, origin, seed, land);
    yield* composedSteps(choice.composition, { profile, origin, seed, land, footways, buildings });
  }
  return { corridor, land, buildings, town: mappedTown(corridor, plans, urban), streetNames };
}

/**
 * The scenery a rider at `rider` metres can take up without seeing it arrive,
 * with `ahead` metres of road kept out in front of them — or `undefined` where
 * the map reaches no road past the box, which leaves the ride as it is.
 */
export function* lateScenerySteps(
  whole: WorldCorridor,
  profile: RouteProfile,
  choice: RideSceneryChoice,
  rider: number,
  ahead: number,
): Steps<RideScenery | undefined> {
  const corridor = corridorOutside(whole, boxRoundTheRoad(profile, rider, ahead));
  if (!reachesTheRoad(corridor, profile)) return undefined;
  yield undefined;
  const scenery = yield* rideScenerySteps(corridor, profile, choice);
  // What a frame looks up of a corridor it has not seen, looked up now. Each
  // is kept by its own module against these same objects.
  const { land } = scenery;
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  yield undefined;
  waterways(profile, seed, land);
  yield undefined;
  courseJunctionsTurned(corridor, profile, origin, rider, rider);
  yield* routeBridgesSteps(corridor, profile, origin);
  yield* mappedJunctionsSteps(corridor, profile, origin, seed, land);
  mappedTracks(corridor, profile, origin, seed, land);
  yield undefined;
  mappedGradeCrossings(corridor, profile, origin);
  railTrack(corridor, profile, origin);
  yield undefined;
  pavementSides(corridor, profile, origin);
  yield* footwayWalksSteps(corridor, profile, origin, land);
  yield* footwaySurfacesSteps(corridor, profile, origin, seed, land);
  yield* footwayGroundSteps(corridor, profile, origin, seed, land);
  yield* fieldLifeSiteSteps(corridor);
  const at = drawnRoadPosition(profile, origin, rider);
  parkDressingInView(corridor, profile, origin, seed, land, at.x, at.z);
  yield undefined;
  // The HUD's street map draws the whole of the corridor, the box included.
  yield* streetMapCellsSteps(whole);
  return scenery;
}

/** The box a ride keeps out: the road from `rider` on, and the clear distance all round it. */
function boxRoundTheRoad(profile: RouteProfile, rider: number, ahead: number): CorridorBox {
  const origin = corridorOrigin(profile);
  const box = {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  };
  // No further than the whole route once round, which is all of it.
  const length = Math.min(ahead, profile.totalDistance);
  for (let along = 0; along <= length; along += ROAD_SAMPLE_METRES) {
    const { x, z } = drawnRoadPosition(profile, origin, rider + along);
    box.minX = Math.min(box.minX, x - LATE_SCENERY_CLEAR_METRES);
    box.maxX = Math.max(box.maxX, x + LATE_SCENERY_CLEAR_METRES);
    box.minZ = Math.min(box.minZ, z - LATE_SCENERY_CLEAR_METRES);
    box.maxZ = Math.max(box.maxZ, z + LATE_SCENERY_CLEAR_METRES);
  }
  return box;
}

function reachesTheRoad(corridor: WorldCorridor, profile: RouteProfile): boolean {
  const origin = corridorOrigin(profile);
  for (let along = 0; along <= profile.totalDistance; along += ROAD_SAMPLE_METRES) {
    const { x, z } = drawnRoadPosition(profile, origin, along);
    if (corridor.covered(x, z)) return true;
  }
  return false;
}

/** What {@link prepareLateScenery} plans for, and how it is told where the rider is. */
export interface LateSceneryAsked {
  /** The corridor as it was read, nothing left out. */
  readonly corridor: WorldCorridor;
  readonly profile: RouteProfile;
  readonly choice: RideSceneryChoice;
  /** The rider's distance now, asked as the planning starts and as it ends. */
  readonly rider: () => number;
  /** Aborted when the ride ends: nothing more is planned, and nothing is handed on. */
  readonly signal: AbortSignal;
}

/**
 * Plans a riding ride's scenery a slice at a time, and settles with it at a
 * moment it can be drawn from the next frame: the rider is still inside the
 * road that was kept out for them. `undefined` where there is none to draw,
 * or the ride ended.
 */
export async function prepareLateScenery(
  asked: LateSceneryAsked,
): Promise<RideScenery | undefined> {
  const { corridor, profile, choice, rider, signal } = asked;
  for (let ahead = LATE_SCENERY_AHEAD_METRES; ; ahead *= 2) {
    const from = rider();
    const steps = lateScenerySteps(corridor, profile, choice, from, ahead);
    let next: IteratorResult<undefined, RideScenery | undefined>;
    do {
      await spareTime();
      if (signal.aborted) return undefined;
      const until = performance.now() + LATE_SCENERY_SLICE_MS;
      do next = steps.next();
      while (next.done !== true && performance.now() < until);
    } while (next.done !== true);
    if (next.value === undefined || rider() - from <= ahead) return next.value;
  }
}

/**
 * Settles when the main thread is next idle, and within a quarter of a second
 * on a device that never is; after a frame where the browser cannot say
 * (WebKit has no `requestIdleCallback`).
 */
function spareTime(): Promise<void> {
  return new Promise((resolve) => {
    const { requestIdleCallback: idle } = globalThis as Partial<typeof globalThis>;
    if (idle === undefined) {
      requestAnimationFrame(() => {
        resolve();
      });
    } else {
      idle(
        () => {
          resolve();
        },
        { timeout: 250 },
      );
    }
  });
}
