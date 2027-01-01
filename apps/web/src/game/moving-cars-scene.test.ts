// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The moving cars a FRAME carries — #3283, read back off what the frame
 * places (`scene.ts` §`placedMovingCars`, which `sceneFrame` hands the
 * renderer as `SceneFrame.movingCars`) against the rider and the other
 * cyclists the same frame places, over a whole synthetic route.
 *
 * The fixture is arithmetic, never a real place: 4 km of a road that winds
 * 80 m either way every 300 m (`route-fixtures-testing.ts` §`windingRoute`),
 * mapped along its whole length as a main road, so its racing line crosses
 * the centre at every apex and it holds the most cars a road may; and a
 * minor cross street square over it every 300 m.
 *
 * #4363: and beside the pacer and in a full group, read back off the frames
 * `sceneFrame` hands the renderer — the riders, the cyclists and the cars of
 * each — at several speeds, with the pacer on the wheel, level, behind, ahead
 * and well ahead, a bot and the rider pulled off, and the rider stopped.
 *
 * #4368: and the owner's ruling of 2026-12-14 that doubles the oncoming cars
 * on a country lane and the scenery cyclists in open country, read back off
 * the cars and cyclists a 200 km straight lane's frames carry — towns as they
 * were — and the same rules held where the lane's cars and cyclists come close.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  buildGhostTrack,
  metres,
  metresPerSecond,
  seconds,
  type RouteProfile,
} from '@onyourleft/domain';
import type { StreetFeature } from '@onyourleft/map-features';

import { BICYCLE_LENGTH_METRES, RIDER_HALF_WIDTH_METRES } from './bicycle';
import { DEFAULT_THROW_WINDOW } from './delivery/throw';
import { clearOfTraffic, deliveryTraffic } from './delivery/traffic';
import { footprintPlans } from './footprint-buildings';
import { buildingBeside, rectangleBeside, ringBeside } from './footprint-fixtures-testing';
import { landClassMask, NO_LAND_CLASS } from './land-class';
import { terrainCorridor, type TerrainMesh } from './landform';
import { LANE_OFFSETS_METRES } from './lanes';
import { mappedBuildingsOf } from './mapped-buildings';
import type { StreetGround } from './nearby-streets';
import {
  CROSSING_CAR_PACE,
  CROSSING_REACH_METRES,
  JUNCTION_CLEAR_METRES,
  MOVING_CAR_CELL_METRES,
  MOVING_CAR_CLEAR_METRES,
  MOVING_CARS_MAX,
  ONCOMING_CARS_PER_KM,
  movingCarOutline,
  movingCarTouches,
  oncomingCarOf,
  outsideMovingCar,
  poseOfCar,
  trafficSettingAt,
} from './moving-cars';
import type { MovingCar } from './moving-car-frame';
import { groupPullOffWithin, groupRideDrawing } from './group-ride/ride-group';
import { rideOn, startRide } from '../../tools/group-ride-harness/ride';
import { PARKED_CAR_BOX, type ParkedCar, type ParkedCarsInView } from './parked-cars';
import { PEOPLE_NEAR_MAX } from './people';
import type { RiderMarker } from './port';
import { nearestOnDrawnRoad } from './road-grid';
import { northRoute, windingRoute } from './route-fixtures-testing';
import {
  CROSSING_GONE_METRES,
  drawnRiderDistance,
  movingCarMemory,
  placedCyclists,
  placedMovingCars,
  placedRiders,
  sceneFrame,
  trafficRoadOf,
  type MovingCarMemory,
  type PlacedRider,
  type SceneInput,
} from './scene';
import { scatterSeed } from './scatter';
import { anchorScenery, sceneryGrid } from './scenery-anchor';
import {
  CYCLIST_CELL_METRES,
  CYCLISTS_PER_CELL,
  cyclistAlong,
  encounterOf,
  townAt,
  type CyclistInReach,
  type Encounter,
  type SceneryCyclist,
} from './scenery-cyclists';
import { atStartLine, type GameState } from './simulation';
import { corridorOrigin, roadCorridor, type CorridorOrigin, type RoadCorridor } from './terrain';
import { NO_URBAN_CLASS } from './urban-class';
import type { WorldCorridor } from './world-data/corridor';

/**
 * The parked cars the planner answers with when a test says so. Standing a
 * parked car in a crossing car's lane takes a kerb or a driveway beside a
 * crossing street, which no fixture here has, so the frame's own wiring
 * (`sceneFrame` keeping the moving cars off the parked cars it draws) is read
 * back with the planner's answer stood in.
 */
const planted = vi.hoisted(() => ({
  cars: undefined as readonly unknown[] | undefined,
  /** #4363: where the ground answers none, as over water or off the drawn ground. */
  noGround: undefined as ((x: number, z: number) => boolean) | undefined,
  /** #4407: the cyclists in reach of a ride on this road, stood in for the plan's. */
  cyclists: undefined as
    { readonly profile: RouteProfile; readonly inReach: readonly unknown[] } | undefined,
}));
vi.mock('./parked-cars', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./parked-cars')>();
  return {
    ...actual,
    parkedCarsAt: (...args: Parameters<typeof actual.parkedCarsAt>): ParkedCarsInView =>
      planted.cars === undefined
        ? actual.parkedCarsAt(...args)
        : { cars: planted.cars as readonly ParkedCar[] },
  };
});
vi.mock('./scenery-cyclists', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scenery-cyclists')>();
  return {
    ...actual,
    // Only on the ridden road: a way out's own cyclists are the plan's.
    cyclistsInReach: (
      ...args: Parameters<typeof actual.cyclistsInReach>
    ): readonly CyclistInReach[] =>
      planted.cyclists?.profile === args[0]
        ? (planted.cyclists.inReach as readonly CyclistInReach[])
        : actual.cyclistsInReach(...args),
  };
});
vi.mock('./nearby-streets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./nearby-streets')>();
  return {
    ...actual,
    routeGround: (...args: Parameters<typeof actual.routeGround>): StreetGround => {
      const ground = actual.routeGround(...args);
      return {
        about: (x, z) => (planted.noGround?.(x, z) === true ? undefined : ground.about(x, z)),
      };
    },
  };
});

/** How long the winding road is, metres. */
const LENGTH = 4_000;

interface Ride {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly land: ReturnType<typeof landClassMask>;
}

/**
 * The synthetic road, built from nothing each call: the same numbers, new
 * objects. #4368: mapped as a country lane where `road` says so, the same
 * road with a lane's traffic.
 */
