// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * People walking and running — #1541. The pure half: where people walk, how
 * many, where each one is at a second of the ride, and the rule that keeps
 * every one of them off the carriageway. Read back through `sceneFrame`, the
 * path a ride takes, where it matters; the drawn half is the browser gate's.
 */

import { describe, expect, it } from 'vitest';

import { metres, seconds } from '@onyourleft/domain';
import type { LandUseFeature, PathFeature, StreetFeature } from '@onyourleft/map-features';

import { mappedJunctions, type Junction } from './cross-streets';

import { BARE_FROM_WINTER } from './bare-trees';
import { HOUSE_KIT } from './bicycle';
import { STRIDE_PER_HEIGHT, isGait } from './gait';
import {
  BUILD_HEIGHT,
  KNITTED,
  NO_PEOPLE,
  PEOPLE_BODIES,
  PEOPLE_FAR_MAX,
  PEOPLE_FAR_METRES,
  PEOPLE_NEAR_MAX,
  PEOPLE_NEAR_METRES,
  PEOPLE_PER_METRE,
  PERSON_CLEARANCE_METRES,
  PERSON_HALF_WIDTH_METRES,
  PERSON_HEIGHT,
  RUNNER_SHARE,
  VERGE_PEOPLE_PER_METRE,
  VERGE_WALK_FROM_CENTRE_METRES,
  amongOthers,
  armLines,
  besideSideRoads,
  clearOfPavements,
  dressedFor,
  footwayWalks,
  streetWalks,
  peopleAt,
  personHeight,
  personLook,
  vergeWalks,
  villageDensity,
  walkLine,
  type PeopleOptions,
  type PersonLook,
  type RoadDistance,
  type SideRoadLines,
  type WalkLine,
} from './people';
import { landClassMask, NO_LAND_CLASS, type LandClass, type LandClassMask } from './land-class';
import { QUALITY_LADDER, REALISTIC_FLOOR, REALISTIC_LADDER } from './quality';
import { distanceToDrawnRoad } from './road-grid';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { siteAt, siteSpacing, type Site } from './settlements';
import { atStartLine } from './simulation';
import {
  KERB_LATERAL_METRES,
  PAVEMENT_WIDTH_METRES,
  WALK_FROM_KERB_METRES,
  streetsAt,
  type VillageStreet,
} from './streets';
import { ROAD_WIDTH_METRES, corridorOrigin, drawnRoadFrame } from './terrain';
import { REMOVED_LAND_USE_KINDS, TOWN_LAND_USE_CLASSES } from './testing/land-use-fixtures';
import type { WorldCorridor } from './world-data/corridor';

/** A road along `x = 0`: how far `(x, z)` is from it. */
const ALONG_Z: RoadDistance = (x) => Math.abs(x);

/** A straight line at `x`, from `z = 0` to `z = length`, a point every 2 m, `x, y, z`. */
function straight(x: number, length: number): Float32Array {
  const points: number[] = [];
  for (let z = 0; z <= length; z += 2) points.push(x, 0, z);
  return Float32Array.from(points);
}

function options(overrides: Partial<PeopleOptions> = {}): PeopleOptions {
  return {
    x: 0,
    z: 0,
    seconds: 0,
    near: PEOPLE_NEAR_MAX,
    rule: true,
    road: ALONG_Z,
    ground: () => 0,
    ...overrides,
  };
}

/** How far `(x, z)` is from a straight line at `x = lineX`, `z` in `[0, length]`. */
function offLine(x: number, z: number, lineX: number, length: number): number {
  const clamped = Math.min(length, Math.max(0, z));
  return Math.hypot(x - lineX, z - clamped);
}

describe('the lines people walk — #1541', () => {
  it('breaks a line where it comes within a person’s half-width of the carriageway (the rule)', () => {
    // A path that crosses the road at z = 100.
    const points: number[] = [];
    for (let z = 0; z <= 200; z += 2) points.push(Math.abs(z - 100) * 0.5, 0, z);
    const lines = walkLine(points, 3, 'footway', 0.05, 1, ALONG_Z, true);
    expect(lines.length).toBe(2);
    for (const line of lines) {
      for (let at = 0; at < line.points.length; at += 3) {
        expect(Math.abs(line.points[at] as number)).toBeGreaterThanOrEqual(PERSON_CLEARANCE_METRES);
      }
    }
    // The control: with the rule off it is one line, through the road.
    const off = walkLine(points, 3, 'footway', 0.05, 1, ALONG_Z, false);
    expect(off.length).toBe(1);
    expect(Math.min(...[...(off[0] as WalkLine).points].filter((_, at) => at % 3 === 0))).toBe(0);
  });

  it('is a person’s half-width more than the carriageway: 3.8 m from the centreline', () => {
    expect(PERSON_CLEARANCE_METRES).toBe(ROAD_WIDTH_METRES / 2 + PERSON_HALF_WIDTH_METRES);
    expect(PERSON_CLEARANCE_METRES).toBeCloseTo(3.8, 9);
  });

  it('carries as many people as its density says, in the mean, rounded by its own hash', () => {
    let total = 0;
    let expected = 0;
    for (let key = 0; key < 400; key += 1) {
      const [line] = walkLine(straight(10, 50), 3, 'pavement', 0.07, key, ALONG_Z, true);
      total += (line as WalkLine).people;
      expected += (line as WalkLine).length * 0.07;
    }
    expect(total / expected).toBeGreaterThan(0.9);
    expect(total / expected).toBeLessThan(1.1);
  });

  it('is busier in a fuller village, and on commercial land than residential (phase A and B)', () => {
    expect(villageDensity(20)).toBeCloseTo(PEOPLE_PER_METRE.pavement, 9);
    expect(villageDensity(4)).toBeLessThan(villageDensity(12));
    expect(villageDensity(0)).toBeGreaterThan(0);
    expect(PEOPLE_PER_METRE.commercial).toBeGreaterThan(PEOPLE_PER_METRE['built-up']);
    expect(PEOPLE_PER_METRE['built-up']).toBeGreaterThan(PEOPLE_PER_METRE.elsewhere);
  });
});

