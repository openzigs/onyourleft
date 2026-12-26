// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment node

/**
 * #4408, ADR 0116: a ride takes its map data up while it rides, and nothing
 * the rider can see changes as it does.
 *
 * What is held here is `sceneFrame`'s own answer — everything the renderer is
 * handed — for a rider with no corridor and for the same rider with a late
 * one: the two are the same frame at every place the rider may be when the
 * world changes, and a different one further on. The corridor has something
 * of every kind the map has, all along the road and out past the horizon.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { metres, metresPerSecond } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature, StreetFeature } from '@onyourleft/map-features';

import {
  buildingBeside,
  landBeside,
  rectangleBeside,
  ringBeside,
  streetBeside,
} from './footprint-fixtures-testing';
import {
  LATE_SCENERY_AHEAD_METRES,
  LATE_SCENERY_CLEAR_METRES,
  lateScenerySteps,
  prepareLateScenery,
  rideScenerySteps,
  sceneryAgain,
  type RideScenery,
} from './late-scenery';
import { composedInView } from './composed/composed-scenery';
import { fixtureComposition, fixtureLamps, fixtureRow } from './composed/fixture-testing';
import { footwayGround, footwayGroundSteps, footwaySurfacesSteps } from './footway-surfaces';
import { streetMapCellsSteps, streetMapIndex } from './hud/street-map';
import { terrainCorridor } from './landform';
import type { SceneFrame } from './port';
import { northRoute } from './route-fixtures-testing';
import { MAPPED_BUILDING_REACH_METRES } from './realistic-budget';
import { scatterSeed } from './scatter';
import { placedMovingCars, placedRiders, sceneFrame, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { finished } from './steps';
import { corridorOrigin, drawnRoadPosition, roadCorridor } from './terrain';
import type { WorldCorridor } from './world-data/corridor';

const LENGTH = 6_000;
const PROFILE = northRoute(LENGTH, (along) => 10 + 8 * Math.sin(along / 300));
const ORIGIN = corridorOrigin(PROFILE);
const CHOICE = { facadeKit: true, streetNames: true };

/** Map data of every kind, every 200 m of the road and 1 500 m out either side of it. */
function everything(): WorldCorridor {
  const beside = (...pairs: (readonly [number, number])[]) => ringBeside(PROFILE, ORIGIN, pairs);
  const land: LandUseFeature[] = [];
  const buildings: BuildingFeature[] = [];
  const streets: StreetFeature[] = [];
  const area = (
    layer: LandUseFeature['layer'],
    kind: string,
    from: number,
    near: number,
    far: number,
  ) => land.push(landBeside(PROFILE, ORIGIN, layer, kind, from, from + 190, near, far));
  for (let along = 20; along + 200 < LENGTH; along += 200) {
    area('landuse', 'residential', along, 10, 90);
    area('landuse', 'park', along, -10, -120);
    area('water', 'water', along, 200, 420);
    area('water', 'ocean', along, -700, -1_500);
    area('landuse', 'farmland', along, 450, 1_500);
    for (const lateral of [18, 40, -30]) {
      buildings.push(
        buildingBeside(PROFILE, ORIGIN, [rectangleBeside(along + 60, lateral, 9, 9)], 6),
      );
    }
    streets.push(
      streetBeside(
        PROFILE,
        ORIGIN,
        [
          [along + 100, -400],
          [along + 100, 0],
          [along + 100, 400],
        ],
        'residential',
      ),
    );
  }
  streets.push({
    ...streetBeside(
      PROFILE,
      ORIGIN,
      [
        [0, 0],
        [LENGTH - 5, 0],
      ],
      'secondary',
    ),
    ...{ name: 'Placeholder Road' },
  });
  const across = (along: number) => beside([along, -900], [along, 900]);
  return {
    routeId: 'late',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -1_600, maxX: 1_600, minZ: -1_600, maxZ: LENGTH + 1_600 }],
    landUse: land,
    buildings,
    streets,
    paths: [
      { kind: 'path', kindDetail: 'sidewalk', line: beside([0, 6], [LENGTH - 5, 6]) },
      { kind: 'path', kindDetail: 'footway', line: beside([0, -20], [LENGTH - 5, -20]) },
    ],
    waterLines: [350, 1_150, 2_150, 3_150, 4_150].map((along) => ({
      kind: 'river',
      line: across(along),
    })),
    rails: [650, 1_650, 2_650, 3_650, 4_650].map((along) => ({
      kindDetail: 'rail',
      grade: 'ground',
      line: across(along),
    })),
    signals: [320, 1_320, 2_320, 3_320].map((along) => {
      const [x, z] = beside([along, 5]);
      return { kind: 'traffic_signals', x: x as number, z: z as number };
    }) as unknown as NonNullable<WorldCorridor['signals']>,
  };
}

