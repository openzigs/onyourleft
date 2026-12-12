// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The open sea on the horizon — #4065: where the map's open water runs on past
 * the ground's last column, the world drew the sea to 420 m and then the
 * horizon ring's hills, 30 to 150 m high, standing on it. The minimap draws
 * open sea to its edge there.
 *
 * Every fixture is arithmetic beside a straight test road: no OpenStreetMap
 * data, no tile, and nothing here is a real place. Each case is read back
 * through what a ride draws: `sceneFrame` handed the ride's mask, as
 * `GameView` hands it, and its horizon handed to `three-renderer.ts`
 * §`HorizonRing`, as the renderer does each frame.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import { cameraRig } from './camera';
import { landBeside } from './footprint-fixtures-testing';
import { landClassMask, NO_LAND_CLASS, type LandClassMask } from './land-class';
import {
  HORIZON_RADIUS_METRES,
  HORIZON_SEGMENTS,
  horizonRelief,
  horizonTop,
  type HorizonRelief,
} from './landform';
import { skylineCrestFloor } from './realistic-light';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame } from './terrain';
import { HorizonRing } from './three-renderer';
import { LAKE_BELOW_ROAD_METRES } from './waterways';
import type { WorldCorridor } from './world-data/corridor';
import { worldStyle } from './world';

/** A level road 3 km north, 10 m up. */
const LEVEL = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(LEVEL);
/** Where the rider is: the middle of the road, clear of both ends. */
const RIDER = 1_500;

/** The whole of the test's world, read: one box well past the ring every way. */
const EVERYWHERE = { minX: -3_000, maxX: 3_000, minZ: -2_000, maxZ: 5_000 };

function maskOf(
  landUse: readonly LandUseFeature[],
  box: WorldCorridor['coveredBoxes'][number] = EVERYWHERE,
): LandClassMask {
  return landClassMask({
    routeId: 'open-sea-horizon',
    origin: ORIGIN,
    covered: (x, z) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ,
    coveredBoxes: [box],
    landUse,
    buildings: [],
    paths: [],
    streets: [],
  });
}

/** The map's open sea on the road's right, from 60 m out to 2 km, the length of the road. */
function sea(kind: 'ocean' | 'wetland' = 'ocean'): LandUseFeature {
  return landBeside(
    LEVEL,
    ORIGIN,
    kind === 'ocean' ? 'water' : 'landuse',
    kind,
    10,
    2_990,
    60,
    2_000,
  );
}

function frameAt(profile: RouteProfile, odometer: number, land: LandClassMask) {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    landClass: land,
  });
}

/**
 * Each segment's direction from the camera across the road: +1 straight out
 * to the road's right (the sea's side), −1 to its left. Worked out here from
 * the road's own normal and the ring's bearing, `angle = segment / 48 · 2π`
 * with `x = cos`, `z = sin`.
 */
function across(segment: number): number {
  const frame = drawnRoadFrame(LEVEL, ORIGIN, RIDER);
  if (frame === undefined) throw new Error('the test road has no direction there');
  const angle = (segment / HORIZON_SEGMENTS) * Math.PI * 2;
  return Math.cos(angle) * frame.normalX + Math.sin(angle) * frame.normalZ;
}

/** The segments that look well out over the sea, and well over the land. */
const SEAWARD = Array.from({ length: HORIZON_SEGMENTS }, (_, at) => at).filter(
  (at) => across(at) > 0.5,
);
const LANDWARD = Array.from({ length: HORIZON_SEGMENTS }, (_, at) => at).filter(
  (at) => across(at) < -0.5,
);

/** The ring as the renderer builds it: each segment's top height and ridge colour. */
function drawn(
  relief: HorizonRelief,
  camera: ReturnType<typeof frameAt>['camera'],
  floor = Number.NEGATIVE_INFINITY,
): { readonly top: (segment: number) => number; readonly ridge: (segment: number) => number[] } {
  const ring = new HorizonRing();
  ring.update(relief, worldStyle(LEVEL), camera, HORIZON, floor);
  const positions = ring.mesh.geometry.getAttribute('position');
  const colours = ring.mesh.geometry.getAttribute('color');
  return {
    top: (segment) => positions.getY(segment * 3 + 2),
    ridge: (segment) => {
      const at = segment * 3 + 2;
      return [colours.getX(at), colours.getY(at), colours.getZ(at)];
    },
  };
}

/** A horizon colour handed to the ring, as `three-renderer.ts` hands the fog's. */
const HORIZON = { r: 0.21, g: 0.23, b: 0.27 } as const;

