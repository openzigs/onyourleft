// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator's key offered to other riders, in the store (#3512, ADR 0105
 * D-6.2, keeping ADR 0046 Q10's consent rule whole): **changing the endpoint
 * withdraws every rider's consent to it; rotating the key at the same endpoint
 * does not.** Each read back on a fresh connection (`StoreHarness.read`).
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';
import { MASKING_ITEM_KEY } from '../analysis/masking-item.ts';
import { MASKING_SYNC_KEY, type SealedHostedModelKey } from './sql-store.ts';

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
      await store.putHostedConsent({ athleteId, origin: OLD, recordedAt: 5 });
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

  it('withdraws nothing when the key is set for the first time, or for no athlete', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      await store.putHostedConsent({ athleteId: ATHLETE_B, origin: OLD, recordedAt: 5 });
    });
    expect(
      await h.write((store) => store.putHostedModelKey(ATHLETE_A, sealed(`${NEW}/v1`))),
    ).toEqual({ outcome: 'no-athlete' });
    expect(await consentOf(h, ATHLETE_B)).toBe(OLD);
  });
});
