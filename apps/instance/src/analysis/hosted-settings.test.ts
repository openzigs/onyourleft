// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The status read's withdrawal of a consent the shared key refuses (#4156),
 * raced by the rider's own writes (#4213, the Fable reviews of #4204 and
 * #4205): what `hosted-settings.ts` §`standing` hands the store is what it
 * READ, so a key or a consent written between the read and the withdrawal is
 * never undone. The race is a store whose consent read lets one write in
 * after it answers, over a real database file; each result is read back
 * through a fresh connection (`StoreHarness.read`) and through the settings.
 *
 * #4277 (a Fable audit of the overnight instance merges): the rider's own
 * withdrawal takes the masking list with it in ONE transaction too, so a
 * consent and list the rider sends between the two are never split, the list
 * tombstoned while the new consent stands. The rider's writes are made to
 * land right after the withdrawal commits, by a store whose
 * `clearHostedConsent` runs them then, and are read back as a hosted job
 * reads them (`hosted.ts` §`readMaskingGuard`), through a fresh connection.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { afterEach, describe, expect, it } from 'vitest';

import type { Caller } from '../auth/identity.ts';
import { createRateLimiters } from '../auth/rate-limit.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from '../store/testing/index.ts';
import { MASKING_SYNC_KEY, type SealedHostedModelKey, type SqlStore } from '../store/sql-store.ts';
import { readMaskingGuard } from './hosted.ts';
import { importSecretKey } from './hosted-key.ts';
import { createHostedSettings, type HostedSettings, type HostedStatus } from './hosted-settings.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const ORIGIN = 'https://operator.example';
const NOW_MS = 1_790_000_500_000;
const sealed = (fill: number): SealedHostedModelKey => ({
  url: `${ORIGIN}/v1`,
  model: 'a-model',
  iv: new Uint8Array(12).fill(fill),
  ciphertext: new Uint8Array([fill, 2, 3]),
  setAt: 1_790_000_000 + fill,
});
const RIDER: Caller = {
  athleteId: ATHLETE_B,
  deviceKey: 'device-of-b',
  tokenSha256: 'token-of-b',
  standing: 'active',
};

/**
 * A holds the operator's key, offered to B in Share mode. B has no key of
 * their own, a consent at its origin NOT given to the shared key, and a
 * masking list. `race` runs once, right after the settings read B's consent.
 * What the first status answered, then the second.
 */
async function raced(
  race: ((store: SqlStore) => Promise<unknown>) | undefined,
): Promise<readonly [HostedStatus, HostedStatus]> {
  return racedWith(race, 1, async (settings) => [
    await settings.status(RIDER),
    await settings.status(RIDER),
  ]);
}

/**
 * The world {@link raced} describes, with `race` run right after each of the
 * first `races` reads of B's consent, and `call` made on settings that hold
 * a secret.
 */
async function racedWith<T>(
  race: ((store: SqlStore, read: number) => Promise<unknown>) | undefined,
  races: number,
  call: (settings: HostedSettings) => Promise<T>,
): Promise<T> {
  harness = await createStoreHarness();
  const secret = await importSecretKey(new Uint8Array(32).fill(7));
  return harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
    await store.putHostedModelKey(ATHLETE_A, sealed(1));
    await store.putHostedConsent({ athleteId: ATHLETE_B, origin: ORIGIN, recordedAt: 5 }, false);
    await store.putSyncItem({
      athleteId: ATHLETE_B,
      kind: 'masking',
      key: MASKING_SYNC_KEY,
      body: new TextEncoder().encode('{"words":["a-street-name"],"zones":[]}'),
      digest: '1'.padStart(64, '0'),
      now: 6,
    });
    let reads = 0;
    const racing: SqlStore = {
      ...store,
      getHostedConsent: async (athleteId) => {
        const got = await store.getHostedConsent(athleteId);
        reads += 1;
        if (race !== undefined && reads <= races) await race(store, reads);
        return got;
      },
    };
    const settings = createHostedSettings({
      store: racing,
      secret: () => Promise.resolve(secret),
      now: () => NOW_MS,
      limiters: createRateLimiters(() => NOW_MS),
      sharedKey: true,
    });
    return call(settings);
  });
}

