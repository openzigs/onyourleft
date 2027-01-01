// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The slow car ahead — #4556, ADR 0114 D-10: a car driving the rider's way,
 * slower than they ride and in their own lane, which they steer round. Where
 * it is, when it is said, what touching it costs, what it is drawn as and
 * where it may be placed. The sweeps every moving hazard shares are in
 * `moving-hazards.test.ts`, and the scenery cars' in `traffic.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import {
  deliverySpoken,
  NOTHING_OWED,
  obstacleAheadSentence,
  oweObstacleAhead,
} from '../hud/delivery-announce';
import { MOVING_CAR_CLEAR_METRES, MOVING_CAR_LANE_METRES } from '../moving-cars';
import type { DeliveryObstaclePiece } from '../port';
import type { CorridorPoint } from '../terrain';

import {
  CAMERA_BEHIND_RIDER_METRES,
  CAMERA_CAR_CLEARANCE_METRES,
  CAMERA_CAR_EASE_METRES,
  CAMERA_NEAR_PLANE_METRES,
  eyeLateralBesideParkedCars,
} from './camera-clear';
import { deliverySounds } from './delivery-sounds';
import { deliveryInView, type DeliveryDrawInput } from './in-view';
import {
  AVOIDABLE_FASTEST_METRES_PER_SECOND,
  AVOIDABLE_SLOWEST_METRES_PER_SECOND,
  clearOfParkedCars,
  CRASH_SCORE_DELTA,
  FEWER_OBSTACLES_KEEP_ONE_IN,
  footprintCorners,
  levelObstacleMix,
  MOVING_HAZARD_KINDS,
  MOVING_HAZARD_SIGHT_METRES,
  MOVING_HAZARD_WARNING_SECONDS,
  OBSTACLE_KINDS,
  obstacleAcross,
  obstacleFootprint,
  obstacleReach,
  PARKED_CAR_CLEARANCE_METRES,
  placeObstacles,
  RIDER_AHEAD_METRES,
  RIDER_BEHIND_METRES,
  RIDER_HALF_WIDTH_METRES,
  sinceSetGoing,
  SLOW_CAR_CLEAR_METRES,
  SLOW_CAR_LANE_METRES,
  SLOW_CAR_PACE,
  SLOW_CAR_PULL_OUT_METRES,
  SLOW_CAR_STRETCH_METRES,
  slowCarAt,
  slowCarPassedAfter,
  startObstacles,
  stepObstacles,
  type Obstacle,
  type ObstacleMix,
  type ObstacleState,
  type SlowCarObstacle,
} from './obstacles';
import type { DeliveryRide } from './ride-round';
import { startRound } from './round';
import { LANE_OFFSETS_METRES } from './steer';
import { CARRIAGEWAY_HALF_WIDTH_METRES, DELIVERY_TICK_SECONDS, NO_PARCELS } from './throw';

const CAR = OBSTACLE_KINDS['slow-car'];
const [LEFT, MIDDLE, RIGHT] = LANE_OFFSETS_METRES as readonly [number, number, number];

/** A slow car waiting at 1 000 m, at `pace`. */
const slowCar = (pace: number): SlowCarObstacle => ({
  kind: 'slow-car',
  along: 1_000,
  from: 'right',
  to: SLOW_CAR_LANE_METRES,
  pace,
});
/** Where the rider is as a slow car at 1 000 m is set going. */
const SET_GOING = 1_000 - MOVING_HAZARD_SIGHT_METRES;

const SEEDS = Array.from({ length: 200 }, (_, index) => (index * 2_654_435_761) >>> 0);
const SPAN = { from: 0, to: 3_000 };
/** A level's mix that places `count` moving hazards over {@link SPAN}, and nothing else. */
const allMoving = (count: number): ObstacleMix => ({
  perKilometre: count / 3,
  standingShare: 1,
  fewest: count,
  most: count,
  movingShare: 1,
});
const placedIn = (count: number, seeds = SEEDS): readonly (readonly Obstacle[])[] =>
  seeds.map((seed) => placeObstacles(SPAN, seed, 'normal', true, allMoving(count)));