const WHOLE = everything();

function inputAt(rider: number, scenery?: RideScenery): SceneInput {
  const start = atStartLine(PROFILE);
  return {
    profile: PROFILE,
    origin: ORIGIN,
    state: { ...start, ride: { speed: metresPerSecond(8), distance: metres(rider) } },
    scatterItems: 400,
    structureItems: 36,
    people: 12,
    sceneryCyclists: true,
    parkedCars: true,
    movingCars: true,
    streetNames: scenery?.streetNames ?? [],
    ...(scenery === undefined
      ? {}
      : {
          worldCorridor: scenery.corridor,
          landClass: scenery.land,
          mappedBuildings: scenery.buildings,
          mappedTown: scenery.town,
        }),
  };
}

/** The moving cars alone, which need none of the scenery built. */
function carsAt(rider: number, scenery: RideScenery): number {
  const input = inputAt(rider, scenery);
  const road = roadCorridor(PROFILE, ORIGIN, rider);
  const ground = terrainCorridor(PROFILE, ORIGIN, road, scatterSeed(PROFILE), scenery.land);
  return placedMovingCars(input, road, placedRiders(input, road), ground).length;
}

/**
 * What a frame draws: every number in it, less the lists with nothing in them
 * — a frame with a corridor names a list of parked cars where one without has
 * none — and `lease`, which counts the frames built.
 */
function drawn(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) return drawn(Array.from(value as Float32Array));
  if (Array.isArray(value)) return value.length === 0 ? undefined : value.map(drawn);
  if (typeof value === 'function') return undefined;
  if (typeof value !== 'object' || value === null) return value;
  const kept = Object.entries(value).flatMap(([key, each]) => {
    const inner = key === 'lease' ? undefined : drawn(each);
    return inner === undefined ? [] : [[key, inner] as const];
  });
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

/** How many of the ride's mapped buildings a rider is near enough to be drawn (`MappedBuildingBelt`). */
function buildingsInReach(rider: number, scenery: RideScenery): number {
  const at = drawnRoadPosition(PROFILE, ORIGIN, rider);
  return scenery.buildings.plans.filter(
    (plan) =>
      Math.hypot(plan.centroid.x - at.x, plan.centroid.z - at.z) <
      MAPPED_BUILDING_REACH_METRES + 50,
  ).length;
}

/**
 * The parts of a frame that differ, by name. `mappedBuildings` is the ride's
 * whole index and where to read it from, and never what is drawn of it: that
 * is {@link buildingsInReach}.
 */
function changed(rider: number, scenery: RideScenery): string[] {
  const parts = (frame: SceneFrame) =>
    drawn({ ...frame, mappedBuildings: undefined }) as Record<string, unknown>;
  const before = parts(sceneFrame(inputAt(rider)));
  const after = parts(sceneFrame(inputAt(rider, scenery)));
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}

