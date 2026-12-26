// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4810: a village house does not step up or down while the rider can see it.
 *
 * Until then a house model's floor was worked out on each frame's own ground
 * (`landform.ts` §`footedOn`), and that ground gains and loses a sheet under a
 * corner as another leg's rows come over it: on `windingRoute(2_000)` a house
 * went 1.8 m up and down again, in the camera's frame. It has one height a pass
 * now, as a plant has (`settled-ground.ts`); an open-world ride, whose road is
 * not known ahead, still reads the frame's (`open-world/ways-out.test.ts`).
 *
 * Read back off `sceneFrame(...).scatter`, the list the renderer draws, and
 * asked of the camera the frame carries. Every road is arithmetic.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { floorsInView } from './house-footing-testing';
import { longRollingRoute, windingRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';

/** How far apart the frames are, metres: closer than the rows that come and go lie. */
const STEP_METRES = 4;

describe('a village house stands still in view — #4810', () => {
  it.each([
    // The road the defect was measured on, a tighter one, and one with no bend to speak of.
    ['windingRoute(2_000)', windingRoute(2_000), 8],
    ['windingRoute(1_500, 80, 200)', windingRoute(1_500, 80, 200), 8],
    ['longRollingRoute(3_000)', longRollingRoute(3_000), 5],
  ] as const satisfies readonly (readonly [string, RouteProfile, number])[])(
    'from frame to frame along %s',
    (_name, profile, fewest) => {
      const start = atStartLine(profile);
      const last = new Map<string, number>();
      const seen = new Set<string>();
      let held = 0;
      for (let along = 0; along < profile.totalDistance; along += STEP_METRES) {
        const frame = sceneFrame({
          profile,
          origin: corridorOrigin(profile),
          scatterItems: 0,
          structureItems: 100_000,
          state: { ...start, ride: { ...start.ride, distance: metres(along) } },
        });
        const now = floorsInView(frame);
        for (const [place, floor] of now) {
          const was = last.get(place);
          seen.add(place);
          if (was === undefined) continue;
          held += 1;
          expect(Math.abs(floor - was), `a house at ${String(along)} m`).toBeLessThan(0.3);
        }
        last.clear();
        for (const [place, floor] of now) last.set(place, floor);
      }
      expect(seen.size).toBeGreaterThanOrEqual(fewest);
      expect(held).toBeGreaterThan(300);
    },
  );
});
