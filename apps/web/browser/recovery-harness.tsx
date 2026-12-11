// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Instance screen's recovery (#3742) in the pinned Chromium: the real
 * `InstanceView` and the real theme over the scripted port in
 * `src/instance/testing.ts`, so `recovery.browser.spec.ts` can MEASURE what
 * jsdom cannot — every control's target, and that nothing overflows a phone.
 *
 * `?state=` picks the instance the screen meets:
 *
 * - `connect` (the default): no instance yet; *Recover my account* answers a
 *   sign-in with ten new codes, so the spec walks to the codes panel;
 * - `nudge`: signed in with one device and no address — the nudge, and the
 *   recovery addresses with none;
 * - `addresses`: signed in with an address in its first week and one
 *   established, the longest an address may be among them.
 *
 * The host is the shell's `main` with the Instance route's layout class
 * (#3650): connected, the screen is a list beside a section, whose panes the
 * shell's own padding holds.
 *
 * ⚠️ **What it does not prove**: anything about a real instance (that is
 * `src/instance/instance-port.recover.test.ts`), or a phone's WebView. The
 * page publishes `window.__oylRecovery` and asserts nothing.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import type { InstanceDevice, RecoveryAddress } from '../src/instance/instance-port';
import { scriptedInstance, type ScriptedInstanceOptions } from '../src/instance/testing';
import { InstanceView } from '../src/views/InstanceView';

import '../src/design/theme.css';
import '../src/design/tailwind.css';

declare global {
  interface Window {
    __oylRecovery?: { readonly ready: boolean; readonly errors: readonly string[] };
  }
}

/** Ten codes of the instance's own shape: four groups of four. */
const HARNESS_CODES: readonly string[] = Array.from(
  { length: 10 },
  (_, index) => `k7mq-x3ra-p9tz-wc${String(index).padStart(2, '0')}`,
);

const ONE_DEVICE: readonly InstanceDevice[] = [
  {
    publicKey: 'a1'.repeat(32),
    addedAt: 1_789_000_000,
    lastUsedAt: null,
    revokedAt: null,
    thisDevice: true,
  },
];

/** RFC 5321's longest address, 254 characters, with no break in it but the `@`. */
const LONGEST = `${'a'.repeat(64)}@${'b'.repeat(185)}.org`;

const ADDRESSES: readonly RecoveryAddress[] = [
  { address: LONGEST, confirmedAt: 1_790_000_000, heldUntil: 1_790_604_800, boundByKey: null },
  { address: 'rider@example.org', confirmedAt: 1_780_000_000, heldUntil: null, boundByKey: null },
];

const errors: string[] = [];

function optionsFor(state: string | null): ScriptedInstanceOptions {
  switch (state) {
    case 'nudge':
      return { connected: true, devices: ONE_DEVICE };
    case 'addresses':
      return { connected: true, addresses: ADDRESSES };
    default:
      return { recoverAnswer: { kind: 'connected', recoveryCodes: HARNESS_CODES } };
  }
}

try {
  const host = document.getElementById('recovery-main');
  if (host === null) throw new Error('no #recovery-main');
  const state = new URLSearchParams(location.search).get('state');
  createRoot(host).render(
    <StrictMode>
      <InstanceView
        port={scriptedInstance(optionsFor(state)).port}
        // #3650: once connected, the recovery addresses are in Your devices.
        selection={state === 'nudge' || state === 'addresses' ? 'devices' : undefined}
      />
    </StrictMode>,
  );
  window.__oylRecovery = { ready: true, errors };
} catch (error: unknown) {
  errors.push(error instanceof Error ? error.message : String(error));
  window.__oylRecovery = { ready: false, errors };
}
