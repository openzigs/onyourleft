// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * No ground is drawn over the road being ridden — #4970: `landform.ts`
 * §`sinkUnderRoads`. On a tight winding road the ground beside one part of it
 * reaches over another, and lay on it like a hill, up to 15 m over the rider.
 *
 * What is read back is what the renderer draws, `sceneFrame(...)`: the ground's
 * triangles as its index list has them, against the road's own two edges and
 * the lines between them, off the road's own vertices. Every road is
 * arithmetic, and no real place.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  metres,
  routeProfile,
  type RouteProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import {
  groundHeightReader,
  terrainCorridor,
  VERGE_DROP_METRES,
  type TerrainMesh,
} from './landform';
import {
  hairpinRoute,
  plannerCornerRoute,
  reversalRoute,
  turnThenCornerRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, ROAD_COLUMNS, ROAD_WIDTH_METRES, roadCorridor } from './terrain';

type Vector = [number, number, number];
type Frame = ReturnType<typeof sceneFrame>;

/** How far ahead of the rider the road is asked about, metres: the issue's. */
const AHEAD_METRES = 100;

function frameAt(profile: RouteProfile, along: number): Frame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    scatterItems: 0,
  });
}

/** `profile` as a view of an open-world ride. */
function asView(profile: RouteProfile): RouteProfile {
  anchorScenery(profile, { seed: scatterSeed(profile), origin: 0 });
  return profile;
}

/** `profile` climbing `grade` metres a metre all the way, or falling, so that two parts of it that pass each other are not at one height. */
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

/**
 * How far the ground stands over the road within {@link AHEAD_METRES} ahead of
 * `along`, at most, in metres: under nought where it is all below it, and
 * `-Infinity` where none reaches it. Asked at nine places across the drawn
 * road, twice a row.
 */
function groundOverRoad({ corridor, terrain }: Frame, along: number): number {
  return standsOverRoad(corridor, along, terrain.mesh, () => false);
}

/**
 * And how far another stretch of the drawn road does: one more than
 * {@link OWN_STRETCH_METRES} along it from the place it stands over.
 */
function roadOverRoad({ corridor }: Pick<Frame, 'corridor'>, along: number): number {
  const { centre, vertices, indices } = corridor;
  const placed = centre.length * ROAD_COLUMNS;
  // The road itself: what follows it in the list is laid on it.
  const drawn = indices.filter((_, at) => (indices[at - (at % 3)] as number) < placed);
  return standsOverRoad(corridor, along, { vertices, indices: drawn }, (vertex, at) => {
    const there = centre[Math.floor(vertex / ROAD_COLUMNS)]?.along ?? Number.NaN;
    return Math.abs(there - at) < OWN_STRETCH_METRES;
  });
}

/** How much of the road either side of a place is that place's own, metres: two rows. */
const OWN_STRETCH_METRES = 4.5;

/** How many places a row of the drawn road is asked at: nine across it, twice. */
const PLACES_A_ROW = 18;

