// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground beside a tight winding road stands still as the rider goes by —
 * #4982: `terrain.ts` §`windsAlong`.
 *
 * Every road is arithmetic, and no real place.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  metresPerSecond,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { drawnLine } from './drawn-line';
import { NO_LAND_CLASS } from './land-class';
import { groundHeightReader, terrainCorridor, type TerrainMesh } from './landform';
import {
  hairpinRoute,
  outAndBackRoute,
  plannerCornerRoute,
  reversalRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterAt, scatterSeed } from './scatter';
import {
  cameraPose,
  chaseRider,
  drawnRiderDistance,
  placedCyclists,
  placedMovingCars,
  placedRiders,
  roundTheGroupTurn,
  sceneFrame,
  type RaceBotInput,
  type SceneInput,
} from './scene';
import { anchorScenery } from './scenery-anchor';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  drawnRoadPosition,
  roadCorridor,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';
import type { WorldCorridor } from './world-data/corridor';

/** `profile` climbing `grade` metres a metre all the way, so that its passes by each other are at many heights. */
function climbing(profile: RouteProfile, grade: number): RouteProfile {
  let along = 0;
  return routeProfile(
    profile.positions.map((position): RoutePoint => {
      const point = { position, elevation: altitudeMetres(10 + along * grade) };
      along += profile.resolution;
      return point;
    }),
  );
}

/** `profile` as a view of an open-world ride. */
function asView(profile: RouteProfile): RouteProfile {
  anchorScenery(profile, { seed: scatterSeed(profile), origin: 0 });
  return profile;
}

/** One frame's road and ground, copied: a frame's own are lent. */
function builtAt(profile: RouteProfile, along: number, slides = false) {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, along, { slides });
  const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
  return {
    centre: corridor.centre,
    road: corridor.vertices.slice(),
    ground: mesh.vertices.slice(),
    heightAt: groundHeightReader(mesh),
  };
}

/** The points of the world the ground is read at stand this far apart, metres. */
const POINTS_APART_METRES = 5;
/** Near enough to fill a rider's view, metres. */
const IN_VIEW_METRES = 80;
/** More than a rise and fall of the ground a rider would not see, metres. */
const MOVED_METRES = 0.5;

/**
 * How many times a point of the world ahead of the rider rose or sank by over
 * {@link MOVED_METRES} from one frame to the next, a frame a metre.
 */
function timesMoved(profile: RouteProfile, from: number, to: number, slides: boolean): number {
  const origin = corridorOrigin(profile);
  let last = new Map<string, number>();
  let moved = 0;
  for (let along = from; along <= to; along += 1) {
    const { heightAt } = builtAt(profile, along, slides);
    const rider = drawnRoadPosition(profile, origin, along);
    const next = drawnRoadPosition(profile, origin, along + 2);
    const now = new Map<string, number>();
    const across = Math.ceil(IN_VIEW_METRES / POINTS_APART_METRES);
    const [column, row] = [rider.x, rider.z].map((at) => Math.round(at / POINTS_APART_METRES)) as [
      number,
      number,
    ];
    for (let i = column - across; i <= column + across; i += 1) {
      for (let j = row - across; j <= row + across; j += 1) {
        const [x, z] = [i * POINTS_APART_METRES, j * POINTS_APART_METRES];
        const [dx, dz] = [x - rider.x, z - rider.z];
        const away = Math.hypot(dx, dz);
        const ahead = dx * (next.x - rider.x) + dz * (next.z - rider.z);
        if (away < POINTS_APART_METRES || away > IN_VIEW_METRES || ahead < 0) continue;
        const key = `${String(i)},${String(j)}`;
        const height = heightAt(x, z);
        now.set(key, height);
        if (Math.abs(height - (last.get(key) ?? Number.NaN)) > MOVED_METRES) moved += 1;
      }
    }
    last = now;
  }
  return moved;
}

