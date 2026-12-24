// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The end of a road that turns back — #4796, `turning-place.ts`, and the
 * street that goes on past it (`nearby-streets.ts` §`fromATurningPlace`,
 * `cross-streets.ts` §`leavesPastATurnaround`).
 *
 * ## Where the second piece of road came from
 *
 * The owner's tablet showed, past the end of the road at a turnaround, bare
 * ground and then a second piece of road as wide as the first and in line
 * with it. It is **the route's own street, mapped on past where the route
 * turns back**, and not the way out drawn past its end: with no street in the
 * corridor nothing is drawn past the end at all (`past-the-finish.ts` draws
 * on only from a route's last point). Measured on `main` at 97663ed41, on
 * `route-fixtures-testing.ts` §`reversalRoute(172)` with a main road along
 * the way out and 600 m on, laid 4 m left to 4 m right of it:
 *
 * | the street's line | what was drawn |
 * |---|---|
 * | 2, 3 or 4 m to the outside of the turn | no junction (the street leaves the route at 0°, a fork), and the street's first piece 9.7 m past the tip of the fold: **7.5 m of bare ground**, then a square-ended road to the fog |
 * | anywhere else | a junction at the tip, its arm at 84° to 144° to a road whose heading swings through half a turn there: a stub across the end of the road with a give-way line |
 *
 * Every route here is arithmetic. None is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import { onSideRoad, type SideRoad } from './cross-streets';
import { groundHeightReader } from './landform';
import { NEARBY_STREET_GROUND_HOLD_METRES } from './nearby-streets';
import { distanceToDrawnRoad } from './road-grid';
import {
  backAndForthRoute,
  crossedBeyondRoute,
  headedReversalRoute,
  northRoute,
  reversalRoute,
} from './route-fixtures-testing';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, ROAD_WIDTH_METRES } from './terrain';
import { routeTurnarounds, type Turnaround } from './turnarounds';
import {
  TURNING_PLACE_FLAT_METRES,
  TURNING_PLACE_LIFT_METRES,
  TURNING_PLACE_RIM_SINK_METRES,
  TURNING_PLACE_RIM_METRES,
  TURNING_PLACE_STREET_FROM_METRES,
  TURNING_PLACE_TRIANGLES,
} from './turning-place';
import {
  corridorOfStreets,
  frameAt,
  pastTheTip,
  roadHeightAt,
  roadSurface,
  sideRoadHeightAt,
  streetPast,
  streetsOf,
  turnedRoute,
  turningPlacesOf,
  type TurnedRoute,
} from './turnaround-testing';

/** The routes every rule here is held on: the owner's turn, its mirror, a slanting one and a far one. */
const ROUTES: readonly (readonly [string, TurnedRoute])[] = [
  ['172° to the right, due north', turnedRoute(reversalRoute(172))],
  ['172° to the left, due north', turnedRoute(reversalRoute(172, 'left'))],
  ['160° to the right', turnedRoute(reversalRoute(160))],
  ['179° to the left', turnedRoute(reversalRoute(179, 'left'))],
  [
    'a slanting heading, 33° east of north',
    turnedRoute(headedReversalRoute({ bearing: 33, out: 800 })),
  ],
  [
    'a slanting heading, the turn inside a step of the grid',
    turnedRoute(headedReversalRoute({ bearing: 213, out: 803, back: 597, hand: 'left' })),
  ],
  [
    '21 km from the origin, on a slanting heading',
    turnedRoute(headedReversalRoute({ bearing: 63, out: 21_003, back: 597 })),
  ],
];

/**
 * Whether the ground past the end of the road is not the level ground a road
 * has beside it in the frame of a rider `from` metres past the turn.
 *
 * ⚠️ **A defect of the ground, found here and not fixed here** (#4805): at a
 * turn of 160° or wider open, the ground the frame draws past the tip of the
 * fold is a bank 0.3 m to 2 m over the road for as long as the rider is
 * coming up to the turn, and drops to the verge's level once they are at it.
 * It buries the last three metres of the road itself, with or without a
 * turning place. Measured on `reversalRoute(160)` and `(151)`; level at 165°
 * and sharper, which is every turn the issue is about. What is read against
 * the ground's height is not read on those frames.
 */
