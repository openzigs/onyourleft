// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How high a parked car stands from one plan to the next — #4720, read back
 * off `sceneFrame`, the path the renderer takes the cars by, over a ride on
 * ground that is not level.
 *
 * A plan stands each car on the ground THE FRAME DRAWS (`nearby-streets.ts`
 * §`drawnStreetGround`, #4349), and that ground begins 60 m behind the rider,
 * while the cars are planned as far as 110 m behind
 * (`parked-cars.ts` §`PARKED_CAR_FAR_METRES` about a place
 * §`PARKED_CAR_AHEAD_METRES` ahead). A car the ground's near end has passed
 * has no ground drawn under it, and was stood at the height of the ground's
 * nearest EDGE, level: the first row, which moves on with the rider. So every
 * plan stood it one cell's climb higher or lower than the plan before, 0.64 m
 * on a 4 % climb and 1.28 m on 8 %. Since #4720 such a car keeps the height
 * and the pitch it had (`parked-cars.ts` §`parkedCarsStoodAsBefore`).
 *
 * The fixture is `footprint-fixtures-testing.ts` §`neighbourhoodFixture`'s
 * street grid, on a road `route-fixtures-testing.ts` §`northRoute` writes as
 * arithmetic. No real place.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import { footprintPlans } from './footprint-buildings';
import { neighbourhoodFixture } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { groundHeightReader } from './landform';
import { mappedBuildingsOf } from './mapped-buildings';
import { NEARBY_STREET_LIFT_METRES, nearbyStreetLift } from './nearby-streets';
import type { ParkedCar } from './parked-cars';
import { distanceToDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadPosition } from './terrain';
import { PARKED_CAR_HOLD_METRES, PARKED_CAR_HOLD_PITCH } from './three-renderer';

/** Half the span a car's pitch is read over: `parked-cars.ts` §`PITCH_SPAN_METRES` / 2. */
const AXLE_METRES = 1.3;

/** The grounds ridden: a road's height by its distance along it. */
const GROUNDS = {
  level: (): number => 10,
  'a 4 % climb': (along: number): number => 10 + along * 0.04,
  'an 8 % descent': (along: number): number => 400 - along * 0.08,
  'rolling ground': (along: number): number => 10 + 12 * Math.sin(along / 90) + along * 0.02,
} as const;

type Ground = keyof typeof GROUNDS;

/** One car of one plan, and the frame's ground under its two axles. */
interface Stood {
  readonly car: ParkedCar;
  /** How far ahead of the rider it is along the road, metres: negative behind. */
  readonly ahead: number;
  /** The drawn ground's height under its nose and its tail: `NaN` where the frame draws none. */
  readonly nose: number;
  readonly tail: number;
  /** How far above its ground a street there is lifted (`nearby-streets.ts` §`nearbyStreetLift`). */
  readonly lift: number;
}

/** Whether the frame drew ground under both of a car's axles. */
function onDrawnGround(stood: Stood): boolean {
  return !Number.isNaN(stood.nose) && !Number.isNaN(stood.tail);
}

function placeOf(car: ParkedCar): string {
  return `${String(car.x)},${String(car.z)},${String(car.look)}`;
}

/** A frame of a ride on `ground`, `distance` metres along it. */
function frameOn(ground: Ground, distance: number): ReturnType<typeof sceneFrame> {
  const { town, profile, origin, land, mapped, start } = rideOn(ground);
  return sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    worldCorridor: town.corridor,
    landClass: land,
    mappedBuildings: mapped,
    parkedCars: true,
  });
}

const rides = new Map<Ground, ReturnType<typeof builtRide>>();

function builtRide(ground: Ground): {
  readonly town: ReturnType<typeof neighbourhoodFixture>;
  readonly profile: ReturnType<typeof northRoute>;
  readonly origin: ReturnType<typeof corridorOrigin>;
  readonly land: ReturnType<typeof landClassMask>;
  readonly mapped: ReturnType<typeof mappedBuildingsOf>;
  readonly start: ReturnType<typeof atStartLine>;
} {
  const town = neighbourhoodFixture();
  const profile = northRoute(3_000, GROUNDS[ground]);
  const origin = corridorOrigin(profile);
  const land = landClassMask(town.corridor);
  const mapped = mappedBuildingsOf(footprintPlans(town.corridor, land, profile, origin).plans);
  return { town, profile, origin, land, mapped, start: atStartLine(profile) };
}

