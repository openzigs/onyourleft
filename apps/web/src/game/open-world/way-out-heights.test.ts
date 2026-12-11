// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3139: a way out built before its height tile arrives draws the terrain's
 * heights once the tile arrives.
 *
 * `OpenWorldRoad.waysOut` builds each way out once, through
 * `RollingRoute.taking`, and holds it while it is handed on. `follow` refills
 * the ridden route when the heights version changes (#2899), and a way out
 * held from before kept the level heights it was built with: a step at the
 * junction between the ridden road, on the terrain, and the way out, level.
 *
 * Read the way the scene reads it: `GameView` hands the scene
 * `road.waysOut(rider)` (`scene.ts` §`SceneInput.waysOut`), and the scene
 * draws each way's `profile`. The ground is a formula on a synthetic
 * crossroads, in metres from an arbitrary origin; no street is a real one.
 */

import {
  altitudeMetres,
  RollingRoute,
  type GeographicPosition,
  type RollingEdge,
  type RouteProfile,
} from '@onyourleft/domain';
import { graphOf, placeAt } from '@onyourleft/domain/rolling-testing';
import { describe, expect, it } from 'vitest';

import { sceneryAnchor } from '../scenery-anchor';
import { OpenWorldRoad, type OpenWorldWayOut } from './road';

/** How far south of the junction the ride starts. */
const APPROACH_METRES = 1_500;
/** Where the rider is: 150 m short of the junction, its ways out in reach. */
const RIDER = APPROACH_METRES - 150;

const METRES_PER_DEGREE_LATITUDE = 111_194.9;

/** Where `position` is, in metres east and north of the synthetic origin. */
function metresOf(position: GeographicPosition): { readonly east: number; readonly north: number } {
  const origin = placeAt(0, 0);
  return {
    north:
      ((position.latitude as number) - (origin.latitude as number)) * METRES_PER_DEGREE_LATITUDE,
    east:
      ((position.longitude as number) - (origin.longitude as number)) *
      METRES_PER_DEGREE_LATITUDE *
      Math.cos(((origin.latitude as number) * Math.PI) / 180),
  };
}

/** The ground: a plane rising east and north, so a level way out stands off it. */
function groundAt(position: GeographicPosition): number {
  const { east, north } = metresOf(position);
  return 120 + 0.03 * east + 0.02 * north;
}

/** A street from `from` to `to` (east, north), its own heights all 0. */
function edge(
  id: string,
  from: string,
  to: string,
  a: [number, number],
  b: [number, number],
): RollingEdge {
  return {
    id,
    from,
    to,
    points: [a, b].map(([east, north]) => ({
      position: placeAt(east, north),
      elevation: altitudeMetres(0),
    })),
    roadClass: 1,
  };
}

/**
 * Two crossroads, 100 m apart, the second at the origin, ridden north into:
 * four ways out, more than a frame places at once. No height tile has
 * arrived; `arrive(reach)` delivers the ground within `reach` metres east or
 * west of the ridden street, all of it by default.
 */
function ride(): { road: OpenWorldRoad; arrive: (reach?: number) => void } {
  let arrived = -1;
  let version = 0;
  const start = edge('s', 'start', 'k', [0, -APPROACH_METRES], [0, -100]);
  const route = new RollingRoute(
    graphOf([
      start,
      edge('m', 'k', 'j', [0, -100], [0, 0]),
      edge('ke', 'k', 'k-east', [0, -100], [800, -100]),
      edge('kw', 'k', 'k-west', [0, -100], [-800, -100]),
      edge('n', 'j', 'north', [0, 0], [0, 800]),
      edge('e', 'j', 'east', [0, 0], [800, 0]),
      edge('w', 'j', 'west', [0, 0], [-800, 0]),
    ]),
    start,
    {
      heights: (position) =>
        Math.abs(metresOf(position).east) <= arrived ? groundAt(position) : undefined,
    },
  );
  const road = new OpenWorldRoad(route, { heightsVersion: () => version });
  return {
    road,
    arrive: (reach = Number.POSITIVE_INFINITY) => {
      arrived = reach;
      version += 1;
    },
  };
}

/** The height `profile` draws at distance `at` on it. */
function heightAt(profile: RouteProfile, at: number): number {
  return profile.elevations[Math.round(at / (profile.resolution as number))] as number;
}

/** How far the way's samples from its junction to 300 m past it stand off the ground. */
function offTheGround(profile: RouteProfile, fromMetres: number): number {
  const resolution = profile.resolution as number;
  let most = 0;
  for (let at = fromMetres; at <= fromMetres + 300; at += resolution) {
    const index = Math.round(at / resolution);
    const position = profile.positions[index];
    if (position === undefined) break;
    most = Math.max(most, Math.abs((profile.elevations[index] as number) - groundAt(position)));
  }
  return most;
}

describe('a way out built before its height tile arrives — #3139', () => {
  it('draws the terrain’s heights once the tile arrives, with no step at the junction', () => {
    const { road, arrive } = ride();
    road.follow(RIDER);
    const before = road.waysOut(RIDER);
    // Control: the east and west ways of both junctions are held, and stand level, off the ground.
    expect(before.length).toBe(4);
    for (const way of before) expect(offTheGround(way.profile, way.fromMetres)).toBeGreaterThan(5);

    arrive();
    road.follow(RIDER);
    const after = road.waysOut(RIDER);
    expect(after.length).toBe(4);
    const view = road.view;
    const roadAt = (junction: number): number => heightAt(view.profile, junction - view.origin);
    // Control: the ridden road was refilled: it stands on the ground at the junction.
    expect(roadAt(APPROACH_METRES)).toBeCloseTo(groundAt(placeAt(0, 0)), 0);
    for (const way of after) {
      expect(offTheGround(way.profile, way.fromMetres)).toBeLessThan(0.5);
      // Its junction, on the road: where the way's distance zero is, on the view's.
      const junction = way.fromMetres + (sceneryAnchor(way.profile)?.origin ?? Number.NaN);
      const step = heightAt(way.profile, way.fromMetres) - roadAt(junction);
      expect(Math.abs(step)).toBeLessThan(0.5);
    }
    // A new profile, so a reader keyed on it builds the way again.
    for (const [index, way] of after.entries())
      expect(way.profile).not.toBe(before[index]?.profile);
  });

  it('the scene draws every way as it was until it places the refilled one', () => {
    const { road, arrive } = ride();
    road.follow(RIDER);
    const placing = road.streetScans.ways;
    const before = road.waysOut(RIDER);
    // The ride's first frame places every way.
    expect(placing.placing(before, RIDER)).toBe(before);
    arrive();
    road.follow(RIDER);
    const after = road.waysOut(RIDER);
    let frames = 0;
    for (;;) {
      const shown = placing.placing(after, RIDER);
      // No way is taken away while it waits: each is its refilled self or as it was.
      expect(shown.length).toBe(after.length);
      for (const [index, way] of shown.entries()) {
        const refilled = after[index] as OpenWorldWayOut;
        expect([refilled, before[index]]).toContain(way);
      }
      frames += 1;
      if (placing.waiting === 0) {
        expect(shown).toBe(after);
        break;
      }
      expect(frames).toBeLessThan(after.length);
    }
    // Control: there was a wait, so a way was drawn as it was for a frame.
    expect(frames).toBeGreaterThan(1);
  });

  it('refills the road turned off at, behind the rider, as it refills the ways ahead', () => {
    const { road, arrive } = ride();
    road.follow(APPROACH_METRES - 400);
    const turnAt = road.route.nextJunctionAfter(APPROACH_METRES - 400)?.distance ?? Number.NaN;
    // Control: the first crossroads, 100 m short of the second.
    expect(Math.abs(turnAt - (APPROACH_METRES - 100))).toBeLessThan(10);
    expect(road.route.choose(turnAt, 'ke', turnAt - 300)).toBe('swapped');
    // Ridden past it as `GameView`'s frames ride it: follow, then the scene's reads.
    const rider = turnAt + 40;
    for (let at = turnAt - 300; at <= rider; at += 10) {
      road.follow(at);
      road.turnedOff(at);
    }
    const before = road.turnedOff(rider);
    // Control: the junction turned off at is behind the rider, its road on north level.
    expect(before.map((each) => each.junction)).toStrictEqual([turnAt]);
    const was = before[0]?.way;
    if (was === undefined) throw new Error('no road turned off');
    expect(offTheGround(was.profile, was.fromMetres)).toBeGreaterThan(5);
    arrive();
    road.follow(rider);
    const after = road.turnedOff(rider);
    expect(after.map((each) => each.junction)).toStrictEqual([turnAt]);
    const now = after[0]?.way;
    if (now === undefined) throw new Error('no road turned off');
    expect(offTheGround(now.profile, now.fromMetres)).toBeLessThan(0.5);
  });

  it('refills the ways when their tile arrives after the road’s, the road’s view unchanged', () => {
    const { road, arrive } = ride();
    // The ground under the ridden street, and the ways' first 20 m.
    arrive(20);
    road.follow(RIDER);
    const view = road.view.profile;
    const before = road.waysOut(RIDER);
    expect(before.length).toBe(4);
    for (const way of before) expect(offTheGround(way.profile, way.fromMetres)).toBeGreaterThan(5);
    arrive();
    road.follow(RIDER);
    // Control: the road had every height it needed, so its view is the one it was.
    expect(road.view.profile).toBe(view);
    const after = road.waysOut(RIDER);
    expect(after.length).toBe(4);
    for (const way of after) expect(offTheGround(way.profile, way.fromMetres)).toBeLessThan(0.5);
  });
});
