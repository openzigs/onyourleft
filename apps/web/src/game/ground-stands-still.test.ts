// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground beside a tight winding road stands still as the rider goes by —
 * #4982: `terrain.ts` §`windsAlong`.
 *
 * Every road is arithmetic, and no real place.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { NO_LAND_CLASS } from './land-class';
import { groundHeightReader, terrainCorridor } from './landform';
import {
  circuitRoute,
  hairpinRoute,
  outAndBackRoute,
  plannerCornerRoute,
  reversalRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterAt, scatterSeed } from './scatter';
import { sceneFrame, type SceneInput } from './scene';
import { anchorScenery } from './scenery-anchor';
import { atStartLine } from './simulation';
import {
  corridorOrigin,
  drawnRoadPosition,
  roadCorridor,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
} from './terrain';

/** `profile` climbing `grade` metres a metre all the way, so that its passes by each other are at many heights. */
function climbing(profile: RouteProfile, grade: number): RouteProfile {
  let along = 0;
  return routeProfile(
    profile.positions.map((position): RoutePoint => {
      const point = { position, elevation: altitudeMetres(10 + along * grade) };
      along += profile.resolution;
      return point;
    }),
  );
}

/** `profile` as a view of an open-world ride. */
function asView(profile: RouteProfile): RouteProfile {
  anchorScenery(profile, { seed: scatterSeed(profile), origin: 0 });
  return profile;
}

/** One frame's road and ground, copied: a frame's own are lent. */
function builtAt(profile: RouteProfile, along: number, slides = false) {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, along, { slides });
  const mesh = terrainCorridor(profile, origin, corridor, scatterSeed(profile), NO_LAND_CLASS);
  return {
    centre: corridor.centre,
    road: corridor.vertices.slice(),
    ground: mesh.vertices.slice(),
    heightAt: groundHeightReader(mesh),
  };
}

/** The points of the world the ground is read at stand this far apart, metres. */
const POINTS_APART_METRES = 5;
/** Near enough to fill a rider's view, metres. */
const IN_VIEW_METRES = 80;
/** More than a rise and fall of the ground a rider would not see, metres. */
const MOVED_METRES = 0.5;

/**
 * How many times a point of the world ahead of the rider rose or sank by over
 * {@link MOVED_METRES} from one frame to the next, a frame a metre.
 */
function timesMoved(profile: RouteProfile, from: number, to: number, slides: boolean): number {
  const origin = corridorOrigin(profile);
  let last = new Map<string, number>();
  let moved = 0;
  for (let along = from; along <= to; along += 1) {
    const { heightAt } = builtAt(profile, along, slides);
    const rider = drawnRoadPosition(profile, origin, along);
    const next = drawnRoadPosition(profile, origin, along + 2);
    const now = new Map<string, number>();
    const across = Math.ceil(IN_VIEW_METRES / POINTS_APART_METRES);
    const [column, row] = [rider.x, rider.z].map((at) => Math.round(at / POINTS_APART_METRES)) as [
      number,
      number,
    ];
    for (let i = column - across; i <= column + across; i += 1) {
      for (let j = row - across; j <= row + across; j += 1) {
        const [x, z] = [i * POINTS_APART_METRES, j * POINTS_APART_METRES];
        const [dx, dz] = [x - rider.x, z - rider.z];
        const away = Math.hypot(dx, dz);
        const ahead = dx * (next.x - rider.x) + dz * (next.z - rider.z);
        if (away < POINTS_APART_METRES || away > IN_VIEW_METRES || ahead < 0) continue;
        const key = `${String(i)},${String(j)}`;
        const height = heightAt(x, z);
        now.set(key, height);
        if (Math.abs(height - (last.get(key) ?? Number.NaN)) > MOVED_METRES) moved += 1;
      }
    }
    last = now;
  }
  return moved;
}