describe('#4065 the map’s open sea on the horizon', () => {
  it('has segments both ways to judge', () => {
    expect(SEAWARD.length).toBeGreaterThanOrEqual(14);
    expect(LANDWARD.length).toBeGreaterThanOrEqual(14);
  });

  it('draws the ring at the sea’s level where the map’s open water runs on past the ground', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea()]));
    const relief = frame.terrain.horizon;
    const ring = drawn(relief, frame.camera);
    // The sea lies under the road, as the water drawn beside it does.
    expect(relief.seaLevel).toBeCloseTo(10 - ORIGIN.elevation - LAKE_BELOW_ROAD_METRES, 3);
    for (const segment of SEAWARD) {
      expect(relief.sea[segment], `segment ${String(segment)}`).toBe(1);
      expect(ring.top(segment), `segment ${String(segment)}`).toBeCloseTo(relief.seaLevel, 3);
      // No hill: the hill it was is 30 m or more over the route.
      expect(ring.top(segment)).toBeLessThan((relief.tops[segment] as number) - 25);
    }
  });

  it('keeps the hills over the land, where they were', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea()]));
    const relief = frame.terrain.horizon;
    const ring = drawn(relief, frame.camera);
    for (const segment of LANDWARD) {
      expect(relief.sea[segment], `segment ${String(segment)}`).toBe(0);
      expect(ring.top(segment)).toBeCloseTo(relief.tops[segment] as number, 3);
    }
  });

  it('colours the sea’s ridge the horizon’s colour, and a hill’s the haze', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea()]));
    const ring = drawn(frame.terrain.horizon, frame.camera);
    const horizon = [HORIZON.r, HORIZON.g, HORIZON.b];
    for (const segment of SEAWARD) {
      ring.ridge(segment).forEach((channel, index) => {
        expect(channel).toBeCloseTo(horizon[index] as number, 5);
      });
    }
    for (const segment of LANDWARD) {
      expect(ring.ridge(segment)).not.toEqual(horizon);
    }
  });

  it('colours the realistic sea’s ridge the fog’s colour in its own direction — #622', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea()]));
    const table = Array.from({ length: 16 }, (_, bin) => {
      const light = 0.5 + 0.4 * Math.cos(((bin + 0.5) / 16 - 0.5) * 2 * Math.PI);
      return [light, light * 0.9, 0.3] as const;
    });
    const ring = new HorizonRing();
    ring.update(
      frame.terrain.horizon,
      worldStyle(LEVEL),
      frame.camera,
      HORIZON,
      Number.NEGATIVE_INFINITY,
      0.8,
      { table, share: 0.5, turn: 0 },
    );
    for (const segment of SEAWARD) {
      ring.ridgeAt(segment).forEach((channel, index) => {
        expect(channel).toBeCloseTo(ring.footAt(segment)[index] as number, 5);
      });
    }
    for (const segment of LANDWARD) {
      expect(ring.ridgeAt(segment)).not.toEqual(ring.footAt(segment));
    }
  });

  it('holds the sea at the realistic world’s crest floor, and lifts the hills as before', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea()]));
    const relief = frame.terrain.horizon;
    const floor = skylineCrestFloor(cameraRig(frame.camera).eye.y, HORIZON_RADIUS_METRES);
    const ring = drawn(relief, frame.camera, floor);
    const dry = drawn(
      horizonRelief(LEVEL, ORIGIN, scatterSeed(LEVEL), NO_LAND_CLASS, frame.camera),
      frame.camera,
      floor,
    );
    for (const segment of SEAWARD) {
      // Never under the photograph's own skyline (#544), and no higher.
      expect(ring.top(segment)).toBeCloseTo(floor, 3);
      expect(ring.top(segment)).toBeLessThan(dry.top(segment) - 1);
    }
    for (const segment of LANDWARD) {
      expect(ring.top(segment)).toBeCloseTo(dry.top(segment), 3);
    }
  });

  it('runs the sea on where the map’s tiles end in it', () => {
    // The mask is read to 500 m across the road, then nothing: the sea is the
    // last the map has on those lines, and so it is past the ground.
    const frame = drawnRoadFrame(LEVEL, ORIGIN, RIDER);
    if (frame === undefined) throw new Error('the test road has no direction there');
    const short = {
      minX: Math.min(frame.x - 500, frame.x + 500),
      maxX: Math.max(frame.x - 500, frame.x + 500),
      minZ: -2_000,
      maxZ: 5_000,
    };
    expect(Math.abs(frame.normalX)).toBeGreaterThan(0.99);
    const relief = frameAt(LEVEL, RIDER, maskOf([sea()], short)).terrain.horizon;
    for (const segment of SEAWARD) {
      expect(relief.sea[segment], `segment ${String(segment)}`).toBeGreaterThan(0.99);
    }
  });

  it('keeps the hills over a wetland, which the minimap draws as land', () => {
    const frame = frameAt(LEVEL, RIDER, maskOf([sea('wetland')]));
    const relief = frame.terrain.horizon;
    const ring = drawn(relief, frame.camera);
    for (const segment of SEAWARD) {
      expect(relief.sea[segment]).toBe(0);
      expect(ring.top(segment)).toBeCloseTo(relief.tops[segment] as number, 3);
    }
  });

  it('keeps every hill on a ride with no mask, as before #4065', () => {
    const frame = frameAt(LEVEL, RIDER, NO_LAND_CLASS);
    const relief = frame.terrain.horizon;
    expect([...relief.sea].every((share) => share === 0)).toBe(true);
    for (let segment = 0; segment < HORIZON_SEGMENTS; segment += 1) {
      expect(horizonTop(relief, segment, 0, Number.NEGATIVE_INFINITY)).toBe(relief.tops[segment]);
    }
  });
});
