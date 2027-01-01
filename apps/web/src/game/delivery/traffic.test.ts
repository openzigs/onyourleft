// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A Delivery round's traffic — #4553, ADR 0114 D-1.3 and D-2 (`traffic.ts`):
 * where a car may be in a round and where the rider is drawn while one
 * passes, on a synthetic town and on every built-in level's road, with the
 * rounds `startDeliveryRide` places. Nothing is drawn, no request is made,
 * and no test name says a place (ADR 0065 D-13).
 *
 * Most sweeps read every road as a main road, whose rate is twice a town's
 * (`moving-cars.ts` §`ONCOMING_CARS_PER_KM`), at several scenery seeds, so
 * that they meet cars enough to mean something; the surviving rate is
 * reported at each road's own setting.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature, StreetFeature } from '@onyourleft/map-features';

import { mappedJunctions, type Junction } from '../cross-streets';
import { FOOTPRINT_MAX_VERTICES, footprintPlans } from '../footprint-buildings';
import {
  buildingBeside,
  landBeside,
  rectangleBeside,
  ringBeside,
} from '../footprint-fixtures-testing';
import { landClassMask } from '../land-class';
import { SIDEWAYS_METRES_PER_SECOND } from '../lanes';
import { mappedBuildingsOf, type MappedBuildings } from '../mapped-buildings';
import {
  MOVING_CAR_CLEAR_METRES,
  MOVING_CAR_LANE_METRES,
  ONCOMING_CARS_PER_KM,
  crossingPoseAt,
  movingCarOutline,
  oncomingCarsInReach,
  outsideMovingCar,
  trafficSettingAt,
  type OncomingInReach,
} from '../moving-cars';
import { PARKED_CAR_BOX } from '../parked-cars';
import { lineOffsetAt } from '../racing-line';
import { drawnLine } from '../drawn-line';
import { nearestOnDrawnRoad } from '../road-grid';
import { northRoute, outAndBackRoute, windingRoute } from '../route-fixtures-testing';
import { scatterSeed } from '../scatter';
import { townAt } from '../scenery-cyclists';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from '../terrain';
import { urbanClassMap } from '../urban-class';
import type { WorldCorridor } from '../world-data/corridor';

import { CAMERA_BEHIND_RIDER_METRES } from './camera-clear';
import { parseLevelFile } from './levels/level-file';
import { levelCorridor, levelRoute } from './levels/levels';
import {
  AVOIDABLE_FASTEST_METRES_PER_SECOND,
  footprintCorners,
  footprintMeets,
  MOVING_HAZARD_SIGHT_METRES,
  OBSTACLE_KINDS,
  obstacleFootprint,
  obstacleReach,
  obstacleSightMetres,
  sinceSetGoing,
  SLOW_CAR_LANE_METRES,
  SLOW_CAR_PACE,
  parkedCarStands,
  RIDER_AHEAD_METRES,
  RIDER_BEHIND_METRES,
  RIDER_HALF_WIDTH_METRES,
  startObstacles,
  stepObstacles,
  type Obstacle,
  type ObstacleKind,
} from './obstacles';
import { startDeliveryRide, type DeliveryRide, type DeliveryRideStart } from './ride-round';
import { LANE_OFFSETS_METRES } from './steer';
import { ASSISTED_THROW_SCALE, DEFAULT_THROW_WINDOW, DELIVERY_TICK_SECONDS } from './throw';
import {
  TRAFFIC_EASE_METRES,
  clearOfTraffic,
  deliveryTraffic,
  trafficSway,
  TRAFFIC_HOUSE_LEAD_METRES,
  type DeliveryTraffic,
  type RoundPlacement,
  type TrafficRoad,
} from './traffic';

const LEFT = LANE_OFFSETS_METRES[0] as number;
const HALF = PARKED_CAR_BOX.halfLength;

/** A road a round is ridden on, planned once. */
interface Place {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly mask: ReturnType<typeof landClassMask>;
  readonly urban: ReturnType<typeof urbanClassMap>;
  readonly buildings: MappedBuildings;
  readonly line: ReturnType<typeof drawnLine>;
  readonly level?: DeliveryRideStart['level'];
}

function placeOf(
  profile: RouteProfile,
  corridor: WorldCorridor,
  level?: DeliveryRideStart['level'],
): Place {
  const origin = corridorOrigin(profile);
  const mask = landClassMask(corridor);
  const urban = urbanClassMap(corridor, mask, profile);
  const { plans } = footprintPlans(corridor, mask, profile, origin, FOOTPRINT_MAX_VERTICES, urban);
  const buildings = mappedBuildingsOf(plans);
  return { profile, origin, corridor, mask, urban, buildings, line: drawnLine(profile), level };
}

const TOWN_METRES = 4_000;

/**
 * A winding town: houses both sides all along it, on a mapped main street with
 * a street straight over it every 150 m. Synthetic: written as arithmetic.
 */
