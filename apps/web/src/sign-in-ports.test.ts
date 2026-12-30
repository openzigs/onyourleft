// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5059: what is built over a sign-in this device ALREADY holds, which the
 * shell never drops (`shell/offered.ts` hides what a view is handed). The
 * copy that opens in a browser builds none of it; every other build does.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { INSTANCE_SESSION_STORAGE_KEY } from './instance/instance-port';
import { writeInstanceAccount } from './instance/sign-in';
import { LOCAL_ATHLETE } from './local-athlete';
import { deviceReplanPort, deviceRoutingPort, signInStorage } from './sign-in-ports';

const ORIGIN = 'https://ride.example';
const parts = {
  store: () => ({}) as never,
  athleteId: LOCAL_ATHLETE,
  loadedFrom: { native: false, href: 'http://localhost/' },
  signingKey: () => Promise.reject(new Error('nothing here signs')),
};

function holdASignIn(): void {
  // jsdom has no WebCrypto, which both ports need.
  vi.stubGlobal('crypto', { subtle: {} });
  writeInstanceAccount(localStorage, {
    origin: ORIGIN,
    instanceAthleteId: 'rider-1',
    pin: 'A'.repeat(52),
  });
  localStorage.setItem(
    INSTANCE_SESSION_STORAGE_KEY,
    JSON.stringify({ origin: ORIGIN, token: 'token-1' }),
  );
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the ports over a stored sign-in — #5059', () => {
  it('the browser copy builds none of them, from a store that already holds one', () => {
    holdASignIn();
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', 'web');
    expect(deviceReplanPort(parts)).toBeUndefined();
    expect(deviceRoutingPort(parts)).toBeUndefined();
    // What `late-ports.ts` builds the ghosts, pacers, rooms and pictures over.
    expect(signInStorage()).toBeUndefined();
  });

  it('control: any other build offers both over the same store', () => {
    holdASignIn();
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', '');
    expect(deviceReplanPort(parts)?.replanConnected()).toBe(true);
    expect(deviceRoutingPort(parts)?.offered()).toBe(true);
    expect(signInStorage()).toBe(localStorage);
  });
});
