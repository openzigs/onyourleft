// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `light-witness.ts` — #4845: which change of a building is another mark, and
 * which is none.
 */

import { describe, expect, it } from 'vitest';

import type { FootprintPlan } from './footprint-buildings';
import { LIGHT_SQUARE_METRES } from './light-file';
import { buildingsMark, FIRST_HOUSE_MARK, PLANT_MARK, standingMark } from './light-witness';
import { mappedBuildingsOf } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import { standingPlan } from './stored-light-testing';

/** A sun whose shadows are as long as what throws them is tall. */
const SUN = { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 };

/** The mark of the square at the origin among `plans`. */
const marked = (plans: readonly FootprintPlan[], ix = 0, iz = 0): number =>
  buildingsMark(mappedBuildingsOf(plans), SUN, ix, iz);

const HERE = standingPlan(30, 30);

describe('the mark of the buildings that shade a square', () => {
  it('is none with no building, and is a number of sixteen bits', () => {
    expect(marked([])).toBe(0);
    const many = Array.from({ length: 40 }, (_, at) => standingPlan(at, at, 10 + at));
    const mark = marked(many);
    expect(mark).toBeGreaterThan(0);
    expect(mark).toBeLessThan(2 ** 16);
    expect(Number.isInteger(mark)).toBe(true);
  });

  it('is the same for the same buildings, whatever order they and their corners come in', () => {
    const other = standingPlan(10, 50, 6);
    expect(marked([HERE, other])).toBe(marked([other, HERE]));
    const outline = Array.from(HERE.footprint);
    const turned = {
      ...HERE,
      footprint: Float32Array.from([...outline.slice(2), ...outline.slice(0, 2)]),
    };
    expect(marked([turned])).toBe(marked([HERE]));
  });

  it.each([
    ['gone', []],
    ['joined by a new one', [HERE, standingPlan(50, 50)]],
    ['moved two metres', [standingPlan(32, 30)]],
    ['a storey taller', [standingPlan(30, 30, 13)]],
    ['a metre wider', [standingPlan(30, 30, 10, 11)]],
    ['lifted off the ground', [{ ...HERE, base: HERE.base + 3 }]],
  ])('is another where a building is %s', (_, plans) => {
    expect(marked(plans)).not.toBe(marked([HERE]));
  });

  it('is of what throws shade, and of nothing a building is painted or drawn as', () => {
    const drawn = { ...HERE, storeys: 9, dormers: 4, porch: true, steeple: true };
    expect(marked([drawn])).toBe(marked([HERE]));
  });

  it('counts a building in the squares its own shadow is long enough to reach, on every side', () => {
    // Ten metres tall and wide: its corner is 7 metres from its middle, and its shadow 10 more.
    const low = [standingPlan(15, 15)];
    expect(marked(low, -1, 0)).toBe(marked(low));
    expect(marked(low, 0, -1)).toBe(marked(low));
    expect(marked(low, 1, 0)).toBe(0);
    expect(marked(low, 0, 1)).toBe(0);
    // A tower shades the square after next too.
    const tower = [standingPlan(15, 15, 2 * LIGHT_SQUARE_METRES)];
    expect(marked(tower, 2, 0)).toBe(marked(tower));
    expect(marked(tower, 2, 0)).not.toBe(0);
    expect(marked(tower, 4, 0)).toBe(0);
  });
});

describe('the mark of a house a frame places', () => {
  const HOUSE: ScatterItem = {
    kind: 'building',
    x: 10,
    y: 0,
    z: 10,
    rotation: 1,
    scale: 1,
    variant: 0,
    house: 2,
  };

  it('is one byte, and neither none nor a plant’s', () => {
    for (let house = 0; house < 600; house += 1) {
      const mark = standingMark({ ...HOUSE, house }) as number;
      expect(mark).toBeGreaterThanOrEqual(FIRST_HOUSE_MARK);
      expect(mark).toBeLessThanOrEqual(255);
    }
    expect(FIRST_HOUSE_MARK).toBeGreaterThan(PLANT_MARK);
  });

  it.each([
    ['another model', { house: 3 }],
    ['no model', { house: undefined as unknown as number }],
    ['another kind', { kind: 'barn' }],
    ['another front', { variant: 1 }],
    ['another size', { scale: 1.1 }],
    ['turned about', { rotation: 1 + Math.PI }],
    ['facing the other way across', { rotation: Math.PI - 1 }],
    ['facing the other way along', { rotation: -1 }],
  ] as const)('is another for %s', (_, change) => {
    expect(standingMark({ ...HOUSE, ...change })).not.toBe(standingMark(HOUSE));
  });

  it('is the same however it is painted, and a whole turn on', () => {
    expect(standingMark({ ...HOUSE, paint: 7, y: 3 })).toBe(standingMark(HOUSE));
    expect(standingMark({ ...HOUSE, rotation: 1 + 2 * Math.PI })).toBe(standingMark(HOUSE));
  });

  it.each(['wall', 'hedge', 'fence', 'signpost', 'tree-broadleaf', 'rock'] as const)(
    'is none for a %s',
    (kind) => {
      expect(standingMark({ ...HOUSE, kind })).toBeUndefined();
    },
  );
});
