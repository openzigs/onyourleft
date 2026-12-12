// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider over the operator's limit loses nothing** (#4318, ADR 0105 D-3.3
 * and D-3.4): an upload that would pass the storage limit, or the rides a
 * month, is refused with its own code and NOTHING is written — and every ride
 * synced before it is read back, through the routes a device reads with and
 * on a fresh connection to the database, as it was.
 *
 * The real handler behind the real listener, the real store on a SQLite file
 * and a blob store the test reads directly, as `ingest.test.ts` runs them.
 */

import { afterEach, describe, expect, it } from 'vitest';

import type { IdentityInstance } from '../auth/identity-testing.ts';
import type { RiderLimits } from '../rider-limits.ts';
import { recordBytes, sha256Bytes } from './sync.ts';
import { authorised, corpusFile, signedRecordOf, syncWorld, uploadBody } from './sync-testing.ts';
import { toHex } from '@onyourleft/domain';

let worlds: IdentityInstance[] = [];
afterEach(async () => {
  for (const world of worlds) await world.close();
  worlds = [];
});

const FIRST = 'nominal-outdoor-ride.fit';
const SECOND = 'paused-laps.fit';
/** A ride far smaller than {@link FIRST}. */
const SMALL = 'heart-rate-16-bit.fit';

const codeOf = (body: unknown): unknown => (body as { error?: { code?: unknown } }).error?.code;

async function limitedWorld(
  count: number,
  riderLimits: RiderLimits,
  options: Parameters<typeof syncWorld>[1] = {},
) {
  const setup = await syncWorld(count, { ...options, config: { riderLimits } });
  worlds.push(setup.world);
  return setup;
}

/** What one ride holds against the limit: its file and its signed record, as the store keeps it. */
async function rideBytes(name: string, activityId: string): Promise<number> {
  const { testDevice } = await import('../auth/identity-testing.ts');
  const bytes = corpusFile(name);
  const record = await signedRecordOf(await testDevice(), bytes, activityId);
  return bytes.byteLength + recordBytes(record).byteLength;
}

const shaOf = async (name: string): Promise<string> => toHex(await sha256Bytes(corpusFile(name)));

/** Everything the instance holds of one rider, read on a fresh connection and by the device's routes. */
async function heldBy(
  world: IdentityInstance,
  rider: { readonly token: string; readonly athleteId: string },
) {
  const fresh = await world.freshRead(async (store) => ({
    records: (await store.listActivityRecords(rider.athleteId))
      .map((record) => record.contentSha256)
      .sort(),
    storage: await store.riderStorage(rider.athleteId),
  }));
  const listed = await authorised(world, rider.token, 'GET', '/v1/activities');
  const manifest = await authorised(world, rider.token, 'GET', '/v1/sync/manifest');
  return {
    ...fresh,
    listed: ((await listed.json()) as { items: { contentSha256: string }[] }).items
      .map((item) => item.contentSha256)
      .sort(),
    live: (
      (await manifest.json()) as { items: { kind: string; key: string; deleted: boolean }[] }
    ).items
      .filter((item) => !item.deleted)
      .map((item) => `${item.kind}:${item.key}`)
      .sort(),
  };
}

