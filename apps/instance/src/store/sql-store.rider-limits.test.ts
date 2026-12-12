// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The store's half of the operator's limits on one rider (#4318): counted in
 * the transaction that writes, so a refusal is decided where the write is and
 * two requests cannot each see room for one more. Every claim is read back on
 * a fresh connection (`docs/agents/quality-gate.md` §5).
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { ActivityIngestion } from './sql-store.ts';
import { createStoreHarness, registrationFixture, type StoreHarness } from './testing/index.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const ANNA = 'athlete-anna';
const BEN = 'athlete-ben';
const NOW = 1_790_000_000;

async function world(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ANNA));
    await store.registerAthlete(registrationFixture(BEN));
  });
  return harness;
}

/** A ride of `fileBytes` whose signed record is 10 bytes: 10 + `fileBytes` against the limit. */
const ride = (athleteId: string, n: number, fileBytes?: number): ActivityIngestion => ({
  athleteId,
  contentSha256: n.toString(16).padStart(64, '0'),
  signedRecord: new Uint8Array(10),
  recordSha256: 'f'.repeat(64),
  now: NOW + n,
  ...(fileBytes === undefined ? {} : { fileBytes }),
});

const held = (opened: StoreHarness, athleteId: string) =>
  opened.read(async (store) => ({
    rides: (await store.listActivityRecords(athleteId)).length,
    storage: await store.riderStorage(athleteId),
    manifest: (await store.listSyncManifest(athleteId, undefined, 100)).length,
  }));

describe('ingesting under a storage limit (#4318)', () => {
  it('writes a ride that reaches it exactly, and writes nothing of one that would pass it', async () => {
    const opened = await world();
    const limits = { storageBytes: 110 };
    expect(
      (await opened.write((store) => store.ingestActivity({ ...ride(ANNA, 1, 100), limits })))
        .outcome,
    ).toBe('stored');
    expect(
      await opened.write((store) => store.ingestActivity({ ...ride(ANNA, 2, 1), limits })),
    ).toEqual({ outcome: 'storage-limit' });
    expect(await held(opened, ANNA)).toEqual({
      rides: 1,
      storage: { bytes: 110, unmeasured: [] },
      manifest: 1,
    });
  });

  it('answers a ride the athlete holds as a duplicate, however full they are', async () => {
    const opened = await world();
    await opened.write((store) => store.ingestActivity(ride(ANNA, 1, 100)));
    const again = await opened.write((store) =>
      store.ingestActivity({ ...ride(ANNA, 1, 100), limits: { storageBytes: 1 } }),
    );
    expect(again.outcome).toBe('duplicate');
  });

  it('counts the athlete’s own rows only', async () => {
    const opened = await world();
    await opened.write((store) => store.ingestActivity(ride(BEN, 1, 1000)));
    expect(
      (
        await opened.write((store) =>
          store.ingestActivity({ ...ride(ANNA, 2, 100), limits: { storageBytes: 110 } }),
        )
      ).outcome,
    ).toBe('stored');
  });
});

describe('ingesting under rides a month (#4318)', () => {
  it('counts the rides held that arrived since the month began, this one included', async () => {
    const opened = await world();
    // One before the month began, which does not count.
    await opened.write((store) => store.ingestActivity(ride(ANNA, 1, 1)));
    const rides = { limit: 1, sinceSeconds: NOW + 10 };
    const at = (n: number) => ({ ...ride(ANNA, n, 1), now: NOW + 10 + n, limits: { rides } });
    // Another athlete's ride this month is theirs, and not counted here.
    await opened.write((store) => store.ingestActivity({ ...ride(BEN, 9, 1), now: NOW + 11 }));
    expect((await opened.write((store) => store.ingestActivity(at(2)))).outcome).toBe('stored');
    expect(await opened.write((store) => store.ingestActivity(at(3)))).toEqual({
      outcome: 'ride-limit',
    });
    expect((await held(opened, ANNA)).rides).toBe(2);
  });
});

