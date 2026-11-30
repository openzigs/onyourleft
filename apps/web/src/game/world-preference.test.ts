// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';

import { deviceStorage, type PreferenceStorage } from './hud/announce-preference';
import {
  readRealisticWorldChoice,
  REALISTIC_WORLD_STORAGE_KEY,
  writeRealisticWorldChoice,
} from './world-preference';

/** A `localStorage` stand-in, so a write can be read back through the same reader a ride uses. */
function disk(): PreferenceStorage & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe('whether this device chose the realistic world — #475', () => {
  it('reads back what was written, both ways, under its own key', () => {
    const store = disk();
    expect(writeRealisticWorldChoice(store, true)).toBe(true);
    expect(readRealisticWorldChoice(store)).toBe(true);
    expect([...store.values.keys()]).toEqual([REALISTIC_WORLD_STORAGE_KEY]);
    expect(writeRealisticWorldChoice(store, false)).toBe(true);
    expect(readRealisticWorldChoice(store)).toBe(false);
  });

  it('reports a device with no storage, or one that refuses, as not keeping it', () => {
    expect(writeRealisticWorldChoice(undefined, false)).toBe(false);
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(writeRealisticWorldChoice(refusing, false)).toBe(false);
    // …and a refused "stylised" is not a choice made: the device rides the default.
    expect(readRealisticWorldChoice(refusing)).toBe(true);
  });
});

describe('the realistic world is the default, and a stored "stylised" is kept — #3523', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('chooses the realistic world for a device that stored nothing', () => {
    expect(readRealisticWorldChoice(disk())).toBe(true);
  });

  it('keeps a stored stylised choice, as the one stored value that means "no"', () => {
    const store = disk();
    store.values.set(REALISTIC_WORLD_STORAGE_KEY, 'off');
    expect(readRealisticWorldChoice(store)).toBe(false);
    store.values.set(REALISTIC_WORLD_STORAGE_KEY, 'on');
    expect(readRealisticWorldChoice(store)).toBe(true);
    // A value this module never wrote is not a choice either way: the default.
    store.values.set(REALISTIC_WORLD_STORAGE_KEY, 'maybe');
    expect(readRealisticWorldChoice(store)).toBe(true);
  });

  it('stores "stylised" distinctly from "never chosen"', () => {
    const store = disk();
    writeRealisticWorldChoice(store, false);
    expect(store.values.get(REALISTIC_WORLD_STORAGE_KEY)).toBe('off');
    expect(readRealisticWorldChoice(store)).toBe(false);
  });

  it('reads the default for a device with no storage, or one that cannot be read', () => {
    expect(readRealisticWorldChoice(undefined)).toBe(true);
    const unreadable: PreferenceStorage = {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => undefined,
    };
    expect(readRealisticWorldChoice(unreadable)).toBe(true);
  });

  it('reads back through the device storage a ride reads, both ways', () => {
    // The path `GameView` and Settings use: `deviceStorage()`, which is the
    // browser's own `localStorage`, not a stand-in.
    expect(readRealisticWorldChoice(deviceStorage())).toBe(true);
    expect(writeRealisticWorldChoice(deviceStorage(), false)).toBe(true);
    expect(localStorage.getItem(REALISTIC_WORLD_STORAGE_KEY)).toBe('off');
    expect(readRealisticWorldChoice(deviceStorage())).toBe(false);
    expect(writeRealisticWorldChoice(deviceStorage(), true)).toBe(true);
    expect(readRealisticWorldChoice(deviceStorage())).toBe(true);
  });
});
