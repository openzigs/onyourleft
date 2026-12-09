// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Whether an *Advanced* disclosure is open, kept on this device — #3641.
 *
 * Through a `Map`-backed `Storage` double for each case, so one case's choice
 * cannot leak into the next, and every read is a fresh read of the store —
 * the path a newly mounted `AdvancedOptions` takes.
 */

import { describe, expect, it } from 'vitest';

import type { PreferenceStorage } from '../game/hud/announce-preference';
import {
  ADVANCED_OPEN_STORAGE_KEY,
  readAdvancedOpen,
  writeAdvancedOpen,
} from './advanced-preference';

function memoryStorage(
  initial?: string,
): PreferenceStorage & { readonly rows: Map<string, string> } {
  const rows = new Map<string, string>();
  if (initial !== undefined) rows.set(ADVANCED_OPEN_STORAGE_KEY, initial);
  return {
    rows,
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      rows.set(key, value);
    },
  };
}

describe('the Advanced disclosures’ open state (#3641)', () => {
  it('is closed until the rider opens one', () => {
    const storage = memoryStorage();
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
    expect(readAdvancedOpen(storage, 'settings-ride-screen')).toBe(false);
  });

  it('reads back open through a fresh read of the same storage, and only for that id', () => {
    const storage = memoryStorage();
    expect(writeAdvancedOpen(storage, 'pre-ride', true)).toBe(true);
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(true);
    expect(readAdvancedOpen(storage, 'settings-look-and-sound')).toBe(false);
    expect(JSON.parse(storage.rows.get(ADVANCED_OPEN_STORAGE_KEY) ?? '')).toEqual({
      'pre-ride': true,
    });
  });

  it('is kept in the storage it was handed, not anywhere another storage can see', () => {
    const one = memoryStorage();
    const other = memoryStorage();
    writeAdvancedOpen(one, 'pre-ride', true);
    expect(readAdvancedOpen(other, 'pre-ride')).toBe(false);
  });

  it('removes the id on close rather than storing false, and keeps the others', () => {
    const storage = memoryStorage();
    writeAdvancedOpen(storage, 'pre-ride', true);
    writeAdvancedOpen(storage, 'settings-ride-screen', true);
    expect(writeAdvancedOpen(storage, 'pre-ride', false)).toBe(true);
    expect(JSON.parse(storage.rows.get(ADVANCED_OPEN_STORAGE_KEY) ?? '')).toEqual({
      'settings-ride-screen': true,
    });
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
    expect(readAdvancedOpen(storage, 'settings-ride-screen')).toBe(true);
  });

  it.each([
    ['garbage JSON', '{not json'],
    ['null', 'null'],
    ['an array', '["pre-ride"]'],
    ['a value that is not true', '{"pre-ride":"yes"}'],
    ['a number', '1'],
  ])('reads %s as closed, without throwing', (_what, stored) => {
    expect(readAdvancedOpen(memoryStorage(stored), 'pre-ride')).toBe(false);
  });

  it('keeps a choice over a stored value it cannot read', () => {
    const storage = memoryStorage('{not json');
    expect(writeAdvancedOpen(storage, 'pre-ride', true)).toBe(true);
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(true);
  });

  it('reads closed from a store whose read throws', () => {
    const storage: PreferenceStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
    };
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
  });

  it('says false when the device refuses the write, and remembers nothing', () => {
    const storage = memoryStorage();
    const refusing: PreferenceStorage = {
      getItem: storage.getItem,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(writeAdvancedOpen(refusing, 'pre-ride', true)).toBe(false);
    expect(readAdvancedOpen(refusing, 'pre-ride')).toBe(false);
  });

  it('works with no storage at all, and remembers nothing', () => {
    expect(writeAdvancedOpen(undefined, 'pre-ride', true)).toBe(false);
    expect(readAdvancedOpen(undefined, 'pre-ride')).toBe(false);
  });
});
