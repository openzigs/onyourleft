// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The presets' session cache when a read fails after its files have loaded
 * and parsed — #4335 (PR #4352's review): a read that rejects is not kept,
 * so the next open of the game screen reads again. In a file of its own
 * because it makes the route profile throw, which no file that parses can.
 */

import { describe, expect, it, vi } from 'vitest';

import { fixtureLoopFile } from './fixture-testing';
import { loadBuiltInPresets } from './presets';

/** How many more route profiles throw before they are drawn again. */
const failing = vi.hoisted(() => ({ profiles: 0 }));

vi.mock('@onyourleft/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@onyourleft/domain')>();
  return {
    ...actual,
    routeProfile: (...args: Parameters<typeof actual.routeProfile>) => {
      if (failing.profiles > 0) {
        failing.profiles -= 1;
        throw new Error('the profile failed');
      }
      return actual.routeProfile(...args);
    },
  };
});

describe('loadBuiltInPresets after a read that rejects — #4335', () => {
  it('reads again on the next open, rather than keeping the failed answer', async () => {
    let loads = 0;
    const loaders = {
      './data/fixture-loop.json': () => {
        loads += 1;
        return Promise.resolve(fixtureLoopFile());
      },
    };
    failing.profiles = 1;
    await expect(loadBuiltInPresets(loaders)).rejects.toThrow('the profile failed');
    const again = await loadBuiltInPresets(loaders);
    expect(loads).toBe(2);
    expect(again.map((card) => card.route.id)).toStrictEqual(['preset:fixture-loop']);
    // ...and that answer, which did not fail, is kept.
    expect(await loadBuiltInPresets(loaders)).toBe(again);
    expect(loads).toBe(2);
  });
});