describe('where each person is at a second of the ride — #1541', () => {
  const [line] = walkLine(straight(10, 120), 3, 'park', 0.1, 7, ALONG_Z, true) as [WalkLine];

  it('is the same at the same second, and moves along the line as the seconds pass', () => {
    const now = peopleAt([line], options({ seconds: 30 }));
    expect(peopleAt([line], options({ seconds: 30 }))).toEqual(now);
    const later = peopleAt([line], options({ seconds: 31 }));
    expect(later.near.map((person) => person.z)).not.toEqual(now.near.map((person) => person.z));
  });

  it('keeps everybody on the line, never past an end, facing the way they go', () => {
    for (let second = 0; second < 300; second += 7) {
      const { near, far } = peopleAt([line], options({ seconds: second }));
      for (const person of [...near, ...far]) {
        expect(offLine(person.x, person.z, 10, 120)).toBeLessThan(1e-3);
        // Along z, one way or the other.
        expect(
          Math.abs(Math.abs(person.yaw) - (Math.abs(person.yaw) < 1 ? 0 : Math.PI)),
        ).toBeLessThan(1e-6);
      }
    }
  });

  it('advances a person’s gait by the ground they cover over their stride, so a foot does not slide', () => {
    const [one] = walkLine(straight(10, 100), 3, 'pavement', 0.0001, 3, ALONG_Z, true) as [
      WalkLine,
    ];
    const single = { ...one, people: 1 };
    // Two moments half a second apart with no turn at an end between them.
    let second = 10;
    let a = peopleAt([single], options({ seconds: second, x: 10, z: 50 })).near[0];
    let b = peopleAt([single], options({ seconds: second + 0.5, x: 10, z: 50 })).near[0];
    while (a !== undefined && b !== undefined && a.yaw !== b.yaw) {
      second += 5;
      a = peopleAt([single], options({ seconds: second, x: 10, z: 50 })).near[0];
      b = peopleAt([single], options({ seconds: second + 0.5, x: 10, z: 50 })).near[0];
    }
    if (a === undefined || b === undefined) throw new Error('nobody walked the line');
    const covered = Math.abs(b.z - a.z);
    if (!isGait(a.gait)) throw new Error('a walker who was not walking');
    const stride = STRIDE_PER_HEIGHT[a.gait] * a.height;
    const advanced = (b.phase - a.phase + 1) % 1;
    expect(advanced).toBeCloseTo((covered / stride) % 1, 4);
  });

  it('draws at most 16 people within 60 m and at most 32 more, the nearest first, and says where it stopped', () => {
    const busy = walkLine(straight(10, 400), 3, 'footway', 1, 9, ALONG_Z, true);
    const { near, far, edge, nearEdge } = peopleAt(busy, options({ z: 200 }));
    expect(near.length).toBe(PEOPLE_NEAR_MAX);
    expect(far.length).toBe(PEOPLE_FAR_MAX);
    for (const person of near) expect(person.distance).toBeLessThanOrEqual(PEOPLE_NEAR_METRES);
    // #5034: the seventeenth within 60 m is the first of the others, never nobody.
    const distances = [...near, ...far].map((person) => person.distance);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(far[0]?.distance).toBeLessThan(PEOPLE_NEAR_METRES);
    // Where the first person left out stands, which is where everybody has faded out by.
    expect(nearEdge).toBe(far[0]?.distance);
    expect(edge).toBeGreaterThanOrEqual(distances.at(-1) ?? Number.NaN);
    expect(edge).toBeLessThan(PEOPLE_FAR_METRES);
    // On an empty street it is as far as anybody is drawn.
    const quiet = peopleAt(
      walkLine(straight(10, 60), 3, 'footway', 0.05, 9, ALONG_Z, true),
      options({ z: 30 }),
    );
    expect([quiet.edge, quiet.nearEdge]).toEqual([PEOPLE_FAR_METRES, PEOPLE_NEAR_METRES]);
    // A rung that draws nobody places nobody, near or far.
    expect(peopleAt(busy, options({ z: 200, near: 0 }))).toBe(NO_PEOPLE);
  });

  it('sends runners only to paths and parks', () => {
    expect(RUNNER_SHARE.pavement).toBe(0);
    expect(RUNNER_SHARE.sidewalk).toBe(0);
    expect(RUNNER_SHARE['door-path']).toBe(0);
    const gaits = (kind: 'pavement' | 'park') =>
      peopleAt(walkLine(straight(10, 400), 3, kind, 1, 4, ALONG_Z, true), options({ z: 200 }))
        .near.concat(
          peopleAt(walkLine(straight(10, 400), 3, kind, 1, 4, ALONG_Z, true), options({ z: 200 }))
            .far,
        )
        .map((person) => person.gait);
    expect(gaits('pavement')).not.toContain('run');
    expect(gaits('park')).toContain('run');
    expect(gaits('park')).toContain('walk');
  });

  it('dresses each person from their own hash, from the palettes', () => {
    const looks = new Set<string>();
    for (let hash = 0; hash < 50; hash += 1) looks.add(JSON.stringify(personLook(hash * 7919)));
    expect(looks.size).toBeGreaterThan(40);
  });

  it('puts nobody within a half-width of the carriageway, and the rule off does (its control)', () => {
    // A mapped line at 3.6 m: off the carriageway, but a shoulder over the kerb.
    const kerbside = straight(3.6, 200);
    const on = walkLine(kerbside, 3, 'sidewalk', 0.5, 2, ALONG_Z, true);
    expect(on).toEqual([]);
    const off = walkLine(kerbside, 3, 'sidewalk', 0.5, 2, ALONG_Z, false);
    const { near } = peopleAt(off, options({ z: 100, rule: false }));
    expect(near.length).toBeGreaterThan(0);
    for (const person of near) {
      expect(Math.abs(person.x) - PERSON_HALF_WIDTH_METRES).toBeLessThan(ROAD_WIDTH_METRES / 2);
    }
    // And between two kept points: a line that dips toward the road between them.
    const dipping = walkLine(
      Float32Array.from([4, 0, 0, 4, 0, 40]),
      3,
      'sidewalk',
      1,
      3,
      ALONG_Z,
      true,
    );
    const placed = peopleAt(
      dipping,
      // 3.5 m: off the carriageway, but inside the 3.8 m a person keeps.
      options({ z: 20, road: (x, z) => (z > 15 && z < 25 ? 3.5 : Math.abs(x)) }),
    );
    expect(placed.near.length).toBeGreaterThan(0);
    for (const person of placed.near) expect(person.z <= 15 || person.z >= 25).toBe(true);
  });
});