describe('an item under a storage limit (#4318)', () => {
  /** An item of `size` bytes of `fill`, under a limit of 100 unless `limited` is false. */
  const item = (key: string, size: number, fill = 1, limited = true) => ({
    athleteId: ANNA,
    kind: 'note' as const,
    key,
    body: new Uint8Array(size).fill(fill),
    digest: `${key}-${String(size)}-${String(fill)}`.padEnd(64, '0'),
    now: NOW,
    ...(limited ? { storageBytes: 100 } : {}),
  });

  it('refuses one that would pass it and grow what is held, and nothing else', async () => {
    const opened = await world();
    expect(await opened.write((store) => store.putSyncItem(item('a', 100)))).toBe('stored');
    expect(await opened.write((store) => store.putSyncItem(item('b', 1)))).toBe('storage-limit');
    // The same size, different bytes: replaced, held no larger.
    expect(await opened.write((store) => store.putSyncItem(item('a', 100, 2)))).toBe('stored');
    expect(await opened.write((store) => store.putSyncItem(item('a', 101, 2)))).toBe(
      'storage-limit',
    );
    const stored = await opened.read((store) => store.getSyncItem(ANNA, 'note', 'a'));
    expect(stored?.body?.[0]).toBe(2);
    expect(await opened.read((store) => store.getSyncItem(ANNA, 'note', 'b'))).toBeUndefined();
  });

  it('lets a rider already over a lowered limit replace an item with one no larger, and add nothing', async () => {
    const opened = await world();
    // Written before the limit was set, or lowered.
    expect(await opened.write((store) => store.putSyncItem(item('a', 150, 1, false)))).toBe(
      'stored',
    );
    expect(await opened.write((store) => store.putSyncItem(item('a', 150, 2)))).toBe('stored');
    expect(await opened.write((store) => store.putSyncItem(item('a', 140, 3)))).toBe('stored');
    expect(await opened.write((store) => store.putSyncItem(item('b', 1)))).toBe('storage-limit');
    expect((await held(opened, ANNA)).storage.bytes).toBe(140);
  });

  it('frees a deleted item’s bytes', async () => {
    const opened = await world();
    await opened.write((store) => store.putSyncItem(item('a', 100)));
    await opened.write((store) => store.deleteSyncItem(ANNA, 'note', 'a', NOW + 1));
    expect(await opened.write((store) => store.putSyncItem(item('b', 100)))).toBe('stored');
  });
});

describe('measuring a ride from before migration 0067 (#4318)', () => {
  it('records the size for the athlete named, and for nobody else holding the same file', async () => {
    const opened = await world();
    // As migration 0067 leaves a ride ingested before it: no size.
    const unmeasured = ride(ANNA, 1);
    await opened.write(async (store) => {
      await store.ingestActivity(unmeasured);
      await store.ingestActivity({ ...unmeasured, athleteId: BEN });
    });
    const content = unmeasured.contentSha256;
    expect((await held(opened, ANNA)).storage).toEqual({ bytes: 10, unmeasured: [content] });
    expect(await opened.write((store) => store.setActivityFileBytes(ANNA, content, 500))).toBe(
      true,
    );
    expect((await held(opened, ANNA)).storage).toEqual({ bytes: 510, unmeasured: [] });
    expect((await held(opened, BEN)).storage).toEqual({ bytes: 10, unmeasured: [content] });
    expect(await opened.write((store) => store.setActivityFileBytes(ANNA, 'e'.repeat(64), 1))).toBe(
      false,
    );
  });

  it('never overwrites a size already recorded, so a racing measurement of 0 loses nothing', async () => {
    const opened = await world();
    const unmeasured = ride(ANNA, 1);
    await opened.write((store) => store.ingestActivity(unmeasured));
    const content = unmeasured.contentSha256;
    expect(await opened.write((store) => store.setActivityFileBytes(ANNA, content, 500))).toBe(
      true,
    );
    // A second measurement that lost the race (the blob read as missing).
    expect(await opened.write((store) => store.setActivityFileBytes(ANNA, content, 0))).toBe(false);
    expect((await held(opened, ANNA)).storage).toEqual({ bytes: 510, unmeasured: [] });
  });
});