describe('the ground ahead stands still beside a tight winding road — #4982', () => {
  // Under a tenth of what it was, on each: 85 for 3 852, 115 for 3 086, 85 for
  // 2 642, 208 for 6 776 and 44 for 1 081.
  it.each([
    ['bends of 14 m', () => windingRoute(1_500, 60, 160)],
    ['the same climbing at 10 %', () => climbing(windingRoute(1_500, 60, 160), 0.1)],
    ['the same, in an open world', () => asView(windingRoute(1_500, 60, 160))],
    [
      'the same climbing at 10 %, in an open world',
      () => asView(climbing(windingRoute(1_500, 60, 160), 0.1)),
    ],
    ['bends that come back nearer', () => windingRoute(1_500, 80, 200)],
  ] as const)('on %s', (_name, road) => {
    const profile = road();
    const before = timesMoved(profile, 1_050, 1_150, true);
    // The control: this reader sees it move under rows that slide with the rider.
    expect(before).toBeGreaterThan(1_000);
    expect(timesMoved(profile, 1_050, 1_150, false)).toBeLessThan(before / 10);
  });
});

describe('because the road’s points stand at whole steps of the route — #4982', () => {
  const profile = climbing(windingRoute(1_500, 60, 160), 0.1);
  const step = profile.resolution;
  /** Half a step after the points last moved on, which they do half way between two. */
  const from = (Math.round((960 - VIEW_BEHIND_METRES) / step) - 0.5) * step + VIEW_BEHIND_METRES;
  let first: ReturnType<typeof builtAt>;
  beforeAll(() => {
    first = builtAt(profile, from + 0.01);
  });

  it('so road and ground are the same to the bit until the rider has gone a step', () => {
    for (const share of [0.2, 0.5, 0.8, 0.99]) {
      const { centre, road, ground } = builtAt(profile, from + share * step);
      expect(centre).toStrictEqual(first.centre);
      expect(road).toStrictEqual(first.road);
      expect(ground).toStrictEqual(first.ground);
    }
  });

  it('and then every point but those of a step stands where one stood', () => {
    const next = builtAt(profile, from + step + 0.01);
    expect(next.centre).not.toStrictEqual(first.centre);
    const stood = first.centre.map(({ along }) => along);
    const kept = next.centre.filter(({ along }) =>
      stood.some((other) => Math.abs(other - along) < 1e-6),
    );
    // The dense points the last ten metres of them gained are the others, 2 m apart.
    expect(kept.length).toBeGreaterThanOrEqual(first.centre.length - 6);
  });

  it('with as many points as ever, from and to within half a step of where they were', () => {
    for (let along = 0; along <= profile.totalDistance; along += 7.3) {
      const { centre } = roadCorridor(profile, corridorOrigin(profile), along);
      expect(centre).toHaveLength(first.centre.length);
      const [near, far] = [centre[0], centre.at(-1)].map((point) => point?.along ?? Number.NaN);
      expect(Math.abs((near as number) - (along - VIEW_BEHIND_METRES))).toBeLessThan(
        step / 2 + 1e-6,
      );
      // The far end is the first whole step at or past it, as on any road.
      expect(Math.abs((far as number) - (along + VIEW_AHEAD_METRES))).toBeLessThan(1.5 * step);
    }
  });
});