function ride(openWorld = false, road: 'main' | 'lane' = 'main'): Ride {
  const profile = windingRoute(LENGTH);
  if (openWorld) anchorScenery(profile, { seed: 3_283, origin: 0 });
  const origin = corridorOrigin(profile);
  const end = profile.totalDistance - 5;
  const main: [number, number][] = [];
  for (let at = 0; at < end; at += 10) main.push([at, 0]);
  main.push([end, 0]);
  const streets: StreetFeature[] = [
    {
      kind: road === 'main' ? 'major_road' : 'minor_road',
      kindDetail: road === 'main' ? 'primary' : 'unclassified',
      grade: 'ground',
      line: ringBeside(profile, origin, main),
    },
  ];
  for (let at = 300; at < LENGTH - 200; at += 300) {
    streets.push({
      kind: 'minor_road',
      kindDetail: 'residential',
      grade: 'ground',
      line: ringBeside(profile, origin, [
        [at, -60],
        [at, 0],
        [at, 60],
      ]),
    });
  }
  const corridor: WorldCorridor = {
    routeId: 'moving-cars-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: LENGTH + 500 }],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
  return { profile, origin, corridor, land: landClassMask(corridor) };
}

const ROAD = ride();

function stateAt(profile: RouteProfile, distance: number, speed = 8): GameState {
  const start = atStartLine(profile);
  return {
    ...start,
    ride: { speed: metresPerSecond(speed), distance: metres(distance) },
    ridden: seconds(speed > 0 ? distance / speed : 0),
  };
}

/** A free ride's input at `distance`, on the top rung, saying whatever `more` says. */
function freeRide(on: Ride, distance: number, more: Partial<SceneInput> = {}): SceneInput {
  return {
    profile: on.profile,
    origin: on.origin,
    state: stateAt(on.profile, distance),
    worldCorridor: on.corridor,
    landClass: on.land,
    people: PEOPLE_NEAR_MAX,
    sceneryCyclists: true,
    movingCars: true,
    ...more,
  };
}

interface Placed {
  readonly rider: { readonly x: number; readonly z: number };
  readonly cyclists: readonly SceneryCyclist[];
  readonly cars: readonly MovingCar[];
}

/** The ground `sceneFrame` builds from a corridor (#4349), for a frame placed by hand. */
function groundOf(input: SceneInput, corridor: RoadCorridor): TerrainMesh {
  return terrainCorridor(
    input.profile,
    input.origin,
    corridor,
    scatterSeed(input.profile),
    input.landClass ?? NO_LAND_CLASS,
  );
}

/** One frame's rider, cyclists and cars, placed without the scenery. */
function placedAt(input: SceneInput): Placed {
  const corridor = roadCorridor(input.profile, input.origin, drawnRiderDistance(input));
  const riders = placedRiders(input, corridor);
  const own = riders[0]?.marker;
  if (own === undefined) throw new Error('no rider');
  return {
    rider: own,
    cyclists: placedCyclists(input, corridor, riders),
    cars: placedMovingCars(input, corridor, riders, groundOf(input, corridor)),
  };
}

/** Every frame of a ride along the road, `step` metres apart. */
function sweep(more: Partial<SceneInput> = {}, step = 2, on: Ride = ROAD): readonly Placed[] {
  const frames: Placed[] = [];
  for (let at = 50; at < LENGTH - 50; at += step) frames.push(placedAt(freeRide(on, at, more)));
  return frames;
}

/**
 * Everything wrong with the frames' cars, each car's box `widen` metres wider
 * than it is: a box that enters the rider's half of the road coming the other
 * way, or comes within the gap of the rider, a cyclist or another car.
 */
function violations(frames: readonly Placed[], widen: number, on: Ride = ROAD): readonly string[] {
  const half = PARKED_CAR_BOX.halfWidth + widen / 2;
  const length = PARKED_CAR_BOX.halfLength;
  const found: string[] = [];
  frames.forEach((frame, index) => {
    frame.cars.forEach((car, at) => {
      const pose = poseOfCar(car);
      const outline = movingCarOutline(pose, length, half);
      const tell = (what: string): void => {
        found.push(`frame ${String(index)} car ${String(at)} (${car.kind}): ${what}`);
      };
      if (car.kind === 'oncoming') {
        for (const [x, z] of outline) {
          const near = nearestOnDrawnRoad(on.profile, on.origin, x, z, 20);
          if (near !== undefined && near.lateral > 1e-6) tell('in the rider’s half');
        }
      }
      const fromRider = outsideMovingCar(pose, frame.rider.x, frame.rider.z, length, half);
      if (fromRider < MOVING_CAR_CLEAR_METRES) tell(`${fromRider.toFixed(2)} m from the rider`);
      for (const cyclist of frame.cyclists) {
        const off = outsideMovingCar(pose, cyclist.x, cyclist.z, length, half);
        if (off < MOVING_CAR_CLEAR_METRES) tell(`${off.toFixed(2)} m from a cyclist`);
      }
      frame.cars.forEach((other, theirs) => {
        if (theirs <= at) return;
        const them = poseOfCar(other);
        const apart = Math.min(
          ...outline.map(([x, z]) => outsideMovingCar(them, x, z, length, half)),
          ...movingCarOutline(them, length, half).map(([x, z]) =>
            outsideMovingCar(pose, x, z, length, half),
          ),
        );
        if (apart < MOVING_CAR_CLEAR_METRES)
          tell(`${apart.toFixed(2)} m from car ${String(theirs)}`);
      });
    });
  });
  return found;
}

describe('moving cars on an ordinary ride — #3283', () => {
  const RACING = sweep();
  const CENTRE = sweep({ centreline: true });

  it('never puts a car in the rider’s lane, or within the gap of the rider, a cyclist or another car', () => {
    const cars = RACING.reduce((sum, frame) => sum + frame.cars.length, 0);
    const oncoming = new Set(
      RACING.flatMap((frame) =>
        frame.cars.filter((car) => car.kind === 'oncoming').map((car) => car.look),
      ),
    );
    const crossing = new Set(
      RACING.flatMap((frame) =>
        frame.cars.filter((car) => car.kind === 'crossing').map((car) => car.look),
      ),
    );
    console.log(
      `#3283: ${String(cars)} cars over ${String(RACING.length)} frames — ` +
        `${String(oncoming.size)} oncoming, ${String(crossing.size)} crossing`,
    );
    expect(violations(RACING, 0).slice(0, 5)).toEqual([]);
    expect(violations(CENTRE, 0).slice(0, 5)).toEqual([]);
    // Non-vacuity: a main road's traffic, both kinds, and never past the cap.
    expect(oncoming.size).toBeGreaterThan(8);
    expect(crossing.size).toBeGreaterThan(0);
    expect(Math.max(...RACING.map((frame) => frame.cars.length))).toBeLessThanOrEqual(
      MOVING_CARS_MAX,
    );
  });

  it('goes red with a car a metre wider — the control', () => {
    // Ridden on the centreline, the rider passes every oncoming car a hand
    // over the gap away: a metre more of car is half a metre less of gap.
    expect(violations(CENTRE, 1).length).toBeGreaterThan(0);
  });

  it('hands the renderer what `placedMovingCars` places, the same on every replay', () => {
    for (const at of [612, 1_234, 2_890]) {
      const first = sceneFrame(freeRide(ride(), at));
      const again = sceneFrame(freeRide(ride(), at));
      expect(first.movingCars).toEqual(
        placedAt(freeRide(ROAD, at)).cars.length === 0
          ? undefined
          : placedAt(freeRide(ROAD, at)).cars,
      );
      expect(again.movingCars).toEqual(first.movingCars);
    }
    // Non-vacuity: a frame of the three carries a car.
    expect(
      [612, 1_234, 2_890].some(
        (at) => (sceneFrame(freeRide(ROAD, at)).movingCars?.length ?? 0) > 0,
      ),
    ).toBe(true);
  });

  // A case for each thing, for time (#5173).
  describe('is off', () => {
    // The whole road, a frame every 20 m: a ride that carries cars, and each
    // thing that must take every one of them away.
    const places = Array.from({ length: 190 }, (_, index) => 100 + index * 20);
    // #4441: each thing is held where the ride carries cars, 70 of the 190
    // places, so the case keeps inside a test's time under the nightly's
    // coverage. The open-world ride is seeded by its own anchor, so its cars
    // would stand elsewhere: it is held over every place.
    let counted: readonly number[] | undefined;
    const cars = (): readonly number[] =>
      (counted ??= places.map((at) => placedAt(freeRide(ROAD, at)).cars.length));
    const carried = (): readonly number[] => places.filter((_, index) => (cars()[index] ?? 0) > 0);

    it('only where the ride itself carries cars', () => {
      expect(cars().reduce((sum, each) => sum + each, 0)).toBeGreaterThan(20);
    });

    const carsOn = (
      on: Ride,
      more: (at: number) => Partial<SceneInput>,
      at: readonly number[],
    ): number =>
      at.reduce((sum, each) => sum + placedAt(freeRide(on, each, more(each))).cars.length, 0);
    const off: readonly [string, (at: number) => Partial<SceneInput>, Ride?][] = [
      ['unasked', () => ({ movingCars: false })],
      [
        'a lap race',
        (at) => ({
          steeredLateral: 1.75,
          raceBots: [{ distanceMetres: at + 20, speedMetresPerSecond: 8, lateralMetres: 0 }],
        }),
      ],
      // #4363: a lap race draws bots and steers the rider as a group ride does, and is still off.
      [
        'a lap race saying it may',
        (at) => ({
          steeredLateral: 1.75,
          raceBots: [{ distanceMetres: at + 20, speedMetresPerSecond: 8, lateralMetres: 0 }],
          sceneryCyclists: true,
          movingCars: true,
        }),
      ],
      ['a Delivery round that hands none of its own', () => ({ steeredLateral: 0 })],
      ['a room', () => ({ remoteRiders: [] })],
      [
        'a ghost',
        () => ({ ghost: buildGhostTrack({ elapsedSeconds: [0, 10], distanceMetres: [0, 50] }) }),
      ],
      ['below the people’s rung', () => ({ people: 0 })],
      ['with no map', () => ({ worldCorridor: undefined })],
      ['an open-world ride', () => ({}), ride(true)],
    ];
    it.each(off)('%s', (_name, more, on) => {
      expect(carsOn(on ?? ROAD, more, on === undefined ? carried() : places)).toBe(0);
    });
  });
});

/** #4554: the cars a Delivery round that placed nothing has on {@link ROAD}. */
const ROUND_TRAFFIC = deliveryTraffic(
  trafficRoadOf({ profile: ROAD.profile, origin: ROAD.origin, worldCorridor: ROAD.corridor }),
  {
    obstacles: [],
    targets: [],
    noDeliveryTargets: [],
    throwWindow: DEFAULT_THROW_WINDOW,
    widerWindows: false,
  },
);

/** #4554: what a round's frame at `at` says, as `GameView` says it, the rider steered to `steered`. */
function roundAt(at: number, steered = LANE_OFFSETS_METRES[0] as number) {
  const roundTraffic = ROUND_TRAFFIC.oncomingAt(at);
  return { roundTraffic, steeredLateral: clearOfTraffic(roundTraffic, at, steered) };
}

describe('a Delivery round’s moving cars — #4554, ADR 0114', () => {
  // Every 18 m, so a case keeps inside a test's time under the nightly's coverage.
  const PLACES = Array.from({ length: 217 }, (_, index) => 50 + index * 18);
  /** Where each of the round's cars meets the rider, by its key. */
  const MET = new Map(
    PLACES.flatMap((each) =>
      ROUND_TRAFFIC.oncomingAt(each).map(({ car }) => [car.key, car.meeting] as const),
    ),
  );
  /** Every 3 m past each of them, which a frame every 18 m would step over. */
  const MEETINGS = [...MET.values()].flatMap((at) =>
    Array.from({ length: 7 }, (_, index) => at - 12 + index * 3),
  );

  it('stand in the other half, coming the other way, clear of a rider steered into their lane, and no car crosses', () => {
    const frames = [...PLACES, ...MEETINGS].map((at) => placedAt(freeRide(ROAD, at, roundAt(at))));
    const cars = frames.flatMap((frame) => frame.cars);
    expect(cars.length).toBeGreaterThan(30);
    expect(new Set(cars.map((car) => car.kind))).toEqual(new Set(['oncoming']));
    expect(violations(frames, 0).slice(0, 5)).toEqual([]);
    expect(Math.max(...frames.map((frame) => frame.cars.length))).toBeLessThanOrEqual(
      MOVING_CARS_MAX,
    );
    // The control: the same rider drawn in the lane they steered to is met.
    const uneased = MEETINGS.map((at) =>
      placedAt(freeRide(ROAD, at, { ...roundAt(at), steeredLateral: -1.75 })),
    );
    expect(violations(uneased, 0).length).toBeGreaterThan(0);
  });

  it('are none unasked, in a room, a lap race or an open-world ride, beside a ghost, with no map or below the people’s rung', () => {
    const open = ride(true);
    // Frames a round draws a car in, so each nought below is the rule's.
    const places = PLACES.filter((at) => ROUND_TRAFFIC.oncomingAt(at).length > 0).slice(0, 5);
    const drawnOn = (on: Ride, more: Partial<SceneInput>): number =>
      places.reduce(
        (sum, at) => sum + placedAt(freeRide(on, at, { ...roundAt(at), ...more })).cars.length,
        0,
      );
    expect(drawnOn(ROAD, {})).toBeGreaterThan(2);
    const ghost = buildGhostTrack({ elapsedSeconds: [0, 10], distanceMetres: [0, 50] });
    const off: readonly [string, Partial<SceneInput>, Ride?][] = [
      ['unasked', { movingCars: false }],
      ['a room', { remoteRiders: [] }],
      ['a lap race', { raceBots: [] }],
      ['an open-world ride', {}, open],
      ['a ghost', { ghost }],
      ['with no map', { worldCorridor: undefined }],
      ['below the people’s rung', { people: 0 }],
    ];
    for (const [name, more, on] of off) expect(drawnOn(on ?? ROAD, more), name).toBe(0);
  });

  it('are the frame’s, as they are handed to the renderer, and only ones the ordinary ride plans', () => {
    const at = PLACES.find((each) => ROUND_TRAFFIC.oncomingAt(each).length > 0) ?? 0;
    const input = freeRide(ROAD, at, roundAt(at));
    const frame = sceneFrame(input);
    expect(frame.movingCars).toEqual(placedAt(input).cars);
    expect(frame.movingCars?.length ?? 0).toBeGreaterThan(0);
    // Read off what the ordinary ride along the same road draws just before each
    // meets the rider, where it is the nearest, and not off a plan. With no
    // scenery cyclist, one of whom hides an ordinary ride's car in their way.
    expect(MET.size).toBeGreaterThan(5);
    for (const [key, meeting] of MET) {
      const alone = freeRide(ROAD, meeting - 5, { sceneryCyclists: false });
      const looks = placedAt(alone).cars.map((car) => car.look);
      expect(looks, `the car met at ${meeting.toFixed(0)} m`).toContain(key);
    }
  });
});

describe('moving cars kept off the parked cars a frame draws — #3283', () => {
  /** The ride with one building far off the road, so the frame asks the planner for parked cars. */
  function withBuilding(): Ride & { readonly mapped: ReturnType<typeof mappedBuildingsOf> } {
    const on = ride();
    const corridor: WorldCorridor = {
      ...on.corridor,
      buildings: [buildingBeside(on.profile, on.origin, [rectangleBeside(2_000, 300, 13, 8)], 6)],
    };
    const land = landClassMask(corridor);
    const mapped = mappedBuildingsOf(footprintPlans(corridor, land, on.profile, on.origin).plans);
    return { ...on, corridor, land, mapped };
  }

  it('drops the crossing car a parked car stands in the way of, from the frame the renderer is handed', () => {
    const at = Array.from({ length: 190 }, (_, index) => 100 + index * 5).find((each) =>
      placedAt(freeRide(ROAD, each)).cars.some((car) => car.kind === 'crossing'),
    );
    if (at === undefined) throw new Error('no frame with a crossing car');
    const asked = (): readonly MovingCar[] => {
      const on = withBuilding();
      return (
        sceneFrame(freeRide(on, at, { parkedCars: true, mappedBuildings: on.mapped })).movingCars ??
        []
      );
    };
    try {
      planted.cars = undefined;
      const free = asked();
      const crossing = free.find((car) => car.kind === 'crossing');
      if (crossing === undefined) throw new Error('the frame lost its crossing car');
      // A parked car in the crossing car's place, nose the same way.
      planted.cars = [
        {
          x: crossing.x,
          y: 0,
          z: crossing.z,
          heading: crossing.heading,
          pitch: 0,
          spot: 'kerb',
          level: 'far',
          look: 1,
        } satisfies ParkedCar,
      ];
      const kept = asked();
      expect(kept).not.toContainEqual(crossing);
      // Only what the parked car is within the gap of goes: the rest stand as they did.
      for (const car of free) {
        const apart = outsideMovingCar(
          poseOfCar(car),
          crossing.x,
          crossing.z,
          PARKED_CAR_BOX.halfLength,
          PARKED_CAR_BOX.halfWidth,
        );
        if (apart >= MOVING_CAR_CLEAR_METRES) expect(kept).toContainEqual(car);
      }
      expect(kept.length).toBeLessThan(free.length);
    } finally {
      planted.cars = undefined;
    }
  });
});

// --- #4363: beside the pacer and a group ---------------------------------

/** A box in plan: its middle, its nose's unit direction and its half sizes. */
interface Footprint {
  readonly x: number;
  readonly z: number;
  readonly ux: number;
  readonly uz: number;
  readonly halfLength: number;
  readonly halfWidth: number;
}

function cornersOf(box: Footprint): readonly (readonly [number, number])[] {
  const corners: (readonly [number, number])[] = [];
  for (const f of [-1, 1]) {
    for (const w of [-1, 1]) {
      corners.push([
        box.x + box.ux * box.halfLength * f + box.uz * box.halfWidth * w,
        box.z + box.uz * box.halfLength * f - box.ux * box.halfWidth * w,
      ]);
    }
  }
  return corners;
}

/**
 * Whether two footprints touch: no edge normal of either separates them —
 * the separating-axis test, written here from nothing the product measures
 * with, so the product's own geometry cannot mark its own work.
 */
function touching(a: Footprint, b: Footprint): boolean {
  const axes = [
    [a.ux, a.uz],
    [a.uz, -a.ux],
    [b.ux, b.uz],
    [b.uz, -b.ux],
  ] as const;
  const ca = cornersOf(a);
  const cb = cornersOf(b);
  for (const [ax, az] of axes) {
    const on = (corners: readonly (readonly [number, number])[]): readonly [number, number] => {
      const dots = corners.map(([x, z]) => x * ax + z * az);
      return [Math.min(...dots), Math.max(...dots)];
    };
    const [aLow, aHigh] = on(ca);
    const [bLow, bHigh] = on(cb);
    if (aHigh < bLow || bHigh < aLow) return false;
  }
  return true;
}

/** How far a point is outside a footprint, metres: nought inside it. */
function outside(box: Footprint, x: number, z: number): number {
  const f = (x - box.x) * box.ux + (z - box.z) * box.uz;
  const l = (x - box.x) * box.uz - (z - box.z) * box.ux;
  return Math.hypot(
    Math.max(Math.abs(f) - box.halfLength, 0),
    Math.max(Math.abs(l) - box.halfWidth, 0),
  );
}

function carFootprint(car: MovingCar): Footprint {
  return {
    x: car.x,
    z: car.z,
    ux: Math.sin(car.heading),
    uz: Math.cos(car.heading),
    halfLength: PARKED_CAR_BOX.halfLength,
    halfWidth: PARKED_CAR_BOX.halfWidth,
  };
}

/** A bicycle and its rider in plan, tyre to tyre and across the bars, `widen` metres wider. */
function bicycleFootprint(
  bicycle: {
    readonly x: number;
    readonly z: number;
    readonly headingX: number;
    readonly headingZ: number;
  },
  widen = 0,
): Footprint {
  return {
    x: bicycle.x,
    z: bicycle.z,
    ux: bicycle.headingX,
    uz: bicycle.headingZ,
    halfLength: BICYCLE_LENGTH_METRES / 2 + widen / 2,
    halfWidth: RIDER_HALF_WIDTH_METRES + widen / 2,
  };
}

/**
 * How much nearer a rider's middle an oncoming car's straight box may come
 * than its lane says, on a bend, metres: **0.1** — a 4.6 m box on this road's
 * tightest bend bows about that far off its lane at its ends.
 */
const BEND_GIVES_METRES = 0.1;

/**
 * The nearest anybody an oncoming car still ahead of the rider may leave the
 * view, metres: **40**. One hidden as it touched a bicycle leaves it within a
 * few metres of it.
 */
const VANISHES_BEYOND_METRES = 40;

/** One frame as the renderer is handed it: its riders, its cyclists and its cars. */
interface Handed {
  readonly markers: readonly RiderMarker[];
  readonly cyclists: readonly SceneryCyclist[];
  readonly cars: readonly MovingCar[];
}

/**
 * One frame handed, with no scenery: the scatter's and the structures' budgets
 * at nought, which takes nothing from the riders, the cyclists or the cars and
 * nearly halves the frame's cost over a sweep this long.
 */
function handed(input: SceneInput): Handed {
  const frame = sceneFrame({ ...input, scatterItems: 0, structureItems: 0 });
  return { markers: frame.markers, cyclists: frame.cyclists ?? [], cars: frame.movingCars ?? [] };
}

/** Every car that touches a rider or a cyclist, each footprint `widen` metres bigger. */
function touches(frames: readonly Handed[], widen = 0): readonly string[] {
  const found: string[] = [];
  frames.forEach((frame, index) => {
    for (const car of frame.cars) {
      const box = carFootprint(car);
      frame.markers.forEach((marker, at) => {
        if (touching(box, bicycleFootprint(marker, widen))) {
          found.push(
            `frame ${String(index)}: a ${car.kind} car over rider ${String(at)} (${marker.kind})`,
          );
        }
      });
      for (const cyclist of frame.cyclists) {
        if (touching(box, bicycleFootprint(cyclist, widen))) {
          found.push(`frame ${String(index)}: a ${car.kind} car over a ${cyclist.kind} cyclist`);
        }
      }
    }
  });
  return found;
}

/**
 * The step the rider rides a frame, metres. A car meeting a rider closes at
 * most {@link FRAME_METRES} × 2.8 (`moving-cars.ts` §`ONCOMING_CAR_PACE`'s
 * 1.8, and the rider's own) a frame, under the 6.3 m a car's box and a
 * bicycle overlap over along the road, so no overlap falls between two frames.
 */
const FRAME_METRES = 2;

/** A pacer ride, a frame each {@link FRAME_METRES} of time at 8 m/s: where the rider and the pacer are at each. */
type PacerPlan = (frame: number) => { readonly rider: number; readonly pacer: number };

function pacerRide(plan: PacerPlan, frames: number, speed = 8, on: Ride = ROAD): readonly Handed[] {
  const out: Handed[] = [];
  // One ride, one memory of its cars, as `GameView` holds one.
  const memory = movingCarMemory();
  for (let frame = 0; frame < frames; frame += 1) {
    const { rider, pacer } = plan(frame);
    out.push(
      handed(
        freeRide(on, rider, {
          state: stateAt(on.profile, rider, speed),
          botDistance: metres(pacer),
          movingCarMemory: memory,
        }),
      ),
    );
  }
  return out;
}

/** A group's bot: how far ahead of the rider, and where across the road. */
interface GroupPlace {
  readonly gap: number;
  readonly lateral: number;
}

/** The full group of #3303's chooser: seven bots in single file round the rider, nose to tail. */
const SINGLE_FILE: readonly GroupPlace[] = [6, 4, 2, -2, -4, -6, -8].map((gap) => ({
  gap,
  lateral: 0,
}));

function groupFrame(
  memory: MovingCarMemory,
  rider: number,
  bots: readonly GroupPlace[],
  steered: number,
  speed = 8,
  on: Ride = ROAD,
): Handed {
  return handed(
    freeRide(on, rider, {
      state: stateAt(on.profile, rider, speed),
      movingCarMemory: memory,
      groupRide: true,
      steeredLateral: steered,
      raceBots: bots.map((bot) => ({
        distanceMetres: rider + bot.gap,
        speedMetresPerSecond: speed,
        lateralMetres: bot.lateral,
        laidOut: true,
      })),
    }),
  );
}

/**
 * How many oncoming cars a group in single file is drawn with at `along`, its
 * rules answering `out` to whether a member may pull off in time — #4374. Each
 * time they are asked is added to `asks`.
 */
function groupedCars(
  memory: MovingCarMemory | undefined,
  along: number,
  out: boolean,
  asks: number[],
): number {
  return placedAt(
    freeRide(ROAD, along, {
      movingCarMemory: memory,
      groupRide: true,
      steeredLateral: 0,
      raceBots: SINGLE_FILE.map((bot) => ({
        distanceMetres: along + bot.gap,
        speedMetresPerSecond: 8,
        lateralMetres: bot.lateral,
        laidOut: true,
      })),
      pullOffWithin: (seconds) => {
        asks.push(seconds);
        return out;
      },
    }),
  ).cars.filter((car) => car.kind === 'oncoming').length;
}

/** The cars a group in single file is drawn with at `along`, as it first comes there, its rules answering `out`. */
function carsBesideGroup(along: number, out: boolean | undefined): readonly MovingCar[] {
  return placedAt(
    freeRide(ROAD, along, {
      movingCarMemory: movingCarMemory(),
      groupRide: true,
      steeredLateral: 0,
      raceBots: SINGLE_FILE.map((bot) => ({
        distanceMetres: along + bot.gap,
        speedMetresPerSecond: 8,
        lateralMetres: bot.lateral,
        laidOut: true,
      })),
      ...(out === undefined ? {} : { pullOffWithin: () => out }),
    }),
  ).cars;
}

/**
 * A frame with the pacer 40 m up the road and an oncoming car drawn: the
 * input, its corridor and riders, and the car, which the pacer is not in the
 * way of — the "last resort" tests stand the pacer's marker on it by hand.
 */
function pacerOverAnOncomingCar(): {
  readonly along: number;
  readonly input: SceneInput;
  readonly corridor: ReturnType<typeof roadCorridor>;
  readonly riders: readonly PlacedRider[];
  readonly car: MovingCar;
} {
  const along = Array.from({ length: 300 }, (_, index) => 300 + index * 10).find((each) =>
    placedAt(freeRide(ROAD, each)).cars.some((car) => car.kind === 'oncoming'),
  );
  if (along === undefined) throw new Error('no frame with an oncoming car');
  const input = freeRide(ROAD, along, { botDistance: metres(along + 40) });
  const corridor = roadCorridor(input.profile, input.origin, drawnRiderDistance(input));
  const riders = placedRiders(input, corridor);
  const car = placedMovingCars(input, corridor, riders, groundOf(input, corridor)).find(
    (each) => each.kind === 'oncoming',
  );
  if (car === undefined) throw new Error('the pacer took the car');
  return { along, input, corridor, riders, car };
}

describe('traffic beside the pacer and a group, never over a rider — #4363', () => {
  const STRETCH = 600;
  const frames = Math.round(STRETCH / FRAME_METRES);
  const at = (frame: number, from = 200): number => from + frame * FRAME_METRES;
  /** One group ride's frames, with one memory of its cars. */
  const groupRide = (frame: (memory: MovingCarMemory, f: number) => Handed): readonly Handed[] => {
    const memory = movingCarMemory();
    return Array.from({ length: frames }, (_, f) => frame(memory, f));
  };
  const PACER: readonly (readonly [string, readonly Handed[]])[] = [
    ['on the wheel', pacerRide((f) => ({ rider: at(f), pacer: at(f) + 2.5 }), frames)],
    ['level', pacerRide((f) => ({ rider: at(f), pacer: at(f) }), frames)],
    ['behind', pacerRide((f) => ({ rider: at(f), pacer: at(f) - 20 }), frames, 12)],
    ['pulling away', pacerRide((f) => ({ rider: at(f), pacer: at(f) + 0.5 * f }), frames, 5)],
    ['ahead', pacerRide((f) => ({ rider: at(f, 1_400), pacer: at(f, 1_400) + 40 }), frames)],
    ['well ahead', pacerRide((f) => ({ rider: at(f, 1_400), pacer: at(f, 1_400) + 120 }), frames)],
    [
      'caught and passed',
      pacerRide((f) => ({ rider: at(f, 2_200), pacer: 2_300 + 0.6 * f * FRAME_METRES }), frames),
    ],
    [
      'the rider stopped, the pacer riding on',
      pacerRide((f) => ({ rider: 800, pacer: 803 + f * FRAME_METRES }), frames, 0),
    ],
  ];
  /** A turn on the front every 100 frames: the front bot pulls off, drifts back down the line in the other lane, and rejoins at its back. */
  const PULL_OFF = (frame: number): readonly GroupPlace[] => {
    const into = frame % 100;
    return into >= 40
      ? SINGLE_FILE
      : [
          ...SINGLE_FILE.slice(1),
          { gap: 6 - into * 0.4, lateral: LANE_OFFSETS_METRES[0] as number },
        ];
  };
  const GROUP: readonly (readonly [string, readonly Handed[]])[] = [
    ['single file', groupRide((memory, f) => groupFrame(memory, at(f), SINGLE_FILE, 0))],
    [
      'a bot pulling off',
      groupRide((memory, f) => groupFrame(memory, at(f, 1_400), PULL_OFF(f), 0)),
    ],
    [
      'the rider pulled off',
      groupRide((memory, f) =>
        groupFrame(memory, at(f, 2_600), SINGLE_FILE, LANE_OFFSETS_METRES[0] as number, 10),
      ),
    ],
    [
      'two abreast',
      groupRide((memory, f) =>
        groupFrame(
          memory,
          at(f),
          SINGLE_FILE.map((bot, index) => ({ ...bot, lateral: index % 2 === 0 ? 0.55 : -0.55 })),
          0,
        ),
      ),
    ],
    [
      'the rider stopped, the group riding on',
      groupRide((memory, f) =>
        groupFrame(
          memory,
          800,
          SINGLE_FILE.map((bot) => ({ ...bot, gap: bot.gap + f * FRAME_METRES })),
          0,
          0,
        ),
      ),
    ],
  ];

  it('never draws a car over a rider or a cyclist, beside the pacer or in a group', () => {
    for (const [name, ride] of [...PACER, ...GROUP]) {
      expect(touches(ride).slice(0, 3), name).toEqual([]);
      // Nor near one: every rider's middle the gap from every car's box, less
      // what a straight box on a bend gives up of its lane. Hiding a car only
      // as it touched a bicycle would pass the line above and fail this one.
      let least = Infinity;
      for (const frame of ride) {
        for (const car of frame.cars) {
          for (const marker of frame.markers) {
            least = Math.min(least, outside(carFootprint(car), marker.x, marker.z));
          }
        }
      }
      expect(least, name).toBeGreaterThan(MOVING_CAR_CLEAR_METRES - BEND_GIVES_METRES);
    }
    // Not vacuous: both rides carry both kinds of car, and draw them near the riders.
    const cars = (rides: typeof PACER, kind: MovingCar['kind']): number =>
      rides.reduce(
        (sum, [, ride]) =>
          sum +
          ride.reduce((n, frame) => n + frame.cars.filter((car) => car.kind === kind).length, 0),
        0,
      );
    expect(cars(PACER, 'oncoming')).toBeGreaterThan(0);
    expect(cars(PACER, 'crossing')).toBeGreaterThan(0);
    expect(cars(GROUP, 'oncoming')).toBeGreaterThan(0);
    expect(cars(GROUP, 'crossing')).toBeGreaterThan(0);
  });

  it('draws no crossing car within the gap of anybody while it is drawn, the junction cleared before the lead reaches it', () => {
    let crossing = 0;
    for (const [name, ride] of [...PACER, ...GROUP]) {
      ride.forEach((frame, index) => {
        for (const car of frame.cars) {
          if (car.kind !== 'crossing') continue;
          crossing += 1;
          for (const each of [...frame.markers, ...frame.cyclists]) {
            const off = outside(carFootprint(car), each.x, each.z);
            expect(off, `${name} frame ${String(index)}`).toBeGreaterThanOrEqual(
              MOVING_CAR_CLEAR_METRES,
            );
          }
        }
      });
    }
    expect(crossing).toBeGreaterThan(0);
  });

  it('hides an oncoming car before it is near anybody, where nobody changes lanes', () => {
    // An oncoming car still ahead of the rider leaves the view only out of the
    // draw distance, or hidden. Hidden late, as the last resort hides one, it
    // would vanish beside whoever it was about to touch: the look ahead hides
    // it where it is first drawn. Not the bot pulling off, which changes lanes
    // as a car comes: a car then vanishes where it is when the bot moves out,
    // which is the cost.
    const near: string[] = [];
    for (const [name, ride] of [...PACER, ...GROUP]) {
      if (name === 'a bot pulling off') continue;
      ride.forEach((frame, index) => {
        const next = ride[index + 1];
        const rider = frame.markers[0];
        if (next === undefined || rider === undefined || frame.cars.length >= MOVING_CARS_MAX) {
          return;
        }
        for (const car of frame.cars) {
          if (car.kind !== 'oncoming' || next.cars.some((each) => each.look === car.look)) continue;
          // Past the rider: it leaves at the corridor's start behind them.
          if ((car.x - rider.x) * rider.headingX + (car.z - rider.z) * rider.headingZ < 0) continue;
          const apart = Math.min(
            ...frame.markers.map((each) => Math.hypot(car.x - each.x, car.z - each.z)),
          );
          if (apart < VANISHES_BEYOND_METRES) {
            near.push(`${name}: frame ${String(index)}, ${apart.toFixed(1)} m from a rider`);
          }
        }
      });
    }
    expect(near.slice(0, 3)).toEqual([]);
  });

  /**
   * The rules' own group of four bots, and a rider who pulls off when asked,
   * ridden down this road once for both cases below and looked at twice a
   * second. Ridden in the hook: a ride in each case passed 5 s on the slowest
   * runner under coverage.
   */
  const LOOKS: {
    at: number;
    along: number;
    speedMps: number;
    session: ReturnType<typeof startRide>['session'];
  }[] = [];
  beforeAll(() => {
    const ride = startRide({
      rider: 'steady',
      course: { name: 'flat', profile: ROAD.profile },
      bots: 4,
    });
    for (let at = 20; at < 340; at += 0.5) {
      if (rideOn(ride, at)) throw new Error('the ride ended early');
      LOOKS.push({
        at,
        along: ride.rider.distanceM,
        speedMps: ride.rider.speedMps,
        session: ride.session,
      });
    }
  });

  /** That ride drawn with the rules asked who may pull off, as `GameView` asks them, or without. */
  function realGroupRide(asked: boolean): { vanished: string[]; cars: number; nearest: number } {
    const memory = movingCarMemory();
    const met = new Set<number>();
    const vanished: string[] = [];
    let before = new Map<number, number>();
    let nearest = Infinity;
    for (const { at, along, speedMps, session } of LOOKS) {
      const drawing = groupRideDrawing(session, along, 0);
      const input = freeRide(ROAD, along, {
        state: stateAt(ROAD.profile, along, speedMps),
        movingCarMemory: memory,
        groupRide: true,
        steeredLateral: drawing.steeredLateral,
        raceBots: drawing.raceBots,
        ...(asked ? { pullOffWithin: (seconds) => groupPullOffWithin(session, seconds) } : {}),
      });
      const corridor = roadCorridor(input.profile, input.origin, drawnRiderDistance(input));
      const riders = placedRiders(input, corridor);
      const own = (riders[0] as PlacedRider).marker;
      const cars = placedMovingCars(input, corridor, riders, groundOf(input, corridor));
      const now = new Map<number, number>();
      for (const car of cars) {
        if (car.kind !== 'oncoming') continue;
        met.add(car.look);
        now.set(car.look, (car.x - own.x) * own.headingX + (car.z - own.z) * own.headingZ);
        for (const { marker } of riders) {
          nearest = Math.min(nearest, outside(carFootprint(car), marker.x, marker.z));
        }
      }
      for (const [look, ahead] of before) {
        if (now.has(look) || ahead <= 0 || cars.length >= MOVING_CARS_MAX) continue;
        vanished.push(`${at.toFixed(2)} s, ${ahead.toFixed(0)} m ahead`);
      }
      before = now;
    }
    return { vanished, cars: met.size, nearest };
  }

  // Two cases: one case with both drawings passed 5 s on a slow runner.
  it('has no oncoming car vanish up the road as a member of a real group pulls off — #4374', () => {
    const asked = realGroupRide(true);
    expect(asked.vanished).toEqual([]);
    // Still a ride with cars that come all the way past, and none near anybody.
    expect(asked.cars).toBeGreaterThan(1);
    expect(asked.nearest).toBeGreaterThan(MOVING_CAR_CLEAR_METRES - BEND_GIVES_METRES);
  });

  it('has oncoming cars vanish on that same ride with nobody asked, the control — #4374', () => {
    expect(realGroupRide(false).vanished.length).toBeGreaterThan(1);
  });

  it('rules on an oncoming car once, as it comes into reach — #4374', () => {
    const along = Array.from({ length: 300 }, (_, index) => 300 + index * 10).find((each) =>
      placedAt(freeRide(ROAD, each)).cars.some((car) => car.kind === 'oncoming'),
    );
    if (along === undefined) throw new Error('no frame with an oncoming car');
    const asks: number[] = [];
    const drawn = (memory: MovingCarMemory | undefined, out: boolean): number =>
      groupedCars(memory, along, out, asks);
    // In view before anybody may pull off, it stays: only the look ahead may take it.
    const seen = movingCarMemory();
    const cars = drawn(seen, false);
    expect(cars).toBeGreaterThan(0);
    const first = asks.length;
    expect(first).toBeGreaterThan(0);
    expect(asks.every((seconds) => seconds > 0 && seconds < 20)).toBe(true);
    expect(drawn(seen, true)).toBe(cars);
    expect(asks).toHaveLength(first);
    // Coming into reach while somebody may, it is never drawn, then or after.
    const held = movingCarMemory();
    expect(drawn(held, true)).toBe(0);
    expect(drawn(held, false)).toBe(0);
    // With no memory there is no knowing which car is new, so none is held back.
    expect(drawn(undefined, true)).toBe(cars);
  });

  it('asks the group’s rules about no crossing car, and holds none back — #4374', () => {
    // A group at a crossroads, its rules saying somebody is always about to
    // pull off: that takes an oncoming car's lane, never the cross street.
    const along = Array.from({ length: 300 }, (_, index) => 300 + index * 10).find((each) =>
      carsBesideGroup(each, undefined).some((car) => car.kind === 'crossing'),
    );
    if (along === undefined) throw new Error('no frame with a crossing car');
    const crossing = (always: boolean): readonly MovingCar[] =>
      carsBesideGroup(along, always).filter((car) => car.kind === 'crossing');
    expect(crossing(false).length).toBeGreaterThan(0);
    expect(crossing(true)).toEqual(crossing(false));
  });

  it('forgets an oncoming car the rider has met once it is out of reach, and no other — #4374', () => {
    const memory = movingCarMemory();
    const seen = new Set<string>();
    let most = 0;
    for (let along = 300; along < 3_300; along += 5) {
      groupedCars(memory, along, false, []);
      const met = memory.held?.met ?? new Map<string, number>();
      for (const id of met.keys()) seen.add(id);
      most = Math.max(most, met.size);
      for (const [id, meeting] of met) {
        // Still ahead, or only just behind: a car drives away from there.
        expect(meeting, id).toBeGreaterThan(along - 100);
      }
    }
    expect(seen.size).toBeGreaterThan(8);
    expect(most).toBeLessThan(seen.size / 2);
  });

  it('hides, as the last resort, a car anybody drawn is over, and keeps it hidden', () => {
    // Nothing a ride hands the frame puts anybody there — the plan and the look
    // ahead see to that — so the riders and the cyclists are handed in by hand:
    // the pacer's marker stood on an oncoming car, on its own side of the road.
    const { along, input, corridor, riders, car } = pacerOverAnOncomingCar();
    const pacer = riders[1];
    if (pacer === undefined) throw new Error('no pacer');
    const over = { ...pacer, marker: { ...pacer.marker, x: car.x, z: car.z } };
    const memory = movingCarMemory();
    const ridden = { ...input, movingCarMemory: memory };
    expect(
      placedMovingCars(
        ridden,
        corridor,
        [riders[0] as PlacedRider, over],
        groundOf(ridden, corridor),
      ),
    ).not.toContainEqual(car);
    // Hidden, it stays hidden with the pacer back where it was.
    expect(
      placedMovingCars(ridden, corridor, riders, groundOf(ridden, corridor)),
    ).not.toContainEqual(car);
    // And a cyclist over it does the same, on a ride that hid nothing yet.
    const cyclist = { ...car, headingX: 0, headingZ: 1 } as unknown as SceneryCyclist;
    const fresh = { ...input, movingCarMemory: movingCarMemory() };
    expect(
      placedMovingCars(fresh, corridor, riders, groundOf(fresh, corridor), [cyclist]),
    ).not.toContainEqual(car);
    // Not vacuous: with nobody over it, the same frame draws it.
    expect(
      placedMovingCars(
        { ...input, movingCarMemory: movingCarMemory() },
        corridor,
        riders,
        groundOf(input, corridor),
      ),
    ).toContainEqual(car);
    expect(along).toBeGreaterThan(0);
  });

  it('keeps an oncoming car off a scenery cyclist the frame draws over it — #4407', () => {
    // Through `sceneFrame`, the path a ride's frame takes: the plan keeps the
    // cyclists clear of the cars, so the ride's cyclists in reach are stood in
    // by hand — one oncoming cyclist on the oncoming car beside the pacer.
    const { input, car } = pacerOverAnOncomingCar();
    const on = nearestOnDrawnRoad(ROAD.profile, ROAD.origin, car.x, car.z, 20);
    if (on === undefined) throw new Error('the car is off the drawn road');
    const over: CyclistInReach = {
      encounter: { kind: 'oncoming', meeting: on.along, pace: 1, lane: on.lateral, key: 4_407 },
      along: on.along,
      ridden: 0,
    };
    const frameWith = (inReach: readonly CyclistInReach[] | undefined): Handed => {
      planted.cyclists = inReach === undefined ? undefined : { profile: input.profile, inReach };
      try {
        return handed(input);
      } finally {
        planted.cyclists = undefined;
      }
    };
    const frame = frameWith([over]);
    // The frame draws the cyclist, over the car…
    expect(frame.cyclists).toHaveLength(1);
    expect(movingCarTouches(car, frame.cyclists[0] as SceneryCyclist)).toBe(true);
    // …and not the car.
    expect(frame.cars).not.toContainEqual(car);
    // Not vacuous: with the ride's own cyclists, the same frame draws it.
    expect(frameWith(undefined).cars).toContainEqual(car);
  });

  it('keeps a hidden car hidden on a frame with nobody else on the road, and forgets it once out of reach', () => {
    // The pacer switched off: the car hidden from its way is still in the
    // middle of the road, and comes back into view on no frame of the ride.
    const { along, input, corridor, riders, car } = pacerOverAnOncomingCar();
    const pacer = riders[1];
    if (pacer === undefined) throw new Error('no pacer');
    const over = { ...pacer, marker: { ...pacer.marker, x: car.x, z: car.z } };
    const memory = movingCarMemory();
    expect(
      placedMovingCars(
        { ...input, movingCarMemory: memory },
        corridor,
        [riders[0] as PlacedRider, over],
        groundOf({ ...input, movingCarMemory: memory }, corridor),
      ),
    ).not.toContainEqual(car);
    const alone = freeRide(ROAD, along, { movingCarMemory: memory });
    const aloneRiders = placedRiders(alone, corridor);
    expect(
      placedMovingCars(alone, corridor, aloneRiders, groundOf(alone, corridor)),
    ).not.toContainEqual(car);
    // Nor on the pacer's next frame where it is now out of the car's way.
    expect(
      placedMovingCars(
        { ...input, movingCarMemory: memory },
        corridor,
        riders,
        groundOf({ ...input, movingCarMemory: memory }, corridor),
      ),
    ).not.toContainEqual(car);
    // Out of reach, forgotten: the same place drawn again, on the same ride, has it.
    const away = freeRide(ROAD, along + 1_000, { movingCarMemory: memory });
    placedAt(away);
    expect(
      placedMovingCars(alone, corridor, aloneRiders, groundOf(alone, corridor)),
    ).toContainEqual(car);
  });

  it('keeps a hidden crossing car hidden through a frame where no ground is under it, while it is on its path', () => {
    // A crossing car the pacer's marker is stood on, hidden as the last
    // resort; then a frame where the ground under it answers none, as over
    // water or off the drawn ground part way along its path, which places it
    // nowhere; then the ground back. Still on its path, it is still hidden.
    const along = Array.from({ length: 300 }, (_, index) => 300 + index * 10).find((each) =>
      placedAt(freeRide(ROAD, each, { botDistance: metres(each + 40) })).cars.some(
        (car) => car.kind === 'crossing',
      ),
    );
    if (along === undefined) throw new Error('no frame with a crossing car');
    const input = freeRide(ROAD, along, { botDistance: metres(along + 40) });
    const corridor = roadCorridor(input.profile, input.origin, drawnRiderDistance(input));
    const riders = placedRiders(input, corridor);
    const car = placedMovingCars(input, corridor, riders, groundOf(input, corridor)).find(
      (each) => each.kind === 'crossing',
    );
    const pacer = riders[1];
    if (car === undefined || pacer === undefined) throw new Error('no crossing car, or no pacer');
    const over = { ...pacer, marker: { ...pacer.marker, x: car.x, z: car.z } };
    const memory = movingCarMemory();
    const ridden = { ...input, movingCarMemory: memory };
    expect(
      placedMovingCars(
        ridden,
        corridor,
        [riders[0] as PlacedRider, over],
        groundOf(ridden, corridor),
      ),
    ).not.toContainEqual(car);
    try {
      planted.noGround = (x, z) => Math.hypot(x - car.x, z - car.z) < 5;
      expect(
        placedMovingCars(ridden, corridor, riders, groundOf(ridden, corridor)),
      ).not.toContainEqual(car);
    } finally {
      planted.noGround = undefined;
    }
    expect(
      placedMovingCars(ridden, corridor, riders, groundOf(ridden, corridor)),
    ).not.toContainEqual(car);
    // Not vacuous: the same frame on a ride that hid nothing draws it.
    expect(
      placedMovingCars(
        { ...input, movingCarMemory: movingCarMemory() },
        corridor,
        riders,
        groundOf(input, corridor),
      ),
    ).toContainEqual(car);
  });

  it('makes one ride’s frames depend on none of another’s — two rides drawn in turn draw what each draws alone', () => {
    // The pacer 40 m up the road and a group with a bot pulling off, on the
    // same stretch of the same road: what one hides is in the other's reach.
    const count = 150;
    const pacerAt = (memory: MovingCarMemory, f: number): SceneInput =>
      freeRide(ROAD, 1_400 + f * FRAME_METRES, {
        botDistance: metres(1_440 + f * FRAME_METRES),
        movingCarMemory: memory,
      });
    const groupAt = (memory: MovingCarMemory, f: number): SceneInput => {
      const rider = 1_400 + f * FRAME_METRES;
      const into = f % 100;
      const bots =
        into >= 40
          ? SINGLE_FILE
          : [
              ...SINGLE_FILE.slice(1),
              { gap: 6 - into * 0.4, lateral: LANE_OFFSETS_METRES[0] as number },
            ];
      return freeRide(ROAD, rider, {
        movingCarMemory: memory,
        groupRide: true,
        steeredLateral: 0,
        raceBots: bots.map((bot) => ({
          distanceMetres: rider + bot.gap,
          speedMetresPerSecond: 8,
          lateralMetres: bot.lateral,
          laidOut: true,
        })),
      });
    };
    const alone = (frame: (memory: MovingCarMemory, f: number) => SceneInput): Placed[] => {
      const memory = movingCarMemory();
      return Array.from({ length: count }, (_, f) => placedAt(frame(memory, f)));
    };
    const pacerAlone = alone(pacerAt);
    const groupAlone = alone(groupAt);
    const pacerMemory = movingCarMemory();
    const groupMemory = movingCarMemory();
    const pacerInTurn: Placed[] = [];
    const groupInTurn: Placed[] = [];
    for (let f = 0; f < count; f += 1) {
      pacerInTurn.push(placedAt(pacerAt(pacerMemory, f)));
      groupInTurn.push(placedAt(groupAt(groupMemory, f)));
      // And a third caller, a probe of the same place with no memory, between them.
      placedAt(freeRide(ROAD, 1_400 + f * FRAME_METRES, { botDistance: metres(1_400) }));
    }
    expect(pacerInTurn).toEqual(pacerAlone);
    expect(groupInTurn).toEqual(groupAlone);
    // Not vacuous: the two rides draw different cars at the same places.
    expect(pacerAlone.some((frame, f) => frame.cars.length !== groupAlone[f]?.cars.length)).toBe(
      true,
    );
  });

  it('never brings a hidden car back into view while it is in reach', () => {
    const comebacks: string[] = [];
    for (const [name, ride] of [...PACER, ...GROUP]) {
      const lastSeen = new Map<number, number>();
      ride.forEach((frame, index) => {
        for (const car of frame.cars) {
          const last = lastSeen.get(car.look);
          // A gap in a car's frames is a car hidden and drawn again — unless
          // the frames between were full, and a nearer car took its place.
          if (last !== undefined && last < index - 1) {
            const between = ride.slice(last + 1, index);
            if (between.some((each) => each.cars.length < MOVING_CARS_MAX)) {
              comebacks.push(`${name}: car ${String(car.look)} back at frame ${String(index)}`);
            }
          }
          lastSeen.set(car.look, index);
        }
      });
    }
    expect(comebacks.slice(0, 3)).toEqual([]);
  });

  /** Rides, each from its first number with the pacer its second ahead, at least `leastInView` of whose switches have a crossing in view. */
  const popsNone = (rides: readonly (readonly [number, number])[], leastInView: number) => {
    // A ride alone, then with the pacer up the road, then alone again: the
    // lead a crossing car is placed by jumps at each switch. Every crossing
    // car drawn on two frames running has moved no further than its pace lets
    // it in a frame; one first drawn is drawn at its path's start, or at the
    // draw distance, and never twice; one last drawn is drawn at its path's
    // end, or there.
    // #4441: 40 frames a phase, 80 m: each ride below still has a crossing
    // under way at a switch or a car held as gone, and pops with nothing
    // remembered, as at 60.
    const SWITCH = 40;
    const ride = (
      from: number,
      ahead: number,
      memory: MovingCarMemory | undefined,
    ): readonly Placed[] =>
      Array.from({ length: 3 * SWITCH }, (_, f) => {
        const rider = from + f * FRAME_METRES;
        const paced = f >= SWITCH && f < 2 * SWITCH;
        return placedAt(
          freeRide(ROAD, rider, {
            ...(paced ? { botDistance: metres(rider + ahead) } : {}),
            ...(memory === undefined ? {} : { movingCarMemory: memory }),
          }),
        );
      });
    /** How far along its cross street from the route a crossing car is, metres. */
    const offTheRoute = (car: MovingCar): number =>
      Math.abs(nearestOnDrawnRoad(ROAD.profile, ROAD.origin, car.x, car.z, 80)?.lateral ?? 80);
    const pops = (frames: readonly Placed[]): readonly string[] => {
      const found: string[] = [];
      // Each car that has crossed, and left the frame with room in it.
      const crossed = new Set<number>();
      frames.forEach((frame, f) => {
        const before = frames[f - 1];
        if (before === undefined) return;
        const crossingOf = (each: Placed): readonly MovingCar[] =>
          each.cars.filter((car) => car.kind === 'crossing');
        for (const car of crossingOf(frame)) {
          const was = crossingOf(before).find((each) => each.look === car.look);
          if (was !== undefined) {
            const moved = Math.hypot(car.x - was.x, car.z - was.z);
            // CROSSING_CAR_PACE's 0.7 of the rider's frame, twice that while
            // it catches a lead up (`scene.ts` §`CROSSING_CATCH_UP`), and a bend's give.
            if (moved > 2 * 0.7 * FRAME_METRES + 0.5) {
              found.push(`frame ${String(f)}: ${moved.toFixed(1)} m in a frame`);
            }
          } else if (crossed.has(car.look)) {
            found.push(`frame ${String(f)}: a car that had crossed, drawn again`);
          } else if (
            before.cars.length < MOVING_CARS_MAX &&
            offTheRoute(car) < 35 &&
            Math.hypot(car.x - frame.rider.x, car.z - frame.rider.z) < 140
          ) {
            found.push(
              `frame ${String(f)}: drawn first ${offTheRoute(car).toFixed(1)} m off the route`,
            );
          }
        }
        for (const was of crossingOf(before)) {
          if (frame.cars.some((each) => each.look === was.look)) continue;
          if (frame.cars.length < MOVING_CARS_MAX) crossed.add(was.look);
          if (
            frame.cars.length < MOVING_CARS_MAX &&
            offTheRoute(was) < 35 &&
            Math.hypot(was.x - before.rider.x, was.z - before.rider.z) < 140
          ) {
            found.push(`frame ${String(f)}: gone ${offTheRoute(was).toFixed(1)} m off the route`);
          }
        }
      });
      return found;
    };
    // #4441: each ride below has a crossing the same ride with nothing
    // remembered jumps, pops or draws again. 1 000 m with the pacer 70 m ahead
    // and 2 500 m with it 40 m ahead had none, no crossing under way at a
    // switch and none held as gone, so guarded nothing; their frames, and the
    // control's over every ride, ran this case past the default under coverage.
    let switchedInView = 0;
    let goneHeld = 0;
    for (const [from, ahead] of rides) {
      const memory = movingCarMemory();
      const frames = ride(from, ahead, memory);
      // What it holds as gone it forgets once nothing would place it again.
      goneHeld += memory.held?.gone.size ?? 0;
      placedAt(freeRide(ROAD, from + 3 * SWITCH * FRAME_METRES + 500, { movingCarMemory: memory }));
      expect(memory.held?.gone.size).toBe(0);
      expect(
        pops(frames).slice(0, 3),
        `${String(from)} m, the pacer ${String(ahead)} m ahead`,
      ).toEqual([]);
      for (const f of [SWITCH, 2 * SWITCH]) {
        const crossing = (frame: Placed | undefined): boolean =>
          frame?.cars.some((car) => car.kind === 'crossing') === true;
        if (crossing(frames[f - 1]) && crossing(frames[f])) switchedInView += 1;
      }
    }
    // Not vacuous: crossings under way at the switches, and the same rides
    // with nothing remembered do jump — the control, which stops at the first
    // ride that does (#4441).
    expect(switchedInView).toBeGreaterThanOrEqual(leastInView);
    expect(goneHeld).toBeGreaterThan(0);
    expect(rides.some(([from, ahead]) => pops(ride(from, ahead, undefined)).length > 0)).toBe(true);
  };

  // #4701: the six rides in two cases, each with a car held as gone and a ride
  // the control finds a jump on. The one with a crossing in view at a switch is
  // the 640 m one, so only its case asks for it.
  it('moves no crossing car in view along its path at a stroke, nor brings one into view part way along it, when the pacer is switched on or off', () => {
    popsNone(
      [
        [400, 120],
        [520, 120],
        [640, 60],
      ],
      1,
    );
  });

  it('moves none, nor brings one into view part way along it, further up the road', () => {
    popsNone(
      [
        [1_300, 200],
        [1_900, 90],
        [700, 50],
      ],
      0,
    );
  });

  it('holds a crossed car as gone at least as far past its junction as any crossing car can still be placed', () => {
    // #4371 review (round 3): the lead-lost test below pins CROSSING_GONE_METRES
    // from below only on its own road. This is the bound from the constants: a
    // car placed by the rider's own distance is on its path at most
    // CROSSING_REACH_METRES / its slowest pace past the point it starts, less
    // the junction's clearance, so forgetting it sooner could draw it again.
    expect(CROSSING_GONE_METRES).toBeGreaterThanOrEqual(
      CROSSING_REACH_METRES / CROSSING_CAR_PACE[0] - JUNCTION_CLEAR_METRES,
    );
  });

  /** Rides past a junction, each from its first number with the pacer its second ahead, at least `leastGone` of them with a car held as gone at the switch. */
  const drawsNoneAgain = (rides: readonly (readonly [number, number])[], leastGone: number) => {
    // The pacer up the road places each crossing car; one that has crossed by
    // the pacer's distance is, by the rider's own, behind, still on its path
    // until the rider is some way past its junction. The pacer switched off
    // with such a car held as gone: the ride forgets it only once nothing would
    // place it again, not as the rider passes its junction.
    const PACED = 80;
    let goneAtTheSwitch = 0;
    for (const [from, ahead] of rides) {
      const memory = movingCarMemory();
      const frames: Placed[] = [];
      for (let f = 0; f < PACED + 150; f += 1) {
        const rider = from + f * FRAME_METRES;
        if (f === PACED) goneAtTheSwitch += memory.held?.gone.size ?? 0;
        frames.push(
          placedAt(
            freeRide(ROAD, rider, {
              ...(f < PACED ? { botDistance: metres(rider + ahead) } : {}),
              movingCarMemory: memory,
            }),
          ),
        );
      }
      const crossed = new Set<number>();
      const again: string[] = [];
      frames.forEach((frame, f) => {
        const before = frames[f - 1];
        if (before === undefined) return;
        for (const car of frame.cars) {
          if (car.kind !== 'crossing' || !crossed.has(car.look)) continue;
          if (!before.cars.some((each) => each.look === car.look)) {
            again.push(`frame ${String(f)}: car ${String(car.look)} drawn again`);
          }
        }
        for (const was of before.cars) {
          if (was.kind !== 'crossing' || frame.cars.length >= MOVING_CARS_MAX) continue;
          if (!frame.cars.some((each) => each.look === was.look)) crossed.add(was.look);
        }
      });
      expect(again, `${String(from)} m, the pacer ${String(ahead)} m ahead`).toEqual([]);
    }
    // Not vacuous: cars held as gone when the pacer is switched off.
    expect(goneAtTheSwitch).toBeGreaterThanOrEqual(leastGone);
  };

  // #4701: the five rides in two cases. The one with a car held as gone when
  // the pacer is switched off is the 700 m one, so only its case asks for it.
  it('never draws a crossing car that has crossed again when the lead is lost, as the rider rides past its junction', () => {
    drawsNoneAgain(
      [
        [600, 60],
        [700, 150],
        [1_200, 100],
      ],
      1,
    );
  });

  it('never draws a crossing car that has crossed again when the lead is lost, further up the road', () => {
    drawsNoneAgain(
      [
        [1_800, 150],
        [2_100, 60],
      ],
      0,
    );
  });

  it('carries cars beside the pacer and in a group ride, and none for the same group frames unsaid', () => {
    const places = Array.from({ length: 120 }, (_, index) => 200 + index * 25);
    const carsOn = (more: (along: number) => Partial<SceneInput>): number =>
      places.reduce(
        (sum, along) => sum + placedAt(freeRide(ROAD, along, more(along))).cars.length,
        0,
      );
    const group = (along: number, groupRide: boolean): Partial<SceneInput> => ({
      groupRide,
      steeredLateral: 0,
      raceBots: SINGLE_FILE.map((bot) => ({
        distanceMetres: along + bot.gap,
        speedMetresPerSecond: 8,
        lateralMetres: bot.lateral,
        laidOut: true,
      })),
    });
    expect(carsOn((along) => ({ botDistance: metres(along + 3) }))).toBeGreaterThan(0);
    expect(carsOn((along) => group(along, true))).toBeGreaterThan(0);
    expect(carsOn((along) => group(along, false))).toBe(0);
  });

  it('goes red with every bicycle six metres bigger, three either side: the cars pass the riders — the control', () => {
    expect(PACER.flatMap(([, ride]) => touches(ride, 6)).length).toBeGreaterThan(0);
    expect(GROUP.flatMap(([, ride]) => touches(ride, 6)).length).toBeGreaterThan(0);
  });
});

// --- Twice the traffic on a country road — #4368 -------------------------

/**
 * #4368's rates, as the owner ruled them on 2026-12-14: twice #3283's 0.5
 * oncoming cars a kilometre on a country lane, and twice #2722's 0.08
 * scenery cyclists a 250 m cell in open country. Written as numbers here, so
 * a change to either constant is a change to this test.
 */
const COUNTRY_CARS_PER_KM = 1;
const COUNTRY_CYCLISTS_PER_CELL = 0.16;

/** What they were before the ruling, which a placed ride must stand clear of. */
const BEFORE_RULING = { carsPerKm: 0.5, cyclistsPerCell: 0.08 } as const;

/** What towns hold, which the ruling leaves as it was. */
const TOWN_CARS_PER_KM = 2.5;
const TOWN_CYCLISTS_PER_CELL = 0.35;

/**
 * How long the straight country lane is, metres: **200 km**. About 160 km of
 * it is out of a village, where twice a rate's count stands more than three
 * standard deviations clear of the rate's own, both ways.
 */
const LANE_LENGTH = 200_000;

/**
 * Where the seeded lane's first car meets the rider, metres, rounded: a car
 * **only the doubled rate draws** — its cell's draw falls between #3283's
 * 0.05 a cell and the ruling's 0.1, so at 0.5 a km it is not there. The
 * rides past it start short of it where no car is in reach, so a ride's
 * memory of its cars is as a ride's from the start would be.
 */
const DOUBLED_ONLY_MEETING = 220;

/** A straight country lane of `length`, mapped along the whole of it, with no cross street. */
function straightLane(length: number): Ride {
  const profile = northRoute(length, () => 10);
  const origin = corridorOrigin(profile);
  const end = profile.totalDistance - 5;
  const line: [number, number][] = [];
  for (let at = 0; at < end; at += 50) line.push([at, 0]);
  line.push([end, 0]);
  const corridor: WorldCorridor = {
    routeId: 'country-lane-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -length - 500, maxZ: length + 500 }],
    landUse: [],
    buildings: [],
    paths: [],
    streets: [
      {
        kind: 'minor_road',
        kindDetail: 'unclassified',
        grade: 'ground',
        line: ringBeside(profile, origin, line),
      },
    ],
  };
  return { profile, origin, corridor, land: landClassMask(corridor) };
}

/** How many of something a placed ride met, out of how many cells that could each have held one. */
interface Tally {
  readonly met: number;
  readonly cells: number;
}

/** What a placed ride met: its oncoming cars on the lane and in a town, and its cyclists in open country and in a town. */
interface RideTally {
  readonly laneCars: Tally;
  readonly townCars: Tally;
  readonly countryCyclists: Tally;
  readonly townCyclists: Tally;
}

/**
 * Every oncoming car and scenery cyclist the cells of `on` draw that a placed
 * frame carries, read back off the frame where each meets the rider — level
 * with the rider, so surely in reach — and sorted by the road where it meets
 * the rider, as `scene.ts` §`trafficOf` reads the road. One placed frame for
 * each thing drawn, rather than a frame every 60 m of the lane.
 */
function tallyOf(on: Ride): RideTally {
  const { profile } = on;
  const seed = scatterSeed(profile);
  const town = townAt(profile, seed, NO_URBAN_CLASS);
  const setting = trafficSettingAt(profile, on.origin, on.corridor, town);
  // The frame level with each: only the cars, or only the cyclists, `placedAt` would place in it.
  const levelWith = (meeting: number) => {
    const input = freeRide(on, Math.min(Math.max(meeting, 0), profile.totalDistance));
    const rider = drawnRiderDistance(input);
    const corridor = roadCorridor(profile, on.origin, rider);
    return { input, corridor, riders: placedRiders(input, corridor), rider };
  };
  const cars: number[] = [];
  const carGrid = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
  for (let cell = carGrid.first; cell <= carGrid.last; cell += 1) {
    const car = oncomingCarOf(profile, seed, setting, cell);
    if (car === undefined) continue;
    const { input, corridor, riders } = levelWith(car.meeting);
    const placed = placedMovingCars(input, corridor, riders, groundOf(input, corridor));
    if (placed.some((each) => each.kind === 'oncoming' && each.look === car.key)) {
      cars.push(car.meeting);
    }
  }
  const cyclists: Encounter[] = [];
  const cyclistGrid = sceneryGrid(profile, CYCLIST_CELL_METRES);
  for (let cell = cyclistGrid.first; cell <= cyclistGrid.last; cell += 1) {
    const encounter = encounterOf(profile, seed, town, cell);
    if (encounter === undefined) continue;
    const { input, corridor, riders, rider } = levelWith(encounter.meeting);
    const placed = placedCyclists(input, corridor, riders).some(
      (each) =>
        each.kind === encounter.kind &&
        Math.abs(cyclistAlong(encounter, rider) - each.along) < 1e-6,
    );
    if (placed) cyclists.push(encounter);
  }
  // How much of the ride is each road, a sample every 50 m: half a car's
  // cell, and a fifth of a cyclist's. Sampled every 10 m it cost a second.
  const sample = 50;
  let laneMetres = 0;
  let townCarMetres = 0;
  let townMetres = 0;
  for (let along = sample / 2; along < profile.totalDistance; along += sample) {
    const here = setting(along);
    if (here === 'lane') laneMetres += sample;
    if (here === 'town') townCarMetres += sample;
    if (town(along)) townMetres += sample;
  }
  const countryMetres = profile.totalDistance - townMetres;
  const carsWhere = (kind: 'lane' | 'town'): number =>
    cars.filter((meeting) => setting(meeting) === kind).length;
  const inTown = cyclists.filter((each) => town(each.meeting)).length;
  return {
    laneCars: { met: carsWhere('lane'), cells: laneMetres / MOVING_CAR_CELL_METRES },
    townCars: { met: carsWhere('town'), cells: townCarMetres / MOVING_CAR_CELL_METRES },
    countryCyclists: {
      met: cyclists.length - inTown,
      cells: countryMetres / CYCLIST_CELL_METRES,
    },
    townCyclists: { met: inTown, cells: townMetres / CYCLIST_CELL_METRES },
  };
}

/**
 * Where on `on` a car the lane's cells drew meets the rider within 20 m of
 * where an oncoming cyclist does, metres: the car's meeting point. The two
 * share the other half of the road, and the car, the faster, passes the
 * cyclist in sight of the rider — where `moving-cars.ts` §`oncomingCarKept`
 * has work to do.
 */
function closeCallsOnTheLane(on: Ride): readonly number[] {
  const { profile } = on;
  const seed = scatterSeed(profile);
  const town = townAt(profile, seed, NO_URBAN_CLASS);
  const setting = trafficSettingAt(profile, on.origin, on.corridor, town);
  const cyclistGrid = sceneryGrid(profile, CYCLIST_CELL_METRES);
  const cyclists: number[] = [];
  for (let cell = cyclistGrid.first; cell <= cyclistGrid.last; cell += 1) {
    const encounter = encounterOf(profile, seed, town, cell);
    if (encounter?.kind === 'oncoming') cyclists.push(encounter.meeting);
  }
  const carGrid = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
  const close: number[] = [];
  for (let cell = carGrid.first; cell <= carGrid.last; cell += 1) {
    const car = oncomingCarOf(profile, seed, setting, cell);
    if (car === undefined || setting(car.meeting) !== 'lane') continue;
    if (cyclists.some((meeting) => Math.abs(meeting - car.meeting) < 20)) close.push(car.meeting);
  }
  return close;
}

/** Three standard deviations either side of what `cells` draws at `chance` each meet. */
function threeSigma(cells: number, chance: number): readonly [number, number] {
  const mean = cells * chance;
  const spread = 3 * Math.sqrt(cells * chance * (1 - chance));
  return [mean - spread, mean + spread];
}

describe('twice the traffic on a country road, towns as they were — #4368', () => {
  /**
   * The straight country lane: a lane's cars, the cyclists' country rate
   * outside its villages. Straight, because the winding {@link ROAD}'s racing
   * line crosses the centre at every apex, which keeps a lane's few cars off
   * it. Built, with the tally the first two tests share and, since #4701, the
   * last one's rides, before the tests rather than as the file is collected;
   * the frames the other two read are placed inside each.
   */
  let COUNTRY: Ride;
  let TALLY: RideTally;
  let SHARED: ReturnType<typeof shared>;
  beforeAll(() => {
    COUNTRY = straightLane(LANE_LENGTH);
    TALLY = tallyOf(COUNTRY);
  });
  // A hook of its own: the two together are near one hook's 10 s on CI (#4701).
  beforeAll(() => {
    SHARED = shared();
  });
  /**
   * How far either side of where a car meets the rider a ride past it runs,
   * metres: **130**, where #4363's rides run 200. A car is drawn only while
   * the rider is within 150 / (1 + 1.3) ≈ 65 m of that place
   * (`MOVING_CAR_DRAW_METRES` at the slowest `ONCOMING_CAR_PACE`), or 75 m
   * with a bot 10 m up the road; the control's wider car touches somebody
   * 118 to 120 m past one of the lane's close calls, inside the 130.
   */
  const PAST = 130;
  const frames = (2 * PAST) / FRAME_METRES;
  /** The frames of a ride {@link FRAME_METRES} apart, from {@link PAST} short of `meeting` to {@link PAST} past it. */
  const around = (meeting: number, more: Partial<SceneInput> = {}): readonly Placed[] =>
    Array.from({ length: frames }, (_, f) =>
      placedAt(freeRide(COUNTRY, meeting - PAST + f * FRAME_METRES, more)),
    );
  const left = LANE_OFFSETS_METRES[0] as number;
  /**
   * Past the car only the doubled rate draws: the pacer on the wheel, and
   * the rider and a bot pulled off into the oncoming cars' way — each with
   * the frames of a rider alone at the same places, which say where the car
   * is in reach.
   */
  const shared = (): readonly (readonly [string, readonly Handed[], readonly Placed[]])[] => {
    const at = (frame: number): number => DOUBLED_ONLY_MEETING - PAST + frame * FRAME_METRES;
    const alone = Array.from({ length: frames }, (_, f) => placedAt(freeRide(COUNTRY, at(f))));
    const group = (bots: readonly GroupPlace[], steered: number): readonly Handed[] => {
      const memory = movingCarMemory();
      return Array.from({ length: frames }, (_, f) =>
        groupFrame(memory, at(f), bots, steered, 8, COUNTRY),
      );
    };
    const name = (what: string): string =>
      `${what}, the car meeting at ${String(DOUBLED_ONLY_MEETING)} m`;
    return [
      [
        name('the pacer on the wheel'),
        pacerRide((f) => ({ rider: at(f), pacer: at(f) + 2.5 }), frames, 8, COUNTRY),
        alone,
      ],
      [name('the rider pulled off'), group(SINGLE_FILE, left), alone],
      [name('a bot pulled off'), group([...SINGLE_FILE, { gap: 10, lateral: left }], 0), alone],
    ];
  };

  it('meets an oncoming car about every kilometre and a cyclist about every 1.5 km out of town, read off a placed ride', () => {
    expect(ONCOMING_CARS_PER_KM.lane).toBe(COUNTRY_CARS_PER_KM);
    expect(CYCLISTS_PER_CELL.country).toBe(COUNTRY_CYCLISTS_PER_CELL);
    const { laneCars, countryCyclists } = TALLY;
    console.log(
      `#4368: lane ${String(laneCars.met)} cars over ${String(laneCars.cells)} cells, ` +
        `country ${String(countryCyclists.met)} cyclists over ${countryCyclists.cells.toFixed(0)} cells`,
    );
    const carChance = (km: number): number => (km * MOVING_CAR_CELL_METRES) / 1_000;
    // What the ride met, near the ruling's rates…
    const [fewestCars, mostCars] = threeSigma(laneCars.cells, carChance(COUNTRY_CARS_PER_KM));
    expect(laneCars.met).toBeGreaterThanOrEqual(fewestCars);
    expect(laneCars.met).toBeLessThanOrEqual(mostCars);
    const [fewestCyclists, mostCyclists] = threeSigma(
      countryCyclists.cells,
      COUNTRY_CYCLISTS_PER_CELL,
    );
    expect(countryCyclists.met).toBeGreaterThanOrEqual(fewestCyclists);
    expect(countryCyclists.met).toBeLessThanOrEqual(mostCyclists);
    // …and more than the rates before it could have met.
    expect(laneCars.met).toBeGreaterThan(
      threeSigma(laneCars.cells, carChance(BEFORE_RULING.carsPerKm))[1],
    );
    expect(countryCyclists.met).toBeGreaterThan(
      threeSigma(countryCyclists.cells, BEFORE_RULING.cyclistsPerCell)[1],
    );
  });

  it('leaves a town’s and a main road’s traffic as it was', () => {
    expect(ONCOMING_CARS_PER_KM.town).toBe(TOWN_CARS_PER_KM);
    expect(ONCOMING_CARS_PER_KM.major).toBe(5);
    expect(ONCOMING_CARS_PER_KM.path).toBe(0);
    expect(CYCLISTS_PER_CELL.town).toBe(TOWN_CYCLISTS_PER_CELL);
    // Read off the same ride, through its villages.
    const { townCars, townCyclists } = TALLY;
    const [fewestCars, mostCars] = threeSigma(
      townCars.cells,
      (TOWN_CARS_PER_KM * MOVING_CAR_CELL_METRES) / 1_000,
    );
    expect(townCars.met).toBeGreaterThanOrEqual(fewestCars);
    expect(townCars.met).toBeLessThanOrEqual(mostCars);
    const [fewestCyclists, mostCyclists] = threeSigma(townCyclists.cells, TOWN_CYCLISTS_PER_CELL);
    expect(townCyclists.met).toBeGreaterThanOrEqual(fewestCyclists);
    expect(townCyclists.met).toBeLessThanOrEqual(mostCyclists);
  });

  // #4701: a case for the racing line and one for the centre line, where one rode both.
  it('keeps every car on a country lane out of the rider’s half and clear of the rider, a cyclist and another car', () => {
    // Every place on the lane a car and an oncoming cyclist meet the rider close together, and every frame of a ride past each.
    const closeCalls = closeCallsOnTheLane(COUNTRY);
    const pastEach = closeCalls.map((meeting) => around(meeting));
    const solo = pastEach.flat();
    expect(violations(solo, 0, COUNTRY).slice(0, 5)).toEqual([]);
    // Not vacuous: close calls, the oncoming cyclist drawn at each, and cars on the stretches ridden.
    expect(closeCalls.length).toBeGreaterThan(0);
    for (const past of pastEach) {
      expect(past.some((frame) => frame.cyclists.some((each) => each.kind === 'oncoming'))).toBe(
        true,
      );
    }
    expect(solo.some((frame) => frame.cars.some((car) => car.kind === 'oncoming'))).toBe(true);
  });

  it('keeps every car on a country lane clear of a rider on the centre line, a cyclist and another car', () => {
    const centre = closeCallsOnTheLane(COUNTRY).flatMap((meeting) =>
      around(meeting, { centreline: true }),
    );
    expect(violations(centre, 0, COUNTRY).slice(0, 5)).toEqual([]);
    // The control: a car a metre wider comes within the gap of somebody.
    expect(violations(centre, 1, COUNTRY).length).toBeGreaterThan(0);
  });

  it('never draws a car over a rider or a cyclist beside the pacer or in a group on a country lane', () => {
    // The car the lane's cells draw meeting the rider there, at the doubled rate only.
    const { profile } = COUNTRY;
    const seed = scatterSeed(profile);
    const setting = trafficSettingAt(
      profile,
      COUNTRY.origin,
      COUNTRY.corridor,
      townAt(profile, seed, NO_URBAN_CLASS),
    );
    const grid = sceneryGrid(profile, MOVING_CAR_CELL_METRES);
    const cell = Math.floor((DOUBLED_ONLY_MEETING + grid.shift) / grid.span);
    const doubled = oncomingCarOf(profile, seed, setting, cell);
    expect(doubled?.meeting).toBeCloseTo(DOUBLED_ONLY_MEETING, -1);
    expect(setting(DOUBLED_ONLY_MEETING)).toBe('lane');
    const drawsIt = (frame: { readonly cars: readonly MovingCar[] }): boolean =>
      frame.cars.some((each) => each.kind === 'oncoming' && each.look === doubled?.key);
    const rides = SHARED;
    const [pacer, ...pulledOff] = rides;
    // Not vacuous: both pulled-off rides have that car to keep out of everybody's way — a frame where a rider alone is drawn it and they are not…
    expect(
      pulledOff
        .filter(([, ride, alone]) =>
          ride.some((frame, f) => !drawsIt(frame) && alone[f] !== undefined && drawsIt(alone[f])),
        )
        .map(([name]) => name),
    ).toEqual(pulledOff.map(([name]) => name));
    // …and the pacer's ride draws it, so the clearance below is measured to a car.
    expect(pacer?.[1].some(drawsIt), pacer?.[0]).toBe(true);
    for (const [name, ride] of rides) {
      expect(touches(ride).slice(0, 3), name).toEqual([]);
      let least = Infinity;
      for (const frame of ride) {
        for (const car of frame.cars) {
          for (const marker of frame.markers) {
            least = Math.min(least, outside(carFootprint(car), marker.x, marker.z));
          }
        }
      }
      expect(least, name).toBeGreaterThan(MOVING_CAR_CLEAR_METRES - BEND_GIVES_METRES);
    }
    // And cyclists on the stretches ridden.
    expect(rides.some(([, ride]) => ride.some((frame) => frame.cyclists.length > 0))).toBe(true);
  });
});
