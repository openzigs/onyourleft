// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pass change before a one-point turnaround, ridden frame by frame — #3061.
 *
 * Coming up to a turning point the frame changes which pass of the road it
 * draws when the camera's target rounds the turn, 25 m before it (#1996,
 * `terrain.ts` §`retracedRows`). On `route-fixtures-testing.ts`
 * §`reversalRoute` — a 172° turn at one recorded point, the shape of the
 * owner's turnaround — the return lies up to half the road to one side there.
 * Measured before #3061, on the frames `scene.ts` §`sceneFrame` hands the
 * renderer: the road under the rider moved sideways by 1.7 m (to the right)
 * and 1.3 m (to the left) in the frame of the change, and for the last 24 m
 * the drawn rider was up to 4.6 m and 5.2 m from the drawn road's centreline,
 * past its 3.5 m edge. `terrain.ts` §`towardTheRidersPass` and §`tipBetween`
 * are the change.
 *
 * ⚠️ **The rides read each frame's road and riders from `sceneFrame`'s own
 * calls** (`chase-camera-testing.ts` §`riddenFrame`) — #3161: with the
 * scenery and the ground built on each of 400 frames as well, the bot's cases
 * ran past a test's 5 s under coverage on CI. A sample of the frames is held
 * to `sceneFrame` itself (§`expectSceneFrameAgrees`).
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  elevationAt,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { expectSceneFrameAgrees, riddenFrame, type RiddenFrame } from './chase-camera-testing';
import { TERRAIN_COLUMN_OFFSETS } from './landform';
import {
  FIXTURE_LATITUDE,
  REVERSAL_AT_METRES,
  outAndBackRoute,
  reversalRoute,
  turnThenCornerRoute,
} from './route-fixtures-testing';
import { sceneFrame, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import {
  ROAD_COLUMNS,
  ROAD_WIDTH_METRES,
  corridorOrigin,
  drawnRoadPosition,
  roadCorridor,
  type CorridorPoint,
} from './terrain';

const METRES_PER_DEGREE_LATITUDE = 111_320;

/** One piece of the drawn road's centreline, in plan. */
interface Piece {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
}

/**
 * The drawn road's centreline, read off the vertices and indices the renderer
 * is handed: the middle of each row's two outer columns, for every piece of
 * the carriageway (`terrain.ts` §`roadIndices`' middle lane) that is not
 * folded to nothing.
 */
function drawnCentreline(frame: RiddenFrame): Piece[] {
  const { corridor } = frame;
  const segments = corridor.centre.length - 1;
  const { vertices, indices } = corridor;
  const middle = (row: number): { readonly x: number; readonly z: number } => {
    const left = row * ROAD_COLUMNS * 3;
    const right = (row * ROAD_COLUMNS + ROAD_COLUMNS - 1) * 3;
    return {
      x: ((vertices[left] as number) + (vertices[right] as number)) / 2,
      z: ((vertices[left + 2] as number) + (vertices[right + 2] as number)) / 2,
    };
  };
  const pieces: Piece[] = [];
  for (let segment = 0; segment < segments; segment += 1) {
    const at = (segments + segment) * 6;
    const quad = indices.subarray(at, at + 6);
    if (quad.every((index) => index === quad[0])) continue;
    const a = middle(segment);
    const b = middle(segment + 1);
    pieces.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
  }
  return pieces;
}

/** How far a point is from the nearest piece of a centreline, metres. */
function distanceTo(pieces: readonly Piece[], x: number, z: number): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const piece of pieces) {
    const dx = piece.bx - piece.ax;
    const dz = piece.bz - piece.az;
    const span = dx * dx + dz * dz;
    const t =
      span > 0 ? Math.min(1, Math.max(0, ((x - piece.ax) * dx + (z - piece.az) * dz) / span)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - piece.ax - dx * t, z - piece.az - dz * t));
  }
  return nearest;
}

/** What riding round the turn did, frame by frame. */
interface Ridden {
  /** The furthest the drawn rider was from the drawn road's centreline, metres. */
  readonly furthestOff: number;
  /**
   * The most the drawn road moved under the drawn rider between two frames:
   * how much nearer or further the rider was from this frame's centreline
   * than, at the same place, from the last frame's, metres.
   */
  readonly mostMoved: number;
  /** How many frames drew the way back at the point beside the rider's turn, as a control. */
  readonly changed: number;
}

