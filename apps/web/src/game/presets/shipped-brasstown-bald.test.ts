// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Brasstown Bald preset (Jacks Gap up to the car park below the summit)
 * as the game reads it — #4342, ADR 0112 D-11 row 7.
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

const ID = presetRouteId('brasstown-bald');

describe('the Brasstown Bald preset — #4342', () => {
  it('is offered by its real name, with the climbs, and has no trainer segment', async () => {
    const cards = await loadBuiltInPresets();
    const ours = cards.filter((card) => card.route.id === ID || card.segmentOf === ID);
    expect(ours.map((card) => [card.route.name, card.group, card.segmentOf])).toStrictEqual([
      ['Brasstown Bald', 'climb', undefined],
    ]);
  });

  it('climbs about 4 km and over 400 m, with its steepest ramps kept as the heights give them', async () => {
    const cards = await loadBuiltInPresets();
    const profile = cards.find((each) => each.route.id === ID)?.route.profile;
    expect(profile?.loop).toBe(false);
    expect(profile?.totalDistance).toBeGreaterThan(3_500);
    expect(profile?.totalDistance).toBeLessThan(5_000);
    expect(profile?.totalAscent).toBeGreaterThan(400);
    // D-10.1, the owner's ruling: the ramps of about 20 % are ridden as they
    // are. A file smoothed or capped to suit a trainer would fail this.
    expect(Math.max(...(profile?.grades ?? []))).toBeGreaterThan(18);
  });
});
