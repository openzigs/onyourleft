// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How high the road is drawn round a sharp corner on a climb — #4986:
 * `terrain.ts` §`drawnElevationAt`. `road-uncovered.test.ts` holds what it is
 * for, that no leg lies over another; here is what it may not do: move with the
 * rider, step, reach a road that needs none of it, or reach the grade.
 *
 * Every road is arithmetic, and no real place.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  elevationAt,
  geographicPosition,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import { terrainCorridor, VERGE_METRES } from './landform';
import {
  FIXTURE_LATITUDE,
  hairpinRoute,
  plannerCornerRoute,
  reversalRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import {
  corridorOrigin,
  drawnElevationAt,
  LEGS_CLEAR_METRES,
  ROAD_WIDTH_METRES,
  roadCorridor,
} from './terrain';

/** Where `plannerCornerRoute`'s corner is, metres along it. */
const CORNER = 1_500;

/** A road through `corners`, metres east and north, a point every 5 m, `height` metres up at each distance along it. */
function planned(
  corners: readonly (readonly [number, number])[],
  height: (along: number) => number,
  loop = false,
): RouteProfile {
  const metresPerDegree = 111_320;
  const wide = metresPerDegree * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  let along = 0;
  corners.slice(1).forEach(([east, north], leg) => {
    const [fromEast, fromNorth] = corners[leg] as readonly [number, number];
    const length = Math.hypot(east - fromEast, north - fromNorth);
    for (let at = 0; at < length; at += 5) {
      const share = at / length;
      points.push({
        position: geographicPosition(
          degreesLatitude(
            FIXTURE_LATITUDE + (fromNorth + (north - fromNorth) * share) / metresPerDegree,
          ),
          degreesLongitude(-0.12 + (fromEast + (east - fromEast) * share) / wide),
        ),
        elevation: altitudeMetres(height(along + at)),
      });
    }
    along += length;
  });
  return routeProfile(points, { loop });
}

/** The most the drawn road is off the route's own height, over the whole of it. */
function mostMoved(profile: RouteProfile): number {
  let most = 0;
  for (let along = 0; along <= profile.totalDistance; along += 1) {
    most = Math.max(most, Math.abs(drawnElevationAt(profile, along) - elevationAt(profile, along)));
  }
  return most;
}

describe('the two legs of a sharp corner on a climb are drawn level — #4986', () => {
  it.each([
    ['climbing', 0.1],
    ['falling', -0.1],
  ] as const)('with each other while they are not clear, %s', (_way, grade) => {
    const profile = plannerCornerRoute(147, 'left', grade);
    for (let past = 0.5; past <= 13; past += 0.5) {
      const [before, after] = [CORNER - past, CORNER + past].map((at) =>
        drawnElevationAt(profile, at),
      ) as [number, number];
      expect(Math.abs(after - before), `${String(past)} m`).toBeLessThan(0.02);
      // The route's own are apart by the climb between them.
      const own = elevationAt(profile, CORNER + past) - elevationAt(profile, CORNER - past);
      expect(own, `${String(past)} m`).toBeCloseTo(grade * 2 * past, 1);
    }
  });

  it('and go back to the route’s own heights, with no step and no kink', () => {
    const profile = plannerCornerRoute(147, 'left', 0.1);
    for (const past of [-60, 60, -400, 400]) {
      expect(drawnElevationAt(profile, CORNER + past)).toBe(elevationAt(profile, CORNER + past));
    }
    const steps: number[] = [];
    for (let past = -60; past < 60; past += 0.5) {
      const rise =
        drawnElevationAt(profile, CORNER + past + 0.5) - drawnElevationAt(profile, CORNER + past);
      steps.push(rise / 0.5);
    }
    // Never downhill on a climb, and at 10 % nowhere steeper than 22 %.
    expect(Math.min(...steps)).toBeGreaterThan(-0.01);
    expect(Math.max(...steps)).toBeLessThan(0.22);
    // Non-vacuity: the levelling is what made it steeper than the route.
    expect(Math.max(...steps)).toBeGreaterThan(0.15);
  });

  // The sharpest whose legs are drawn level all the way until they are clear.
  it.each([157, 164])('and all the way until they are clear, on a turn of %i°', (degrees) => {
    const profile = plannerCornerRoute(degrees, 'left', 0.1);
    const clear = LEGS_CLEAR_METRES / 2 / Math.sin(((180 - degrees) * Math.PI) / 360);
    expect(clear).toBeGreaterThan(20);
    let steepest = 0;
    for (let past = 0.5; past <= 80; past += 0.5) {
      const [before, after] = [CORNER - past, CORNER + past].map((at) =>
        drawnElevationAt(profile, at),
      ) as [number, number];
      if (past < clear) expect(after - before, `${String(past)} m`).toBeCloseTo(0, 1);
      steepest = Math.max(steepest, (after - drawnElevationAt(profile, CORNER + past - 0.5)) / 0.5);
    }
    expect(steepest).toBeLessThan(0.27);
    // Back at the route's own before a junction's choice is made, 100 m out.
    expect(drawnElevationAt(profile, CORNER + 75)).toBe(elevationAt(profile, CORNER + 75));
  });

  it('and every frame draws a place at one height, wherever the rider is', () => {
    const profile = plannerCornerRoute(147, 'left', 0.1);
    const origin = corridorOrigin(profile);
    let read = 0;
    for (let rider = CORNER - 90; rider <= CORNER + 20; rider += 7.3) {
      for (const point of roadCorridor(profile, origin, rider).centre) {
        const height = drawnElevationAt(profile, point.distance) - origin.elevation;
        expect(point.y, `${point.along.toFixed(1)} m`).toBeCloseTo(height, 9);
        read += 1;
      }
    }
    expect(read).toBeGreaterThan(1_000);
  });

  it('and the later leg a hair under the other where they cross, with no step at the tip', () => {
    for (const grade of [0, 0.1]) {
      const profile = plannerCornerRoute(157, 'left', grade);
      for (let past = 2; past <= 19; past += 1) {
        const [before, after] = [CORNER - past, CORNER + past].map((at) =>
          drawnElevationAt(profile, at),
        ) as [number, number];
        expect(before - after, `${String(past)} m`).toBeGreaterThan(0.003);
        expect(before - after, `${String(past)} m`).toBeLessThan(0.007);
      }
      const [up, down] = [CORNER - 0.01, CORNER + 0.01].map((at) => drawnElevationAt(profile, at));
      expect(Math.abs((up as number) - (down as number))).toBeLessThan(0.002);
    }
  });

  it('and round the start of a lap', () => {
    // A lap of 1 007 m that starts 4 m past its corner of 150°, on a climb of
    // 5 % that goes on through the start.
    const [east, north] = [400 * Math.sin(Math.PI / 6), 400 * Math.cos(Math.PI / 6)];
    const past = 4;
    const round = 800 + Math.hypot(east, 400 - north);
    const profile = planned(
      [
        [0, past],
        [0, 400],
        [east, north],
        [0, 0],
        [0, past],
      ],
      (along) => 50 + 8 * Math.sin((2 * Math.PI * along) / round),
      true,
    );
    const tip = profile.totalDistance - past;
    for (const from of [2, 6, 10]) {
      const [before, after] = [tip - from, tip + from];
      const apart = drawnElevationAt(profile, after) - drawnElevationAt(profile, before);
      expect(Math.abs(apart), `${String(from)} m`).toBeLessThan(0.05);
      const own = elevationAt(profile, after) - elevationAt(profile, before);
      expect(own, `${String(from)} m`).toBeGreaterThan(0.07 * from);
    }
  });
});

describe('and every other road is drawn at the route’s own height — #4986', () => {
  it.each([
    // Its later leg a hair under the other, so that neither flickers through.
    ['a sharp corner on the level', () => plannerCornerRoute(147), 0.005],
    ['a sharp corner on a crest', () => plannerCornerRoute(147, 'left', 0.06, -0.06), 0.03],
    ['a right angle', () => plannerCornerRoute(90, 'left', 0.1), 0],
    ['a climbing hairpin of 10 m', () => hairpinRoute(10), 0],
    ['level bends', () => windingRoute(1_500, 60, 160), 0],
    ['a road out and back', () => reversalRoute(176), 0],
    // Two legs run side by side, and are never clear: `retracedRows` hides one.
    [
      'a climb out and back',
      () =>
        planned(
          [
            [0, 0],
            [0, 600],
            [5, 552],
            [5, 0],
          ],
          (along) => 0.06 * along,
        ),
      0,
    ],
    // 40 m between them, 10 of it past what each needs level: in less than 10 m each way the road would be a step.
    [
      'two corners with no road between them',
      () =>
        planned(
          [
            [0, 0],
            [0, 400],
            [20, 365.4],
            [20, 780],
          ],
          (along) => 0.1 * along,
        ),
      0,
    ],
  ] as const)('%s', (_name, road, most) => {
    expect(mostMoved(road())).toBeLessThanOrEqual(most);
  });

  it('and this reader sees a road that is moved', () => {
    expect(mostMoved(plannerCornerRoute(147, 'left', 0.1))).toBeGreaterThan(1);
  });
});

describe('what stands beside the drawn road stands at its height — #4986', () => {
  it('its ground among them: the road’s edge is on the road round the corner', () => {
    const profile = plannerCornerRoute(147, 'left', 0.1);
    const origin = corridorOrigin(profile);
    const corridor = roadCorridor(profile, origin, CORNER - 40);
    const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
    const perRow = mesh.vertices.length / 3 / mesh.rows;
    corridor.centre.forEach(({ y }, row) => {
      expect(mesh.vertices[row * perRow * 3 + 1]).toBeCloseTo(y, 3);
    });
  });

  // Derived, not a list of who was moved over: whoever reads the route's own
  // height is named here with what for, and anyone new is red until they are.
  it('and only what is no height of the drawn road reads the route’s own', () => {
    const allowed = new Map([
      ['terrain.ts', 'is what draws the road'],
      ['GameView.tsx', 'the altitude the light is for'],
      ['hud/look-ahead.ts', 'the climb ahead, in figures'],
      ['scatter.ts', 'the tree line'],
      ['settlements.ts', 'the tree line'],
      ['waterways.ts', 'the climb a road has made, for its valleys'],
    ]);
    const root = import.meta.dirname;
    const readers = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/u.test(file) && !/\btest|testing/u.test(file))
      .filter((file) => /\belevationAt\(/u.test(codeOf(readFileSync(join(root, file), 'utf8'))));
    expect(readers.sort()).toStrictEqual([...allowed.keys()].sort());
    // Of those with both, the count is held: one more is a new reader.
    const count = (file: string): number =>
      codeOf(readFileSync(join(root, file), 'utf8')).match(/\belevationAt\(/gu)?.length ?? 0;
    expect(count('waterways.ts')).toBe(1);
    expect(count('scatter.ts')).toBe(1);
  });
});

/** `source` without its comments, which name the function in prose. */
function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '');
}

it('and two legs are clear only with the verge between them — #4986', () => {
  expect(LEGS_CLEAR_METRES).toBeGreaterThan(ROAD_WIDTH_METRES + VERGE_METRES);
});