/** The drawn rider's place, from the frame. */
function riderOf(frame: RiddenFrame): { readonly x: number; readonly z: number } {
  return frame.markers[0] as { readonly x: number; readonly z: number };
}

/**
 * Where the rebuilt road and riders are held to `sceneFrame`'s, metres from
 * the turning point: the first frame at or past each. A `sceneFrame` on every
 * 15th frame cost these cases more than the ride did.
 */
const CHECKED_AT_METRES: readonly number[] = [-30, -24, -15, -6, -3, -1, 1, 3, 6];

/**
 * Rides the last `window` metres up to the turn and 10 m on round it at
 * 30 km/h, 60 frames a second, as `GameView` hands `sceneFrame` its odometer.
 */
function rideRoundTheTurn(profile: RouteProfile, window: number): Ridden {
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const step = 30 / 3.6 / 60;
  let last: readonly Piece[] | undefined;
  let furthestOff = 0;
  let mostMoved = 0;
  let changed = 0;
  let checked = 0;
  for (let along = REVERSAL_AT_METRES - window; along < REVERSAL_AT_METRES + 10; along += step) {
    const input: SceneInput = {
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    };
    const frame = riddenFrame(input);
    if (along - REVERSAL_AT_METRES >= (CHECKED_AT_METRES[checked] ?? Number.POSITIVE_INFINITY)) {
      expectSceneFrameAgrees(input, frame);
      checked += 1;
    }
    const rider = riderOf(frame);
    const road = drawnCentreline(frame);
    const off = distanceTo(road, rider.x, rider.z);
    furthestOff = Math.max(furthestOff, off);
    if (last !== undefined) {
      mostMoved = Math.max(mostMoved, Math.abs(off - distanceTo(last, rider.x, rider.z)));
    }
    last = road;
    // The way back's point 20 m past the turn is drawn: the frame has changed pass.
    const { centre, retraced } = frame.corridor;
    const back = centre.findIndex((point: CorridorPoint) => point.along > REVERSAL_AT_METRES + 20);
    if (back >= 0 && retraced[back] === 0) changed += 1;
  }
  // Non-vacuity: every check inside the window was made.
  expect(checked).toBe(CHECKED_AT_METRES.filter((at) => at >= -window).length);
  return { furthestOff, mostMoved, changed };
}

/**
 * The most the drawn road may move under the rider from one frame to the
 * next, metres: **0.2**. Measured at the change on these frames, 0.12 m; it
 * was 1.7 m and 1.3 m.
 */
const MOST_MOVED_METRES = 0.2;

