// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4357: what stands beside the road, measured against the ground the frame
 * DRAWS (`landform.ts` §`groundHeightsUnder`) where the route passes close
 * twice — #4349's tight hairpins, `switchbacks()` (20 m hairpins, 150 m
 * legs, 6 %) and `hairpinRoute(20)` (4 %), and #4350's doubled-back 11 %
 * descent. Each thing here was read beside the nearest stretch of the whole
 * route (`road-grid.ts` §`nearestOnDrawnRoad`), which on these fixtures can
 * be another pass the frame does not draw.
 *
 * Every town here is arithmetic: residential land everywhere, a mapped house
 * either side every 25 m, a pool either side every 20 m. No OpenStreetMap
 * data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature } from '@onyourleft/map-features';

import { buildingBeside, rectangleBeside, ringBeside } from './footprint-fixtures-testing';
import { footprintPlans, mappedTown } from './footprint-buildings';
import { landClassMask, type LandClassMask } from './land-class';
import { groundHeightReader } from './landform';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import {
  POOL_STAND_MAX_METRES,
  POOL_WATER_CLEAR_METRES,
  POOL_WATER_LIFT_METRES,
  poolProbes,
  poolsInView,
} from './mapped-pools';
import { switchbacks } from './road-signs-fixtures-testing';
import { doubledBackDescentRoute, hairpinRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, type CorridorOrigin } from './terrain';
import { POOL_WATER_SHORE } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

interface Fixture {
  readonly name: string;
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly land: LandClassMask;
  readonly buildings: MappedBuildings;
  readonly town: ReturnType<typeof mappedTown>;
  readonly seed: number;
  /** How far apart the frames are ridden, metres. */
  readonly step: number;
}

function fixtureOf(name: string, profile: RouteProfile, step: number): Fixture {
  const origin = corridorOrigin(profile);
  const total = profile.totalDistance;
  const landUse: LandUseFeature[] = [
    {
      layer: 'landuse',
      kind: 'residential',
      rings: [Float32Array.of(-3_000, -3_000, 3_000, -3_000, 3_000, 3_000, -3_000, 3_000)],
    },
  ];
  for (let along = 15; along < total - 15; along += 20) {
    for (const side of [1, -1]) {
      landUse.push({
        layer: 'water',
        kind: 'swimming_pool',
        rings: [ringBeside(profile, origin, rectangleBeside(along, side * 22, 6, 3))],
      });
    }
  }
  const houses: BuildingFeature[] = [];
  for (let along = 30; along < total - 30; along += 25) {
    for (const side of [1, -1]) {
      houses.push(buildingBeside(profile, origin, [rectangleBeside(along, side * 14, 9, 8)], 7));
    }
  }
  const corridor: WorldCorridor = {
    routeId: `close-passes-${name}`,
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 }],
    landUse,
    buildings: houses,
    paths: [],
    streets: [],
  };
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, profile, origin);
  return {
    name,
    profile,
    origin,
    corridor,
    land,
    buildings: mappedBuildingsOf(plans),
    town: mappedTown(corridor, plans),
    seed: scatterSeed(profile),
    step,
  };
}

const FIXTURES: readonly Fixture[] = [
  fixtureOf('switchbacks()', switchbacks(), 40),
  fixtureOf('hairpinRoute(20)', hairpinRoute(20), 40),
  fixtureOf('the doubled-back descent', doubledBackDescentRoute(), 100),
];

function frameOf(fixture: Fixture, at: number): ReturnType<typeof sceneFrame> {
  const start = atStartLine(fixture.profile);
  return sceneFrame({
    profile: fixture.profile,
    origin: fixture.origin,
    state: { ...start, ride: { ...start.ride, distance: metres(at) } },
    worldCorridor: fixture.corridor,
    landClass: fixture.land,
    mappedBuildings: fixture.buildings,
    mappedTown: fixture.town,
  });
}

/** Every frame of `fixture`, a step apart. */
function* framesOf(fixture: Fixture): Generator<ReturnType<typeof sceneFrame>> {
  for (let at = 20; at < fixture.profile.totalDistance - 20; at += fixture.step) {
    yield frameOf(fixture, at);
  }
}