const isSlow = (obstacle: Obstacle): obstacle is SlowCarObstacle => obstacle.kind === 'slow-car';

/** The paces swept: the two ends, and every one {@link placedIn} seeds. */
const FORCED = SLOW_CAR_PACE.map(slowCar);
const SWEPT: readonly SlowCarObstacle[] = [
  ...FORCED,
  ...placedIn(10, SEEDS.slice(0, 12)).flat().filter(isSlow),
];

const SPEEDS = Array.from(
  { length: AVOIDABLE_FASTEST_METRES_PER_SECOND - AVOIDABLE_SLOWEST_METRES_PER_SECOND + 1 },
  (_, index) => AVOIDABLE_SLOWEST_METRES_PER_SECOND + index,
);

interface Ridden {
  readonly state: ObstacleState;
  /** The tick it was first said on, and first touched on. */
  readonly said: number | undefined;
  readonly met: number | undefined;
  readonly crashes: number;
  /** How far the rider rode from the word to the touch, metres. */
  readonly room: number | undefined;
}

/** Ride past `car` alone at `speed`, across the road where `lateral` says at each distance. */
function ridePast(
  car: Obstacle,
  speed: number,
  lateral: (along: number, state: ObstacleState) => number,
): Ridden {
  let state = startObstacles([car]);
  let owed = NOTHING_OWED;
  let [said, met, crashes, saidAt]: [number | undefined, number | undefined, number, number] = [
    undefined,
    undefined,
    0,
    0,
  ];
  let room: number | undefined;
  const to = obstacleReach(car).to + 20;
  for (let along = car.along - MOVING_HAZARD_SIGHT_METRES - 5; along < to;) {
    along += speed * DELIVERY_TICK_SECONDS;
    const step = stepObstacles(state, {
      rider: { along, lateral: lateral(along, state), speed },
      obstacles: [car],
    });
    state = step.state;
    owed = oweObstacleAhead(owed, [car], along);
    if (owed.ahead !== undefined) {
      if (said === undefined) [said, saidAt] = [state.tick, along];
      owed = deliverySpoken(owed, 'delivery-obstacle-ahead');
    }
    if (step.crashes.length > 0 && met === undefined) {
      met = state.tick;
      room = along - saidAt;
    }
    crashes += step.crashes.length;
  }
  return { state, said, met, crashes, room };
}