describe('the pass change before a one-point turnaround — #3061', () => {
  it.each([
    ['to the right, as the owner’s', 'right'],
    ['to the left', 'left'],
  ] as const)(
    'keeps the drawn rider on the drawn road, and the road still under them, turning 172° %s',
    (_name, hand) => {
      const ridden = rideRoundTheTurn(reversalRoute(172, hand), 30);
      expect(ridden.furthestOff).toBeLessThan(ROAD_WIDTH_METRES / 2);
      expect(ridden.mostMoved).toBeLessThan(MOST_MOVED_METRES);
      // Non-vacuity: the frame changes pass in this window, and draws the
      // way back for the last 25 m of it.
      expect(ridden.changed).toBeGreaterThan(150);
    },
  );

  it.each([
    ['to the right, as the owner’s', 'right'],
    ['to the left', 'left'],
  ] as const)(
    'draws a bot already on the way back on the moved road, turning 172° %s',
    (_name, hand) => {
      // #3073's review: the road is moved for the rider coming up to the
      // turn, and a bot already round it is drawn on the way back's drawn
      // line, which is where that pass is recorded. It must be moved with it.
      const profile = reversalRoute(172, hand);
      const origin = corridorOrigin(profile);
      const start = atStartLine(profile);
      let furthestOff = 0;
      let frames = 0;
      for (let before = 1; before <= 24; before += 1) {
        for (let past = 3; past <= 20; past += 1) {
          const input: SceneInput = {
            profile,
            origin,
            state: {
              ...start,
              ride: { ...start.ride, distance: metres(REVERSAL_AT_METRES - before) },
            },
            botDistance: REVERSAL_AT_METRES + past,
          };
          const frame = riddenFrame(input);
          // Held to `sceneFrame` on a 4 × 3 sample of the 24 × 18 frames.
          if (before % 6 === 1 && past % 6 === 3) expectSceneFrameAgrees(input, frame);
          const bot = frame.markers.find((marker) => marker.kind === 'bot');
          if (bot === undefined) continue;
          frames += 1;
          furthestOff = Math.max(furthestOff, distanceTo(drawnCentreline(frame), bot.x, bot.z));
        }
      }
      expect(frames).toBe(24 * 18);
      expect(furthestOff).toBeLessThan(ROAD_WIDTH_METRES / 2);
    },
  );

  it('lays the ground beside the road where it is moved, to the bit', () => {
    // ⚠️ The ground is built on the corridor's points and the road's own
    // normals (`landform.ts` §`terrainCorridor`), which since #4594 are the
    // route's before the move (`terrain.ts` §`corridorNormals`). Laid across
    // normals other than the road's, the road's edge stood off the ground's
    // first column where the far pass bends back to its own place.
    const profile = reversalRoute(172, 'right');
    const origin = corridorOrigin(profile);
    const at = REVERSAL_AT_METRES - 15;
    const frame = sceneFrame({
      profile,
      origin,
      state: {
        ...atStartLine(profile),
        ride: { ...atStartLine(profile).ride, distance: metres(at) },
      },
    });
    const { corridor } = frame;
    const ground = frame.terrain.mesh;
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    // Non-vacuity: points the move took off their own place.
    let moved = 0;
    for (let row = 0; row < corridor.centre.length; row += 1) {
      const point = corridor.centre[row] as CorridorPoint;
      // The way back's drawn points clear of the turn, whose own rows the
      // ground turns round its end (`landform.ts` §`retracedRoles`).
      if (corridor.retraced[row] === 1 || !(point.along > REVERSAL_AT_METRES + 6)) continue;
      // Its own place is 0.14 m off the way out for every metre from the turn;
      // moved, it lies on the way out.
      if (Math.abs(point.x) < 0.1 * (point.along - REVERSAL_AT_METRES)) moved += 1;
      for (const [side, column] of [
        [0, 0],
        [1, ROAD_COLUMNS - 1],
      ] as const) {
        const road = (row * ROAD_COLUMNS + column) * 3;
        const edge = (row * columns * 2 + side * columns) * 3;
        expect(ground.vertices[edge], `row ${String(row)}`).toBe(corridor.vertices[road]);
        expect(ground.vertices[edge + 2], `row ${String(row)}`).toBe(corridor.vertices[road + 2]);
      }
    }
    expect(moved).toBeGreaterThan(5);
  });
});

/** How far ahead of the camera the drawn road is asked about, metres — #4605. */
const LINE_AHEAD_METRES = 60;

/**
 * The furthest any drawn piece's end within {@link LINE_AHEAD_METRES} ahead
 * lies from the road drawn half a metre of riding earlier, over a ride from
 * `from` to `to` metres of the turn, and how many ends were asked about.
 */
function lineMoved(
  profile: RouteProfile,
  from: number,
  to: number,
): { readonly most: number; readonly asked: number } {
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const turn = profile.totalDistance / 2;
  let last: readonly Piece[] | undefined;
  let most = 0;
  let asked = 0;
  for (let along = from; along <= to; along += 0.5) {
    const frame = riddenFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(turn + along) } },
    });
    const line = drawnCentreline(frame);
    const rider = riderOf(frame);
    const { headingX, headingZ } = frame.camera;
    for (const piece of last === undefined ? [] : line) {
      const ahead = (piece.ax - rider.x) * headingX + (piece.az - rider.z) * headingZ;
      if (ahead < 0 || ahead > LINE_AHEAD_METRES) continue;
      asked += 1;
      most = Math.max(most, distanceTo(last as readonly Piece[], piece.ax, piece.az));
    }
    last = line;
  }
  return { most, asked };
}

/** 600 m north, back at one point for 30 m, and north again 9 m to the east. */
function narrowThenWide(): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(30),
    });
  };
  for (let north = 0; north <= 600; north += 5) push(0, north);
  for (let back = 5; back <= 30; back += 5) push(0.02 * back, 600 - back);
  for (let on = 0; on <= 600; on += 5) push(9.6, 570 + on);
  return routeProfile(points, { loop: false });
}

