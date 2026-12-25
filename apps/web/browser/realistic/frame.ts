// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One frame of the owner's realistic page's ride — #478.
 *
 * ## Why this is its own module
 *
 * The page built its frames with `sceneFrame` and passed no `scatterItems` and
 * no `structureItems`, so every frame carried the TOP rung's scenery whatever
 * rung the ladder had chosen. `GameView` passes the rung's own budgets, and the
 * page exists to show what a rider would see: on the second realistic rung
 * ("reduced resolution and scenery") the page changed the resolution and the
 * water and drew all the scenery, and validation 0002 Part Z's soak — whose
 * numbers set ADR 0026 D-6's constants — would have measured a ladder the
 * product does not run.
 *
 * So the rung is a REQUIRED argument here, and the page cannot build a frame
 * without saying which rung it is on.
 */

import { metres, metresPerSecond, seconds, type RouteProfile } from '@onyourleft/domain';

import { simulatedCrankAngle } from '../../src/game/bicycle';
import type { RaceHitLook, SceneFrame } from '../../src/game/port';
import type { CountrysideLever, LandClassMask } from '../../src/game/land-class';
import type { MappedBuildings } from '../../src/game/mapped-buildings';
import type { QualitySettings } from '../../src/game/quality';
import type { OncomingInReach } from '../../src/game/moving-cars';
import type { MappedTown } from '../../src/game/settlements';
import { sceneFrame, type RaceBotInput } from '../../src/game/scene';
import { atStartLine } from '../../src/game/simulation';
import type { Composition } from '../../src/game/composed/composition-file';
import type { CorridorOrigin } from '../../src/game/terrain';
import type { WorldCorridor } from '../../src/game/world-data/corridor';

/** How fast the rider goes: about 32 km/h. */
export const RIDE_METRES_PER_SECOND = 9;

/** How far ahead of the rider the pacer rides. */
const PACER_LEAD_METRES = 25;