describe('the storage limit on one rider (#4318)', () => {
  it('takes a ride that fills it exactly, refuses the next with its own code, and keeps every ride synced before', async () => {
    // The limit is exactly the first ride: equal to it is within it.
    const limit = await rideBytes(FIRST, 'ride-1');
    // Every file sync writes, counted: a ride that plainly will not fit is
    // refused before its file is written, not written and taken back.
    const written: string[] = [];
    const { world, riders } = await limitedWorld(
      1,
      { storageBytes: limit },
      {
        blobStoreSeenBy: (blobs) => ({
          ...blobs,
          put: (bytes, sha) => {
            written.push(sha ?? '');
            return blobs.put(bytes, sha);
          },
        }),
      },
    );
    const [rider] = riders;
    const first = await authorised(
      world,
      rider!.token,
      'POST',
      '/v1/sync/records',
      await uploadBody(rider!.device, corpusFile(FIRST), 'ride-1'),
    );
    expect(first.status, await first.clone().text()).toBe(200);

    const second = await authorised(
      world,
      rider!.token,
      'POST',
      '/v1/sync/records',
      await uploadBody(rider!.device, corpusFile(SECOND), 'ride-2'),
    );
    expect(second.status).toBe(409);
    expect(codeOf(await second.json())).toBe('storage_limit_reached');

    // Nothing of the second was kept, in either store, and the first is whole.
    const firstSha = await shaOf(FIRST);
    const held = await heldBy(world, rider!);
    expect(held.records).toEqual([firstSha]);
    expect(held.listed).toEqual([firstSha]);
    expect(held.live).toEqual([`activity:${firstSha}`]);
    expect(held.storage).toEqual({ bytes: limit, unmeasured: [] });
    expect(world.blobs.has(await shaOf(SECOND))).toBe(false);
    expect(written).toEqual([firstSha]);
    const file = await authorised(world, rider!.token, 'GET', `/v1/sync/files/${firstSha}`);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(corpusFile(FIRST));
  });

  it('answers a ride the rider already holds as the duplicate it is, at the limit', async () => {
    const limit = await rideBytes(FIRST, 'ride-1');
    const { world, riders } = await limitedWorld(1, { storageBytes: limit });
    const [rider] = riders;
    const body = await uploadBody(rider!.device, corpusFile(FIRST), 'ride-1');
    expect((await authorised(world, rider!.token, 'POST', '/v1/sync/records', body)).status).toBe(
      200,
    );
    const again = await authorised(world, rider!.token, 'POST', '/v1/sync/records', body);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ duplicate: true });
  });

  it('never refuses a deletion, and a deleted ride makes room for the next', async () => {
    // Room for the larger of the two, and not for both.
    const limit = await rideBytes(SECOND, 'ride-2');
    const { world, riders } = await limitedWorld(1, { storageBytes: limit });
    const [rider] = riders;
    const send = async (name: string, id: string) =>
      authorised(
        world,
        rider!.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider!.device, corpusFile(name), id),
      );
    expect((await send(FIRST, 'ride-1')).status).toBe(200);
    expect((await send(SECOND, 'ride-2')).status).toBe(409);
    const deleted = await authorised(
      world,
      rider!.token,
      'DELETE',
      `/v1/sync/items/activity/${await shaOf(FIRST)}`,
    );
    expect(deleted.status).toBe(204);
    expect((await send(SECOND, 'ride-2')).status).toBe(200);
    expect((await heldBy(world, rider!)).records).toEqual([await shaOf(SECOND)]);
  });

  it('counts each rider alone: a file another rider holds too is counted against each, and one rider at the limit refuses nobody else', async () => {
    const limit = await rideBytes(FIRST, 'ride-1');
    const { world, riders } = await limitedWorld(2, { storageBytes: limit });
    const [anna, ben] = riders;
    for (const rider of [anna!, ben!]) {
      const answer = await authorised(
        world,
        rider.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider.device, corpusFile(FIRST), 'ride-1'),
      );
      expect(answer.status).toBe(200);
    }
    expect((await heldBy(world, anna!)).storage.bytes).toBe(limit);
    expect((await heldBy(world, ben!)).storage.bytes).toBe(limit);
  });

  it('lets two uploads at once take only the room there is', async () => {
    const limit = await rideBytes(FIRST, 'ride-1');
    // Forced race: each file's write waits until both uploads have passed the
    // handler's pre-check, so only the store's own count can refuse the second.
    let arrived = 0;
    let release: () => void = () => {};
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { world, riders } = await limitedWorld(
      1,
      { storageBytes: limit + 64 },
      {
        blobStoreSeenBy: (blobs) => ({
          ...blobs,
          put: async (bytes, sha) => {
            arrived += 1;
            if (arrived === 2) release();
            await both;
            return blobs.put(bytes, sha);
          },
        }),
      },
    );
    const [rider] = riders;
    const [one, two] = await Promise.all([
      authorised(
        world,
        rider!.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider!.device, corpusFile(FIRST), 'ride-1'),
      ),
      authorised(
        world,
        rider!.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider!.device, corpusFile(SECOND), 'ride-2'),
      ),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    const held = await heldBy(world, rider!);
    expect(held.records).toHaveLength(1);
    // The refused one's file went with it: one blob, the kept ride's.
    expect([...world.blobs.keys()]).toEqual(held.records);
  });

  it('refuses an item that would pass it, keeps the item before it, and lets one be replaced by one no larger', async () => {
    const { world, riders } = await limitedWorld(1, { storageBytes: 100 });
    const [rider] = riders;
    const put = (key: string, body: string) =>
      authorised(world, rider!.token, 'POST', `/v1/sync/items/note/${key}`, { body });
    expect((await put('kept', 'x'.repeat(60))).status).toBe(200);
    const over = await put('over', 'y'.repeat(41));
    expect(over.status).toBe(409);
    expect(codeOf(await over.json())).toBe('storage_limit_reached');
    expect((await authorised(world, rider!.token, 'GET', '/v1/sync/items/note/over')).status).toBe(
      404,
    );
    // Exactly at it is within it.
    expect((await put('fits', 'z'.repeat(40))).status).toBe(200);
    // Replacing one with one no larger never grows what is held.
    expect((await put('kept', 'w'.repeat(60))).status).toBe(200);
    // Growing it does.
    expect((await put('kept', 'w'.repeat(61))).status).toBe(409);
    const kept = await authorised(world, rider!.token, 'GET', '/v1/sync/items/note/kept');
    expect(await kept.json()).toMatchObject({ body: 'w'.repeat(60) });
    expect((await heldBy(world, rider!)).storage.bytes).toBe(100);
  });

  it('always takes the masking guard, the privacy guard every hosted job needs, however full the rider is', async () => {
    const { world, riders } = await limitedWorld(1, { storageBytes: 10 });
    const [rider] = riders;
    const guard = JSON.stringify({ words: ['a word of mine'], zones: [] });
    const put = await authorised(world, rider!.token, 'POST', '/v1/sync/items/masking/guard', {
      body: guard,
    });
    expect(put.status).toBe(200);
    const note = await authorised(world, rider!.token, 'POST', '/v1/sync/items/note/n', {
      body: 'x',
    });
    expect(codeOf(await note.json())).toBe('storage_limit_reached');
  });

  it('takes a masking item under any key but the guard into the count, so the exemption is one key and not a kind', async () => {
    const { world, riders } = await limitedWorld(1, { storageBytes: 10 });
    const [rider] = riders;
    const body = JSON.stringify({ words: ['a word of mine'], zones: [] });
    for (const key of ['k1', 'k2']) {
      const put = await authorised(world, rider!.token, 'POST', `/v1/sync/items/masking/${key}`, {
        body,
      });
      expect(put.status).toBe(409);
      expect(codeOf(await put.json())).toBe('storage_limit_reached');
    }
    expect((await heldBy(world, rider!)).storage.bytes).toBe(0);
  });

  it('measures a ride synced before the file sizes were recorded when an item is put, not only a ride', async () => {
    const limit = await rideBytes(FIRST, 'ride-1');
    const { world, riders } = await limitedWorld(1, { storageBytes: limit + 10 });
    const [rider] = riders;
    const bytes = corpusFile(FIRST);
    const content = await shaOf(FIRST);
    world.blobs.set(content, bytes);
    await world.freshRead(async (store) => {
      const signedRecord = recordBytes(await signedRecordOf(rider!.device, bytes, 'ride-1'));
      await store.ingestActivity({
        athleteId: rider!.athleteId,
        contentSha256: content,
        signedRecord,
        recordSha256: toHex(await sha256Bytes(signedRecord)),
        now: Math.floor(world.clock.ms / 1000),
      });
    });
    const note = await authorised(world, rider!.token, 'POST', '/v1/sync/items/note/n', {
      body: 'x'.repeat(20),
    });
    expect(codeOf(await note.json())).toBe('storage_limit_reached');
  });

  it('measures a ride synced before the file sizes were recorded, from its file, once, and for its rider alone', async () => {
    const limit = await rideBytes(FIRST, 'ride-1');
    const written: string[] = [];
    const { world, riders } = await limitedWorld(
      2,
      { storageBytes: limit },
      {
        blobStoreSeenBy: (blobs) => ({
          ...blobs,
          put: (bytes, sha) => {
            written.push(sha ?? '');
            return blobs.put(bytes, sha);
          },
        }),
      },
    );
    const [anna, ben] = riders;
    // As migration 0067 leaves a ride ingested before it: no size recorded.
    const bytes = corpusFile(FIRST);
    const content = await shaOf(FIRST);
    world.blobs.set(content, bytes);
    await world.freshRead(async (store) => {
      for (const rider of [anna!, ben!]) {
        const signedRecord = recordBytes(await signedRecordOf(rider.device, bytes, 'ride-1'));
        await store.ingestActivity({
          athleteId: rider.athleteId,
          contentSha256: content,
          signedRecord,
          recordSha256: toHex(await sha256Bytes(signedRecord)),
          now: Math.floor(world.clock.ms / 1000),
        });
      }
    });
    expect((await heldBy(world, anna!)).storage).toEqual({
      bytes: limit - bytes.byteLength,
      unmeasured: [content],
    });
    // Anna's next ride, small enough to fit beside her first ride's record
    // alone, is refused: her first ride's file is counted.
    const next = await authorised(
      world,
      anna!.token,
      'POST',
      '/v1/sync/records',
      await uploadBody(anna!.device, corpusFile(SMALL), 'ride-2'),
    );
    expect(codeOf(await next.json())).toBe('storage_limit_reached');
    // Refused from the measured size, before its file was written.
    expect(written).toEqual([]);
    // Recorded for her, and only her: Ben's row of the same file is his own.
    expect((await heldBy(world, anna!)).storage).toEqual({ bytes: limit, unmeasured: [] });
    expect((await heldBy(world, ben!)).storage.unmeasured).toEqual([content]);
  });

  it('records a ride synced before the file sizes were recorded whose file is gone as holding nothing, so it is asked for once', async () => {
    const asked: string[] = [];
    const { world, riders } = await limitedWorld(
      1,
      { storageBytes: 1_000_000 },
      {
        blobStoreSeenBy: (blobs) => ({
          ...blobs,
          get: (sha) => {
            asked.push(sha);
            return blobs.get(sha);
          },
        }),
      },
    );
    const [rider] = riders;
    // A pre-0067 row whose file the blob store does not have.
    const bytes = corpusFile(FIRST);
    const content = await shaOf(FIRST);
    const signedRecord = recordBytes(await signedRecordOf(rider!.device, bytes, 'ride-1'));
    await world.freshRead(async (store) => {
      await store.ingestActivity({
        athleteId: rider!.athleteId,
        contentSha256: content,
        signedRecord,
        recordSha256: toHex(await sha256Bytes(signedRecord)),
        now: Math.floor(world.clock.ms / 1000),
      });
    });
    for (const key of ['n1', 'n2', 'n3']) {
      const note = await authorised(world, rider!.token, 'POST', `/v1/sync/items/note/${key}`, {
        body: 'x',
      });
      expect(note.ok).toBe(true);
    }
    // Asked for once across three requests, and recorded as holding nothing.
    expect(asked.filter((sha) => sha === content)).toEqual([content]);
    const held = await heldBy(world, rider!);
    expect(held.storage.unmeasured).toEqual([]);
    expect(held.records).toEqual([content]);
  });
});