function banked(route: TurnedRoute, from: number): boolean {
  return route.turn.radians < (162 * Math.PI) / 180 && from < 0;
}

/** Where along the ride a frame is read: coming up to the turn, at it, and going away. */
const RIDER_FROM_TURN: readonly number[] = [-30, -10, 0, 10];

function placeOf(frame: ReturnType<typeof sceneFrame>): SideRoad {
  const places = turningPlacesOf(frame);
  expect(places).toHaveLength(1);
  return places[0] as SideRoad;
}

describe('the end of a road at a turnaround is a turning place — #4796', () => {
  describe.each(ROUTES)('%s', (_name, route) => {
    const { turn } = route;

    it('one is drawn, round the tip of the fold, in 120 triangles', () => {
      for (const from of RIDER_FROM_TURN) {
        const place = placeOf(frameAt(route, turn.along + from));
        expect(place.mesh.indices.length / 3).toBe(TURNING_PLACE_TRIANGLES);
        expect(TURNING_PLACE_TRIANGLES).toBe(120);
        const { positions } = place.mesh;
        let furthest = 0;
        for (let at = 0; at < positions.length; at += 3) {
          furthest = Math.max(
            furthest,
            Math.hypot(
              (positions[at] as number) - turn.tipX,
              (positions[at + 2] as number) - turn.tipZ,
            ),
          );
        }
        // Single precision 21 km out is good to 2 mm.
        expect(furthest).toBeGreaterThan(TURNING_PLACE_RIM_METRES - 0.01);
        expect(furthest).toBeLessThan(TURNING_PLACE_RIM_METRES + 0.01);
      }
    });

    it('its level part covers the end of the road, and stands a tyre’s depth over it', () => {
      for (const from of RIDER_FROM_TURN) {
        const frame = frameAt(route, turn.along + from);
        const place = placeOf(frame);
        const { vertices } = frame.corridor;
        // Every corner of the road past the tip of its fold is under the level part.
        let past = 0;
        for (const triangle of roadSurface(frame.corridor)) {
          for (const vertex of triangle) {
            const x = vertices[vertex * 3] as number;
            const z = vertices[vertex * 3 + 2] as number;
            const ahead = (x - turn.tipX) * turn.inX + (z - turn.tipZ) * turn.inZ;
            if (ahead < 0) continue;
            past += 1;
            const out = Math.hypot(x - turn.tipX, z - turn.tipZ);
            expect(out).toBeLessThan(TURNING_PLACE_FLAT_METRES - 0.5);
          }
        }
        expect(past).toBeGreaterThan(0);
        // And over the road wherever the two are both drawn.
        let read = 0;
        for (let ring = 0.5; ring < TURNING_PLACE_FLAT_METRES; ring += 0.75) {
          for (let side = 0; side < 16; side += 1) {
            const angle = (side / 16) * 2 * Math.PI;
            const x = turn.tipX + Math.cos(angle) * ring;
            const z = turn.tipZ + Math.sin(angle) * ring;
            const road = roadHeightAt(frame.corridor, x, z);
            if (Number.isNaN(road)) continue;
            read += 1;
            const over = sideRoadHeightAt([place], x, z) - road;
            expect(over).toBeGreaterThan(TURNING_PLACE_LIFT_METRES / 2);
            expect(over).toBeLessThan(TURNING_PLACE_LIFT_METRES + 0.015);
          }
        }
        expect(read).toBeGreaterThan(20);
      }
    });

    it('no ground shows through its level part: off the road it is over the ground the frame draws, everywhere', () => {
      for (const from of RIDER_FROM_TURN) {
        if (banked(route, from)) continue;
        const frame = frameAt(route, turn.along + from);
        const place = placeOf(frame);
        const ground = groundHeightReader(frame.terrain.mesh);
        let read = 0;
        let least = Number.POSITIVE_INFINITY;
        let where = '';
        const reach = TURNING_PLACE_FLAT_METRES - 0.05;
        for (let dx = -reach; dx <= reach; dx += 0.2) {
          for (let dz = -reach; dz <= reach; dz += 0.2) {
            if (Math.hypot(dx, dz) > reach) continue;
            const x = turn.tipX + dx;
            const z = turn.tipZ + dz;
            // Under the carriageway the road covers it, and that is the join.
            if (!Number.isNaN(roadHeightAt(frame.corridor, x, z))) continue;
            const under = ground(x, z);
            if (Number.isNaN(under)) continue;
            read += 1;
            const over = sideRoadHeightAt([place], x, z) - under;
            if (over < least) {
              least = over;
              const ahead = dx * turn.inX + dz * turn.inZ;
              where = `${ahead.toFixed(1)} m past the tip, ${Math.hypot(dx, dz).toFixed(1)} m from it, the rider ${String(from)} m past`;
            }
          }
        }
        expect(read).toBeGreaterThan(300);
        expect(least, where).toBeGreaterThan(0);
      }
    });

    it('its camber goes into the ground the frame draws, all the way round the end', () => {
      for (const from of RIDER_FROM_TURN) {
        const frame = frameAt(route, turn.along + from);
        const place = placeOf(frame);
        const ground = groundHeightReader(frame.terrain.mesh);
        const { positions } = place.mesh;
        const shares = place.laid?.shares as Float32Array;
        let roundTheEnd = 0;
        for (let vertex = 0; vertex < shares.length; vertex += 1) {
          if (shares[vertex] !== 1) continue;
          const x = positions[vertex * 3] as number;
          const z = positions[vertex * 3 + 2] as number;
          const ahead = (x - turn.tipX) * turn.inX + (z - turn.tipZ) * turn.inZ;
          // Beside the road too, wherever the frame has ground: no rim
          // vertex is over it, so no edge of the apron hangs in the air.
          const beside = ground(x, z);
          if (!Number.isNaN(beside) && !banked(route, from)) {
            expect(beside - (positions[vertex * 3 + 1] as number)).toBeGreaterThan(0.2);
          }
          // Round the end of the road, past where the way back leaves it.
          if (ahead < 2) continue;
          roundTheEnd += 1;
          const under = ground(x, z);
          expect(Number.isFinite(under)).toBe(true);
          // The rim is under the ground, by what it is sunk and no more
          // than the hold a laid vertex may drift by: nothing of the apron
          // hangs over the ground, and none of it is a pit.
          const sunk = under - (positions[vertex * 3 + 1] as number);
          expect(sunk).toBeGreaterThan(
            TURNING_PLACE_RIM_SINK_METRES - NEARBY_STREET_GROUND_HOLD_METRES - 1e-3,
          );
          expect(sunk).toBeLessThan(
            TURNING_PLACE_RIM_SINK_METRES + NEARBY_STREET_GROUND_HOLD_METRES + 1e-3,
          );
          // And there is ground beyond it: the end is not an island.
          const further = (TURNING_PLACE_RIM_METRES + 1) / TURNING_PLACE_RIM_METRES;
          expect(
            Number.isFinite(
              ground(turn.tipX + (x - turn.tipX) * further, turn.tipZ + (z - turn.tipZ) * further),
            ),
          ).toBe(true);
        }
        expect(roundTheEnd).toBeGreaterThanOrEqual(8);
        // And the ground never covers the level part: beside the road it is
        // the verge, which comes up to the road's own height, and past the
        // end it is the verge's whole drop below.
        if (banked(route, from)) continue;
        for (let side = 0; side < 16; side += 1) {
          const angle = (side / 16) * 2 * Math.PI;
          const x = turn.tipX + Math.cos(angle) * (TURNING_PLACE_FLAT_METRES - 0.25);
          const z = turn.tipZ + Math.sin(angle) * (TURNING_PLACE_FLAT_METRES - 0.25);
          const under = ground(x, z);
          if (Number.isNaN(under)) continue;
          const ahead = (x - turn.tipX) * turn.inX + (z - turn.tipZ) * turn.inZ;
          expect(sideRoadHeightAt([place], x, z) - under).toBeGreaterThan(ahead > 1 ? 0.2 : 0.01);
        }
      }
    });

    it('nothing else is drawn past the end where no street goes on', () => {
      for (const corridor of [undefined, corridorOfStreets(route.origin, [])]) {
        for (const from of RIDER_FROM_TURN) {
          const frame = frameAt(
            route,
            turn.along + from,
            corridor === undefined ? {} : { worldCorridor: corridor },
          );
          expect(frame.sideRoads).toHaveLength(1);
          expect(frame.sideRoads[0]?.junction.source).toBe('turning');
        }
      }
    });
  });

  it('follows the road up a climb and down a descent', () => {
    for (const grade of [0.08, -0.06]) {
      const route = turnedRoute(headedReversalRoute({ bearing: 20, out: 800, grade }));
      const { turn } = route;
      for (const from of RIDER_FROM_TURN) {
        const frame = frameAt(route, turn.along + from);
        const place = placeOf(frame);
        let read = 0;
        for (let ring = 0.5; ring < TURNING_PLACE_FLAT_METRES; ring += 0.75) {
          for (let side = 0; side < 16; side += 1) {
            const angle = (side / 16) * 2 * Math.PI;
            const x = turn.tipX + Math.cos(angle) * ring;
            const z = turn.tipZ + Math.sin(angle) * ring;
            const road = roadHeightAt(frame.corridor, x, z);
            if (Number.isNaN(road)) continue;
            read += 1;
            const over = sideRoadHeightAt([place], x, z) - road;
            expect(over).toBeGreaterThan(0.005);
            expect(over).toBeLessThan(0.05);
          }
        }
        expect(read).toBeGreaterThan(20);
      }
    }
  });

  it('is the same object every frame, and is drawn only while its turn is on the road drawn', () => {
    const route = turnedRoute(reversalRoute(172));
    const { turn } = route;
    // With a new origin object each frame, as `GameView.tsx` hands one over.
    const again = { origin: corridorOrigin(route.profile) };
    expect(again.origin).not.toBe(route.origin);
    expect(placeOf(frameAt(route, turn.along - 20))).toBe(
      placeOf(frameAt(route, turn.along + 5, again)),
    );
    // The corridor reaches 400 m ahead and 60 m behind.
    expect(turningPlacesOf(frameAt(route, turn.along - 300))).toHaveLength(1);
    expect(turningPlacesOf(frameAt(route, turn.along - 500))).toHaveLength(0);
    expect(turningPlacesOf(frameAt(route, turn.along + 40))).toHaveLength(1);
    expect(turningPlacesOf(frameAt(route, turn.along + 120))).toHaveLength(0);
  });

  it('on every lap of an out-and-back ridden as laps, at both its ends', () => {
    const profile = headedReversalRoute({ bearing: 20, out: 500, degrees: 180, loop: true });
    const origin = corridorOrigin(profile);
    const lap: number = profile.totalDistance;
    const start = atStartLine(profile);
    const at = (distance: number): ReturnType<typeof sceneFrame> =>
      sceneFrame({
        profile,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      });
    // The far end on the third lap, and the start line coming round to it.
    expect(turningPlacesOf(at(2 * lap + lap / 2 - 10))).toHaveLength(1);
    expect(turningPlacesOf(at(3 * lap - 10))).toHaveLength(1);
    expect(turningPlacesOf(at(2 * lap + lap / 4)).length).toBeLessThanOrEqual(1);
  });

  it('none on a road that does not turn back, and none in an open-world view', () => {
    const straight = northRoute(2_000, () => 30);
    const start = atStartLine(straight);
    const frame = sceneFrame({
      profile: straight,
      origin: corridorOrigin(straight),
      state: { ...start, ride: { ...start.ride, distance: metres(900) } },
    });
    expect(turningPlacesOf(frame)).toHaveLength(0);

    const view = reversalRoute(172);
    anchorScenery(view, { seed: 7, origin: 0 });
    const viewed = turnedRoute(view);
    expect(turningPlacesOf(frameAt(viewed, viewed.turn.along - 10))).toHaveLength(0);
  });

  it('all of it is ground the scenery is kept off, and none of the ground beyond it', () => {
    const { turn } = (ROUTES[0] as (typeof ROUTES)[number])[1];
    const places = turningPlacesOf(frameAt((ROUTES[0] as (typeof ROUTES)[number])[1], turn.along));
    /** A stone's worth of footprint: the point itself. */
    const point = { x: 0.01, front: 0.01, back: -0.01 };
    for (let side = 0; side < 24; side += 1) {
      const angle = (side / 24) * 2 * Math.PI;
      for (const [out, kept] of [
        [0.5, true],
        [TURNING_PLACE_FLAT_METRES, true],
        [TURNING_PLACE_RIM_METRES - 0.1, true],
        // Half a metre more along the road, which the tip's metre of segment is.
        [TURNING_PLACE_RIM_METRES + 0.6, false],
      ] as const) {
        const at = {
          x: turn.tipX + Math.cos(angle) * out,
          z: turn.tipZ + Math.sin(angle) * out,
          rotation: 0,
        };
        expect(onSideRoad(places, at, point, 0), `${String(out)} m out`).toBe(kept);
      }
    }
  });

  it('the scenery keeps off it', () => {
    for (const [, route] of ROUTES.slice(0, 3)) {
      const { turn } = route;
      for (const from of RIDER_FROM_TURN) {
        for (const item of frameAt(route, turn.along + from).scatter) {
          const out = Math.hypot(item.x - turn.tipX, item.z - turn.tipZ);
          expect(out).toBeGreaterThan(TURNING_PLACE_RIM_METRES);
        }
      }
    }
  });
});

