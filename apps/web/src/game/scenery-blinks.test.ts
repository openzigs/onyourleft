// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4789: what stands beside the road does not blink because the ground under
 * it does. An item is drawn only where the frame's ground is (`landform.ts`
 * §`standingOnGround`, #2099), and until #4789 the ground on the inside of a
 * bend opened and closed again where the corridor's dense rows meet its
 * coarse ones, {@link CORRIDOR_DENSE_AHEAD_METRES} ahead of the rider and
 * moving with them (`terrain.ts` §`ribbonNormals`): a post, a wall or a house
 * was there, gone for one to five metres of riding, and there again.
 *
 * Over the whole of `hairpinRoute(40)` and `hairpinRoute(25)`, a frame a
 * metre, 5 items were gone for one to five metres with no ground under them;
 * and over the whole of `windingRoute(1_500)`, which is 1 500 m north and
 * 2 266 m of road, 45, 12 of them for one. Of them all one is left: a piece of
 * fence 25.6 m inside a 28 m bend, gone for two metres of riding some 160 m
 * ahead of the rider at 1 292 m of the winding road, past the 0.67 of a bend's
 * radius the ground is held to at that row. ⚠️ On bends tighter than these the
 * ground still opens, under trees too: `terrain.ts` §`ribbonNormals` has the
 * counts and what was tried (#4841).
 *
 * And the ground's own first line is ground (#4863): a field's fence stands on
 * it, square to the road where a route starts, and every piece was there and
 * gone every other metre over the first 60 m (`landform.ts` §`groundAtEnd`).
 *
 * What is read back is what the renderer draws: `sceneFrame(...).scatter`, a
 * metre at a time.
 *
 * **Nor does it because something else came into view** (#4833). A frame
 * carries so many trees, shrubs, rocks and posts and no more, and until then
 * the last few places in it changed hands and changed back as the rider moved.
 * The last tests hold that none is gone for one to five metres of riding, over
 * the whole of all three roads and at every rung's budget, and the last of all
 * that nothing of any kind is gone for exactly one frame there.
 *
 * Nor, since #4882, for another leg's ground at a wall, hedge or fence. 60 m
 * behind the rider this road's ground starts under a piece, and between a
 * hairpin's legs what lies behind that line is the other leg's, metres below:
 * the piece was left out as one with an end in the air, and is not now
 * (`landform.ts` §`endGround`). Nor does a sheet that comes over a piece for a
 * frame or two take it off its own ground (§`ownGround`). ⚠️ On bends of 14 m to
 * 20 m a piece can still go: where its own ground does, at the line the ground
 * ends on far ahead, and where two legs meet and that ground has sunk metres
 * under the height it was planned at. Over the whole of
 * `windingRoute(1_500, 60, 160)`, a frame a metre, that was 133 times, from
 * 1 543, before #4833.
 *
 * Every scene is arithmetic: no OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it, vi } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { groundHeightReader } from './landform';
import { hairpinRoute, northRoute, windingRoute } from './route-fixtures-testing';
import { QUALITY_LADDER, REALISTIC_LADDER } from './quality';
import {
  SCATTER_KINDS,
  scatterAt,
  scatterSeed,
  type ScatterItem,
  type StructureKind,
} from './scatter';
import { sceneFrame } from './scene';
import { BOUNDARY_KINDS } from './settlements';
import { atStartLine } from './simulation';
import {
  CORRIDOR_DENSE_AHEAD_METRES,
  corridorOrigin,
  drawnRoadFrame,
  drawnRoadPosition,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
} from './terrain';

/**
 * The rows of ground slide with the rider wherever the road runs, as they did
 * before #4982 (`terrain.ts` §`roadCorridor`'s `slides`): no ride's do since
 * #4989, so the frames that need ground that moves ask for it here.
 */
const rows = vi.hoisted(() => ({ slide: false }));

vi.mock('./terrain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./terrain')>();
  return {
    ...actual,
    roadCorridor: (...[profile, origin, at, options]: Parameters<typeof actual.roadCorridor>) =>
      actual.roadCorridor(profile, origin, at, rows.slide ? { ...options, slides: true } : options),
  };
});