describe('people in a ride’s frame — #1541, through `sceneFrame`', () => {
  const FARMLAND = northRoute(6_000, () => 40);
  const ORIGIN = corridorOrigin(FARMLAND);
  const SEED = scatterSeed(FARMLAND);
  const { sites } = siteSpacing(FARMLAND);
  const villages = [...Array(sites).keys()]
    .map((index) => siteAt(FARMLAND, SEED, index))
    .filter((site): site is Site => site?.kind === 'village');
  const village = villages[0] as Site;

  function frameAt(
    along: number,
    second: number,
    extra: Partial<Parameters<typeof sceneFrame>[0]> = {},
  ): ReturnType<typeof sceneFrame> {
    const start = atStartLine(FARMLAND);
    return sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres(along) },
        elapsed: seconds(second),
        ridden: seconds(second),
      },
      people: PEOPLE_NEAR_MAX,
      ...extra,
    });
  }

  it('walks a village’s pavements, never nearer the road than the rule allows', () => {
    let seen = 0;
    for (let second = 0; second < 120; second += 10) {
      const frame = frameAt(village.centre, second);
      const people = frame.people ?? NO_PEOPLE;
      seen += people.near.length;
      expect(people.near.length).toBeLessThanOrEqual(PEOPLE_NEAR_MAX);
      for (const person of [...people.near, ...people.far]) {
        const distance = distanceToDrawnRoad(FARMLAND, ORIGIN, person.x, person.z, 20);
        expect(distance).toBeGreaterThanOrEqual(PERSON_CLEARANCE_METRES);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('walks the pavement itself, inside its width, and each front path', () => {
    const road: RoadDistance = (x, z, reach) => distanceToDrawnRoad(FARMLAND, ORIGIN, x, z, reach);
    const streets = streetsAt(
      FARMLAND,
      ORIGIN,
      SEED,
      village.centre - village.half,
      village.centre + village.half,
    );
    const lines = streets.flatMap((street) => streetWalks(street, road));
    const pavements = lines.filter((line) => line.kind === 'pavement');
    expect(pavements.length).toBeGreaterThan(0);
    expect(lines.filter((line) => line.kind === 'door-path').length).toBeGreaterThan(0);
    for (const line of pavements) {
      for (let at = 0; at < line.points.length; at += 3) {
        const x = line.points[at] as number;
        const z = line.points[at + 2] as number;
        const out = road(x, z, 20);
        expect(out).toBeGreaterThan(KERB_LATERAL_METRES + PERSON_HALF_WIDTH_METRES);
        expect(out).toBeLessThan(
          KERB_LATERAL_METRES + PAVEMENT_WIDTH_METRES - PERSON_HALF_WIDTH_METRES,
        );
      }
    }
  });

  it('places nobody where the rung draws nobody — every stylised rung, and the realistic floor', () => {
    // #3282: the floor is the one realistic rung with no near people.
    for (const rung of [...QUALITY_LADDER, REALISTIC_FLOOR]) {
      expect(rung?.people).toBe(0);
      expect(frameAt(village.centre, 30, { people: rung?.people }).people).toEqual(NO_PEOPLE);
    }
    for (const rung of REALISTIC_LADDER.slice(0, -1)) expect(rung.people).toBe(PEOPLE_NEAR_MAX);
    // Absent is nobody: GameView passes it.
    expect(frameAt(village.centre, 30, { people: undefined }).people).toEqual(NO_PEOPLE);
  });

  it('walks a mapped sidewalk, and with the rule off a kerbside one puts somebody over the kerb', () => {
    // Away from any village: a mapped sidewalk 6 m to the right and one at 3.6 m to the left.
    const along = (village.centre + 1_000) % FARMLAND.totalDistance;
    const line = (offset: number): Float32Array => {
      const points: number[] = [];
      for (let at = along - 200; at <= along + 200; at += 10) {
        const road = drawnRoadFrame(FARMLAND, ORIGIN, at);
        if (road === undefined) continue;
        points.push(road.x + road.normalX * offset, road.z + road.normalZ * offset);
      }
      return Float32Array.from(points);
    };
    const paths: PathFeature[] = [
      { kind: 'path', kindDetail: 'sidewalk', line: line(6) },
      { kind: 'path', kindDetail: 'sidewalk', line: line(-3.6) },
    ];
    const corridor: WorldCorridor = {
      routeId: 'people-fixture',
      origin: ORIGIN,
      covered: () => true,
      coveredBoxes: [],
      landUse: [],
      buildings: [],
      paths,
      streets: [],
    };
    let ruled = 0;
    let over = 0;
    for (let second = 0; second < 200; second += 5) {
      const kept = frameAt(along, second, { worldCorridor: corridor }).people ?? NO_PEOPLE;
      for (const person of [...kept.near, ...kept.far]) {
        ruled += 1;
        expect(
          distanceToDrawnRoad(FARMLAND, ORIGIN, person.x, person.z, 20),
        ).toBeGreaterThanOrEqual(PERSON_CLEARANCE_METRES);
      }
      const control =
        frameAt(along, second, { worldCorridor: corridor, peopleOnTheRoad: true }).people ??
        NO_PEOPLE;
      for (const person of control.near) {
        const distance = distanceToDrawnRoad(FARMLAND, ORIGIN, person.x, person.z, 20);
        if (distance - PERSON_HALF_WIDTH_METRES < ROAD_WIDTH_METRES / 2) over += 1;
      }
    }
    expect(ruled).toBeGreaterThan(0);
    expect(over).toBeGreaterThan(0);
  });
});

describe('people on both verges, where a ride asks — #2969, through `sceneFrame`', () => {
  const FARMLAND = northRoute(6_000, () => 40);
  const ORIGIN = corridorOrigin(FARMLAND);
  const SEED = scatterSeed(FARMLAND);
  const { sites } = siteSpacing(FARMLAND);
  const village = [...Array(sites).keys()]
    .map((index) => siteAt(FARMLAND, SEED, index))
    .find((site): site is Site => site?.kind === 'village') as Site;
  // Away from any village, and with no mapped footway: where nobody walked before.
  const along = (village.centre + 1_000) % FARMLAND.totalDistance;
  const road: RoadDistance = (x, z, reach) => distanceToDrawnRoad(FARMLAND, ORIGIN, x, z, reach);

  function frameAt(
    second: number,
    extra: Partial<Parameters<typeof sceneFrame>[0]> = {},
  ): ReturnType<typeof sceneFrame> {
    const start = atStartLine(FARMLAND);
    return sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres(along) },
        elapsed: seconds(second),
        ridden: seconds(second),
      },
      people: PEOPLE_NEAR_MAX,
      ...extra,
    });
  }

  it('walks nobody on an open road unless asked, and both verges when asked, off the carriageway', () => {
    let asked = 0;
    const sides = new Set<number>();
    for (let second = 0; second < 120; second += 10) {
      expect(frameAt(second).people, `second ${String(second)}`).toEqual(NO_PEOPLE);
      expect(frameAt(second, { vergeWalkers: false }).people).toEqual(NO_PEOPLE);
      const people = frameAt(second, { vergeWalkers: true }).people ?? NO_PEOPLE;
      expect(people.near.length).toBeLessThanOrEqual(PEOPLE_NEAR_MAX);
      for (const person of [...people.near, ...people.far]) {
        asked += 1;
        const out = road(person.x, person.z, 20);
        expect(out).toBeGreaterThanOrEqual(PERSON_CLEARANCE_METRES);
        expect(out).toBeLessThan(VERGE_WALK_FROM_CENTRE_METRES + 0.5);
        const at = drawnRoadFrame(FARMLAND, ORIGIN, along);
        if (at !== undefined) {
          sides.add(Math.sign((person.x - at.x) * at.normalX + (person.z - at.z) * at.normalZ));
        }
      }
    }
    expect(asked).toBeGreaterThan(0);
    expect(sides).toEqual(new Set([-1, 1]));
  });

  it('lays both verges the whole road long, at the verge’s density, and none with the rule broken', () => {
    const lines = vergeWalks(FARMLAND, ORIGIN, road);
    expect(vergeWalks(FARMLAND, ORIGIN, road)).toBe(lines);
    // GameView asks with a fresh, equal origin every frame: still a hit.
    expect(vergeWalks(FARMLAND, corridorOrigin(FARMLAND), road)).toBe(lines);
    const length = lines.reduce((sum, line) => sum + line.length, 0);
    // Two verges of a 6 km road, less what the rule breaks off at a bend.
    expect(length).toBeGreaterThan(2 * 0.9 * FARMLAND.totalDistance);
    const people = lines.reduce((sum, line) => sum + line.people, 0);
    expect(people).toBeGreaterThanOrEqual(
      Math.floor(length * VERGE_PEOPLE_PER_METRE) - lines.length,
    );
    expect(people).toBeLessThanOrEqual(Math.ceil(length * VERGE_PEOPLE_PER_METRE) + lines.length);
    for (const line of lines) {
      expect(line.kind).toBe('sidewalk');
      expect(RUNNER_SHARE[line.kind]).toBe(0);
      for (let at = 0; at < line.points.length; at += 3) {
        const out = road(line.points[at] as number, line.points[at + 2] as number, 20);
        expect(out).toBeGreaterThanOrEqual(PERSON_CLEARANCE_METRES);
      }
    }
  });
});