const consentHeld = () => harness!.read((store) => store.getHostedConsent(ATHLETE_B));
const listHeld = () =>
  harness!.read(async (store) => {
    const item = await store.getSyncItem(ATHLETE_B, 'masking', MASKING_SYNC_KEY);
    return item !== undefined && item.deletedAt === null && item.body !== null;
  });

describe('a status read withdraws only what it read (#4213)', () => {
  it('withdraws the refused consent it read, with the list', async () => {
    const [first, second] = await raced(undefined);
    expect(first.key?.setBy).toBe('instance-shared');
    expect(first.consent).toBeNull();
    expect(second.consent).toBeNull();
    expect(await consentHeld()).toBeUndefined();
    expect(await listHeld()).toBe(false);
    const tombstone = await harness!.read((store) =>
      store.getSyncItem(ATHLETE_B, 'masking', MASKING_SYNC_KEY),
    );
    expect(tombstone?.deletedAt).toBe(NOW_MS / 1000);
  });

  it('keeps a consent to the shared key the rider recorded after the read, and the list', async () => {
    const [first, second] = await raced((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: ORIGIN, recordedAt: 6 }, true),
    );
    // The first read decided on the consent it read, which was refused.
    expect(first.consent).toBeNull();
    expect(await consentHeld()).toEqual({
      athleteId: ATHLETE_B,
      origin: ORIGIN,
      recordedAt: 6,
      shared: true,
    });
    expect(await listHeld()).toBe(true);
    expect(second.consent).toEqual({ origin: ORIGIN, recordedAt: 6 });
  });

  it('keeps the consent when the rider stored a key of their own at its origin after the read, and the list', async () => {
    const [first, second] = await raced((store) => store.putAthleteHostedKey(ATHLETE_B, sealed(2)));
    expect(first.consent).toBeNull();
    expect(await consentHeld()).toEqual({ athleteId: ATHLETE_B, origin: ORIGIN, recordedAt: 5 });
    expect(await listHeld()).toBe(true);
    expect(second.key?.setBy).toBe('app');
    expect(second.consent).toEqual({ origin: ORIGIN, recordedAt: 5 });
  });

  it('keeps the consent when the operator’s key became the rider’s own after the read, and the list', async () => {
    const [first, second] = await raced((store) => store.putHostedModelKey(ATHLETE_B, sealed(3)));
    expect(first.consent).toBeNull();
    expect(await consentHeld()).toEqual({ athleteId: ATHLETE_B, origin: ORIGIN, recordedAt: 5 });
    expect(await listHeld()).toBe(true);
    expect(second.key?.setBy).toBe('operator-command');
    expect(second.consent).toEqual({ origin: ORIGIN, recordedAt: 5 });
  });
});

/** The operator's key at another path at the same origin: `read` picks the path. */
const moved = (read: number): SealedHostedModelKey => ({
  ...sealed(1),
  url: `${ORIGIN}/v${read + 1}`,
});
const KEY_BODY = { url: `${ORIGIN}/v1`, model: 'a-model', key: 'a-key-of-b' };