function standsOverRoad(
  corridor: Frame['corridor'],
  along: number,
  { vertices, indices }: Pick<TerrainMesh, 'vertices' | 'indices'>,
  own: (vertex: number, at: number) => boolean,
): number {
  const { centre, vertices: road, retraced } = corridor;
  const [xs, ys, zs]: [number[], number[], number[]] = [[], [], []];
  const alongs: number[] = [];
  for (let row = 0; row + 1 < centre.length; row += 1) {
    const at = centre[row]?.along ?? Number.NaN;
    if (!(at >= along - 2 && at <= along + AHEAD_METRES)) continue;
    if (retraced[row] === 1 || retraced[row + 1] === 1) continue;
    for (const on of [0, 0.5]) {
      for (let place = 0; place <= 8; place += 1) {
        const across = 0.01 + (0.98 * place) / 8;
        const [x, y, z] = [0, 1, 2].map((k) => {
          const edge = (r: number, column: number): number =>
            road[(r * ROAD_COLUMNS + column) * 3 + k] as number;
          const over = (r: number): number =>
            edge(r, 0) * (1 - across) + edge(r, ROAD_COLUMNS - 1) * across;
          return over(row) * (1 - on) + over(row + 1) * on;
        }) as [number, number, number];
        xs.push(x);
        ys.push(y);
        zs.push(z);
        alongs.push(at);
      }
    }
  }
  // A row's places lie together, so a triangle that misses the box round them
  // is asked about none of them: this was most of the file's time (#5173).
  const rows: { first: number; lowX: number; highX: number; lowZ: number; highZ: number }[] = [];
  for (let first = 0; first < xs.length; first += PLACES_A_ROW) {
    const [x, z] = [xs, zs].map((all) => all.slice(first, first + PLACES_A_ROW)) as [
      number[],
      number[],
    ];
    rows.push({
      first,
      lowX: Math.min(...x),
      highX: Math.max(...x),
      lowZ: Math.min(...z),
      highZ: Math.max(...z),
    });
  }
  const [lowX, highX] = [Math.min(...xs), Math.max(...xs)];
  const [lowZ, highZ] = [Math.min(...zs), Math.max(...zs)];
  let most = Number.NEGATIVE_INFINITY;
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [at, at + 1, at + 2].map((index) => (indices[index] as number) * 3) as [
      number,
      number,
      number,
    ];
    const [ax, bx, cx] = [vertices[a], vertices[b], vertices[c]] as [number, number, number];
    const left = Math.max(lowX, Math.min(ax, bx, cx));
    const right = Math.min(highX, Math.max(ax, bx, cx));
    if (left > right) continue;
    const [az, bz, cz] = [vertices[a + 2], vertices[b + 2], vertices[c + 2]] as [
      number,
      number,
      number,
    ];
    const near = Math.max(lowZ, Math.min(az, bz, cz));
    const far = Math.min(highZ, Math.max(az, bz, cz));
    if (near > far) continue;
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    for (const row of rows) {
      if (row.lowX > right || row.highX < left || row.lowZ > far || row.highZ < near) continue;
      for (let place = row.first; place < row.first + PLACES_A_ROW; place += 1) {
        const [x, z] = [xs[place] as number, zs[place] as number];
        if (x < left || x > right || z < near || z > far) continue;
        const u = ((bx - x) * (cz - z) - (cx - x) * (bz - z)) / area;
        const v = ((cx - x) * (az - z) - (ax - x) * (cz - z)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        if (own(indices[at] as number, alongs[place] as number)) continue;
        const height =
          u * (vertices[a + 1] as number) +
          v * (vertices[b + 1] as number) +
          (1 - u - v) * (vertices[c + 1] as number);
        most = Math.max(most, height - (ys[place] as number));
      }
    }
  }
  return most;
}

/**
 * Whether the rider `frame` draws is on its drawn road: a triangle of the
 * road's own surface under their marker. {@link standsOverRoad} asks only about
 * road that is drawn, so a road that is not has nothing over it.
 */
function riderOnRoad({ corridor, markers }: Frame): boolean {
  const { vertices, indices, centre } = corridor;
  const { x, z } = markers[0] as Frame['markers'][number];
  const placed = centre.length * ROAD_COLUMNS;
  for (let at = 0; at < indices.length; at += 3) {
    if ((indices[at] as number) >= placed) continue;
    const corner = (index: number): readonly [number, number] => {
      const from = (indices[index] as number) * 3;
      return [(vertices[from] as number) - x, (vertices[from + 2] as number) - z];
    };
    const [a, b, c] = [corner(at), corner(at + 1), corner(at + 2)] as const;
    const sides = [a[0] * b[1] - b[0] * a[1], b[0] * c[1] - c[0] * b[1], c[0] * a[1] - a[0] * c[1]];
    if (sides.every((side) => side === 0)) continue;
    // A millimetre off a joint is on it.
    if (sides.every((side) => side >= -1e-3) || sides.every((side) => side <= 1e-3)) return true;
  }
  return false;
}

/** The road and the ground beside it, as one frame's builder has them, `along` a route. */
function groundAt(profile: RouteProfile, along: number) {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, along);
  const road = [...corridor.vertices];
  const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
  return { corridor, road, mesh };
}

/**
 * How tall the tallest wall of the ground within `reach` of `rider` is, in
 * metres, 0 with none: a triangle steeper than 60° (`landform.test.ts`
 * §`GENTLE_STEEPEST`), of more than the quarter of a square metre a rider sees.
 */
