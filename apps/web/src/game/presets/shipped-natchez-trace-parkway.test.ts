// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Natchez Trace Parkway preset (its Tennessee section, from about
 * milepost 437 south to about milepost 408) as the game reads it — #4341,
 * ADR 0112 D-11 row 6.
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

const ID = presetRouteId('natchez-trace-parkway');

describe('the Natchez Trace Parkway preset — #4341', () => {
  it('is offered by its real name, with the flat or rolling routes, and has no trainer segment', async () => {
    const cards = await loadBuiltInPresets();
    const ours = cards.filter((card) => card.route.id === ID || card.segmentOf === ID);
    expect(ours.map((card) => [card.route.name, card.group, card.segmentOf])).toStrictEqual([
      ['Natchez Trace Parkway, Tennessee', 'flat-or-rolling', undefined],
    ]);
  });

  it('runs the 29 miles between the two mileposts, about 47 km', async () => {
    const cards = await loadBuiltInPresets();
    const card = cards.find((each) => each.route.id === ID);
    expect(card?.route.profile.loop).toBe(false);
    expect(card?.route.profile.totalDistance).toBeGreaterThan(45_000);
    expect(card?.route.profile.totalDistance).toBeLessThan(49_000);
  });
});
