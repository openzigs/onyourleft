// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1816's round inside a ride, as pure logic: what `GameView` steps on each
 * simulation step. The town is synthetic (`delivery-town-testing.ts`), the
 * seed is fixed by stubbing the platform's random source, and no test name or
 * message carries a coordinate. That the trainer is sent the same with a
 * round as without is `delivery-wiring.test.tsx`'s, through the real ride.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PreferenceStorage } from '../hud/announce-preference';
import { roadCorridor } from '../terrain';

import { DELIVERY_ASSIST_STORAGE_KEY, type DeliveryAssist } from './assist-preference';
import { DELIVERY_PROGRESS_STORAGE_KEY, readDeliveryProgress } from './delivery-progress';
import { deliveryTown } from './delivery-town-testing';
import { LEVEL_PROGRESS_STORAGE_KEY, NO_LEVEL_FINISHED, readLevelProgress } from './level-progress';
import { parseLevelFile } from './levels/level-file';
import {
  AVOIDABLE_FASTEST_METRES_PER_SECOND,
  AVOIDABLE_SLOWEST_METRES_PER_SECOND,
  CRASH_SCORE_DELTA,
  MOVING_HAZARD_KINDS,
  MOVING_HAZARD_SIGHT_METRES,
  OBSTACLE_KINDS,
  OBSTACLE_SIGHT_METRES,
  obstacleAcross,
  obstacleAlong,
  PARKED_CAR_CLEARANCE_METRES,
  parkedCarStands,
  RIDER_AHEAD_METRES,
  RIDER_BEHIND_METRES,
  RIDER_HALF_WIDTH_METRES,
  obstacleReach,
  sinceSetGoing,
  SLOW_CAR_LANE_METRES,
  startObstacles,
  type Obstacle,
} from './obstacles';
import {
  LANE_CHANGE_SECONDS,
  LANE_OFFSETS_METRES,
  startSteer,
  steerToLane,
  steerToward,
  stepSteer,
} from './steer';
import { CRASH_SECONDS } from './crash-look';
import {
  CRASH_OFFSET_BOUND_METRES,
  CRASH_PAYOUT_SHARE,
  CRASH_STOP_SECONDS,
  drawnRiderDistance,
  endDeliveryRide,
  keepDeliveryWeek,
  keepLevelFinished,
  nextHouse,
  payoutSpeed,
  startDeliveryRide,
  stepDeliveryRide,
  throwSideOn,
  type DeliveryRide,
} from './ride-round';
import { deliveryInView } from './in-view';
import {
  FEWEST_DELIVERY_HOUSES,
  FIRST_DAY_HOUSES,
  FRESH_WEEK,
  roundTally,
  type RoundOutcome,
  type WeekProgress,
} from './round';
import { TARGET_MOST_FROM_ROAD_METRES, type DeliveryTarget } from './targets';
import {
  ASSISTED_THROW_SCALE,
  CARRIAGEWAY_HALF_WIDTH_METRES,
  DEFAULT_THROW_WINDOW,
  DELIVERY_TICK_SECONDS,
  PARCEL_FLIGHT_SECONDS,
  PARCEL_FLIGHT_TICKS,
  PARCEL_THROW_SPEED_METRES_PER_SECOND,
  TARGET_CATCH_RADIUS_METRES,
  THROW_WINDOW_AFTER_METRES,
  THROW_WINDOW_BEFORE_METRES,
  type ThrowTarget,
} from './throw';

const town = deliveryTown();

/** A device's storage, as a map. */
function storageOf(entries: Record<string, unknown> = {}): PreferenceStorage & {
  readonly items: Map<string, string>;
} {
  const items = new Map(
    Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

const SEED = 1_816;

beforeEach(() => {
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = SEED;
      return array;
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A round in the town, from the rider at `riderDistance`, with what the device keeps. */
function started(storage = storageOf(), riderDistance = 0): DeliveryRide {
  const ride = startDeliveryRide({
    buildings: town.buildings,
    profile: town.profile,
    origin: town.origin,
    riderDistance,
    lineOffset: 0,
    storage,
  });
  if (ride === undefined) throw new Error('the town gave no round');
  return ride;
}

const SPEED = 8;

describe('the round’s seed — #3153', () => {
  /** A round in the town, from `seed` when one is given. */
  const seeded = (seed: number | undefined): DeliveryRide => {
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage: storageOf(),
      seed,
    });
    if (ride === undefined) throw new Error('the town gave no round');
    return ride;
  };
  const houses = (ride: DeliveryRide) => ride.targets.map((target) => target.distance);

  it('is drawn from crypto at the press when none is given — every rider’s round', () => {
    // The file's draw (`beforeEach`) answers SEED.
    const draw = vi.spyOn(globalThis.crypto, 'getRandomValues');
    draw.mockClear();
    const drawn = seeded(undefined);
    expect(draw).toHaveBeenCalledTimes(1);
    expect(houses(drawn)).toEqual(houses(seeded(SEED)));
  });

  it('is a capture’s own when given, with nothing drawn, and the same houses twice', () => {
    const draw = vi.spyOn(globalThis.crypto, 'getRandomValues');
    draw.mockClear();
    const first = seeded(3_153);
    expect(draw).not.toHaveBeenCalled();
    expect(houses(seeded(3_153))).toEqual(houses(first));
    expect(seeded(3_153).obstacles).toEqual(first.obstacles);
    expect(houses(first)).not.toEqual(houses(seeded(SEED)));
  });
});

/**
 * Ride `ride` on at `speed`, one step a call, to the ride distance `along`
 * (the odometer, #3021: not the drawn distance, which a crash holds back),
 * throwing `throwTo` on the first.
 */
function rideTo(
  ride: DeliveryRide,
  along: number,
  throwTo?: 'left' | 'right',
  speed = SPEED,
): { ride: DeliveryRide; crashes: number } {
  let now = ride;
  let crashes = 0;
  let first = true;
  while (now.rideAlong < along - 1e-9) {
    const next = Math.min(along, now.rideAlong + speed * DELIVERY_TICK_SECONDS);
    const stepped = stepDeliveryRide(now, {
      ticks: 1,
      along: next,
      speed,
      ...(first && throwTo !== undefined ? { throwTo } : {}),
    });
    first = false;
    now = stepped.ride;
    crashes += stepped.crashes;
  }
  return { ride: now, crashes };
}

/** Where to throw from for a parcel at `speed` to land on `target`'s step. */
function throwPoint(target: ThrowTarget, speed = SPEED): number {
  const across = CARRIAGEWAY_HALF_WIDTH_METRES + target.clear;
  return target.along - speed * (across / PARCEL_THROW_SPEED_METRES_PER_SECOND);
}

/** The ride with no obstacle on it, so a test of the throw is not also one of a crash. */
function withoutObstacles(ride: DeliveryRide): DeliveryRide {
  return { ...ride, obstacles: [], obstacleState: { tick: 0, startedAt: [], crashed: [] } };
}

/** The round with only its obstacle at `index`, none set going. */
function withoutOthers(ride: DeliveryRide, index: number): DeliveryRide {
  const kept = ride.obstacles.slice(index, index + 1);
  return { ...ride, obstacles: kept, obstacleState: startObstacles(kept) };
}

/** The round with the rider already in lane `lane`, steering to it. */
function steered(ride: DeliveryRide, lane: number): DeliveryRide {
  return { ...ride, steer: { lane, offset: LANE_OFFSETS_METRES[lane] as number } };
}

describe('a round at the press — #1816', () => {
  it('picks the week’s houses from the town, every one expecting, and scores nought', () => {
    const ride = started();
    expect(ride.week).toEqual(FRESH_WEEK);
    expect(ride.round.houses).toEqual(Array(FIRST_DAY_HOUSES).fill('expecting'));
    expect(ride.targets).toHaveLength(FIRST_DAY_HOUSES);
    expect(ride.throwTargets.map((each) => each.position)).toEqual(
      ride.targets.map((each) => each.position),
    );
    expect(ride.score).toBe(0);
    expect(ride.outcome).toBeUndefined();
    expect(ride.obstacles.length).toBeGreaterThan(0);
  });

  it('throws at each house on its own side, from its own distance, at its own depth', () => {
    const ride = started();
    ride.targets.forEach((target, index) => {
      const thrown = ride.throwTargets[index];
      expect(thrown?.along).toBe(target.distance);
      expect(thrown?.side).toBe(target.side === 1 ? 'right' : 'left');
      expect(CARRIAGEWAY_HALF_WIDTH_METRES + (thrown?.clear ?? -1)).toBeCloseTo(target.fromRoad, 9);
    });
    expect(new Set(ride.throwTargets.map((each) => each.side))).toEqual(new Set(['left', 'right']));
  });

  it('draws a delivered parcel coming down on the doorstep it was thrown to, on its side of the road', () => {
    const ride = withoutObstacles(started());
    for (const [index, target] of ride.throwTargets.slice(0, 2).entries()) {
      const house = ride.targets[index] as DeliveryTarget;
      let now = rideTo(ride, throwPoint(target)).ride;
      now = stepDeliveryRide(now, {
        ticks: 1,
        along: now.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
        speed: SPEED,
        throwTo: target.side,
      }).ride;
      // The last tick the parcel is in the air, and where the frame draws it then.
      let last: DeliveryRide = now;
      while (now.throws.inFlight.length > 0) {
        last = now;
        now = rideTo(now, now.along + SPEED * DELIVERY_TICK_SECONDS).ride;
      }
      expect(now.round.houses[target.position]).toBe('delivered');
      const drawn = deliveryInView({
        corridor: roadCorridor(town.profile, town.origin, last.along),
        targets: last.targets,
        round: last.round,
        throws: last.throws,
        obstacles: [],
        obstacleState: last.obstacleState,
      });
      const parcel = drawn.parcels[0];
      expect(parcel).toBeDefined();
      const off = Math.hypot((parcel?.x ?? 0) - house.x, (parcel?.z ?? 0) - house.z);
      // Within a tick's flight and the catch radius, never across the road.
      expect(off).toBeLessThan(TARGET_CATCH_RADIUS_METRES + 1);
    }
  });

  it('keeps no seed on the round (DL11): the ride is counts, positions and points only', () => {
    const ride = started();
    expect(JSON.stringify(ride)).not.toContain(String(SEED));
    expect(Object.keys(ride)).not.toContain('seed');
  });

  it('starts the round the device kept, and the assist setting it kept', () => {
    const week: WeekProgress = { day: 4, houses: 5, score: 17 };
    const assist: DeliveryAssist = { widerWindows: true, obstacles: 'none', noFail: true };
    const ride = started(
      storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week, [DELIVERY_ASSIST_STORAGE_KEY]: assist }),
    );
    expect(ride.week).toEqual(week);
    expect(ride.round.houses).toHaveLength(5);
    expect(ride.round.assisted).toBe(true);
    expect(ride.widerWindows).toBe(true);
    expect(ride.obstacles).toEqual([]);
  });

  it('is no round in a town with no house to pick', () => {
    const empty = deliveryTown();
    const none = startDeliveryRide({
      buildings: { ...empty.buildings, plans: [], radii: new Float32Array(0), cells: new Map() },
      profile: empty.profile,
      origin: empty.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage: storageOf(),
    });
    expect(none).toBeUndefined();
  });
});

