// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Chuckanut Drive preset (WA 11 from its Burlington end north to its
 * Fairhaven end in Bellingham) as the game reads it — #4345, ADR 0112 D-11
 * row 10.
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

const ID = presetRouteId('chuckanut-drive');

describe('the Chuckanut Drive preset — #4345', () => {
  it('is offered by its real name, with the flat or rolling routes, and has no trainer segment', async () => {
    const cards = await loadBuiltInPresets();
    const ours = cards.filter((card) => card.route.id === ID || card.segmentOf === ID);
    expect(ours.map((card) => [card.route.name, card.group, card.segmentOf])).toStrictEqual([
      ['Chuckanut Drive', 'flat-or-rolling', undefined],
    ]);
  });

  it('runs the 34 km of WA 11, a coastal road that stays below 100 m', async () => {
    const cards = await loadBuiltInPresets();
    const profile = cards.find((each) => each.route.id === ID)?.route.profile;
    expect(profile?.loop).toBe(false);
    expect(profile?.totalDistance).toBeGreaterThan(32_000);
    expect(profile?.totalDistance).toBeLessThan(36_000);
    expect(Math.max(...(profile?.elevations ?? []))).toBeLessThan(100);
  });
});
