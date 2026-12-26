// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4810: a village house does not step up or down while the rider can see it,
 * and is not buried in the ground the frame draws, nor hung over it.
 *
 * Until then a house model's floor was worked out on each frame's own ground
 * (`landform.ts` §`footedOn`), and that ground gains and loses a sheet under a
 * corner as another leg's rows come over it: on `windingRoute(2_000)` a house
 * went 1.8 m up and, a metre on, down again, in the camera's frame. It has one height a pass
 * now, as a plant has (`settled-ground.ts`); an open-world ride, whose road is
 * not known ahead, still reads the frame's (`open-world/ways-out.test.ts`).
 * One height is not enough where a road winds back beside itself: from further
 * back the ground there is another leg's, up to 19 m off. No one floor is on
 * both, and such a plot is empty for the whole pass (`settled-ground.ts`
 * §`houseStandsOn`).
 *
 * Read back off `sceneFrame(...).scatter`, the list the renderer draws, and
 * asked of the camera the frame carries. Every road is arithmetic.
 */

import { describe, expect, it } from 'vitest';

import { metres, seconds, type RouteProfile } from '@onyourleft/domain';

import { floorsInView, offTheGroundInView, placeOf } from './house-footing-testing';
import { longRollingRoute, windingRoute } from './route-fixtures-testing';
import { NO_LAND_CLASS } from './land-class';
import { peopleAt, streetWalks } from './people';
import { distanceToDrawnRoad } from './road-grid';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { settledHeightAt } from './settled-ground';
import { structuresAt, villageHousesAt } from './settlements';
import { atStartLine, ghostClock } from './simulation';
import { streetsAt, type DoorPath, type VillageStreet } from './streets';
import { corridorOrigin, VIEW_AHEAD_METRES } from './terrain';

