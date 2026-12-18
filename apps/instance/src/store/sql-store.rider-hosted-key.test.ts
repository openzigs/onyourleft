// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A rider's own hosted key and their own hosted consent in the store (#1199,
 * ADR 0046 D-9 as the owner ruled it on 2026-10-09: bring-your-own only, and
 * Q10's consent naming the origin). One of each an athlete, never another
 * athlete's, and each read back through a fresh connection
 * (`StoreHarness.read`).
 */

import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { openSqlStore } from './open-sql-store.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';
import { MASKING_SYNC_KEY, type SealedHostedModelKey, type SqlStore } from './sql-store.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const SEALED: SealedHostedModelKey = {
  url: 'https://models.example/v1',
  model: 'a-model',
  iv: new Uint8Array(12).fill(9),
  ciphertext: new Uint8Array([1, 2, 3, 4]),
  setAt: 1_790_000_000,
};

async function registered(): Promise<StoreHarness> {
  const h = await createStoreHarness();
  await h.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
  });
  return h;
}

describe('a rider’s own hosted key (#1199)', () => {
  it('is held for its athlete alone, and read back on a fresh connection', async () => {
    harness = await registered();
    expect(await harness.write((store) => store.putAthleteHostedKey(ATHLETE_A, SEALED))).toEqual({
      outcome: 'stored',
    });
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_A))).toEqual({
      athleteId: ATHLETE_A,
      ...SEALED,
    });
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toBeUndefined();
    // Not the operator's one key: a rider's key is never the instance's.
    expect(await harness.read((store) => store.getHostedModelKey())).toBeUndefined();
  });

  it('is one row an athlete: a second replaces the first, and another rider’s stays', async () => {
    harness = await registered();
    await harness.write((store) => store.putAthleteHostedKey(ATHLETE_A, SEALED));
    await harness.write((store) =>
      store.putAthleteHostedKey(ATHLETE_B, { ...SEALED, model: 'b-model' }),
    );
    const second = { ...SEALED, model: 'another', setAt: SEALED.setAt + 1 };
    await harness.write((store) => store.putAthleteHostedKey(ATHLETE_A, second));
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_A))).toEqual({
      athleteId: ATHLETE_A,
      ...second,
    });
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toMatchObject({
      model: 'b-model',
    });
  });

  it('writes nothing for an athlete who is not here', async () => {
    harness = await registered();
    expect(await harness.write((store) => store.putAthleteHostedKey('nobody', SEALED))).toEqual({
      outcome: 'no-athlete',
    });
    expect(await harness.read((store) => store.getAthleteHostedKey('nobody'))).toBeUndefined();
  });

  it('clears its own athlete’s key and no other', async () => {
    harness = await registered();
    await harness.write((store) => store.putAthleteHostedKey(ATHLETE_A, SEALED));
    await harness.write((store) => store.putAthleteHostedKey(ATHLETE_B, SEALED));
    const removal = { at: 8, shareMode: false } as const;
    expect(await harness.write((store) => store.clearAthleteHostedKey(ATHLETE_A, removal))).toBe(
      true,
    );
    expect(await harness.write((store) => store.clearAthleteHostedKey(ATHLETE_A, removal))).toBe(
      false,
    );
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_A))).toBeUndefined();
    expect(await harness.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toBeDefined();
  });
});

describe('a rider’s own hosted consent (#1199, ADR 0046 Q10)', () => {
  const CONSENT = { athleteId: ATHLETE_A, origin: 'https://models.example', recordedAt: 7 };

  it('is recorded for its athlete alone, and withdrawn for them alone', async () => {
    harness = await registered();
    expect(await harness.write((store) => store.putHostedConsent(CONSENT, false))).toEqual({
      outcome: 'stored',
    });
    await harness.write((store) =>
      store.putHostedConsent({ ...CONSENT, athleteId: ATHLETE_B }, false),
    );
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(CONSENT);
    expect(await harness.write((store) => store.clearHostedConsent(ATHLETE_A, { at: 8 }))).toBe(
      true,
    );
    expect(await harness.write((store) => store.clearHostedConsent(ATHLETE_A, { at: 8 }))).toBe(
      false,
    );
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_B))).toMatchObject({
      athleteId: ATHLETE_B,
    });
  });

  it('writes nothing for an athlete who is not here', async () => {
    harness = await registered();
    expect(
      await harness.write((store) =>
        store.putHostedConsent({ ...CONSENT, athleteId: 'nobody' }, false),
      ),
    ).toEqual({ outcome: 'no-athlete' });
  });

  it('is withdrawn as a status read found it for its athlete alone (#4156, #4213)', async () => {
    harness = await registered();
    await harness.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_C));
      await store.putHostedModelKey(ATHLETE_C, SEALED);
      await store.putHostedConsent(CONSENT, false);
      await store.putHostedConsent({ ...CONSENT, athleteId: ATHLETE_B }, false);
    });
    const read = {
      consent: { origin: CONSENT.origin, recordedAt: CONSENT.recordedAt },
      operator: { athleteId: ATHLETE_C, url: SEALED.url },
    };
    const withdraw = () =>
      harness!.write((store) => store.withdrawRefusedConsent(ATHLETE_A, read, 8));
    expect(await withdraw()).toBe(true);
    expect(await withdraw()).toBe(false);
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_B))).toEqual({
      ...CONSENT,
      athleteId: ATHLETE_B,
    });
  });

  it('survives a key rotated at the same origin, and is withdrawn by a key at another', async () => {
    harness = await registered();
    await harness.write((store) => store.putHostedConsent(CONSENT, false));
    await harness.write((store) =>
      store.putHostedConsent({ ...CONSENT, athleteId: ATHLETE_B }, false),
    );
    await harness.write((store) => store.putAthleteHostedKey(ATHLETE_A, SEALED));
    // Same origin, another path and model: a rotation, which keeps the consent.
    await harness.write((store) =>
      store.putAthleteHostedKey(ATHLETE_A, {
        ...SEALED,
        url: 'https://models.example/v2',
        model: 'rotated',
      }),
    );
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(CONSENT);
    // Another origin: not what the rider consented to.
    await harness.write((store) =>
      store.putAthleteHostedKey(ATHLETE_A, { ...SEALED, url: 'https://elsewhere.example/v1' }),
    );
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    // And only theirs.
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_B))).toBeDefined();
  });
});

