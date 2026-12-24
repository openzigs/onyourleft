// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `footprint-fixtures-testing.ts` §`neighbourhoodFixture`'s road ran due north
 * and no other way, which is the cheapest road there is for anything that
 * keeps a box square to the axes: #4709's profile of it gave a third of what
 * the ground reading's row scan cost at 20° and a fifth of what it cost at
 * 45°. Since #4749 the town's road can be turned, and made to end where the
 * town still stands. This holds that the turned town is the same town, and
 * that the town asked for nothing is the one every other test rides.
 */

import { describe, expect, it } from 'vitest';

import {
  neighbourhoodFixture,
  NEIGHBOURHOOD_ROAD_METRES,
  NEIGHBOURHOOD_TO,
} from './footprint-fixtures-testing';
import { FIXTURE_LATITUDE, headedRoute, northRoute } from './route-fixtures-testing';
import { drawnRoadPosition } from './terrain';

/** Every point of the town's map, as local `x` and `z` pairs, feature by feature. */
function mapPoints(town: ReturnType<typeof neighbourhoodFixture>): number[][] {
  const { corridor } = town;
  return [
    ...corridor.streets.map((street) => [...street.line]),
    ...corridor.buildings.flatMap((building) => building.rings.map((ring) => [...ring])),
    ...corridor.landUse.flatMap((land) => land.rings.map((ring) => [...ring])),
  ];
}

/**
 * A local point as metres along a straight road from the origin that runs
 * `heading` degrees east of north, and metres to the road's right. Local `x`
 * is west (`terrain.ts` §`localGroundPosition`).
 */
function besideOf(heading: number, x: number, z: number): readonly [number, number] {
  const turn = (heading * Math.PI) / 180;
  return [-x * Math.sin(turn) + z * Math.cos(turn), -x * Math.cos(turn) - z * Math.sin(turn)];
}

describe('a straight road at a heading — #4749', () => {
  it('is the road north to the last bit at heading 0', () => {
    const north = northRoute(3_000, (along) => 10 + along / 100, { latitude: 44 });
    const headed = headedRoute(3_000, (along) => 10 + along / 100, 0, { latitude: 44 });
    expect(headed.positions).toEqual(north.positions);
    expect(headed.elevations).toEqual(north.elevations);
    expect(headed.totalDistance).toBe(north.totalDistance);
    // And at the fixtures' own latitude, which is what none is given means.
    expect(headedRoute(500, () => 0, 0).positions).toEqual(northRoute(500, () => 0).positions);
  });

  it.each([20, 45, 110, -30])('runs %d° east of north, at its length', (heading) => {
    const profile = headedRoute(2_000, () => 10, heading);
    const origin = {
      latitude: FIXTURE_LATITUDE,
      longitude: -0.12,
      elevation: 10,
    };
    for (const along of [0, 500, 1_990]) {
      const here = drawnRoadPosition(profile, origin, along);
      const ahead = drawnRoadPosition(profile, origin, along + 10);
      // Local `x` is west, so east of north is `x` falling.
      const ran = (Math.atan2(-(ahead.x - here.x), ahead.z - here.z) * 180) / Math.PI;
      expect(ran).toBeCloseTo(heading, 1);
    }
    // To a fifth of a hundredth: a route's distances are a sphere's, and the fixture's earth is flat.
    expect(Math.abs(profile.totalDistance - 2_000)).toBeLessThan(4);
    expect(profile.totalDistance / northRoute(2_000, () => 10).totalDistance).toBeCloseTo(1, 3);
  });
});

describe('a straight road at a heading, at another latitude — #4749', () => {
  it('runs the way it is asked to: a degree of longitude is shorter further north', () => {
    const profile = headedRoute(2_000, () => 10, 45, { latitude: 20 });
    const origin = { latitude: 20, longitude: -0.12, elevation: 10 };
    const here = drawnRoadPosition(profile, origin, 500);
    const ahead = drawnRoadPosition(profile, origin, 510);
    expect((Math.atan2(-(ahead.x - here.x), ahead.z - here.z) * 180) / Math.PI).toBeCloseTo(45, 1);
  });
});

