// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4810: a village house does not step up or down while the rider can see it.
 *
 * Until then a house model's floor was worked out on each frame's own ground
 * (`landform.ts` §`footedOn`), and that ground gains and loses a sheet under a
 * corner as another leg's rows come over it: on `windingRoute(2_000)` a house
 * went 1.8 m up and, a metre on, down again, in the camera's frame. It has one height a pass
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

describe('a village house stands still in view — #4810', () => {
  it.each([
    // Where one stepped 1.8 m, at 177 m, 325 m and 326 m, for a metre of riding at a time.
    ['windingRoute(2_000)', windingRoute(2_000), 150, 350],
    // Where they stepped 3.8 m, 1.7 m and 0.8 m.
    ['windingRoute(1_500, 80, 200)', windingRoute(1_500, 80, 200), 50, 330],
    ['longRollingRoute(3_000)', longRollingRoute(3_000), 0, 300],
  ] as const satisfies readonly (readonly [string, RouteProfile, number, number])[])(
    'a metre at a time along %s',
    (_name, profile, from, to) => {
      const start = atStartLine(profile);
      const last = new Map<string, number>();
      const seen = new Set<string>();
      let held = 0;
      for (let along = from; along <= to; along += 1) {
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
      expect(seen.size).toBeGreaterThan(3);
      expect(held).toBeGreaterThan(300);
    },
  );
});