describe('a route with fewer houses than the day’s count — #1818, the owner’s ruling of 2026-10-29', () => {
  // Houses for the first 300 m: three to pick. For the first 200 m: two.
  const three = deliveryTown('delivery-short', { lastAlong: 300 });
  const two = deliveryTown('delivery-shorter', { lastAlong: 200 });
  const WEEK: WeekProgress = { day: 3, houses: FIRST_DAY_HOUSES, score: 9 };

  function startIn(
    short: ReturnType<typeof deliveryTown>,
    week: WeekProgress,
  ): { ride: DeliveryRide | undefined; storage: ReturnType<typeof storageOf> } {
    const storage = storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week });
    const ride = startDeliveryRide({
      buildings: short.buildings,
      profile: short.profile,
      origin: short.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage,
    });
    // Nothing is kept at the press, round or none.
    expect(readDeliveryProgress(storage)).toEqual(week);
    return { ride, storage };
  }

  /** Ride the whole of `ride`'s round, delivering to every house unless `deliver` is false. */
  function rideAll(ride: DeliveryRide, deliver: boolean): DeliveryRide {
    let now = withoutObstacles(ride);
    for (const target of now.throwTargets) {
      now = rideTo(now, throwPoint(target)).ride;
      if (deliver) now = rideTo(now, now.along + 1, target.side).ride;
    }
    return rideTo(now, (now.throwTargets.at(-1)?.along ?? 0) + 20).ride;
  }

  it('rides a shorter round of every house it found, standing for the day’s count', () => {
    const { ride } = startIn(three, WEEK);
    expect(ride?.week).toEqual(WEEK);
    expect(ride?.round.houses).toEqual(['expecting', 'expecting', 'expecting']);
    expect(ride?.round.dayHouses).toBe(FIRST_DAY_HOUSES);
  });

  it('keeps tomorrow at one more than the day’s count after a perfect short round, read back from the device', () => {
    const { ride, storage } = startIn(three, WEEK);
    const done = rideAll(ride as DeliveryRide, true);
    expect(done.outcome).toMatchObject({ delivered: 3, missed: 0, perfect: true });
    expect(keepDeliveryWeek(storage, endDeliveryRide(done))).toBe(true);
    // Not 4, the short round's own length plus one: the day's 8, plus one.
    expect(readDeliveryProgress(storage)).toEqual({
      day: WEEK.day + 1,
      houses: FIRST_DAY_HOUSES + 1,
      score: WEEK.score + 3,
    });
  });

  it('takes each house missed on a short round off the day’s count, and no more', () => {
    const { ride, storage } = startIn(three, WEEK);
    const done = rideAll(ride as DeliveryRide, false);
    expect(done.outcome).toMatchObject({ delivered: 0, missed: 3, weekOver: false });
    expect(keepDeliveryWeek(storage, endDeliveryRide(done))).toBe(true);
    // The five houses the route could not offer are not missed.
    expect(readDeliveryProgress(storage)).toEqual({
      day: WEEK.day + 1,
      houses: FIRST_DAY_HOUSES - 3,
      score: WEEK.score,
    });
  });

  it(`is no round with fewer than ${String(FEWEST_DELIVERY_HOUSES)} houses to pick, and keeps nothing`, () => {
    expect(FEWEST_DELIVERY_HOUSES).toBe(3);
    expect(startIn(two, WEEK).ride).toBeUndefined();
    // The control: the same two houses are a round when the day's count is two,
    // so the refusal is the floor and not the town.
    expect(startIn(two, { day: 5, houses: 2, score: 9 }).ride?.round.houses).toHaveLength(2);
  });
});

describe('a round ridden, step by step — #1816', () => {
  it('delivers a parcel thrown from the right place, and scores it', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    const aimed = rideTo(ride, throwPoint(first));
    const thrown = rideTo(aimed.ride, aimed.ride.along + SPEED * 1.5, first.side);
    expect(thrown.ride.round.houses[first.position]).toBe('delivered');
    expect(thrown.ride.score).toBe(1);
    expect(roundTally(thrown.ride.round).delivered).toBe(1);
  });

  it('misses a house the rider passes with no throw, once its window has closed and not before', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    const atClose = rideTo(ride, first.along + THROW_WINDOW_AFTER_METRES);
    expect(atClose.ride.round.houses[first.position]).toBe('expecting');
    const past = rideTo(atClose.ride, first.along + THROW_WINDOW_AFTER_METRES + 0.2);
    expect(past.ride.round.houses[first.position]).toBe('missed');
    expect(past.ride.score).toBe(0);
  });

  it('closes the window later with the assist’s wider windows', () => {
    const ride = withoutObstacles({ ...started(), widerWindows: true });
    const first = ride.throwTargets[0] as ThrowTarget;
    const wider = THROW_WINDOW_AFTER_METRES * ASSISTED_THROW_SCALE;
    const before = rideTo(ride, first.along + wider - 0.1);
    expect(before.ride.round.houses[first.position]).toBe('expecting');
    const after = rideTo(before.ride, first.along + wider + 0.2);
    expect(after.ride.round.houses[first.position]).toBe('missed');
  });

  it('waits for a parcel still in the air before counting its house missed', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    // Thrown at the window's very edge: inside it, and landing past the house.
    const atEdge = rideTo(ride, first.along + THROW_WINDOW_AFTER_METRES);
    const thrown = stepDeliveryRide(atEdge.ride, {
      ticks: 1,
      along: atEdge.ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
      speed: SPEED,
      throwTo: first.side,
    });
    expect(thrown.thrown).toBe(true);
    expect(thrown.ride.round.houses[first.position]).toBe('expecting');
    // It lands wasted, too far along, and only then is the house missed.
    const landed = rideTo(thrown.ride, thrown.ride.along + SPEED * 1.3);
    expect(landed.ride.throws.inFlight).toEqual([]);
    expect(landed.ride.round.houses[first.position]).toBe('missed');
  });

  it('takes a crash off the round’s score, and never below nought', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    const delivered = rideTo(
      rideTo(ride, throwPoint(first)).ride,
      throwPoint(first) + 12,
      first.side,
    );
    expect(delivered.ride.score).toBe(1);
    // A bin 30 m on, already in sight, timed to be on the centre line as the
    // rider reaches it at their speed: they ride into it.
    const bin = OBSTACLE_KINDS.bin;
    const rolling: Obstacle = {
      kind: 'bin',
      along: delivered.ride.along + 30,
      from: 'left',
      startAfter: 30 / SPEED - (CARRIAGEWAY_HALF_WIDTH_METRES + bin.halfWidth) / bin.speed,
    };
    const onCourse: DeliveryRide = {
      ...delivered.ride,
      obstacles: [rolling],
      obstacleState: {
        tick: delivered.ride.obstacleState.tick,
        startedAt: [undefined],
        crashed: [false],
      },
    };
    const crashed = rideTo(onCourse, rolling.along + 2);
    expect(crashed.crashes).toBe(1);
    expect(crashed.ride.score).toBe(1 + CRASH_SCORE_DELTA);
    // #3021: on past the stop and its payout, so the drawn rider rides at the
    // ride's speed again and the second bin's timing holds.
    const once = rideTo(
      crashed.ride,
      crashed.ride.rideAlong + SPEED * (CRASH_STOP_SECONDS * (1 + 1 / CRASH_PAYOUT_SHARE) + 1),
    );
    expect(once.ride.crashOffset).toBe(0);
    // A second crash at nought costs nothing.
    const again: DeliveryRide = {
      ...once.ride,
      obstacles: [rolling, { ...rolling, along: once.ride.along + 30 }],
      obstacleState: {
        tick: once.ride.obstacleState.tick,
        startedAt: [...once.ride.obstacleState.startedAt, undefined],
        crashed: [...once.ride.obstacleState.crashed, false],
      },
    };
    const twice = rideTo(again, once.ride.rideAlong + 32);
    expect(twice.crashes).toBe(1);
    expect(twice.ride.score).toBe(0);
    expect(OBSTACLE_SIGHT_METRES).toBeGreaterThan(30);
  });

  it('sweeps the road a step covered, from the distance it moved and not the speed it ends on', () => {
    const bin = OBSTACLE_KINDS.bin;
    const crossing = (along: number): DeliveryRide => ({
      ...withoutObstacles(started()),
      obstacles: [
        {
          kind: 'bin',
          along,
          from: 'left',
          // Across the centre line on the step this test takes.
          startAfter: -(CARRIAGEWAY_HALF_WIDTH_METRES + bin.halfWidth) / bin.speed,
        },
      ],
      obstacleState: { tick: 0, startedAt: [0], crashed: [false] },
    });
    // A rider who covers 5 m in one step, ending it at a speed (1 m/s) that
    // alone would sweep nothing behind them, still crashes into the bin 3 m
    // back: the 5 m they covered say so.
    const ridden = stepDeliveryRide(crossing(3), {
      ticks: 1,
      along: 5,
      speed: 1,
    });
    expect(ridden.crashes).toBe(1);
    // And a rider who covered almost nothing, whatever speed they end on, has
    // not run into a bin 3 m behind them.
    const near = stepDeliveryRide(
      { ...crossing(2), along: 5, rideAlong: 5 },
      { ticks: 1, along: 5.01, speed: 100 },
    );
    expect(near.crashes).toBe(0);
  });

  it('steps nothing on a frame no simulation step ran on', () => {
    const ride = started();
    const stepped = stepDeliveryRide(ride, {
      ticks: 0,
      along: 500,
      speed: SPEED,
      throwTo: 'left',
    });
    expect(stepped.ride).toBe(ride);
    expect(stepped.thrown).toBe(false);
  });

  it('places the rider at each of a frame’s steps: four in one call ride as four calls do', () => {
    const ride = started(storageOf(), 0);
    let apart = ride;
    for (let step = 1; step <= 4; step += 1) {
      apart = stepDeliveryRide(apart, {
        ticks: 1,
        along: (300 * step) / 4,
        speed: SPEED,
      }).ride;
    }
    const together = stepDeliveryRide(ride, {
      ticks: 4,
      along: 300,
      speed: SPEED,
    });
    expect(together.ride).toEqual(apart);
  });

  it('refuses a step of a part or a negative number of ticks, naming no position', () => {
    const ride = started();
    for (const ticks of [-1, 0.5]) {
      expect(() => stepDeliveryRide(ride, { ticks, along: 1, speed: 1 })).toThrow(
        'a Delivery ride step runs a whole number of ticks, 0 or more',
      );
    }
  });
});