type Frame = ReturnType<typeof sceneFrame>;

/** With `slides`, on rows that slide with the rider wherever the road runs. @see rows */
function frameAt(
  profile: RouteProfile,
  along: number,
  scatterItems?: number,
  slides = false,
): Frame {
  const start = atStartLine(profile);
  rows.slide = slides;
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
    ...(scatterItems === undefined ? {} : { scatterItems }),
  });
}

/** An item by what it is and where it stands in plan: its height is each frame's own. */
function keyOf(item: ScatterItem): string {
  return `${item.kind}:${item.x.toFixed(3)}:${item.z.toFixed(3)}`;
}

/** An item that was in a frame, in none of the next `gone`, and in the one after. */
interface Blink {
  readonly item: ScatterItem;
  /** Where the rider was in the first frame without it. */
  readonly along: number;
  readonly gone: number;
}

/** Every item that leaves and is back within `most` metres of riding, a frame a metre. */
function blinks(profile: RouteProfile, from: number, to: number, most: number): readonly Blink[] {
  const last = new Map<string, number>();
  const found: Blink[] = [];
  for (let along = from; along <= to; along += 1) {
    for (const item of frameAt(profile, along).scatter) {
      const key = keyOf(item);
      const was = last.get(key);
      last.set(key, along);
      if (was === undefined || was === along - 1 || along - 1 - was > most) continue;
      found.push({ item, along: was + 1, gone: along - 1 - was });
    }
  }
  return found;
}

/** Every item that leaves and comes back, however long after, over `odometers` in order: which, and where it was first gone. */
function goneAndBack(
  profile: RouteProfile,
  odometers: readonly number[],
  within: (item: ScatterItem) => boolean,
): readonly string[] {
  const last = new Map<string, number>();
  const found: string[] = [];
  odometers.forEach((along, index) => {
    // With no budget, so that what comes and goes does so for its place alone.
    for (const item of frameAt(profile, along, Number.MAX_SAFE_INTEGER).scatter) {
      const key = keyOf(item);
      const was = last.get(key);
      last.set(key, index);
      if (was === undefined || was === index - 1 || !within(item)) continue;
      found.push(`${key} at ${String(odometers[was + 1])} m`);
    }
  });
  return found;
}

/** How far from the start of a ride what stands beside it is looked at, in metres. */
const START_METRES = 100;

/** Whether an item stands nearest a point of the road within {@link START_METRES} of its start. */
function byTheStart(profile: RouteProfile): (item: ScatterItem) => boolean {
  const origin = corridorOrigin(profile);
  return (item) => {
    let nearest = Number.POSITIVE_INFINITY;
    let at = 0;
    for (let along = 0; along <= 2 * START_METRES + 100; along += 2) {
      const road = drawnRoadPosition(profile, origin, along);
      const gap = Math.hypot(road.x - item.x, road.z - item.z);
      if (gap < nearest) [nearest, at] = [gap, along];
    }
    return at <= START_METRES;
  };
}

/** Whether a frame's ground lies under an item's middle. */
function overGround(frame: Frame, item: ScatterItem): boolean {
  return !Number.isNaN(groundHeightReader(frame.terrain.mesh)(item.x, item.z));
}