describe('the ground ahead stands still beside a tight winding road — #4982', () => {
  // Under a tenth of what it was, on each: 85 for 3 852, 115 for 3 086, 85 for
  // 2 642, 208 for 6 776 and 44 for 1 081.
  it.each([
    ['bends of 14 m', () => windingRoute(1_500, 60, 160)],
    ['the same climbing at 10 %', () => climbing(windingRoute(1_500, 60, 160), 0.1)],
    ['the same, in an open world', () => asView(windingRoute(1_500, 60, 160))],
    [
      'the same climbing at 10 %, in an open world',
      () => asView(climbing(windingRoute(1_500, 60, 160), 0.1)),
    ],
    ['bends that come back nearer', () => windingRoute(1_500, 80, 200)],
  ] as const)('on %s', (_name, road) => {
    const profile = road();
    const before = timesMoved(profile, 1_050, 1_150, true);
    // The control: this reader sees it move under rows that slide with the rider.
    expect(before).toBeGreaterThan(1_000);
    expect(timesMoved(profile, 1_050, 1_150, false)).toBeLessThan(before / 10);
  });
});

describe('because the road’s points stand at whole steps of the route — #4982', () => {
  const profile = climbing(windingRoute(1_500, 60, 160), 0.1);
  const step = profile.resolution;
  /** Half a step after the points last moved on, which they do half way between two. */
  const from = (Math.round((960 - VIEW_BEHIND_METRES) / step) - 0.5) * step + VIEW_BEHIND_METRES;
  let first: ReturnType<typeof builtAt>;
  beforeAll(() => {
    first = builtAt(profile, from + 0.01);
  });

  it('so road and ground are the same to the bit until the rider has gone a step', () => {
    for (const share of [0.2, 0.5, 0.8, 0.99]) {
      const { centre, road, ground } = builtAt(profile, from + share * step);
      expect(centre).toStrictEqual(first.centre);
      expect(road).toStrictEqual(first.road);
      expect(ground).toStrictEqual(first.ground);
    }
  });

  it('and then every point but those of a step stands where one stood', () => {
    const next = builtAt(profile, from + step + 0.01);
    expect(next.centre).not.toStrictEqual(first.centre);
    const stood = first.centre.map(({ along }) => along);
    const kept = next.centre.filter(({ along }) =>
      stood.some((other) => Math.abs(other - along) < 1e-6),
    );
    // The dense points the last ten metres of them gained are the others, 2 m apart.
    expect(kept.length).toBeGreaterThanOrEqual(first.centre.length - 6);
  });

  it('with as many points as ever, from and to within half a step of where they were', () => {
    for (let along = 0; along <= profile.totalDistance; along += 7.3) {
      const { centre } = roadCorridor(profile, corridorOrigin(profile), along);
      expect(centre).toHaveLength(first.centre.length);
      const [near, far] = [centre[0], centre.at(-1)].map((point) => point?.along ?? Number.NaN);
      expect(Math.abs((near as number) - (along - VIEW_BEHIND_METRES))).toBeLessThan(
        step / 2 + 1e-6,
      );
      // The far end is the first whole step at or past it, as on any road.
      expect(Math.abs((far as number) - (along + VIEW_AHEAD_METRES))).toBeLessThan(1.5 * step);
    }
  });
});

