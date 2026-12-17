// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator's key offered to other riders, in the store (#3512, ADR 0105
 * D-6.2, keeping ADR 0046 Q10's consent rule whole): **changing the endpoint
 * withdraws every rider's consent to it; rotating the key at the same endpoint
 * does not.** Each read back on a fresh connection (`StoreHarness.read`).
 */

import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
  writeHostedConsentRow,
} from './testing/index.ts';
import { hostedOriginOf } from '../analysis/hosted-key.ts';
import { MASKING_ITEM_KEY } from '../analysis/masking-item.ts';
import {
  hostedKeyOriginOf,
  MASKING_SYNC_KEY,
  type SealedHostedModelKey,
  type SqlStore,
} from './sql-store.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const OLD = 'https://models.example';
const NEW = 'https://other-models.example';

const sealed = (url: string, fill = 1): SealedHostedModelKey => ({
  url,
  model: 'a-model',
  iv: new Uint8Array(12).fill(fill),
  ciphertext: new Uint8Array([fill, 2, 3]),
  setAt: 1_790_000_000 + fill,
});

/**
 * A is the operator. B has no key of their own and agreed to the operator's
 * service. C stored a key of their own at the same origin and agreed to it.
 */
async function world(): Promise<StoreHarness> {
  const h = await createStoreHarness();
  await h.write(async (store) => {
    for (const athlete of ATHLETES) await store.registerAthlete(registrationFixture(athlete));
    await store.putHostedModelKey(ATHLETE_A, sealed(`${OLD}/v1`));
    await store.putAthleteHostedKey(ATHLETE_C, sealed(`${OLD}/v1`, 7));
    for (const [index, athleteId] of [ATHLETE_A, ATHLETE_B, ATHLETE_C].entries()) {
      await store.putHostedConsent({ athleteId, origin: OLD, recordedAt: 5 }, false);
      await store.putSyncItem({
        athleteId,
        kind: 'masking',
        key: MASKING_SYNC_KEY,
        body: new TextEncoder().encode('{"words":["a-street-name"]}'),
        digest: String(index + 1).padStart(64, '0'),
        now: 6,
      });
    }
  });
  return h;
}

const consentOf = (h: StoreHarness, athleteId: string) =>
  h.read(async (store) => (await store.getHostedConsent(athleteId))?.origin);

/** Whether the athlete's masking list is still held, live. */
const listHeld = (h: StoreHarness, athleteId: string) =>
  h.read(async (store) => {
    const item = await store.getSyncItem(athleteId, 'masking', MASKING_SYNC_KEY);
    return item !== undefined && item.deletedAt === null && item.body !== null;
  });

