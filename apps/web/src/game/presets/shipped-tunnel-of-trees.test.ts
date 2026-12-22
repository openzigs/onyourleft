// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Tunnel of Trees preset (M-119, Harbor Springs to Cross Village) as the
 * game reads it — #4340, ADR 0112 D-11 row 5.
 *
 * Read through `loadBuiltInPresets()` with no argument, so through the same
 * `import.meta.glob` the chooser reads: a file the loader quietly leaves out
 * (a name the format refuses, a length off its points) fails here, where
 * `presets.test.ts`'s directory listing would still pass it. It reads the
 * real file's shape only, as D-6.4 allows, and draws nothing.
 */

import { describe, expect, it } from 'vitest';

import { presetRouteId } from '@onyourleft/store';

import { loadBuiltInPresets } from './presets';

const ID = presetRouteId('tunnel-of-trees');

describe('the Tunnel of Trees preset — #4340', () => {
  it('is offered by its real name, with the flat or rolling routes, and has no trainer segment', async () => {
    const cards = await loadBuiltInPresets();
    const ours = cards.filter((card) => card.route.id === ID || card.segmentOf === ID);
    expect(ours.map((card) => [card.route.name, card.group, card.segmentOf])).toStrictEqual([
      ['Tunnel of Trees, M-119', 'flat-or-rolling', undefined],
    ]);
  });

  it('runs the length of the shore road between the two towns, 32 to 37 km', async () => {
    const cards = await loadBuiltInPresets();
    const card = cards.find((each) => each.route.id === ID);
    expect(card?.route.profile.loop).toBe(false);
    expect(card?.route.profile.totalDistance).toBeGreaterThan(32_000);
    expect(card?.route.profile.totalDistance).toBeLessThan(37_000);
  });
});