describe('the ground inside a bend does not open where the dense rows end — #4789', () => {
  it.each(['right', 'left'] as const)(
    'lies under every point 6 m to 24 m inside a 40 m hairpin to the %s, whichever row passes it',
    (hand) => {
      const profile = hairpinRoute(40, hand);
      const origin = corridorOrigin(profile);
      // The middle of the bend: 400 m of leg and half the arc.
      const apex = 400 + (Math.PI * 40) / 2;
      const road = drawnRoadFrame(profile, origin, apex);
      if (road === undefined) throw new Error('no road');
      const inward = hand === 'right' ? 1 : -1;
      let asked = 0;
      // From 30 m before the dense rows reach the apex to 30 m after.
      const met = Math.round(apex - CORRIDOR_DENSE_AHEAD_METRES);
      for (let along = met - 30; along <= met + 30; along += 1) {
        const ground = groundHeightReader(frameAt(profile, along).terrain.mesh);
        for (let inside = 6; inside <= 24; inside += 3) {
          const x = road.x + road.normalX * inside * inward;
          const z = road.z + road.normalZ * inside * inward;
          expect(ground(x, z), `${String(inside)} m in, at ${String(along)} m`).not.toBeNaN();
          asked += 1;
        }
      }
      expect(asked).toBe(61 * 7);
    },
  );
});

describe('what stands beside the start of a ride stays there — #4863', () => {
  const starts = [
    ['a winding road that sets off at 40°', windingRoute(1_500, 40, 300)],
    ['a tighter one that sets off at 60°', windingRoute(1_500, 45, 160)],
    ['a winding road', windingRoute(1_500)],
    ['a road due north', northRoute(1_500, () => 0)],
  ] as const;

  // Past the last of it by the corridor's 60 m behind the rider, a metre at a time; and while the
  // start is in the corridor, by a step that puts the rows at another place on it every frame.
  it.each(
    starts.flatMap(([name, profile]) => [
      [name, 1, START_METRES + 70, profile] as const,
      [name, 0.37, 62, profile] as const,
    ]),
  )(
    'is never there, gone and there again, on %s, a frame every %f m to %d m',
    (_name, step, to, profile) => {
      const odometers = Array.from({ length: Math.ceil(to / step) }, (_, index) => index * step);
      expect(goneAndBack(profile, odometers, byTheStart(profile))).toStrictEqual([]);
    },
  );

  it.each(starts.slice(0, 2))(
    'and the fence out from the start line is there from the first frame until the ground goes, on %s',
    (_name, profile) => {
      const line = drawnRoadFrame(profile, corridorOrigin(profile), 0);
      if (line === undefined) throw new Error('no road');
      // Square to the road at its very start: on the line the ground begins at.
      const onTheLine = (frame: Frame): readonly string[] =>
        frame.scatter
          .filter(
            (item) =>
              BOUNDARY_KINDS.has(item.kind as StructureKind) &&
              Math.abs((item.x - line.x) * line.normalZ - (item.z - line.z) * line.normalX) < 1e-3,
          )
          .map(keyOf);
      const first = onTheLine(frameAt(profile, 0));
      expect(first.length).toBeGreaterThanOrEqual(4);
      for (let along = 0; along <= 59; along += 1) {
        expect(onTheLine(frameAt(profile, along)), `at ${String(along)} m`).toStrictEqual(first);
      }
      // And not for ever: the corridor lets the start go 60 m behind, to the
      // nearest whole step of its grid on a road that winds (#4982).
      expect(onTheLine(frameAt(profile, 66))).toStrictEqual([]);
    },
  );

  // Two roads that come back past their own start, so another stretch's ground lies under or over
  // the line too. The pieces on the line alone: further along, the second one's tight bends drop a few (#4841).
  it.each([
    ['a road that comes back by its start', windingRoute(1_500, 30, 160)],
    ['one that comes back closer, metres lower', windingRoute(1_500, 70, 160)],
  ] as const)(
    'and holds its height where another stretch’s ground is on that line, on %s',
    (_name, profile) => {
      const line = drawnRoadFrame(profile, corridorOrigin(profile), 0);
      if (line === undefined) throw new Error('no road');
      const heights = new Map<string, number[]>();
      const frames = 59;
      for (let along = 0; along < frames; along += 1) {
        for (const item of frameAt(profile, along, Number.MAX_SAFE_INTEGER).scatter) {
          if (!BOUNDARY_KINDS.has(item.kind as StructureKind)) continue;
          const off = (item.x - line.x) * line.normalZ - (item.z - line.z) * line.normalX;
          if (Math.abs(off) >= 1e-3) continue;
          const key = keyOf(item);
          heights.set(key, [...(heights.get(key) ?? []), item.y]);
        }
      }
      expect(heights.size).toBeGreaterThanOrEqual(4);
      for (const [key, seen] of heights) {
        expect(seen, key).toHaveLength(frames);
        // Over all of them: 4.5 cm at once, where the rows were 4.9 cm in sliding by (#4982).
        expect(Math.max(...seen) - Math.min(...seen), key).toBeLessThan(0.05);
      }
    },
  );
});

