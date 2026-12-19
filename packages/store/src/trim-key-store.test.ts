// SPDX-License-Identifier: Apache-2.0

/**
 * The privacy-zone trim key (#4449, ADR 0004 B): made once per athlete on
 * this device, kept, never readable, and the same key on every later read —
 * because a second key would draw a second trim radius for a ride already
 * shared, which hands an observer two constraints instead of one.
 *
 * Every read is through a fresh connection (`harness.read`), the path the
 * app's next launch takes, and every comparison of two keys is by what they
 * sign: a non-extractable key has no bytes to compare.
 */

import { toHex } from '@onyourleft/domain';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { StoreDecodeError, StoreReferentialError, StoreValidationError } from './errors';
import { athleteId } from './ids';
import { SCHEMA_VERSIONS, TABLE } from './schema';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  resetFixtureIds,
  seedAthletes,
  trimKeyFor,
} from './testing';
import type { StoreHarness } from './testing';
import { ensureTrimKey } from './web-crypto';

let harness: StoreHarness;

beforeEach(async () => {
  resetFixtureIds();
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

/** What a key signs for one (ride, zone) pair: the draw, as the trim makes it. */
async function signs(key: CryptoKey | undefined): Promise<string | undefined> {
  if (key === undefined) return undefined;
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('ride-1\u001fhome'));
  return toHex(new Uint8Array(mac));
}

describe('ensureTrimKey — one key per athlete on this device, kept (#4449)', () => {
  it('makes a key on first use and keeps it: a fresh connection reads the same one', async () => {
    const made = await harness.write((store) => ensureTrimKey(store, ATHLETE_A));
    const read = await harness.read((store) => store.getTrimKey(ATHLETE_A));
    expect(read?.athleteId).toBe(ATHLETE_A);
    expect(await signs(read?.key)).toBe(await signs(made));
    // And the next use is that key, not a new one.
    const again = await harness.write((store) => ensureTrimKey(store, ATHLETE_A));
    expect(await signs(again)).toBe(await signs(made));
  });

  it('makes a key that cannot be read out', async () => {
    const made = await harness.write((store) => ensureTrimKey(store, ATHLETE_A));
    const read = await harness.read((store) => store.getTrimKey(ATHLETE_A));
    expect(made.extractable).toBe(false);
    expect(made.algorithm).toMatchObject({ name: 'HMAC', hash: { name: 'SHA-256' } });
    expect(made.usages).toStrictEqual(['sign']);
    await expect(crypto.subtle.exportKey('raw', made)).rejects.toThrow();
    if (read === undefined) throw new Error('no key was kept');
    await expect(crypto.subtle.exportKey('raw', read.key)).rejects.toThrow();
  });

  it('makes each athlete a key of their own', async () => {
    const mine = await harness.write((store) => ensureTrimKey(store, ATHLETE_A));
    const theirs = await harness.write((store) => ensureTrimKey(store, ATHLETE_B));
    expect(await signs(mine)).not.toBe(await signs(theirs));
  });

  it('ends two first uses at once with ONE key, which both draw with', async () => {
    // Two tabs opening a shared view for the first time: each sees no key and
    // makes one. The store is write-once, so the loser adopts the winner's.
    const [first, second] = await Promise.all([
      harness.write((store) => ensureTrimKey(store, ATHLETE_A)),
      harness.write((store) => ensureTrimKey(store, ATHLETE_A)),
    ]);
    const kept = await harness.read((store) => store.getTrimKey(ATHLETE_A));
    expect(await signs(first)).toBe(await signs(kept?.key));
    expect(await signs(second)).toBe(await signs(kept?.key));
  });
});

describe('putTrimKey — write-once', () => {
  it('refuses a second key, and keeps the first', async () => {
    const first = await trimKeyFor(ATHLETE_A);
    await harness.write((store) => store.putTrimKey(first));
    const second = await trimKeyFor(ATHLETE_A);
    await expect(harness.write((store) => store.putTrimKey(second))).rejects.toBeInstanceOf(
      StoreValidationError,
    );
    const kept = await harness.read((store) => store.getTrimKey(ATHLETE_A));
    expect(await signs(kept?.key)).toBe(await signs(first.key));
  });

  it('refuses a key for an athlete who does not exist', async () => {
    await expect(
      harness.write(async (store) => store.putTrimKey(await trimKeyFor(athleteId('nobody')))),
    ).rejects.toBeInstanceOf(StoreReferentialError);
  });

  it('refuses a hand-edited row on the way out rather than believing it', async () => {
    await harness.discard();
    const raw = new Dexie(harness.databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    await raw.table(TABLE.trimKeys).put({ athleteId: ATHLETE_B, key: 'not a key', createdAt: 1 });
    raw.close();
    await expect(harness.read((store) => store.getTrimKey(ATHLETE_B))).rejects.toBeInstanceOf(
      StoreDecodeError,
    );
  });

  it('goes with the athlete, and only theirs', async () => {
    await harness.write((store) => ensureTrimKey(store, ATHLETE_A));
    const theirs = await harness.write((store) => ensureTrimKey(store, ATHLETE_B));
    await harness.write((store) => store.deleteAthlete(ATHLETE_A));
    await expect(harness.read((store) => store.getTrimKey(ATHLETE_A))).resolves.toBeUndefined();
    const kept = await harness.read((store) => store.getTrimKey(ATHLETE_B));
    expect(await signs(kept?.key)).toBe(await signs(theirs));
  });
});