describe('people kept off the drawn side roads — #1619', () => {
  const FARMLAND = northRoute(6_000, () => 40);
  const ORIGIN = corridorOrigin(FARMLAND);
  const SEED = scatterSeed(FARMLAND);
  const { sites } = siteSpacing(FARMLAND);
  const village = [...Array(sites).keys()]
    .map((index) => siteAt(FARMLAND, SEED, index))
    .find((site): site is Site => site?.kind === 'village') as Site;
  // Away from any village: a mapped sidewalk 6 m to the right, running on
  // across the mouth of a side street that leaves square to the right.
  const along = (village.centre + 1_000) % FARMLAND.totalDistance;
  const here = drawnRoadFrame(FARMLAND, ORIGIN, along);
  if (here === undefined) throw new Error('no road');
  const sidewalk = (): Float32Array => {
    const points: number[] = [];
    for (let at = along - 200; at <= along + 200; at += 2) {
      const road = drawnRoadFrame(FARMLAND, ORIGIN, at);
      if (road === undefined) continue;
      points.push(road.x + road.normalX * 6, road.z + road.normalZ * 6);
    }
    return Float32Array.from(points);
  };
  const sideStreet: StreetFeature = {
    kind: 'minor_road',
    kindDetail: 'residential',
    grade: 'ground',
    line: Float32Array.from([
      here.x,
      here.z,
      here.x + here.normalX * 70,
      here.z + here.normalZ * 70,
    ]),
  };
  const corridorWith = (streets: readonly StreetFeature[]): WorldCorridor => ({
    routeId: `people-side-road-${String(streets.length)}`,
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [{ kind: 'path', kindDetail: 'sidewalk', line: sidewalk() }],
    streets,
  });
  const withStreet = corridorWith([sideStreet]);
  const withoutStreet = corridorWith([]);

  /** How far `(x, z)` is inside the edge of the nearest of `roads`: positive on it. */
  function intoSideRoad(roads: readonly SideRoadLines[], x: number, z: number): number {
    let deepest = Number.NEGATIVE_INFINITY;
    for (const road of roads) {
      const s = road.segments;
      for (let segment = 0; segment * 4 + 3 < s.length; segment += 1) {
        const ax = s[segment * 4] as number;
        const az = s[segment * 4 + 1] as number;
        const dx = (s[segment * 4 + 2] as number) - ax;
        const dz = (s[segment * 4 + 3] as number) - az;
        const span = dx * dx + dz * dz;
        const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
        const off = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
        deepest = Math.max(deepest, (road.halfWidths[segment] as number) - off);
      }
    }
    return deepest;
  }

  function frameAt(
    second: number,
    corridor: WorldCorridor,
    extra: Partial<Parameters<typeof sceneFrame>[0]> = {},
  ): ReturnType<typeof sceneFrame> {
    const start = atStartLine(FARMLAND);
    return sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres(along) },
        elapsed: seconds(second),
        ridden: seconds(second),
      },
      people: PEOPLE_NEAR_MAX,
      worldCorridor: corridor,
      ...extra,
    });
  }

  // ⚠️ Each claim below and its control are two cases since #1688, over the
  // same frames as when they were one: together, 400 frames of the whole
  // scene passed the 5 s timeout under the nightly coverage run on the
  // slower runners.
  it('puts nobody on a side road whose mouth a mapped sidewalk runs across', () => {
    const roads = frameAt(0, withStreet).sideRoads ?? [];
    expect(roads.length).toBeGreaterThan(0);
    let seen = 0;
    for (let second = 0; second < 600; second += 3) {
      for (const person of [...(frameAt(second, withStreet).people ?? NO_PEOPLE).near]) {
        seen += 1;
        expect(intoSideRoad(roads, person.x, person.z)).toBeLessThanOrEqual(
          -PERSON_HALF_WIDTH_METRES,
        );
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('stands somebody there without the street mapped across the sidewalk — the control', () => {
    const roads = frameAt(0, withStreet).sideRoads ?? [];
    expect(roads.length).toBeGreaterThan(0);
    let onItWithout = 0;
    for (let second = 0; second < 600; second += 3) {
      for (const person of (frameAt(second, withoutStreet).people ?? NO_PEOPLE).near) {
        if (intoSideRoad(roads, person.x, person.z) > -PERSON_HALF_WIDTH_METRES) onItWithout += 1;
      }
    }
    expect(onItWithout).toBeGreaterThan(0);
  });

  it('breaks the mapped sidewalk over the side street, so a walker turns back at its kerb', () => {
    const junctions = mappedJunctions(withStreet, FARMLAND, ORIGIN, SEED);
    expect(junctions.length).toBe(1);
    const arms = armLines(junctions);
    const lines = footwayWalks(withStreet, FARMLAND, ORIGIN, NO_LAND_CLASS);
    // One line becomes two, one each side of the mouth; with no street, one.
    expect(lines.length).toBe(2);
    expect(footwayWalks(withoutStreet, FARMLAND, ORIGIN, NO_LAND_CLASS).length).toBe(1);
    for (const line of lines) {
      for (let at = 0; at < line.points.length; at += 3) {
        const x = line.points[at] as number;
        const z = line.points[at + 2] as number;
        expect(intoSideRoad(arms, x, z)).toBeLessThanOrEqual(-PERSON_HALF_WIDTH_METRES);
      }
    }
  });

  /** A village's crossroads with a mapped sidewalk 6 m off the road through it, and its frames. */
  function crossroads(): {
    readonly frame: (second: number, onTheRoad: boolean) => ReturnType<typeof sceneFrame>;
    readonly roads: readonly SideRoadLines[];
  } {
    const line: number[] = [];
    for (let at = village.centre - 100; at <= village.centre + 100; at += 2) {
      const road = drawnRoadFrame(FARMLAND, ORIGIN, at);
      if (road === undefined) continue;
      line.push(road.x + road.normalX * 6, road.z + road.normalZ * 6);
    }
    const corridor: WorldCorridor = {
      ...withoutStreet,
      routeId: 'people-village-crossroads',
      paths: [{ kind: 'path', kindDetail: 'sidewalk', line: Float32Array.from(line) }],
    };
    const frame = (second: number, onTheRoad: boolean): ReturnType<typeof sceneFrame> => {
      const start = atStartLine(FARMLAND);
      return sceneFrame({
        profile: FARMLAND,
        origin: ORIGIN,
        state: {
          ...start,
          ride: { ...start.ride, distance: metres(village.centre) },
          elapsed: seconds(second),
          ridden: seconds(second),
        },
        people: PEOPLE_NEAR_MAX,
        worldCorridor: corridor,
        peopleOnTheRoad: onTheRoad,
      });
    };
    const roads = (frame(0, false).sideRoads ?? []).filter(
      (road) => road.junction.source === 'village',
    );
    return { frame, roads };
  }

  it('puts nobody on a village’s crossroads, which no map breaks a sidewalk over', () => {
    const { frame, roads } = crossroads();
    expect(roads.length).toBe(1);
    let seen = 0;
    for (let second = 0; second < 600; second += 3) {
      for (const person of [...(frame(second, false).people ?? NO_PEOPLE).near]) {
        seen += 1;
        expect(intoSideRoad(roads, person.x, person.z)).toBeLessThanOrEqual(
          -PERSON_HALF_WIDTH_METRES,
        );
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('stands somebody on that crossroads with the rule off — the control', () => {
    const { frame, roads } = crossroads();
    expect(roads.length).toBe(1);
    let over = 0;
    for (let second = 0; second < 600; second += 3) {
      for (const person of (frame(second, true).people ?? NO_PEOPLE).near) {
        if (intoSideRoad(roads, person.x, person.z) > -PERSON_HALF_WIDTH_METRES) over += 1;
      }
    }
    expect(over).toBeGreaterThan(0);
  });

  it('reads a mapped arm from the main road’s edge, so it never reaches the far pavement of a wide road', () => {
    // A highway leaving square to the right of a road along `x = 0`, at `z = 0`.
    const junction: Junction = {
      along: 0,
      source: 'mapped',
      arms: [
        {
          side: 1,
          angleDegrees: 90,
          widthClass: 'highway',
          line: Float32Array.from([0, 0, 70, 0]),
        },
      ],
    };
    const road = besideSideRoads(ALONG_Z, armLines([junction]));
    // On the arm, past the main road's edge: the side road's.
    expect(road(10, 0, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    // Across the main road from it, 4.5 m out — a highway's half-width from its junction: the main road's.
    expect(road(-4.5, 0, 5)).toBe(4.5);
  });

  it('files the same side roads once, in whatever list a frame hands them, and other roads anew — #4709', () => {
    // Two side roads square across a line at `x = 6`, at `z = 50` and `z = 80`,
    // each counting how often its segments are read: once a filing.
    let filings = 0;
    const counted = (
      z: number,
    ): { readonly segments: Float32Array; readonly halfWidths: Float32Array } => {
      const segments = Float32Array.from([4, z, 40, z]);
      return {
        get segments() {
          filings += 1;
          return segments;
        },
        halfWidths: Float32Array.from([1.75]),
      };
    };
    const at50 = counted(50);
    const at80 = counted(80);
    const first = besideSideRoads(ALONG_Z, [at50, at80]);
    expect(filings).toBe(2);
    expect(first(6, 50, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    expect(first(6, 80, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    // The next frame: the same two roads in a new list, and another road's distance.
    const next = besideSideRoads((x) => Math.abs(x) + 100, [at50, at80]);
    expect(filings).toBe(2);
    expect(next(6, 50, 5)).toBe(first(6, 50, 5));
    expect(next(6, 10, 5)).toBe(106);
    // A list as long, of which one is another road: filed anew, and read as itself.
    const at20 = counted(20);
    const changed = besideSideRoads(ALONG_Z, [at50, at20]);
    expect(filings).toBe(4);
    expect(changed(6, 20, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    expect(changed(6, 80, 5)).toBe(6);
    // The first two again, the other way round: not the list filed last.
    const turned = besideSideRoads(ALONG_Z, [at80, at50]);
    expect(filings).toBe(6);
    expect(turned(6, 80, 5)).toBe(first(6, 80, 5));
    expect(turned(6, 20, 5)).toBe(6);
    // A caller that writes to its list afterwards changes nothing filed.
    const list = [at50];
    const one = besideSideRoads(ALONG_Z, list);
    list[0] = at80;
    const other = besideSideRoads(ALONG_Z, list);
    expect(one(6, 50, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    expect(other(6, 50, 5)).toBe(6);
    expect(other(6, 80, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
  });

  it('drops a person between two kept points who stands on a side road, and reads its own width', () => {
    // A side road square across a line at `x = 6`, `z` 0 to 100: 3.5 m wide, at `z = 50`.
    const road = besideSideRoads(ALONG_Z, [
      {
        segments: Float32Array.from([4, 50, 40, 50]),
        halfWidths: Float32Array.from([1.75]),
      },
    ]);
    // Off its edge by a person's half-width exactly reads as the main road's clearance.
    expect(road(6, 50 + 1.75 + PERSON_HALF_WIDTH_METRES, 5)).toBeCloseTo(PERSON_CLEARANCE_METRES);
    expect(road(6, 50, 5)).toBeLessThan(PERSON_CLEARANCE_METRES);
    // Far from it, the main road's own answer.
    expect(road(6, 10, 5)).toBe(6);
    // A line with only its two ends, so nothing breaks it: the rule between points drops them.
    const line = walkLine(
      [6, 0, 0, 6, 0, 2, 6, 0, 98, 6, 0, 100],
      3,
      'footway',
      0.5,
      9,
      ALONG_Z,
      true,
    );
    let kept = 0;
    for (let second = 0; second < 200; second += 1) {
      const people = peopleAt(line, options({ x: 6, z: 50, seconds: second, road }));
      for (const person of people.near) {
        kept += 1;
        expect(Math.abs(person.z - 50)).toBeGreaterThanOrEqual(
          1.75 + PERSON_HALF_WIDTH_METRES - 1e-6,
        );
      }
    }
    expect(kept).toBeGreaterThan(0);
  });
});

describe('a pavement walked once, in a village with a mapped sidewalk — #1620', () => {
  const FARMLAND = northRoute(6_000, () => 40);
  const ORIGIN = corridorOrigin(FARMLAND);
  const SEED = scatterSeed(FARMLAND);
  const { sites } = siteSpacing(FARMLAND);
  const village = [...Array(sites).keys()]
    .map((index) => siteAt(FARMLAND, SEED, index))
    .find((site): site is Site => site?.kind === 'village') as Site;
  // A sidewalk mapped 4.6 m out on the right, through the village: inside the
  // 3.5 to 5.5 m its pavement is laid on there.
  const sidewalk: number[] = [];
  for (let at = village.centre - 150; at <= village.centre + 150; at += 2) {
    const road = drawnRoadFrame(FARMLAND, ORIGIN, at);
    if (road === undefined) continue;
    sidewalk.push(road.x + road.normalX * 4.6, road.z + road.normalZ * 4.6);
  }
  const corridor: WorldCorridor = {
    routeId: 'people-mapped-pavement',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [{ kind: 'path', kindDetail: 'sidewalk', line: Float32Array.from(sidewalk) }],
    streets: [],
  };

  function frameAt(second: number): ReturnType<typeof sceneFrame> {
    const start = atStartLine(FARMLAND);
    return sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres(village.centre) },
        elapsed: seconds(second),
        ridden: seconds(second),
      },
      people: PEOPLE_NEAR_MAX,
      worldCorridor: corridor,
    });
  }

  /** The pavement's top under `(x, z)`, read off the nearest walk; `undefined` off every pavement. */
  function pavementTop(
    streets: readonly VillageStreet[],
    x: number,
    z: number,
  ): number | undefined {
    let best: { off: number; y: number } | undefined;
    for (const street of streets) {
      street.walks.forEach((walk, index) => {
        const reach = (street.walkWidths[index] as number) - WALK_FROM_KERB_METRES;
        for (let at = 0; at + 5 < walk.length; at += 3) {
          const ax = walk[at] as number;
          const az = walk[at + 2] as number;
          const dx = (walk[at + 3] as number) - ax;
          const dz = (walk[at + 5] as number) - az;
          const span = dx * dx + dz * dz;
          const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
          const off = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
          if (off > reach || (best !== undefined && off >= best.off)) continue;
          const ay = walk[at + 1] as number;
          best = { off, y: ay + ((walk[at + 4] as number) - ay) * t };
        }
      });
    }
    return best?.y;
  }

  it('stands nobody below the pavement they are on, and somebody is on it', () => {
    const streets = frameAt(0).streets ?? [];
    expect(streets.length).toBeGreaterThan(0);
    let onIt = 0;
    for (let second = 0; second < 600; second += 3) {
      for (const person of (frameAt(second).people ?? NO_PEOPLE).near) {
        const top = pavementTop(streets, person.x, person.z);
        if (top === undefined) continue;
        onIt += 1;
        expect(person.y).toBeGreaterThanOrEqual(top - 0.005);
      }
    }
    expect(onIt).toBeGreaterThan(0);
  });

  it('breaks a mapped line over a pavement and keeps its density; a line clear of every street is the same line', () => {
    const streets = frameAt(0).streets ?? [];
    const lines = footwayWalks(corridor, FARMLAND, ORIGIN, NO_LAND_CLASS);
    expect(lines.length).toBe(1);
    const line = lines[0] as WalkLine;
    const cleared = clearOfPavements(lines, streets);
    expect(cleared).not.toContain(line);
    expect(cleared.length).toBeGreaterThan(0);
    for (const piece of cleared) {
      expect(piece.perMetre).toBe(line.perMetre);
      for (let at = 0; at < piece.points.length; at += 3) {
        expect(
          pavementTop(streets, piece.points[at] as number, piece.points[at + 2] as number),
        ).toBeUndefined();
      }
    }
    // The same pieces next frame, so nobody on them moves.
    expect(clearOfPavements(lines, streets)).toEqual(cleared);
    expect(clearOfPavements(lines, streets)[0]).toBe(cleared[0]);
    // Far from any street: untouched.
    const away = walkLine(straight(9_000, 100), 3, 'footway', 0.05, 7, ALONG_Z, true);
    expect(clearOfPavements(away, streets)[0]).toBe(away[0]);
  });
});

describe('the mapped footways, by the land they cross — #1541, through `footwayWalks`', () => {
  const ROUTE = northRoute(6_000, () => 40);
  const ORIGIN = corridorOrigin(ROUTE);
  const SPOTS = { park: 1_000, commercial: 2_500, residential: 4_000, field: 5_500 } as const;
  type Spot = keyof typeof SPOTS;
  const SPOT_NAMES = Object.keys(SPOTS) as Spot[];

  const centreOf = (spot: Spot): { x: number; z: number } => {
    const road = drawnRoadFrame(ROUTE, ORIGIN, SPOTS[spot]);
    if (road === undefined) throw new Error('no road');
    return { x: road.x, z: road.z };
  };
  const nearestSpot = (x: number, z: number): Spot =>
    SPOT_NAMES.reduce((best, spot) => {
      const a = centreOf(spot);
      const b = centreOf(best);
      return Math.hypot(x - a.x, z - a.z) < Math.hypot(x - b.x, z - b.z) ? spot : best;
    });
  const classes: Record<Spot, LandClass> = {
    park: 'park',
    commercial: 'built-up',
    residential: 'built-up',
    field: 'farmland',
  };
  const land: LandClassMask = {
    ...NO_LAND_CLASS,
    classAt: (x, z) => classes[nearestSpot(x, z)],
    covered: () => true,
  };

  const sideLine = (spot: Spot): Float32Array => {
    const points: number[] = [];
    for (let at = SPOTS[spot] - 150; at <= SPOTS[spot] + 150; at += 10) {
      const road = drawnRoadFrame(ROUTE, ORIGIN, at);
      if (road === undefined) continue;
      points.push(road.x + road.normalX * 6, road.z + road.normalZ * 6);
    }
    return Float32Array.from(points);
  };
  const c = centreOf('commercial');
  const half = 400;
  const commercial: LandUseFeature = {
    layer: 'landuse',
    kind: 'commercial',
    rings: [
      Float32Array.from([
        c.x - half,
        c.z - half,
        c.x + half,
        c.z - half,
        c.x + half,
        c.z + half,
        c.x - half,
        c.z + half,
      ]),
    ],
  };
  const corridor: WorldCorridor = {
    routeId: 'people-footway-fixture',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [],
    landUse: [commercial],
    buildings: [],
    paths: SPOT_NAMES.map((spot): PathFeature => ({
      kind: 'path',
      kindDetail: 'sidewalk',
      line: sideLine(spot),
    })),
    streets: [],
  };

  const walks = footwayWalks(corridor, ROUTE, ORIGIN, land);
  const at = (spot: Spot): { kinds: Set<string>; people: number; length: number } => {
    const lines = walks.filter((line) => {
      const middle = Math.floor(line.points.length / 6) * 3;
      return nearestSpot(line.points[middle] as number, line.points[middle + 2] as number) === spot;
    });
    return {
      kinds: new Set(lines.map((line) => line.kind)),
      people: lines.reduce((sum, line) => sum + line.people, 0),
      length: lines.reduce((sum, line) => sum + line.length, 0),
    };
  };

  it('sends runners to the mapped paths of a park, and leaves a sidewalk elsewhere a sidewalk', () => {
    expect([...at('park').kinds]).toEqual(['park']);
    for (const spot of ['commercial', 'residential', 'field'] as const) {
      expect([...at(spot).kinds]).toEqual(['sidewalk']);
    }
  });

  it('carries each line’s people by its land: commercial, built-up, park, then anywhere else', () => {
    const within = (spot: Spot, density: number): void => {
      const found = at(spot);
      expect(found.length).toBeGreaterThan(200);
      expect(Math.abs(found.people / found.length - density)).toBeLessThan(0.006);
    };
    within('commercial', PEOPLE_PER_METRE.commercial);
    within('residential', PEOPLE_PER_METRE['built-up']);
    within('park', PEOPLE_PER_METRE.park);
    within('field', PEOPLE_PER_METRE.elsewhere);
  });
});

describe('a mapped footway on every land-use kind our archive emits — #1946', () => {
  /**
   * The density each kind's footways carried before #1946 dropped the dead
   * `retail` check: a frozen record. Built-up land is read by its kind,
   * `commercial` the busiest; a park's paths are a park's; every other class,
   * and every kind #1630 removed (now `other`), is `elsewhere`.
   */
  const DENSITY_BEFORE_1946: Readonly<Record<string, keyof typeof PEOPLE_PER_METRE>> = {
    commercial: 'commercial',
    residential: 'built-up',
    industrial: 'built-up',
    school: 'built-up',
    college: 'built-up',
    university: 'built-up',
    hospital: 'built-up',
    pedestrian: 'built-up',
    railway: 'built-up',
    park: 'park',
    garden: 'park',
    golf_course: 'park',
    nature_reserve: 'park',
    recreation_ground: 'park',
    cemetery: 'park',
    dog_park: 'park',
    playground: 'park',
    pitch: 'park',
    grass: 'park',
    // #2662: classed since, kindergarten built-up as a school is and a village green park.
    kindergarten: 'built-up',
    village_green: 'park',
  };
  const expectedDensity = (kind: string): number =>
    PEOPLE_PER_METRE[DENSITY_BEFORE_1946[kind] ?? 'elsewhere'];

  const kinds = [...Object.keys(TOWN_LAND_USE_CLASSES), ...REMOVED_LAND_USE_KINDS];
  const SPACING = 150;
  const route = northRoute((kinds.length + 2) * SPACING, () => 40);
  const origin = corridorOrigin(route);
  /** Each kind's rectangle beside the road, 20 m to 120 m off it and 100 m along. */
  const boxes = kinds.map((kind, index) => {
    const road = drawnRoadFrame(route, origin, SPACING * (index + 1));
    if (road === undefined) throw new Error('no road');
    return { kind, minX: road.x + 20, maxX: road.x + 120, minZ: road.z - 50, maxZ: road.z + 50 };
  });
  const corridor: WorldCorridor = {
    routeId: 'people-land-use-fixture',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -400, maxX: 400, minZ: -100, maxZ: route.totalDistance + 100 }],
    landUse: boxes.map((box): LandUseFeature => ({
      layer: 'landuse',
      kind: box.kind,
      rings: [
        Float32Array.of(
          box.minX,
          box.minZ,
          box.maxX,
          box.minZ,
          box.maxX,
          box.maxZ,
          box.minX,
          box.maxZ,
        ),
      ],
    })),
    buildings: [],
    // A plain footway 70 m off the road, through the middle of each rectangle.
    paths: boxes.map((box): PathFeature => ({
      kind: 'path',
      kindDetail: 'footway',
      line: Float32Array.of(box.minX + 50, box.minZ + 20, box.minX + 50, box.maxZ - 20),
    })),
    streets: [],
  };
  const land = landClassMask(corridor);
  const walks = footwayWalks(corridor, route, origin, land);
  const lineOf = (kind: string): WalkLine => {
    const box = boxes.find((each) => each.kind === kind);
    if (box === undefined) throw new Error(`no rectangle for ${kind}`);
    const found = walks.filter((line) => {
      const x = line.points[0] as number;
      const z = line.points[2] as number;
      return x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ;
    });
    expect(found, kind).toHaveLength(1);
    return found[0] as WalkLine;
  };

  it('carries each kind’s footway at the density it did, through the real mask and kindAt', () => {
    for (const kind of kinds) expect(lineOf(kind).perMetre, kind).toBe(expectedDensity(kind));
  });

  it('control: the record names only kinds the archive emits, and commercial is the busiest', () => {
    for (const named of Object.keys(DENSITY_BEFORE_1946)) expect(kinds).toContain(named);
    expect(lineOf('commercial').perMetre).toBeGreaterThan(lineOf('residential').perMetre);
    expect(lineOf('residential').perMetre).toBeGreaterThan(lineOf('farmland').perMetre);
  });
});

/** An sRGB `0xrrggbb`'s CIELAB (D65) `a*` and `b*`: its hue and chroma, with the lightness left out. */
function chroma(hex: number): readonly [number, number] {
  const linear = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = linear((hex >> 16) & 0xff);
  const g = linear((hex >> 8) & 0xff);
  const b = linear(hex & 0xff);
  const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [500 * (x - y), 200 * (y - z)];
}

describe('nobody on the pavement wears the rider’s jersey — the owner’s request of 2026-11-18', () => {
  // `scenery-cyclists.test.ts` §"no scenery cyclist wears the house kit" says
  // why the distance is chromatic and why it is 15. Since #5034 a person's
  // clothes are photographs, looked at one by one when they were let in, and
  // what is coloured here is their hat and scarf.
  it('holds every colour a hat or a scarf may be 15 chromatic ΔE*ab from the house kit’s jersey', () => {
    const [ja, jb] = chroma(HOUSE_KIT.jersey);
    const near = KNITTED.filter((colour) => {
      const [a, b] = chroma(colour);
      return Math.hypot(a - ja, b - jb) < 15;
    }).map((colour) => colour.toString(16).padStart(6, '0'));
    expect(near).toEqual([]);
    // Every person's come out of that list, so every person is held.
    for (let hash = 1; hash < 400; hash += 7) {
      const look = personLook(hash * 2_654_435_761);
      expect(KNITTED).toContain(look.hat);
      expect(KNITTED).toContain(look.scarf);
    }
  });
});

describe('who somebody is, and what the season has them in — #5034', () => {
  const hashes = Array.from({ length: 1_200 }, (_, at) => (at + 1) * 2_654_435_761);
  const SUMMER = { autumn: 0, winter: 0 };
  const AUTUMN = { autumn: 1, winter: 0 };
  const BARE = { autumn: 1, winter: BARE_FROM_WINTER };
  const FROST = { autumn: 0, winter: 1 };
  const looks = hashes.map((hash) => personLook(hash));
  const bodyOf = (look: PersonLook, nature: typeof SUMMER) => {
    const body = PEOPLE_BODIES[dressedFor(look, nature).body];
    if (body === undefined) throw new Error('nobody');
    return body;
  };

  it('has every one of the twelve on some day, and nobody on a day they are not dressed for', () => {
    const seen = new Set<string>();
    for (const [nature, wear] of [
      [SUMMER, 'light'],
      [BARE, 'cool'],
      [FROST, 'cool'],
    ] as const) {
      const that = new Set(looks.map((look) => bodyOf(look, nature)));
      for (const { name, wears } of that) {
        expect(wears, name).toContain(wear);
        seen.add(name);
      }
      // As many as there are in clothes for it, both builds among them.
      expect(that.size).toBe(PEOPLE_BODIES.filter(({ wears }) => wears.includes(wear)).length);
    }
    expect([...seen].sort()).toEqual(PEOPLE_BODIES.map(({ name }) => name).sort());
    expect(PEOPLE_BODIES.length).toBe(12);
  });

  it('keeps who somebody is to their build, their height and themselves', () => {
    for (const hash of hashes) {
      const look = personLook(hash);
      for (const nature of [SUMMER, AUTUMN, BARE, FROST]) {
        expect(bodyOf(look, nature).build).toBe(look.build);
      }
      const [least, most] = BUILD_HEIGHT[look.build];
      expect(least).toBeGreaterThanOrEqual(PERSON_HEIGHT[0]);
      expect(most).toBeLessThanOrEqual(PERSON_HEIGHT[1]);
      expect(personHeight(hash, look)).toBeGreaterThanOrEqual(least);
      expect(personHeight(hash, look)).toBeLessThanOrEqual(most);
      // The same person on every device and in every frame.
      expect(personLook(hash)).toEqual(look);
    }
    const women = looks.filter(({ build }) => build === 'f').length / looks.length;
    expect(women).toBeGreaterThan(0.5);
    expect(women).toBeLessThan(0.7);
  });

  it('puts nobody in a jacket or a hat in summer, and everybody in winter clothes by the last leaf', () => {
    const share = (what: (look: PersonLook) => boolean): number =>
      looks.filter(what).length / looks.length;
    const cool = (nature: typeof SUMMER): number =>
      share((look) => !bodyOf(look, nature).wears.includes('light'));
    const dressed = (nature: typeof SUMMER): number =>
      share((look) => bodyOf(look, nature).wears.includes('cool'));
    const hats = (nature: typeof SUMMER): number => share((look) => dressedFor(look, nature).hat);
    expect(cool(SUMMER)).toBe(0);
    expect([dressed(BARE), dressed(FROST)]).toEqual([1, 1]);
    // Autumn at its height: most of them, and not all.
    expect(dressed(AUTUMN)).toBeGreaterThan(0.75);
    expect(cool(AUTUMN)).toBeLessThan(cool(FROST));
    // A hat is winter's alone, and only on those one was made for.
    expect([hats(SUMMER), hats(AUTUMN)]).toEqual([0, 0]);
    expect(hats(FROST)).toBeGreaterThan(0.3);
    for (const look of looks) {
      const { body, hat } = dressedFor(look, FROST);
      if (hat) expect(PEOPLE_BODIES[body]?.hat).toBe(true);
    }
    // And fewer of them while it is only as cold as the last leaf's day begins to be.
    expect(hats({ autumn: 1, winter: BARE_FROM_WINTER * 0.6 })).toBeLessThan(hats(FROST));
  });

  it('has everybody who runs in clothes to run in, whatever the day, and nobody sit in a long skirt', () => {
    for (const nature of [SUMMER, AUTUMN, BARE, FROST]) {
      for (const hash of hashes.slice(0, 300)) {
        expect(bodyOf(personLook(hash, undefined, 'runs'), nature).runs.length).toBeGreaterThan(0);
        expect(bodyOf(personLook(hash, undefined, 'sits'), nature).sits).toBe(true);
      }
    }
    const { near, far } = peopleAt(
      walkLine(straight(10, 400), 3, 'park', 1, 4, ALONG_Z, true),
      options({ z: 200 }),
    );
    const everybody = [...near, ...far];
    const running = everybody.filter(({ gait }) => gait === 'run');
    expect(running.length).toBeGreaterThan(3);
    for (const { look } of running) expect(look.out).toBe('runs');
    for (const { gait, look } of everybody) if (gait !== 'run') expect(look.out).toBe('about');
  });

  it('puts no two of the same person near each other on one street, on any day', () => {
    for (const seed of hashes.slice(0, 60)) {
      const line = Array.from({ length: 12 }, (_, nth) =>
        personLook(seed + nth, amongOthers(seed, nth)),
      );
      for (const nature of [SUMMER, FROST]) {
        const bodies = line.map((look) => dressedFor(look, nature).body);
        // Never the next one, and seldom the one after.
        bodies.slice(1).forEach((body, at) => {
          expect(body).not.toBe(bodies[at]);
        });
        const after = bodies.slice(2).filter((body, at) => body === bodies[at]).length;
        expect(after).toBeLessThanOrEqual(3);
      }
    }
  });
});