describe('and what stands on it stays — #4982', () => {
  it.each([
    ['bends of 14 m', windingRoute(1_500, 60, 160)],
    ['shallower ones', windingRoute(1_500, 45, 160)],
  ] as const)('none of it gone for a few metres and back again, on %s', (_name, profile) => {
    const start = atStartLine(profile);
    const last = new Map<string, number>();
    const back: string[] = [];
    for (let along = 280; along <= 480; along += 1) {
      const { scatter } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
      });
      for (const { kind, x, z } of scatter) {
        const key = `${kind} ${x.toFixed(3)},${z.toFixed(3)}`;
        const gone = along - 1 - (last.get(key) ?? along - 1);
        last.set(key, along);
        // Ten metres is a step of the grid, whose ground a far one can lose for one.
        if (gone > 0 && gone < 9) back.push(`${key} at ${String(along)} m`);
      }
    }
    expect(back).toStrictEqual([]);
    expect(last.size).toBeGreaterThan(300);
  });

  it('for the budget is shared over the view, wherever the road drawn starts and ends', () => {
    const profile = windingRoute(1_500, 60, 160);
    const rider = 700;
    const [from, to] = [rider - VIEW_BEHIND_METRES, rider + VIEW_AHEAD_METRES];
    // Further off than any grid of ten metres stands: a longer route's is coarser.
    const drawn = (offView: number, said = offView): readonly string[] =>
      scatterAt(
        profile,
        corridorOrigin(profile),
        scatterSeed(profile),
        from + offView,
        to + offView,
        { maxItems: 60, riderMetres: rider, offView: said },
      ).map(({ kind, x, z }) => `${kind} ${x.toFixed(3)},${z.toFixed(3)}`);
    const own = drawn(0);
    for (const offView of [-13, 13]) {
      const strangers = (of: readonly string[]): number =>
        of.filter((item) => !own.includes(item)).length;
      // Two at most are new: what the span asked for has past the view's end.
      expect(strangers(drawn(offView))).toBeLessThanOrEqual(2);
      expect(own.filter((item) => !drawn(offView).includes(item)).length).toBeLessThanOrEqual(4);
      // The control: by the span's own reach, other things are chosen.
      expect(drawn(offView, 0)).not.toStrictEqual(drawn(offView));
    }
  });
});

describe('and nothing else is built otherwise — #4982', () => {
  it.each([
    ['a hairpin', hairpinRoute(20)],
    ['a corner', plannerCornerRoute(147, 'left', 0.1)],
    ['a reversal', reversalRoute(165)],
    ['a turnaround', outAndBackRoute()],
    ['wide bends', windingRoute(1_500)],
  ] as const)('on %s, the points slide with the rider', (_name, profile) => {
    const origin = corridorOrigin(profile);
    for (let along = 3; along < profile.totalDistance; along += 41) {
      const { centre } = roadCorridor(profile, origin, along);
      expect(centre[0]?.along).toBe(along - VIEW_BEHIND_METRES);
    }
  });

  it('and is asked of the stretch in view, not of the route', () => {
    // Straight on past the finish of a winding road: its last frames see no bend.
    const profile = windingRoute(1_500, 60, 160);
    const origin = corridorOrigin(profile);
    const startOf = (along: number): number =>
      (roadCorridor(profile, origin, along).centre[0]?.along ?? Number.NaN) +
      VIEW_BEHIND_METRES -
      along;
    expect(startOf(1_003)).not.toBe(0);
    expect(startOf(Math.floor(profile.totalDistance) - 5.5)).toBe(0);
    // And answered for the road it is asked about, straight after another's answer.
    expect(startOf(1_003)).not.toBe(0);
    // Nor is a short stretch of it answered as the long one from the same step was.
    const short = roadCorridor(profile, origin, 1_003, { aheadMetres: 20 });
    expect(short.centre[0]?.along).toBe(1_003 - VIEW_BEHIND_METRES);
  });

  const LAID: readonly (readonly [string, Partial<SceneInput>, boolean])[] = [
    ['a ride', {}, false],
    ['a Delivery round', { steeredLateral: 0 }, true],
    ['a lap race', { raceBots: [] }, true],
  ];

  it.each(LAID)(
    'nor under a rider laid across the piece of road they are on: %s',
    (_name, given, slides) => {
      const profile = circuitRoute(60);
      const start = atStartLine(profile);
      const { corridor } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(103) } },
        scatterItems: 0,
        ...given,
      });
      const slid = corridor.centre[0]?.along === 103 - VIEW_BEHIND_METRES;
      expect(slid).toBe(slides);
    },
  );
});