function syntheticTown(): Place {
  const profile = windingRoute(TOWN_METRES);
  const origin = corridorOrigin(profile);
  const houses: BuildingFeature[] = [];
  const streets: StreetFeature[] = [];
  for (let along = 50; along < TOWN_METRES - 50; along += 14) {
    if ((along + 20) % 150 < 40) continue;
    for (const lateral of [12, -12]) {
      houses.push(buildingBeside(profile, origin, [rectangleBeside(along, lateral, 8, 8)], 6));
    }
  }
  for (let along = 150; along < TOWN_METRES - 100; along += 150) {
    streets.push({
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'ground',
      line: ringBeside(profile, origin, [
        [along, -60],
        [along, 0],
        [along, 60],
      ]),
    });
  }
  const corridor: WorldCorridor = {
    routeId: 'traffic-town',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_500, maxX: 1_500, minZ: -1_000, maxZ: TOWN_METRES + 1_000 }],
    landUse: [
      landBeside(profile, origin, 'landuse', 'residential', 10, TOWN_METRES - 10, -100, 100),
    ],
    buildings: houses,
    paths: [],
    streets,
  };
  return placeOf(profile, corridor);
}

const DATA = fileURLToPath(new URL('./levels/data/', import.meta.url));
const LEVEL_IDS = readdirSync(DATA)
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.slice(0, -5));

const TOWN = 'the synthetic town';
const PLACES = [TOWN, ...LEVEL_IDS] as const;
const planned = new Map<string, Place>();

/** A place, planned once for this file. */
function place(name: string): Place {
  const known = planned.get(name);
  if (known !== undefined) return known;
  let made: Place;
  if (name === TOWN) {
    made = syntheticTown();
  } else {
    const file = parseLevelFile(
      JSON.parse(readFileSync(`${DATA}${name}.json`, 'utf8')) as unknown,
      name,
    );
    made = placeOf(levelRoute(file).profile, levelCorridor(file), {
      ...file.round,
      lengthMetres: file.lengthMetres,
      id: file.id,
    });
  }
  planned.set(name, made);
  return made;
}

/** The round `seed` places on `at`, as `GameView` starts one, from the start or `riderDistance`. */
function roundOn(at: Place, seed: number, riderDistance = 0): DeliveryRide {
  const ride = startDeliveryRide({
    buildings: at.buildings,
    profile: at.profile,
    origin: at.origin,
    riderDistance,
    lineOffset: lineOffsetAt(at.line, riderDistance),
    storage: undefined,
    level: at.level,
    seed,
  });
  if (ride === undefined) throw new Error('no round');
  return ride;
}

/** `at`'s road for `seed`'s scenery, every stretch of it a main road unless `own`. */
function roadOf(at: Place, seed: number, own = false): TrafficRoad {
  const { profile, origin, corridor, urban, line } = at;
  const town = townAt(profile, seed, urban);
  return {
    profile,
    origin,
    seed,
    town,
    setting: own ? trafficSettingAt(profile, origin, corridor, town) : () => 'major',
    lineAt: (along) => lineOffsetAt(line, along),
  };
}

/** A straight main road with no line but the middle, for hazards placed by hand. */
function straightRoad(length: number, seed = 1): TrafficRoad {
  const profile = northRoute(length, () => 10);
  return {
    profile,
    origin: corridorOrigin(profile),
    seed,
    town: () => false,
    setting: () => 'major',
    lineAt: () => 0,
  };
}

/** A round that placed nothing but what `more` says. */
function placement(more: Partial<RoundPlacement> = {}): RoundPlacement {
  return {
    obstacles: [],
    targets: [],
    noDeliveryTargets: [],
    throwWindow: DEFAULT_THROW_WINDOW,
    widerWindows: false,
    ...more,
  };
}

/** The model's own cars there, before a round drops any. */
function modelAt(road: TrafficRoad, rider: number): readonly OncomingInReach[] {
  const { profile, origin, seed, setting, town, lineAt } = road;
  return oncomingCarsInReach(profile, origin, seed, setting, town, lineAt, rider);
}

/** How near `car`'s box, in plan, comes to the middle of a rider at `rider`, drawn `lateral` across. */
function apartInPlan(
  road: TrafficRoad,
  car: OncomingInReach,
  rider: number,
  lateral: number,
): number {
  const here = drawnRoadFrame(road.profile, road.origin, rider);
  const there = drawnRoadFrame(road.profile, road.origin, car.along);
  if (here === undefined || there === undefined) return Infinity;
  return outsideMovingCar(
    {
      x: there.x - there.normalX * MOVING_CAR_LANE_METRES,
      z: there.z - there.normalZ * MOVING_CAR_LANE_METRES,
      ux: -there.normalZ,
      uz: there.normalX,
    },
    here.x + here.normalX * lateral,
    here.z + here.normalZ * lateral,
  );
}

/** Whether a car's box is anywhere on the road from `from` to `to`. */
function onRoad(car: OncomingInReach, from: number, to: number): boolean {
  return car.along - HALF < to && car.along + HALF > from;
}

const SCENERY_SEEDS = [11, 4_057, 90_001];

/** Cars a rider meets on the round from `from` to `end`, asked every 25 m. */
function meetings(
  at: (rider: number) => readonly OncomingInReach[],
  from: number,
  end: number,
): ReadonlySet<number> {
  const found = new Set<number>();
  for (let rider = from; rider <= end; rider += 25) {
    for (const { car } of at(rider)) {
      if (car.meeting >= from && car.meeting <= end) found.add(car.meeting);
    }
  }
  return found;
}

/** Where a round's last house is, metres. */
const lastHouse = (ride: DeliveryRide): number => ride.targets.at(-1)?.distance ?? 0;