describe('the made-up street grid on a road at a heading — #4749', () => {
  it('is the town it was when asked for nothing: its road due north, 3 km, and its covered box', () => {
    const town = neighbourhoodFixture();
    expect(town.profile.positions).toEqual(northRoute(3_000, () => 10).positions);
    expect(town.profile.totalDistance).toBe(northRoute(3_000, () => 10).totalDistance);
    expect(NEIGHBOURHOOD_ROAD_METRES).toBe(3_000);
    // The box it was covered by before it could be turned, to the number.
    const [box] = town.corridor.coveredBoxes;
    expect(town.corridor.coveredBoxes).toHaveLength(1);
    expect({ ...box }).toEqual({ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 });
    // And a town at another latitude is still one, as the page asks for it.
    expect(neighbourhoodFixture(44).origin.latitude).toBe(44);
    expect(neighbourhoodFixture(44).corridor.streets.length).toBe(town.corridor.streets.length);
  });

  it.each([20, 45, 90, -60])('turned %d°, is the same town beside its road', (heading) => {
    const north = mapPoints(neighbourhoodFixture());
    const turned = mapPoints(neighbourhoodFixture(undefined, { heading }));
    // Non-vacuity: streets, houses and land.
    expect(north.length).toBeGreaterThan(300);
    expect(turned.length).toBe(north.length);
    let furthest = 0;
    let moved = 0;
    for (let feature = 0; feature < north.length; feature += 1) {
      const [was, is] = [north[feature] as number[], turned[feature] as number[]];
      expect(is.length).toBe(was.length);
      for (let at = 0; at < was.length; at += 2) {
        const [x, z] = [was[at] as number, was[at + 1] as number];
        const [alongWas, rightWas] = besideOf(0, x, z);
        const [along, right] = besideOf(heading, is[at] as number, is[at + 1] as number);
        furthest = Math.max(furthest, Math.hypot(along - alongWas, right - rightWas));
        moved = Math.max(moved, Math.hypot((is[at] as number) - x, (is[at + 1] as number) - z));
      }
    }
    // As far along its road and as far to its right, to a quarter of a metre:
    // a route's distances are a sphere's and the fixture's earth is flat, so a
    // road that runs east is 0.17 m out in two kilometres.
    expect(furthest).toBeLessThan(0.25);
    // And it did turn: its far end is hundreds of metres from where it was.
    expect(moved).toBeGreaterThan(500);
  });

  it.each([0, 20, 45, 90, 180, -60])(
    'turned %d°, is inside the box it says is covered',
    (heading) => {
      const town = neighbourhoodFixture(undefined, { heading });
      const [box] = town.corridor.coveredBoxes;
      if (box === undefined) throw new Error('the town has no covered box');
      let points = 0;
      let outside = 0;
      for (const feature of mapPoints(town)) {
        for (let at = 0; at < feature.length; at += 2) {
          const [x, z] = [feature[at] as number, feature[at + 1] as number];
          points += 1;
          // With 300 m to spare, which is past where a frame's ground reaches.
          if (!(
            x - 300 >= box.minX &&
            x + 300 <= box.maxX &&
            z - 300 >= box.minZ &&
            z + 300 <= box.maxZ
          )) {
            outside += 1;
          }
        }
      }
      expect(points).toBeGreaterThan(1_000);
      expect(outside).toBe(0);
      // No larger than the road's own box and a kilometre and a half about it.
      expect(box.maxX - box.minX).toBeLessThanOrEqual(3_000 + 3_000);
      expect(box.maxZ - box.minZ).toBeLessThanOrEqual(3_000 + 3_000);
    },
  );

  it('ends where it is asked to, with the town still standing 100 m short of its end', () => {
    const town = neighbourhoodFixture(undefined, { heading: 20, length: NEIGHBOURHOOD_TO + 100 });
    expect(Math.abs(town.profile.totalDistance - (NEIGHBOURHOOD_TO + 100))).toBeLessThan(4);
    expect(mapPoints(town).length).toBe(mapPoints(neighbourhoodFixture()).length);
    const [box] = town.corridor.coveredBoxes;
    const whole = neighbourhoodFixture(undefined, { heading: 20 }).corridor.coveredBoxes[0];
    // A shorter road's box is a smaller one.
    expect((box?.maxZ ?? 0) - (box?.minZ ?? 0)).toBeLessThan(
      (whole?.maxZ ?? 0) - (whole?.minZ ?? 0) - 500,
    );
  });
});