describe('a wall, hedge or fence on a tight bend stays on its own ground — #4882', () => {
  // Each over the metres where its pieces in the first 100 m came and went, a stretch either side.
  it.each([
    // Another leg's ground came over a fence 5 m up, three frames in ten.
    ['a bend of 14 m', windingRoute(1_500, 60, 160), 0, 48, 20],
    // The line the ground starts on passed under one end, over a leg 40 m down.
    ['a road that comes back 40 m lower', windingRoute(1_500, 70, 160), 110, 145, 5],
    ['another, 30 m lower', windingRoute(1_500, 80, 200), 130, 160, 3],
  ] as const)(
    'is there from its first frame to its last, at one height, on %s',
    (_name, profile, from, to, least) => {
      const near = byTheStart(profile);
      const seen = new Map<string, { readonly at: number[]; readonly heights: number[] }>();
      for (let along = from; along <= to; along += 1) {
        for (const item of frameAt(profile, along, Number.MAX_SAFE_INTEGER).scatter) {
          if (!BOUNDARY_KINDS.has(item.kind as StructureKind) || !near(item)) continue;
          const each = seen.get(keyOf(item)) ?? { at: [], heights: [] };
          each.at.push(along);
          each.heights.push(item.y);
          seen.set(keyOf(item), each);
        }
      }
      expect(seen.size).toBeGreaterThanOrEqual(least);
      for (const [key, { at, heights }] of seen) {
        const [first, last] = [at[0] as number, at[at.length - 1] as number];
        expect(at, key).toHaveLength(last - first + 1);
        expect(Math.max(...heights) - Math.min(...heights), key).toBeLessThan(0.5);
      }
    },
  );
});

describe('nor does one hop onto a low sheet of another leg’s and off again — #4882', () => {
  it('so none comes, goes or moves by a metre for 50 m of riding on a bend of 14 m', () => {
    const profile = windingRoute(1_500, 60, 160);
    const last = new Map<string, { readonly along: number; readonly y: number }>();
    const moved: string[] = [];
    let seen = 0;
    for (let along = 1_510; along <= 1_560; along += 1) {
      for (const item of frameAt(profile, along).scatter) {
        if (!BOUNDARY_KINDS.has(item.kind as StructureKind)) continue;
        seen += 1;
        const key = keyOf(item);
        const was = last.get(key);
        last.set(key, { along, y: item.y });
        if (was === undefined) continue;
        if (was.along !== along - 1 || Math.abs(was.y - item.y) > 1) {
          moved.push(`${key} at ${String(along)} m`);
        }
      }
    }
    expect(moved).toStrictEqual([]);
    expect(seen).toBeGreaterThan(2_000);
  });
});

