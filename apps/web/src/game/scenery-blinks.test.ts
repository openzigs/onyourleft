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
 * What is read back is what the renderer draws: `sceneFrame(...).scatter`, a
 * metre at a time.
 *
 * ⚠️ **Two reasons an item still leaves a frame and comes back, and why each
 * must be**. The last test here holds that every item gone for exactly one
 * frame, over the whole of both hairpins and from 1 030 to 1 115 m of the
 * winding road, is gone for one of them. An item gone for longer, or on any
 * other road, it does not ask about:
 *
 * - **The budget** (`scatter.ts` §`thin`): a frame carries a fixed number of
 *   trees, shrubs, rocks and posts, chosen afresh from where the rider is and
 *   from nothing before it. The view takes items in at its far end and lets
 *   them go behind one at a time and not in pairs, so the last few places
 *   change hands and change back. While the number is fixed and nothing is
 *   remembered from the frame before, some item is always the last one in.
 *   #4833 is the rule that would cure it.
 * - **The corridor's two ends, for a wall, hedge or fence**: 60 m behind the
 *   rider and about 400 m ahead, this road's ground ends under a piece, and
 *   between a hairpin's legs the ground past that end is the other leg's,
 *   metres below. A piece with an end in the air is left out (`landform.ts`
 *   §`runAlong`, #4774's review), and the edge crosses it as the rider moves.
 *
 * Every scene is arithmetic: no OpenStreetMap data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { groundHeightReader } from './landform';
import { hairpinRoute, windingRoute } from './route-fixtures-testing';
import type { ScatterItem, StructureKind } from './scatter';
import { sceneFrame } from './scene';
import { BOUNDARY_KINDS, BOUNDARY_PIECE_METRES } from './settlements';
import { atStartLine } from './simulation';
import { CORRIDOR_DENSE_AHEAD_METRES, corridorOrigin, drawnRoadFrame } from './terrain';

type Frame = ReturnType<typeof sceneFrame>;

function frameAt(profile: RouteProfile, along: number, scatterItems?: number): Frame {
  const start = atStartLine(profile);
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
  const wholeOf = (
    name: string,
    profile: RouteProfile,
    least: readonly { readonly budget: number; readonly end: number }[],
  ) => {
    expect(least).toHaveLength(Math.ceil(profile.totalDistance / STRETCH_METRES));
    return least.map((each, index) => {
      const from = index * STRETCH_METRES;
      const to = Math.min(from + STRETCH_METRES + 1, Math.floor(profile.totalDistance));
      return [name, from, to, profile, each] as const;
    });
  };

  it.each([
    ...wholeOf('a 4 % hairpin of 25 m', hairpinRoute(25), [
      { budget: 4, end: 0 },
      { budget: 5, end: 2 },
      { budget: 4, end: 1 },
      { budget: 2, end: 0 },
      { budget: 0, end: 0 },
      { budget: 0, end: 0 },
    ]),
    ...wholeOf('a 4 % hairpin of 40 m', hairpinRoute(40), [
      { budget: 0, end: 0 },
      { budget: 0, end: 0 },
      { budget: 0, end: 1 },
      { budget: 0, end: 0 },
      { budget: 0, end: 0 },
      { budget: 0, end: 0 },
      { budget: 0, end: 0 },
    ]),
    ['a winding road', 1_030, 1_115, windingRoute(1_500), { budget: 3, end: 0 }] as const,
  ])(
    'for one frame is one the budget left out, or a piece of wall over the corridor’s end, on %s from %d m to %d m',
    (_name, from, to, profile, least) => {
      const seen = { budget: 0, end: 0 };
      for (const { item, along } of blinks(profile, from, to, 1)) {
        const where = `${item.kind} at ${String(along)} m`;
        if (!BOUNDARY_KINDS.has(item.kind as StructureKind)) {
          // The frame without a budget carries it, on the same ground.
          const all = frameAt(profile, along, Number.MAX_SAFE_INTEGER);
          expect(all.scatter.map(keyOf), where).toContain(keyOf(item));
          seen.budget += 1;
          continue;
        }
        const { centre } = frameAt(profile, along).corridor;
        const ends = [centre[0], centre[centre.length - 1]].map((point) =>
          point === undefined
            ? Number.POSITIVE_INFINITY
            : Math.hypot(point.x - item.x, point.z - item.z),
        );
        expect(Math.min(...ends), where).toBeLessThan(BOUNDARY_PIECE_METRES * 1.5);
        seen.end += 1;
      }
      // The controls: both reasons are met here, so neither is a rule about nothing.
      expect(seen.budget).toBeGreaterThanOrEqual(least.budget);
      expect(seen.end).toBeGreaterThanOrEqual(least.end);
    },
  );
});