describe('storing a key withdraws the consent it hid, however the read was raced (#4213)', () => {
  it('reads again when the operator’s key moved after the read, and withdraws the consent and the list', async () => {
    const outcome = await racedWith(
      (store, read) => store.putHostedModelKey(ATHLETE_A, moved(read)),
      1,
      (settings) => settings.setKey(RIDER, KEY_BODY),
    );
    expect(outcome.ok).toBe(true);
    // The key is stored, and the consent the rider was shown as not given is
    // gone with its list: it does not come back as given to their own key.
    expect(await harness!.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toMatchObject({
      url: `${ORIGIN}/v1`,
    });
    expect(await consentHeld()).toBeUndefined();
    expect(await listHeld()).toBe(false);
    expect(outcome.ok && outcome.value.consent).toBeNull();
  });

  it('stores no key when the operator’s key moves after every read, and keeps the consent hidden', async () => {
    const outcome = racedWith(
      (store, read) => store.putHostedModelKey(ATHLETE_A, moved(read)),
      Number.POSITIVE_INFINITY,
      (settings) => settings.setKey(RIDER, KEY_BODY),
    );
    await expect(outcome).rejects.toThrow('no key was stored');
    expect(await harness!.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toBeUndefined();
    // Kept, as it was, with its list, for the next read to withdraw: never given.
    expect(await consentHeld()).toEqual({ athleteId: ATHLETE_B, origin: ORIGIN, recordedAt: 5 });
    expect(await listHeld()).toBe(true);
  });
});

describe('a refused consent’s withdrawal leaves no bytes behind (#4213)', () => {
  it('the list it deletes is in neither the database nor its log', async () => {
    const LABEL = 'Gwithian-4213-Towans';
    const bytes = async () => {
      const parts: string[] = [];
      for (const file of [harness!.path, `${harness!.path}-wal`]) {
        if (existsSync(file)) parts.push((await readFile(file)).toString('latin1'));
      }
      return parts.join('');
    };
    const after = await racedWith(
      async (store) => {
        // The list names a place no other bytes in the database spell.
        await store.putSyncItem({
          athleteId: ATHLETE_B,
          kind: 'masking',
          key: MASKING_SYNC_KEY,
          body: new TextEncoder().encode(JSON.stringify({ words: [LABEL], zones: [] })),
          digest: '2'.padStart(64, '0'),
          now: 7,
        });
        expect(await bytes(), 'the control: it was there').toContain(LABEL);
      },
      1,
      async (settings) => {
        expect((await settings.status(RIDER)).consent).toBeNull();
        // Read at once, the store still open: closing it would checkpoint the log for it.
        return bytes();
      },
    );
    expect(await listHeld()).toBe(false);
    expect(after).not.toContain(LABEL);
  });
});

/** A, withdrawing their own consent. */
const WITHDRAWING: Caller = {
  athleteId: ATHLETE_A,
  deviceKey: 'device-of-a',
  tokenSha256: 'token-of-a',
  standing: 'active',
};

/** A's list, sent as the app sends it after a consent. */
const sendList = (store: SqlStore, now: number) =>
  store.putSyncItem({
    athleteId: ATHLETE_A,
    kind: 'masking',
    key: MASKING_SYNC_KEY,
    body: new TextEncoder().encode(JSON.stringify({ words: ['a-street-name'], zones: [] })),
    digest: String(now).padStart(64, '0'),
    now,
  });

/**
 * `store`, but every withdrawal of a consent is followed, before the settings
 * go on, by `between`: the rider's own consent POST and list upload.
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

/** A holds a consent at the operator's origin and a list. */
async function withdrawing(
  settingsOver: (store: SqlStore) => SqlStore,
  call: (settings: HostedSettings) => Promise<unknown>,
): Promise<void> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
    await store.putHostedConsent({ athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 9 }, false);
    await sendList(store, 10);
    await call(
      createHostedSettings({
        store: settingsOver(store),
        secret: () => Promise.resolve(undefined),
        now: () => 30_000,
        limiters: createRateLimiters(() => 30_000),
      }),
    );
  });
}

