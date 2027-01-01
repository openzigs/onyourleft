// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5059: what is built over a sign-in this device ALREADY holds, which the
 * shell never drops (`shell/offered.ts` hides what a view is handed). The
 * copy that opens in a browser builds none of it; every other build does.
 */

import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
} from '@onyourleft/domain';
import {
  privacyZoneId,
  type ActivityStore,
  type AthleteId,
  type PrivacyZoneRecord,
} from '@onyourleft/store';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { INSTANCE_SESSION_STORAGE_KEY } from './instance/instance-port';
import { ZONE_REFUSAL } from './instance/routing-port';
import { writeInstanceAccount } from './instance/sign-in';
import { LOCAL_ATHLETE } from './local-athlete';
import { RIDING_DEFAULTS } from './routing/preferences';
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

  it.each([[''], ['play'], ['direct'], ['app-store'], ['testflight']])(
    'control: the channel “%s” offers both over the same store',
    (channel) => {
      holdASignIn();
      vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
      expect(deviceReplanPort(parts)?.replanConnected()).toBe(true);
      expect(deviceRoutingPort(parts)?.offered()).toBe(true);
      expect(signInStorage()).toBe(localStorage);
    },
  );

  it('never sends a waypoint inside one of this athlete’s privacy zones — #5097', async () => {
    holdASignIn();
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', '');
    const sent = vi.fn(() => Promise.reject(new Error('nothing here is sent')));
    vi.stubGlobal('fetch', sent);
    const home = geographicPosition(degreesLatitude(10), degreesLongitude(20));
    const zone: PrivacyZoneRecord = {
      id: privacyZoneId('zone-1'),
      athleteId: LOCAL_ATHLETE,
      centre: home,
      radius: metres(200),
      label: 'home',
      createdAt: unixSeconds(1_760_000_000),
    };
    const roads = deviceRoutingPort({
      ...parts,
      store: () =>
        ({
          listPrivacyZones: (owner: AthleteId) =>
            Promise.resolve(owner === LOCAL_ATHLETE ? [zone] : []),
        }) as unknown as ActivityStore,
    });
    const away = geographicPosition(degreesLatitude(11), degreesLongitude(20));
    await expect(
      roads?.route({
        waypoints: [{ position: home }, { position: away }],
        preferences: RIDING_DEFAULTS,
      }),
    ).rejects.toMatchObject({ code: 'no-route', message: ZONE_REFUSAL });
    expect(sent).not.toHaveBeenCalled();
  });
});
