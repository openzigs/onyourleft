// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What stands on the road in a Delivery round and a lap race stays where it is
 * as the rider comes up to it, and is where the rider meets it — #4990:
 * `terrain.ts` §`roadPlaceAt`, read through what draws each.
 *
 * Every road is arithmetic, and no real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, metresPerSecond, raceCourse, type RouteProfile } from '@onyourleft/domain';

import { deliveryInView, PARCEL_SPIN_TURNS, type DeliveryDrawInput } from './delivery/in-view';
import { startObstacles, type Obstacle } from './delivery/obstacles';
import { startRound } from './delivery/round';
import { DELIVERY_TICK_SECONDS, NO_PARCELS, PARCEL_FLIGHT_SECONDS } from './delivery/throw';
import { laneLateral, lapRaceInView } from './lap-race/in-view';
import {
  hairpinRoute,
  headedReversalRoute,
  plannerCornerRoute,
  reversalRoute,
  windingRoute,
} from './route-fixtures-testing';
import { placedRiders, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  riddenRoad,
  roadCorridor,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';

/** The three roads the issue measured, and the stretch of each that bends. */
const ROADS: readonly (readonly [string, RouteProfile, number, number])[] = [
  ['a planner’s corner', plannerCornerRoute(90, 'left', 0), 1_485, 1_515],
  ['a hairpin of 20 m', hairpinRoute(20), 395, 465],
  ['bends of 14 m', windingRoute(1_500, 60, 160), 1_100, 1_180],
];

/** A frame at 60 a second and 8 m/s, metres. */
const FRAME_METRES = 8 / 60;
/** How far off the rider starts: within the two-metre points (`terrain.ts` §`CORRIDOR_DENSE_AHEAD_METRES`). */
const FROM_METRES = 130;
/** How far past each it goes, metres: the camera has long gone by. */
const TO_METRES = 20;
/** The issue's bound, metres. */
const STILL_METRES = 0.05;

interface Drawn {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
}

/** A frame's road at `along`, as a round's and a race's are built. */
function roadAt(profile: RouteProfile, along: number): RoadCorridor {
  return roadCorridor(profile, corridorOrigin(profile), along, { ridden: true });
}

/** A round's frame on `corridor`, with nothing on it but what is given. */
function round(corridor: RoadCorridor, over: Partial<DeliveryDrawInput>) {
  return deliveryInView({
    corridor,
    targets: [],
    round: startRound(1),
    throws: NO_PARCELS,
    obstacles: [],
    obstacleState: startObstacles([]),
    ...over,
  });
}

/** A cone standing at each of `alongs`, `stands` metres right of the middle, as a round draws them. */
function cones(corridor: RoadCorridor, alongs: readonly number[], stands: number): Drawn[] {
  const obstacles = alongs.map((along): Obstacle => ({ kind: 'cone', along, stands }));
  return [...round(corridor, { obstacles, obstacleState: startObstacles(obstacles) }).obstacles];
}

/** A puddle at each of `alongs` in `lane`, as a lap race draws them. */
function puddles(corridor: RoadCorridor, alongs: readonly number[], lane: number): Drawn[] {
  const race = {
    course: raceCourse(1_000, 3),
    hazards: alongs.map((position, id) => ({ id, position, lane, untilMs: 1_000, by: 'a' })),
    atMs: 0,
  } as unknown as Parameters<typeof lapRaceInView>[0]['race'];
  return [...lapRaceInView({ corridor, race, startAlong: 0 }).hazards];
}

/** The control: `stands` across the piece of road under each, as both were laid before #4990. */
function acrossThePiece(corridor: RoadCorridor, alongs: readonly number[], stands: number) {
  const { centre } = riddenRoad(corridor);
  return alongs.map((along): Drawn => {
    const next = centre.findIndex((point) => point.along > along);
    const [from, to] = [centre[next - 1], centre[next]] as [CorridorPoint, CorridorPoint];
    const share = (along - from.along) / (to.along - from.along);
    const yaw = Math.atan2(to.x - from.x, to.z - from.z);
    return {
      x: from.x + (to.x - from.x) * share - Math.cos(yaw) * stands,
      z: from.z + (to.z - from.z) * share + Math.sin(yaw) * stands,
      yaw,
    };
  });
}

/**
 * How far any one of the pieces `draw` gives was drawn from where it was first
 * seen, {@link FROM_METRES} ahead of the rider, until {@link TO_METRES} behind.
 */
function furthestMoved(
  profile: RouteProfile,
  alongs: readonly number[],
  draw: (corridor: RoadCorridor, alongs: readonly number[]) => readonly Drawn[],
): number {
  const first = new Map<number, Drawn>();
  let furthest = 0;
  const last = (alongs.at(-1) as number) + TO_METRES;
  for (let rider = (alongs[0] as number) - FROM_METRES; rider < last; rider += FRAME_METRES) {
    const near = alongs.filter((along) => along < rider + FROM_METRES && along > rider - TO_METRES);
    const drawn = draw(roadAt(profile, rider), near);
    expect(drawn).toHaveLength(near.length);
    drawn.forEach((piece, index) => {
      const along = near[index] as number;
      const seen = first.get(along) ?? piece;
      first.set(along, seen);
      furthest = Math.max(furthest, Math.hypot(piece.x - seen.x, piece.z - seen.z));
    });
  }
  expect(first.size).toBe(alongs.length);
  return furthest;
}

/** Places through the bend, at no whole number of steps from each other. */
function through(from: number, to: number): number[] {
  return Array.from({ length: Math.floor((to - from) / 3.7) }, (_, index) => from + index * 3.7);
}

/** An angle as the least turn either way. */
function turn(radians: number): number {
  return Math.abs(Math.atan2(Math.sin(radians), Math.cos(radians)));
}

describe.each(ROADS)(
  'on %s, what stands still stays where it is — #4990',
  (_name, profile, from, to) => {
    const alongs = through(from, to);

    it.each([1.75, -1.75])('a cone in a Delivery round, %d m across', (stands) => {
      expect(
        furthestMoved(profile, alongs, (road, near) => cones(road, near, stands)),
      ).toBeLessThan(STILL_METRES);
      // The control: laid across the piece of road under it, it goes this far.
      expect(
        furthestMoved(profile, alongs, (road, near) => acrossThePiece(road, near, stands)),
      ).toBeGreaterThan(0.12);
    });

    it.each([0, 2])('a puddle in a lap race, in lane %d', (lane) => {
      expect(
        furthestMoved(profile, alongs, (road, near) => puddles(road, near, lane)),
      ).toBeLessThan(STILL_METRES);
    });

    it('and each is where the rider meets it', () => {
      const start = atStartLine(profile);
      for (let along = from; along < to; along += 0.37) {
        const corridor = roadAt(profile, along);
        for (const lane of [0, 2]) {
          const steeredLateral = laneLateral(lane);
          const input: SceneInput = {
            profile,
            origin: corridorOrigin(profile),
            state: { ...start, ride: { speed: metresPerSecond(8), distance: metres(along) } },
            scatterItems: 0,
            steeredLateral,
          };
          const rider = placedRiders(input, corridor)[0]?.marker as { x: number; z: number };
          for (const [piece] of [
            cones(corridor, [along], steeredLateral),
            puddles(corridor, [along], lane),
          ]) {
            expect(piece?.x).toBeCloseTo(rider.x, 6);
            expect(piece?.z).toBeCloseTo(rider.z, 6);
          }
        }
      }
    });
  },
);

describe('what goes along the road does not turn at once — #4990', () => {
  it.each(ROADS)(
    'neither a parcel nor a rider coming the other way, on %s',
    (_name, profile, from) => {
      const oncoming: Obstacle = {
        kind: 'oncoming-rider',
        along: from + 45,
        from: 'right',
        startAfter: 0,
        to: 1.75,
        rides: -5,
      };
      let last: { parcel?: number; rider?: number; was?: number } = {};
      const most = { parcel: 0, rider: 0, was: 0 };
      let flown = 0;
      // Six seconds, the parcels thrown one after another at 11 m/s by a rider at 8.
      for (let frame = 0; frame < 360; frame += 1) {
        const seconds = frame / 60;
        const tick = Math.floor(seconds / DELIVERY_TICK_SECONDS + 1e-9);
        const flight = seconds % PARCEL_FLIGHT_SECONDS;
        const launched = seconds - flight;
        const flightTick = Math.floor(flight / DELIVERY_TICK_SECONDS + 1e-9);
        const launchAlong = from - 10 + 8 * launched;
        const corridor = roadAt(profile, from - 10 + 8 * seconds);
        const drawn = round(corridor, {
          throws: {
            ...NO_PARCELS,
            tick: flightTick,
            inFlight: [{ side: 'left', launchAlong, speed: 11, launchTick: 0 }],
          },
          obstacles: [oncoming],
          obstacleState: { ...startObstacles([oncoming]), tick, startedAt: [0] },
          sinceStep: flight / DELIVERY_TICK_SECONDS - flightTick,
        });
        const share = flight / PARCEL_FLIGHT_SECONDS;
        const parcel =
          (drawn.parcels[0]?.yaw ?? Number.NaN) - 2 * Math.PI * PARCEL_SPIN_TURNS * share;
        const [was] = acrossThePiece(corridor, [launchAlong + 11 * flight], 0);
        const now = { parcel, rider: drawn.obstacles[0]?.yaw ?? Number.NaN, was: was?.yaw ?? 0 };
        // A parcel's own turning, but not from where one lands to where the next is thrown.
        if (last.parcel !== undefined && flight > 1 / 60) {
          most.parcel = Math.max(most.parcel, turn(now.parcel - last.parcel));
          most.was = Math.max(most.was, turn(now.was - (last.was ?? 0)));
          flown += 1;
        }
        if (last.rider !== undefined) {
          most.rider = Math.max(most.rider, turn(now.rider - last.rider));
        }
        last = now;
      }
      expect(flown).toBeGreaterThan(200);
      const degrees = (radians: number): number => (radians * 180) / Math.PI;
      expect(degrees(most.parcel)).toBeLessThan(1.5);
      expect(degrees(most.rider)).toBeLessThan(1.5);
      // The control: turned with each piece of road, all of a joint at once.
      expect(degrees(most.was)).toBeGreaterThan(5);
    },
  );
});

describe('where the road has no way on from one piece to the next — #4990', () => {
  it.each([
    ['a turnaround', reversalRoute(172)],
    // Whose rider is nearly a whole piece past the point behind them.
    ['one after 321 m', headedReversalRoute({ bearing: 0, out: 321 })],
  ])('a cone at the tip of %s is on its own side of the road', (_name, profile) => {
    const start = atStartLine(profile);
    const tip = profile.totalDistance / 2;
    for (let along = tip - 6; along < tip + 6; along += 0.17) {
      const corridor = roadAt(profile, along);
      const input: SceneInput = {
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
        scatterItems: 0,
        steeredLateral: 1.75,
      };
      const rider = placedRiders(input, corridor)[0]?.marker as { x: number; z: number };
      const [cone] = cones(corridor, [along], 1.75);
      // Turned part of the way to the other pass, it was up to 2.8 m off.
      expect(
        Math.hypot((cone?.x ?? Number.NaN) - rider.x, (cone?.z ?? Number.NaN) - rider.z),
      ).toBeLessThan(1);
    }
  });

  it('and one just short of a finish faces along the road to it', () => {
    // Left at the corner, so west of north: `+x`, a yaw of 30 degrees.
    const profile = plannerCornerRoute(30, 'left', 0);
    const finish = profile.totalDistance;
    for (let toGo = 30; toGo > 18; toGo -= 0.3) {
      const [short, at] = cones(roadAt(profile, finish - toGo), [finish - 0.3, finish], 1.75);
      expect(short?.yaw).toBeCloseTo(Math.PI / 6, 3);
      expect(at?.yaw).toBeCloseTo(Math.PI / 6, 3);
    }
  });
});