describe('where a slow car is — #4556, ADR 0114 D-10.1 and D-10.2', () => {
  it('holds the lane and the gap the ordinary ride’s moving cars do, written here and not imported', () => {
    expect(SLOW_CAR_LANE_METRES).toBe(MOVING_CAR_LANE_METRES);
    expect(SLOW_CAR_CLEAR_METRES).toBe(MOVING_CAR_CLEAR_METRES);
  });

  it('waits wholly off the carriageway, on the rider’s own side, until it is set going', () => {
    for (const car of SWEPT) {
      const state = startObstacles([car]);
      expect(sinceSetGoing(car, 0, state, car.along)).toBeUndefined();
      expect(car.from).toBe('right');
      expect(obstacleAcross(car, 0) - CAR.halfWidth).toBeGreaterThanOrEqual(
        CARRIAGEWAY_HALF_WIDTH_METRES,
      );
      expect(slowCarAt(car, 0)).toEqual({
        along: car.along,
        across: CARRIAGEWAY_HALF_WIDTH_METRES + CAR.halfWidth,
        heading: 0,
        travelled: 0,
        steer: 0,
      });
    }
  });

  it('is set going as the rider comes within 90 m, drives its share of their way, and is in its lane 20 m on', () => {
    for (const car of FORCED) {
      const state = stepObstacles(startObstacles([car]), {
        rider: { along: SET_GOING, lateral: 0, speed: 0 },
        obstacles: [car],
      }).state;
      expect(state.startedAt[0]).toBe(1);
      for (const ridden of [0, 7, 20, 55, 130]) {
        const at = slowCarAt(car, sinceSetGoing(car, 0, state, SET_GOING + ridden) as number);
        expect(at.along).toBeCloseTo(1_000 + car.pace * ridden, 9);
        if (ridden < SLOW_CAR_PULL_OUT_METRES) continue;
        expect(at.across).toBeCloseTo(SLOW_CAR_LANE_METRES, 9);
        expect([at.heading, at.steer].map((each) => Math.abs(each) < 1e-9)).toEqual([true, true]);
      }
    }
  });

  it('drives out the way its nose points, its wheels rolling and steered, and never jumps', () => {
    for (const car of FORCED) {
      const step = 0.05;
      let last = slowCarAt(car, 0);
      let turned = 0;
      for (let ridden = step; ridden <= 30; ridden += step) {
        const now = slowCarAt(car, ridden);
        const way = Math.atan2(now.across - last.across, now.along - last.along);
        expect(Math.abs(way - (now.heading + last.heading) / 2)).toBeLessThan(0.002);
        expect(now.across).toBeLessThanOrEqual(last.across + 1e-12);
        expect(now.travelled - last.travelled).toBeCloseTo(car.pace * step, 9);
        // Under two degrees of the wheel in 5 cm of riding.
        expect(Math.abs(now.steer - last.steer)).toBeLessThan(0.035);
        turned = Math.max(turned, Math.abs(now.heading));
        last = now;
      }
      expect(turned).toBeGreaterThan(0.3);
    }
  });

  it('is a function of the rider’s drawn distance alone: the same forward, backward, shuffled, and at any tick', () => {
    const riders = Array.from({ length: 501 }, (_, index) => SET_GOING - 20 + index * 0.5);
    for (const car of FORCED) {
      /** The car at each distance asked for, in `order`, the round's tick running on `ticks` a question. */
      const read = (order: readonly number[], ticks: number): ReadonlyMap<number, unknown> => {
        let tick = 0;
        return new Map(
          order.map((along) => {
            tick += ticks;
            const since = sinceSetGoing(car, 0, { tick, startedAt: [0] }, along, (tick % 7) / 7);
            return [along, obstacleFootprint(car, since as number)];
          }),
        );
      };
      const forward = read(riders, 1);
      const shuffled = riders
        .map((along, index) => [(index * 7_919) % 501, along] as const)
        .sort(([a], [b]) => a - b)
        .map(([, along]) => along);
      expect(shuffled).not.toEqual(riders);
      for (const other of [
        read([...riders].reverse(), 1),
        read(shuffled, 1),
        read(riders, 5_000),
      ]) {
        for (const along of riders) expect(other.get(along)).toEqual(forward.get(along));
      }
    }
  });

  it('holds its place for a rider who stands still, and costs them nothing to wait', () => {
    for (const car of FORCED) {
      const along = SET_GOING + 60;
      let state = stepObstacles(startObstacles([car]), {
        rider: { along, lateral: RIGHT, speed: 0 },
        obstacles: [car],
      }).state;
      const held = obstacleFootprint(car, sinceSetGoing(car, 0, state, along) as number);
      let crashes = 0;
      // Ten minutes in its lane behind it.
      for (let tick = 0; tick < 12_000; tick += 1) {
        const step = stepObstacles(state, {
          rider: { along, lateral: RIGHT, speed: 0 },
          obstacles: [car],
        });
        state = step.state;
        crashes += step.crashes.length;
      }
      expect(crashes).toBe(0);
      expect(obstacleFootprint(car, sinceSetGoing(car, 0, state, along) as number)).toEqual(held);
    }
  });
});

