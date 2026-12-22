// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { CAMERA_BEHIND_METRES, NEAR_PLANE_METRES } from '../camera';
import {
  MOVING_CAR_LANE_METRES,
  ONCOMING_CAR_PACE,
  oncomingCarAlong,
  type OncomingInReach,
} from '../moving-cars';
import { PARKED_CAR_BOX } from '../parked-cars';

import {
  CAMERA_BEHIND_RIDER_METRES,
  CAMERA_CAR_CLEARANCE_METRES,
  CAMERA_CAR_EASE_METRES,
  CAMERA_NEAR_PLANE_METRES,
  eyeLateralBesideParkedCars,
} from './camera-clear';
import { LANE_OFFSETS_METRES } from './steer';
import {
  carPullingOut,
  OBSTACLE_KINDS,
  obstacleAlong,
  parkedCarStands,
  startObstacles,
  type LaneObstacle,
  type Obstacle,
} from './obstacles';
import { DELIVERY_TICK_SECONDS } from './throw';

const CAR = OBSTACLE_KINDS['parked-car'];
const AT = 200;
const RIGHT_LANE = LANE_OFFSETS_METRES.at(-1) as number;
const LEFT_LANE = LANE_OFFSETS_METRES[0] as number;

/** The rider's distance along the route, every 5 cm from 20 m before the car to 20 m past it. */
const SWEEP: readonly number[] = Array.from({ length: 801 }, (_, index) => AT - 20 + index * 0.05);

/** The eye is level with the car, or near enough that its near plane reaches it. */
function eyeBeside(riderAlong: number): boolean {
  const eye = riderAlong - CAMERA_BEHIND_RIDER_METRES;
  return eye + CAMERA_NEAR_PLANE_METRES >= AT - CAR.halfLength && eye <= AT + CAR.halfLength;
}

