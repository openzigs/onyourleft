// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4277 (a Fable audit of the overnight instance merges): a consent withdrawn
 * by the hosted settings takes the masking list with it in ONE transaction,
 * so a consent and list the rider sends between the two are never split, the
 * list tombstoned while the new consent stands.
 *
 * The rider's own writes are made to land exactly between the withdrawal and
 * whatever comes after it, by a store whose `clearHostedConsent` runs them
 * once its own write has committed. Read back as a hosted job reads them
 * (`hosted.ts` §`readMaskingGuard`), through a fresh connection.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { Caller } from '../auth/identity.ts';
import { MASKING_SYNC_KEY, type SealedHostedModelKey, type SqlStore } from '../store/sql-store.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';
import { readMaskingGuard } from './hosted.ts';
import { createHostedSettings } from './hosted-settings.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const ORIGIN = 'https://operator.example';
const RIDER: Caller = {
  athleteId: ATHLETE_A,
  deviceKey: 'device-a',
  tokenSha256: 'token-a',
  standing: 'active',
};
const OPERATORS: SealedHostedModelKey = {
  url: `${ORIGIN}/v1`,
  model: 'operators',
  iv: new Uint8Array(12).fill(1),
  ciphertext: new Uint8Array([1, 2, 3]),
  setAt: 1_790_000_000,
};

/** The rider's list, sent as the app sends it after a consent. */
const sendList = (store: SqlStore, now: number) =>
  store.putSyncItem({
    athleteId: ATHLETE_A,
    kind: 'masking',
    key: MASKING_SYNC_KEY,
    body: new TextEncoder().encode(JSON.stringify({ words: ['Zennor'], zones: [] })),
    digest: String(now).padStart(64, '0'),
    now,
  });

/**
 * `store`, but every withdrawal of A's consent is followed, before the
 * settings go on, by `between`: the rider's own consent POST and list upload.
 */
function interleaving(store: SqlStore, between: () => Promise<void>): SqlStore {
  return new Proxy(store, {
    get(target, property, receiver) {
      if (property !== 'clearHostedConsent')
        return Reflect.get(target, property, receiver) as unknown;
      return async (...args: Parameters<SqlStore['clearHostedConsent']>) => {
        const withdrawn = await target.clearHostedConsent(...args);
        await between();
        return withdrawn;
      };
    },
  });
}

async function world(): Promise<StoreHarness> {
  const h = await createStoreHarness();
  await h.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
  });
  return h;
}

describe('a withdrawn consent and its masking list, in one transaction (#4277)', () => {
  it('a read that withdraws a consent the shared key refuses keeps the consent and list the rider sends meanwhile', async () => {
    harness = await world();
    const recorded = { athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 20, shared: true };
    await harness.write(async (store) => {
      // B holds the operator's one key, offered to A in Share mode; A's
      // consent was recorded under the own-key words, which its use refuses.
      await store.putHostedModelKey(ATHLETE_B, OPERATORS);
      await store.putHostedConsent({ athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 9 });
      await sendList(store, 10);
      let sent = false;
      const settings = createHostedSettings({
        store: interleaving(store, async () => {
          if (sent) return;
          sent = true;
          // The rider agrees again, to the shared key's words, and sends the list.
          await store.putHostedConsent(recorded);
          await sendList(store, 21);
        }),
        secret: () => Promise.resolve(undefined),
        now: () => 30_000,
        sharedKey: true,
      });
      const read = await settings.status(RIDER);
      expect(read.key?.setBy).toBe('instance-shared');
      expect(read.consent).toBeNull();
      expect(sent, 'the control: the rider’s writes landed between the two').toBe(true);
    });
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(recorded);
    expect(await harness.read((store) => readMaskingGuard(store, ATHLETE_A))).toEqual({
      words: ['Zennor'],
      zones: [],
    });
  });

  it('withdrawing the consent keeps the consent and list the rider sends meanwhile', async () => {
    harness = await world();
    const recorded = { athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 20 };
    await harness.write(async (store) => {
      await store.putHostedConsent({ athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 9 });
      await sendList(store, 10);
      let sent = false;
      const settings = createHostedSettings({
        store: interleaving(store, async () => {
          if (sent) return;
          sent = true;
          // On another device: the rider agrees again and sends the list.
          await store.putHostedConsent(recorded);
          await sendList(store, 21);
        }),
        secret: () => Promise.resolve(undefined),
        now: () => 30_000,
      });
      await settings.withdrawConsent(RIDER);
      expect(sent, 'the control: the rider’s writes landed between the two').toBe(true);
    });
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(recorded);
    expect(await harness.read((store) => readMaskingGuard(store, ATHLETE_A))).toEqual({
      words: ['Zennor'],
      zones: [],
    });
  });

  it('withdrawing the consent, with nothing sent since, takes the list with it', async () => {
    harness = await world();
    await harness.write(async (store) => {
      await store.putHostedConsent({ athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 9 });
      await sendList(store, 10);
      const settings = createHostedSettings({
        store,
        secret: () => Promise.resolve(undefined),
        now: () => 30_000,
      });
      expect((await settings.withdrawConsent(RIDER)).consent).toBeNull();
    });
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    expect(await harness.read((store) => readMaskingGuard(store, ATHLETE_A))).toBeUndefined();
    const held = await harness.read((store) =>
      store.getSyncItem(ATHLETE_A, 'masking', MASKING_SYNC_KEY),
    );
    expect(held?.deletedAt).toBe(30);
  });
});