describe('meeting a slow car — #4556, ADR 0114 D-10.3 and D-10.4', () => {
  it('is never met by a rider who moves to the middle or the left as it is said, and always by one who stays, from 3 to 12 m/s', () => {
    for (const car of SWEPT) {
      for (const speed of SPEEDS) {
        for (const lane of [MIDDLE, LEFT]) {
          // Said as it is set going; across a tick later, which is sooner than the lane change is drawn.
          const moved = ridePast(car, speed, (_, state) =>
            state.startedAt[0] === undefined ? RIGHT : lane,
          );
          expect(moved.crashes, `${String(speed)} m/s, pace ${String(car.pace)}`).toBe(0);
        }
        expect(ridePast(car, speed, () => RIGHT).crashes).toBe(1);
      }
    }
  });

  it(`is said as it is set going, at least MOVING_HAZARD_WARNING_SECONDS (${String(MOVING_HAZARD_WARNING_SECONDS)} s) and 120 m of riding before it can be met`, () => {
    let least = Infinity;
    for (const car of SWEPT) {
      for (const speed of SPEEDS) {
        const { state, said, met, room } = ridePast(car, speed, () => RIGHT);
        expect(said).toBe(state.startedAt[0]);
        const lead = ((met ?? 0) - (said ?? 0)) * DELIVERY_TICK_SECONDS;
        least = Math.min(least, lead);
        expect(lead, `${String(speed)} m/s`).toBeGreaterThanOrEqual(MOVING_HAZARD_WARNING_SECONDS);
        expect(room).toBeGreaterThan(120);
      }
    }
    // D-10.4: over ten seconds at the fastest avoidable speed.
    expect(least).toBeGreaterThan(10);
  });

  it('is said in ADR 0114’s words, and is still owed while it is in front of a rider past where it came out', () => {
    const [car] = FORCED as [SlowCarObstacle];
    expect(obstacleAheadSentence(car)).toBe('Slow car ahead.');
    let owed = oweObstacleAhead(NOTHING_OWED, [car], SET_GOING);
    expect(owed.ahead?.text).toBe('Slow car ahead.');
    // Unsaid, behind other words, as the rider rides past the place it waited.
    owed = oweObstacleAhead(owed, [car], car.along + 10);
    expect(owed.ahead?.text).toBe('Slow car ahead.');
    expect(oweObstacleAhead(owed, [car], obstacleReach(car).to).ahead).toBeUndefined();
  });

  it('costs one point, once, however long the rider is beside it', () => {
    const [car] = FORCED as [SlowCarObstacle];
    let state = startObstacles([car]);
    const crashes = [];
    for (let along = SET_GOING; along < 1_100; along += 0.1) {
      const step = stepObstacles(state, {
        rider: { along, lateral: RIGHT, speed: 2 },
        obstacles: [car],
      });
      state = step.state;
      crashes.push(...step.crashes);
    }
    expect(crashes).toEqual([{ scoreDelta: CRASH_SCORE_DELTA }]);
  });

  it('is met by a rider who cuts back in before they have passed its front, and not by one who has passed', () => {
    for (const car of SWEPT) {
      const passed = car.along - MOVING_HAZARD_SIGHT_METRES + slowCarPassedAfter(car);
      for (const speed of SPEEDS) {
        const cutIn = (metresEarly: number): number =>
          ridePast(car, speed, (along) => (along >= passed - metresEarly ? RIGHT : MIDDLE)).crashes;
        expect(cutIn(0)).toBe(0);
        // A metre short of passed is its front; three metres of riding sooner is beside it.
        expect(cutIn(3 + SLOW_CAR_CLEAR_METRES / (1 - car.pace))).toBe(1);
      }
    }
  });

  it('draws a rider who hit it at its road side for as long as they are beside it, and no longer', () => {
    const roadSide = SLOW_CAR_LANE_METRES - CAR.halfWidth;
    for (const car of FORCED) {
      let state = startObstacles([car]);
      let beside = 0;
      // Off the round numbers, so no step is exactly as the two bumpers touch.
      for (let along = SET_GOING + 0.0137; along < 1_120; along += 0.2) {
        const step = stepObstacles(state, {
          rider: { along, lateral: RIGHT, speed: 4 },
          obstacles: [car],
        });
        state = step.state;
        const moved = clearOfParkedCars([car], state, { along, lane: 2, offset: RIGHT });
        const { along: middle } = slowCarAt(car, along - SET_GOING);
        const touching =
          along + RIDER_AHEAD_METRES > middle - CAR.halfLength &&
          along - RIDER_BEHIND_METRES < middle + CAR.halfLength;
        if (!touching) {
          expect(moved).toBeUndefined();
          continue;
        }
        beside += 1;
        expect(moved?.lane).toBe(2);
        expect(moved?.offset).toBeCloseTo(
          roadSide - RIDER_HALF_WIDTH_METRES - PARKED_CAR_CLEARANCE_METRES,
          9,
        );
      }
      expect(beside).toBeGreaterThan(30);
    }
  });
});