describe('the next house, for the HUD — #2453', () => {
  it('is the first house on the round, on its own side, the road between the rider and its throw point away — #2513', () => {
    const ride = withoutObstacles(started());
    const [first] = ride.targets;
    if (first === undefined) throw new Error('the town gave no house');
    // #2513: to where the window opens, 20 m before the house, never to the house.
    expect(THROW_WINDOW_BEFORE_METRES).toBe(20);
    expect(nextHouse(ride)).toEqual({
      side: first.side === 1 ? 'right' : 'left',
      metres: first.distance - THROW_WINDOW_BEFORE_METRES - ride.along,
    });
    // Both sides are said as the side the throw goes to.
    const sides = new Set(ride.targets.map((target) => target.side));
    expect(sides.size).toBeGreaterThan(1);
    for (const target of ride.targets) {
      const alone = { ...ride, targets: [target] };
      expect(nextHouse(alone)?.side).toBe(
        ride.throwTargets.find((each) => each.position === target.position)?.side,
      );
    }
    // Ridden to 30 m before the house, its throw point is 10 m on.
    const nearer = rideTo(ride, first.distance - 30).ride;
    expect(nextHouse(nearer)?.metres).toBeCloseTo(30 - THROW_WINDOW_BEFORE_METRES, 6);
  });

  it('reaches nought where the house’s window opens, and stays there through the window — #2513', () => {
    const ride = withoutObstacles(started());
    const first = ride.targets[0] as DeliveryTarget;
    const opens = first.distance - THROW_WINDOW_BEFORE_METRES;
    // Just short of the window: still a distance, however small.
    const short = rideTo(ride, opens - 0.5).ride;
    expect(nextHouse(short)?.metres).toBeCloseTo(0.5, 6);
    // At its opening edge, half way through and level with the house: nought,
    // on the house's side, for the HUD to say to throw.
    for (const along of [opens, opens + THROW_WINDOW_BEFORE_METRES / 2, first.distance]) {
      const inside = rideTo(ride, along).ride;
      expect(inside.round.houses[first.position]).toBe('expecting');
      expect(nextHouse(inside)).toEqual({
        side: first.side === 1 ? 'right' : 'left',
        metres: 0,
      });
    }
  });

  it('moves on to the next house once one is delivered, read off the round the throw changed', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    const aimed = rideTo(ride, throwPoint(first));
    const thrown = rideTo(aimed.ride, aimed.ride.along + SPEED * 1.5, first.side);
    expect(thrown.ride.round.houses[first.position]).toBe('delivered');
    const second = ride.targets[1] as DeliveryTarget;
    expect(nextHouse(thrown.ride)).toEqual({
      side: second.side === 1 ? 'right' : 'left',
      metres: Math.max(0, second.distance - THROW_WINDOW_BEFORE_METRES - thrown.ride.along),
    });
  });

  it('stays on a house just passed, at nought, until its window closes and it is missed', () => {
    const ride = withoutObstacles(started());
    const first = ride.targets[0] as DeliveryTarget;
    const atClose = rideTo(ride, first.distance + THROW_WINDOW_AFTER_METRES).ride;
    expect(nextHouse(atClose)?.metres).toBe(0);
    const past = rideTo(atClose, first.distance + THROW_WINDOW_AFTER_METRES + 0.2).ride;
    expect(past.round.houses[first.position]).toBe('missed');
    const second = ride.targets[1] as DeliveryTarget;
    expect(nextHouse(past)?.metres).toBeCloseTo(
      Math.max(0, second.distance - THROW_WINDOW_BEFORE_METRES - past.along),
      6,
    );
  });

  it('is none once no house on the round expects a parcel', () => {
    const ride = withoutObstacles(started());
    const last = ride.targets.at(-1) as DeliveryTarget;
    const ended = rideTo(ride, last.distance + THROW_WINDOW_AFTER_METRES + 0.2).ride;
    expect(roundTally(ended.round).expecting).toBe(0);
    expect(nextHouse(ended)).toBeUndefined();
  });
});

describe('a round the rider steers — #1853', () => {
  /** The ride with one bin standing in `stands`, 40 m ahead, and nothing else in the road. */
  function binIn(stands: number): DeliveryRide {
    const ride = started();
    return {
      ...ride,
      obstacles: [{ kind: 'bin', along: 40, stands }],
      obstacleState: startObstacles([{ kind: 'bin', along: 40, stands }]),
    };
  }

  it('places obstacles that stand in a lane, as a ride the rider can steer has', () => {
    const { obstacles } = started();
    expect(obstacles.length).toBeGreaterThan(0);
    const standing = obstacles.filter((obstacle) => obstacle.stands !== undefined);
    expect(standing.length).toBeGreaterThan(0);
    for (const obstacle of standing) expect(LANE_OFFSETS_METRES).toContain(obstacle.stands);
  });

  it('starts in the lane nearest the racing line at the press, and from where the line is', () => {
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 1.5,
      storage: storageOf(),
    });
    expect(ride?.steer).toEqual({ lane: 2, offset: 1.5 });
  });

  it('meets the obstacles at the steered offset: in the bin’s lane a crash, a lane away none', () => {
    // The rider starts on the centre line, lane 1. A bin standing there is hit…
    expect(rideTo(binIn(0), 60).crashes).toBe(1);
    // …a bin a lane to the left is not, until the rider steers into it.
    const left = LANE_OFFSETS_METRES[0] as number;
    expect(rideTo(binIn(left), 60).crashes).toBe(0);
    const steered = binIn(left);
    expect(rideTo({ ...steered, steer: steerToward(steered.steer, 'lane-left') }, 60).crashes).toBe(
      1,
    );
  });

  it('steps the steering on each step that ran, so four in one call move it four steps’ worth', () => {
    const ride = started();
    const pressed = { ...ride, steer: steerToward(ride.steer, 'lane-left') };
    const one = stepDeliveryRide(pressed, { ticks: 1, along: 0.4, speed: SPEED }).ride;
    const four = stepDeliveryRide(pressed, { ticks: 4, along: 1.6, speed: SPEED }).ride;
    const lane = (LANE_OFFSETS_METRES[1] as number) - (LANE_OFFSETS_METRES[0] as number);
    const perStep = (lane * DELIVERY_TICK_SECONDS) / LANE_CHANGE_SECONDS;
    expect(one.steer.offset).toBeCloseTo(-perStep, 9);
    expect(four.steer.offset).toBeCloseTo(-4 * perStep, 9);
    // A frame no step ran on moves it not at all.
    expect(stepDeliveryRide(pressed, { ticks: 0, along: 5, speed: SPEED }).ride.steer).toBe(
      pressed.steer,
    );
  });
});

describe('a crash into a parked car is drawn as one — #2362, the owner’s ruling on PR #2378', () => {
  const CAR = OBSTACLE_KINDS['parked-car'];

  /** The ride in the right-hand lane with one parked car at that lane's kerb, 40 m ahead. */
  function carAhead(): DeliveryRide {
    const ride = started();
    const car: Obstacle = { kind: 'parked-car', along: 40, stands: parkedCarStands('right') };
    const right = LANE_OFFSETS_METRES.length - 1;
    return {
      ...ride,
      obstacles: [car],
      obstacleState: startObstacles([car]),
      steer: { lane: right, offset: LANE_OFFSETS_METRES[right] as number },
    };
  }

  /** The rider's drawn bicycle overlaps the car, along the road and across it. */
  function inside(along: number, offset: number): boolean {
    const stands = parkedCarStands('right');
    return (
      along + RIDER_AHEAD_METRES > 40 - CAR.halfLength &&
      along - RIDER_BEHIND_METRES < 40 + CAR.halfLength &&
      offset + RIDER_HALF_WIDTH_METRES > stands - CAR.halfWidth &&
      offset - RIDER_HALF_WIDTH_METRES < stands + CAR.halfWidth
    );
  }

  it('counts the crash, then never draws the rider inside the car: beside it, still steering for their own lane, and drawn back in it after the car', () => {
    let ride = carAhead();
    let crashes = 0;
    let drawnInside = 0;
    let crashedAt: number | undefined;
    while (ride.along < 60) {
      const stepped = stepDeliveryRide(ride, {
        ticks: 1,
        along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
        speed: SPEED,
      });
      ride = stepped.ride;
      crashes += stepped.crashes;
      if (stepped.crashes > 0) crashedAt = ride.along;
      if (inside(ride.along, ride.steer.offset)) drawnInside += 1;
    }
    expect(crashes).toBe(1);
    expect(crashedAt).toBeDefined();
    expect(drawnInside).toBe(0);
    // Their own lane kept, and once past the car, drawn back in it.
    expect(ride.steer.lane).toBe(LANE_OFFSETS_METRES.length - 1);
    expect(ride.steer.offset).toBe(LANE_OFFSETS_METRES.at(-1));
    expect(ride.score).toBe(0);
  });

  it('draws the held rider at the clearance on every tick beside the car, though the clearance is more than a tick’s lane step — #2396', () => {
    // #2362 held the rider only while one tick's step back toward the kerb lane
    // re-entered the car's own width, so its clearance had to be under that
    // step. #2396 holds by the car's width plus the clearance, so a gap wider
    // than one step holds steady rather than drifting out and snapping back.
    // #2395: a tick's step measured off `stepSteer` itself, from one lane toward the next.
    const from = LANE_OFFSETS_METRES[1] as number;
    const step = Math.abs(
      stepSteer(steerToLane(startSteer(from), 0), DELIVERY_TICK_SECONDS).offset - from,
    );
    expect(step).toBeGreaterThan(0);
    expect(PARKED_CAR_CLEARANCE_METRES).toBeGreaterThan(step);
    const moved =
      parkedCarStands('right') -
      (CAR.halfWidth + RIDER_HALF_WIDTH_METRES + PARKED_CAR_CLEARANCE_METRES);
    let ride = carAhead();
    const offsets: number[] = [];
    while (ride.along < 60) {
      ride = stepDeliveryRide(ride, {
        ticks: 1,
        along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
        speed: SPEED,
      }).ride;
      const beside =
        ride.along + RIDER_AHEAD_METRES > 40 - CAR.halfLength &&
        ride.along - RIDER_BEHIND_METRES < 40 + CAR.halfLength;
      if (ride.obstacleState.crashed[0] === true && beside) offsets.push(ride.steer.offset);
    }
    expect(offsets.length).toBeGreaterThan(5);
    for (const offset of offsets) expect(offset).toBeCloseTo(moved, 9);
  });

  it('scores no second crash from the move-aside: another obstacle beside the car meets the rider in their own lane', () => {
    const ride = carAhead();
    // A bin beside the car where the held rider is met if the move-aside counted, clear of their own lane.
    const stands = parkedCarStands('right');
    const moved = stands - (CAR.halfWidth + RIDER_HALF_WIDTH_METRES + PARKED_CAR_CLEARANCE_METRES);
    const bin: Obstacle = { kind: 'bin', along: 41, stands: moved - 0.15 };
    const lane = LANE_OFFSETS_METRES.at(-1) as number;
    expect(Math.abs(lane - bin.stands)).toBeGreaterThan(
      OBSTACLE_KINDS.bin.halfWidth + RIDER_HALF_WIDTH_METRES,
    );
    const both = [...ride.obstacles, bin];
    const ridden = rideTo({ ...ride, obstacles: both, obstacleState: startObstacles(both) }, 60);
    expect(ridden.ride.obstacleState.crashed).toEqual([true, false]);
    expect(ridden.crashes).toBe(1);
  });

  it('keeps the rider out of it when they steer back in beside it', () => {
    let ride = carAhead();
    while (ride.obstacleState.crashed[0] !== true) {
      ride = stepDeliveryRide(ride, {
        ticks: 1,
        along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
        speed: SPEED,
      }).ride;
    }
    let drawnInside = 0;
    while (ride.along < 60) {
      ride = stepDeliveryRide(
        { ...ride, steer: steerToward(ride.steer, 'lane-right') },
        { ticks: 1, along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS, speed: SPEED },
      ).ride;
      if (inside(ride.along, ride.steer.offset)) drawnInside += 1;
    }
    expect(drawnInside).toBe(0);
  });

  it('moves no rider who is clear of the car, and none at all on a ride with no car', () => {
    // A lane away, the car is passed with the steering untouched.
    const ride = carAhead();
    const middle = { ...ride, steer: { lane: 1, offset: LANE_OFFSETS_METRES[1] as number } };
    const passed = rideTo(middle, 60);
    expect(passed.crashes).toBe(0);
    expect(passed.ride.steer).toEqual(middle.steer);
  });
});