describe('the operator’s key and riders’ consents (#3512)', () => {
  it('a key at another endpoint withdraws every consent to the old one, of every rider with no key of their own', async () => {
    harness = await world();
    const h = harness;
    expect(
      await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2))),
    ).toEqual({ outcome: 'stored' });
    expect(await consentOf(h, ATHLETE_A)).toBeUndefined();
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    // C's consent is to the key C stored, which did not move.
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
  });

  it('deletes each withdrawn rider’s masking list with their consent, and keeps the rest (#1251, the Fable review of #3979)', async () => {
    harness = await world();
    const h = harness;
    for (const athlete of [ATHLETE_A, ATHLETE_B, ATHLETE_C]) {
      expect(await listHeld(h, athlete)).toBe(true);
    }
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2)));
    expect(await listHeld(h, ATHLETE_A)).toBe(false);
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });

  it('a cleared key withdraws every consent to its origin, so a key set at another origin after it finds none (the Fable review of #3979)', async () => {
    harness = await world();
    const h = harness;
    expect(await h.write((store) => store.clearHostedModelKey(1_790_000_100))).toBe(true);
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2)));
    // Back at the old origin later: the consents given to it before do not return.
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${OLD}/v1`, 3)));
    expect(await consentOf(h, ATHLETE_A)).toBeUndefined();
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
  });

  it('names the masking list by the key the analysis reads it under', () => {
    expect(MASKING_SYNC_KEY).toBe(MASKING_ITEM_KEY);
  });

  it('rotating the key at the same endpoint keeps every consent', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${OLD}/v2/`, 3)));
    for (const athlete of ATHLETES) expect(await consentOf(h, athlete)).toBe(OLD);
  });

  it('withdraws nothing when the key is set for no athlete', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      await store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 5 }, false);
    });
    expect(
      await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`))),
    ).toEqual({ outcome: 'no-athlete' });
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
  });

  it('the key set for the first time withdraws every consent to its origin of every rider with no key of their own, list and all, but its holder’s (the Fable re-review of #3979)', async () => {
    harness = await createStoreHarness();
    const h = harness;
    // Recorded while no shared key was on offer: B with no key of their own,
    // C with a key of their own at the same origin, and A, who will hold it.
    await h.write(async (store) => {
      for (const athlete of ATHLETES) await store.registerAthlete(registrationFixture(athlete));
      await store.putAthleteHostedKey(ATHLETE_C, sealed(`${NEW}/v1`, 7));
      for (const [index, athleteId] of ATHLETES.entries()) {
        await store.putHostedConsent({ athleteId, origin: NEW, recordedAt: 5 }, false);
        await store.putSyncItem({
          athleteId,
          kind: 'masking',
          key: MASKING_SYNC_KEY,
          body: new TextEncoder().encode('{"words":["a-street-name"]}'),
          digest: String(index + 1).padStart(64, '0'),
          now: 6,
        });
      }
    });
    expect(
      await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2))),
    ).toEqual({ outcome: 'stored' });
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    // The key's holder: for them it is their own key.
    expect(await consentOf(h, ATHLETE_A)).toBe(NEW);
    expect(await listHeld(h, ATHLETE_A)).toBe(true);
    // A key of their own: their consent is to it.
    expect(await consentOf(h, ATHLETE_C)).toBe(NEW);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });

  it('a key moved to an origin a keyless rider had consented to withdraws that consent too', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: NEW, recordedAt: 8 }, false),
    );
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2)));
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
  });

  it('the key set again for another holder at the same origin withdraws the former holder’s consent, list and all (#3991, the Fable review of #3979)', async () => {
    harness = await world();
    const h = harness;
    // The owner key changed, and `operator model-key set` ran with no clear first.
    expect(
      await h.write((store) => store.putHostedModelKey(ATHLETE_B, sealed(`${OLD}/v1`, 4))),
    ).toEqual({ outcome: 'stored' });
    // A agreed while the key was their own; keyless now, they would read the shared key.
    expect(await consentOf(h, ATHLETE_A)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_A)).toBe(false);
    // The new holder, and a rider with a key of their own, keep theirs.
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });

  it('withdraws the former holder’s consent though it was given to the shared key (#3991, the Fable review of #3999)', async () => {
    harness = await world();
    const h = harness;
    // As given (#4250): a row a raced write leaves, the store's decision never.
    await writeHostedConsentRow(h.path, {
      athleteId: ATHLETE_A,
      origin: OLD,
      recordedAt: 9,
      shared: true,
    });
    await h.write((store) => store.putHostedModelKey(ATHLETE_B, sealed(`${OLD}/v1`, 4)));
    expect(await consentOf(h, ATHLETE_A)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_A)).toBe(false);
  });

  it('keeps the former holder’s consent when they hold a key of their own', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) => store.putAthleteHostedKey(ATHLETE_A, sealed(`${OLD}/v1`, 5)));
    await h.write((store) => store.putHostedModelKey(ATHLETE_B, sealed(`${OLD}/v1`, 4)));
    expect(await consentOf(h, ATHLETE_A)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_A)).toBe(true);
  });
});

describe('Share mode switched on over a key already set (#3991, the Fable review of #3979)', () => {
  const AT = 1_790_000_300;

  it('withdraws every keyless rider’s consent to the key’s origin not given to the shared key, list and all, but its holder’s', async () => {
    harness = await world();
    const h = harness;
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(1);
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    // The key's holder, and a rider with a key of their own, keep theirs.
    expect(await consentOf(h, ATHLETE_A)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_A)).toBe(true);
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
    // A second start finds nothing more.
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(0);
  });

  it('keeps a consent given to the shared key, and reads it back as such', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 9 }, true),
    );
    expect(await h.read((store) => store.getHostedConsent(ATHLETE_B))).toEqual({
      athleteId: ATHLETE_B,
      origin: OLD,
      recordedAt: 9,
      shared: true,
    });
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(0);
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });

  it('a consent recorded again under the own-key words is no longer the shared key’s', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 9 }, true),
    );
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 10 }, false),
    );
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(1);
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
  });

  it('a key of the rider’s own stored at the same origin withdraws a consent given to the shared key, with their list (#4032, the Fable review of #3979)', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 9 }, true),
    );
    expect(
      await h.write((store) => store.putAthleteHostedKey(ATHLETE_B, sealed(`${OLD}/v2`, 8))),
    ).toEqual({ outcome: 'stored' });
    // Given under the shared key's words: no consent to the rider's own key.
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    // The key itself is stored, and C's consent, given to their own key, is untouched.
    expect((await h.read((store) => store.getAthleteHostedKey(ATHLETE_B)))?.url).toBe(`${OLD}/v2`);
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });

  it('a key of the rider’s own stored at the same origin keeps a consent given to their own key’s words, and rotating it keeps it again (#4032)', async () => {
    harness = await world();
    const h = harness;
    // B's consent from `world()` was given under the own-key words (not shared).
    await h.write((store) => store.putAthleteHostedKey(ATHLETE_B, sealed(`${OLD}/v2`, 8)));
    await h.write((store) => store.putAthleteHostedKey(ATHLETE_B, sealed(`${OLD}/v3`, 9)));
    expect(await h.read((store) => store.getHostedConsent(ATHLETE_B))).toEqual({
      athleteId: ATHLETE_B,
      origin: OLD,
      recordedAt: 5,
    });
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
    // Removed while Share mode is off: the consent is kept then, by design
    // (the list goes: nothing is left to use, #4301).
    expect(
      await h.write((store) =>
        store.clearAthleteHostedKey(ATHLETE_B, { at: AT, shareMode: false }),
      ),
    ).toBe(true);
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    // The next start in Share mode withdraws it: it was never given to the shared key.
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(1);
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
  });

  it('decides in the consent’s own write whether it is the shared key’s, from the rows as they are then (#4106)', async () => {
    harness = await world();
    const h = harness;
    const sharedOf = async (athleteId: string, origin: string, shareMode: boolean) => {
      await h.write((store) =>
        // The rows decide whether it is the shared key’s.
        store.putHostedConsent({ athleteId, origin, recordedAt: 9 }, shareMode),
      );
      return (await h.read((store) => store.getHostedConsent(athleteId)))?.shared === true;
    };
    // B holds no key of their own and reads A's key at its origin: the shared key's.
    expect(await sharedOf(ATHLETE_B, OLD, true)).toBe(true);
    // Not at another origin, not outside Share mode, not for the key's holder,
    // and not for a rider with a key of their own.
    expect(await sharedOf(ATHLETE_B, NEW, true)).toBe(false);
    expect(await sharedOf(ATHLETE_B, OLD, false)).toBe(false);
    expect(await sharedOf(ATHLETE_A, OLD, true)).toBe(false);
    expect(await sharedOf(ATHLETE_C, OLD, true)).toBe(false);
    // The operator's key moved: B's next consent at the old origin is not the shared key's.
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`, 2)));
    expect(await sharedOf(ATHLETE_B, OLD, true)).toBe(false);
    expect(await sharedOf(ATHLETE_B, NEW, true)).toBe(true);
  });

  it('keeps a consent to another origin, and withdraws nothing while no key is held', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: NEW, recordedAt: 9 }, false),
    );
    expect(await h.write((store) => store.withdrawUnsharedConsents(AT))).toBe(0);
    expect(await consentOf(h, ATHLETE_B)).toBe(NEW);
    harness = await createStoreHarness();
    await h.destroy();
    const none = harness;
    await none.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      await store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 5 }, false);
    });
    expect(await none.write((store) => store.withdrawUnsharedConsents(AT))).toBe(0);
    expect(await consentOf(none, ATHLETE_B)).toBe(OLD);
  });
});