describe('a withdrawn consent takes the masking list in its own transaction (#4277)', () => {
  const CONSENT = { athleteId: ATHLETE_A, origin: 'https://models.example', recordedAt: 7 };
  const AT = 1_790_000_500;
  /** Every statement the store runs, so a test can see the list was scrubbed. */
  const statements: string[] = [];

  async function listed(): Promise<StoreHarness> {
    const h = await createStoreHarness((path) =>
      openSqlStore(path, { onQuery: (each) => statements.push(each) }),
    );
    await h.write(async (store) => {
      for (const athleteId of [ATHLETE_A, ATHLETE_B]) {
        await store.registerAthlete(registrationFixture(athleteId));
        await store.putHostedConsent({ ...CONSENT, athleteId }, false);
        await store.putSyncItem({
          athleteId,
          kind: 'masking',
          key: MASKING_SYNC_KEY,
          body: new TextEncoder().encode('{"words":["a-street-name"],"zones":[]}'),
          digest: '1'.padStart(64, '0'),
          now: 6,
        });
      }
    });
    statements.length = 0;
    return h;
  }

  /** When the athlete's list was tombstoned, or `null` while it is live. */
  const listDeletedAt = (h: StoreHarness, athleteId: string) =>
    h.read(async (store) => {
      const item = await store.getSyncItem(athleteId, 'masking', MASKING_SYNC_KEY);
      return item === undefined ? undefined : item.deletedAt;
    });

  const clear = (...args: Parameters<SqlStore['clearHostedConsent']>) =>
    harness!.write((store) => store.clearHostedConsent(...args));

  it('withdraws the consent and tombstones its athlete’s list alone, scrubbed', async () => {
    harness = await listed();
    expect(await clear(ATHLETE_A, { at: AT })).toBe(true);
    expect(
      statements.filter((each) => /secure_delete\s*=\s*on/i.test(each)),
      'the list’s body is scrubbed as a sync delete’s is',
    ).toHaveLength(1);
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toBeUndefined();
    expect(await listDeletedAt(harness, ATHLETE_A)).toBe(AT);
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_B))).toBeDefined();
    expect(await listDeletedAt(harness, ATHLETE_B)).toBeNull();
  });

  it('tombstones the list even with no consent to withdraw, as a rider’s own withdrawal does', async () => {
    harness = await listed();
    await harness.write(async (store) => {
      // A list, and no consent, as a list left by an earlier failed request is.
      await store.registerAthlete(registrationFixture(ATHLETE_C));
      await store.putSyncItem({
        athleteId: ATHLETE_C,
        kind: 'masking',
        key: MASKING_SYNC_KEY,
        body: new TextEncoder().encode('{"words":["a-street-name"],"zones":[]}'),
        digest: '3'.padStart(64, '0'),
        now: 6,
      });
    });
    expect(await listDeletedAt(harness, ATHLETE_C), 'the control: it was live').toBeNull();
    expect(await clear(ATHLETE_C, { at: AT })).toBe(false);
    expect(await listDeletedAt(harness, ATHLETE_C)).toBe(AT);
  });

  it('is one transaction: a list tombstone that fails keeps the consent too', async () => {
    harness = await listed();
    const raw = new DatabaseSync(harness.path);
    try {
      for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
        raw.exec(
          `CREATE TRIGGER refuse_masking_${event.toLowerCase()} BEFORE ${event} ON sync_item
           BEGIN SELECT RAISE(ABORT, 'refused'); END`,
        );
      }
    } finally {
      raw.close();
    }
    await expect(clear(ATHLETE_A, { at: AT })).rejects.toThrow();
    expect(await harness.read((store) => store.getHostedConsent(ATHLETE_A))).toEqual(CONSENT);
    expect(await listDeletedAt(harness, ATHLETE_A)).toBeNull();
  });
});
