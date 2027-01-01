// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A new rider signs up to an instance that takes usernames, against the
 * REAL instance** — #3509, ADR 0105 D-2.2 and D-7.
 *
 * `apps/instance`'s own handler, identity and sealed routes over a real
 * SQLite file, reached through {@link InstancePortDependencies.send} with no
 * network, as `instance-port.invite.test.ts` reaches them. What the sign-up
 * wrote is read BACK through the instance's own store, by the username, and
 * the session through `InstancePort.current`, as the Instance screen reads it.
 *
 * `apps/instance` is imported by a computed path, as `instance-port.test.ts`
 * explains; the shape it is used through is written down here.
 */

import { unixSeconds } from '@onyourleft/domain';
import { ensureDeviceSigningKey } from '@onyourleft/store';
import { createStoreHarness, type StoreHarness } from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { HEALTH_DATA_CONSENT_VERSION } from '../privacy/health-data-consent';
import {
  createInstancePort,
  SIGN_UP_REFUSAL_TEXT,
  type InstancePortDependencies,
  type InstanceStorage,
  type SignUpDetails,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import { LOADED_LOCALLY } from './testing';

interface SignUpWorld {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
  readonly clock: { ms: number };
  freshRead<T>(read: (store: StoreReads) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface StoreReads {
  findAthleteByUsername(username: string): Promise<string | undefined>;
  accountDetails(athleteId: string): Promise<{
    username: string | null;
    healthDataConsentedAt: number | null;
    healthDataConsentVersion: string | null;
  }>;
  anyAthlete(): Promise<boolean>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: {
    usernames?: 'off' | 'on' | 'required';
    emailRecovery?: boolean;
    /** The listener's configuration: what `GET /instance` answers from. */
    config?: { usernames?: 'off' | 'on' | 'required' };
  }): Promise<SignUpWorld>;
}

const INSTANCE_TESTING = new URL('../../../instance/src/auth/identity-testing.ts', import.meta.url)
  .href;
const NOW = unixSeconds(1_790_000_000);

let testing: IdentityTesting;
const worlds: SignUpWorld[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(/* @vite-ignore */ INSTANCE_TESTING)) as IdentityTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

function wire(world: SignUpWorld): InstanceSend & { readonly paths: string[] } {
  const paths: string[] = [];
  const send = ((url: string, init: RequestInit) => {
    paths.push(new URL(url).pathname);
    return world.instance.handler(new Request(url, init));
  }) as InstanceSend & { paths: string[] };
  send.paths = paths;
  return send;
}

function deviceStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

function device(send: InstanceSend, world: SignUpWorld) {
  const store = createStoreHarness();
  harnesses.push(store);
  const dependencies: InstancePortDependencies = {
    storage: deviceStorage(),
    loadedFrom: LOADED_LOCALLY,
    ensureLocalAthlete: () => store.write(async (open) => ensureLocalAthlete(open, NOW)),
    signingKey: () => store.write(async (open) => ensureDeviceSigningKey(open, LOCAL_ATHLETE)),
    send,
    now: () => world.clock.ms,
  };
  return createInstancePort(dependencies);
}

async function hosted(usernames: 'off' | 'on' | 'required' = 'required') {
  // One setting, read by the identity and by `GET /instance`, as one Config is.
  const world = await testing.startIdentityInstance({
    usernames,
    emailRecovery: true,
    config: { usernames },
  });
  worlds.push(world);
  const send = wire(world);
  const { card } = await world.instanceKeys.show();
  return { world, send, card };
}

const FULL: SignUpDetails = {
  username: 'Anna_R',
  recoveryEmail: 'anna@example.org',
  confirmsAdult: true,
  consentsToHealthData: true,
};

describe('signing up to an instance that takes usernames — #3509', () => {
  it('reads what the instance asks a new rider for from its card’s own address', async () => {
    for (const usernames of ['off', 'on', 'required'] as const) {
      const { world, send, card } = await hosted(usernames);
      expect(await device(send, world).signUpAsks(card)).toBe(usernames);
    }
  });

  it('asks for nothing it cannot read', async () => {
    const { world, send } = await hosted();
    expect(await device(send, world).signUpAsks('not a card')).toBe('off');
  });

  it('registers with the username, the address, 18+ and the consent, sealed, and reads back signed in', async () => {
    const { world, send, card } = await hosted();
    const port = device(send, world);
    const outcome = await port.connect(testing.TEST_ORIGIN, 'Anna', card, FULL);
    expect(outcome.kind, JSON.stringify(outcome)).toBe('connected');
    expect(await port.current()).toMatchObject({ kind: 'connected', displayName: 'Anna' });

    const athleteId = await world.freshRead((store) => store.findAthleteByUsername('anna_r'));
    expect(athleteId).toBeDefined();
    const details = await world.freshRead((store) => store.accountDetails(athleteId!));
    expect(details.username).toBe('anna_r');
    expect(details.healthDataConsentedAt).toEqual(expect.any(Number));
    // #3515: the wording this app showed, stored by the real instance beside the time.
    expect(details.healthDataConsentVersion).toBe(HEALTH_DATA_CONSENT_VERSION);
    // Sealed: the registration never crossed the wire as /v1/auth/session in plaintext.
    expect(send.paths).not.toContain('/v1/auth/session');
  });

  it('says which field the instance refused, in the rider’s words, and registers nobody', async () => {
    const { world, send, card } = await hosted();
    const port = device(send, world);
    expect(
      await port.connect(testing.TEST_ORIGIN, 'Anna', card, {
        ...FULL,
        consentsToHealthData: false,
      }),
    ).toEqual({ kind: 'refused', text: SIGN_UP_REFUSAL_TEXT.consentsToHealthData });
    expect(
      await port.connect(testing.TEST_ORIGIN, 'Anna', card, { ...FULL, username: '' }),
    ).toEqual({
      kind: 'refused',
      text: SIGN_UP_REFUSAL_TEXT.username,
    });
    expect(await world.freshRead((store) => store.anyAthlete())).toBe(false);
  });

  it('says a taken username is taken', async () => {
    const { world, send, card } = await hosted();
    expect((await device(send, world).connect(testing.TEST_ORIGIN, 'Anna', card, FULL)).kind).toBe(
      'connected',
    );
    expect(
      await device(send, world).connect(testing.TEST_ORIGIN, 'Bea', card, {
        ...FULL,
        username: 'ANNA_r',
        recoveryEmail: 'bea@example.org',
      }),
    ).toEqual({ kind: 'refused', text: SIGN_UP_REFUSAL_TEXT.username_taken });
  });
});