/** The first scenery seed from `first` on whose traffic has a car meet the rider of `ride`. */
function busyRoad(at: Place, ride: DeliveryRide, first: number): TrafficRoad {
  let road = roadOf(at, first);
  for (let seed = first + 1; seed < first + 40; seed += 1) {
    if (meetings(deliveryTraffic(road, ride).oncomingAt, ride.along, lastHouse(ride)).size > 0)
      break;
    road = roadOf(at, seed);
  }
  return road;
}

describe('no car comes near the rider, whatever lane they steer to — ADR 0114 D-1.3', () => {
  for (const name of PLACES) {
    SCENERY_SEEDS.forEach((seed, index) => {
      it(`keeps every car the gap from the rider's drawn middle, every half metre of ${name}, in every lane (traffic ${String(index + 1)})`, () => {
        const at = place(name);
        // The second round starts part way round, past which a loop's distances run on.
        const from = index === 1 ? at.profile.totalDistance / 3 : 0;
        const ride = roundOn(at, 100 + index, from);
        const road = busyRoad(at, ride, seed);
        const traffic = deliveryTraffic(road, ride);
        const end = lastHouse(ride) + 60;
        let least = Infinity;
        let leastSteered = Infinity;
        for (let rider = from; rider <= end; rider += 0.5) {
          const cars = traffic.oncomingAt(rider);
          for (const steered of LANE_OFFSETS_METRES) {
            const drawn = clearOfTraffic(cars, rider, steered);
            for (const car of cars) {
              least = Math.min(least, apartInPlan(road, car, rider, drawn));
              leastSteered = Math.min(leastSteered, apartInPlan(road, car, rider, steered));
            }
          }
        }
        // Swept on another grid than the module's own, so a millimetre's room.
        expect(least).toBeGreaterThanOrEqual(MOVING_CAR_CLEAR_METRES - 0.001);
        // The control: a rider drawn where they steer is inside a car.
        expect(leastSteered).toBe(0);
      });
    });
  }

  it('drops a car whose straight box cuts a tight bend, or that drives beside the rider on a road ridden back', () => {
    // The model keeps a car clear of the rider's line where the two are level
    // along the road. A car's straight box reaches further on a tight bend, and
    // on an out-and-back a car of the way back is on the rider's own road, in
    // their own half, near the turn: neither is level with them along the route.
    const least = (
      road: TrafficRoad,
      at: (rider: number) => readonly OncomingInReach[],
      from: number,
      to: number,
    ): number => {
      let found = Infinity;
      for (let rider = from; rider <= to; rider += 0.5) {
        const cars = at(rider);
        for (const steered of LANE_OFFSETS_METRES) {
          const drawn = clearOfTraffic(cars, rider, steered);
          for (const car of cars) found = Math.min(found, apartInPlan(road, car, rider, drawn));
        }
      }
      return found;
    };
    const winding = windingRoute(3_000, 40, 120);
    const back = outAndBackRoute();
    const turn = back.totalDistance / 2;
    for (const [name, profile, from, to, seeds] of [
      ['tight bends', winding, 0, winding.totalDistance, 1],
      ['out and back', back, turn - 80, turn, 40],
    ] as const) {
      let ruled = Infinity;
      let unruled = Infinity;
      let kept = 0;
      for (let seed = 1; seed <= seeds; seed += 1) {
        const road = { ...straightRoad(100, seed), profile, origin: corridorOrigin(profile) };
        const traffic = deliveryTraffic(road, placement());
        ruled = Math.min(ruled, least(road, traffic.oncomingAt, from, to));
        unruled = Math.min(
          unruled,
          least(road, (rider) => modelAt(road, rider), from, to),
        );
        kept += meetings(traffic.oncomingAt, 0, profile.totalDistance).size;
      }
      expect(ruled, name).toBeGreaterThanOrEqual(MOVING_CAR_CLEAR_METRES - 0.005);
      expect(unruled, name).toBeLessThan(0.98);
      expect(kept, name).toBeGreaterThan(0);
    }
  });

  it('eases at no more than a lane change’s own speed at 12 m/s, never jumps, and keeps the other lanes', () => {
    const road = straightRoad(4_000);
    const traffic = deliveryTraffic(road, placement());
    const step = AVOIDABLE_FASTEST_METRES_PER_SECOND * DELIVERY_TICK_SECONDS;
    const most = SIDEWAYS_METRES_PER_SECOND * DELIVERY_TICK_SECONDS;
    let before = LEFT;
    let held = 0;
    for (let rider = 0; rider <= 4_000; rider += step) {
      const cars = traffic.oncomingAt(rider);
      const drawn = clearOfTraffic(cars, rider, LEFT);
      expect(Math.abs(drawn - before)).toBeLessThanOrEqual(most + 1e-9);
      before = drawn;
      expect(drawn).toBeGreaterThanOrEqual(LEFT);
      expect(drawn).toBeLessThanOrEqual(0);
      for (const { along } of cars) {
        // In the middle from before the nose is a metre off their middle until the back is past the eye.
        if (along - HALF <= rider + 1 && along + HALF >= rider - CAMERA_BEHIND_RIDER_METRES) {
          expect(drawn).toBeCloseTo(0, 9);
          held += 1;
        }
      }
      expect(clearOfTraffic(cars, rider, 0)).toBe(0);
      expect(clearOfTraffic(cars, rider, 1.75)).toBe(1.75);
    }
    expect(held).toBeGreaterThan(20);
    // And back in the lane they steer to when nothing is near.
    expect(clearOfTraffic([], 100, LEFT)).toBe(LEFT);
  });

  it('sways the rider into the ease and out of it by how fast it moves them, and never otherwise — #4554', () => {
    const road = straightRoad(2_000);
    const traffic = deliveryTraffic(road, placement());
    const speed = 9;
    const [left, middle, right] = LANE_OFFSETS_METRES as readonly [number, number, number];
    let across = 0;
    let most = 0;
    for (let rider = 0; rider < 2_000; rider += 0.1) {
      const cars = traffic.oncomingAt(rider);
      const sway = trafficSway(cars, rider, left, 0, speed);
      const moved = clearOfTraffic(cars, rider + 0.1, left) - clearOfTraffic(cars, rider, left);
      across = Math.max(across, Math.abs(moved - (sway * 0.1) / speed));
      most = Math.max(most, sway);
      if (trafficSway(cars, rider, middle, 0, speed) !== 0) across = Infinity;
      if (trafficSway(cars, rider, right, 0, speed) !== 0) across = Infinity;
    }
    expect(across).toBeLessThan(1e-9);
    // Toward the middle, 1.75 m over the ease's distance: a lane change's own speed at 12 m/s.
    expect(most).toBeCloseTo((-left / TRAFFIC_EASE_METRES) * speed, 6);
    expect(trafficSway([], 100, left, 0, speed)).toBe(0);
  });

  it('sways a lane change by what of it is drawn: whole with no car near or in the rider’s own half, none of it in the hold — #4554', () => {
    const road = straightRoad(2_000);
    const traffic = deliveryTraffic(road, placement());
    const speed = 9;
    const seconds = 0.001;
    /** How far over the ease has a rider at `rider`, read off where the left lane is drawn. */
    const shareAt = (rider: number) =>
      1 - clearOfTraffic(traffic.oncomingAt(rider), rider, LEFT) / LEFT;
    let held = 0;
    let eased = 0;
    let whole = 0;
    for (let rider = 0.5; rider < 2_000; rider += 0.5) {
      const share = shareAt(rider);
      // Not where the ease begins or ends within a step: its rate has two answers there.
      if (Math.abs(shareAt(rider - 0.11) + shareAt(rider + 0.11) - 2 * share) > 1e-6) continue;
      const cars = traffic.oncomingAt(rider);
      for (const steering of [-SIDEWAYS_METRES_PER_SECOND, SIDEWAYS_METRES_PER_SECOND]) {
        for (const steered of [LEFT + 0.05, -1, -0.05, 0, 0.05, 1]) {
          const sway = trafficSway(cars, rider, steered, steering, speed);
          // How fast the drawn rider does move, the ride and the steering both going on.
          const here = clearOfTraffic(cars, rider, steered);
          const next = clearOfTraffic(cars, rider + speed * seconds, steered + steering * seconds);
          expect(Math.abs(sway - (next - here) / seconds)).toBeLessThan(0.05);
          const intoLeft = steered < 0 || (steered === 0 && steering < 0);
          if (!intoLeft || share === 0) {
            expect(sway).toBe(steering);
            whole += 1;
          } else if (share === 1) {
            expect(sway).toBeCloseTo(0, 9);
            held += 1;
          } else eased += 1;
        }
      }
    }
    // Held in the middle, no lane change leans them; and all three were met.
    expect(held).toBeGreaterThan(20);
    expect(eased).toBeGreaterThan(20);
    expect(whole).toBeGreaterThan(20);
  });

  it('never eases for a car that comes onto a route, or leaves it, beside the rider', () => {
    // Short routes, end to end, so that many cars meet the rider near an end:
    // one gone from the road while the rider is held for it would let them snap back.
    let eased = 0;
    let atAnEnd = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      const road = straightRoad(400, seed);
      const length = road.profile.totalDistance;
      const traffic = deliveryTraffic(road, placement());
      let before = LEFT;
      for (let rider = 0; rider <= length; rider += 0.25) {
        const drawn = clearOfTraffic(traffic.oncomingAt(rider), rider, LEFT);
        // 1.75 m over the ease's 4.8 m is 0.37 m a metre.
        expect(Math.abs(drawn - before)).toBeLessThan(0.1);
        before = drawn;
        if (drawn !== LEFT) eased += 1;
      }
      for (const near of [2, length - 2]) {
        const kept = traffic.oncomingAt(near).map(({ car }) => car.meeting);
        for (const { car } of modelAt(road, near)) {
          if (Math.abs(car.meeting - near) < 2 && !kept.includes(car.meeting)) atAnEnd += 1;
        }
      }
    }
    expect(eased).toBeGreaterThan(0);
    expect(atAnEnd).toBeGreaterThan(0);
  });
});