/** The one ride on each ground: the same road object, so its plans follow one another. */
function rideOn(ground: Ground): ReturnType<typeof builtRide> {
  let ride = rides.get(ground);
  if (ride === undefined) {
    ride = builtRide(ground);
    rides.set(ground, ride);
  }
  return ride;
}

const plansOf = new Map<Ground, readonly (readonly Stood[])[]>();

/**
 * Every plan of 240 m of a ride on `ground`, a frame every 4 m: a new plan
 * every 16 m (`parked-cars.ts` §`PARKED_CAR_CELL_METRES`). The ground under
 * each car is read in the frame that planned it, because a frame's mesh is lent.
 */
function plansOn(ground: Ground): readonly (readonly Stood[])[] {
  const known = plansOf.get(ground);
  if (known !== undefined) return known;
  const { profile, origin } = rideOn(ground);
  const plans: (readonly Stood[])[] = [];
  let last: readonly ParkedCar[] | undefined;
  let lastPlaces = '';
  for (let distance = 1_000; distance < 1_240; distance += 4) {
    const frame = frameOn(ground, distance);
    const cars = frame.parkedCars?.cars;
    if (cars === undefined || cars === last) continue;
    last = cars;
    // A car's level changing hands on a new list of the same plan: not another plan.
    const places = cars
      .map((car) => `${placeOf(car)},${String(car.y)},${String(car.pitch)}`)
      .join();
    if (places === lastPlaces) continue;
    lastPlaces = places;
    const drawn = groundHeightReader(frame.terrain.mesh);
    const rider = drawnRoadPosition(profile, origin, distance);
    plans.push(
      cars.map((car) => {
        const ux = Math.sin(car.heading);
        const uz = Math.cos(car.heading);
        return {
          car,
          ahead: car.z - rider.z,
          nose: drawn(car.x + ux * AXLE_METRES, car.z + uz * AXLE_METRES),
          tail: drawn(car.x - ux * AXLE_METRES, car.z - uz * AXLE_METRES),
          lift: nearbyStreetLift(distanceToDrawnRoad(profile, origin, car.x, car.z, 512)),
        };
      }),
    );
  }
  plansOf.set(ground, plans);
  return plans;
}

/** Each car a plan names again, with how the plan before stood it. */
function namedAgain(
  plans: readonly (readonly Stood[])[],
): readonly { readonly was: Stood; readonly now: Stood }[] {
  const pairs: { was: Stood; now: Stood }[] = [];
  for (let plan = 1; plan < plans.length; plan += 1) {
    const before = new Map(
      (plans[plan - 1] as readonly Stood[]).map((each) => [placeOf(each.car), each]),
    );
    for (const now of plans[plan] as readonly Stood[]) {
      const was = before.get(placeOf(now.car));
      if (was !== undefined) pairs.push({ was, now });
    }
  }
  return pairs;
}

/** Whether a car named again is past the belt's hold of how it stood (`three-renderer.ts`, #4718). */
function pastTheHold({ was, now }: { readonly was: Stood; readonly now: Stood }): boolean {
  return (
    Math.abs(now.car.y - was.car.y) > PARKED_CAR_HOLD_METRES ||
    Math.abs(now.car.pitch - was.car.pitch) > PARKED_CAR_HOLD_PITCH
  );
}