describe('a rider removing their own key in Share mode (#3512, the reviews of #3979)', () => {
  const AT = 1_790_000_200;
  const SHARE = { at: AT, shareMode: true } as const;
  const OFF = { at: AT, shareMode: false } as const;

  it('withdraws their consent and their list with the key, read back on a fresh connection', async () => {
    harness = await world();
    const h = harness;
    expect(await h.write((store) => store.clearAthleteHostedKey(ATHLETE_C, SHARE))).toBe(true);
    expect(await h.read((store) => store.getAthleteHostedKey(ATHLETE_C))).toBeUndefined();
    expect(await consentOf(h, ATHLETE_C)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_C)).toBe(false);
    // Nobody else's.
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });

  it('withdraws nothing when no key was removed', async () => {
    harness = await world();
    const h = harness;
    expect(await h.write((store) => store.clearAthleteHostedKey(ATHLETE_B, SHARE))).toBe(false);
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });

  it.each([
    ['in Share mode', SHARE],
    ['outside it', OFF],
  ] as const)(
    'keeps the consent and list of the key’s holder removing a key they stored themselves %s: the key they fall back to is theirs (#3991)',
    async (_mode, removal) => {
      harness = await world();
      const h = harness;
      await h.write((store) => store.putAthleteHostedKey(ATHLETE_A, sealed(`${OLD}/v1`, 5)));
      expect(await h.write((store) => store.clearAthleteHostedKey(ATHLETE_A, removal))).toBe(true);
      expect(await consentOf(h, ATHLETE_A)).toBe(OLD);
      expect(await listHeld(h, ATHLETE_A)).toBe(true);
    },
  );

  it('removes the key, the consent and the list in one transaction: a list delete that fails keeps all three', async () => {
    harness = await world();
    const h = harness;
    refuseMaskingDeletes(h);
    await expect(
      h.write((store) => store.clearAthleteHostedKey(ATHLETE_C, SHARE)),
    ).rejects.toThrow();
    expect(await h.read((store) => store.getAthleteHostedKey(ATHLETE_C))).toBeDefined();
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });
});