/**
 * An obstacle of each kind at `along`, as a round places one, from the kerb on
 * `side`. One that crosses is on its way over the left lane as a rider at a
 * steady `speed` comes to it.
 */
function obstacleOf(
  kind: ObstacleKind,
  along: number,
  side: 'left' | 'right',
  speed = 7,
): Obstacle {
  switch (kind) {
    case 'parked-car':
      return { kind, along, stands: parkedCarStands(side) };
    case 'car-pulling-out':
      return { kind, along, from: side, startAfter: 2, to: parkedCarStands(side), rides: 0 };
    case 'oncoming-rider': {
      const to = side === 'left' ? LEFT : -LEFT;
      return { kind, along, from: side, startAfter: 0, to, rides: -5 };
    }
    // #4556: on the rider's own side whichever kerb is asked for, at its fastest, so its longest reach.
    case 'slow-car':
      return { kind, along, from: 'right', to: SLOW_CAR_LANE_METRES, pace: SLOW_CAR_PACE[1] };
    default: {
      const shape = OBSTACLE_KINDS[kind];
      const kerb = ROAD_WIDTH_METRES / 2 + shape.halfWidth;
      const over = kerb + (side === 'left' ? -0.9 : 0.9);
      const startAfter = Math.max(0, obstacleSightMetres({ kind }) / speed - over / shape.speed);
      return { kind, along, from: side, startAfter };
    }
  }
}