function tallestWall(
  { vertices, indices }: TerrainMesh,
  rider: { readonly x: number; readonly z: number },
  reach: number,
): number {
  let tallest = 0;
  const corner = (at: number): Vector => {
    const from = (indices[at] as number) * 3;
    return [0, 1, 2].map((k) => vertices[from + k] as number) as Vector;
  };
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [corner(at), corner(at + 1), corner(at + 2)];
    const [x, z] = [(a[0] + b[0] + c[0]) / 3 - rider.x, (a[2] + b[2] + c[2]) / 3 - rider.z];
    if (Math.hypot(x, z) > reach) continue;
    const [p, q] = [b, c].map((to) => to.map((each, k) => each - (a[k] as number))) as [
      Vector,
      Vector,
    ];
    const [nx, ny, nz] = [
      p[1] * q[2] - p[2] * q[1],
      p[2] * q[0] - p[0] * q[2],
      p[0] * q[1] - p[1] * q[0],
    ];
    const twice = Math.hypot(nx, ny, nz);
    if (twice <= 0.5 || Math.abs(ny) / twice >= 0.5) continue;
    tallest = Math.max(tallest, Math.max(a[1], b[1], c[1]) - Math.min(a[1], b[1], c[1]));
  }
  return tallest;
}

/** Where the rider is on each road: where ground lay over it, on the two where it did. */
const ROADS = [
  ['bends of 14 m', () => windingRoute(1_500, 60, 160), [963, 970, 976, 1_100, 1_698, 2_302]],
  [
    'bends that come back nearer',
    () => windingRoute(1_500, 80, 200),
    [118, 507, 895, 1_069, 2_041],
  ],
  ['bends of 11 m', () => windingRoute(1_500, 70, 160), [400, 970, 1_600]],
  ['wide bends', () => windingRoute(1_500, 45, 160), [400, 970, 1_600]],
  ['a hairpin of 40 m', () => hairpinRoute(40), [200, 300, 400]],
  [
    'bends of 14 m, climbing at 10 %',
    () => climbing(windingRoute(1_500, 60, 160), 0.1),
    [30, 560, 963, 1_700],
  ],
  [
    'bends of 14 m, climbing at 15 %',
    () => climbing(windingRoute(1_500, 60, 160), 0.15),
    [30, 405, 960, 1_400],
  ],
  ['bends of 14 m, down at 10 %', () => climbing(windingRoute(1_500, 60, 160), -0.1), [480, 510]],
  [
    'bends of 11 m, climbing at 10 %',
    () => climbing(windingRoute(1_500, 70, 160), 0.1),
    [255, 970, 1_600],
  ],
] as const satisfies readonly (readonly [string, () => RouteProfile, readonly number[]])[];

describe('no ground is drawn over the ridden road — #4970', () => {
  it.each(
    ROADS.flatMap(([name, road, at]) => [
      [name, 'a route ride', road, at] as const,
      [name, 'an open-world view', () => asView(road()), at] as const,
    ]),
  )('within 100 m ahead of the rider, on %s, as %s', (_name, _ride, road, places) => {
    const profile = road();
    for (const along of places) {
      const most = groundOverRoad(frameAt(profile, along), along);
      expect(most, `${String(along)} m`).toBeLessThan(0);
    }
  });

  it('and is seen where it is: this reader finds the same ground raised', () => {
    const frame = frameAt(windingRoute(1_500, 60, 160), 970);
    // The ground that was sunk is there still, under the road.
    const under = groundOverRoad(frame, 970);
    expect(under).toBeGreaterThan(-3);
    const { vertices } = frame.terrain.mesh;
    for (let at = 1; at < vertices.length; at += 3) vertices[at] = (vertices[at] as number) + 5;
    expect(groundOverRoad(frame, 970)).toBeCloseTo(under + 5, 3);
  });
});