describe('and what stands on it stays — #4982', () => {
  it.each([
    ['bends of 14 m', windingRoute(1_500, 60, 160)],
    ['shallower ones', windingRoute(1_500, 45, 160)],
  ] as const)('none of it gone for a few metres and back again, on %s', (_name, profile) => {
    const start = atStartLine(profile);
    const last = new Map<string, number>();
    const back: string[] = [];
    for (let along = 280; along <= 480; along += 1) {
      const { scatter } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
      });
      for (const { kind, x, z } of scatter) {
        const key = `${kind} ${x.toFixed(3)},${z.toFixed(3)}`;
        const gone = along - 1 - (last.get(key) ?? along - 1);
        last.set(key, along);
        // Ten metres is a step of the grid, whose ground a far one can lose for one.
        if (gone > 0 && gone < 9) back.push(`${key} at ${String(along)} m`);
      }
    }
    expect(back).toStrictEqual([]);
    expect(last.size).toBeGreaterThan(300);
  });

  it('for the budget is shared over the view, wherever the road drawn starts and ends', () => {
    const profile = windingRoute(1_500, 60, 160);
    const rider = 700;
    const [from, to] = [rider - VIEW_BEHIND_METRES, rider + VIEW_AHEAD_METRES];
    // Further off than any grid of ten metres stands: a longer route's is coarser.
    const drawn = (offView: number, said = offView): readonly string[] =>
      scatterAt(
        profile,
        corridorOrigin(profile),
        scatterSeed(profile),
        from + offView,
        to + offView,
        { maxItems: 60, riderMetres: rider, offView: said },
      ).map(({ kind, x, z }) => `${kind} ${x.toFixed(3)},${z.toFixed(3)}`);
    const own = drawn(0);
    for (const offView of [-13, 13]) {
      const strangers = (of: readonly string[]): number =>
        of.filter((item) => !own.includes(item)).length;
      // Two at most are new: what the span asked for has past the view's end.
      expect(strangers(drawn(offView))).toBeLessThanOrEqual(2);
      expect(own.filter((item) => !drawn(offView).includes(item)).length).toBeLessThanOrEqual(4);
      // The control: by the span's own reach, other things are chosen.
      expect(drawn(offView, 0)).not.toStrictEqual(drawn(offView));
    }
  });
});

describe('and nothing else is built otherwise — #4982', () => {
  it.each([
    ['a hairpin', hairpinRoute(20)],
    ['a corner', plannerCornerRoute(147, 'left', 0.1)],
    ['a reversal', reversalRoute(165)],
    ['a turnaround', outAndBackRoute()],
    ['wide bends', windingRoute(1_500)],
  ] as const)('on %s, the points slide with the rider', (_name, profile) => {
    const origin = corridorOrigin(profile);
    for (let along = 3; along < profile.totalDistance; along += 41) {
      const { centre } = roadCorridor(profile, origin, along);
      expect(centre[0]?.along).toBe(along - VIEW_BEHIND_METRES);
    }
  });

  it('and is asked of the stretch in view, not of the route', () => {
    // Straight on past the finish of a winding road: its last frames see no bend.
    const profile = windingRoute(1_500, 60, 160);
    const origin = corridorOrigin(profile);
    const startOf = (along: number): number =>
      (roadCorridor(profile, origin, along).centre[0]?.along ?? Number.NaN) +
      VIEW_BEHIND_METRES -
      along;
    expect(startOf(1_003)).not.toBe(0);
    expect(startOf(Math.floor(profile.totalDistance) - 5.5)).toBe(0);
    // And answered for the road it is asked about, straight after another's answer.
    expect(startOf(1_003)).not.toBe(0);
    // Nor is a short stretch of it answered as the long one from the same step was.
    const short = roadCorridor(profile, origin, 1_003, { aheadMetres: 20 });
    expect(short.centre[0]?.along).toBe(1_003 - VIEW_BEHIND_METRES);
  });
});

/** A map with nothing on it: a ride with one may have cars on its road. */
const NO_MAP: WorldCorridor = {
  routeId: 'nothing-mapped',
  origin: corridorOrigin(windingRoute(100)),
  covered: () => true,
  coveredBoxes: [],
  landUse: [],
  buildings: [],
  streets: [],
  paths: [],
};

/** Bots of a race or a group at `along`: on the wheel ahead and behind, level, further up, and one no rider is near. */
function botsAt(along: number): readonly RaceBotInput[] {
  return [2.4, -2.7, 0.6, 33.1, 61.9, 230].map((gap, index) => ({
    distanceMetres: Math.max(0, along + gap),
    speedMetresPerSecond: 8,
    lateralMetres: index % 2 === 0 ? 1.6 : -1.6,
    body: index % 2 === 0 ? 'male' : 'female',
    skin: 0,
  }));
}