describe('the far pass of a way back to one side stands still — #4605', () => {
  // `main` moved them 1.6, 1.2, 1.8, 1.2 and 1.6 m. The frame changes which
  // pass it draws 25 m before the turn, so that frame is between the two rides.
  it.each([9.5, 10, 10.5, 11, 11.5])(
    'moves no road within 60 m ahead by 0.6 m, the way back %s m over',
    (offset) => {
      const profile = outAndBackRoute({ offset });
      const before = lineMoved(profile, -200, -27);
      const after = lineMoved(profile, -23, 3);
      expect(before.asked).toBeGreaterThan(5_000);
      expect(after.asked).toBeGreaterThan(500);
      expect(before.most).toBeLessThan(0.6);
      expect(after.most).toBeLessThan(0.6);
    },
  );

  it('places its points from the near turn, where a wide one is 35 m past it', () => {
    // The two are one turn to the corridor (`terrain.ts` §`SAME_TURN_METRES`),
    // and the near one is it: a point is on its tip, the furthest the road
    // goes north there, in every frame.
    const profile = narrowThenWide();
    const origin = corridorOrigin(profile);
    let tip = 0;
    let furthest = Number.NEGATIVE_INFINITY;
    for (let along = 590; along <= 610; along += 0.005) {
      const north = drawnRoadPosition(profile, origin, along).z;
      if (north > furthest) [furthest, tip] = [north, along];
    }
    for (let rider = 480; rider <= 650; rider += 1.3) {
      const { centre } = roadCorridor(profile, origin, rider);
      const off = Math.min(...centre.map(({ along }) => Math.abs(along - tip)));
      expect(off, `rider at ${String(rider)} m`).toBeLessThan(0.05);
    }
  });

  it('places its points at a turn of exactly 150° as at one a tenth of a degree under', () => {
    // Two straight legs there are 30° apart, the limit within which the
    // corridor looks for a wide turn, and rounding finds one in some frames and
    // none in the next. Its legs do not run along each other, so it is left out
    // of them all (`terrain.ts` §`steadiedAtTurns`).
    const ride = (degrees: number, along: number): number[] => {
      const profile = reversalRoute(degrees, 'right');
      const turn = profile.totalDistance / 2;
      const { centre } = roadCorridor(profile, corridorOrigin(profile), turn + along);
      return centre.map((point) => point.along - turn);
    };
    for (let along = -160; along <= -30; along += 1.3) {
      const under = ride(149.9, along);
      const points = ride(150, along);
      expect(points).toHaveLength(under.length);
      const apart = Math.max(...points.map((at, row) => Math.abs(at - (under[row] as number))));
      expect(apart, `rider at ${String(along)} m`).toBeLessThan(0.05);
    }
  });

  it.each([
    ['160°, and 60° back 35 m after it', turnThenCornerRoute(160, -60, 35), 0],
    ['160°, and straight on after it', turnThenCornerRoute(160, 0, REVERSAL_AT_METRES), 100],
  ])('says it is near a turn only where the legs run along: %s', (_name, profile, frames) => {
    // The corridor's two passes meet at both turns, and both have their points
    // placed from the tip. Past the second corner the first road does not run
    // back beside the way out, and the ground is not to be told that it does.
    const origin = corridorOrigin(profile);
    let near = 0;
    for (let along = -150; along < 50; along += 2) {
      const { steadied } = roadCorridor(profile, origin, REVERSAL_AT_METRES + along);
      if (steadied === true) near += 1;
    }
    expect(near).toBe(frames);
  });

  it.each([
    ['a way back 10 m over', outAndBackRoute({ offset: 10 })],
    ['a 172° turn', reversalRoute(172, 'right')],
  ])('moves no height the trainer rides: %s', (_name, profile) => {
    // The trainer reads the route and not the corridor. Held here: the route
    // is not written to, every drawn point has the route's own height where
    // it says it is, and the points keep their order and their ends.
    const untouched = structuredClone(profile);
    const origin = corridorOrigin(profile);
    const start = atStartLine(profile);
    const turn = profile.totalDistance / 2;
    for (let along = -200; along <= 40; along += 8) {
      const odometer = turn + along;
      const { centre } = riddenFrame({
        profile,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
      }).corridor;
      let last = Number.NEGATIVE_INFINITY;
      for (const point of centre) {
        const height: number = elevationAt(profile, point.distance);
        expect(Math.abs(point.y - (height - origin.elevation))).toBeLessThan(0.005);
        expect(point.along).toBeGreaterThan(last);
        last = point.along;
      }
      expect(centre[0]?.along).toBeCloseTo(odometer - 60, 6);
      // The far end, to the 10 m the points there are apart.
      expect(Math.abs((centre.at(-1)?.along ?? 0) - odometer - 400)).toBeLessThan(10);
    }
    expect(profile).toEqual(untouched);
  });
});