// #4982, #4986: two legs of one road nearer to each other than a road is wide,
// where they part, the later one metres higher. Its own carriageway lay over the
// ridden one, up to 4.9 m over it on the first and 2.3 m on the second, and the
// ground at its edge up to 5.3 m. The riders are every one the issue names.
const LEGS = [
  ['a turn back at 165° climbing at 10 %', () => climbing(reversalRoute(165), 0.1), 867, 999],
  ['a turn back at 165° falling at 10 %', () => climbing(reversalRoute(165), -0.1), 890, 1_030],
  ['a corner of 147° climbing at 10 %', () => plannerCornerRoute(147, 'left', 0.1), 1_385, 1_500],
  ['a corner of 147° falling at 10 %', () => plannerCornerRoute(147, 'left', -0.1), 1_395, 1_512],
  // And of every sharpness from the one that needs the least of it.
  ['a corner of 120° climbing at 10 %', () => plannerCornerRoute(120, 'left', 0.1), 1_390, 1_500],
  ['a corner of 130° falling at 10 %', () => plannerCornerRoute(130, 'left', -0.1), 1_395, 1_510],
  ['a turn back at 160° climbing at 10 %', () => climbing(reversalRoute(160), 0.1), 870, 1_005],
  ['a turn back at 170° climbing at 10 %', () => climbing(reversalRoute(170), 0.1), 850, 1_005],
  // On a gentle climb it is the taper towards the ridden road that brought it over.
  ['a turn back at 165° climbing at 3 %', () => climbing(reversalRoute(165), 0.03), 860, 1_005],
  ['a turn back at 160° climbing at 3 %', () => climbing(reversalRoute(160), 0.03), 870, 1_005],
  // Where it is the leg behind the rider that is hidden until its verge is clear.
  ['a turn back at 167° falling at 10 %', () => climbing(reversalRoute(167), -0.1), 950, 1_030],
  // #4997: legs 5 m apart in height long before they are 8 m apart in plan. The
  // later one was drawn up to 10.3 m over the ridden road.
  ['a turn back at 170° falling at 10 %', () => climbing(reversalRoute(170), -0.1), 850, 1_030],
  ['a turn back at 172° climbing at 10 %', () => climbing(reversalRoute(172), 0.1), 850, 1_030],
  ['a turn back at 172° falling at 10 %', () => climbing(reversalRoute(172), -0.1), 850, 1_030],
  ['a turn back at 172° climbing at 5 %', () => climbing(reversalRoute(172), 0.05), 850, 1_030],
  // Where the legs part before the camera's look ahead, 25 m, is ridden.
  ...[155, 156, 157, 158, 159].flatMap((degrees) =>
    [0.05, 0.1].map(
      (grade) =>
        [
          `a corner of ${String(degrees)}° climbing at ${String(grade * 100)} %`,
          () => plannerCornerRoute(degrees, 'left', grade),
          1_382,
          1_505,
        ] as const,
    ),
  ),
] as const satisfies readonly (readonly [string, () => RouteProfile, number, number])[];