describe('the round’s end — #1816', () => {
  /** Ride the whole round, delivering to every house but the ones in `skip`. */
  function rideRound(skip: ReadonlySet<number>): DeliveryRide {
    let ride = withoutObstacles(started());
    for (const target of ride.throwTargets) {
      if (skip.has(target.position)) continue;
      ride = rideTo(ride, throwPoint(target)).ride;
      ride = rideTo(ride, ride.along + 1, target.side).ride;
    }
    return rideTo(ride, (ride.throwTargets.at(-1)?.along ?? 0) + 20).ride;
  }

  it('ends once every house is settled, and holds that end however the ride goes on', () => {
    const ride = rideRound(new Set([2]));
    expect(roundTally(ride.round)).toMatchObject({ expecting: 0, delivered: 7, missed: 1 });
    expect(ride.outcome).toMatchObject({ delivered: 7, missed: 1, nextHouses: 7 });
    expect(endDeliveryRide(ride)).toBe(ride.outcome);
    // Nothing scores after it: a parcel thrown now, a crash now.
    const later = rideTo(ride, ride.along + 40, 'left');
    expect(later.ride.outcome).toBe(ride.outcome);
    expect(later.ride.score).toBe(ride.score);
  });

  it('ends a round the ride ends first, counting no house the rider has not reached (#1857)', () => {
    const ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    const one = rideTo(rideTo(ride, throwPoint(first)).ride, throwPoint(first) + 12, first.side);
    expect(one.ride.outcome).toBeUndefined();
    const outcome = endDeliveryRide(one.ride);
    expect(outcome).toMatchObject({ delivered: 1, missed: 0, perfect: false });
    // Not perfect, so no house is added; nothing missed, so none is dropped.
    expect(outcome.next).toEqual({ day: 2, houses: FIRST_DAY_HOUSES, score: 1 });
  });

  it('keeps a day-2 round ended after two deliveries and one passed house as just those, read back from the device (#1857)', () => {
    const week: WeekProgress = { day: 2, houses: FIRST_DAY_HOUSES, score: 4 };
    const storage = storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week });
    let ride = withoutObstacles(started(storage));
    expect(ride.week).toEqual(week);
    const [first, second, third, fourth] = ride.throwTargets as [
      ThrowTarget,
      ThrowTarget,
      ThrowTarget,
      ThrowTarget,
    ];
    for (const target of [first, second]) {
      ride = rideTo(ride, throwPoint(target)).ride;
      ride = rideTo(ride, ride.along + 1, target.side).ride;
    }
    // The third house passed with no throw, and the ride ended short of the fourth's window.
    ride = rideTo(ride, third.along + THROW_WINDOW_AFTER_METRES + 2).ride;
    expect(ride.along).toBeLessThan(fourth.along);
    expect(roundTally(ride.round)).toEqual({
      expecting: FIRST_DAY_HOUSES - 3,
      delivered: 2,
      missed: 1,
      score: 2,
    });
    expect(ride.outcome).toBeUndefined();
    const outcome = endDeliveryRide(ride);
    expect(outcome).toMatchObject({ delivered: 2, missed: 1, perfect: false, weekOver: false });
    expect(keepDeliveryWeek(storage, outcome)).toBe(true);
    // Tomorrow, one house fewer for the one missed, and the two delivered scored:
    // no fresh week from the five never reached.
    expect(readDeliveryProgress(storage)).toEqual({
      day: 3,
      houses: FIRST_DAY_HOUSES - 1,
      score: week.score + 2,
    });
  });

  it('counts a house passed with a parcel still in the air as missed when the ride ends (#1857)', () => {
    let ride = withoutObstacles(started());
    const first = ride.throwTargets[0] as ThrowTarget;
    // Thrown from the doorstep's own distance, inside the window but too late
    // to land on it, and the rider past the window before the parcel comes down.
    ride = rideTo(ride, first.along).ride;
    ride = rideTo(ride, first.along + THROW_WINDOW_AFTER_METRES + 0.5, first.side).ride;
    expect(ride.throws.inFlight).toHaveLength(1);
    expect(ride.round.houses[first.position]).toBe('expecting');
    expect(endDeliveryRide(ride)).toMatchObject({ delivered: 0, missed: 1 });
  });

  it('counts no house missed whose widened window the rider is still in when the ride ends (#1857)', () => {
    const ride = withoutObstacles({ ...started(), widerWindows: true });
    const first = ride.throwTargets[0] as ThrowTarget;
    // Past the usual window's closing edge, inside the assist's wider one.
    const along = first.along + THROW_WINDOW_AFTER_METRES + 1;
    expect(along).toBeLessThan(first.along + THROW_WINDOW_AFTER_METRES * ASSISTED_THROW_SCALE);
    const riding = rideTo(ride, along).ride;
    expect(endDeliveryRide(riding)).toMatchObject({ delivered: 0, missed: 0 });
    // Without the assist the same place has closed the window: the house is missed.
    const plain = rideTo(withoutObstacles(started()), along).ride;
    expect(endDeliveryRide(plain)).toMatchObject({ delivered: 0, missed: 1 });
  });

  it('leaves the week as it was when the ride ends before any house is reached (#1857)', () => {
    const week: WeekProgress = { day: 2, houses: FIRST_DAY_HOUSES, score: 4 };
    const storage = storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week });
    const ride = started(storage);
    const first = ride.throwTargets[0] as ThrowTarget;
    const short = rideTo(ride, first.along - 30).ride;
    const outcome = endDeliveryRide(short);
    expect(outcome).toMatchObject({ delivered: 0, missed: 0, weekOver: false });
    expect(keepDeliveryWeek(storage, outcome)).toBe(true);
    expect(readDeliveryProgress(storage)).toEqual(week);
  });

  it('keeps the next day’s counts, which a fresh reader of the device reads back', () => {
    const storage = storageOf();
    const ride = rideRound(new Set([2]));
    expect(keepDeliveryWeek(storage, endDeliveryRide(ride))).toBe(true);
    expect(readDeliveryProgress(storage)).toEqual({ day: 2, houses: 7, score: 7 });
    expect([...storage.items.keys()]).toEqual([DELIVERY_PROGRESS_STORAGE_KEY]);
  });

  it('flies every parcel within its flight, so a miss waits a bounded time', () => {
    expect(PARCEL_FLIGHT_TICKS * DELIVERY_TICK_SECONDS).toBeLessThan(2);
  });
});