/** One frame of a ride along `profile`, every structure of it and no plant. */
function frameAt(profile: RouteProfile, along: number): ReturnType<typeof sceneFrame> {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    scatterItems: 0,
    structureItems: 100_000,
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
  });
}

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
      const last = new Map<string, number>();
      const seen = new Set<string>();
      let held = 0;
      for (let along = from; along <= to; along += 1) {
        const now = floorsInView(frameAt(profile, along));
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

  it('and an empty plot has no front path, and nobody walking one', () => {
    const profile = windingRoute(2_000, 60, 160);
    const origin = corridorOrigin(profile);
    const seed = scatterSeed(profile);
    const start = atStartLine(profile);
    const road = (x: number, z: number, reach: number): number =>
      distanceToDrawnRoad(profile, origin, x, z, reach);
    const near = 1_000;
    let empty = 0;
    let walked = 0;
    let last: readonly VillageStreet[] = [];
    let changes = 0;
    // Up to the first village and into it.
    for (let along = 900; along <= 1_300; along += 10) {
      const state = {
        ...start,
        ridden: seconds(along),
        ride: { ...start.ride, distance: metres(along) },
      };
      const frame = sceneFrame({
        profile,
        origin,
        scatterItems: 0,
        structureItems: 100_000,
        people: near,
        state,
      });
      if (last.some((street, at) => street !== frame.streets[at])) changes += 1;
      last = frame.streets;
      const paths = frame.streets.flatMap(({ doorPaths }) => doorPaths);
      const whole = streetsAt(profile, origin, seed, along - 60, along + 400);
      const planned = villageHousesAt(
        profile,
        origin,
        seed,
        along - 60,
        along + 400,
        NO_LAND_CLASS,
      );
      for (const { item } of planned) {
        const mine = ({ plot }: DoorPath): boolean => plot.x === item.x && plot.z === item.z;
        if (frame.scatter.some(({ x, z }) => x === item.x && z === item.z)) {
          expect(frame.streets.length === 0 || paths.some(mine), `${String(along)} m`).toBe(true);
          continue;
        }
        const { x: atX, z: atZ } = item;
        const ground = [profile, origin, seed, NO_LAND_CLASS, along, atX, atZ, item] as const;
        // One a side road or another leg takes away is not empty for its ground.
        if (!Number.isNaN(settledHeightAt(...ground)) || frame.streets.length === 0) continue;
        expect(paths.some(mine), `${String(along)} m`).toBe(false);
        const path = whole.flatMap(({ doorPaths }) => doorPaths).find(mine);
        // The control: the street was laid with a path there, and people on it.
        if (path === undefined) throw new Error('no path was laid');
        empty += 1;
        const [doorX, doorZ] = [path.walk.at(-3) as number, path.walk.at(-1) as number];
        const onIt = (people: readonly { x: number; z: number }[]): number =>
          people.filter(({ x, z }) => Math.hypot(x - doorX, z - doorZ) < 3).length;
        const lines = whole.flatMap((street) => streetWalks(street, road));
        const at = { near, x: frame.camera.x, z: frame.camera.z, seconds: ghostClock(state) };
        const all = peopleAt(lines, { ...at, rule: true, road, ground: () => 0 });
        walked += onIt([...all.near, ...all.far]);
        expect(
          onIt([...(frame.people?.near ?? []), ...(frame.people?.far ?? [])]),
          `${String(along)} m`,
        ).toBe(0);
      }
    }
    expect(empty).toBeGreaterThan(50);
    expect(walked).toBeGreaterThan(0);
    // The street is one object from frame to frame: its mesh is built again only as one is.
    expect(changes).toBeLessThan(3);
  });

  it.each([
    // The worst before a plot was emptied: a door 10.5 m under, a corner 7.0 m over air.
    ['windingRoute(1_500, 60, 160)', windingRoute(1_500, 60, 160), 0, 400, 2],
    // 19.1 m and 19.5 m.
    ['windingRoute(2_000, 70, 200)', windingRoute(2_000, 70, 200), 600, 1_200, 5],
    // 6.7 m and 14.3 m, and a step of 2.3 m, 39 m ahead, from one pass's floor to the next's.
    ['windingRoute(2_000, 80, 200)', windingRoute(2_000, 80, 200), 1_200, 1_650, 5],
    // No door, but backs, and a corner 1.7 m over air.
    ['windingRoute(2_000, 60, 200)', windingRoute(2_000, 60, 200), 500, 1_000, 3],
    // Two legs in one view: a house the first held and the second did not came up 24 m ahead.
    ['windingRoute(3_000, 50, 100)', windingRoute(3_000, 50, 100), 3_700, 4_300, 4],
    // What the camera never sees empties no plot: six of these ten stood empty for it.
    ['windingRoute(2_000, 100, 250)', windingRoute(2_000, 100, 250), 800, 1_400, 10],
  ] as const satisfies readonly (readonly [string, RouteProfile, number, number, number])[])(
    'and is neither buried nor in the air along %s, which winds back beside itself',
    (_name, profile, from, to, least) => {
      const drawn = new Set<string>();
      let last: ReadonlyMap<string, number> = new Map();
      let stood = new Set<string>();
      let sightings = 0;
      for (let along = from; along <= to; along += 2) {
        const frame = frameAt(profile, along);
        const where = `at ${String(along)} m`;
        for (const { door, back, air } of offTheGroundInView(frame)) {
          sightings += 1;
          // What each may be cut in (`house-footing.ts`) and a hand's height more.
          expect(door, where).toBeLessThan(0.4);
          expect(back, where).toBeLessThan(1);
          expect(air, where).toBeLessThan(0.3);
        }
        const now = floorsInView(frame);
        for (const [place, floor] of now) {
          drawn.add(place);
          expect(Math.abs(floor - (last.get(place) ?? floor)), where).toBeLessThan(0.3);
          // Nor does it come up close ahead.
          const { x, z } = frame.camera;
          const [atX, atZ] = place.split(':').map(Number) as [number, number];
          if (along === from || stood.has(place)) continue;
          expect(Math.hypot(atX - x, atZ - z), where).toBeGreaterThan(100);
        }
        last = now;
        stood = new Set(frame.scatter.map(placeOf));
      }
      // The control: some of the plots planned here stand empty, and some do not.
      expect(sightings).toBeGreaterThan(100);
      const planned = structuresAt(
        profile,
        corridorOrigin(profile),
        scatterSeed(profile),
        from,
        to + VIEW_AHEAD_METRES,
        { maxItems: 100_000, riderMetres: from },
      ).filter(({ house }) => house !== undefined);
      expect(drawn.size).toBeGreaterThanOrEqual(least);
      expect(planned.length).toBeGreaterThan(drawn.size);
    },
  );
});