/** The rides whose riders are laid across the road's points and not on the drawn path (`scene.ts` §`easingLine`). */
const LAID_ACROSS: readonly (readonly [string, (along: number) => Partial<SceneInput>])[] = [
  [
    'a group ride',
    (along) => ({
      groupRide: true,
      steeredLateral: 1.4,
      raceBots: botsAt(along),
      sceneryCyclists: true,
      people: 20,
    }),
  ],
  [
    'a Delivery round',
    (along) => ({
      steeredLateral: -1.75,
      cameraLateral: -0.5,
      worldCorridor: NO_MAP,
      movingCars: true,
      people: 20,
      // Two near, and one at the far end of the road, whose drawn end is up to half a step off.
      roundTraffic: [31.2, 44.9, 397].map((gap, index) => ({
        car: { meeting: index, pace: 1, key: index },
        along: along + gap,
        travelled: 0,
        curvature: 0,
      })),
    }),
  ],
  ['a lap race', (along) => ({ steeredLateral: 0.3, raceBots: botsAt(along) })],
];

function inputAt(
  profile: RouteProfile,
  along: number,
  given: (along: number) => Partial<SceneInput>,
): SceneInput {
  const start = atStartLine(profile);
  return {
    profile,
    origin: corridorOrigin(profile),
    state: {
      ...start,
      ride: { speed: metresPerSecond(8), distance: metres(along) },
    },
    scatterItems: 0,
    ...given(along),
  };
}

/** Everything a frame of `input` puts on `corridor` that goes along the road, and its camera. */
function onTheRoad(input: SceneInput, corridor: RoadCorridor) {
  const riders = placedRiders(input, corridor);
  const rider = riders[0] as (typeof riders)[number];
  const ground = { vertices: new Float32Array(0) } as unknown as TerrainMesh;
  return {
    riders,
    cyclists: placedCyclists(input, corridor, riders),
    cars: placedMovingCars(input, corridor, riders, ground),
    camera: roundTheGroupTurn(
      cameraPose(corridor, rider.along, rider.lateral, input.cameraLateral),
      rider,
    ),
  };
}

/** A road that winds and goes back the way it came, recorded two metres over: its far pass is moved (#3061). */
function windingThereAndBack(): RouteProfile {
  const out = climbing(windingRoute(600, 60, 160), 0.05);
  const points = out.positions.map((position, index) => ({
    position,
    elevation: out.elevations[index] ?? altitudeMetres(10),
  }));
  const back = points.map(({ position, elevation }) => ({
    position: geographicPosition(
      degreesLatitude(position.latitude + 2 / 111_320),
      position.longitude,
    ),
    elevation,
  }));
  return routeProfile([...points, ...back.slice(0, -1).reverse()]);
}

describe('nor does it move under a rider laid across the road and not on the drawn path — #4989', () => {
  const profile = climbing(windingRoute(1_500, 60, 160), 0.1);
  const step = profile.resolution;
  const from = (Math.round((1_050 - VIEW_BEHIND_METRES) / step) - 0.5) * step + VIEW_BEHIND_METRES;

  it.each([['a ride', () => ({})] as const, ...LAID_ACROSS])('in %s', (_name, given) => {
    for (const share of [0.3, 0.7]) {
      const input = inputAt(profile, from + share * step, given);
      const frame = sceneFrame(input);
      const [road, ground] = [frame.corridor.vertices.slice(), frame.terrain.mesh.vertices.slice()];
      // The ground the first case above rides over, where the rider is drawn (#1998).
      const at = drawnRiderDistance(input);
      const still = builtAt(profile, at);
      expect(road).toStrictEqual(still.road);
      expect(ground).toStrictEqual(still.ground);
      // The control: ground that slides with the rider is another.
      expect(ground).not.toStrictEqual(builtAt(profile, at, true).ground);
    }
  });
});