describe('where a slow car is placed — #4556, ADR 0114 D-10.6 and D-10.10', () => {
  it('has its whole way in a stretch of its own: nothing between where it is set going and where it is passed, and nothing else set going until then', () => {
    let found = 0;
    // 3 000 m in 9 to 24 stretches: 333 m down to 125 m, where a slow car's is made longer.
    for (const count of [9, 12, 16, 18, 20, 21, 24]) {
      for (const placed of placedIn(count)) {
        expect(placed).toHaveLength(count);
        placed.forEach((obstacle, slot) => {
          // Every other kind keeps the 90 m of its own it had.
          const before = placed[slot - 1];
          const from = before === undefined ? 0 : isSlow(before) ? obstacleReach(before).to : 0;
          expect(obstacle.along - MOVING_HAZARD_SIGHT_METRES).toBeGreaterThanOrEqual(
            Math.max(from, before?.along ?? 0) - 1e-6,
          );
          if (!isSlow(obstacle)) return;
          found += 1;
          const reach = obstacleReach(obstacle);
          expect(reach.to).toBeLessThanOrEqual(SPAN.to + 1e-6);
          expect(obstacle.pace).toBeGreaterThanOrEqual(SLOW_CAR_PACE[0]);
          expect(obstacle.pace).toBeLessThanOrEqual(SLOW_CAR_PACE[1]);
          expect(obstacle.to).toBe(SLOW_CAR_LANE_METRES);
        });
      }
    }
    expect(found).toBeGreaterThan(500);
  });

  it('reaches about 80 m past where it waits at its fastest, as D-10.6 works it', () => {
    const [slowest, fastest] = FORCED.map((car) => obstacleReach(car).to - car.along);
    expect(fastest).toBeGreaterThan(78);
    expect(fastest).toBeLessThan(80);
    expect(slowest).toBeLessThan(fastest as number);
    expect(MOVING_HAZARD_SIGHT_METRES + (fastest as number)).toBeLessThan(SLOW_CAR_STRETCH_METRES);
  });

  it('gives a slot with no room for one another moving hazard, and never fewer hazards', () => {
    // 3 000 m in 25 stretches is 120 m each, the shortest there are: none can be made longer.
    const full = placedIn(25).flat();
    expect(full).toHaveLength(25 * SEEDS.length);
    expect(new Set(full.map((each) => each.kind))).toEqual(
      new Set(MOVING_HAZARD_KINDS.filter((kind) => kind !== 'slow-car')),
    );
    // In 24 there is room for two, and no round has more.
    const most = placedIn(24).map((placed) => placed.filter(isSlow).length);
    expect(Math.max(...most)).toBe(2);
  });

  it('has an equal share with the other three kinds', () => {
    const placed = placedIn(16).flat();
    for (const kind of MOVING_HAZARD_KINDS) {
      const share = placed.filter((each) => each.kind === kind).length / placed.length;
      expect(Math.abs(share - 1 / 4), kind).toBeLessThan(0.02);
    }
  });

  it('is never on a rider’s own route, and is left out by the assist as every obstacle is', () => {
    let odd = 0;
    for (const seed of SEEDS) {
      expect(placeObstacles(SPAN, seed, 'normal', true).filter(isSlow)).toEqual([]);
      const mix = allMoving(12);
      const normal = placeObstacles(SPAN, seed, 'normal', true, mix);
      const fewer = placeObstacles(SPAN, seed, 'fewer', true, mix);
      odd += normal.filter(
        (each, slot) => slot % FEWER_OBSTACLES_KEEP_ONE_IN !== 0 && isSlow(each),
      ).length;
      expect(fewer.filter(isSlow)).toEqual(
        normal.filter((each, slot) => slot % FEWER_OBSTACLES_KEEP_ONE_IN === 0 && isSlow(each)),
      );
      expect(placeObstacles(SPAN, seed, 'none', true, mix)).toEqual([]);
    }
    // Not vacuous: 'fewer' left slow cars out.
    expect(odd).toBeGreaterThan(50);
    // And none on a level whose moving density is nought.
    const still = levelObstacleMix({ hazardsPerKilometre: { static: 5, moving: 0 } }, 3_000);
    expect(placeObstacles(SPAN, 1, 'normal', true, still).filter(isSlow)).toEqual([]);
  });
});