describe('the rides a month on one rider (#4318)', () => {
  it('refuses the ride past it with its own code until the next UTC month, keeping every ride before', async () => {
    const { world, riders } = await limitedWorld(1, { ridesPerMonth: 1 });
    const [rider] = riders;
    // The world's clock: put it a minute before a UTC month turns.
    const turn = Date.UTC(2026, 9, 1);
    world.clock.ms = turn - 60_000;
    const send = async (name: string, id: string) =>
      authorised(
        world,
        rider!.token,
        'POST',
        '/v1/sync/records',
        await uploadBody(rider!.device, corpusFile(name), id),
      );
    expect((await send(FIRST, 'ride-1')).status).toBe(200);
    const refused = await send(SECOND, 'ride-2');
    expect(refused.status).toBe(409);
    expect(codeOf(await refused.json())).toBe('ride_limit_reached');
    expect((await heldBy(world, rider!)).records).toEqual([await shaOf(FIRST)]);
    expect(world.blobs.has(await shaOf(SECOND))).toBe(false);

    world.clock.ms = turn;
    expect((await send(SECOND, 'ride-2')).status).toBe(200);
    expect((await heldBy(world, rider!)).records).toEqual(
      [await shaOf(FIRST), await shaOf(SECOND)].sort(),
    );
  });
});
