// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Moving cars — #3283 (`moving-cars.ts`), on synthetic roads written as
 * arithmetic, never a real place: how many a kilometre each setting holds,
 * that the same ride gives the same traffic, and that a crossing car has
 * left its junction before the rider reaches it at any speed up to
 * §`CROSSING_RIDER_SPEED_MAX`. The frame's own cars, against the rider and the
 * cyclists, are `moving-cars-scene.test.ts`'.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { RouteProfile } from '@onyourleft/domain';
import type { PathFeature, StreetFeature } from '@onyourleft/map-features';

import { BICYCLE_LENGTH_METRES, RIDER_HALF_WIDTH_METRES } from './bicycle';
import { forbiddenInTheTree, plantedOver, seamViolations } from './cannot-reach-trainer-testing';
import { mappedJunctions, type Junction } from './cross-streets';
import { ringBeside } from './footprint-fixtures-testing';
import {
  CROSSING_RIDER_SPEED_MAX,
  JUNCTION_CLEAR_METRES,
  MOVING_CAR_CELL_METRES,
  MOVING_CAR_CLEAR_METRES,
  MOVING_CAR_DRAW_METRES,
  MOVING_CAR_TOUCH_METRES,
  ONCOMING_CARS_PER_KM,
  crossingCarKept,
  crossingCarOf,
  crossingCarsInReach,
  movingCarOutline,
  movingCarTouches,
  movingCarsClearOf,
  oncomingCarAlong,
  oncomingCarWillMeet,
  oncomingCarKept,
  oncomingCarOf,
  oncomingCarsInReach,
  secondsToPassOncoming,
  trafficSettingAt,
  type CrossingCar,
  type OncomingCar,
  type TrafficSetting,
  type TrafficSettingAt,
} from './moving-cars';
import type { MovingCar } from './moving-car-frame';
import { PARKED_CAR_BOX } from './parked-cars';
import { distanceToDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneryGrid } from './scenery-anchor';
import {
  CYCLIST_CELL_METRES,
  CYCLIST_DRAW_METRES,
  cyclistAlong,
  encounterOf,
  type Encounter,
} from './scenery-cyclists';
import { corridorOrigin, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';

const MOVING_CARS_MODULE = 'apps/web/src/game/moving-cars.ts';

/** Nobody in a town: the cyclists' country rate. */
const NO_TOWN = (): boolean => false;

/** The rider on their straight's home, 1.75 m right of the centre. */
const HOME = (): number => 1.75;

/** A mapped way along the whole of a straight route, on its centreline. */
function along(
  profile: RouteProfile,
  origin: CorridorOrigin,
  from: number,
  to: number,
): Float32Array {
  const pairs: [number, number][] = [];
  // Short of the route's very end, where the drawn road has no direction.
  const end = Math.min(to, profile.totalDistance - 5);
  for (let at = from; at < end; at += 50) pairs.push([at, 0]);
  pairs.push([end, 0]);
  return ringBeside(profile, origin, pairs);
}

function street(kind: string, detail: string, line: Float32Array): StreetFeature {
  return { kind, kindDetail: detail, grade: 'ground', line };
}

/** How many oncoming cars a whole route keeps, a kilometre, at the setting it is read as. */
function carsPerKm(profile: RouteProfile, setting: TrafficSettingAt): number {
  const grid = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
  const seed = scatterSeed(profile);
  let kept = 0;
  for (let cell = grid.first; cell <= grid.last; cell += 1) {
    if (oncomingCarKept(profile, seed, setting, NO_TOWN, HOME, cell) !== undefined) kept += 1;
  }
  return kept / (profile.totalDistance / 1_000);
}

/** A route of `length`, the ridden road mapped along it as `ways` say. */
function mappedRoad(
  length: number,
  ways: (
    profile: RouteProfile,
    origin: CorridorOrigin,
  ) => {
    streets: StreetFeature[];
    paths: PathFeature[];
  },
): { profile: RouteProfile; setting: TrafficSettingAt } {
  const profile = northRoute(length, () => 10);
  const origin = corridorOrigin(profile);
  return { profile, setting: trafficSettingAt(profile, origin, ways(profile, origin), NO_TOWN) };
}

describe('how many cars each setting holds — #3283', () => {
  const LENGTH = 30_000;
  const lane = mappedRoad(LENGTH, (profile, origin) => ({
    streets: [street('minor_road', 'unclassified', along(profile, origin, 0, LENGTH))],
    paths: [],
  }));
  const main = mappedRoad(LENGTH, (profile, origin) => ({
    streets: [street('major_road', 'primary', along(profile, origin, 0, LENGTH))],
    paths: [],
  }));
  const cycleway = mappedRoad(LENGTH, (profile, origin) => ({
    // A road 6 m off it too: the nearer way is the one ridden.
    streets: [
      street(
        'major_road',
        'primary',
        ringBeside(profile, origin, [
          [0, 6],
          [profile.totalDistance - 5, 6],
        ]),
      ),
    ],
    paths: [{ kind: 'path', kindDetail: 'cycleway', line: along(profile, origin, 0, LENGTH) }],
  }));

  it('reads the ridden road’s setting off the mapped way it runs along', () => {
    expect(lane.setting(12_345)).toBe<TrafficSetting>('lane');
    expect(main.setting(12_345)).toBe<TrafficSetting>('major');
    expect(cycleway.setting(12_345)).toBe<TrafficSetting>('path');
    // And a town's road where the map has none, by the town it is in.
    const profile = northRoute(2_000, () => 10);
    const origin = corridorOrigin(profile);
    const inTown = trafficSettingAt(profile, origin, { streets: [], paths: [] }, () => true);
    expect(inTown(500)).toBe<TrafficSetting>('town');
  });

  it('holds at most the stated few a kilometre on a rural lane, more on a main road, and none on a cycleway', () => {
    const rural = carsPerKm(lane.profile, lane.setting);
    const major = carsPerKm(main.profile, main.setting);
    const cycled = carsPerKm(cycleway.profile, cycleway.setting);
    console.log(
      `#3283: oncoming cars a km — lane ${rural.toFixed(2)}, main road ${major.toFixed(2)}, cycleway ${cycled.toFixed(2)}`,
    );
    // The stated rate, with three standard deviations of a 30 km draw over it.
    const cells = LENGTH / MOVING_CAR_CELL_METRES;
    const chance = (ONCOMING_CARS_PER_KM.lane * MOVING_CAR_CELL_METRES) / 1_000;
    const most = (cells * chance + 3 * Math.sqrt(cells * chance)) / (LENGTH / 1_000);
    expect(rural).toBeLessThanOrEqual(most);
    // #4368: twice #3283's rate, and still under a town's at its most.
    expect(most).toBeLessThan(ONCOMING_CARS_PER_KM.town);
    // Non-vacuity: a lane is not empty, and a main road holds several times as many.
    expect(rural).toBeGreaterThan(0);
    expect(major).toBeGreaterThan(3 * rural);
    expect(major).toBeLessThanOrEqual(ONCOMING_CARS_PER_KM.major);
    expect(cycled).toBe(0);
    expect(ONCOMING_CARS_PER_KM.path).toBe(0);
  });
});

describe('one rule for the oncoming half — #3283', () => {
  it('keeps every oncoming car clear of every oncoming cyclist and every other car while both are drawn', () => {
    const profile = northRoute(30_000, () => 10);
    const seed = scatterSeed(profile);
    const setting: TrafficSettingAt = () => 'major';
    // Every road a town's: the cyclists at their busiest.
    const town = (): boolean => true;
    const cars = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
    const kept: OncomingCar[] = [];
    const raw: OncomingCar[] = [];
    for (let cell = cars.first; cell <= cars.last; cell += 1) {
      const car = oncomingCarOf(profile, seed, setting, cell);
      if (car !== undefined) raw.push(car);
      const keptCar = oncomingCarKept(profile, seed, setting, town, HOME, cell);
      if (keptCar !== undefined) kept.push(keptCar);
    }
    const cyclistGrid = sceneryGrid(profile, CYCLIST_CELL_METRES);
    const cyclists: Encounter[] = [];
    for (let cell = cyclistGrid.first; cell <= cyclistGrid.last; cell += 1) {
      const each = encounterOf(profile, seed, town, cell);
      if (each?.kind === 'oncoming') cyclists.push(each);
    }
    /** Where the gap along the road between a car and another road user falls short, while both are drawn. */
    const shortfalls = (
      car: OncomingCar,
      other: { along: (rider: number) => number; reach: number; half: number },
    ): number => {
      let short = 0;
      const window = MOVING_CAR_DRAW_METRES / (1 + car.pace);
      for (let rider = car.meeting - window; rider <= car.meeting + window; rider += 0.25) {
        const theirs = other.along(rider);
        if (Math.abs(theirs - rider) > other.reach) continue;
        const gap =
          Math.abs(oncomingCarAlong(car, rider) - theirs) - PARKED_CAR_BOX.halfLength - other.half;
        if (gap < MOVING_CAR_CLEAR_METRES - 1e-9) short += 1;
      }
      return short;
    };
    const asCyclist = (each: Encounter) => ({
      along: (rider: number) => cyclistAlong(each, rider),
      reach: CYCLIST_DRAW_METRES,
      half: BICYCLE_LENGTH_METRES / 2,
    });
    const asCar = (each: OncomingCar) => ({
      along: (rider: number) => oncomingCarAlong(each, rider),
      reach: MOVING_CAR_DRAW_METRES,
      half: PARKED_CAR_BOX.halfLength,
    });
    const near = (a: { meeting: number }, b: { meeting: number }): boolean =>
      Math.abs(a.meeting - b.meeting) < 2 * (MOVING_CAR_DRAW_METRES + CYCLIST_DRAW_METRES);
    let broken = 0;
    for (const car of kept) {
      for (const cyclist of cyclists)
        if (near(car, cyclist)) broken += shortfalls(car, asCyclist(cyclist));
      for (const other of kept)
        if (other !== car && near(car, other)) broken += shortfalls(car, asCar(other));
    }
    expect(broken).toBe(0);
    // Non-vacuity: there are cyclists coming the other way, and the cars the
    // rule dropped include some that would have run into one.
    expect(cyclists.length).toBeGreaterThan(10);
    expect(kept.length).toBeGreaterThan(50);
    let wouldHave = 0;
    for (const car of raw) {
      for (const cyclist of cyclists)
        if (near(car, cyclist)) wouldHave += shortfalls(car, asCyclist(cyclist));
    }
    expect(wouldHave).toBeGreaterThan(0);
  });

  it('drops a car that would come within the gap of an oncoming cyclist only at the edge of view — #4416', () => {
    // A car is faster than any oncoming cyclist, so where the two come level
    // while both are drawn the car drives through the cyclist, and the rule
    // drops it with metres to spare. The near miss — the car still short of
    // the cyclist, or past it, as one of the two leaves the view — comes
    // within the gap by less than a metre, about once in 600 km of busy road:
    // twenty seeds of 30 km, every road a town's, find it. Nothing else keeps
    // that car off the cyclist: on a ride alone, `scene.ts` hides no car.
    const profile = northRoute(30_000, () => 10);
    const origin = corridorOrigin(profile);
    const setting: TrafficSettingAt = () => 'major';
    const town = (): boolean => true;
    const cars = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
    const cyclistGrid = sceneryGrid(profile, CYCLIST_CELL_METRES);
    /** Where the rider is while a road user `pace` times their speed toward them, meeting them at `meeting`, is within `reach`. */
    const drawn = (meeting: number, pace: number, reach: number): readonly [number, number] => [
      meeting - reach / (1 + pace),
      meeting + reach / (1 + pace),
    ];
    const nearMisses: { seed: number; car: OncomingCar; rider: number }[] = [];
    for (let seed = 1; seed <= 20; seed += 1) {
      const cyclists: Encounter[] = [];
      for (let cell = cyclistGrid.first; cell <= cyclistGrid.last; cell += 1) {
        const each = encounterOf(profile, seed, town, cell);
        if (each?.kind === 'oncoming') cyclists.push(each);
      }
      for (let cell = cars.first; cell <= cars.last; cell += 1) {
        const car = oncomingCarOf(profile, seed, setting, cell);
        if (car === undefined) continue;
        const [carFrom, carTo] = drawn(car.meeting, car.pace, MOVING_CAR_DRAW_METRES);
        for (const cyclist of cyclists) {
          const [theirFrom, theirTo] = drawn(cyclist.meeting, cyclist.pace, CYCLIST_DRAW_METRES);
          const from = Math.max(carFrom, theirFrom);
          const to = Math.min(carTo, theirTo);
          if (from > to) continue;
          const apart = (rider: number): number =>
            oncomingCarAlong(car, rider) - cyclistAlong(cyclist, rider);
          // Never level while both are drawn: the least is at an end.
          if (apart(from) * apart(to) <= 0) continue;
          const end = Math.abs(apart(from)) < Math.abs(apart(to)) ? from : to;
          const gap = Math.abs(apart(end)) - PARKED_CAR_BOX.halfLength - BICYCLE_LENGTH_METRES / 2;
          // Read a centimetre inside the end, where both are in reach.
          const rider = end === from ? from + 0.01 : to - 0.01;
          if (gap < MOVING_CAR_CLEAR_METRES) nearMisses.push({ seed, car, rider });
        }
      }
    }
    // Not vacuous: there is a near miss to drop.
    expect(nearMisses.length).toBeGreaterThan(0);
    for (const { seed, car, rider } of nearMisses) {
      const cell = Math.floor((car.meeting + cars.shift) / cars.span);
      expect(
        oncomingCarKept(profile, seed, setting, town, HOME, cell),
        `seed ${String(seed)}`,
      ).toBe(undefined);
      // And the frame's own list of cars in reach, there, has none of it.
      const inReach = oncomingCarsInReach(profile, origin, seed, setting, town, HOME, rider);
      expect(
        inReach.some((each) => each.car.meeting === car.meeting),
        `seed ${String(seed)}`,
      ).toBe(false);
    }
  });
});

describe('two oncoming cars — #3283', () => {
  it('never come within the gap of each other while both are drawn, where two raw draws would', () => {
    // Two cars of nearby cells meet in reach of the rider about once in
    // 200 km of main road: the cars' paces differ by at most 0.5 of the
    // rider's, so one catches another only a long way off.
    const profile = northRoute(200_000, () => 10);
    const seed = scatterSeed(profile);
    const setting: TrafficSettingAt = () => 'major';
    const grid = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
    const meets = (a: OncomingCar, b: OncomingCar): boolean => {
      const window = MOVING_CAR_DRAW_METRES / (1 + a.pace);
      for (let rider = a.meeting - window; rider <= a.meeting + window; rider += 0.25) {
        const ours = oncomingCarAlong(a, rider);
        const theirs = oncomingCarAlong(b, rider);
        if (Math.abs(theirs - rider) > MOVING_CAR_DRAW_METRES) continue;
        if (Math.abs(ours - theirs) - 2 * PARKED_CAR_BOX.halfLength < MOVING_CAR_CLEAR_METRES) {
          return true;
        }
      }
      return false;
    };
    const pairs = (cars: readonly OncomingCar[]): number => {
      let count = 0;
      cars.forEach((car, at) => {
        for (const other of cars.slice(at + 1, at + 6)) if (meets(car, other)) count += 1;
      });
      return count;
    };
    const raw: OncomingCar[] = [];
    const kept: OncomingCar[] = [];
    for (let cell = grid.first; cell <= grid.last; cell += 1) {
      const car = oncomingCarOf(profile, seed, setting, cell);
      if (car !== undefined) raw.push(car);
      const keptCar = oncomingCarKept(profile, seed, setting, NO_TOWN, HOME, cell);
      if (keptCar !== undefined) kept.push(keptCar);
    }
    expect(pairs(kept)).toBe(0);
    // Non-vacuity: the raw draws do meet, and the rule is what parts them.
    expect(pairs(raw)).toBeGreaterThan(0);
  });
});

describe('the same ride gives the same traffic — #3283', () => {
  /** Every oncoming car in reach at each of `riders`, as plain numbers. */
  const traffic = (riders: readonly number[]): readonly string[] => {
    // Built from nothing each call: the same numbers, new objects.
    const profile = northRoute(8_000, () => 10);
    const origin = corridorOrigin(profile);
    const setting: TrafficSettingAt = () => 'major';
    const seed = scatterSeed(profile);
    return riders.map((rider) =>
      JSON.stringify(
        oncomingCarsInReach(profile, origin, seed, setting, NO_TOWN, HOME, rider).map((each) => [
          each.along,
          each.travelled,
          each.car.key,
        ]),
      ),
    );
  };

  it('places the same cars for the same rider, whatever came before', () => {
    const riders = Array.from({ length: 400 }, (_, at) => 200 + at * 17.5);
    const forward = traffic(riders);
    // Asked again, backwards, and in a shuffled order: a replay at any frame rate.
    const backward = [...traffic([...riders].reverse())].reverse();
    const order = riders.map((_, at) => (at * 7919) % riders.length);
    const shuffled = traffic(order.map((at) => riders[at] as number));
    const unshuffled = riders.map((_, at) => shuffled[order.indexOf(at)] as string);
    expect(backward).toEqual(forward);
    expect(unshuffled).toEqual(forward);
    // Non-vacuity: there is traffic to compare.
    expect(forward.filter((each) => each !== '[]').length).toBeGreaterThan(50);
  });
});

/** A straight road with cross streets square over it every 200 m, from 400 m. */
function crossroads(length = 5_000): {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly junctions: readonly Junction[];
} {
  const profile = northRoute(length, () => 10);
  const origin = corridorOrigin(profile);
  const streets: StreetFeature[] = [];
  for (let at = 400; at <= length - 400; at += 200) {
    streets.push(
      street(
        'minor_road',
        'residential',
        ringBeside(profile, origin, [
          [at, -150],
          [at, 0],
          [at, 150],
        ]),
      ),
    );
  }
  const junctions = mappedJunctions(
    {
      routeId: 'moving-cars-crossroads',
      origin,
      covered: () => true,
      coveredBoxes: [],
      landUse: [],
      buildings: [],
      paths: [],
      streets,
    },
    profile,
    origin,
    scatterSeed(profile),
  );
  return { profile, origin, junctions };
}

describe('a crossing car — #3283', () => {
  const { profile, origin, junctions } = crossroads();
  const seed = scatterSeed(profile);
  const road = { profile, origin };
  const setting: TrafficSettingAt = () => 'major';

  /** How near the ridden road's middle any part of a box comes, metres. */
  const toRoad = (pose: Parameters<typeof movingCarOutline>[0]): number =>
    Math.min(
      ...movingCarOutline(pose).map(([x, z]) => distanceToDrawnRoad(profile, origin, x, z, 50)),
    );

  // At steady speeds and at one that swings between a crawl and the most,
  // ticking at 30 Hz: the rider's places a ride of each would draw. The slowest
  // is most of the ticks, so it is ridden in halves, for time (#5173).
  const swinging = (t: number): number => (CROSSING_RIDER_SPEED_MAX / 2) * (1 + Math.sin(t / 3));
  const rides = (
    [
      ['2 m/s, the first half', () => 2, 200, 2_450],
      ['2 m/s, the second half', () => 2, 2_450, 4_700],
      ['9 m/s', () => 9, 200, 4_700],
      ['the most', () => CROSSING_RIDER_SPEED_MAX, 200, 4_700],
      ['a speed that swings', swinging, 200, 4_700],
    ] as const satisfies readonly (readonly [string, (t: number) => number, number, number])[]
  ).map(([name, speed, from, to]) => {
    const ridden = () => {
      const violations: string[] = [];
      let onTheRoad = 0;
      const crossed = new Set<number>();
      let rider: number = from;
      for (let t = 0; rider < to; t += 1 / 30) {
        rider += Math.min(CROSSING_RIDER_SPEED_MAX, speed(t)) / 30;
        for (const each of crossingCarsInReach(road, seed, setting, NO_TOWN, junctions, rider)) {
          const short = each.junction - rider;
          const off = toRoad(each);
          if (off < ROAD_WIDTH_METRES / 2) {
            onTheRoad += 1;
            crossed.add(each.junction);
          }
          if (
            short <= JUNCTION_CLEAR_METRES &&
            short >= -10 &&
            off < ROAD_WIDTH_METRES / 2 + MOVING_CAR_CLEAR_METRES - 1e-6
          ) {
            violations.push(
              `${String(each.junction)} m: ${off.toFixed(2)} m off the road, rider ${short.toFixed(1)} m short`,
            );
          }
        }
      }
      return { violations, onTheRoad, crossed };
    };
    let once: ReturnType<typeof ridden> | undefined;
    return [name, () => (once ??= ridden())] as const;
  });

  it.each(rides)(
    'is clear of its junction before the rider reaches it, at any speed up to the stated maximum: %s',
    (_name, ride) => {
      expect(junctions.length).toBeGreaterThan(15);
      expect(ride().violations.slice(0, 5)).toEqual([]);
    },
  );

  it('and cars did cross the road ahead of the rider in those, at several junctions', () => {
    const all = rides.map(([, ride]) => ride());
    expect(all.reduce((sum, { onTheRoad }) => sum + onTheRoad, 0)).toBeGreaterThan(100);
    expect(new Set(all.flatMap(({ crossed }) => [...crossed])).size).toBeGreaterThanOrEqual(3);
  });

  it('is drawn within reach of the rider, appearing far up its street and gone as the rider passes', () => {
    const seen = new Map<number, number[]>();
    for (let rider = 200; rider < 4_700; rider += 1) {
      for (const each of crossingCarsInReach(road, seed, setting, NO_TOWN, junctions, rider)) {
        expect(each.distance).toBeLessThanOrEqual(MOVING_CAR_DRAW_METRES);
        const at = seen.get(each.junction) ?? [];
        at.push(each.junction - rider);
        seen.set(each.junction, at);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
    for (const shorts of seen.values()) {
      // First seen a long way up the road, last seen with the rider at the junction or past it.
      expect(Math.max(...shorts)).toBeGreaterThan(100);
      expect(Math.min(...shorts)).toBeLessThan(5);
    }
  });
});

describe('a crossing car and the cyclists — #3283', () => {
  it('is never at its junction while a cyclist of any kind is, where a raw draw would be', () => {
    const { profile, origin, junctions } = crossroads(40_000);
    const seed = scatterSeed(profile);
    const road = { profile, origin };
    const setting: TrafficSettingAt = () => 'major';
    // Every road a town's: the cyclists at their busiest.
    const town = (): boolean => true;
    const grid = sceneryGrid(profile, CYCLIST_CELL_METRES);
    const cyclists: Encounter[] = [];
    for (let cell = grid.first; cell <= grid.last; cell += 1) {
      const each = encounterOf(profile, seed, town, cell);
      if (each !== undefined) cyclists.push(each);
    }
    /** How many of the rider's places, while `car`'s box is on the carriageway, a cyclist is at its junction. */
    const meetings = (car: CrossingCar): number => {
      let count = 0;
      const riderAt = (s: number): number =>
        car.along - JUNCTION_CLEAR_METRES + (s - car.clear) / car.pace;
      for (let rider = riderAt(car.enter); rider <= riderAt(car.clear); rider += 0.25) {
        for (const cyclist of cyclists) {
          const at = cyclistAlong(cyclist, rider);
          if (Math.abs(at - rider) > CYCLIST_DRAW_METRES) continue;
          const reach = MOVING_CAR_CLEAR_METRES + BICYCLE_LENGTH_METRES / 2;
          if (at > car.along + car.before - reach && at < car.along + car.after + reach) count += 1;
        }
      }
      return count;
    };
    let kept = 0;
    let broken = 0;
    let wouldHave = 0;
    junctions.forEach((junction, index) => {
      const raw = crossingCarOf(junction, seed, setting, road);
      if (raw !== undefined) wouldHave += meetings(raw);
      const car = crossingCarKept(road, seed, setting, town, junctions, index);
      if (car === undefined) return;
      kept += 1;
      broken += meetings(car);
    });
    expect(broken).toBe(0);
    // Non-vacuity: cars do cross, and some raw draws would have met a cyclist there.
    expect(kept).toBeGreaterThan(20);
    expect(wouldHave).toBeGreaterThan(0);
  });
});

describe('a crossing car placed by whoever leads — #4363', () => {
  const { profile, origin, junctions } = crossroads();
  const seed = scatterSeed(profile);
  const road = { profile, origin };
  const setting: TrafficSettingAt = () => 'major';
  const toRoad = (pose: Parameters<typeof movingCarOutline>[0]): number =>
    Math.min(
      ...movingCarOutline(pose).map(([x, z]) => distanceToDrawnRoad(profile, origin, x, z, 50)),
    );

  it('is clear of its junction before the LEAD reaches it, the rider anywhere behind or stopped', () => {
    const violations: string[] = [];
    let onTheRoad = 0;
    const crossed = new Set<number>();
    // The lead at a steady 9 m/s at 30 Hz; the rider a swinging gap behind,
    // and then stopped while the lead rides on 150 m.
    const rides: readonly ((t: number) => { rider: number; lead: number })[] = [
      (t) => ({ lead: 200 + 9 * t, rider: 200 + 9 * t - 60 * (1 + Math.sin(t / 4)) }),
      (t) => ({ lead: 1_403 + Math.min(150, 9 * t), rider: 1_400 }),
      (t) => ({ lead: 2_203 + Math.min(150, 9 * t), rider: 2_200 }),
    ];
    for (const ride of rides) {
      for (let t = 0; t < 500 && ride(t).lead < 4_700; t += 1 / 30) {
        const { rider, lead } = ride(t);
        for (const each of crossingCarsInReach(
          road,
          seed,
          setting,
          NO_TOWN,
          junctions,
          rider,
          lead,
        )) {
          const short = each.junction - lead;
          const off = toRoad(each);
          if (off < ROAD_WIDTH_METRES / 2) {
            onTheRoad += 1;
            crossed.add(each.junction);
          }
          if (
            short <= JUNCTION_CLEAR_METRES &&
            short >= -10 &&
            off < ROAD_WIDTH_METRES / 2 + MOVING_CAR_CLEAR_METRES - 1e-6
          ) {
            violations.push(
              `${String(each.junction)} m: ${off.toFixed(2)} m off the road, the lead ${short.toFixed(1)} m short`,
            );
          }
        }
      }
    }
    expect(violations.slice(0, 5)).toEqual([]);
    // Non-vacuity: cars did cross the road ahead of the lead, at several junctions.
    expect(onTheRoad).toBeGreaterThan(100);
    expect(crossed.size).toBeGreaterThanOrEqual(3);
  });

  it('is placed by the rider where nobody else rides, as before', () => {
    for (let rider = 300; rider < 4_500; rider += 7) {
      expect(crossingCarsInReach(road, seed, setting, NO_TOWN, junctions, rider)).toEqual(
        crossingCarsInReach(road, seed, setting, NO_TOWN, junctions, rider, undefined),
      );
    }
  });

  it('shared, is never at its junction while a cyclist may be, however far behind the lead the rider is', () => {
    const big = crossroads(40_000);
    const bigRoad = { profile: big.profile, origin: big.origin };
    const bigSeed = scatterSeed(big.profile);
    const town = (): boolean => true;
    const grid = sceneryGrid(big.profile, CYCLIST_CELL_METRES);
    const cyclists: Encounter[] = [];
    for (let cell = grid.first; cell <= grid.last; cell += 1) {
      const each = encounterOf(big.profile, bigSeed, town, cell);
      if (each !== undefined) cyclists.push(each);
    }
    /** How many of the rider's places, up to the end of the lead's crossing, a drawn cyclist is at the junction. */
    const meetings = (car: CrossingCar): number => {
      let count = 0;
      const until = car.along - JUNCTION_CLEAR_METRES;
      for (let rider = until - 1_000; rider <= until; rider += 0.5) {
        for (const cyclist of cyclists) {
          const at = cyclistAlong(cyclist, rider);
          if (Math.abs(at - rider) > CYCLIST_DRAW_METRES) continue;
          const reach = MOVING_CAR_CLEAR_METRES + BICYCLE_LENGTH_METRES / 2;
          if (at > car.along + car.before - reach && at < car.along + car.after + reach) count += 1;
        }
      }
      return count;
    };
    let kept = 0;
    let broken = 0;
    let soloWouldHave = 0;
    big.junctions.forEach((_, index) => {
      const solo = crossingCarKept(bigRoad, bigSeed, setting, town, big.junctions, index);
      if (solo !== undefined) soloWouldHave += meetings(solo);
      const car = crossingCarKept(bigRoad, bigSeed, setting, town, big.junctions, index, true);
      if (car === undefined) return;
      kept += 1;
      broken += meetings(car);
    });
    expect(broken).toBe(0);
    // Non-vacuity: cars still cross, and some kept for a rider alone would have met a cyclist.
    expect(kept).toBeGreaterThan(5);
    expect(soloWouldHave).toBeGreaterThan(0);
  });
});

describe('an oncoming car yet to pass another rider — #4363', () => {
  const car: OncomingCar = { meeting: 1_000, pace: 1.5, key: 1 };

  it('will meet one in its lane ahead of it, and not one on their own side or already passed', () => {
    const pulledOff = { along: 1_010, lateral: -1.75 };
    expect(oncomingCarWillMeet(car, 900, pulledOff)).toBe(true);
    expect(oncomingCarWillMeet(car, 900, { ...pulledOff, lateral: 0 })).toBe(false);
    expect(oncomingCarWillMeet(car, 900, { ...pulledOff, lateral: 1.75 })).toBe(false);
    // They meet with the rider at `1000 − 10 / 2.5 = 996`, and are level a little either side of it.
    expect(oncomingCarWillMeet(car, 997, { along: 1_007, lateral: -1.75 })).toBe(true);
    expect(oncomingCarWillMeet(car, 999, { along: 1_009, lateral: -1.75 })).toBe(false);
  });

  it('reads a rider on the line by where it will be drawn when they meet', () => {
    // Drawn over the centre over 1020 to 1030 m, and at home elsewhere.
    const drawnAt = (along: number): number => (along > 1_020 && along < 1_030 ? -2 : 1.75);
    // 40 m ahead of the rider at 900, on their own side now: they meet the car
    // at `1000 + 40 · 1.5 / 2.5 = 1024`, where they are drawn over.
    const pacer = { along: 940, lateral: 1.75 };
    expect(oncomingCarWillMeet(car, 900, pacer, drawnAt)).toBe(true);
    // 10 m ahead, they meet it at 1006, at home.
    expect(oncomingCarWillMeet(car, 900, { along: 910, lateral: 1.75 }, drawnAt)).toBe(false);
    // Already past it.
    expect(oncomingCarWillMeet(car, 1_000, { along: 1_040, lateral: 1.75 }, drawnAt)).toBe(false);
    // Where they are drawn then, not where they are now.
    expect(oncomingCarWillMeet(car, 900, { ...pacer, lateral: -2 }, () => 1.75)).toBe(false);
  });
});

describe('how long an oncoming car takes to come by — #4374', () => {
  const car: OncomingCar = { meeting: 1_000, pace: 1.5, key: 1 };

  it('is over once the car is past the rider, one who eases off by a tenth too, and not seconds after', () => {
    for (const speed of [3, 8, 14]) {
      const seconds = secondsToPassOncoming(car, 940, speed);
      const clear = PARKED_CAR_BOX.halfLength + BICYCLE_LENGTH_METRES / 2;
      const gapAfter = (share: number): number => {
        const rider = 940 + share * speed * seconds;
        return rider - oncomingCarAlong(car, rider);
      };
      expect(gapAfter(0.9), String(speed)).toBeGreaterThan(clear);
      expect(gapAfter(0.8), String(speed)).toBeLessThan(0);
    }
  });

  it('is for ever for a rider who stands, and nothing once it has passed', () => {
    expect(secondsToPassOncoming(car, 940, 0)).toBe(Infinity);
    expect(secondsToPassOncoming(car, 1_010, 8)).toBe(0);
  });
});

describe('a moving car touching a bicycle — #4363', () => {
  const car: MovingCar = {
    kind: 'oncoming',
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
    pitch: 0,
    look: 1,
    travelled: 0,
    speed: 8,
    curvature: 0,
  };
  const beside = (
    x: number,
    z = 0,
  ): { x: number; z: number; headingX: number; headingZ: number } => ({
    x,
    z,
    headingX: 0,
    headingZ: 1,
  });

  it('touches a bicycle within the stated gap of its box, across the bars or tyre to tyre', () => {
    const side = PARKED_CAR_BOX.halfWidth + RIDER_HALF_WIDTH_METRES;
    expect(movingCarTouches(car, beside(side + MOVING_CAR_TOUCH_METRES - 0.01))).toBe(true);
    expect(movingCarTouches(car, beside(side + MOVING_CAR_TOUCH_METRES + 0.01))).toBe(false);
    const end = PARKED_CAR_BOX.halfLength + BICYCLE_LENGTH_METRES / 2;
    expect(movingCarTouches(car, beside(0, end + MOVING_CAR_TOUCH_METRES - 0.01))).toBe(true);
    expect(movingCarTouches(car, beside(0, end + MOVING_CAR_TOUCH_METRES + 0.01))).toBe(false);
    expect(movingCarTouches(car, beside(0))).toBe(true);
    expect(movingCarTouches(car, beside(30))).toBe(false);
  });
});

describe('a moving car beside a parked one — #3283', () => {
  const car = (x: number, kind: MovingCar['kind'] = 'crossing'): MovingCar => ({
    kind,
    x,
    y: 0,
    z: 0,
    heading: 0,
    pitch: 0,
    look: 1,
    travelled: 0,
    speed: 0,
    curvature: 0,
  });
  // A parked car side by side with it, nose the same way: their sides `x − 2` apart.
  const parked = [{ x: 0, z: 0, heading: 0 }];

  it('drops one whose box comes within the gap of a parked car’s, and keeps the rest as they were', () => {
    const near = car(2 + MOVING_CAR_CLEAR_METRES - 0.05);
    const clear = car(2 + MOVING_CAR_CLEAR_METRES + 0.05);
    expect(movingCarsClearOf([near, clear], parked)).toEqual([clear]);
    // Where none is near, the very list it was handed: a frame allocates nothing.
    const kept = [clear];
    expect(movingCarsClearOf(kept, parked)).toBe(kept);
    expect(movingCarsClearOf(kept, [])).toBe(kept);
  });
});

describe('moving cars are scenery only — #3283', () => {
  it('has no static import chain to a trainer module', () => {
    expect(seamViolations([MOVING_CARS_MODULE], forbiddenInTheTree())).toEqual([]);
    // The control: a planted import of the gradient writer is caught.
    const planted = plantedOver({
      [MOVING_CARS_MODULE]:
        "import { createGradientSession } from './gradient';\nvoid createGradientSession;\n",
    });
    expect(seamViolations([MOVING_CARS_MODULE], forbiddenInTheTree(), planted)).not.toEqual([]);
  });

  it('is read by the frame and the drawing alone: no draft, race, announcer or trainer code imports it', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const importers: string[] = [];
    const walk = (directory: string, prefix: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(path, `${prefix}${entry.name}/`);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          if (/from '[./]*moving-cars'/.test(readFileSync(path, 'utf8'))) {
            importers.push(`${prefix}${entry.name}`);
          }
        }
      }
    };
    walk(src, '');
    // `port.ts` names only the frame's type, from `moving-car-frame.ts`, which imports nothing.
    // #4553: and a Delivery round's traffic, which drops some of them and decides nothing.
    expect(importers.sort()).toEqual([
      // #4554: where the camera's eye stands beside one, a drawing.
      'game/delivery/camera-clear.ts',
      'game/delivery/traffic.ts',
      'game/scene.ts',
      'game/three-renderer.ts',
    ]);
  });
});