type MakeObstacle = (along: number, side: 'left' | 'right', speed?: number) => Obstacle;
const KINDS = Object.keys(OBSTACLE_KINDS) as ObstacleKind[];
/** Every kind crossing, standing or coming out as a round has it, and a bin in the middle lane. */
const HAZARDS: readonly (readonly [string, MakeObstacle])[] = [
  ...KINDS.map((kind): readonly [string, MakeObstacle] => [
    kind,
    (along, side, speed) => obstacleOf(kind, along, side, speed),
  ]),
  ['bin standing in the middle', (along) => ({ kind: 'bin', along, stands: 0 })],
];

/** Where a rider stops, metres short of the obstacle, and for how long, seconds. */
type Stops = readonly (readonly [number, number])[];
/** Rides past an obstacle: a speed, metres a second, and the stops made on the way. */
const RIDES: readonly { readonly speed: number; readonly stops: Stops }[] = [
  { speed: 12, stops: [] },
  { speed: 7, stops: [] },
  { speed: 3, stops: [] },
  // Speed nought from the moment it is set going, long enough for anything to come past.
  { speed: 12, stops: [[89.9, 40]] },
  { speed: 9, stops: [[59.9, 25]] },
  {
    speed: 6,
    stops: [
      [30, 8],
      [4, 8],
    ],
  },
];

interface Moment {
  readonly rider: number;
  readonly footprint: ReturnType<typeof obstacleFootprint>;
  /** Its two ends along the road. */
  readonly near: number;
  readonly far: number;
}

/** One ride past one obstacle, through `stepObstacles`: where it is at every tick once set going. */
function ridePast(obstacle: Obstacle, { speed, stops }: (typeof RIDES)[number]): readonly Moment[] {
  const moments: Moment[] = [];
  let state = startObstacles([obstacle]);
  let rider = obstacle.along - MOVING_HAZARD_SIGHT_METRES - 2;
  const left = stops.map(([short, stopped]) => ({ at: obstacle.along - short, stopped }));
  // #4556: a slow car drives on, and is passed past where it came out.
  while (rider < Math.max(obstacle.along, obstacleReach(obstacle).to) + 12) {
    const stop = left[0];
    let now = speed;
    if (stop !== undefined && rider >= stop.at) {
      now = 0;
      stop.stopped -= DELIVERY_TICK_SECONDS;
      if (stop.stopped <= 0) left.shift();
    }
    rider += now * DELIVERY_TICK_SECONDS;
    state = stepObstacles(state, {
      rider: { along: rider, lateral: 50, speed: now },
      obstacles: [obstacle],
    }).state;
    const since = sinceSetGoing(obstacle, 0, state, rider);
    if (since === undefined) continue;
    const footprint = obstacleFootprint(obstacle, since);
    const alongs = footprintCorners(footprint).map(([along]) => along);
    moments.push({ rider, footprint, near: Math.min(...alongs), far: Math.max(...alongs) });
  }
  return moments;
}

/** The ride each hazard along a road is passed at: a dozen hazards a ride. */
const rideOf = (index: number): (typeof RIDES)[number] =>
  RIDES[index % RIDES.length] as (typeof RIDES)[number];

const HAZARD_GAP_METRES = 130;
const HAZARD_COUNT = 72;

/** One of the hazard every 130 m of a long straight main road, from either kerb in turn. */
function hazardsAlong(make: MakeObstacle): readonly Obstacle[] {
  const placed = Array.from({ length: HAZARD_COUNT }, (_, index) =>
    make(
      200 + index * HAZARD_GAP_METRES + (index % 7) * 0.9,
      index % 2 === 0 ? 'left' : 'right',
      rideOf(index).speed,
    ),
  );
  // #4556: a slow car's stretch and its sight are longer than the gap, so every other one.
  return placed.filter((each, index) => each.pace === undefined || index % 2 === 0);
}

const HAZARD_ROAD = straightRoad(400 + HAZARD_COUNT * HAZARD_GAP_METRES);

/** Cars at each distance asked for, worked out once each. */
function remembered(at: (rider: number) => readonly OncomingInReach[]): typeof at {
  const known = new Map<number, readonly OncomingInReach[]>();
  return (rider) => {
    let cars = known.get(rider);
    if (cars === undefined) {
      cars = at(rider);
      known.set(rider, cars);
    }
    return cars;
  };
}