/** One frame of the ride, `distance` metres along, at the scenery budget of `rung`. */
export function rideFrame(input: {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly distance: number;
  readonly elapsed: number;
  readonly rung: Pick<QualitySettings, 'scatterItems' | 'structureItems' | 'people'>;
  /** #1534's control, `levers=-settlement-clearing`: the settlements' ground left wooded. */
  readonly settlementsWooded?: boolean;
  /** #1541's lever, `levers=-people`: nobody on the streets, whatever the rung draws. */
  readonly peopleOff?: boolean;
  /** #1542's levers, `levers=-land-planting` and its two siblings: those changes off. */
  readonly countrysideOff?: readonly CountrysideLever[];
  /** #2685's lever, `levers=-park-dressing`: the golf courses and cemeteries as their planting alone. */
  readonly parkDressingOff?: boolean;
  /**
   * #3278's lever, `levers=-parked-cars`: no car on a driveway, an apron or
   * at a side street's kerb — and so on a `delivery=` frame, whose parked cars
   * are its own obstacles, as `GameView` says of a round.
   */
  readonly parkedCarsOff?: boolean;
  /** #3286's lever, `levers=-field-life`: no cow, sheep or bale in the mapped fields. */
  readonly fieldLifeOff?: boolean;
  /**
   * #4642: whether the frame plans the ground cover beside the road, as
   * `GameView` passes it — a realistic rung that draws it, and never with
   * `levers=-ground-cover`. Absent, none is planned.
   */
  readonly groundCover?: boolean;
  /** #2389's lever, `levers=-dressing`: no arch, banner or flag along the road. */
  readonly dressingOff?: boolean;
  /**
   * #3283's lever, `levers=-pacer`: no pacer, and the moving cars a free ride
   * carries asked for, as `GameView` asks for them (`scene.ts`
   * §`SceneInput.movingCars`). Without a `town` there is no map, and none.
   */
  readonly pacerOff?: boolean;
  /**
   * #4554: a Delivery round's oncoming cars, as `GameView` hands a round's
   * frame them (`scene.ts` §`SceneInput.roundTraffic`), the rider steered to
   * the middle lane and nobody else on the road. None, an empty list.
   */
  readonly roundTraffic?: readonly OncomingInReach[];
  /** #2973's lever, `levers=-nearby-streets`: only the route, its stubs and its overpasses' roads. */
  readonly nearbyStreetsOff?: boolean;
  /** #2972's lever, `levers=-footways`: the mapped footways, cycleways, park paths, steps and zebras undrawn. */
  readonly footwaysOff?: boolean;
  /** #4645: a built-in route's own planting and furniture, as `GameView` hands a ride's frames it. */
  readonly composition?: Composition;
  /** #4631's lever, `levers=-walked-ground`: every tree and shrub where its placer stood it, on a footway if that is where. */
  readonly walkedGroundOff?: boolean;
  /**
   * #1972's `race=worst`: a lap race's bots and the rider's own hit effect,
   * as `scene.ts` §`SceneInput.raceBots` and §`SceneInput.riderHit` take
   * them. The pacer gives way to the race's bots.
   */
  readonly race?: {
    readonly bots: readonly RaceBotInput[];
    readonly riderHit: RaceHitLook | undefined;
  };
  /**
   * #1581's `town=mixed`: the ride's corridor, its land and its planned
   * buildings, as `GameView` hands a ride's frames them.
   */
  readonly town?: {
    readonly corridor: WorldCorridor;
    readonly land: LandClassMask;
    readonly buildings: MappedBuildings;
    /**
     * #1588: what the lots read of the plans — their footprints and, since
     * #1588, their driveways — as `GameView` passes it. Without it the lots
     * stood where no mapped building was known, over the houses.
     */
    readonly lots: MappedTown;
  };
}): SceneFrame {
  const start = atStartLine(input.profile);
  return sceneFrame({
    profile: input.profile,
    origin: input.origin,
    state: {
      ...start,
      ride: { speed: metresPerSecond(RIDE_METRES_PER_SECOND), distance: metres(input.distance) },
      elapsed: seconds(input.elapsed),
      ridden: seconds(input.elapsed),
    },
    // #1972: a race's bots take the pacer's place.
    botDistance:
      input.race === undefined && input.pacerOff !== true && input.roundTraffic === undefined
        ? input.distance + PACER_LEAD_METRES
        : undefined,
    // #3283: the free ride's traffic, where nothing else is on the road.
    movingCars:
      input.race === undefined && (input.pacerOff === true || input.roundTraffic !== undefined),
    ...(input.roundTraffic === undefined
      ? {}
      : { roundTraffic: input.roundTraffic, steeredLateral: 0 }),
    ...(input.race === undefined
      ? {}
      : { raceBots: input.race.bots, riderHit: input.race.riderHit }),
    crankAngle: simulatedCrankAngle(input.distance),
    // As `GameView` passes them: the rung's own budgets, so a step down the
    // ladder places less scenery as well as drawing less of it.
    scatterItems: input.rung.scatterItems,
    structureItems: input.rung.structureItems,
    // #1541: the rung's people, as `GameView` passes them — or none, the lever's pair.
    people: input.peopleOff === true ? 0 : input.rung.people,
    settlementsWooded: input.settlementsWooded,
    countrysideOff: input.countrysideOff,
    parkDressingOff: input.parkDressingOff,
    // #3278: as `GameView` passes it — every ride but a Delivery round.
    parkedCars: input.parkedCarsOff !== true,
    fieldLifeOff: input.fieldLifeOff,
    groundCover: input.groundCover,
    dressingOff: input.dressingOff,
    nearbyStreetsOff: input.nearbyStreetsOff,
    footwaysOff: input.footwaysOff,
    composition: input.composition,
    walkedGroundOff: input.walkedGroundOff,
    ...(input.town === undefined
      ? {}
      : {
          worldCorridor: input.town.corridor,
          landClass: input.town.land,
          mappedBuildings: input.town.buildings,
          mappedTown: input.town.lots,
        }),
  });
}
