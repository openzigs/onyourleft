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
 * back the ground there is another leg's, up to 19 m off. No one floor on the
 * ground is on both, so the house has one over both, on a base down to the lower
 * and with steps to its door, or where that would be too tall its plot is empty
 * for the whole pass (`settled-ground.ts` §`houseFloorOn`).
 *
 * Read back off `sceneFrame(...).scatter`, the list the renderer draws, and
 * asked of the camera the frame carries. Every road is arithmetic.
 */

import { describe, expect, it } from 'vitest';

import { inParts } from '../testing/in-parts';

import { metres, seconds, type RouteProfile } from '@onyourleft/domain';

import { HOUSE_BASE_METRES } from './buildings';
import { HOUSE_FOOTING_METRES } from './house-footing';
import { floorsInView, offTheGroundInView, overGround, placeOf } from './house-footing-testing';
import { VILLAGE_HOUSE_MODELS } from './house-models';
import { groundHeightReader } from './landform';
import { longRollingRoute, windingRoute } from './route-fixtures-testing';
import { NO_LAND_CLASS } from './land-class';
import { peopleAt, streetWalks } from './people';
import { distanceToDrawnRoad } from './road-grid';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import { settledHeightAt } from './settled-ground';
import {
  doorGround,
  doorRiseOf,
  floorOverAll,
  houseHeldBy,
  structuresAt,
  villageHousesAt,
} from './settlements';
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

/** How much of a ride one case rides, in metres, for time (#5173): each frame is held to the last. */
const PART_METRES = 100;