describe('the road’s own furniture gives way to the turning place — #4796', () => {
  it.each(ROUTES)('%s: no marker post stands in its tarmac', (_name, route) => {
    const { turn } = route;
    let posts = 0;
    let nearest = Number.POSITIVE_INFINITY;
    for (const from of RIDER_FROM_TURN) {
      for (const post of frameAt(route, turn.along + from).markerPosts ?? []) {
        posts += 1;
        nearest = Math.min(nearest, Math.hypot(post.x - turn.tipX, post.z - turn.tipZ));
      }
    }
    // The road has its posts, and the nearest is off the level part.
    expect(posts).toBeGreaterThan(8);
    expect(nearest).toBeGreaterThan(TURNING_PLACE_FLAT_METRES);
  });
});

describe('a street that goes on past the turn joins the ridden road — #4796', () => {
  /** How far to the right of the tip the street's line is laid, metres: across the whole road. */
  const ACROSS: readonly number[] = [-4, -3, -2, -1, 0, 1, 2, 3, 4];

  describe.each(ROUTES)('%s', (_name, route) => {
    const { turn } = route;

    it.each(['major_road', 'minor_road'] as const)(
      'a %s runs out from under the turning place, with no gap and no junction',
      (kind) => {
        for (const across of ACROSS) {
          const corridor = corridorOfStreets(route.origin, [streetPast(turn, across, kind)]);
          for (const from of [-30, 0]) {
            const frame = frameAt(route, turn.along + from, { worldCorridor: corridor });
            const place = placeOf(frame);
            const streets = streetsOf(frame);
            // No junction is made of it: no stub across the end of the road.
            const junctions = frame.sideRoads.filter(
              (road) =>
                road.junction.source === 'mapped' &&
                Math.abs(road.junction.along - turn.along) < 60,
            );
            expect(junctions).toHaveLength(0);
            // The street's own line, from where it leaves the level part of
            // the turning place to the fog: drawn every half metre of it.
            const leaves = Math.sqrt(TURNING_PLACE_STREET_FROM_METRES ** 2 - across ** 2);
            for (let ahead = leaves + 0.05; ahead <= 60; ahead += 0.5) {
              const here = pastTheTip(turn, ahead, across);
              const street = sideRoadHeightAt(streets, here.x, here.z);
              expect(
                Number.isFinite(street),
                `${String(across)} m across, ${String(ahead)} m on`,
              ).toBe(true);
            }
            // Its square end is UNDER the level part, so nothing of it shows there.
            if (!banked(route, from)) {
              const end = pastTheTip(turn, leaves + 0.05, across);
              const under = sideRoadHeightAt(streets, end.x, end.z);
              const apron = sideRoadHeightAt([place], end.x, end.z);
              expect(
                apron - under,
                `${String(across)} m across, rider ${String(from)}`,
              ).toBeGreaterThan(0.1);
            }
            // It begins where it leaves the level part, and not before:
            // nothing of it is drawn under the turning place for nothing.
            if (leaves > 2) {
              const inside = pastTheTip(turn, leaves - 1.5, across);
              expect(Number.isNaN(sideRoadHeightAt(streets, inside.x, inside.z))).toBe(true);
            }
            // And it is not drawn back along the ridden road from there.
            const back = pastTheTip(turn, -3, across);
            expect(Number.isNaN(sideRoadHeightAt(streets, back.x, back.z))).toBe(true);
          }
        }
      },
    );
  });

  it('a street that meets the road before the turn is a junction as it was', () => {
    const route = turnedRoute(reversalRoute(172));
    const { turn } = route;
    // Square across the way out, 200 m before the end, and 120 m to the left:
    // away from the way back, which is 28 m to the right there.
    const from = pastTheTip(turn, -200, 0);
    const to = pastTheTip(turn, -200, -120);
    const corridor = corridorOfStreets(route.origin, [
      {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([from.x, from.z, to.x, to.z]),
      },
    ]);
    const frame = frameAt(route, turn.along - 230, { worldCorridor: corridor });
    expect(frame.sideRoads.filter((road) => road.junction.source === 'mapped')).toHaveLength(1);
  });

  it('a street that passes the end of the road and runs on beside it is drawn all the way', () => {
    const route = turnedRoute(reversalRoute(172));
    const { turn, profile, origin } = route;
    // From 9 m past the tip, away to the left and back at 60° to the way in:
    // it passes the end of the road 6 m off it, and runs on beside the road.
    const from = pastTheTip(turn, 9, 0);
    const to = pastTheTip(turn, 9 - 150 * Math.cos(Math.PI / 3), -150 * Math.sin(Math.PI / 3));
    const corridor = corridorOfStreets(origin, [
      {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([from.x, from.z, to.x, to.z]),
      },
    ]);
    const frame = frameAt(route, turn.along - 20, { worldCorridor: corridor });
    // No junction of it and so no stub: nothing would cover a hand-over's
    // 23.5 m, so the street is drawn wherever it is clear of the verge.
    expect(frame.sideRoads.filter((road) => road.junction.source === 'mapped')).toHaveLength(0);
    const streets = streetsOf(frame);
    let read = 0;
    for (let along = 0; along <= 100; along += 0.5) {
      const x = from.x + ((to.x - from.x) * along) / 150;
      const z = from.z + ((to.z - from.z) * along) / 150;
      const off = distanceToDrawnRoad(profile, origin, x, z, 200);
      if (off < 9) continue;
      read += 1;
      expect(
        Number.isFinite(sideRoadHeightAt(streets, x, z)),
        `${String(off)} m off the road`,
      ).toBe(true);
    }
    expect(read).toBeGreaterThan(150);
  });

  it('a street across the end of the road, past the turn, is no junction either', () => {
    const route = turnedRoute(reversalRoute(172));
    const { turn } = route;
    // Square across, 6 m past the tip: a metre past the route's own turning point.
    const left = pastTheTip(turn, 6, -150);
    const right = pastTheTip(turn, 6, 150);
    const corridor = corridorOfStreets(route.origin, [
      {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([left.x, left.z, right.x, right.z]),
      },
    ]);
    const frame = frameAt(route, turn.along - 20, { worldCorridor: corridor });
    expect(frame.sideRoads.filter((road) => road.junction.source === 'mapped')).toHaveLength(0);
    const streets = streetsOf(frame);
    // Drawn right across, with no hole where it passes the end of the road.
    for (let across = -60; across <= 60; across += 0.5) {
      const here = pastTheTip(turn, 6, across);
      expect(Number.isFinite(sideRoadHeightAt(streets, here.x, here.z))).toBe(true);
    }
  });
});

