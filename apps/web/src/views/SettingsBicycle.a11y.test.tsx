// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Settings WITH a port for the bicycle's paint — #5046, for
 * `SettingsKit.a11y.test.tsx`' reason: the route walk renders Settings with no
 * port, where the choice is absent, so it is audited here, in the real shell
 * at the real route, before and after a save.
 */

import { athleteId as toAthleteId, BICYCLE_PAINTS, type BicyclePaint } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { AthleteBicyclePaintPort } from '../athlete/bicycle-paint-port';
import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import { AppShell } from '../shell/AppShell';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { BICYCLE_WORDS } from './settings/BicyclePanel';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

const PORT: AthleteBicyclePaintPort = {
  athleteId: toAthleteId('athlete-a'),
  store: {
    setAthleteBicyclePaint: (id, bicyclePaint) =>
      Promise.resolve({ id, displayName: 'You', createdAt: 0 as never, bicyclePaint }),
  },
};

/** Each paint's two colours, the frame's then its panels', as literals: the conversion is under test too. */
const SWATCHES: Readonly<Record<BicyclePaint, readonly [string, string]>> = {
  'green-white': ['rgb(12, 66, 48)', 'rgb(229, 229, 226)'],
  'black-green': ['rgb(35, 35, 36)', 'rgb(24, 150, 92)'],
  'white-green': ['rgb(229, 229, 226)', 'rgb(24, 150, 92)'],
};

function expectClean(where: string): void {
  const violations = auditAccessibility(document);
  expect(violations.length === 0 ? '' : `${where}\n${formatViolations(violations)}`).toBe('');
}

describe('Settings with a port for the bicycle’s paint — #5046', () => {
  it('names each paint, says what it changes, and passes the audit before and after a save', async () => {
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell
        capabilities={{ bluetooth: undefined, secureContext: true }}
        athleteBicycle={PORT}
      />,
    );
    await settle();

    const radios = queryAll<HTMLInputElement>(document.body, 'input[name="oyl-bicycle"]');
    expect(radios.map((radio) => radio.value)).toEqual([...BICYCLE_PAINTS]);
    // Told apart by name: the swatch is hidden, so the name is all the reader is given.
    expect(radios.map(accessibleName)).toEqual(
      BICYCLE_PAINTS.map((paint: BicyclePaint) => BICYCLE_WORDS.names[paint]),
    );
    for (const radio of radios) {
      const swatch = radio.closest('label')?.querySelector('.oyl-bicycle__swatch');
      expect(swatch?.getAttribute('aria-hidden')).toBe('true');
      expect(
        [...(swatch?.children ?? [])].map((half) => getComputedStyle(half).backgroundColor),
        radio.value,
      ).toEqual(SWATCHES[radio.value as BicyclePaint]);
    }
    const group = radios[0]?.closest('fieldset');
    expect(group?.querySelector('legend')?.textContent).toBe(BICYCLE_WORDS.legend);
    const described = document.getElementById(group?.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe(BICYCLE_WORDS.realisticOnly);
    // Native radios of one name, in the tab order: the arrow keys are the platform's.
    for (const radio of radios) expect([radio.type, radio.tabIndex]).toEqual(['radio', 0]);
    expectClean('Settings, with a bicycle port');

    await act(async () => {
      radios.find((radio) => radio.value === 'black-green')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(document.body.textContent).toContain(BICYCLE_WORDS.saved);
    expectClean('Settings, with a bicycle port, after a save');
  });
});