describe('the eye beside a slow car — #4556, ADR 0114 D-10.8', () => {
  it(`is held ${String(CAMERA_CAR_CLEARANCE_METRES)} m inside its road side while it is alongside, and eases without a jump`, () => {
    for (const car of FORCED) {
      const state: ObstacleState = { tick: 1, startedAt: [1], crashed: [false] };
      let alongside = 0;
      let last: number | undefined;
      const eyes: number[] = [];
      for (let along = SET_GOING; along < 1_130; along += 0.05) {
        const eye = eyeLateralBesideParkedCars([car], along, RIGHT, state);
        if (last !== undefined) expect(Math.abs(eye - last)).toBeLessThan(0.07);
        last = eye;
        eyes.push(eye);
        const acrosses = footprintCorners(obstacleFootprint(car, along - SET_GOING));
        const at = along - CAMERA_BEHIND_RIDER_METRES;
        if (at + CAMERA_NEAR_PLANE_METRES < Math.min(...acrosses.map(([each]) => each))) continue;
        if (at > Math.max(...acrosses.map(([each]) => each))) continue;
        alongside += 1;
        expect(eye).toBeLessThanOrEqual(
          Math.min(...acrosses.map(([, across]) => across)) - CAMERA_CAR_CLEARANCE_METRES + 1e-9,
        );
      }
      expect(alongside).toBeGreaterThan(100);
      // Moved over in the eye's own CAMERA_CAR_EASE_METRES of travel, though the car drives on.
      const least = Math.min(...eyes);
      const moving = eyes.findIndex((eye) => eye < RIGHT - 1e-6);
      const over = eyes.findIndex((eye) => eye < least + 1e-6);
      expect((over - moving) * 0.05).toBeGreaterThan(CAMERA_CAR_EASE_METRES - 0.3);
      expect((over - moving) * 0.05).toBeLessThan(CAMERA_CAR_EASE_METRES + 0.1);
      // Once it is behind, the eye is the rider's own again.
      expect(last).toBe(RIGHT);
    }
  });
});

/** A straight corridor due north, a point every 2 m from 800 m to 1 300 m: `z` is along it. */
const CORRIDOR: { readonly centre: readonly CorridorPoint[] } = {
  centre: Array.from({ length: 251 }, (_, index): CorridorPoint => {
    const along = 800 + 2 * index;
    return { x: 0, y: 0, z: along, distance: along, along };
  }),
};

/** The slow car as a frame draws it for a rider drawn at `drawnAlong`, `tick` ticks into the round. */
function drawnFor(
  car: SlowCarObstacle,
  drawnAlong: number,
  tick: number,
  over: Partial<DeliveryDrawInput> = {},
): DeliveryObstaclePiece {
  const going = drawnAlong >= car.along - MOVING_HAZARD_SIGHT_METRES;
  const [piece] = deliveryInView({
    corridor: CORRIDOR,
    targets: [],
    round: startRound(1),
    throws: NO_PARCELS,
    obstacles: [car],
    obstacleState: { tick, startedAt: [going ? 100 : undefined], crashed: [false] },
    // The round's own newest step, a little ahead of where the rider is drawn.
    riderAlong: drawnAlong + 0.5,
    drawnAlong,
    ...over,
  }).obstacles;
  if (piece === undefined) throw new Error('no slow car was drawn');
  return piece;
}

