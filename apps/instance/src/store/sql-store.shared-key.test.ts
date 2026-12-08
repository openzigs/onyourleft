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
import type { SealedHostedModelKey } from './sql-store.ts';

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
    for (const athleteId of [ATHLETE_A, ATHLETE_B, ATHLETE_C]) {
      await store.putHostedConsent({ athleteId, origin: OLD, recordedAt: 5 });
    }
  });
  return h;
}

const consentOf = (h: StoreHarness, athleteId: string) =>
  h.read(async (store) => (await store.getHostedConsent(athleteId))?.origin);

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