describe('the mapped pools on the drawn ground where the route passes close twice — #4357', () => {
  for (const fixture of FIXTURES) {
    it(`lays every pool’s water its lift over the highest drawn ground under its footprint, on ${fixture.name}`, () => {
      let pools = 0;
      for (const frame of framesOf(fixture)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        const drawn = poolsInView(
          // A corridor of its own each frame, so every pool here is laid by
          // this frame and none is kept from the frame 40 m before.
          { ...fixture.corridor },
          fixture.profile,
          fixture.origin,
          fixture.seed,
          fixture.land,
          frame.camera.x,
          frame.camera.z,
          frame.terrain.mesh,
        );
        for (const pool of drawn) {
          const probes = poolProbes(pool.ring, pool.outer);
          let high = Number.NEGATIVE_INFINITY;
          let low = Number.POSITIVE_INFINITY;
          for (let at = 0; at < probes.length; at += 2) {
            const under = ground(probes[at] as number, probes[at + 1] as number);
            // None is drawn with any point of it off the drawn ground.
            expect(Number.isNaN(under)).toBe(false);
            high = Math.max(high, under);
            low = Math.min(low, under);
          }
          expect(pool.water - high).toBeCloseTo(POOL_WATER_LIFT_METRES, 4);
          expect(pool.foot).toBeLessThan(low);
          // And none a tower: its coping no more than a storey over the lowest.
          expect(pool.edge - low).toBeLessThanOrEqual(POOL_STAND_MAX_METRES + 1e-4);
          // Its skirt stands at the coping's OUTER edge, so that is where it
          // must reach the ground: the corners, and the middle of each side.
          // Read under the outline's points alone, 22 m off it on switchbacks().
          const points = pool.outer.length / 2;
          for (let point = 0; point < points; point += 1) {
            const next = (point + 1) % points;
            const x = pool.outer[point * 2] as number;
            const z = pool.outer[point * 2 + 1] as number;
            expect(pool.foot).toBeLessThan(ground(x, z));
            const middle = ground(
              (x + (pool.outer[next * 2] as number)) / 2,
              (z + (pool.outer[next * 2 + 1] as number)) / 2,
            );
            expect(pool.foot).toBeLessThan(middle);
            expect(pool.edge).toBeGreaterThan(middle);
          }
          pools += 1;
        }
      }
      expect(pools).toBeGreaterThan(300);
    });

    it(`buries no pool’s water under the drawn ground in the frame the renderer draws, on ${fixture.name}`, () => {
      // Read back from the frame's own water mesh, the pools' water marked.
      // Before #4357: 33 m under on hairpinRoute(20), 25.8 m on switchbacks(),
      // 285 m on the doubled-back descent.
      let points = 0;
      for (const frame of framesOf(fixture)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        const { shore, vertices } = frame.water.surface;
        for (let at = 0; at < shore.length; at += 1) {
          if (shore[at] !== POOL_WATER_SHORE) continue;
          const under = ground(vertices[at * 3] as number, vertices[at * 3 + 2] as number);
          if (Number.isNaN(under)) continue;
          // Kept or laid again, never under the ground and never in it.
          expect((vertices[at * 3 + 1] as number) - under).toBeGreaterThanOrEqual(
            POOL_WATER_CLEAR_METRES - 1e-4,
          );
          points += 1;
        }
      }
      expect(points).toBeGreaterThan(1_000);
    });
  }

  it('hands the same surface again while the drawn ground under the pool holds', () => {
    const fixture = FIXTURES[1] as Fixture;
    const frame = frameOf(fixture, 300);
    const ask = () =>
      poolsInView(
        fixture.corridor,
        fixture.profile,
        fixture.origin,
        fixture.seed,
        fixture.land,
        frame.camera.x,
        frame.camera.z,
        frame.terrain.mesh,
      );
    const first = ask();
    expect(first.length).toBeGreaterThan(5);
    const again = ask();
    again.forEach((pool, at) => expect(pool).toBe(first[at]));
  });

  it('draws no pool where no ground is drawn under it', () => {
    const fixture = FIXTURES[1] as Fixture;
    const frame = frameOf(fixture, 300);
    // A ground of one row draws nothing under any point.
    const bare = { ...frame.terrain.mesh, rows: 1 };
    const drawn = poolsInView(
      fixture.corridor,
      fixture.profile,
      fixture.origin,
      fixture.seed,
      fixture.land,
      frame.camera.x,
      frame.camera.z,
      bare,
    );
    expect(drawn).toEqual([]);
    // CONTROL: with no ground handed, the pools near the nearest stretch, as before.
    const old = poolsInView(
      fixture.corridor,
      fixture.profile,
      fixture.origin,
      fixture.seed,
      fixture.land,
      frame.camera.x,
      frame.camera.z,
    );
    expect(old.length).toBeGreaterThan(5);
  });
});

describe('measured, not changed — #4357', () => {
  for (const fixture of FIXTURES) {
    it(`stands every town and garden tree on the drawn ground, on ${fixture.name}`, () => {
      // The frame stands its whole scatter on the ground it draws last
      // (`scene.ts`, `standingOnGround`), so the nearest stretch a tree was
      // planted beside never reaches its height. Measured: 0.00 m on all three.
      let trees = 0;
      for (const frame of framesOf(fixture)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        for (const item of frame.scatter) {
          if (item.setting !== 'garden' && item.setting !== 'street') continue;
          expect(item.y).toBeCloseTo(ground(item.x, item.z), 3);
          trees += 1;
        }
      }
      expect(trees).toBeGreaterThan(200);
    });

    it(`lays no village door path, which needs a road under 3 %, on ${fixture.name}`, () => {
      // A door path is a procedural village's (`streets.ts` §`doorPathOf`),
      // and a village stands only where the road is under
      // `scatter.ts` §`SETTLEMENT_GRADE_PERCENT`: these fixtures climb 6 %,
      // 4 % and 11 %, so none has a door path to measure.
      for (const frame of framesOf(fixture)) {
        for (const street of frame.streets ?? []) expect(street.doorPaths).toEqual([]);
      }
    });
  }
});