describe('a round on a built-in level — #2362, ADR 0065', () => {
  // More houses than the week's, so the round is seen to be the level's, and
  // obstacles as dense as a level may ask, so a round this short has some.
  const LEVEL = {
    houses: FIRST_DAY_HOUSES + 2,
    hazardsPerKilometre: { static: 4, moving: 0 },
    lengthMetres: 3000,
    id: 'test-level',
  } as const;

  function onLevel(storage = storageOf()): DeliveryRide {
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage,
      level: LEVEL,
    });
    if (ride === undefined) throw new Error('the town gave no round');
    return ride;
  }

  it('sizes a level’s most from the level’s stated length, never the road measured (round 6)', () => {
    // The town's road is far longer than half a kilometre; a level stating 500 m at 4 a km
    // may place at most 2, where the road measured would allow 6 or more.
    expect(town.profile.totalDistance).toBeGreaterThan(1_500);
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage: storageOf(),
      level: { ...LEVEL, hazardsPerKilometre: { static: 4, moving: 0 }, lengthMetres: 500 },
    });
    const last = ride?.throwTargets.at(-1)?.along ?? 0;
    // A span long enough that its own density would place more than two.
    expect(Math.ceil((last / 1000) * 4)).toBeGreaterThan(2);
    expect(ride?.obstacles).toHaveLength(2);
  });

  it('rides the level’s houses, not the week’s, and stands every obstacle', () => {
    const week: WeekProgress = { day: 3, houses: FIRST_DAY_HOUSES, score: 2 };
    const ride = onLevel(storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week }));
    expect(ride.targets).toHaveLength(LEVEL.houses);
    expect(ride.round.dayHouses).toBe(LEVEL.houses);
    expect(ride.onLevel).toBe(true);
    expect(ride.obstacles.length).toBeGreaterThan(0);
    for (const obstacle of ride.obstacles) {
      expect(obstacle.stands).toBeDefined();
      expect(['parked-car', 'bin']).toContain(obstacle.kind);
    }
    // A rider's own route is the week's round, as before.
    expect(started().onLevel).toBe(false);
    expect(started().targets).toHaveLength(FIRST_DAY_HOUSES);
  });

  it('moves no moving hazard, and scores no crash, on a step the simulation did not run — #2364', () => {
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage: storageOf(),
      level: { ...LEVEL, hazardsPerKilometre: { static: 0, moving: 4 } },
    });
    if (ride === undefined) throw new Error('the town gave no round');
    const index = ride.obstacles.findIndex(
      (obstacle) => obstacle.kind === 'oncoming-rider' && obstacle.to !== undefined,
    );
    expect(ride.obstacles.every((obstacle) => MOVING_HAZARD_KINDS.includes(obstacle.kind))).toBe(
      true,
    );
    expect(index).toBeGreaterThanOrEqual(0);
    const hazard = ride.obstacles[index] as Obstacle;
    // Ridden in its lane until it is set going and coming on, well short of it.
    const lane = LANE_OFFSETS_METRES.indexOf(hazard.to as number);
    let riding = withoutOthers(steered(ride, lane), index);
    riding = rideTo(riding, hazard.along - MOVING_HAZARD_SIGHT_METRES + 20).ride;
    const started = riding.obstacleState.startedAt[0];
    expect(started).toBeDefined();
    const seconds = (riding.obstacleState.tick - (started ?? 0)) * DELIVERY_TICK_SECONDS;
    const where = obstacleAlong(hazard, seconds);
    expect(where).toBeLessThan(hazard.along);
    // Paused: many frames, the odometer handed on, and no step run.
    let paused = riding;
    for (let frame = 0; frame < 400; frame += 1) {
      const stepped = stepDeliveryRide(paused, {
        ticks: 0,
        along: hazard.along + frame,
        speed: 8,
      });
      expect(stepped.crashes).toBe(0);
      paused = stepped.ride;
    }
    expect(paused).toBe(riding);
    expect(paused.obstacleState.crashed).toStrictEqual([false]);
    expect(obstacleAlong(hazard, seconds)).toBe(where);
    expect(obstacleAcross(hazard, seconds)).toBe(hazard.to);
    // Ridden on, it comes on and is met: a crash, which the pause had not scored.
    expect(rideTo(paused, hazard.along).crashes).toBe(1);
  });

  it('meets a slow car ahead where the rider is DRAWN: one crash, both stopped together, the rider at its road side until past it — #4556, ADR 0114 D-10.3', () => {
    const car: Obstacle = {
      kind: 'slow-car',
      along: 300,
      from: 'right',
      to: SLOW_CAR_LANE_METRES,
      pace: 0.4,
    };
    const roadSide =
      SLOW_CAR_LANE_METRES -
      OBSTACLE_KINDS['slow-car'].halfWidth -
      RIDER_HALF_WIDTH_METRES -
      PARKED_CAR_CLEARANCE_METRES;
    const end = obstacleReach(car).to;
    const ridden = (obstacles: readonly Obstacle[], lane: number) => {
      let ride: DeliveryRide = {
        ...steered(withoutObstacles(started()), lane),
        obstacles,
        obstacleState: startObstacles(obstacles),
      };
      const scores = { crashes: 0, stopped: 0, beside: 0 };
      let held: number | undefined;
      while (ride.along < end + 10) {
        const stepped = stepDeliveryRide(ride, {
          ticks: 1,
          along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS,
          speed: SPEED,
        });
        ride = stepped.ride;
        scores.crashes += stepped.crashes;
        const since = sinceSetGoing(car, 0, ride.obstacleState, ride.along);
        if (obstacles.length === 0 || since === undefined) continue;
        const at = obstacleAlong(car, since);
        if (ride.stopSeconds > 0) {
          // Down, the rider does not move, and so neither does the car, while the ride goes on.
          held ??= at;
          expect(at).toBe(held);
          scores.stopped += 1;
        }
        const half = OBSTACLE_KINDS['slow-car'].halfLength;
        if (ride.obstacleState.crashed[0] !== true) continue;
        if (ride.along + RIDER_AHEAD_METRES <= at - half) continue;
        if (ride.along - RIDER_BEHIND_METRES >= at + half) continue;
        scores.beside += 1;
        expect(ride.steer.offset).toBeCloseTo(roadSide, 9);
        expect(ride.steer.lane).toBe(lane);
      }
      return { ...scores, ride };
    };
    const hit = ridden([car], 2);
    expect(hit.crashes).toBe(1);
    expect(hit.stopped).toBeGreaterThan(20);
    expect(hit.beside).toBeGreaterThan(hit.stopped);
    // Eased back to the lane they steer to, once past it.
    expect(hit.ride.steer.offset).toBe(LANE_OFFSETS_METRES[2]);
    // The ride itself never stopped: a crash is a drawing (ADR 0094 D-2).
    expect(hit.ride.rideAlong).toBeGreaterThanOrEqual(hit.ride.along);
    // Passed in the middle lane, it costs and moves nothing.
    const past = ridden([car], 1);
    expect([past.crashes, past.stopped]).toEqual([0, 0]);
    expect(past.ride.steer.offset).toBe(LANE_OFFSETS_METRES[1]);
  });

  it('places no obstacle with the assist at none', () => {
    const assist: DeliveryAssist = { obstacles: 'none', widerWindows: false, noFail: false };
    const ride = onLevel(storageOf({ [DELIVERY_ASSIST_STORAGE_KEY]: assist }));
    expect(ride.obstacles).toEqual([]);
    expect(onLevel().obstacles.length).toBeGreaterThan(0);
  });

  it('keeps nothing of the week when it ends, read back from the device (D-9.3)', () => {
    const week: WeekProgress = { day: 2, houses: FIRST_DAY_HOUSES, score: 4 };
    const storage = storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week });
    const ride = withoutObstacles(onLevel(storage));
    const ended = endDeliveryRide(rideTo(ride, town.profile.totalDistance - 1).ride);
    expect(ended.missed).toBeGreaterThan(0);
    expect(keepDeliveryWeek(storage, ended, ride)).toBe(false);
    expect(readDeliveryProgress(storage)).toEqual(week);
    // The week's own round is kept, as before.
    const own = started(storage);
    expect(keepDeliveryWeek(storage, endDeliveryRide(own), own)).toBe(true);
  });

  describe('keeps the level finished when its round reaches its end — #2363, ADR 0065 D-9', () => {
    /** The round ridden to its own end: past every house's window, with every house settled. */
    function finished(ride: DeliveryRide): DeliveryRide {
      const end = rideTo(ride, town.profile.totalDistance - 1).ride;
      expect(end.outcome).toBeDefined();
      return end;
    }

    it('keeps its id, read back from the device, and the week as it was (D-9.2, D-9.3)', () => {
      const week: WeekProgress = { day: 4, houses: FIRST_DAY_HOUSES, score: 6 };
      const storage = storageOf({ [DELIVERY_PROGRESS_STORAGE_KEY]: week });
      const weekBefore = readDeliveryProgress(storage);
      const ride = finished(withoutObstacles(onLevel(storage)));
      expect(ride.levelId).toBe(LEVEL.id);
      expect(keepDeliveryWeek(storage, ride.outcome as RoundOutcome, ride)).toBe(false);
      expect(keepLevelFinished(storage, ride)).toBe(true);
      expect(readLevelProgress(storage)).toStrictEqual({ finished: [LEVEL.id] });
      expect(readDeliveryProgress(storage)).toStrictEqual(weekBefore);
      expect(readDeliveryProgress(storage)).toStrictEqual(week);
    });

    it('counts a round ridden with the assisted setting on (D-9.1, the owner’s answer to Q2)', () => {
      const assist: DeliveryAssist = { obstacles: 'fewer', widerWindows: true, noFail: true };
      const storage = storageOf({ [DELIVERY_ASSIST_STORAGE_KEY]: assist });
      const ride = finished(withoutObstacles(onLevel(storage)));
      expect(ride.widerWindows).toBe(true);
      expect(ride.round.assisted).toBe(true);
      expect(keepLevelFinished(storage, ride)).toBe(true);
      expect(readLevelProgress(storage).finished).toStrictEqual([LEVEL.id]);
    });

    it('finishes nothing on a ride ended before the round’s end', () => {
      const storage = storageOf();
      const ride = rideTo(withoutObstacles(onLevel(storage)), 10).ride;
      expect(ride.outcome).toBeUndefined();
      endDeliveryRide(ride);
      expect(keepLevelFinished(storage, ride)).toBe(false);
      expect(readLevelProgress(storage)).toStrictEqual(NO_LEVEL_FINISHED);
      expect(storage.items.has(LEVEL_PROGRESS_STORAGE_KEY)).toBe(false);
    });

    it('finishes no level on a rider’s own route', () => {
      const storage = storageOf();
      const own = finished(withoutObstacles(started(storage)));
      expect(own.levelId).toBeUndefined();
      expect(keepLevelFinished(storage, own)).toBe(false);
      expect(storage.items.has(LEVEL_PROGRESS_STORAGE_KEY)).toBe(false);
    });
  });
});