describe('a slow car as it is drawn — #4556, ADR 0114 D-10.1, D-10.4 and D-10.9', () => {
  const [car] = FORCED as [SlowCarObstacle];
  const passed = SET_GOING + slowCarPassedAfter(car);

  it('is drawn where it is for the rider drawn, turned as it is met, its wheels rolled as far as it has driven', () => {
    for (const ridden of [-5, 0, 6, 12, 40, 120]) {
      const along = SET_GOING + ridden;
      const at = slowCarAt(car, ridden);
      const piece = drawnFor(car, along, 160);
      expect(piece).toMatchObject({ kind: 'slow-car', index: 0 });
      expect(piece.z).toBeCloseTo(at.along, 9);
      expect(piece.x).toBeCloseTo(-at.across, 9);
      expect(piece.yaw).toBeCloseTo(-at.heading, 9);
      expect(piece.car?.travelledMetres).toBeCloseTo(at.travelled, 9);
      expect(piece.car?.steerRadians).toBe(at.steer);
    }
    // Nothing but the lights runs on the tick.
    const [now, later] = [160, 9_000].map((tick) => drawnFor(car, SET_GOING + 12, tick));
    expect([later?.x, later?.z, later?.yaw]).toEqual([now?.x, now?.z, now?.yaw]);
  });

  it('shows no light while it waits, both from being set going until it is passed, and none after', () => {
    expect(drawnFor(car, SET_GOING - 1, 60).car?.indicator).toBeUndefined();
    expect(drawnFor(car, SET_GOING, 100).car?.indicator).toBe('both');
    expect(drawnFor(car, passed - 0.1, 400).car?.indicator).toBe('both');
    expect(drawnFor(car, passed + 0.1, 400).car?.indicator).toBeUndefined();
    expect(drawnFor(car, passed + 0.1, 400).car?.indicatorSeconds).toBeUndefined();
  });

  it('flashes them from when it was set going, and lights them steadily under reduced motion', () => {
    const at = SET_GOING + 30;
    expect(drawnFor(car, at, 100).car?.indicatorSeconds).toBe(0);
    expect(drawnFor(car, at, 130, { sinceStep: 0.5 }).car?.indicatorSeconds).toBeCloseTo(
      30.5 * DELIVERY_TICK_SECONDS,
      9,
    );
    const still = drawnFor(car, at, 130, { steadyIndicators: true }).car;
    expect(still?.indicator).toBe('both');
    expect(still?.indicatorSeconds).toBeUndefined();
  });
});

describe('a slow car as it is heard — #4556, ADR 0114 D-10.5', () => {
  it('sounds hazard-car as it is set going, and never car-engine', () => {
    const [car] = FORCED as [SlowCarObstacle];
    const ride = (state: ObstacleState): DeliveryRide =>
      ({
        obstacles: [car],
        obstacleState: state,
        round: { houses: [] },
      }) as unknown as DeliveryRide;
    const heard: string[] = [];
    let before = ride(startObstacles([car]));
    for (let along = SET_GOING - 2; along < 1_120; along += 0.5) {
      const after = ride(
        stepObstacles(before.obstacleState, {
          rider: { along, lateral: MIDDLE, speed: 10 },
          obstacles: [car],
        }).state,
      );
      heard.push(
        ...deliverySounds(before, {
          ride: after,
          crashes: 0,
          thrown: false,
          noDeliveries: 0,
          landed: [],
        }),
      );
      before = after;
    }
    expect(heard).toEqual(['hazard-car']);
  });
});