/** A ride of `profile` a metre at a time, stopping every {@link PART_METRES}. */
function* metreByMetre(
  profile: RouteProfile,
  from: number,
  to: number,
): Generator<undefined, { readonly seen: number; readonly held: number }, undefined> {
  const last = new Map<string, number>();
  const seen = new Set<string>();
  let held = 0;
  for (let along = from; along <= to; along += 1) {
    if (along > from && (along - from) % PART_METRES === 0) yield;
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
  return { seen: seen.size, held };
}

describe('a village house stands still in view — #4810', () => {
  describe.each([
    // Where one stepped 1.8 m, at 177 m, 325 m and 326 m, for a metre of riding at a time.
    ['windingRoute(2_000)', windingRoute(2_000), 150, 350],
    // Where they stepped 3.8 m, 1.7 m and 0.8 m.
    ['windingRoute(1_500, 80, 200)', windingRoute(1_500, 80, 200), 50, 330],
    ['longRollingRoute(3_000)', longRollingRoute(3_000), 0, 300],
  ] as const satisfies readonly (readonly [string, RouteProfile, number, number])[])(
    'a metre at a time along %s',
    (_name, profile, from, to) => {
      const walk = inParts(() => metreByMetre(profile, from, to));
      const before = Math.ceil((to - from) / PART_METRES) - 1;
      it.each(Array.from({ length: before }, (_, part) => part + 1))('part %i', (part) => {
        walk.to(part);
      });

      it('to its end', () => {
        const { seen, held } = walk.end();
        expect(seen).toBeGreaterThan(3);
        expect(held).toBeGreaterThan(300);
      });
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
    let cuts = 0;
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
      // #4560: but for a street whose tail is cut a step further on, behind the rider.
      const cut = (street: VillageStreet, at: number): boolean =>
        street.cutAt !== frame.streets[at]?.cutAt;
      if (last.some(cut)) cuts += 1;
      else if (last.some((street, at) => street !== frame.streets[at])) changes += 1;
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
    // Once in 12 m of the 400 at the very most.
    expect(cuts).toBeLessThan(10);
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
      for (let along = from; along <= to; along += 4) {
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
      expect(sightings).toBeGreaterThan(50);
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

  it.each([
    // One, and not three, since #4970: the ground over the other two is sunk, and they stand on their own.
    ['windingRoute(2_000, 70, 200)', windingRoute(2_000, 70, 200), 610, 1_020, 1],
    ['windingRoute(2_000, 60, 200)', windingRoute(2_000, 60, 200), 580, 990, 3],
  ] as const satisfies readonly (readonly [string, RouteProfile, number, number, number])[])(
    'and has no slope come out from under its base, nor up through its floor, along %s',
    (_name, profile, from, to, least) => {
      const raised = new Set<string>();
      for (let along = from; along <= to; along += 10) {
        const frame = frameAt(profile, along);
        const inView = floorsInView(frame);
        const ground = groundHeightReader(frame.terrain.mesh);
        for (const item of frame.scatter) {
          if (item.house === undefined || !inView.has(placeOf(item))) continue;
          const { most, least } = overGround(item, ground);
          const where = `at ${String(along)} m`;
          expect(most, where).toBeLessThanOrEqual(HOUSE_BASE_METRES);
          // A house's own floor is 1 m over the foot of its walls, a shop's at it.
          expect(least, where).toBeGreaterThan(item.kind === 'building' ? -1 : -0.5);
          // And its door is reached: the ground before it is where its steps come down to.
          const door = item.y - doorGround(item, ground);
          expect(door, where).toBeLessThan(doorRiseOf(item) + 0.3);
          if (most > HOUSE_FOOTING_METRES) raised.add(placeOf(item));
        }
      }
      // The control: some of them stand on more than they were ever planned on.
      expect(raised.size).toBeGreaterThanOrEqual(least);
    },
  );

  it('and stands no further over the ground before its door than its steps come down', () => {
    // A plot 1 235 m along has a base that reaches and a door 2.45 m of steps do not.
    const profile = windingRoute(2_000, 70, 180);
    const [origin, seed] = [corridorOrigin(profile), scatterSeed(profile)];
    let standing = 0;
    for (const { item, along } of villageHousesAt(profile, origin, seed, 0, 2_000, NO_LAND_CLASS)) {
      const settled = (x: number, z: number, house?: ScatterItem): number =>
        settledHeightAt(profile, origin, seed, NO_LAND_CLASS, along, x, z, house) ?? Number.NaN;
      const floor = settled(item.x, item.z, item);
      if (Number.isNaN(floor)) continue;
      standing += 1;
      const door = floor - doorGround(item, (x, z) => settled(x, z));
      expect(door, `a house ${String(Math.round(along))} m along`).toBeLessThan(
        doorRiseOf(item) + 0.05,
      );
    }
    expect(standing).toBeGreaterThan(4);
  });

  it('and has one height, whichever house is asked first and from wherever the rider is', () => {
    const asked = (forwards: boolean, from: number): string[] => {
      // A road of its own, so nothing is remembered from the last.
      const profile = windingRoute(2_000, 60, 160);
      const [origin, seed] = [corridorOrigin(profile), scatterSeed(profile)];
      const houses = [...villageHousesAt(profile, origin, seed, 900, 1_900, NO_LAND_CLASS)];
      if (!forwards) houses.reverse();
      return houses
        .map(({ item, along }) => {
          const { x, z } = item;
          const rider = along - from;
          const y = settledHeightAt(profile, origin, seed, NO_LAND_CLASS, rider, x, z, item);
          return `${placeOf(item)} ${String(y)}`;
        })
        .sort();
    };
    const first = asked(true, 10);
    expect(first.length).toBeGreaterThan(5);
    expect(first.filter((each) => !each.endsWith('NaN')).length).toBeGreaterThan(5);
    expect(asked(false, 10)).toEqual(first);
    expect(asked(true, 120)).toEqual(first);
  });
});

describe('the one floor over every ground a house is drawn on — #4810', () => {
  const item = {
    kind: 'building',
    x: 40,
    y: 0,
    z: -30,
    rotation: 0.7,
    scale: 1,
    variant: 0,
    house: VILLAGE_HOUSE_MODELS[0],
  } as const satisfies ScatterItem;
  /** Its floor by its base alone, wherever its door is. */
  const onItsBase = (grounds: Parameters<typeof floorOverAll>[1], round = 0) =>
    floorOverAll(item, grounds, round, []);
  /** Ground rising `slope` a metre the way the house's back is, from `height` at its point. */
  const rising =
    (height: number, slope: number) =>
    (x: number, z: number): number =>
      height - ((x - item.x) * Math.sin(0.7) + (z - item.z) * Math.cos(0.7)) * slope;

  it('is a doorstep under the highest before it and 0.9 m under the highest behind it', () => {
    expect(floorOverAll(item, [rising(10, 0)])).toBe(10);
    // Falling to the front: 15.95 m of model behind the point, 0.1 up a metre.
    expect(floorOverAll(item, [rising(10, 0.1)])).toBeCloseTo(10 + 1.595 - 0.9, 3);
    // Falling to the back: 4.5 m before the point.
    expect(floorOverAll(item, [rising(10, -0.1)])).toBeCloseTo(10 + 0.45 - 0.3, 3);
  });

  it('is over all of them at once, in whatever order they come, or none where a base is not reached', () => {
    const [near, far] = [rising(10, 0), rising(13, 0)];
    // 0.3 m into the higher ground, on a base of 2.7 m to the lower.
    expect(onItsBase([near, far])).toBeCloseTo(12.7, 9);
    expect(onItsBase([far, near])).toBeCloseTo(12.7, 9);
    // 4 m of base less 0.3 m, over ground 4 m lower and a hand more.
    expect(onItsBase([near, rising(13.99, 0)])).toBeCloseTo(13.69, 9);
    expect(onItsBase([near, rising(14.01, 0)])).toBeUndefined();
    // Ground it is not drawn over says nothing.
    expect(onItsBase([near, () => Number.NaN])).toBe(10);
    expect(onItsBase([() => Number.NaN])).toBeUndefined();
  });

  it('counts what lies within a few metres of its walls where it is asked to', () => {
    // Another leg's sheet, 20 m higher, ends 3 m before the house's front.
    const ends = (x: number, z: number): number => {
      const ahead = (x - item.x) * Math.sin(0.7) + (z - item.z) * Math.cos(0.7);
      return ahead > 7.5 ? 30 : 10;
    };
    expect(onItsBase([ends])).toBe(10);
    expect(onItsBase([ends], 2)).toBe(10);
    expect(onItsBase([ends], 6)).toBeUndefined();
    // And 20 m lower.
    const drops = (x: number, z: number): number => 20 - ends(x, z);
    expect(onItsBase([drops])).toBe(10);
    expect(onItsBase([drops], 6)).toBeUndefined();
  });

  it('is no further over the ground at its door than its steps come down, and a shop has none', () => {
    const near = rising(10, 0);
    // 0.3 m into the higher ground: 2.45 m of steps down to the lower, and a hair more.
    expect(floorOverAll(item, [near, rising(12.74, 0)])).toBeCloseTo(12.44, 9);
    expect(floorOverAll(item, [near, rising(12.76, 0)])).toBeUndefined();
    // Asked only of the ground its door is said to be over.
    expect(floorOverAll(item, [near, rising(12.76, 0)], 0, [rising(12.76, 0)])).toBeDefined();
    // A shop's door has 0.6 m, and its steps' foot is not asked.
    const shop = { ...item, kind: 'shop-row' } as const satisfies ScatterItem;
    expect(floorOverAll(shop, [near, rising(10.89, 0)])).toBeCloseTo(10.59, 9);
    expect(floorOverAll(shop, [near, rising(10.91, 0)])).toBeUndefined();
  });

  it('is over the ground of the smaller house a frame may draw there too, which is wider — #4949', () => {
    // Level under the model, 3.7 m either side of its middle, and `to` past 4 m.
    const beside =
      (to: number) =>
      (x: number, z: number): number =>
        Math.abs((x - item.x) * Math.cos(0.7) - (z - item.z) * Math.sin(0.7)) > 4 ? to : 10;
    // Higher there, the smaller house is a doorstep in it and no more.
    expect(onItsBase([beside(11)])).toBeCloseTo(10.7, 9);
    // Lower there, its base has to reach it: 3.7 m under a floor a doorstep in the rest.
    expect(onItsBase([beside(6.01)])).toBeCloseTo(9.7, 9);
    expect(onItsBase([beside(5.99)])).toBeUndefined();
  });

  it('is asked for only where the ground is out of reach of the footing the plot was planned on', () => {
    // Level but behind the smaller house, where only the model reaches: 2 m under its floor
    // and a hand's 0.1 m, though its base goes on to 4 m.
    const falls =
      (to: number) =>
      (x: number, z: number): number =>
        (x - item.x) * Math.sin(0.7) + (z - item.z) * Math.cos(0.7) < -10 ? to : 10;
    expect(houseHeldBy(item, 10, falls(7.95))).toBe(true);
    expect(houseHeldBy(item, 10, falls(7.85))).toBe(false);
  });
});
