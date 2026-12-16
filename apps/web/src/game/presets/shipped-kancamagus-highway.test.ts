// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Kancamagus Highway preset (NH 112 from Conway west over Kancamagus
 * Pass to Lincoln) as the game reads it — #4344, ADR 0112 D-11 row 9.
 *
 * Read through `loadBuiltInPresets()` with no argument, so through the same
 * `import.meta.glob` the chooser reads: a file the loader quietly leaves out
 * (a name the format refuses, a length off its points) fails here, where
 * `presets.test.ts`'s directory listing would still pass it. It reads the
 * real file's shape and the profile the ride is given, as D-6.4 allows, and
 * draws nothing.
 */

import { describe, expect, it } from 'vitest';

import { presetRouteId } from '@onyourleft/store';

import { loadBuiltInPresets } from './presets';

const ID = presetRouteId('kancamagus-highway');

describe('the Kancamagus Highway preset — #4344', () => {
  it('is offered by its real name, with the flat or rolling routes, and has no trainer segment', async () => {
    const cards = await loadBuiltInPresets();
    const ours = cards.filter((card) => card.route.id === ID || card.segmentOf === ID);
    expect(ours.map((card) => [card.route.name, card.group, card.segmentOf])).toStrictEqual([
      ['Kancamagus Highway', 'flat-or-rolling', undefined],
    ]);
  });

  it('runs about 55 km from Conway to Lincoln, over the pass at about 870 m', async () => {
    const cards = await loadBuiltInPresets();
    const profile = cards.find((each) => each.route.id === ID)?.route.profile;
    expect(profile?.loop).toBe(false);
    expect(profile?.totalDistance).toBeGreaterThan(53_000);
    expect(profile?.totalDistance).toBeLessThan(57_000);
    // The pass, 2,855 ft: the one summit of a road otherwise rolling.
    expect(Math.max(...(profile?.elevations ?? []))).toBeGreaterThan(850);
    expect(Math.max(...(profile?.elevations ?? []))).toBeLessThan(890);
  });
});
