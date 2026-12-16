// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's realistic page's field life, through the view — #3286: an
 * autumn frame in the pasture fixture draws its animals and its bales, read
 * off the view's own belt (`three-renderer.ts` §`fieldLifeStatsOf`); and
 * since #4388 that the belt's animals have bones and are moved to the frame's
 * own second of the ride's clock, in the same load.
 *
 * ⚠️ **A file of its own, run in the trees' nightly shard**, as the wreath's
 * is (`realistic-wreath.browser.spec.ts`): it was written into
 * `realistic.browser.spec.ts`, and #3283's moving cars took that shard's last
 * load first, so the two together were 8 loads where a shard may hold 7
 * (`nightly-split.test.ts`, #1698; docs/agents/ci.md §4c §"Four nightly
 * browser shards — #1698"). The trees' shard had one load to spare and the
 * fastest nightly readings.
 *
 * ⚠️ **On a 320 × 180 page** (`SIXTEENTH_PAGE`): the case reads counts, which
 * the canvas's size does not move.
 */

import { expect, test } from '@playwright/test';

import { REALISTIC_FIELD_LIFE_TRIANGLES } from '../src/game/realistic-budget';

import { NIGHTLY } from './nightly';
import { REALISTIC_LOAD_BUDGET_MS, ride, SIXTEENTH_PAGE } from './realistic-ride';

test.describe('the realistic page’s field life, through the view — #3286', { tag: NIGHTLY }, () => {
  test.use({ viewport: SIXTEENTH_PAGE });

  test('draws the pasture’s animals and, on a day in October, its bales', async ({ page }) => {
    test.setTimeout(2 * REALISTIC_LOAD_BUDGET_MS);
    // Inside the pasture fixture's meadow and farmland, held where animals
    // stand near enough for their near level (#4388); the people off.
    const october = await ride(
      page,
      '?ladder=0&panel=0&seconds=1&town=pasture&at=1680&clock=47&date=2026-10-15&levers=-people',
    );
    const fieldLife = october.page.fieldLife;
    console.log(`#3286 town=pasture at=1680 on 15 October: ${JSON.stringify(fieldLife)}`);
    // The belt reads the pieces the frame carried and the season the view was
    // told by `setSeason`: it draws none if either is not handed on, and no
    // bale if the season is not.
    expect(fieldLife?.animals ?? 0).toBeGreaterThan(0);
    expect(fieldLife?.bales ?? 0).toBeGreaterThan(0);
    expect(fieldLife?.triangles ?? 0).toBeGreaterThan(0);
    expect(fieldLife?.triangles ?? 0).toBeLessThanOrEqual(REALISTIC_FIELD_LIFE_TRIANGLES);
    // #4388: the committed file's rigs reached the belt through three's own
    // loader, so its near animals have bones; and the view handed the belt
    // the frame's own second of the ride's clock, which `clock` names on a
    // held page.
    expect(fieldLife?.rigged ?? 0).toBeGreaterThan(0);
    expect(fieldLife?.rigged).toBe(fieldLife?.near);
    expect(fieldLife?.clock).toBe(47);
  });
});