describe('the chase camera’s eye beside a parked car — #2396', () => {
  it('restates the camera’s distance behind and its near plane, which camera.ts owns', () => {
    expect(CAMERA_BEHIND_RIDER_METRES).toBe(CAMERA_BEHIND_METRES);
    expect(CAMERA_NEAR_PLANE_METRES).toBe(NEAR_PLANE_METRES);
  });

  it('stands behind the rider with no parked car, and with a bin, a trolley or a cone in their lane', () => {
    const small: Obstacle[] = (['bin', 'trolley', 'cone'] as const).map((kind, index) => ({
      kind,
      along: AT + index,
      stands: RIGHT_LANE,
    }));
    for (const along of SWEEP) {
      expect(eyeLateralBesideParkedCars([], along, RIGHT_LANE)).toBe(RIGHT_LANE);
      expect(eyeLateralBesideParkedCars(small, along, RIGHT_LANE)).toBe(RIGHT_LANE);
    }
  });

  for (const side of ['right', 'left'] as const) {
    it(`keeps the eye ${String(CAMERA_CAR_CLEARANCE_METRES)} m off a car at the ${side}-hand kerb all the while it is beside it, a rider in the car’s lane`, () => {
      const stands = parkedCarStands(side);
      const car: Obstacle[] = [{ kind: 'parked-car', along: AT, stands }];
      const lane = side === 'right' ? RIGHT_LANE : LEFT_LANE;
      let beside = 0;
      for (const along of SWEEP) {
        const eye = eyeLateralBesideParkedCars(car, along, lane);
        if (!eyeBeside(along)) continue;
        beside += 1;
        // Its road side, and the eye at least the clearance inside it.
        expect(Math.abs(stands - eye) - CAR.halfWidth).toBeGreaterThanOrEqual(
          CAMERA_CAR_CLEARANCE_METRES - 1e-9,
        );
      }
      expect(beside).toBeGreaterThan(50);
    });
  }

  it('leaves the eye behind the rider before and after the car, and a rider a lane away from it', () => {
    const car: Obstacle[] = [{ kind: 'parked-car', along: AT, stands: parkedCarStands('right') }];
    const reach = CAR.halfLength + CAMERA_NEAR_PLANE_METRES + CAMERA_CAR_EASE_METRES;
    for (const along of SWEEP) {
      const eye = along - CAMERA_BEHIND_RIDER_METRES;
      if (eye < AT - reach || eye > AT + CAR.halfLength + CAMERA_CAR_EASE_METRES) {
        expect(eyeLateralBesideParkedCars(car, along, RIGHT_LANE)).toBe(RIGHT_LANE);
      }
      // The middle of the road is already the clearance off a kerb car.
      expect(eyeLateralBesideParkedCars(car, along, 0)).toBe(0);
    }
  });

  it('never jumps: from one 5 cm step of the ride to the next the eye moves under 7 cm across', () => {
    const car: Obstacle[] = [{ kind: 'parked-car', along: AT, stands: parkedCarStands('right') }];
    let last = eyeLateralBesideParkedCars(car, SWEEP[0] as number, RIGHT_LANE);
    let most = 0;
    for (const along of SWEEP) {
      const eye = eyeLateralBesideParkedCars(car, along, RIGHT_LANE);
      most = Math.max(most, Math.abs(eye - last));
      last = eye;
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(0.07);
  });

  it('holds the eye off a car pulling out as it does off a parked car, once it is out (#2364)', () => {
    const to = parkedCarStands('right');
    const pulling: Obstacle[] = [
      { kind: 'car-pulling-out', along: AT, from: 'right', startAfter: 0, to, rides: 0 },
    ];
    const set = startObstacles(pulling);
    // Long since set going: it has come out all the way to `to`.
    const out = { ...set, tick: 2000, startedAt: [0] };
    const parked: Obstacle[] = [{ kind: 'parked-car', along: AT, stands: to }];
    let beside = 0;
    for (const along of SWEEP) {
      const eye = eyeLateralBesideParkedCars(pulling, along, RIGHT_LANE, out);
      expect(eye).toBeCloseTo(eyeLateralBesideParkedCars(parked, along, RIGHT_LANE), 9);
      if (!eyeBeside(along)) continue;
      beside += 1;
      expect(Math.abs(to - eye) - CAR.halfWidth).toBeGreaterThanOrEqual(
        CAMERA_CAR_CLEARANCE_METRES - 1e-9,
      );
    }
    expect(beside).toBeGreaterThan(50);
    // While it drives out it is short of its place and turned: the eye is held
    // off the turned car THERE, its road-side corner and its reach along.
    const driving = { ...set, tick: Math.round(2.4 / DELIVERY_TICK_SECONDS), startedAt: [0] };
    const seconds = driving.tick * DELIVERY_TICK_SECONDS;
    const car = carPullingOut(pulling[0] as LaneObstacle, seconds);
    expect(AT - car.along).toBeGreaterThan(1);
    expect(car.heading).toBeLessThan(-0.1);
    // Its four corners, worked here from its middle and heading.
    const corners = [-1, 1].flatMap((forward) =>
      [-1, 1].map((side) => [
        car.along +
          forward * CAR.halfLength * Math.cos(car.heading) -
          side * CAR.halfWidth * Math.sin(car.heading),
        car.across +
          forward * CAR.halfLength * Math.sin(car.heading) +
          side * CAR.halfWidth * Math.cos(car.heading),
      ]),
    );
    const back = Math.min(...corners.map(([along]) => along as number));
    const front = Math.max(...corners.map(([along]) => along as number));
    const limit =
      Math.min(...corners.map(([, across]) => across as number)) - CAMERA_CAR_CLEARANCE_METRES;
    // Nearer the centre than the car's straight road side would hold it.
    expect(limit).toBeLessThan(car.across - CAR.halfWidth - CAMERA_CAR_CLEARANCE_METRES - 0.1);
    let held = 0;
    for (const along of SWEEP) {
      const eye = eyeLateralBesideParkedCars(pulling, along, RIGHT_LANE, driving);
      const eyeAlong = along - CAMERA_BEHIND_RIDER_METRES;
      if (eyeAlong + CAMERA_NEAR_PLANE_METRES < back || eyeAlong > front) continue;
      held += 1;
      expect(eye).toBeCloseTo(Math.min(RIGHT_LANE, limit), 9);
    }
    expect(held).toBeGreaterThan(50);
    // Still where it has driven to, not where it will stop.
    expect(obstacleAlong(pulling[0] as Obstacle, seconds)).toBe(car.along);
    // Not yet set going: it is drawn nowhere, so the eye is the rider's own.
    for (const along of SWEEP) {
      expect(eyeLateralBesideParkedCars(pulling, along, RIGHT_LANE, set)).toBe(RIGHT_LANE);
    }
  });
});

describe('the chase camera’s eye beside a moving car — #4554, ADR 0114 D-2.5', () => {
  /** An oncoming car level with the rider at {@link AT}, where it is for a rider at `along`. */
  const carFor = (pace: number, along: number): OncomingInReach[] => {
    const car = { meeting: AT, pace, key: 1 };
    return [{ car, along: oncomingCarAlong(car, along), travelled: 0, curvature: 0 }];
  };

  for (const pace of ONCOMING_CAR_PACE) {
    it(`holds the eye ${String(CAMERA_CAR_CLEARANCE_METRES)} m inside a car it is alongside, coming at ${String(pace)} of the rider’s speed, in every lane`, () => {
      let beside = 0;
      let unruled = Infinity;
      for (const along of SWEEP) {
        const [car] = carFor(pace, along) as [OncomingInReach];
        const eyeAlong = along - CAMERA_BEHIND_RIDER_METRES;
        if (eyeAlong + CAMERA_NEAR_PLANE_METRES < car.along - PARKED_CAR_BOX.halfLength) continue;
        if (eyeAlong > car.along + PARKED_CAR_BOX.halfLength) continue;
        beside += 1;
        for (const lane of LANE_OFFSETS_METRES) {
          const roadSide = -MOVING_CAR_LANE_METRES + PARKED_CAR_BOX.halfWidth;
          const eye = eyeLateralBesideParkedCars([], along, lane, undefined, [car]);
          expect(eye - roadSide).toBeGreaterThanOrEqual(CAMERA_CAR_CLEARANCE_METRES - 1e-9);
          // Moved only as far as it must be: a rider clear of it keeps their eye behind them.
          if (lane - roadSide >= CAMERA_CAR_CLEARANCE_METRES) expect(eye).toBe(lane);
          unruled = Math.min(unruled, eyeLateralBesideParkedCars([], along, lane) - roadSide);
        }
      }
      expect(beside).toBeGreaterThan(20);
      // The control: without the car handed in, the left lane's eye is inside its box.
      expect(unruled).toBeLessThan(0);
    });
  }

  it('leaves the eye behind the rider before and after the car, and never jumps between', () => {
    for (const along of [AT - 20, AT + 20]) {
      expect(eyeLateralBesideParkedCars([], along, LEFT_LANE, undefined, carFor(1.8, along))).toBe(
        LEFT_LANE,
      );
    }
    let last = LEFT_LANE;
    let most = 0;
    for (const along of SWEEP) {
      const eye = eyeLateralBesideParkedCars([], along, LEFT_LANE, undefined, carFor(1.8, along));
      most = Math.max(most, Math.abs(eye - last));
      last = eye;
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(0.07);
  });
});
