// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the gardens' shrubs a frame carries — #4385, `scene.ts`
 * §`gardenShrubsCarried` — on shrubs placed by hand beside a road that runs
 * north from the rider at the origin, so a place's `z` is how far ahead it is.
 * `lot-gardens.test.ts` reads the same rule back through `sceneFrame`.
 */

import { describe, expect, it } from 'vitest';

import type { ScatterItem } from './scatter';
import { GARDEN_SHRUB_BEHIND_METRES, GARDEN_SHRUBS_CARRIED, gardenShrubsCarried } from './scene';

const RIDER = { x: 0, z: 0 } as const;

const item = (
  kind: ScatterItem['kind'],
  z: number,
  extra: Partial<ScatterItem> = {},
): ScatterItem => ({
  kind,
  x: 9,
  y: 0,
  z,
  rotation: 0,
  scale: 1,
  variant: 0,
  setting: 'garden',
  ...extra,
});

const carriedOf = (planted: readonly ScatterItem[]): readonly ScatterItem[] => [
  ...gardenShrubsCarried(planted, RIDER, 0, 1),
];

/** Twenty shrubs ahead, one every 10 m from 10 m to 200 m. */
const AHEAD = Array.from({ length: 20 }, (_, at) => item('shrub', 10 * (at + 1)));

describe('the gardens’ shrubs a frame carries — #4385', () => {
  it('is the planted list itself where there are no more than it carries', () => {
    const few = [item('tree-broadleaf', 5), ...AHEAD.slice(0, GARDEN_SHRUBS_CARRIED)];
    expect(gardenShrubsCarried(few, RIDER, 0, 1)).toBe(few);
  });

  it('keeps the nearest sixteen in the planted order, and every tree', () => {
    const trees = [item('tree-broadleaf', 300), item('tree-broadleaf', -50)];
    const planted = [trees[0] as ScatterItem, ...[...AHEAD].reverse(), trees[1] as ScatterItem];
    expect(carriedOf(planted)).toEqual([
      trees[0],
      ...AHEAD.slice(0, GARDEN_SHRUBS_CARRIED).reverse(),
      trees[1],
    ]);
  });

  it('counts a shrub 15 m behind the rider as ahead, and one further back after every one ahead', () => {
    expect(GARDEN_SHRUB_BEHIND_METRES).toBe(15);
    // Just inside the line, and 20 to 40 m back: each nearer than the sixteenth ahead.
    const inside = item('shrub', -14);
    const behind = [item('shrub', -20), item('shrub', -30), item('shrub', -40)];
    const carried = carriedOf([...behind, inside, ...AHEAD]);
    expect(carried).toContain(inside);
    for (const shrub of behind) expect(carried).not.toContain(shrub);
    // The fifteen nearest ahead with it: the sixteenth, at 160 m, is further than all four.
    expect(carried).toEqual([inside, ...AHEAD.slice(0, GARDEN_SHRUBS_CARRIED - 1)]);
  });

  it('carries the shrubs behind where those ahead leave room', () => {
    const behind = [item('shrub', -40), item('shrub', -20), item('shrub', -30)];
    const ahead = AHEAD.slice(0, GARDEN_SHRUBS_CARRIED - 2);
    // Room for two of the three: the two nearest of them.
    expect(carriedOf([...behind, ...ahead])).toEqual([behind[1], behind[2], ...ahead]);
  });

  it('measures behind along the road’s direction, whichever way it runs', () => {
    // The same street with the road running south: what was ahead is behind.
    const carried = gardenShrubsCarried([item('shrub', -14), ...AHEAD], RIDER, 0, -1);
    // Only the shrub at -14 and the one 10 m "behind" are not behind; the rest make up the count, nearest first.
    expect([...carried].map((shrub) => shrub.z)).toEqual([
      -14,
      ...AHEAD.slice(0, GARDEN_SHRUBS_CARRIED - 1).map((shrub) => shrub.z),
    ]);
    expect(carriedOf([item('shrub', -14), ...AHEAD])).toHaveLength(GARDEN_SHRUBS_CARRIED);
  });

  it('of shrubs level at the sixteenth place keeps the first planted, and no more than sixteen', () => {
    // Twenty at one distance from the rider, either side of the road.
    const level = Array.from({ length: 20 }, (_, at) =>
      item('shrub', 30, { x: at % 2 === 0 ? 9 : -9, variant: at }),
    );
    expect(carriedOf(level)).toEqual(level.slice(0, GARDEN_SHRUBS_CARRIED));
  });

  it('never drops or counts a shrub that is not a garden’s', () => {
    const park = Array.from({ length: 6 }, (_, at) => item('shrub', 400 + at, { setting: 'park' }));
    // And one with no setting at all: the procedural world's.
    const unset: ScatterItem = {
      kind: 'shrub',
      x: 9,
      y: 0,
      z: 500,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
    const carried = carriedOf([...park, unset, ...AHEAD]);
    for (const shrub of [...park, unset]) expect(carried).toContain(shrub);
    expect(carried.filter((shrub) => shrub.setting === 'garden')).toEqual(
      AHEAD.slice(0, GARDEN_SHRUBS_CARRIED),
    );
    // And they do not count towards the sixteen: sixteen garden shrubs with them is under it.
    const under = [...park, ...AHEAD.slice(0, GARDEN_SHRUBS_CARRIED)];
    expect(gardenShrubsCarried(under, RIDER, 0, 1)).toBe(under);
  });

  it('hands back one list, rewritten by the next ask: nothing is made per frame', () => {
    const first = gardenShrubsCarried(AHEAD, RIDER, 0, 1);
    const kept = [...first];
    const second = gardenShrubsCarried([...AHEAD].reverse(), RIDER, 0, 1);
    expect(second).toBe(first);
    expect([...second]).toEqual([...kept].reverse());
    // A list longer than any before it is still answered: the scratch grows.
    const many = Array.from({ length: 700 }, (_, at) => item('shrub', at + 1));
    expect(carriedOf(many)).toEqual(many.slice(0, GARDEN_SHRUBS_CARRIED));
  });
});