describe('a route that rides on past its own turnaround — #4796', () => {
  /** A ride back and forth on one road, and its turnaround number `at`. */
  const riddenPast = (marks: readonly number[], bearing: number, at = 0): TurnedRoute => {
    const profile = backAndForthRoute(marks, bearing);
    const origin = corridorOrigin(profile);
    return { profile, origin, turn: routeTurnarounds(profile, origin)[at] as Turnaround };
  };

  /** The most any of `roads` stands over the middle and the edges of the carriageway either side of the tip. */
  const overTheRoad = (roads: readonly SideRoad[], turn: Turnaround): number => {
    let most = Number.NEGATIVE_INFINITY;
    for (let ahead = -30; ahead <= 30; ahead += 0.5) {
      for (const across of [-3, 0, 3]) {
        const here = pastTheTip(turn, ahead, across);
        const y = sideRoadHeightAt(roads, here.x, here.z);
        if (!Number.isNaN(y)) most = Math.max(most, y);
      }
    }
    return most;
  };

  it.each([
    ['back 300 m, then on', [1000, 700, 1500], 0],
    ['back 300 m, then on, on a slanting heading', [1000, 700, 1500], 33],
    ['a second repeat 30 m longer', [1000, 600, 1030, 600], 0],
    ['a recording that steps back 20 m', [500, 480, 1500], 0],
    ['a recording that steps back 30 m', [500, 470, 1500], 213],
  ] as const)('%s: no mapped street is drawn on the ridden road', (_name, marks, bearing) => {
    const route = riddenPast(marks, bearing);
    const { turn, profile } = route;
    const total: number = profile.totalDistance;
    for (const [across, from] of [
      [-2, 198],
      [0, 198],
      [2, 200],
      [4, 200],
    ] as const) {
      // Its stations are every 4 m from its start, and a run of them under 8 m
      // is not drawn: from 198 m back the patch was drawn, from 200 m not.
      const street = streetPast(turn, across, 'major_road', from);
      const corridor = corridorOfStreets(route.origin, [street]);
      // Coming up to it, at it, and on every later pass of it.
      for (let distance = turn.along - 50; distance < total; distance += 45) {
        const frame = frameAt(route, distance, { worldCorridor: corridor });
        expect(
          overTheRoad(streetsOf(frame), turn),
          `${String(across)} m across, the rider at ${distance.toFixed(0)} m`,
        ).toBe(Number.NEGATIVE_INFINITY);
      }
    }
  });

  it('a side street just past an earlier turning point keeps its junction', () => {
    const route = riddenPast([1000, 700, 1500], 0);
    const { turn, profile, origin } = route;
    // 1002 m up the road, 7 m past the tip; and the control, clear of the turn.
    for (const ahead of [7, 65]) {
      const from = pastTheTip(turn, ahead, 0);
      const to = pastTheTip(turn, ahead, -120);
      const corridor = corridorOfStreets(origin, [
        {
          kind: 'minor_road',
          kindDetail: 'residential',
          grade: 'ground',
          line: Float32Array.from([from.x, from.z, to.x, to.z]),
        },
      ]);
      // Riding through: 1000 m out, 300 m back, and 250 m of the way on.
      const frame = frameAt({ profile, origin, turn }, 1_550, { worldCorridor: corridor });
      expect(
        frame.sideRoads.filter((road) => road.junction.source === 'mapped'),
        `${String(ahead)} m past the tip`,
      ).toHaveLength(1);
    }
  });

  it('no apron lies across a road the frame draws on through', () => {
    // A step back: the road on is drawn from before the turn until the rider
    // is past it, and the 60 m behind them is all that is left.
    for (const at of [0, 1]) {
      const route = riddenPast([500, 480, 1500], 0, at);
      for (const from of [-300, -30, 0, 20]) {
        expect(turningPlacesOf(frameAt(route, route.turn.along + from))).toHaveLength(0);
      }
    }
    // Riding on through a turn made 600 m of riding ago.
    const route = riddenPast([1000, 700, 1500], 0);
    expect(turningPlacesOf(frameAt(route, 1_590))).toHaveLength(0);
  });

  it('while the frame draws the road stopping there, it ends in one', () => {
    // The way on through 1000 m is 600 m of riding further, out of the frame.
    const route = riddenPast([1000, 700, 1500], 0);
    const { turn } = route;
    for (const from of RIDER_FROM_TURN) {
      const frame = frameAt(route, turn.along + from);
      const [place] = turningPlacesOf(frame).filter(
        (road) => road.junction.along === turn.along,
      ) as [SideRoad];
      const past = pastTheTip(turn, 6, 0);
      expect(Number.isNaN(roadHeightAt(frame.corridor, past.x, past.z))).toBe(true);
      const ground = groundHeightReader(frame.terrain.mesh);
      const level = pastTheTip(turn, TURNING_PLACE_FLAT_METRES - 0.25, 0);
      expect(sideRoadHeightAt([place], level.x, level.z)).toBeGreaterThan(ground(level.x, level.z));
    }
  });

  it.each([12, 14])(
    'where the route later crosses %i m past the end, the street stops short of the road across',
    (beyond) => {
      const profile = crossedBeyondRoute(beyond);
      const origin = corridorOrigin(profile);
      const turn = routeTurnarounds(profile, origin)[0] as Turnaround;
      const corridor = corridorOfStreets(origin, [streetPast(turn, 0)]);
      const frame = frameAt({ profile, origin, turn }, turn.along - 10, {
        worldCorridor: corridor,
      });
      // The end is an end, with its turning place.
      expect(turningPlacesOf(frame)).toHaveLength(1);
      const streets = streetsOf(frame);
      for (let ahead = 0; ahead <= 40; ahead += 0.25) {
        const here = pastTheTip(turn, ahead, 0);
        if (distanceToDrawnRoad(profile, origin, here.x, here.z, 50) > ROAD_WIDTH_METRES / 2) {
          continue;
        }
        if (ahead < TURNING_PLACE_STREET_FROM_METRES) continue;
        expect(
          Number.isNaN(sideRoadHeightAt(streets, here.x, here.z)),
          `${String(ahead)} m past the tip`,
        ).toBe(true);
      }
    },
  );

  it('a street off the road that later crosses 9 m past the end is a junction with that road', () => {
    const profile = crossedBeyondRoute(9);
    const origin = corridorOrigin(profile);
    const turn = routeTurnarounds(profile, origin)[0] as Turnaround;
    // Off it 7 m to the side of the end, and away back at 35° to the road that
    // ends: its last point on the route is 11 m from the tip.
    const from = pastTheTip(turn, 9, 7);
    const to = pastTheTip(turn, -60, 56);
    const corridor = corridorOfStreets(origin, [
      {
        kind: 'minor_road',
        kindDetail: 'residential',
        grade: 'ground',
        line: Float32Array.from([from.x, from.z, to.x, to.z]),
      },
    ]);
    // 100 m short of the crossing: 700 m, 200 m west, 205 m north, 200 m east.
    const frame = frameAt({ profile, origin, turn }, 1_205, { worldCorridor: corridor });
    expect(frame.sideRoads.filter((road) => road.junction.source === 'mapped')).toHaveLength(1);
  });
});