describe('a level’s own throw window — #2931, ADR 0065 D-4.1', () => {
  /** Narrower than the throw's own at both edges: 10 m before a house and half a metre past it. */
  const NARROW = { beforeMetres: 10, afterMetres: 0.5 } as const;
  const LEVEL = {
    houses: FIRST_DAY_HOUSES,
    hazardsPerKilometre: { static: 0, moving: 0 },
    lengthMetres: 2_000,
    id: 'test-level',
    throwWindow: NARROW,
  } as const;

  function onLevel(storage = storageOf()): DeliveryRide {
    const ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage,
      level: LEVEL,
    });
    if (ride === undefined) throw new Error('the town gave no round');
    return withoutObstacles(ride);
  }

  /**
   * Thrown from `short` metres before the round's first house, at the speed
   * that carries the parcel exactly onto its step, and ridden on at that speed
   * until the parcel is down: what the round made of it.
   */
  function thrownFrom(ride: DeliveryRide, short: number): DeliveryRide {
    const first = ride.throwTargets[0] as ThrowTarget;
    const speed =
      short /
      ((CARRIAGEWAY_HALF_WIDTH_METRES + first.clear) / PARCEL_THROW_SPEED_METRES_PER_SECOND);
    const aimed = rideTo(ride, first.along - short).ride;
    let now = stepDeliveryRide(aimed, {
      ticks: 1,
      along: aimed.rideAlong + speed * DELIVERY_TICK_SECONDS,
      speed,
      throwTo: first.side,
    }).ride;
    expect(now.throws.inFlight).toHaveLength(1);
    while (now.throws.inFlight.length > 0) {
      now = stepDeliveryRide(now, {
        ticks: 1,
        along: now.rideAlong + speed * DELIVERY_TICK_SECONDS,
        speed,
      }).ride;
    }
    return now;
  }

  it('starts a level’s round with its file’s window, and a rider’s own route with the throw’s', () => {
    expect(onLevel().throwWindow).toStrictEqual(NARROW);
    expect(started().throwWindow).toStrictEqual(DEFAULT_THROW_WINDOW);
    expect(DEFAULT_THROW_WINDOW).toStrictEqual({
      beforeMetres: THROW_WINDOW_BEFORE_METRES,
      afterMetres: THROW_WINDOW_AFTER_METRES,
    });
  });

  it('delivers on a level only from inside its window, and on a rider’s own route as before', () => {
    const level = onLevel();
    const first = level.throwTargets[0] as ThrowTarget;
    // Just outside the level's opening edge: the parcel lands on the step, and is wasted.
    const early = thrownFrom(level, NARROW.beforeMetres + 0.5);
    expect(early.round.houses[first.position]).toBe('missed');
    expect(early.score).toBe(0);
    // Just inside it: a delivery.
    const inside = thrownFrom(level, NARROW.beforeMetres - 0.5);
    expect(inside.round.houses[first.position]).toBe('delivered');
    expect(inside.score).toBe(1);
    // A rider's own route keeps the throw's own window: the same early throw delivers, as one
    // from just inside the default's opening edge does, and one from just outside it does not.
    const own = withoutObstacles(started());
    const ownFirst = own.throwTargets[0] as ThrowTarget;
    for (const short of [NARROW.beforeMetres + 0.5, THROW_WINDOW_BEFORE_METRES - 0.5]) {
      expect(thrownFrom(own, short).round.houses[ownFirst.position], `${String(short)} m`).toBe(
        'delivered',
      );
    }
    expect(
      thrownFrom(own, THROW_WINDOW_BEFORE_METRES + 0.5).round.houses[ownFirst.position],
    ).not.toBe('delivered');
  });

  it('counts a house missed where the level’s window closes, and the assist scales that edge', () => {
    const level = onLevel();
    const first = level.throwTargets[0] as ThrowTarget;
    const atClose = rideTo(level, first.along + NARROW.afterMetres).ride;
    expect(atClose.round.houses[first.position]).toBe('expecting');
    const past = rideTo(atClose, first.along + NARROW.afterMetres + 0.2).ride;
    expect(past.round.houses[first.position]).toBe('missed');
    // A rider's own route, at the same place, is still inside its house's window.
    const own = withoutObstacles(started());
    const ownFirst = own.throwTargets[0] as ThrowTarget;
    const ownPast = rideTo(own, ownFirst.along + NARROW.afterMetres + 0.2).ride;
    expect(ownPast.round.houses[ownFirst.position]).toBe('expecting');
    // The assist's wider windows, read from the device, scale the level's closing edge.
    const assist: DeliveryAssist = { obstacles: 'normal', widerWindows: true, noFail: false };
    const wider = onLevel(storageOf({ [DELIVERY_ASSIST_STORAGE_KEY]: assist }));
    const scaled = NARROW.afterMetres * ASSISTED_THROW_SCALE;
    expect(scaled).toBeLessThan(THROW_WINDOW_AFTER_METRES * ASSISTED_THROW_SCALE);
    const inWider = rideTo(wider, first.along + scaled - 0.1).ride;
    expect(inWider.round.houses[first.position]).toBe('expecting');
    expect(rideTo(inWider, first.along + scaled + 0.2).ride.round.houses[first.position]).toBe(
      'missed',
    );
    // The ride's end counts it the same way.
    expect(endDeliveryRide(rideTo(level, first.along + NARROW.afterMetres + 0.2).ride).missed).toBe(
      1,
    );
    expect(endDeliveryRide(rideTo(level, first.along + NARROW.afterMetres).ride).missed).toBe(0);
  });

  it('ends a ride past the level’s closing edge with its house missed, a parcel thrown from inside still in the air', () => {
    const level = onLevel();
    const first = level.throwTargets[0] as ThrowTarget;
    const seconds =
      (CARRIAGEWAY_HALF_WIDTH_METRES + first.clear) / PARCEL_THROW_SPEED_METRES_PER_SECOND;
    // Thrown from inside the level's window, slowly enough that it is still in the air when the
    // rider is 0.7 m past the house: past the level's closing edge, inside the throw's own.
    const short = NARROW.beforeMetres - 0.5;
    const past = first.along + 0.7;
    expect(past - first.along).toBeGreaterThan(NARROW.afterMetres);
    expect(past - first.along).toBeLessThan(THROW_WINDOW_AFTER_METRES);
    const speed = (short + 2) / seconds;
    const aimed = rideTo(level, first.along - short).ride;
    const riding = rideTo(aimed, past, first.side, speed).ride;
    // The step waits for the parcel thrown from inside the window, so the house is not yet counted.
    expect(riding.throws.inFlight).toHaveLength(1);
    expect(riding.round.houses[first.position]).toBe('expecting');
    // The ride ends here: the parcel cannot land, and the level's window has closed behind it.
    expect(endDeliveryRide(riding)).toMatchObject({ delivered: 0, missed: 1 });
  });

  it('waits for no parcel thrown from outside the level’s window before counting its house missed', () => {
    const level = onLevel();
    const first = level.throwTargets[0] as ThrowTarget;
    const seconds =
      (CARRIAGEWAY_HALF_WIDTH_METRES + first.clear) / PARCEL_THROW_SPEED_METRES_PER_SECOND;
    // Thrown half a metre outside the level's opening edge, at a speed that brings it to the
    // step's depth within the catch radius: inside the throw's own window, it would be caught.
    const short = NARROW.beforeMetres + 0.5;
    const speed = (short - 0.5) / seconds;
    const aimed = rideTo(level, first.along - short).ride;
    const thrown = rideTo(aimed, first.along + NARROW.afterMetres + 0.2, first.side, speed).ride;
    // Still in the air past the level's closing edge, and the house is missed now, not when it lands.
    expect(thrown.throws.inFlight).toHaveLength(1);
    expect(thrown.round.houses[first.position]).toBe('missed');
    // The same throw on a rider's own route is a delivery.
    const own = withoutObstacles(started());
    const ownFirst = own.throwTargets[0] as ThrowTarget;
    const ownSpeed =
      (short - 0.5) /
      ((CARRIAGEWAY_HALF_WIDTH_METRES + ownFirst.clear) / PARCEL_THROW_SPEED_METRES_PER_SECOND);
    const ownAimed = rideTo(own, ownFirst.along - short).ride;
    const ownThrown = rideTo(ownAimed, ownFirst.along + 2, ownFirst.side, ownSpeed).ride;
    expect(ownThrown.round.houses[ownFirst.position]).toBe('delivered');
  });

  it('counts the next house down to where the level’s window opens, not the throw’s', () => {
    const level = onLevel();
    const first = level.targets[0] as DeliveryTarget;
    expect(nextHouse(level)?.metres).toBeCloseTo(first.distance - NARROW.beforeMetres, 6);
    // Inside the throw's own window and short of the level's: still a distance.
    const short = rideTo(level, first.distance - NARROW.beforeMetres - 3).ride;
    expect(nextHouse(short)?.metres).toBeCloseTo(3, 6);
    const own = withoutObstacles(started());
    const ownFirst = own.targets[0] as DeliveryTarget;
    expect(nextHouse(rideTo(own, ownFirst.distance - NARROW.beforeMetres - 3).ride)?.metres).toBe(
      0,
    );
    // At the level's opening edge, nought.
    expect(nextHouse(rideTo(level, first.distance - NARROW.beforeMetres).ride)?.metres).toBe(0);
  });

  it('resolves a throw at the next house past the level’s closing edge, as the throw control asks — #1810', () => {
    /** The round with its second house turned to the other side, so the two are told apart. */
    const apart = (ride: DeliveryRide): DeliveryRide => {
      const [first, second] = ride.throwTargets as [ThrowTarget, ThrowTarget];
      const other = first.side === 'left' ? 'right' : 'left';
      return { ...ride, throwTargets: [first, { ...second, side: other }] };
    };
    // The first house still expecting a parcel, the rider just past the level's closing edge.
    const level = apart(onLevel());
    const [first, second] = level.throwTargets as [ThrowTarget, ThrowTarget];
    const past = { ...level, along: first.along + NARROW.afterMetres + 0.1 };
    expect(past.round.houses[first.position]).toBe('expecting');
    expect(throwSideOn(past, 'next-house')).toBe(second.side);
    expect(throwSideOn({ ...level, along: first.along + NARROW.afterMetres }, 'next-house')).toBe(
      first.side,
    );
    // A rider's own route, the same way past its house, still throws at it.
    const own = apart(withoutObstacles(started()));
    const ownFirst = own.throwTargets[0] as ThrowTarget;
    expect(
      throwSideOn({ ...own, along: ownFirst.along + NARROW.afterMetres + 0.1 }, 'next-house'),
    ).toBe(ownFirst.side);
    expect(throwSideOn(past, 'left')).toBe('left');
  });

  /** The shipped levels' rounds, read from their files as the app reads them. */
  const SHIPPED = readdirSync(fileURLToPath(new URL('./levels/data/', import.meta.url)))
    .filter((name) => name.endsWith('.json'))
    .map((name) =>
      parseLevelFile(
        JSON.parse(
          readFileSync(
            join(fileURLToPath(new URL('./levels/data/', import.meta.url)), name),
            'utf8',
          ),
        ),
        name.slice(0, -5),
      ),
    );

  it('reaches the deepest step a round may pick from every shipped level’s window, at the fastest avoidable speed', () => {
    expect(SHIPPED).toHaveLength(6);
    // A parcel to the deepest step flies the whole flight, carried on at the rider's speed.
    const carried = AVOIDABLE_FASTEST_METRES_PER_SECOND * PARCEL_FLIGHT_SECONDS;
    expect(TARGET_MOST_FROM_ROAD_METRES / PARCEL_THROW_SPEED_METRES_PER_SECOND).toBeCloseTo(
      PARCEL_FLIGHT_SECONDS,
      9,
    );
    for (const file of SHIPPED) {
      expect(file.round.throwWindow.beforeMetres, file.id).toBeGreaterThanOrEqual(
        carried - TARGET_CATCH_RADIUS_METRES,
      );
    }
  });

  for (const speed of [AVOIDABLE_SLOWEST_METRES_PER_SECOND, AVOIDABLE_FASTEST_METRES_PER_SECOND]) {
    it(`delivers every house on every shipped level, thrown on time at ${String(speed)} m/s with its own window`, () => {
      for (const file of SHIPPED) {
        const ride = startDeliveryRide({
          buildings: town.buildings,
          profile: town.profile,
          origin: town.origin,
          riderDistance: 0,
          lineOffset: 0,
          storage: storageOf(),
          level: { ...file.round, lengthMetres: file.lengthMetres, id: file.id },
        });
        if (ride === undefined) throw new Error('the town gave no round');
        expect(ride.throwWindow, file.id).toStrictEqual(file.round.throwWindow);
        let now = withoutObstacles(ride);
        for (const target of ride.throwTargets) {
          now = rideTo(now, throwPoint(target, speed), undefined, speed).ride;
          now = rideTo(
            now,
            now.along + speed * PARCEL_FLIGHT_SECONDS + 0.1,
            target.side,
            speed,
          ).ride;
          expect(
            now.round.houses[target.position],
            `${file.id}, house ${String(target.position)}`,
          ).toBe('delivered');
        }
        expect(now.outcome?.delivered, file.id).toBe(ride.throwTargets.length);
      }
    });
  }
});