/** 320 m of straight road, and then almost all the way round a bend of 13 m to the finish. */
function windingToTheFinish(): RouteProfile {
  const points: RoutePoint[] = [];
  let [x, z, heading] = [0, 0, 0];
  for (let along = 0; along <= 400; along += 5) {
    points.push({
      position: geographicPosition(degreesLatitude(z / 111_320), degreesLongitude(x / 111_320)),
      elevation: altitudeMetres(10 + along * 0.05),
    });
    if (along >= 320) heading += 5 / 13;
    x += 5 * Math.sin(heading);
    z += 5 * Math.cos(heading);
  }
  return routeProfile(points);
}

describe('and no rider is turned at once by a point standing still under them — #4989', () => {
  const ROADS: readonly (readonly [string, RouteProfile])[] = [
    ['a climb with bends of 14 m', climbing(windingRoute(1_500, 60, 160), 0.1)],
    ['a road that winds there and back', windingThereAndBack()],
  ];

  it.each(
    LAID_ACROSS.flatMap(([ride, given]) =>
      ROADS.map(([road, on]) => [ride, road, given, on] as const),
    ),
  )(
    'in %s, everything on the road and the camera are where points that slide put them, on %s',
    (_ride, _road, given, profile) => {
      const origin = corridorOrigin(profile);
      let [still, sliding, moved, others, cyclists] = [0, 0, 0, 0, 0];
      const turn = profile.totalDistance / 2;
      // Finer round the middle, where the second road turns back on itself.
      for (
        let along = 3;
        along < profile.totalDistance;
        along += Math.abs(along - turn) < 40 ? 0.7 : 2.3
      ) {
        const input = inputAt(profile, along, given);
        const corridor = roadCorridor(profile, origin, along, { ridden: true });
        if (corridor.ridden === undefined) sliding += 1;
        else still += 1;
        if (corridor.ridden?.unmoved !== undefined) moved += 1;
        const placed = onTheRoad(input, corridor);
        others += placed.riders.length - 1 + placed.cars.length;
        cyclists += placed.cyclists.length;
        const slid = roadCorridor(profile, origin, along, { slides: true });
        expect(placed, `at ${String(along)} m`).toStrictEqual(onTheRoad(input, slid));
      }
      // On both kinds of road, so nobody jumps where one gives way to the other.
      expect(still).toBeGreaterThan(100);
      expect(sliding).toBeGreaterThan(0);
      expect(others).toBeGreaterThan(100);
      if (profile === ROADS[1]?.[1]) expect(moved).toBeGreaterThan(20);
      else if (given(0).groupRide === true) expect(cyclists).toBeGreaterThan(10);
    },
  );

  it.each(LAID_ACROSS)('and in %s that is where a frame draws them', (_ride, given) => {
    const profile = ROADS[0]?.[1] as RouteProfile;
    const origin = corridorOrigin(profile);
    for (let along = 1_050; along < 1_130; along += 7.3) {
      const input = inputAt(profile, along, given);
      const frame = sceneFrame(input);
      const slid = onTheRoad(input, roadCorridor(profile, origin, along, { slides: true }));
      expect(frame.corridor.ridden).toBeDefined();
      expect(frame.markers).toStrictEqual(slid.riders.map(({ marker }) => marker));
      expect(frame.camera).toStrictEqual(slid.camera);
      expect(frame.movingCars ?? []).toStrictEqual(slid.cars);
      expect(frame.cyclists ?? []).toStrictEqual(slid.cyclists);
    }
  });

  /** The most any rider or the camera turns from one frame to the next at 60 a second, in degrees. */
  function mostTurned(input: (along: number) => SceneInput, ridden: boolean): number {
    let last: readonly number[] = [];
    let most = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      const at = input(1_050 + (frame * 8) / 60);
      const { ridden: under, ...drawn } = roadCorridor(
        at.profile,
        at.origin,
        drawnRiderDistance(at),
        {
          ridden: true,
        },
      );
      const { riders, camera } = onTheRoad(
        at,
        ridden && under !== undefined ? { ...drawn, ridden: under } : drawn,
      );
      const facing = [camera, ...riders.map(({ marker }) => marker)].map(({ headingX, headingZ }) =>
        Math.atan2(headingX, headingZ),
      );
      facing.forEach((heading, index) => {
        const turned = heading - (last[index] ?? heading);
        most = Math.max(most, Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned))));
      });
      last = facing;
    }
    return (most * 180) / Math.PI;
  }

  it.each(LAID_ACROSS)('nor turns by more than the bend does in a frame, in %s', (_ride, given) => {
    const profile = ROADS[0]?.[1] as RouteProfile;
    const input = (along: number): SceneInput => inputAt(profile, along, given);
    // 0.64 degrees at most: the rider's own way across the bend.
    expect(mostTurned(input, true)).toBeLessThan(1);
    // The control: laid across the points that stand still, 7.6 at once.
    expect(mostTurned(input, false)).toBeGreaterThan(6);
  });

  it('and stands on the road as it is drawn', () => {
    const profile = ROADS[0]?.[1] as RouteProfile;
    let [off, over] = [0, 0];
    const on = (centre: readonly CorridorPoint[], along: number): CorridorPoint => {
      const next = centre.findIndex((point) => point.along > along);
      const [a, b] = [centre[next - 1], centre[next]] as [CorridorPoint, CorridorPoint];
      const t = (along - a.along) / (b.along - a.along);
      return { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    };
    for (let along = 700; along < 900; along += 1.3) {
      const { centre, ridden } = roadCorridor(profile, corridorOrigin(profile), along, {
        ridden: true,
      });
      for (let gap = -50; gap < 140; gap += 2.9) {
        const [drawn, laid] = [centre, ridden?.centre ?? []].map((points) =>
          on(points, along + gap),
        ) as [CorridorPoint, CorridorPoint];
        off = Math.max(off, Math.hypot(drawn.x - laid.x, drawn.z - laid.z));
        over = Math.max(over, Math.abs(drawn.y - laid.y));
      }
    }
    // 2.7 cm and 2.4 mm: a chord of two metres cuts a bend of 14 m by no more.
    expect(off).toBeLessThan(0.05);
    expect(over).toBeLessThan(0.01);
    // The control: the two are not one list.
    expect(off).toBeGreaterThan(0.01);
  });

  it('nor is the camera, coming up to the finish of a road that winds right up to it — #4990', () => {
    const profile = windingToTheFinish();
    const origin = corridorOrigin(profile);
    let still = 0;
    for (let toGo = 24; toGo > 0; toGo -= 0.2) {
      const along = profile.totalDistance - toGo;
      const corridor = roadCorridor(profile, origin, along, { ridden: true });
      if (corridor.ridden !== undefined) still += 1;
      const slid = roadCorridor(profile, origin, along, { slides: true });
      expect(cameraPose(corridor, along, 1.4), `${toGo.toFixed(1)} m to go`).toStrictEqual(
        cameraPose(slid, along, 1.4),
      );
    }
    expect(still).toBeGreaterThan(40);
  });

  it('and one off either end of the road is drawn at the end of the points it is laid on — #4990', () => {
    const profile = ROADS[0]?.[1] as RouteProfile;
    const origin = corridorOrigin(profile);
    const path = drawnLine(profile);
    const corridor = roadCorridor(profile, origin, 1_052.3, { ridden: true });
    const slid = roadCorridor(profile, origin, 1_052.3, { slides: true });
    for (const gap of [-90, 500]) {
      const place = chaseRider(corridor, 1_052.3 + gap, 0, path);
      expect(place).toStrictEqual(chaseRider(slid, 1_052.3 + gap, 0, path));
      // The control: the drawn points end elsewhere.
      expect(place).not.toStrictEqual(
        chaseRider({ ...corridor, ridden: { centre: corridor.centre } }, 1_052.3 + gap, 0, path),
      );
    }
  });
});