describe('a parked car a later plan names again — #4720', () => {
  it.each(['level', 'a 4 % climb', 'an 8 % descent'] as const)(
    'keeps its height and its pitch within the belt’s hold on %s, the cars the ground’s near end has passed too',
    (ground) => {
      const pairs = namedAgain(plansOn(ground));
      // The fixture: a street of cars in every plan, and some of them behind the drawn ground.
      expect(pairs.length).toBeGreaterThan(300);
      const behind = pairs.filter(({ now }) => !onDrawnGround(now));
      // The cars the near end passed between two plans: those were the ones that jumped.
      expect(behind.filter(({ was }) => onDrawnGround(was)).length).toBeGreaterThan(10);
      const moved = pairs.filter(pastTheHold).map(({ was, now }) => ({
        ahead: now.ahead,
        y: [was.car.y, now.car.y],
        pitch: [was.car.pitch, now.car.pitch],
      }));
      expect(moved).toEqual([]);
    },
  );

  it('keeps them on rolling ground too, but where the ground’s own rows change under a car far ahead, which it follows', () => {
    const pairs = namedAgain(plansOn('rolling ground'));
    expect(pairs.length).toBeGreaterThan(300);
    expect(pairs.filter(({ now }) => !onDrawnGround(now)).length).toBeGreaterThan(10);
    const moved = pairs.filter(pastTheHold);
    for (const { was, now } of moved) {
      const about = `a car ${now.ahead.toFixed(1)} m ahead`;
      // Never a car with no ground drawn under it: that one keeps how it stood.
      expect(onDrawnGround(now), about).toBe(true);
      expect(onDrawnGround(was), about).toBe(true);
      // Only where the ground's rows go from 10 m apart to 2 m apart, 160 m
      // ahead of the rider: the drawn ground itself moves under the car there.
      expect(now.ahead, about).toBeGreaterThan(140);
      // …by less than a street is lifted over its ground: 2.2 cm at most on this ride.
      expect(Math.abs(now.car.y - was.car.y), about).toBeLessThan(NEARBY_STREET_LIFT_METRES);
    }
    // A few of them, each once — and some, or the header of `parked-cars.ts` says what is no longer so.
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.length).toBeLessThan(pairs.length * 0.02);
  });

  it.each(Object.keys(GROUNDS) as Ground[])(
    'stands every car that has ground drawn under it on that ground, on %s: none floats over it or sinks into it',
    (ground) => {
      let checked = 0;
      for (const plan of plansOn(ground)) {
        for (const stood of plan) {
          if (!onDrawnGround(stood)) continue;
          expect(stood.car.y).toBeCloseTo((stood.nose + stood.tail) / 2 + stood.lift, 6);
          expect(stood.car.pitch).toBeCloseTo(
            Math.atan2(stood.nose - stood.tail, 2 * AXLE_METRES),
            6,
          );
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(300);
    },
  );

  it.each(['a 4 % climb', 'an 8 % descent', 'rolling ground'] as const)(
    'leaves a car the drawn ground no longer reaches exactly where that ground last stood it, on %s',
    (ground) => {
      const onGround = new Map<string, ParkedCar>();
      let held = 0;
      for (const plan of plansOn(ground)) {
        for (const stood of plan) {
          const place = placeOf(stood.car);
          if (onDrawnGround(stood)) {
            onGround.set(place, stood.car);
            continue;
          }
          const was = onGround.get(place);
          if (was === undefined) continue;
          expect(stood.car.y).toBe(was.y);
          expect(stood.car.pitch).toBe(was.pitch);
          // A slope's car, not a level one's: its pitch is the ground's and not nought.
          if (was.pitch !== 0) held += 1;
        }
      }
      expect(held).toBeGreaterThan(8);
    },
  );

  it('takes nothing from another ride’s plan: the same street on another road stands its cars on that road’s ground', () => {
    // The level road's plan, then the climb's first: the same cars by place and by look.
    const level = frameOn('level', 2_000).parkedCars?.cars ?? [];
    const climb = frameOn('a 4 % climb', 2_000).parkedCars?.cars ?? [];
    const places = new Set(level.map(placeOf));
    expect(climb.filter((car) => places.has(placeOf(car))).length).toBeGreaterThan(20);
    // Behind the ground's near end the climb's cars stand at its edge's height,
    // some 78 m up the climb, and never where the level road's stand.
    expect(climb.filter((car) => car.z < 2_000 - 62).length).toBeGreaterThan(2);
    for (const car of level) expect(car.y).toBeLessThan(30);
    for (const car of climb) expect(car.y).toBeGreaterThan(60);
  });
});