describe('no car on a hazard’s stretch — ADR 0114 D-2.2', () => {
  for (const [name, make] of HAZARDS) {
    it(`states everywhere a hazard (${name}) can be while it is ahead of the rider or level with them, at any speed, stops included`, () => {
      for (const side of ['left', 'right'] as const) {
        const obstacle = make(1_000, side);
        const reach = obstacleReach(obstacle);
        let nearest = Infinity;
        let furthest = -Infinity;
        for (const ride of RIDES) {
          for (const { rider, near, far } of ridePast(obstacle, ride)) {
            // Behind the rider's back wheel it has been passed.
            if (far < rider - RIDER_BEHIND_METRES) continue;
            nearest = Math.min(nearest, near);
            furthest = Math.max(furthest, far);
          }
        }
        expect(nearest).toBeGreaterThanOrEqual(reach.from - 1e-9);
        expect(furthest).toBeLessThanOrEqual(reach.to + 1e-9);
        // And no further than it needs: it is met at both ends, to a metre.
        expect(nearest - reach.from).toBeLessThan(1);
        expect(reach.to - furthest).toBeLessThan(1);
      }
    });

    it(`has no car from the eye to the far end of a hazard's reach (${name}) while it is in sight or beside the rider`, () => {
      const obstacles = hazardsAlong(make);
      const ruled = deliveryTraffic(HAZARD_ROAD, placement({ obstacles }));
      const unruled = deliveryTraffic(HAZARD_ROAD, placement());
      const count = (traffic: DeliveryTraffic): number => {
        const carsAt = remembered(traffic.oncomingAt);
        let found = 0;
        obstacles.forEach((obstacle, index) => {
          const moments = ridePast(obstacle, rideOf(index));
          const furthest = Math.max(...moments.map(({ far }) => far));
          let last = Number.NaN;
          for (const { rider } of moments) {
            if (rider === last || rider - RIDER_BEHIND_METRES > furthest) continue;
            last = rider;
            const eye = rider - CAMERA_BEHIND_RIDER_METRES;
            if (carsAt(rider).some((car) => onRoad(car, eye, furthest))) found += 1;
          }
        });
        return found;
      };
      expect(count(ruled)).toBe(0);
      // The control: the model's own cars drive through those stretches.
      expect(count(unruled)).toBeGreaterThan(0);
      // And the rule leaves some.
      let kept = 0;
      for (let rider = 0; rider < HAZARD_ROAD.profile.totalDistance; rider += 50) {
        kept += ruled.oncomingAt(rider).length;
      }
      expect(kept).toBeGreaterThan(0);
    });

    it(`never eases the rider into a hazard (${name})`, () => {
      const obstacles = hazardsAlong(make);
      const met = (traffic: DeliveryTraffic): number => {
        const carsAt = remembered(traffic.oncomingAt);
        let found = 0;
        obstacles.forEach((obstacle, index) => {
          for (const { rider, footprint } of ridePast(obstacle, rideOf(index))) {
            const drawn = clearOfTraffic(carsAt(rider), rider, LEFT);
            if (drawn === LEFT) continue;
            // Moved, so anywhere across from where they steer to where they are drawn.
            const meets = footprintMeets(footprint, {
              back: rider - RIDER_BEHIND_METRES,
              front: rider + RIDER_AHEAD_METRES,
              low: LEFT - RIDER_HALF_WIDTH_METRES,
              high: drawn + RIDER_HALF_WIDTH_METRES,
            });
            if (meets) found += 1;
          }
        });
        return found;
      };
      expect(met(deliveryTraffic(HAZARD_ROAD, placement({ obstacles })))).toBe(0);
      const unruled = met(deliveryTraffic(HAZARD_ROAD, placement()));
      // #4556: a slow car holds the right-hand lane, and the ease out of the
      // left one stops short of its box, whatever is on the road.
      if (obstacles.every((each) => each.kind === 'slow-car')) expect(unruled).toBe(0);
      else expect(unruled).toBeGreaterThan(0);
    });
  }
});

/** The town's mapped junctions, for `seed`'s scenery. */
function junctionsOf(at: Place, seed: number): readonly Junction[] {
  return mappedJunctions(at.corridor, at.profile, at.origin, seed, at.mask);
}

/** Every crossing car a ride of `road` is handed: its junction, and the rider's place each time. */
function crossingsOf(
  road: TrafficRoad,
  traffic: DeliveryTraffic,
  junctions: readonly Junction[],
): ReadonlyMap<number, readonly number[]> {
  const found = new Map<number, number[]>();
  for (let rider = 0; rider <= road.profile.totalDistance; rider += 2) {
    for (const each of traffic.crossingAt(rider, junctions)) {
      const riders = found.get(each.junction) ?? [];
      riders.push(rider);
      found.set(each.junction, riders);
    }
  }
  return found;
}

