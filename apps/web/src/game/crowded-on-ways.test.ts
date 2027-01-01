// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the buildings along a way out of a junction give their place to
 * another — #4928, `scene.ts` §`crowdedOnWays`. Two that stand in each other's
 * place, on ground that falls away under both, keep one of the two.
 */

import { describe, expect, it } from 'vitest';

import type { ScatterItem } from './scatter';
import { crowdedOnWays } from './scene';

const barn = (x: number): ScatterItem => ({
  kind: 'barn',
  x,
  y: 0,
  z: 0,
  scale: 1,
  rotation: 0,
  variant: 0,
});

/** The first by place, the one of the two that is kept where both could stand. */
const WEST = barn(0);
const EAST = barn(4);
/** And one in nobody's place. */
const APART = barn(200);

/**
 * A frame's ground that falls away under every barn, so a crowded one is left
 * out, and that is drawn only under those of `drawnUnder`.
 */
function frameOver(drawnUnder: readonly ScatterItem[]) {
  return (asked: readonly ScatterItem[], crowded: ReadonlySet<ScatterItem>) =>
    asked.filter((item) => drawnUnder.includes(item) && !crowded.has(item));
}

describe('two buildings in one place along a way out — #4928', () => {
  const items = [EAST, APART, WEST];
  const standing = (drawnUnder: readonly ScatterItem[]): readonly ScatterItem[] => {
    const stands = frameOver(drawnUnder);
    return stands(
      items,
      crowdedOnWays(items, stands, () => true),
    );
  };

  it('keeps one of the two where the ground is drawn under both', () => {
    expect(standing([WEST, EAST, APART])).toEqual([APART, WEST]);
  });

  it('keeps the other where the first is past the ground the frame draws', () => {
    expect(standing([EAST, APART])).toEqual([EAST, APART]);
    expect(standing([WEST, APART])).toEqual([APART, WEST]);
  });

  it('and crowds none that is not along a way out', () => {
    const stands = frameOver(items);
    expect(crowdedOnWays(items, stands, () => false).size).toBe(0);
  });
});