describe('a crash stops the drawn rider, on a second distance the trainer never reads — #3021, ADR 0094', () => {
  /** The round with a bin standing in the rider's lane, `ahead` metres on from where they are drawn. */
  function binAhead(ride: DeliveryRide, ahead: number): DeliveryRide {
    const bin: Obstacle = { kind: 'bin', along: ride.along + ahead, stands: ride.steer.offset };
    return {
      ...ride,
      obstacles: [...ride.obstacles, bin],
      obstacleState: {
        tick: ride.obstacleState.tick,
        startedAt: [...ride.obstacleState.startedAt, undefined],
        crashed: [...ride.obstacleState.crashed, false],
      },
    };
  }

  /** One tick at `speed`, the odometer handed on as `GameView` hands it. */
  function tick(
    ride: DeliveryRide,
    speed = SPEED,
    throwTo?: 'left' | 'right',
  ): ReturnType<typeof stepDeliveryRide> {
    return stepDeliveryRide(ride, {
      ticks: 1,
      along: ride.rideAlong + speed * DELIVERY_TICK_SECONDS,
      speed,
      ...(throwTo === undefined ? {} : { throwTo }),
    });
  }

  /** Ridden a tick at a time at `speed` until a crash is counted: the ride on that tick. */
  function toCrash(ride: DeliveryRide, speed = SPEED): DeliveryRide {
    let now = ride;
    for (let ticks = 0; ticks < 2_000; ticks += 1) {
      const stepped = tick(now, speed);
      now = stepped.ride;
      if (stepped.crashes > 0) return now;
    }
    throw new Error('no crash');
  }

  /** `count` ticks on at `speed`. */
  function ticksOn(ride: DeliveryRide, count: number, speed = SPEED): DeliveryRide {
    let now = ride;
    for (let each = 0; each < count; each += 1) now = tick(now, speed).ride;
    return now;
  }

  const STOP_TICKS = Math.round(CRASH_STOP_SECONDS / DELIVERY_TICK_SECONDS);
  const road = (): DeliveryRide => withoutObstacles(started());

  it('stops for the crash’s own 3 s, getting back on included, with B by D-2.5’s rule and P = 25 % — #3022', () => {
    expect(CRASH_STOP_SECONDS).toBe(CRASH_SECONDS);
    expect(CRASH_STOP_SECONDS).toBeCloseTo(3, 9);
    expect(STOP_TICKS).toBe(60);
    // D-2.5: 12 m/s × 3 s = 36 m, rounded up to the next 5 m.
    expect(CRASH_OFFSET_BOUND_METRES).toBe(40);
    expect(CRASH_PAYOUT_SHARE).toBe(0.25);
    expect(payoutSpeed(8)).toBe(10);
    expect(payoutSpeed(11)).toBe(AVOIDABLE_FASTEST_METRES_PER_SECOND);
    expect(payoutSpeed(13)).toBe(13);
    expect(payoutSpeed(0)).toBe(0);
  });

  it('starts every round level with the ride, and a ride with no crash stays level (D-2)', () => {
    const ride = road();
    expect(ride).toMatchObject({ crashOffset: 0, crashOffsetBefore: 0, stopSeconds: 0 });
    const ridden = rideTo(ride, 200).ride;
    expect(ridden.crashOffset).toBe(0);
    expect(ridden.along).toBe(ridden.rideAlong);
  });

  it('holds the drawn rider where they crashed for CRASH_STOP_SECONDS, the ride distance handed on untouched (D-2.4, D-3.1)', () => {
    const crashed = toCrash(binAhead(road(), 20));
    expect(crashed.stopSeconds).toBe(CRASH_STOP_SECONDS);
    const held = crashed.along;
    let now = crashed;
    for (let each = 1; each <= STOP_TICKS; each += 1) {
      const handed = now.rideAlong + SPEED * DELIVERY_TICK_SECONDS;
      now = tick(now).ride;
      // The odometer is the simulation's, exactly as handed in; the drawing holds.
      expect(now.rideAlong).toBe(handed);
      expect(now.along).toBeCloseTo(held, 9);
      expect(now.crashOffset).toBeCloseTo(held - now.rideAlong, 9);
      // A frame no step ran on steps nothing, so a pause changes neither distance (D-3.4).
      const paused = stepDeliveryRide(now, { ticks: 0, along: now.rideAlong + 50, speed: SPEED });
      expect(paused.ride).toBe(now);
    }
    expect(now.stopSeconds).toBe(0);
    expect(now.crashOffset).toBeCloseTo(-SPEED * CRASH_STOP_SECONDS, 9);
    // Back on: the next step moves the drawn rider.
    expect(tick(now).ride.along).toBeGreaterThan(held + 0.1);
  });

  it('ends the stop at the bound, the drawn rider moving with the ride, and waits there above 12 m/s (D-3.2, D-4.3)', () => {
    const fast = 15;
    let now = toCrash(binAhead(road(), 40), fast);
    let ticks = 0;
    while (now.stopSeconds > 0) {
      now = tick(now, fast).ride;
      ticks += 1;
      expect(now.crashOffset).toBeGreaterThanOrEqual(-CRASH_OFFSET_BOUND_METRES);
    }
    // 40 m at 0.75 m a tick: the stop ended at the bound, short of its 60 ticks.
    expect(ticks).toBe(Math.ceil(CRASH_OFFSET_BOUND_METRES / (fast * DELIVERY_TICK_SECONDS)));
    expect(ticks).toBeLessThan(STOP_TICKS);
    expect(now.crashOffset).toBe(-CRASH_OFFSET_BOUND_METRES);
    // Faster than every hazard is proved avoidable at: no payout, the offset waits.
    const on = tick(now, fast).ride;
    expect(on.along - now.along).toBeCloseTo(fast * DELIVERY_TICK_SECONDS, 9);
    expect(on.crashOffset).toBe(-CRASH_OFFSET_BOUND_METRES);
    // Slower, it is paid out.
    expect(tick(on, SPEED).ride.crashOffset).toBeGreaterThan(-CRASH_OFFSET_BOUND_METRES);
  });

  it('pays the banked distance out a quarter faster than the ride, in 12 s at a steady speed (D-4.1, D-4.2)', () => {
    let now = ticksOn(toCrash(binAhead(road(), 20)), STOP_TICKS);
    expect(now.crashOffset).toBeCloseTo(-SPEED * CRASH_STOP_SECONDS, 9);
    let ticks = 0;
    while (now.crashOffset < 0) {
      const next = tick(now).ride;
      if (next.crashOffset < 0) {
        expect(next.along - now.along).toBeCloseTo(payoutSpeed(SPEED) * DELIVERY_TICK_SECONDS, 9);
      }
      now = next;
      ticks += 1;
    }
    expect(now.crashOffset).toBe(0);
    expect(ticks * DELIVERY_TICK_SECONDS).toBeCloseTo(CRASH_STOP_SECONDS / CRASH_PAYOUT_SHARE, 1);
    // Level from there: the drawn rider rides with the ride.
    const level = ticksOn(now, 20);
    expect(level.along).toBe(level.rideAlong);
  });

  it('never draws the payout past the fastest avoidable speed (D-4.3)', () => {
    const near = 11;
    let paying = ticksOn(toCrash(binAhead(road(), 30), near), STOP_TICKS, near);
    for (let each = 0; each < 20; each += 1) {
      const next = tick(paying, near).ride;
      expect(next.along - paying.along).toBeCloseTo(
        AVOIDABLE_FASTEST_METRES_PER_SECOND * DELIVERY_TICK_SECONDS,
        9,
      );
      paying = next;
    }
  });

  it('starts a new stop from the offset as it stands on a crash during the payout (D-4.4)', () => {
    const paying = ticksOn(toCrash(binAhead(road(), 20)), STOP_TICKS + 10);
    expect(paying.crashOffset).toBeLessThan(-10);
    const again = toCrash(binAhead(paying, 5));
    expect(again.stopSeconds).toBe(CRASH_STOP_SECONDS);
    const from = again.crashOffset;
    expect(from).toBeLessThan(-12);
    expect(tick(again).ride.crashOffset).toBeCloseTo(from - SPEED * DELIVERY_TICK_SECONDS, 9);
    // And the bound ends it: over 12 m banked and 14.4 m more is past 25.
    let ended = again;
    let ticks = 0;
    while (ended.stopSeconds > 0) {
      ended = tick(ended).ride;
      ticks += 1;
    }
    expect(ticks).toBeLessThan(STOP_TICKS);
    expect(ended.crashOffset).toBe(-CRASH_OFFSET_BOUND_METRES);
  });

  it('takes no throw while the rider is down, and the next once they are up (D-3.3)', () => {
    const crashed = toCrash(binAhead(road(), 20));
    const refused = tick(crashed, SPEED, 'left');
    expect(refused.thrown).toBe(false);
    expect(refused.ride.throws.inFlight).toEqual([]);
    const up = ticksOn(refused.ride, STOP_TICKS);
    expect(up.stopSeconds).toBe(0);
    expect(tick(up, SPEED, 'left').thrown).toBe(true);
  });

  it('lands a parcel thrown before the crash where it would have landed with no crash (D-3.3)', () => {
    const plain = road();
    const withBin = binAhead(plain, 20);
    // How many ticks the bin is met on, and a parcel thrown four before that.
    let crashTicks = 1;
    for (let now = withBin; ; crashTicks += 1) {
      const stepped = tick(now);
      if (stepped.crashes > 0) break;
      now = stepped.ride;
    }
    const flight = (ride: DeliveryRide): DeliveryRide => {
      const thrown = tick(ticksOn(ride, crashTicks - 4), SPEED, 'right').ride;
      expect(thrown.throws.inFlight).toHaveLength(1);
      return ticksOn(thrown, PARCEL_FLIGHT_TICKS + 1);
    };
    const crashed = flight(withBin);
    const clear = flight(plain);
    expect(crashed.stopSeconds).toBeGreaterThan(0);
    expect(crashed.changes.filter((each) => each !== 'delivery')).toHaveLength(1);
    expect(crashed.throws.inFlight).toEqual([]);
    expect(crashed.round).toEqual(clear.round);
    expect(crashed.throws).toEqual(clear.throws);
  });

  it('counts no contact while the rider is down, then or later (D-3.3)', () => {
    const crashed = toCrash(binAhead(road(), 20));
    expect(crashed.changes).toHaveLength(1);
    // A second bin standing where the held rider lies: met while they are down.
    const down = tick(binAhead(crashed, 0.5));
    expect(down.crashes).toBe(0);
    expect(down.ride.obstacleState.crashed).toEqual([true, true]);
    const later = rideTo(down.ride, down.ride.rideAlong + 60);
    expect(later.crashes).toBe(0);
    expect(later.ride.changes).toHaveLength(1);
  });

  it('misses no house the stop holds the rider short of while the ride passes it, and counts down from where they are drawn (D-3.3, D-4.5, D-6.3)', () => {
    const ride = road();
    const first = ride.throwTargets[0] as ThrowTarget;
    const closes = first.along + THROW_WINDOW_AFTER_METRES;
    // Ridden to a bin met about 5 m before the first house's window closes.
    const to = closes - 5 - RIDER_AHEAD_METRES - OBSTACLE_KINDS.bin.halfLength - 20;
    const crashed = toCrash(binAhead(rideTo(ride, to).ride, 20));
    expect(crashed.along).toBeLessThan(closes);
    const counted = nextHouse(crashed);
    const held = ticksOn(crashed, STOP_TICKS);
    // The ride is past the window's close; the drawn rider is not, and the house is not missed.
    expect(held.rideAlong).toBeGreaterThan(closes);
    expect(held.round.houses[first.position]).toBe('expecting');
    expect(nextHouse(held)).toEqual(counted);
    // A ride that ends here ends its round at the drawn distance: not missed (D-4.5).
    expect(endDeliveryRide(held).missed).toBe(0);
    // The control: the same odometer with no crash has missed it.
    expect(rideTo(ride, held.rideAlong).ride.round.houses[first.position]).toBe('missed');
    // And once the drawn rider is past the close, it is missed.
    const past = rideTo(held, held.rideAlong + 20).ride;
    expect(past.along).toBeGreaterThan(closes);
    expect(past.round.houses[first.position]).toBe('missed');
  });

  it('stops the rider with the assisted setting on (D-8)', () => {
    const assist: DeliveryAssist = { widerWindows: true, obstacles: 'normal', noFail: true };
    const assisted = withoutObstacles(
      started(storageOf({ [DELIVERY_ASSIST_STORAGE_KEY]: assist })),
    );
    expect(assisted.round.assisted).toBe(true);
    const held = ticksOn(toCrash(binAhead(assisted, 20)), STOP_TICKS);
    expect(held.crashOffset).toBeCloseTo(-SPEED * CRASH_STOP_SECONDS, 9);
  });

  it('draws the rider between the last two steps’ offsets, as `drawnAt` blends the ride (D-6.1)', () => {
    const ride = { crashOffset: -4, crashOffsetBefore: -3 };
    expect(drawnRiderDistance(ride, 100, 0)).toBe(97);
    expect(drawnRiderDistance(ride, 100, 1)).toBe(96);
    expect(drawnRiderDistance(ride, 100, 0.5)).toBe(96.5);
    // Clamped, as `drawnAt`'s blend is.
    expect(drawnRiderDistance(ride, 100, 3)).toBe(96);
    expect(drawnRiderDistance(ride, 100, -1)).toBe(97);
    expect(drawnRiderDistance({ crashOffset: 0, crashOffsetBefore: 0 }, 100, 0.3)).toBe(100);
  });

  describe('the stop is spent on the crash clock, not by the steps a frame caught up on — #3076, D-3.4', () => {
    /** One frame of `ticks` steps at SPEED whose crash clock reads `clockMs` after it. */
    function frame(ride: DeliveryRide, ticks: number, clockMs: number): DeliveryRide {
      return stepDeliveryRide(ride, {
        ticks,
        along: ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS * ticks,
        speed: SPEED,
        clockMs,
      }).ride;
    }

    /** Down half a second into a stop, on a clock that ran a step every 50 ms. */
    function halfASecondDown(): { readonly ride: DeliveryRide; readonly clockMs: number } {
      let ride = toCrash(binAhead(road(), 20));
      let clockMs = 10_000;
      for (let each = 0; each < 10; each += 1) {
        clockMs += 50;
        ride = frame(ride, 1, clockMs);
      }
      return { ride, clockMs };
    }

    it('spends a step’s 50 ms of clock as a step, so a ride with no pause stops for the same 60 steps', () => {
      let { ride, clockMs } = halfASecondDown();
      expect(ride.stopSeconds).toBeCloseTo(CRASH_STOP_SECONDS - 0.5, 9);
      let steps = 10;
      while (ride.stopSeconds > 0) {
        clockMs += 50;
        ride = frame(ride, 1, clockMs);
        steps += 1;
      }
      expect(steps).toBe(STOP_TICKS);
    });

    it('keeps a rider paused while down held through the resume frame’s burst, the ride distance moving on', () => {
      const { ride: down, clockMs } = halfASecondDown();
      const held = down.along;
      // The resume frame: 20 steps the pause owed (1 s, 8 m), on one 50 ms frame
      // of the clock; with the rest of the stop, 32 m behind, inside the bound.
      const resumed = frame(down, 20, clockMs + 50);
      expect(resumed.rideAlong).toBeCloseTo(down.rideAlong + 8, 9);
      expect(resumed.along).toBeCloseTo(held, 9);
      expect(resumed.stopSeconds).toBeCloseTo(CRASH_STOP_SECONDS - 0.55, 9);
      // The control: the same burst counted in steps, as before #3076, spends the stop on it.
      const counted = stepDeliveryRide(down, {
        ticks: 55,
        along: down.rideAlong + 22,
        speed: SPEED,
      }).ride;
      expect(counted.stopSeconds).toBe(0);
      expect(counted.along).toBeGreaterThan(held + 1);
      // Still held for the rest of the crash on the clock, then up and riding on.
      let now = resumed;
      let at = clockMs + 50;
      let steps = 0;
      while (now.stopSeconds > 0) {
        expect(now.along).toBeCloseTo(held, 9);
        at += 50;
        now = frame(now, 1, at);
        steps += 1;
      }
      expect(steps).toBe(STOP_TICKS - 11);
      expect(frame(now, 1, at + 50).along).toBeGreaterThan(held + 0.1);
    });

    it('counts the clock of frames that ran no step into the next step that does', () => {
      const { ride: down, clockMs } = halfASecondDown();
      // Two frames with no step (GameView steps nothing on them), then one step 150 ms on.
      const on = frame(down, 1, clockMs + 150);
      expect(on.stopSeconds).toBeCloseTo(CRASH_STOP_SECONDS - 0.65, 9);
    });

    it('ends the stop at the bound when the burst carries the offset past it (D-3.2)', () => {
      const { ride: down, clockMs } = halfASecondDown();
      // 4 m behind, and 91 steps at 0.4 m is 36.4 m more: past the 40 m bound
      // on the last of them, whatever the clock says.
      expect(down.crashOffset).toBeCloseTo(-4, 9);
      const resumed = frame(down, 91, clockMs + 50);
      expect(resumed.crashOffset).toBe(-CRASH_OFFSET_BOUND_METRES);
      expect(resumed.stopSeconds).toBe(0);
    });
  });
});