describe('the rider’s own withdrawal takes the list in the same transaction (#4277)', () => {
  it('keeps the consent and list the rider sends meanwhile', async () => {
    const recorded = { athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 20 };
    let sent = false;
    await withdrawing(
      (store) =>
        interleaving(store, async () => {
          if (sent) return;
          sent = true;
          // On another device: the rider agrees again and sends the list.
          await store.putHostedConsent(recorded, false);
          await sendList(store, 21);
        }),
      (settings) => settings.withdrawConsent(WITHDRAWING),
    );
    expect(sent, 'the control: the rider’s writes landed between the two').toBe(true);
    expect(await harness!.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(recorded);
    expect(await harness!.read((store) => readMaskingGuard(store, ATHLETE_A))).toEqual({
      words: ['a-street-name'],
      zones: [],
    });
  });

  it('with nothing sent since, takes the list with it', async () => {
    await withdrawing(
      (store) => store,
      async (settings) => {
        expect((await settings.withdrawConsent(WITHDRAWING)).consent).toBeNull();
      },
    );
    expect(await harness!.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    expect(await harness!.read((store) => readMaskingGuard(store, ATHLETE_A))).toBeUndefined();
    const held = await harness!.read((store) =>
      store.getSyncItem(ATHLETE_A, 'masking', MASKING_SYNC_KEY),
    );
    expect(held?.deletedAt).toBe(30);
  });
});

/**
 * #4301 (the Fable re-review of #4287): removing the key takes the list in
 * the key delete's own transaction. A, with a key of their own, a consent and
 * a list, and no operator's key to fall back to. `between` runs once, right
 * after the settings read A's consent for the status they answer with.
 */
async function removingKey(between: ((store: SqlStore) => Promise<void>) | undefined) {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.putAthleteHostedKey(ATHLETE_A, sealed(2));
    await store.putHostedConsent({ athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 9 }, false);
    await sendList(store, 10);
    let cleared = false;
    let ran = false;
    const racing = new Proxy(store, {
      get(target, property, receiver) {
        if (property === 'clearAthleteHostedKey') {
          return async (...args: Parameters<SqlStore['clearAthleteHostedKey']>) => {
            const removed = await target.clearAthleteHostedKey(...args);
            cleared = true;
            return removed;
          };
        }
        if (property === 'getHostedConsent') {
          return async (athleteId: string) => {
            const got = await target.getHostedConsent(athleteId);
            if (cleared && !ran && between !== undefined) {
              ran = true;
              await between(target);
            }
            return got;
          };
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const settings = createHostedSettings({
      store: racing,
      secret: () => Promise.resolve(undefined),
      now: () => 30_000,
      limiters: createRateLimiters(() => 30_000),
    });
    expect((await settings.clearKey(WITHDRAWING)).key).toBeNull();
  });
}

describe('removing the key takes the list in the same transaction (#4301)', () => {
  it('keeps the key, consent and list the rider sends meanwhile', async () => {
    const recorded = { athleteId: ATHLETE_A, origin: ORIGIN, recordedAt: 20 };
    let sent = false;
    await removingKey(async (store) => {
      sent = true;
      // On another device: the rider stores a key again, agrees and sends the list.
      await store.putAthleteHostedKey(ATHLETE_A, sealed(3));
      await store.putHostedConsent(recorded, false);
      await sendList(store, 21);
    });
    expect(sent, 'the control: the rider’s writes landed after the key delete').toBe(true);
    expect(await harness!.read((store) => store.getAthleteHostedKey(ATHLETE_A))).toMatchObject({
      setAt: sealed(3).setAt,
    });
    expect(await harness!.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(recorded);
    expect(await harness!.read((store) => readMaskingGuard(store, ATHLETE_A))).toEqual({
      words: ['a-street-name'],
      zones: [],
    });
  });

  it('with nothing sent since, takes the list with it and keeps the consent', async () => {
    await removingKey(undefined);
    expect(await harness!.read((store) => store.getAthleteHostedKey(ATHLETE_A))).toBeUndefined();
    expect(await harness!.read((store) => store.getHostedConsent(ATHLETE_A))).toMatchObject({
      origin: ORIGIN,
    });
    expect(await harness!.read((store) => readMaskingGuard(store, ATHLETE_A))).toBeUndefined();
    const held = await harness!.read((store) =>
      store.getSyncItem(ATHLETE_A, 'masking', MASKING_SYNC_KEY),
    );
    expect(held?.deletedAt).toBe(30);
  });
});