describe('a ride’s map data, taken up while it rides — #4408, ADR 0116', () => {
  const from = 300;
  const late = finished(lateScenerySteps(WHOLE, PROFILE, CHOICE, from, LATE_SCENERY_AHEAD_METRES));
  if (late === undefined) throw new Error('nothing taken up');
  // The same map, had the ride had it from the start.
  const whole = finished(rideScenerySteps(WHOLE, PROFILE, CHOICE));

  it.each([from, from + 340, from + 700, from + LATE_SCENERY_AHEAD_METRES])(
    'changes nothing in the frame of a rider who is at %i m when it is taken up',
    (rider) => {
      expect(changed(rider, late)).toEqual([]);
      expect(buildingsInReach(rider, late)).toBe(0);
    },
  );

  it('is a world that would have changed under the rider had none of it been kept out', () => {
    // The control on the test above: the fixture has something in view of each.
    expect(changed(from, whole)).toEqual(
      expect.arrayContaining([
        'terrain',
        'water',
        'sideRoads',
        'scatter',
        'people',
        'footways',
        'signalPosts',
      ]),
    );
    expect(buildingsInReach(from, whole)).toBeGreaterThan(0);
  });

  it('is there further on: the map’s buildings, streets, names and cars', () => {
    const past = from + LATE_SCENERY_AHEAD_METRES + LATE_SCENERY_CLEAR_METRES + 300;
    const parts = changed(past, late);
    expect(parts).toEqual(
      expect.arrayContaining(['terrain', 'water', 'sideRoads', 'footways', 'people']),
    );
    expect(buildingsInReach(past, late)).toBeGreaterThan(0);
    expect(late.streetNames.length).toBeGreaterThan(0);
    // The same houses as on a ride that had the map from the start.
    expect(buildingsInReach(past + 600, late)).toBe(buildingsInReach(past + 600, whole));
  });

  it('drives no car in the stretch that was kept out, and does past it', () => {
    const kept = from + LATE_SCENERY_AHEAD_METRES + LATE_SCENERY_CLEAR_METRES;
    let inside = 0;
    let beyond = 0;
    for (let rider = from; rider < kept - 200; rider += 100) inside += carsAt(rider, late);
    for (let rider = kept + 200; rider < LENGTH - 200; rider += 100) {
      beyond += carsAt(rider, late);
    }
    expect(inside).toBe(0);
    expect(beyond).toBeGreaterThan(0);
  });

  it('leaves the footways’ index to no frame: it is filled as the scenery is planned', () => {
    const scenery = finished(
      lateScenerySteps(WHOLE, PROFILE, CHOICE, from, LATE_SCENERY_AHEAD_METRES),
    );
    if (scenery === undefined) throw new Error('nothing taken up');
    const packed = vi.spyOn(Float32Array, 'from');
    /** The lists of segments packed while `corridor`'s first frame is built: five numbers each. */
    const lengthsPacked = (corridor: WorldCorridor): number[] => {
      packed.mockClear();
      sceneFrame(inputAt(from, { ...scenery, corridor }));
      return packed.mock.calls.map(([values]) => Array.from(values).length);
    };
    try {
      const planned = lengthsPacked(scenery.corridor);
      // The control: the same corridor, as one no planning has seen.
      const unseen = lengthsPacked({ ...scenery.corridor });
      const ribbons = Math.max(...unseen);
      expect(ribbons).toBeGreaterThan(500);
      expect(ribbons % 5).toBe(0);
      expect(planned).not.toContain(ribbons);
    } finally {
      packed.mockRestore();
    }
  });

  describe('with a built-in route’s own planting — #4645', () => {
    const composition = fixtureComposition({
      lengthMetres: LENGTH,
      covers: [[0, LENGTH]],
      plants: [fixtureRow({ to: LENGTH })],
      furniture: [fixtureLamps({ to: LENGTH })],
    });

    it('changes none of it under the rider', () => {
      const parts = (scenery?: RideScenery) => {
        const { scatter, setOut } = sceneFrame({ ...inputAt(from, scenery), composition });
        return drawn({ scatter, setOut });
      };
      const before = parts();
      expect(before).toHaveProperty('scatter');
      expect(before).toHaveProperty('setOut');
      expect(parts(late)).toEqual(before);
      // The control: the whole of the same map moves some of it.
      expect(parts(whole)).not.toEqual(before);
    });

    it('leaves the standing of it to no frame: it is stood as the scenery is planned', () => {
      const lookedUp = (planned: typeof composition): number => {
        const scenery = finished(
          rideScenerySteps({ ...WHOLE }, PROFILE, { ...CHOICE, composition: planned }),
        );
        const { corridor, land, buildings } = scenery;
        const seed = scatterSeed(PROFILE);
        const footways = footwayGround(corridor, PROFILE, ORIGIN, seed, land);
        let asked = 0;
        const counted = vi.spyOn(land, 'classAt').mockImplementation(() => {
          asked += 1;
          return 'park';
        });
        for (let rider = 0; rider < LENGTH; rider += 200) {
          const ground = { profile: PROFILE, origin: ORIGIN, seed, land, footways, buildings };
          composedInView(composition, ground, rider, rider, rider + 400);
        }
        counted.mockRestore();
        return asked;
      };
      expect(lookedUp(composition)).toBe(0);
      // The control: planned for another composition, this one is stood by the frames.
      expect(lookedUp({ ...composition })).toBeGreaterThan(1_000);
    });
  });

  it('leaves the street map’s shapes to no render: the whole corridor’s are filed as it is planned', () => {
    let reads = 0;
    const counted: WorldCorridor = Object.defineProperty({ ...WHOLE }, 'streets', {
      enumerable: true,
      get: () => {
        reads += 1;
        return WHOLE.streets;
      },
    });
    finished(lateScenerySteps(counted, PROFILE, CHOICE, from, LATE_SCENERY_AHEAD_METRES));
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    expect(streetMapIndex(counted, PROFILE).cells.size).toBeGreaterThan(0);
    expect(reads).toBe(0);
  });

  it('puts both of those down as often as there is a ribbon or a feature to file', () => {
    const { corridor, land } = whole;
    const asked = [{ ...corridor }, PROFILE, ORIGIN, scatterSeed(PROFILE), land] as const;
    finished(footwaySurfacesSteps(...asked));
    expect([...footwayGroundSteps(...asked)].length).toBeGreaterThan(50);
    const waters = corridor.landUse.filter((feature) => feature.layer === 'water');
    expect([...streetMapCellsSteps({ ...corridor })]).toHaveLength(
      waters.length + corridor.streets.length + corridor.paths.length,
    );
  });

  it('is nothing on a road the kept-out box holds all of', () => {
    const short = northRoute(1_500, () => 10);
    expect(
      finished(lateScenerySteps(WHOLE, short, CHOICE, 0, LATE_SCENERY_AHEAD_METRES)),
    ).toBeUndefined();
  });

  it('paints no street name where the ride names none', () => {
    const named = (streetNames: boolean) =>
      finished(rideScenerySteps(WHOLE, PROFILE, { facadeKit: true, streetNames })).streetNames;
    expect(named(true).length).toBeGreaterThan(0);
    expect(named(false)).toEqual([]);
  });
});