describe('nor onto the highest sheet where its own has risen — #4882', () => {
  it.each([
    ['under rows that slide, where it goes up and down with the coarse ones', true],
    ['on a ride, where the rows stand still — #4982', false],
  ] as const)('so a fence moves no further than its own ground, %s', (_name, slides) => {
    const profile = windingRoute(1_500, 80, 200);
    // Its own ground is 0.3 m to 2 m over the height it was planned at, and another leg's 5 m.
    const heights: number[] = [];
    let covered = 0;
    for (let along = 235; along <= 350; along += 1) {
      const frame = frameAt(profile, along, Number.MAX_SAFE_INTEGER, slides);
      const fence = frame.scatter.find(
        ({ kind, x, z }) => kind === 'fence' && Math.hypot(x + 16.8, z - 248) < 0.1,
      );
      if (fence === undefined) throw new Error(`no fence at ${String(along)} m`);
      heights.push(fence.y);
      if (groundHeightReader(frame.terrain.mesh)(fence.x, fence.z) - fence.y > 2) covered += 1;
    }
    const steps = heights.slice(1).map((y, index) => Math.abs(y - (heights[index] as number)));
    expect(Math.max(...steps)).toBeLessThan(slides ? 2.25 : 0.2);
    // The controls: the other leg lies over it throughout, and under rows that slide its own ground does move.
    expect(covered).toBe(heights.length);
    if (slides) expect(Math.max(...steps)).toBeGreaterThan(1);
  });
});

describe('nothing is planted deeper inside a bend by the finish than its ground reaches — #4882', () => {
  it('so nothing beside the last 150 m is there, gone and there again', () => {
    const profile = windingRoute(1_500, 45, 160);
    const finish = Math.floor(profile.totalDistance);
    // A conifer 9 m before the finish and 20 m inside was gone every other metre.
    const odometers = Array.from({ length: 151 }, (_, index) => finish - 150 + index);
    expect(goneAndBack(profile, odometers, () => true)).toStrictEqual([]);
  });
});

