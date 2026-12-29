// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { PreferenceStorage } from './hud/announce-preference';
import { DEFAULT_PACER_INTENSITY } from './pacer-choice';
import { companyKept, PACER_STORAGE_KEY, readPacerKept, writePacerKept } from './pacer-preference';

/** A `localStorage` stand-in, so a write is read back through the reader the chooser uses. */
function disk(text?: string): PreferenceStorage {
  const values = new Map<string, string>(text === undefined ? [] : [[PACER_STORAGE_KEY, text]]);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

const NONE = { on: false, intensity: String(DEFAULT_PACER_INTENSITY) };

describe('the pacer this device kept — #5057', () => {
  it('reads back what was written, on and off, as it was typed', () => {
    const store = disk();
    expect(writePacerKept(store, { on: true, intensity: '3.1' })).toBe(true);
    expect(readPacerKept(store)).toEqual({ on: true, intensity: '3.1' });
    expect(writePacerKept(store, { on: false, intensity: '3.1' })).toBe(true);
    expect(readPacerKept(store)).toEqual({ on: false, intensity: '3.1' });
  });

  it('keeps the last number a pacer could be made from, and never one that would refuse Ride', () => {
    const store = disk();
    writePacerKept(store, { on: true, intensity: '3.1' });
    for (const refused of ['70', '', 'fast']) {
      writePacerKept(store, { on: true, intensity: refused });
      expect(readPacerKept(store), refused).toEqual({ on: true, intensity: '3.1' });
    }
  });

  it.each([
    ['nothing kept', undefined],
    ['not JSON', '{'],
    ['null', 'null'],
    ['not an object', '3'],
    ['parts of the wrong kind', '{"on":"yes","intensity":3}'],
    ['a number no pacer rides at', '{"on":false,"intensity":"70"}'],
  ])('is off at the default with %s', (_name, text) => {
    expect(readPacerKept(disk(text))).toEqual(NONE);
  });

  it('never throws where the device refuses, and says it was not kept', () => {
    const refuse = (): never => {
      throw new DOMException('blocked', 'SecurityError');
    };
    const refusing: PreferenceStorage = { getItem: refuse, setItem: refuse };
    expect(readPacerKept(refusing)).toEqual(NONE);
    expect(readPacerKept(undefined)).toEqual(NONE);
    expect(writePacerKept(refusing, { on: true, intensity: '3' })).toBe(false);
    expect(writePacerKept(undefined, { on: true, intensity: '3' })).toBe(false);
  });
});

describe('which of the two the chooser opens with — #5057', () => {
  it.each([
    // pacer, group, offered
    [false, false, true, undefined],
    [true, false, true, 'pacer'],
    [false, true, true, 'group'],
    [true, true, true, 'group'],
    // The group not offered: the pacer the rider chose instead, and else the group's own setting.
    [true, true, false, 'pacer'],
    [false, true, false, 'group'],
  ] as const)('pacer %s, group %s, offered %s: %s', (pacer, group, offered, opens) => {
    expect(companyKept(pacer, group, offered)).toBe(opens);
  });
});