describe('no car across a parcel stop — ADR 0114 D-2.3', () => {
  it('leads each house by the 40 m the ADR gives', () => {
    // The number itself: every sweep below reads the constant, whatever it is.
    expect(TRAFFIC_HOUSE_LEAD_METRES).toBe(40);
  });

  for (const name of PLACES) {
    it(`keeps every oncoming car off the stretch of every oncoming-side house on ${name}, one that must not get a parcel too, from its lead to its window's end`, () => {
      const at = place(name);
      let across = 0;
      let unruledAcross = 0;
      let houses = 0;
      SCENERY_SEEDS.forEach((seed, index) => {
        const road = roadOf(at, seed);
        for (const widerWindows of [false, true]) {
          const ride = { ...roundOn(at, 200 + index), obstacles: [], widerWindows };
          const ruled = deliveryTraffic(road, ride);
          const unruled = deliveryTraffic(road, {
            ...ride,
            targets: [],
            noDeliveryTargets: [],
          });
          const { beforeMetres, afterMetres } = ride.throwWindow;
          const after = afterMetres * (widerWindows ? ASSISTED_THROW_SCALE : 1);
          for (const { distance, side } of [...ride.targets, ...ride.noDeliveryTargets]) {
            if (side === 1) continue;
            houses += 1;
            const end = distance + after;
            for (
              let rider = distance - beforeMetres - TRAFFIC_HOUSE_LEAD_METRES;
              rider <= end;
              rider += 0.5
            ) {
              const eye = rider - CAMERA_BEHIND_RIDER_METRES;
              if (ruled.oncomingAt(rider).some((car) => onRoad(car, eye, end))) across += 1;
              if (unruled.oncomingAt(rider).some((car) => onRoad(car, eye, end))) {
                unruledAcross += 1;
              }
            }
          }
        }
      });
      expect(houses).toBeGreaterThan(0);
      expect(across).toBe(0);
      expect(unruledAcross).toBeGreaterThan(0);
    });
  }

  it('keeps the same cars off a house that must not get a parcel as off one that must — #2365', () => {
    const at = place(TOWN);
    let oncoming = 0;
    let crossing = 0;
    SCENERY_SEEDS.forEach((seed, index) => {
      const road = roadOf(at, seed);
      const junctions = junctionsOf(at, seed);
      const houses = roundOn(at, 300 + index).targets;
      const read = (round: RoundPlacement) => {
        const traffic = deliveryTraffic(road, round);
        return {
          oncoming: [...meetings(traffic.oncomingAt, 0, TOWN_METRES)],
          crossing: [...crossingsOf(road, traffic, junctions).keys()],
        };
      };
      const skipped = read(placement({ noDeliveryTargets: houses }));
      expect(skipped).toEqual(read(placement({ targets: houses })));
      const none = read(placement());
      oncoming += none.oncoming.length - skipped.oncoming.length;
      crossing += none.crossing.length - skipped.crossing.length;
    });
    // Not vacuous: the houses take cars of each kind away.
    expect(oncoming).toBeGreaterThan(0);
    expect(crossing).toBeGreaterThan(0);
  });

  it('drops no oncoming car for a house on the rider’s own side', () => {
    const at = place(TOWN);
    const road = roadOf(at, SCENERY_SEEDS[0] as number);
    const ride = roundOn(at, 200);
    const own = deliveryTraffic(
      road,
      placement({ targets: ride.targets.map((target) => ({ ...target, side: 1 as const })) }),
    );
    const none = deliveryTraffic(road, placement());
    for (let rider = 0; rider < TOWN_METRES; rider += 10) {
      expect(own.oncomingAt(rider)).toEqual(none.oncomingAt(rider));
    }
  });

  it('has no crossing car at a junction in any house’s window or lead, on either side', () => {
    const at = place(TOWN);
    let dropped = 0;
    const sides = new Set<number>();
    SCENERY_SEEDS.forEach((seed, index) => {
      const road = roadOf(at, seed);
      const junctions = junctionsOf(at, seed);
      const ride = { ...roundOn(at, 300 + index), obstacles: [] };
      const ruled = crossingsOf(road, deliveryTraffic(road, ride), junctions);
      const unruled = crossingsOf(road, deliveryTraffic(road, placement()), junctions);
      const near = (junction: number) =>
        [...ride.targets, ...ride.noDeliveryTargets].filter(
          ({ distance }) =>
            junction >= distance - ride.throwWindow.beforeMetres - TRAFFIC_HOUSE_LEAD_METRES &&
            junction <= distance + ride.throwWindow.afterMetres,
        );
      for (const junction of ruled.keys()) expect(near(junction)).toEqual([]);
      // Dropped where a house is near, and nowhere else.
      for (const [junction, riders] of unruled) {
        const houses = near(junction);
        if (houses.length === 0) {
          expect(ruled.get(junction)).toEqual(riders);
          continue;
        }
        dropped += 1;
        for (const { side } of houses) sides.add(side);
      }
    });
    expect(dropped).toBeGreaterThan(3);
    expect([...sides].sort()).toEqual([-1, 1]);
  });
});