describe('no later leg of the road stands over the ridden one — #4986', () => {
  it.each(LEGS)('nor its ground, within 100 m ahead, on %s', (_name, road, from, to) => {
    const profile = road();
    const most = { ground: Number.NEGATIVE_INFINITY, road: Number.NEGATIVE_INFINITY };
    for (let along = from; along <= to; along += 1.5) {
      const { corridor, mesh } = groundAt(profile, along);
      const frame = { corridor, terrain: { mesh } } as unknown as Frame;
      most.ground = Math.max(most.ground, groundOverRoad(frame, along));
      most.road = Math.max(most.road, roadOverRoad(frame, along));
    }
    // Two legs level with each other are one surface, to a centimetre.
    expect(most.ground).toBeLessThan(0.01);
    expect(most.road).toBeLessThan(0.01);
    // Non-vacuity: the two legs do meet in what is read.
    expect(most.road).toBeGreaterThan(-1);
  });

  // #4997: what is left at the tip of the sharpest, where they stood 13 m to 20 m over it.
  it.each([
    ['174° climbing', 174, 0.1],
    ['174° falling', 174, -0.1],
    ['176° climbing', 176, 0.1],
    ['176° falling', 176, -0.1],
  ] as const)(
    'and is no more than 0.6 m over it on a turn back at %s at 10 %%',
    (_n, turn, grade) => {
      const profile = climbing(reversalRoute(turn), grade);
      let most = Number.NEGATIVE_INFINITY;
      for (let along = 850; along <= 1_040; along += 3) {
        const { corridor, mesh } = groundAt(profile, along);
        const frame = { corridor, terrain: { mesh } } as unknown as Frame;
        most = Math.max(most, groundOverRoad(frame, along), roadOverRoad(frame, along));
      }
      expect(most).toBeLessThan(0.6);
      expect(most).toBeGreaterThan(-1);
    },
  );

  // The camera looks past the turn 25 m before the rider is at it, and the
  // frame then hid the leg they were on: on turns of 156° to 159° for the last
  // 26 m, the road drawn up to 9 m to one side.
  it.each([
    ...LEGS.map(([name, road]): readonly [string, () => RouteProfile] => [name, road]),
    ['a level corner of 157°', () => plannerCornerRoute(157, 'left')] as const,
    ['a corner of 164° falling at 10 %', () => plannerCornerRoute(164, 'left', -0.1)] as const,
  ])(
    'and the rider is on the drawn road all the way to the turn and past it, on %s',
    (_n, road) => {
      const profile = road();
      const turn = profile.totalDistance / 2;
      const off: number[] = [];
      for (let from = -35; from <= 20; from += 1) {
        if (!riderOnRoad(frameAt(profile, turn + from))) off.push(from);
      }
      expect(off).toEqual([]);
    },
  );

  it('and with a second corner too near to level either, on it until the legs lie on each other', () => {
    const profile = turnThenCornerRoute(157, -130, 50, 0.1);
    for (let from = -35; from <= -18; from += 0.5) {
      expect(riderOnRoad(frameAt(profile, 1_000 + from)), `${String(from)} m`).toBe(true);
    }
    // And this reader sees a rider off it: on that road, as before, for some metres more.
    expect(riderOnRoad(frameAt(profile, 990))).toBe(false);
  });

  it('and neither leg comes or goes within 140 m of a turn whose legs part', () => {
    const profile = plannerCornerRoute(157, 'left', 0.1);
    for (let from = -140; from <= 60; from += 5) {
      const { retraced, unmoved } = frameAt(profile, 1_500 + from).corridor;
      expect(retraced.includes(1), `${String(from)} m`).toBe(false);
      expect(unmoved, `${String(from)} m`).toBeUndefined();
    }
  });

  // The bed of a road that is not drawn is ground like the rest: open, the
  // horizon showed through it beside the way out, 7 m wide and 30 m long.
  it('and there is ground beside the ridden road where the later leg is not drawn', () => {
    const profile = climbing(reversalRoute(165), 0.1);
    for (const along of [940, 955, 965]) {
      const { corridor, mesh } = groundAt(profile, along);
      const height = groundHeightReader(mesh);
      const { centre } = corridor;
      let read = 0;
      centre.forEach((point, row) => {
        // Beside it, the later leg is not drawn from here to the turn.
        if (point.along < 964 || point.along > 992) return;
        const [back, on] = [centre[row - 1], centre[row + 1]];
        if (back === undefined || on === undefined) return;
        const length = Math.hypot(on.x - back.x, on.z - back.z);
        for (let out = 5; out <= 14; out += 0.5) {
          // The turn is to the right, and the way back on that side.
          const x = point.x - ((on.z - back.z) / length) * out;
          const z = point.z + ((on.x - back.x) / length) * out;
          const where = `${point.along.toFixed(0)} m, ${String(out)} m out, from ${String(along)} m`;
          expect(height(x, z) - point.y, where).toBeGreaterThan(-10);
          read += 1;
        }
      });
      expect(read).toBeGreaterThan(200);
    }
  });

  it('and that ground meets within the bed, or starts at the ridden road’s edge', () => {
    const { corridor, mesh } = groundAt(climbing(reversalRoute(165), 0.1), 965);
    const { centre, retraced } = corridor;
    const perSide = mesh.vertices.length / 3 / mesh.rows / 2;
    let [met, beside] = [0, 0];
    centre.forEach((point, row) => {
      if (retraced[row] !== 1) return;
      // The way out is straight north, at the frame's own x of nought.
      const apart = Math.abs(point.x);
      const [right, left] = [row * 2, row * 2 + 1].map((side) => [
        ...mesh.vertices.subarray(side * perSide * 3, side * perSide * 3 + 3),
      ]) as [Vector, Vector];
      if (apart > ROAD_WIDTH_METRES + 0.2) {
        const where = `${point.along.toFixed(0)} m`;
        right.forEach((at, axis) => expect(at, where).toBeCloseTo(left[axis] as number, 3));
        expect(Math.abs(right[0] - point.x), where).toBeLessThan(ROAD_WIDTH_METRES / 2 + 0.01);
        met += 1;
      } else if (apart > ROAD_WIDTH_METRES / 2 + 0.2) {
        const further = Math.max(Math.abs(right[0]), Math.abs(left[0]));
        expect(further).toBeGreaterThan(ROAD_WIDTH_METRES / 2 - 0.15);
        expect(further).toBeLessThan(ROAD_WIDTH_METRES / 2 + 0.15);
        beside += 1;
      }
    });
    expect(met).toBeGreaterThan(5);
    expect(beside).toBeGreaterThan(3);
  });

  it('and is seen where it is: these readers find both, the later leg raised', () => {
    const along = 1_470;
    const { corridor, mesh } = groundAt(plannerCornerRoute(147, 'left', 0.1), along);
    const frame = { corridor, terrain: { mesh } } as unknown as Frame;
    const raised = (vertices: Float32Array, perRow: number): void => {
      corridor.centre.forEach((point, row) => {
        if (point.along <= 1_500) return;
        for (let vertex = row * perRow; vertex < (row + 1) * perRow; vertex += 1) {
          vertices[vertex * 3 + 1] = (vertices[vertex * 3 + 1] as number) + 2;
        }
      });
    };
    raised(corridor.vertices, ROAD_COLUMNS);
    expect(roadOverRoad(frame, along)).toBeGreaterThan(1.5);
    raised(mesh.vertices, mesh.vertices.length / 3 / mesh.rows);
    expect(groundOverRoad(frame, along)).toBeGreaterThan(1.5);
  });
});