describe('a rider removing their own key with nothing left to use (#4301)', () => {
  const AT = 1_790_000_300;

  it.each([
    ['outside Share mode', false],
    // Clearing the operator's key withdraws B's consent and list itself (#3512).
    ['with no operator’s key to fall back to (#3991)', true],
  ] as const)(
    'tombstones their list with the key %s, and keeps their consent',
    async (_case, noOperatorKey) => {
      harness = await world();
      const h = harness;
      if (noOperatorKey) await h.write((store) => store.clearHostedModelKey(AT));
      const removal = { at: AT, shareMode: noOperatorKey };
      expect(await h.write((store) => store.clearAthleteHostedKey(ATHLETE_C, removal))).toBe(true);
      expect(await h.read((store) => store.getAthleteHostedKey(ATHLETE_C))).toBeUndefined();
      // A key stored again at the consent's origin keeps it.
      expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
      expect(await listHeld(h, ATHLETE_C)).toBe(false);
      const tombstone = await h.read((store) =>
        store.getSyncItem(ATHLETE_C, 'masking', MASKING_SYNC_KEY),
      );
      expect(tombstone?.deletedAt).toBe(AT);
      // Nobody else's.
      if (!noOperatorKey) expect(await listHeld(h, ATHLETE_B)).toBe(true);
    },
  );

  it('tombstones the list of a rider with no key to remove, as the status they read has none', async () => {
    harness = await world();
    const h = harness;
    expect(
      await h.write((store) =>
        store.clearAthleteHostedKey(ATHLETE_B, { at: AT, shareMode: false }),
      ),
    ).toBe(false);
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
  });

  it('removes the key and the list in one transaction: a list delete that fails keeps both', async () => {
    harness = await world();
    const h = harness;
    refuseMaskingDeletes(h);
    await expect(
      h.write((store) => store.clearAthleteHostedKey(ATHLETE_C, { at: AT, shareMode: false })),
    ).rejects.toThrow();
    expect(await h.read((store) => store.getAthleteHostedKey(ATHLETE_C))).toBeDefined();
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });
});