describe('a recorded round replays to the same score, crashes and deliveries — #3288', () => {
  /**
   * The recorded round: the committed synthetic town (`delivery-town-testing.ts`)
   * at this seed, on a level as dense in standing and moving hazards as a
   * level may ask, so a dog runs out and the rider, who never changes lane,
   * crashes once and misses two houses.
   */
  const RECORDED_SEED = 16;
  const RECORDED_LEVEL = {
    houses: 8,
    hazardsPerKilometre: { static: 4, moving: 4 },
    lengthMetres: 3000,
    id: 'replay-3288',
  } as const;

  /**
   * What the round comes to, drawn or not. It was 6 delivered and a score of
   * 5 on main's head before #3288 (2026-11-27), with the 1.8 s stop, and the
   * script missed houses 1 and 6: each is the first after a crash. #3022's
   * 3 s stop (a 40 m bound and a 12 s payout) loses this script two more, for
   * two different reasons, both measured in the review of PR #4566:
   *
   * - **House 2** is the script's own doing. It throws when the RIDE reaches
   *   the throw point, and after the first crash the drawn rider is still
   *   behind the ride there, where with the 1.8 s stop it had caught up. A
   *   script throwing when the drawn rider reaches the point delivers it.
   * - **House 7** is not. It is missed thrown from where the rider is drawn
   *   too: the second crash's stop and payout now last 15 s, 120 m of road at
   *   this speed where 9 s was 72 m, so the payout reaches this house, and a
   *   parcel thrown during a payout carries the payout's speed
   *   (`CRASH_PAYOUT_SHARE`, a quarter faster), which a throw point worked
   *   out for the ride's speed does not allow for.
   *
   * A person throws by eye, so neither is a house a rider must lose; but for
   * 12 s after a crash the throw is timed as at a quarter more speed.
   *
   * ⚠️ All of that was measured before #4556, at a score of 3, two crashes and
   * 4 delivered. This seed now draws a slow car ahead, whose longer stretch
   * moves the obstacles round it, so it is another round: one crash, and 6
   * delivered. The rules of the stop and the payout did not change.
   */
  const RECORDED = { score: 5, crashes: 1, delivered: 6 } as const;

  /**
   * The recorded round ridden at {@link SPEED} in its middle lane, a parcel
   * thrown at each house's throw point, and with `drawn` the view's own
   * Delivery frame made from the ride after every step, as a ride's frames
   * are (`in-view.ts` §`deliveryInView`, which since #3288 hands a dog the
   * distance it has run). The drawing reads the ride and never writes it.
   */
  function replay(drawn: boolean): {
    readonly outcome: {
      readonly score: number;
      readonly crashes: number;
      readonly delivered: number;
    };
    readonly trotting: number;
  } {
    let ride = startDeliveryRide({
      buildings: town.buildings,
      profile: town.profile,
      origin: town.origin,
      riderDistance: 0,
      lineOffset: 0,
      storage: storageOf(),
      seed: RECORDED_SEED,
      level: RECORDED_LEVEL,
    });
    if (ride === undefined) throw new Error('the town gave no round');
    let crashes = 0;
    let trotting = 0;
    const end = (ride.throwTargets.at(-1)?.along ?? 0) + 20;
    let next = 0;
    while (ride.rideAlong < end - 1e-9) {
      const target = ride.throwTargets[next];
      const throwNow = target !== undefined && ride.rideAlong >= throwPoint(target);
      if (throwNow) next += 1;
      const stepped = stepDeliveryRide(ride, {
        ticks: 1,
        along: Math.min(end, ride.rideAlong + SPEED * DELIVERY_TICK_SECONDS),
        speed: SPEED,
        ...(throwNow ? { throwTo: target.side } : {}),
      });
      ride = stepped.ride;
      crashes += stepped.crashes;
      if (!drawn) continue;
      const view = deliveryInView({
        corridor: roadCorridor(town.profile, town.origin, ride.along),
        targets: ride.targets,
        round: ride.round,
        throws: ride.throws,
        obstacles: ride.obstacles,
        obstacleState: ride.obstacleState,
      });
      trotting += view.obstacles.filter((piece) => (piece.ranMetres ?? 0) > 0).length;
    }
    return {
      outcome: { score: ride.score, crashes, delivered: roundTally(ride.round).delivered },
      trotting,
    };
  }

  it('scores, crashes and delivers what it did before the realistic props, drawn on every step or not at all', () => {
    const blind = replay(false);
    const seen = replay(true);
    expect(blind.outcome).toEqual(RECORDED);
    expect(seen.outcome).toEqual(RECORDED);
    // Not vacuous: a dog trotted across frames the view drew.
    expect(blind.trotting).toBe(0);
    expect(seen.trotting).toBeGreaterThan(0);
  });
});
