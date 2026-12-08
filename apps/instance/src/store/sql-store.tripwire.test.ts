// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The tripwire's record** (`sealed_hybrid_device`, ADR 0109 D-5) is pruned
 * and erased (#3935). Its rows are device PUBLIC keys and name no athlete by a
 * foreign key, so neither the schema-derived erasure nor anything else would
 * ever delete one: a revoked key, a key that never registered and an erased
 * athlete's keys all stayed for good.
 *
 * Read back through `sealedHybridBefore`, the read the route makes, from a
 * store opened afresh.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const T0 = 1_790_000_000;
const DAY = 86_400;
const UNHELD = 'a-key-that-never-registered';
const REVOKED = 'a-revoked-key-of-a';
const LATER = 'a-later-key';

async function sealedBefore(h: StoreHarness, keys: readonly string[]): Promise<boolean[]> {
  return h.read(async (store) => Promise.all(keys.map((key) => store.sealedHybridBefore(key))));
}

describe('the tripwire’s record — #3935, ADR 0109 D-5', () => {
  it('forgets a key no athlete holds live once it is older than the cut-off, and keeps every held key', async () => {
    harness = await createStoreHarness();
    const held = `key-of-${ATHLETE_A}`;
    await harness.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      await store.putDeviceKey({
        publicKey: REVOKED,
        athleteId: ATHLETE_A,
        addedAt: T0,
        revokedAt: T0 + 10,
      });
      for (const key of [held, UNHELD, REVOKED]) {
        await store.recordHybridDevice(key, T0, T0 - DAY);
      }
    });
    expect(await sealedBefore(harness, [held, UNHELD, REVOKED])).toEqual([true, true, true]);

    // Inside the cut-off: nothing is forgotten.
    await harness.write((store) => store.recordHybridDevice(LATER, T0 + DAY, T0));
    expect(await sealedBefore(harness, [held, UNHELD, REVOKED])).toEqual([true, true, true]);

    // Past it: the unheld and the revoked key go; the live key stays, and so
    // does the key recorded now, whether or not anybody holds it yet.
    await harness.write((store) => store.recordHybridDevice(LATER, T0 + DAY + 1, T0 + 1));
    expect(await sealedBefore(harness, [held, UNHELD, REVOKED, LATER])).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it('is erased with the athlete whose keys it names, revoked keys included, and no other athlete’s', async () => {
    harness = await createStoreHarness();
    const a = `key-of-${ATHLETE_A}`;
    const b = `key-of-${ATHLETE_B}`;
    const bRevoked = 'a-revoked-key-of-b';
    await harness.write(async (store) => {
      await store.registerAthlete(registrationFixture(ATHLETE_A));
      await store.registerAthlete(registrationFixture(ATHLETE_B));
      await store.putDeviceKey({
        publicKey: bRevoked,
        athleteId: ATHLETE_B,
        addedAt: T0,
        revokedAt: T0 + 10,
      });
      for (const key of [a, b, bRevoked]) await store.recordHybridDevice(key, T0, T0 - DAY);
    });
    await harness.write((store) => store.eraseAthlete(ATHLETE_B));
    expect(await sealedBefore(harness, [a, b, bRevoked])).toEqual([true, false, false]);
  });
});