/** Every masking list delete in `h`'s database refused, as a failed write would be. */
function refuseMaskingDeletes(h: StoreHarness): void {
  const raw = new DatabaseSync(h.path);
  try {
    raw.exec(
      `CREATE TRIGGER refuse_masking_delete BEFORE DELETE ON sync_item
       WHEN old.kind = 'masking' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
  } finally {
    raw.close();
  }
}

describe('a consent the shared key refuses, withdrawn as a status read found it (#4156, #4213)', () => {
  const AT = 1_790_000_500;
  /** B's consent and the operator's key, as `hosted-settings.ts` §`standing` reads them in `world()`. */
  const READ = {
    consent: { origin: OLD, recordedAt: 5 },
    operator: { athleteId: ATHLETE_A, url: `${OLD}/v1` },
  } as const;

  it('withdraws it with the list, and nobody else’s', async () => {
    harness = await world();
    const h = harness;
    expect(await h.write((store) => store.withdrawRefusedConsent(ATHLETE_B, READ, AT))).toBe(true);
    expect(await consentOf(h, ATHLETE_B)).toBeUndefined();
    expect(await listHeld(h, ATHLETE_B)).toBe(false);
    const tombstone = await h.read((store) =>
      store.getSyncItem(ATHLETE_B, 'masking', MASKING_SYNC_KEY),
    );
    expect(tombstone?.deletedAt).toBe(AT);
    for (const other of [ATHLETE_A, ATHLETE_C]) {
      expect(await consentOf(h, other)).toBe(OLD);
      expect(await listHeld(h, other)).toBe(true);
    }
  });

  it.each([
    [
      'the rider stored a key of their own at its origin',
      (store: SqlStore) => store.putAthleteHostedKey(ATHLETE_B, sealed(`${OLD}/v1`, 3)),
    ],
    [
      'the operator’s key is now held for the rider',
      (store: SqlStore) => store.putHostedModelKey(ATHLETE_B, sealed(`${OLD}/v1`, 4)),
    ],
    [
      'the operator’s key moved to another URL at the same origin',
      (store: SqlStore) => store.putHostedModelKey(ATHLETE_A, sealed(`${OLD}/v2`, 5)),
    ],
    [
      'the rider recorded a consent at another time',
      (store: SqlStore) =>
        store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 6 }, false),
    ],
    [
      'the rider recorded a consent to the shared key',
      (store: SqlStore) =>
        store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 5 }, true),
    ],
    [
      'the rider recorded a consent at another origin',
      (store: SqlStore) =>
        store.putHostedConsent({ athleteId: ATHLETE_B, origin: NEW, recordedAt: 5 }, false),
    ],
  ] as const)('keeps the consent and the list where %s since the read', async (_since, since) => {
    harness = await world();
    const h = harness;
    await h.write(since);
    const before = await h.read((store) => store.getHostedConsent(ATHLETE_B));
    expect(before).toBeDefined();
    expect(await h.write((store) => store.withdrawRefusedConsent(ATHLETE_B, READ, AT))).toBe(false);
    expect(await h.read((store) => store.getHostedConsent(ATHLETE_B))).toEqual(before);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });

  it('withdraws the consent and the list in one transaction: a list delete that fails keeps both', async () => {
    harness = await world();
    const h = harness;
    refuseMaskingDeletes(h);
    await expect(
      h.write((store) => store.withdrawRefusedConsent(ATHLETE_B, READ, AT)),
    ).rejects.toThrow();
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });
});

describe('a rider’s own key at another origin (Q10, #4213)', () => {
  it('withdraws a consent given to the shared key at another origin with its list, in its own transaction (#4265)', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 9 }, true),
    );
    // The list delete refused: nothing at all is written, so it ran in the put's own transaction.
    refuseMaskingDeletes(h);
    await expect(
      h.write((store) => store.putAthleteHostedKey(ATHLETE_B, sealed(`${NEW}/v1`, 8))),
    ).rejects.toThrow();
    expect(await h.read((store) => store.getAthleteHostedKey(ATHLETE_B))).toBeUndefined();
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_B)).toBe(true);
  });

  it('withdraws their consent and their list in one transaction: a list delete that fails keeps the key, the consent and the list', async () => {
    harness = await world();
    const h = harness;
    refuseMaskingDeletes(h);
    await expect(
      h.write((store) => store.putAthleteHostedKey(ATHLETE_C, sealed(`${NEW}/v1`, 8))),
    ).rejects.toThrow();
    expect((await h.read((store) => store.getAthleteHostedKey(ATHLETE_C)))?.url).toBe(`${OLD}/v1`);
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
  });

  it('tombstones the list at the key’s time, and keeps both for a key at the same origin', async () => {
    harness = await world();
    const h = harness;
    await h.write((store) => store.putAthleteHostedKey(ATHLETE_C, sealed(`${OLD}/v2`, 8)));
    expect(await consentOf(h, ATHLETE_C)).toBe(OLD);
    expect(await listHeld(h, ATHLETE_C)).toBe(true);
    const moved = sealed(`${NEW}/v1`, 9);
    await h.write((store) => store.putAthleteHostedKey(ATHLETE_C, moved));
    expect(await consentOf(h, ATHLETE_C)).toBeUndefined();
    const tombstone = await h.read((store) =>
      store.getSyncItem(ATHLETE_C, 'masking', MASKING_SYNC_KEY),
    );
    expect(tombstone?.deletedAt).toBe(moved.setAt);
  });
});

describe('a consent for the key the app showed (#4250)', () => {
  const put = (
    h: StoreHarness,
    athleteId: string,
    shareMode: boolean,
    kind: 'own' | 'shared' | undefined,
    origin = OLD,
  ) =>
    h.write((store) =>
      store.putHostedConsent({ athleteId, origin, recordedAt: 40 }, shareMode, kind),
    );

  it.each([
    // B holds no key of their own and reads A's key in Share mode: the shared key.
    ['a rider on the shared key, shown their own key’s', ATHLETE_B, true, 'own', OLD],
    // Their own key at another service removed on another device, in Share
    // mode: they now read the shared key, which their words were not for.
    [
      'a rider on the shared key, shown their own key’s at another service',
      ATHLETE_B,
      true,
      'own',
      NEW,
    ],
    // C holds a key of their own.
    ['a rider with a key of their own, shown the shared key’s', ATHLETE_C, true, 'shared', OLD],
    // Share mode off: no consent is the shared key's.
    ['a rider outside Share mode, shown the shared key’s', ATHLETE_B, false, 'shared', OLD],
    // Share mode off and their own key removed on another device: no key to read at all.
    ['a rider outside Share mode with no key, shown their own key’s', ATHLETE_B, false, 'own', OLD],
  ] as const)(
    'records nothing for %s words, and keeps what was there',
    async (_case, athleteId, shareMode, kind, origin) => {
      harness = await world();
      const h = harness;
      const before = await h.read((store) => store.getHostedConsent(athleteId));
      expect(await put(h, athleteId, shareMode, kind, origin)).toEqual({ outcome: 'key-changed' });
      expect(await h.read((store) => store.getHostedConsent(athleteId))).toEqual(before);
      expect(await listHeld(h, athleteId)).toBe(true);
    },
  );

  it.each([
    ['the shared key’s words on the shared key', ATHLETE_B, true, 'shared', true],
    ['their own key’s words on their own key', ATHLETE_C, true, 'own', false],
    ['their own key’s words outside Share mode', ATHLETE_C, false, 'own', false],
    // A is the operator: the operator's key, held for them, is their own.
    ['their own key’s words on the operator’s key held for them', ATHLETE_A, true, 'own', false],
    ['no kind, as an app older than #4250 sends it', ATHLETE_B, true, undefined, true],
    // Decided as before #4250: recorded with no key to read.
    ['no kind outside Share mode, with no key of their own', ATHLETE_B, false, undefined, false],
  ] as const)(
    'records a consent given to %s',
    async (_case, athleteId, shareMode, kind, shared) => {
      harness = await world();
      const h = harness;
      expect(await put(h, athleteId, shareMode, kind)).toEqual({ outcome: 'stored' });
      expect(await h.read((store) => store.getHostedConsent(athleteId))).toEqual({
        athleteId,
        origin: OLD,
        recordedAt: 40,
        ...(shared ? { shared: true } : {}),
      });
    },
  );
});

describe('the operator’s key’s origin, read as its use reads it (#4250)', () => {
  it.each([
    ['a user name', 'https://someone@models.example/v1'],
    ['a password', 'https://someone:secret@models.example/v1'],
    ['a password and no user name', 'https://:secret@models.example/v1'],
    ['a query', 'https://models.example/v1?account=1'],
    ['a fragment', 'https://models.example/v1#part'],
  ])('decides no consent the shared key’s at a key URL with %s', async (_case, url) => {
    harness = await world();
    const h = harness;
    await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(url, 6)));
    await h.write((store) =>
      store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 41 }, true),
    );
    expect((await h.read((store) => store.getHostedConsent(ATHLETE_B)))?.shared).toBeUndefined();
  });

  it.each([
    'https://models.example/v1',
    ' https://models.example:8443/v1 ',
    'https://someone@models.example/v1',
    'https://:secret@models.example/v1',
    'https://models.example/v1?q=1',
    'https://models.example/v1#f',
    'http://models.example/v1',
    'not a url',
    '',
  ])('names the origin hosted-key.ts names for %j', (url) => {
    expect(hostedKeyOriginOf(url)).toBe(hostedOriginOf(url));
  });
});
