// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The far hills on a long climb — #5026. At the foot of four built-in climbs
 * the ring on the horizon stood on the middle of the route's elevation, up to
 * 900 m over the rider, and hid the sky. Read back off the mesh a view draws,
 * from the frames the game makes along each route. Only angles are read:
 * nothing is drawn from a real road here (ADR 0112 D-6.4).
 */

import { metres } from '@onyourleft/domain';
import { beforeAll, describe, expect, it } from 'vitest';

import { cameraRig } from './camera';
import { HORIZON_RADIUS_METRES, HORIZON_SEGMENTS, horizonRelief } from './landform';
import { NO_LAND_CLASS } from './land-class';
import { loadBuiltInPresets } from './presets/presets';
import { REALISTIC_SKYLINE_DEGREES, skylineCrestFloor } from './realistic-light';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import { HorizonRing } from './three-renderer';

import type { RouteProfile } from '@onyourleft/domain';
import type { SceneFrame } from './port';

/**
 * The highest the hills may stand, in degrees over the eye: the lowest crest
 * is at 5° and the highest is 120 m over it (`landform.ts`
 * §`HORIZON_RISE_METRES`), which 1 100 m away is another 6°.
 */
const MOST_DEGREES = 12;

const HAZE = { r: 0.5, g: 0.5, b: 0.5 };
const ROUTES = [
  'mount-lemmon',
  'hurricane-ridge',
  'mount-diablo',
  'mount-blue-sky',
  'brasstown-bald',
] as const;

const profiles = new Map<string, RouteProfile>();

beforeAll(async () => {
  for (const card of await loadBuiltInPresets()) profiles.set(card.route.id, card.route.profile);
});

const profileOf = (route: string): RouteProfile => profiles.get(`preset:${route}`) as RouteProfile;

function frameAt(profile: RouteProfile, share: number): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: {
      ...start,
      ride: { ...start.ride, distance: metres(profile.totalDistance * share) },
    },
  });
}

/** How high each drawn crest stands over the eye, in degrees, in the realistic world. */
function crests(frame: SceneFrame): number[] {
  const eye = cameraRig(frame.camera).eye.y;
  const ring = new HorizonRing();
  const floor = skylineCrestFloor(eye, HORIZON_RADIUS_METRES);
  ring.update(frame.terrain.horizon, frame.world, frame.camera, HAZE, floor);
  const positions = ring.mesh.geometry.getAttribute('position');
  const degrees = Array.from(
    { length: HORIZON_SEGMENTS },
    (_, segment) =>
      (Math.atan2(positions.getY(segment * 3 + 2) - eye, HORIZON_RADIUS_METRES) * 180) / Math.PI,
  );
  ring.dispose();
  return degrees;
}

describe('the far hills on a long climb — #5026', () => {
  it.each(ROUTES)('leaves the sky over them from the foot of %s to its top', (route) => {
    for (const share of [0, 0.05, 0.25, 0.5, 0.75, 1]) {
      const degrees = crests(frameAt(profileOf(route), share));
      expect(Math.min(...degrees)).toBeCloseTo(REALISTIC_SKYLINE_DEGREES, 2);
      expect(Math.max(...degrees)).toBeLessThan(MOST_DEGREES);
    }
  });

  it('stand over 25° high at the foot of the four rows of #5026 where the route’s own middle puts them', () => {
    // What a rider saw, off the same numbers: 39°, 37°, 26° and 44° for the
    // LOWEST crest. Without it the rows above could pass on routes that never
    // had the wall. Brasstown Bald, shorter, had 14°.
    const own = ROUTES.map((route) => {
      const profile = profileOf(route);
      const origin = corridorOrigin(profile);
      const camera = { x: 0, z: 0 };
      const { tops } = horizonRelief(profile, origin, scatterSeed(profile), NO_LAND_CLASS, camera);
      return (Math.atan2(Math.min(...tops), HORIZON_RADIUS_METRES) * 180) / Math.PI;
    });
    expect(Math.min(...own.slice(0, 4))).toBeGreaterThan(25);
  });

  it('moves no road: the corridor and the heights a trainer’s grade is read from are as they were', () => {
    const profile = profileOf('mount-lemmon');
    const heights = [...profile.elevations];
    const frame = frameAt(profile, 0.05);
    const road = [...frame.corridor.vertices];
    const tops = [...frame.terrain.horizon.tops];
    crests(frame);
    expect([...profile.elevations]).toStrictEqual(heights);
    expect([...frame.corridor.vertices]).toStrictEqual(road);
    expect([...frame.terrain.horizon.tops]).toStrictEqual(tops);
  });
});