describe('and the ground beside the road is as it was — #4970', () => {
  const winding = ROADS.filter((_, at) => at !== 4);

  // The last is the corner where, sunk as deep as the road beside it asked, the
  // foot of the verge went 3.9 m down.
  it.each([
    ...winding,
    ['a corner of 147°, climbing at 10 %', () => plannerCornerRoute(147, 'left', 0.1), [1_310]],
  ] as const)(
    'its edge on the road’s and the foot of its verge below it, on %s',
    (_name, road, places) => {
      const profile = road();
      for (const along of places) {
        const { corridor, mesh } = groundAt(profile, along);
        const perSide = mesh.vertices.length / 3 / mesh.rows / 2;
        corridor.centre.forEach(({ y }, row) => {
          for (const first of [row * 2 * perSide, (row * 2 + 1) * perSide]) {
            const where = `row ${String(row)} at ${String(along)} m`;
            expect(mesh.vertices[first * 3 + 1], where).toBeCloseTo(y, 3);
            expect(mesh.vertices[first * 3 + 4], where).toBeCloseTo(y - VERGE_DROP_METRES, 3);
          }
        });
      }
    },
  );

  // Each held to the tallest that stood on that road before any ground was sunk,
  // a frame every other metre. Sunk three corners by one amount, one stood 3.9 m
  // tall 8 m ahead at 123 m at 4 %, and 11.9 m tall at 43 m at 10 %.
  it.each([
    ['level', () => windingRoute(1_500, 60, 160), 0, [929, 1_273]],
    ['level, as a view', () => asView(windingRoute(1_500, 60, 160)), 0, [1_609]],
    ['climbing at 4 %', () => climbing(windingRoute(1_500, 60, 160), 0.04), 1.97, [123, 125]],
    ['climbing at 10 %', () => climbing(windingRoute(1_500, 60, 160), 0.1), 5, [43, 53, 121, 191]],
    [
      'climbing at 10 %, as a view',
      () => asView(climbing(windingRoute(1_500, 60, 160), 0.1)),
      0,
      [1_747, 1_810, 1_906],
    ],
    ['climbing at 15 %', () => climbing(windingRoute(1_500, 60, 160), 0.15), 8.12, [115, 176]],
    ['down at 10 %', () => climbing(windingRoute(1_500, 60, 160), -0.1), 6.91, [281, 476, 726]],
    [
      'down at 10 %, as a view',
      () => asView(climbing(windingRoute(1_500, 60, 160), -0.1)),
      0,
      [34],
    ],
  ] as const)(
    'and no wall taller than stood there before is near the rider, %s',
    (_name, road, before, places) => {
      const profile = road();
      let sunk = 0;
      const swept = Array.from({ length: 67 }, (_, at) => 41 + at * 40);
      for (const along of [...places, ...swept]) {
        const { corridor, mesh } = groundAt(profile, along);
        if (mesh.sunken === true) sunk += 1;
        const rider = corridor.centre.find((point) => point.along >= along);
        if (rider === undefined) throw new Error('no road');
        const tallest = tallestWall(mesh, rider, AHEAD_METRES);
        expect(tallest, `${String(along)} m`).toBeLessThanOrEqual(before);
      }
      expect(sunk).toBeGreaterThan(40);
    },
  );

  it('and this reader sees a wall where one stands', () => {
    const { corridor, mesh } = groundAt(windingRoute(1_500, 60, 160), 970);
    const rider = corridor.centre.find((point) => point.along >= 970);
    if (rider === undefined) throw new Error('no road');
    expect(tallestWall(mesh, rider, AHEAD_METRES)).toBe(0);
    for (let at = 1; at < mesh.vertices.length; at += 3) {
      mesh.vertices[at] = (mesh.vertices[at] as number) * 20;
    }
    expect(tallestWall(mesh, rider, AHEAD_METRES)).toBeGreaterThan(5);
  });

  // The cost of a build, as a count, which no machine's load moves: how often it
  // reads the road's points. Before any ground was sunk it was 55 147 on the
  // first and 174 639 on the second; asking the ground of every stretch made it
  // 83 806 and 195 847, and the build half as slow again.
  it.each([
    ['bends of 14 m', windingRoute(1_500, 60, 160), 55_147],
    ['bends that come back nearer', windingRoute(1_500, 80, 200), 174_639],
  ] as const)(
    'and a build reads the road no more often than before, on %s',
    (_name, road, before) => {
      let [reads, builds] = [0, 0];
      for (let along = 100; along < road.totalDistance - 100; along += 100) {
        const origin = corridorOrigin(road);
        const corridor = roadCorridor(road, origin, along);
        const centre = corridor.centre.map(
          (point) =>
            new Proxy(point, {
              get: (of, name) => {
                reads += 1;
                return Reflect.get(of, name) as unknown;
              },
            }),
        );
        terrainCorridor(road, origin, { ...corridor, centre }, scatterSeed(road), NO_LAND_CLASS);
        builds += 1;
      }
      expect(reads / builds).toBeGreaterThan(1_000);
      expect(reads / builds).toBeLessThan(before);
    },
  );

  it.each([
    // A row that draws no ground is over nothing, whatever its points are over.
    ['a row that draws none', () => climbing(reversalRoute(170), 0.03), [650, 660, 670]],
    // The road back over itself is not drawn twice.
    ['a road that is not drawn', () => climbing(reversalRoute(165), 0.03), [990, 1_000, 1_010]],
    // Round a turn a row's own road bends under its verge.
    ['its own road', () => reversalRoute(172), [620]],
  ] as const)('and none is sunk for %s, about a turnaround', (_name, road, places) => {
    const profile = road();
    for (const along of places) {
      expect(groundAt(profile, along).mesh.sunken, `${String(along)} m`).toBeUndefined();
    }
  });

  it('and neither the road nor what it is built from is touched', () => {
    for (const along of [963, 1_698]) {
      const { corridor, road, mesh } = groundAt(windingRoute(1_500, 60, 160), along);
      expect(mesh.sunken).toBe(true);
      expect([...corridor.vertices]).toStrictEqual(road);
      const again = roadCorridor(
        windingRoute(1_500, 60, 160),
        corridorOrigin(windingRoute(1_500, 60, 160)),
        along,
      );
      expect(corridor.centre).toStrictEqual(again.centre);
    }
  });

  it('and one frame leaves nothing to the next', () => {
    const profile = windingRoute(1_500, 60, 160);
    const heights = (along: number): number[] => [...groundAt(profile, along).mesh.vertices];
    const first = heights(976);
    expect(heights(1_698)).not.toStrictEqual(first);
    // And a road none of whose ground is sunk, straight after one that is.
    expect(groundAt(windingRoute(1_500, 45, 160), 400).mesh.sunken).toBeUndefined();
    expect(heights(976)).toStrictEqual(first);
  });
});