describe('a crossing car and a hazard’s stretch — ADR 0114 D-2.2', () => {
  it('is never on the carriageway between the eye and the far end of a hazard in sight', () => {
    const at = place(TOWN);
    let ruledOn = 0;
    let unruledOn = 0;
    let kept = 0;
    for (const seed of SCENERY_SEEDS) {
      const road = roadOf(at, seed);
      const junctions = junctionsOf(at, seed);
      // A hazard near every other junction, from just before it to well past it.
      const obstacles = junctions
        .filter((_, index) => index % 2 === 0)
        .map(({ along }, index) =>
          obstacleOf(
            KINDS[index % KINDS.length] as ObstacleKind,
            along + 5 * (index % 5) - 5,
            'left',
          ),
        );
      const on = (traffic: DeliveryTraffic): number => {
        let found = 0;
        for (let rider = 0; rider <= TOWN_METRES; rider += 1) {
          const cars = traffic.crossingAt(rider, junctions);
          if (traffic === ruled) kept += cars.length;
          for (const obstacle of obstacles) {
            const end = obstacleReach(obstacle).to;
            if (rider < obstacle.along - obstacleSightMetres(obstacle) || rider > end) continue;
            for (const each of cars) {
              const alongs = movingCarOutline(crossingPoseAt(each.car, each.s))
                .map(([x, z]) => nearestOnDrawnRoad(at.profile, at.origin, x, z, 20))
                .filter(
                  (near) => near !== undefined && Math.abs(near.lateral) <= ROAD_WIDTH_METRES / 2,
                )
                .map((near) => near?.along ?? 0);
              if (
                alongs.some((along) => along <= end && along >= rider - CAMERA_BEHIND_RIDER_METRES)
              ) {
                found += 1;
              }
            }
          }
        }
        return found;
      };
      const ruled = deliveryTraffic(road, placement({ obstacles }));
      ruledOn += on(ruled);
      unruledOn += on(deliveryTraffic(road, placement()));
    }
    expect(ruledOn).toBe(0);
    expect(unruledOn).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(0);
  });
});

describe('the same round gives the same traffic — ADR 0114 D-3', () => {
  it('places the same cars and draws the rider in the same place, forward, backward and shuffled', () => {
    for (const name of [TOWN, LEVEL_IDS[0] as string]) {
      const at = place(name);
      const seed = SCENERY_SEEDS[0] as number;
      const riders = Array.from({ length: 700 }, (_, index) => index * 3);
      // The presses: a lane for each stretch, whatever order it is asked in.
      const steeredAt = (rider: number): number =>
        LANE_OFFSETS_METRES[Math.floor(rider / 40) % 5 === 1 ? 2 : 0] as number;
      const read = (order: readonly number[]): ReadonlyMap<number, unknown> => {
        const road = roadOf(at, seed);
        // Everything afresh: the round from its seed, and its traffic.
        const traffic = deliveryTraffic(road, roundOn(at, 77));
        const junctions = junctionsOf(at, seed);
        return new Map(
          order.map((rider) => {
            const cars = traffic.oncomingAt(rider);
            return [
              rider,
              {
                cars,
                crossing: traffic.crossingAt(rider, junctions),
                lateral: clearOfTraffic(cars, rider, steeredAt(rider)),
              },
            ];
          }),
        );
      };
      const forward = read(riders);
      const shuffled = riders
        .map((rider, index) => [(index * 7_919) % 701, rider] as const)
        .sort(([a], [b]) => a - b)
        .map(([, rider]) => rider);
      expect(shuffled).not.toEqual(riders);
      const orders = [read([...riders].reverse()), read(shuffled)];
      for (const rider of riders) {
        for (const other of orders) expect(other.get(rider)).toEqual(forward.get(rider));
      }
      // Not vacuous: there are cars, and the rider is moved for one.
      const eased = riders.filter(
        (rider) => (forward.get(rider) as { lateral: number }).lateral !== steeredAt(rider),
      );
      expect(eased.length).toBeGreaterThan(0);
    }
  });
});

describe('Delivery only drops cars — ADR 0114 D-2.6', () => {
  for (const name of PLACES) {
    it(`keeps some of the model's own cars on ${name}, at its own rates, and adds none`, () => {
      const at = place(name);
      const rounds = [1, 2, 3].map((seed) => roundOn(at, seed * 7_919));
      const rateOver = (seeds: readonly number[]) => {
        let model = 0;
        let kept = 0;
        let km = 0;
        for (const ride of rounds) {
          const end = lastHouse(ride);
          for (const seed of seeds) {
            const road = roadOf(at, seed, true);
            const all = meetings((rider) => modelAt(road, rider), 0, end);
            const left = meetings(deliveryTraffic(road, ride).oncomingAt, 0, end);
            for (const each of left) expect(all.has(each)).toBe(true);
            model += all.size;
            kept += left.size;
            km += end / 1_000;
          }
        }
        return { model: model / km, kept: kept / km };
      };
      // The road's own scenery seed is what a rider sees; many seeds are the rate.
      const own = rateOver([scatterSeed(at.profile)]);
      const many = rateOver(Array.from({ length: 24 }, (_, index) => index * 104_729 + 1));
      console.log(
        `#4553: oncoming cars a km on ${name} — the model ${many.model.toFixed(2)}, ` +
          `in a round ${many.kept.toFixed(2)}; at its own scenery seed ` +
          `${own.model.toFixed(2)} and ${own.kept.toFixed(2)}`,
      );
      expect(many.kept).toBeGreaterThan(0);
      expect(many.kept).toBeLessThan(many.model);
      expect(many.kept).toBeLessThanOrEqual(ONCOMING_CARS_PER_KM.major);
    });
  }
});

describe('traffic is scenery only — ADR 0114 D-1.1, D-3.6', () => {
  it('is read by no module that decides a round', () => {
    const src = fileURLToPath(new URL('../..', import.meta.url));
    const importers: string[] = [];
    const walk = (directory: string, prefix: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          if (/from '[./]*(delivery\/)?traffic'/.test(readFileSync(path, 'utf8'))) {
            importers.push(`${prefix}${entry.name}`);
          }
        }
      }
    };
    walk(src, '');
    // The frame's builder alone (#4554): not `ride-round.ts`, nor the simulation.
    expect(importers).toEqual(['game/GameView.tsx']);
  });
});