describe('the planning, a slice at a time', () => {
  /** What the browser is asked to run when it is idle. */
  let idle: (() => void)[] = [];
  let clock = 0;
  let asks = 0;

  beforeEach(() => {
    idle = [];
    clock = 0;
    asks = 0;
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
      idle.push(callback);
      return 0;
    });
    // Each time the planning looks at the clock, a millisecond has gone.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      asks += 1;
      clock += 1;
      return clock;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function prepare(rider: () => number, signal = new AbortController().signal) {
    const outcome: { scenery?: RideScenery | undefined; settled: boolean } = { settled: false };
    void prepareLateScenery({
      corridor: WHOLE,
      profile: PROFILE,
      choice: CHOICE,
      rider,
      signal,
    }).then((scenery) => {
      outcome.scenery = scenery;
      outcome.settled = true;
    });
    return outcome;
  }

  /** Runs one idle turn, and what follows from it. */
  async function turn(): Promise<void> {
    idle.shift()?.();
    for (let tick = 0; tick < 4; tick += 1) await Promise.resolve();
  }

  async function untilSettled(outcome: { settled: boolean }): Promise<number> {
    let turns = 0;
    for (; !outcome.settled && turns < 200_000; turns += 1) await turn();
    return turns;
  }

  it('does nothing until the browser is idle, and stops after a few milliseconds each time', async () => {
    const outcome = prepare(() => 0);
    expect(asks).toBe(0);
    await turn();
    // The start of the slice, and a look after each step until four have gone.
    expect(asks).toBeLessThanOrEqual(6);
    expect(outcome.settled).toBe(false);
    expect(await untilSettled(outcome)).toBeGreaterThan(50);
    expect(outcome.scenery?.corridor.keptOut).toBeDefined();
  });

  it('comes to the world the same steps come to in one go', async () => {
    const outcome = prepare(() => 0);
    await untilSettled(outcome);
    const whole = finished(lateScenerySteps(WHOLE, PROFILE, CHOICE, 0, LATE_SCENERY_AHEAD_METRES));
    expect(outcome.scenery).toBeDefined();
    // As text: a deep comparison of every wall's vertices takes seconds.
    const plans = JSON.stringify(outcome.scenery?.buildings.plans);
    expect(plans.length).toBeGreaterThan(1_000);
    expect(plans === JSON.stringify(whole?.buildings.plans)).toBe(true);
    expect(outcome.scenery?.streetNames).toEqual(whole?.streetNames);
  });

  it('plans again, from where the rider is, for one who rode out of the road kept for them', async () => {
    const places = [0, LATE_SCENERY_AHEAD_METRES + 1];
    let last = 0;
    const outcome = prepare(() => (last = places.shift() ?? last));
    await untilSettled(outcome);
    const box = outcome.scenery?.corridor.keptOut;
    // The route runs along z: twice the road, from the second place.
    const reach = (box?.maxZ ?? 0) - (box?.minZ ?? 0);
    expect(reach).toBeCloseTo(2 * LATE_SCENERY_AHEAD_METRES + 2 * LATE_SCENERY_CLEAR_METRES, -2);
  });

  it('hands nothing on, and asks for no more time, once the ride has ended', async () => {
    const ride = new AbortController();
    const outcome = prepare(() => 0, ride.signal);
    await turn();
    ride.abort();
    await turn();
    expect(outcome).toEqual({ settled: true, scenery: undefined });
    expect(idle).toEqual([]);
  });

  it('takes a frame’s turn where the browser has no idle time to give', async () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => idle.push(callback));
    const outcome = prepare(() => 0);
    await untilSettled(outcome);
    expect(outcome.scenery).toBeDefined();
  });
});

describe('the last ride’s scenery, for a ride that would plan the same — #4932', () => {
  const composition = fixtureComposition();
  const choice = { ...CHOICE, composition };
  const scenery = { corridor: WHOLE } as RideScenery;
  const last = { scenery, profile: PROFILE, choice };

  it('is that scenery, for the same map, line and choice', () => {
    expect(sceneryAgain(last, WHOLE, PROFILE, { ...choice })).toBe(scenery);
  });

  it.each([
    ['nothing planned yet', undefined, WHOLE, PROFILE, choice],
    ['another map, however alike', last, { ...WHOLE }, PROFILE, choice],
    ['another line over it', last, WHOLE, { ...PROFILE }, choice],
    ['another world', last, WHOLE, PROFILE, { ...choice, facadeKit: false }],
    ['its street names left out', last, WHOLE, PROFILE, { ...choice, streetNames: false }],
    ['another planting', last, WHOLE, PROFILE, { ...choice, composition: { ...composition } }],
    ['no planting', last, WHOLE, PROFILE, CHOICE],
  ] as const)('is not, for %s', (_, kept, corridor, profile, asked) => {
    expect(sceneryAgain(kept, corridor, profile, asked)).toBeUndefined();
  });
});