describe('scenery that leaves a frame and comes back — #4789', () => {
  it.each([
    ['a 4 % hairpin of 40 m', hairpinRoute(40), 250, 310],
    ['a 4 % hairpin of 25 m', hairpinRoute(25), 235, 315],
    ['a winding road', windingRoute(1_500), 365, 415],
    ['a winding road, further on', windingRoute(1_500), 1_080, 1_120],
  ] as const)('is never gone for want of ground under it on %s', (_name, profile, from, to) => {
    for (const { item, along, gone } of blinks(profile, from, to, 5)) {
      for (let at = along; at < along + gone; at += 1) {
        expect(overGround(frameAt(profile, at), item), `${item.kind} at ${String(at)} m`).toBe(
          true,
        );
      }
    }
  });

  const STRETCH_METRES = 150;
  /** The whole of `profile`, a stretch at a time and a frame over, so an item gone at a cut is seen on both sides of it. */
  const wholeOf = (name: string, profile: RouteProfile) => {
    const stretches = Math.ceil(profile.totalDistance / STRETCH_METRES);
    return Array.from({ length: stretches }, (_, index) => {
      const from = index * STRETCH_METRES;
      const to = Math.min(from + STRETCH_METRES + 1, Math.floor(profile.totalDistance));
      return [name, from, to, profile] as const;
    });
  };

  /** How much further than a stretch its frames go: an item gone for five at a cut is seen on both sides of it. */
  const OVER_METRES = 6;
  const RUNG_STRETCH_METRES = 100;
  const rungs = [
    ...new Set([...QUALITY_LADDER, ...REALISTIC_LADDER].map(({ scatterItems }) => scatterItems)),
  ];

  const roads = [
    ['a 4 % hairpin of 25 m', hairpinRoute(25)],
    ['a 4 % hairpin of 40 m', hairpinRoute(40)],
    ['a winding road', windingRoute(1_500)],
  ] as const;

  /** Holds that nothing `at` gives for one place is missing from the next five or fewer and back. */
  const holdsSteady = (
    from: number,
    to: number,
    budget: number,
    at: (along: number) => readonly ScatterItem[],
  ): void => {
    const last = new Map<string, number>();
    for (let along = from; along <= to; along += 1) {
      const natural = at(along);
      const where = `at ${String(along)} m with a budget of ${String(budget)}`;
      expect(natural.length, where).toBeLessThanOrEqual(budget);
      for (const item of natural) {
        const key = keyOf(item);
        const was = last.get(key);
        last.set(key, along);
        // Gone for longer than five is a road that has turned away and back.
        const gone = was === undefined ? 0 : along - 1 - was;
        if (gone > 0 && gone <= 5) expect.fail(`${key} gone for ${String(gone)}, ${where}`);
      }
    }
  };

  // Every rung over the whole of each road, before what stands on it takes any
  // of it away; and what a frame draws of it, below, at the rungs in turn.
  it.each(
    roads.flatMap(([name, profile]) => rungs.map((budget) => [name, budget, profile] as const)),
  )(
    'is no tree, shrub, rock or post placed on %s with a budget of %d — #4833',
    (_name, budget, profile) => {
      const origin = corridorOrigin(profile);
      const seed = scatterSeed(profile);
      holdsSteady(0, Math.floor(profile.totalDistance), budget, (along) =>
        scatterAt(profile, origin, seed, along - VIEW_BEHIND_METRES, along + VIEW_AHEAD_METRES, {
          maxItems: budget,
          riderMetres: along,
        }),
      );
    },
  );

  it.each(
    roads.flatMap(([name, profile]) =>
      Array.from(
        { length: Math.ceil(profile.totalDistance / RUNG_STRETCH_METRES) },
        (_, index) =>
          [
            name,
            index * RUNG_STRETCH_METRES,
            Math.min((index + 1) * RUNG_STRETCH_METRES, Math.floor(profile.totalDistance)),
            rungs[index % rungs.length] as number,
            profile,
          ] as const,
      ),
    ),
  )(
    'nor in a frame, on %s from %d m to %d m with a budget of %d, a village’s trees among them — #4833',
    (_name, from, to, budget, profile) => {
      holdsSteady(from, to + OVER_METRES, budget, (along) =>
        frameAt(profile, along, budget).scatter.filter(({ kind }) =>
          (SCATTER_KINDS as readonly string[]).includes(kind),
        ),
      );
    },
  );

  it('is asked at more rungs than two', () => {
    expect(rungs.length).toBeGreaterThan(2);
  });

  // A case a rung, for time (#5173): what a road carries with no budget is one
  // answer for every rung, so it is counted once.
  const BUDGET_PLACES = Array.from({ length: 80 }, (_, index) => index * 10);
  const tightest = hairpinRoute(25);
  const placedAt = (along: number, most: number): number =>
    frameAt(tightest, along, most).scatter.filter(({ kind }) =>
      (SCATTER_KINDS as readonly string[]).includes(kind),
    ).length;
  const unbudgeted = new Map<number, number>();
  const unbudgetedAt = (along: number): number => {
    const known = unbudgeted.get(along) ?? placedAt(along, Number.MAX_SAFE_INTEGER);
    unbudgeted.set(along, known);
    return known;
  };

  it.each(rungs)(
    'meets a budget of %d on those roads, so the test above asks something',
    (budget) => {
      const over = BUDGET_PLACES.filter((along) => unbudgetedAt(along) > budget);
      expect(over.length).toBeGreaterThan(20);
      // And it is spent, where there is more than it: not a rule kept by drawing little.
      const spent = over.reduce((sum, along) => sum + placedAt(along, budget), 0) / over.length;
      expect(spent).toBeGreaterThan(budget * 0.85);
    },
  );

  it.each([
    ...wholeOf('a 4 % hairpin of 25 m', hairpinRoute(25)),
    ...wholeOf('a 4 % hairpin of 40 m', hairpinRoute(40)),
    ...wholeOf('a winding road', windingRoute(1_500)),
  ])(
    'for exactly one frame is nothing at all, on %s from %d m to %d m',
    (_name, from, to, profile) => {
      const gone = blinks(profile, from, to, 1);
      expect(gone.map(({ item, along }) => `${item.kind} at ${String(along)} m`)).toEqual([]);
      // Non-vacuity: there is plenty in them to go.
      const { scatter } = frameAt(profile, from);
      expect(scatter.length).toBeGreaterThan(20);
    },
  );
});
