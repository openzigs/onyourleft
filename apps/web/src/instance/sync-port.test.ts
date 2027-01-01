// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The sync port (#1195) against the REAL instance: what it offers, that every
 * request it makes is sealed, what a sync that fails part-way reports and
 * leaves, and what admitting a key writes. The shell half — the screen, the
 * press, the device staying canonical — is `sync-shell.test.tsx`.
 */

import { readFileSync } from 'node:fs';

import { toHex, unixSeconds } from '@onyourleft/domain';
import {
  activityId as toActivityId,
  ensureDeviceSigningKey,
  webCryptoSha256,
  type ActivityId,
} from '@onyourleft/store';
import {
  createStoreHarness,
  workoutFor,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { rideSummaryOf } from '../ride-analysis/ride-summary';
import { raceRouteOf } from '../detail/race-consent';
import { importActivityFiles } from '../transfer/import-batch';
import { workoutsChangedBySync } from '../workouts/changed-by-sync';
import { WEB_BUILD_TEXT, type LoadedFrom } from './instance-pin';
import {
  createInstancePort,
  INSTANCE_SESSION_STORAGE_KEY,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import type { ZoneSweep } from './leaderboard-port';
import { answeringTransport, createSyncPort, SYNC_REFUSAL_TEXT } from './sync-port';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from './sign-in';
import { LOADED_FROM_A_WEBSITE, LOADED_LOCALLY } from './testing';

interface IdentityInstance {
  readonly instance: { handler(request: Request): Promise<Response> };
  readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
  answeringAs(path: string, answer: () => Response): (request: Request) => Promise<Response>;
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: { bodyLimitBytes?: number }): Promise<IdentityInstance>;
}

const INSTANCE = (path: string): string =>
  new URL(`../../../instance/src/${path}`, import.meta.url).href;
const CORPUS = new URL('../../../../packages/fit/fixtures/corpus/', import.meta.url);
const NOW = unixSeconds(1_790_000_000);

let testing: IdentityTesting;
const worlds: IdentityInstance[] = [];
const harnesses: StoreHarness[] = [];

beforeAll(async () => {
  testing = (await import(
    /* @vite-ignore */ INSTANCE('auth/identity-testing.ts')
  )) as IdentityTesting;
});

afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close();
  for (const harness of harnesses.splice(0)) await harness.destroy();
});

async function world(): Promise<IdentityInstance> {
  const started = await testing.startIdentityInstance({ bodyLimitBytes: 1024 * 1024 });
  worlds.push(started);
  return started;
}

/** Every request, handed to the instance's own handler, counted — and dropped where told. */
function wire(on: IdentityInstance) {
  const seen: string[] = [];
  /** The ordinals of SEALED requests to drop, unsent, as a network that lost them would. */
  const drop = new Set<number>();
  let sealedCount = 0;
  const send: InstanceSend = async (url, init) => {
    const path = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
    seen.push(path);
    if (path === 'POST /v1/sealed') {
      sealedCount += 1;
      if (drop.has(sealedCount)) throw new TypeError('the network went away');
    }
    return on.instance.handler(new Request(url, init));
  };
  return {
    send,
    seen,
    drop,
    resetCount: () => {
      sealedCount = 0;
    },
  };
}

function mapStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

async function device(
  send: InstanceSend,
  loadedFrom: LoadedFrom = LOADED_LOCALLY,
  afterSync?: () => Promise<ZoneSweep | undefined>,
) {
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  await harness.write((store) => {
    open = store;
    return Promise.resolve();
  });
  const store = (): PersistentStore => open as PersistentStore;
  const storage = mapStorage();
  const signingKey = () => ensureDeviceSigningKey(store(), LOCAL_ATHLETE, { now: () => NOW });
  const sealing = { storage, loadedFrom, signingKey, send, now: () => NOW * 1000 };
  const instance = createInstancePort({
    ...sealing,
    ensureLocalAthlete: () => ensureLocalAthlete(store(), NOW),
  });
  const sync = createSyncPort({
    ...sealing,
    store,
    athleteId: LOCAL_ATHLETE,
    timeZone: 'Europe/London',
    rideSummary: (id) => rideSummaryOf(store(), LOCAL_ATHLETE)(id),
    newDocumentId: () => crypto.randomUUID(),
    raceRoute: (id) => raceRouteOf(store(), LOCAL_ATHLETE, webCryptoSha256)(id),
    ...(afterSync === undefined ? {} : { afterSync }),
  });
  return { harness, storage, store, instance, sync };
}

let rideCounter = 0;
async function importRides(harness: StoreHarness, names: readonly string[]): Promise<ActivityId[]> {
  await harness.write((store) => ensureLocalAthlete(store, NOW));
  const report = await harness.write((store) =>
    importActivityFiles({
      sources: names.map((name) => ({
        fileName: name,
        bytes: () => Promise.resolve(new Uint8Array(readFileSync(new URL(name, CORPUS)))),
      })),
      store,
      athleteId: LOCAL_ATHLETE,
      newActivityId: () => toActivityId(`port-ride-${String((rideCounter += 1))}`),
      now: () => NOW,
      digest: async (bytes) => toHex(await webCryptoSha256(bytes)),
      timeZone: 'Europe/London',
    }),
  );
  expect(report.imported).toBe(names.length);
  return report.outcomes.map((outcome) => outcome.activityId as ActivityId);
}

/** Every ride row on the device, whole. */
const rideRows = (on: Awaited<ReturnType<typeof device>>) =>
  on.harness.write(async (store) =>
    JSON.stringify(
      await store.listActivitySummaries(LOCAL_ATHLETE, {
        orderBy: 'startedAt',
        direction: 'ascending',
        limit: 50,
      }),
    ),
  );

describe('what the sync port offers (#1195)', () => {
  it('offers nothing and sends nothing on a device with no instance', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    expect(on.sync.availability()).toEqual({ kind: 'none' });
    expect((await on.sync.sync()).kind).toBe('refused');
    expect(net.seen).toEqual([]);
    // The file's first case, which opens the first instance world. Under
    // 300 ms on every green `main` run read, and 3 077 ms under coverage
    // (nightly 38492085167, EPYC 9V74), 62 % of Vitest's 5 s default. About
    // three times the slowest CI figure (docs/agents/ci.md §4c, #1262).
  }, 10_000);

  it('is closed with the web-build sentence in a copy a website served, and sends nothing', async () => {
    const w = await world();
    const net = wire(w);
    const local = await device(net.send);
    await importRides(local.harness, []);
    const card = (await w.instanceKeys.show()).card;
    expect(await local.instance.connect(testing.TEST_ORIGIN, 'Anna', card)).toMatchObject({
      kind: 'connected',
    });
    const website = await device(net.send, LOADED_FROM_A_WEBSITE);
    for (const key of [INSTANCE_ACCOUNT_STORAGE_KEY, INSTANCE_SESSION_STORAGE_KEY]) {
      const value = local.storage.getItem(key);
      if (value !== null) website.storage.setItem(key, value);
    }
    net.seen.length = 0;
    expect(website.sync.availability()).toEqual({ kind: 'closed', text: WEB_BUILD_TEXT });
    expect(await website.sync.sync()).toEqual({ kind: 'refused', text: WEB_BUILD_TEXT });
    expect(net.seen).toEqual([]);
    // The owner's wording of 2026-11-26 (#1755), read back from what the
    // website copy shows: the On Your Left app, never one platform's.
    const closed = website.sync.availability();
    if (closed.kind !== 'closed') throw new Error(`expected closed, got ${closed.kind}`);
    expect(closed.text).toBe(
      'Encrypted features are not offered in a copy of the app loaded from a website, because ' +
        'whoever serves a website’s code could change it to take the encryption out. Use the On ' +
        'Your Left app, or a copy of the app saved on this device.',
    );
    expect(closed.text).not.toMatch(/Android/);
  });
});

describe('every request a sync makes is sealed (#1195, ADR 0047 D-7)', () => {
  it('reaches the instance only through POST /v1/sealed, after reading its keys', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, ['nominal-outdoor-ride.fit', 'paused-laps.fit']);
    const card = (await w.instanceKeys.show()).card;
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', card);
    expect(on.sync.availability()).toEqual({ kind: 'offered' });
    net.seen.length = 0;
    const outcome = await on.sync.sync();
    expect(outcome).toMatchObject({ kind: 'synced', report: { pushed: 2, failures: [] } });
    expect(new Set(net.seen)).toEqual(new Set(['GET /v1/instance/keys', 'POST /v1/sealed']));
  });

  it('joins a sync already running rather than starting a second', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const first = on.sync.sync();
    expect(on.sync.sync()).toBe(first);
    expect(await first).toMatchObject({ kind: 'synced', report: { pushed: 1 } });
  });
});

describe('what runs after a sync (#4283)', () => {
  it('runs once a sync has run, and a failure of it is not the sync’s', async () => {
    const w = await world();
    const net = wire(w);
    let swept = 0;
    const on = await device(net.send, LOADED_LOCALLY, () => {
      swept += 1;
      return Promise.reject(new Error('the sweep failed'));
    });
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const outcome = await on.sync.sync();
    expect(outcome).toMatchObject({ kind: 'synced', report: { pushed: 1 } });
    // A sweep that failed is one that could not be asked: `undefined`, never a rejection.
    expect(outcome.kind === 'synced' ? await outcome.swept : 'not synced').toBeUndefined();
    expect(swept).toBe(1);
  });

  it('reports the sync before the sweep has run, and starts the next sweep only after it (#4470)', async () => {
    const w = await world();
    const net = wire(w);
    const finish: ((sweep: ZoneSweep) => void)[] = [];
    const on = await device(
      net.send,
      LOADED_LOCALLY,
      () => new Promise<ZoneSweep>((resolve) => finish.push(resolve)),
    );
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);

    // The sweep has not finished, and the sync has reported.
    const first = await on.sync.sync();
    expect(first).toMatchObject({ kind: 'synced', report: { pushed: 1 } });
    await Promise.resolve();
    expect(finish).toHaveLength(1);
    // A second sync reports too, and its sweep waits for the first one's.
    const second = await on.sync.sync();
    expect(second).toMatchObject({ kind: 'synced', report: { pushed: 0 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finish).toHaveLength(1);

    const done = { withdrawnSegments: 1, withdrawnRides: 0, failed: 0 };
    finish[0]!(done);
    expect(first.kind === 'synced' ? await first.swept : undefined).toEqual(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finish).toHaveLength(2);
    finish[1]!({ ...done, failed: 1 });
    expect(second.kind === 'synced' ? await second.swept : undefined).toEqual({
      ...done,
      failed: 1,
    });
  });

  it('sweeps after a sync the instance answered and refused, and not after one it did not answer (#4472)', async () => {
    const w = await world();
    const net = wire(w);
    const done = { withdrawnSegments: 0, withdrawnRides: 0, failed: 2 };
    let swept = 0;
    let refusing = true;
    const answered = w.answeringAs('/v1/sync/manifest', () =>
      Response.json({ error: { code: 'validation_failed' } }, { status: 400 }),
    );
    const on = await device(
      async (url, init) => (refusing ? answered(new Request(url, init)) : net.send(url, init)),
      LOADED_LOCALLY,
      () => {
        swept += 1;
        return Promise.resolve(done);
      },
    );
    await importRides(on.harness, ['paused-laps.fit']);
    refusing = false;
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    refusing = true;
    const refused = await on.sync.sync();
    expect(refused).toMatchObject({ kind: 'refused', text: SYNC_REFUSAL_TEXT.other });
    expect(refused.swept === undefined ? 'no sweep' : await refused.swept).toEqual(done);
    expect(swept).toBe(1);

    // Not answered at all: there is no instance to sweep against, and no sweep.
    refusing = false;
    net.resetCount();
    net.drop.add(1);
    const unanswered = await on.sync.sync();
    expect(unanswered).toEqual({ kind: 'refused', text: SYNC_REFUSAL_TEXT['no-answer'] });
    expect(swept).toBe(1);
  });

  it('does not sweep after a sync the instance refused to slow this device down, or while failing (#4472)', async () => {
    const w = await world();
    let swept = 0;
    let answer = (): Response =>
      Response.json({ error: { code: 'rate_limited' } }, { status: 429 });
    const answered = w.answeringAs('/v1/sync/manifest', () => answer());
    let refusing = false;
    const net = wire(w);
    const on = await device(
      async (url, init) => (refusing ? answered(new Request(url, init)) : net.send(url, init)),
      LOADED_LOCALLY,
      () => {
        swept += 1;
        return Promise.resolve(undefined);
      },
    );
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    refusing = true;
    const failing: readonly (() => Response)[] = [
      () => Response.json({ error: { code: 'rate_limited' } }, { status: 429 }),
      () => Response.json({ error: { code: 'internal' } }, { status: 500 }),
      () => Response.json({ error: { code: 'unavailable' } }, { status: 503 }),
      () => new Response('Bad gateway', { status: 502 }),
    ];
    for (const next of failing) {
      answer = next;
      const refused = await on.sync.sync();
      expect(refused).toEqual({ kind: 'refused', text: SYNC_REFUSAL_TEXT.other });
    }
    expect(swept).toBe(0);
  });

  it('does not sweep after a sync the instance refused for the sign-in (#4472)', async () => {
    const w = await world();
    let swept = 0;
    const answered = w.answeringAs('/v1/sync/manifest', () =>
      Response.json({ error: { code: 'unauthenticated' } }, { status: 401 }),
    );
    let refusing = false;
    const net = wire(w);
    const on = await device(
      async (url, init) => (refusing ? answered(new Request(url, init)) : net.send(url, init)),
      LOADED_LOCALLY,
      () => {
        swept += 1;
        return Promise.resolve(undefined);
      },
    );
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    refusing = true;
    expect(await on.sync.sync()).toEqual({
      kind: 'refused',
      text: SYNC_REFUSAL_TEXT['signed-out'],
    });
    expect(swept).toBe(0);
  });

  it('queues at most one sweep behind the running one, shared by the syncs while it waits (#4470)', async () => {
    const w = await world();
    const net = wire(w);
    const finish: ((sweep: ZoneSweep) => void)[] = [];
    const on = await device(
      net.send,
      LOADED_LOCALLY,
      () => new Promise<ZoneSweep>((resolve) => finish.push(resolve)),
    );
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const swept = async (outcome: Awaited<ReturnType<typeof on.sync.sync>>) =>
      outcome.kind === 'synced' ? await outcome.swept : 'not synced';

    // The first sync's sweep runs; three more syncs while it does.
    const first = await on.sync.sync();
    await Promise.resolve();
    expect(finish).toHaveLength(1);
    const later = [await on.sync.sync(), await on.sync.sync(), await on.sync.sync()];

    const done = { withdrawnSegments: 0, withdrawnRides: 0, failed: 0 };
    finish[0]!(done);
    expect(await swept(first)).toEqual(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // One sweep waited behind it, not three, and it is running now.
    expect(finish).toHaveLength(2);
    // Started, it read the zones before this sync: the sync queues its own.
    const next = await on.sync.sync();
    const after = { ...done, withdrawnSegments: 2 };
    finish[1]!(after);
    // The one sweep answers for all three syncs that shared it.
    expect(await Promise.all(later.map(swept))).toEqual([after, after, after]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finish).toHaveLength(3);
    finish[2]!(done);
    expect(await swept(next)).toEqual(done);
  });

  it('lets a sync the instance refused share the sweep already waiting (#4470, #4472)', async () => {
    const w = await world();
    const net = wire(w);
    const finish: ((sweep: ZoneSweep) => void)[] = [];
    let refusing = false;
    const answered = w.answeringAs('/v1/sync/manifest', () =>
      Response.json({ error: { code: 'validation_failed' } }, { status: 400 }),
    );
    const on = await device(
      async (url, init) => (refusing ? answered(new Request(url, init)) : net.send(url, init)),
      LOADED_LOCALLY,
      () => new Promise<ZoneSweep>((resolve) => finish.push(resolve)),
    );
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);

    // One sweep runs; a completed sync queues the one behind it.
    const first = await on.sync.sync();
    await Promise.resolve();
    expect(finish).toHaveLength(1);
    const completed = await on.sync.sync();
    // A refused sync while that one waits shares it rather than queueing another.
    refusing = true;
    const refused = await on.sync.sync();
    expect(refused).toMatchObject({ kind: 'refused', text: SYNC_REFUSAL_TEXT.other });

    const done = { withdrawnSegments: 0, withdrawnRides: 0, failed: 0 };
    finish[0]!(done);
    expect(first.kind === 'synced' ? await first.swept : 'not synced').toEqual(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finish).toHaveLength(2);
    const after = { ...done, failed: 1 };
    finish[1]!(after);
    expect(completed.kind === 'synced' ? await completed.swept : 'not synced').toEqual(after);
    expect(refused.kind === 'refused' ? await refused.swept : 'not refused').toEqual(after);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finish).toHaveLength(2);
  });

  it('has nothing to wait for with no sweep to run', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    expect(await on.sync.sync()).not.toHaveProperty('swept');
  });
});

describe('a sync that fails part-way (#1195)', () => {
  it('reports what failed, leaves every local row as it was, and sends it again next time', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    const ids = await importRides(on.harness, ['nominal-outdoor-ride.fit', 'paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const before = await rideRows(on);
    // Sealed request 1 reads the manifest, 2 pushes the first ride, 3 the second: lost.
    // The two fixtures start at the same second, so the key breaks the tie, as a
    // string: port-ride-10 goes before port-ride-9.
    const second = [...ids].sort()[1];
    net.resetCount();
    net.drop.add(3);
    const first = await on.sync.sync();
    expect(first).toMatchObject({
      kind: 'synced',
      report: { pushed: 1, failures: [{ kind: 'activity', key: second, reason: 'no-answer' }] },
    });
    expect(await rideRows(on)).toBe(before);
    net.drop.clear();
    const again = await on.sync.sync();
    expect(again).toMatchObject({ kind: 'synced', report: { pushed: 1, failures: [] } });
    expect(await rideRows(on)).toBe(before);
  });

  it('stops, and says so, when the manifest itself is not answered', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, ['paused-laps.fit']);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    net.resetCount();
    net.drop.add(1);
    expect(await on.sync.sync()).toEqual({ kind: 'refused', text: SYNC_REFUSAL_TEXT['no-answer'] });
  });

  it('turns a request that throws into an answer of that one thing, never a thrown sync', async () => {
    const failing = answeringTransport({
      json: () => Promise.reject(new Error('gone')),
      bytes: () => Promise.reject(new Error('gone')),
    });
    expect(await failing.json('GET', '/v1/sync/manifest')).toEqual({
      status: 0,
      body: { error: { code: 'no-answer' } },
    });
    expect((await failing.bytes('/v1/sync/files/x')).status).toBe(0);
  });
});

describe('a saved workout a sync replaces', () => {
  it('is marked in the storage the port was given, which the Ride screen reads', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await on.harness.write((store) => ensureLocalAthlete(store, NOW));
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const first = workoutFor(LOCAL_ATHLETE, { name: 'First' });
    const second = { ...first, name: 'Second', workout: { ...first.workout, name: 'Second' } };
    await on.harness.write((store) => store.putWorkout(first));
    expect(await on.sync.sync()).toMatchObject({ report: { workoutsPushed: 1, failures: [] } });
    const base = (await on.harness.write((store) => store.listSyncBase(LOCAL_ATHLETE))).find(
      (row) => row.kind === 'workout' && row.key === first.id,
    );
    if (base === undefined) throw new Error('the first sync left no base row');
    await on.harness.write((store) => store.putWorkout(second));
    expect(await on.sync.sync()).toMatchObject({ report: { workoutsPushed: 1, failures: [] } });
    expect([...workoutsChangedBySync(on.storage)]).toStrictEqual([]);

    // The device as one that last synced before that change: its first
    // workout, and the base row of its first sync.
    await on.harness.write(async (store) => {
      await store.putWorkout(first);
      await store.putSyncBase(base);
    });
    expect(await on.sync.sync()).toMatchObject({
      kind: 'synced',
      report: { workoutsPulled: 1, workoutsPushed: 0, failures: [] },
    });
    const held = await on.harness.write((store) => store.listWorkouts(LOCAL_ATHLETE));
    expect(held.map((row) => row.name)).toStrictEqual(['Second']);
    expect([...workoutsChangedBySync(on.storage)]).toStrictEqual([first.id]);
  });
});

describe('admitting a key (#1195, #898)', () => {
  it('writes an admitted key, refuses what is not one, and never writes this device’s own', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, []);
    const trusted = () => on.store().listTrustedDeviceKeys(LOCAL_ATHLETE);
    const other = 'ab'.repeat(32);
    for (const bad of ['AB'.repeat(32), 'ab'.repeat(31), 'not a key']) {
      expect(await on.sync.admitKey(bad)).toEqual({
        kind: 'refused',
        text: SYNC_REFUSAL_TEXT['not-a-key'],
      });
    }
    const own = toHex((await ensureDeviceSigningKey(on.store(), LOCAL_ATHLETE)).publicKey);
    expect(await on.sync.admitKey(own)).toEqual({ kind: 'admitted' });
    expect(await trusted()).toEqual([]);
    expect(await on.sync.admitKey(other)).toEqual({ kind: 'admitted' });
    expect((await trusted()).map((row) => row.publicKey)).toEqual([other]);
    expect(net.seen).toEqual([]);
  });
});

describe('the consent to health data, after sign-up (#3974)', () => {
  it('reads the account’s consent, gives it sealed, and reads it back', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, []);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    net.seen.length = 0;
    expect(await on.sync.healthDataConsent()).toBe('missing');
    expect(await on.sync.consentToHealthData()).toEqual({ kind: 'given' });
    expect(await on.sync.healthDataConsent()).toBe('given');
    // Sealed, every request: the account and the consent are D-7's.
    expect(new Set(net.seen)).toEqual(new Set(['GET /v1/instance/keys', 'POST /v1/sealed']));
  });

  it('says it was not recorded when the instance does not answer', async () => {
    const w = await world();
    const net = wire(w);
    const on = await device(net.send);
    await importRides(on.harness, []);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    net.resetCount();
    net.drop.add(1);
    expect(await on.sync.consentToHealthData()).toEqual({
      kind: 'refused',
      text: SYNC_REFUSAL_TEXT['consent-not-given'],
    });
    expect(await on.sync.healthDataConsent()).toBe('missing');
  });

  it('says it was not recorded when something else answers in the instance’s place', async () => {
    const w = await world();
    const net = wire(w);
    let refuseConsent = false;
    // A proxy's 503 for the sealed request, where the instance would have answered.
    const send: InstanceSend = (url, init) =>
      refuseConsent && init.method === 'POST' && new URL(url).pathname === '/v1/sealed'
        ? Promise.resolve(new Response('Service Unavailable', { status: 503 }))
        : net.send(url, init);
    const on = await device(send);
    await importRides(on.harness, []);
    await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    refuseConsent = true;
    expect(await on.sync.consentToHealthData()).toEqual({
      kind: 'refused',
      text: SYNC_REFUSAL_TEXT['consent-not-given'],
    });
    refuseConsent = false;
    expect(await on.sync.healthDataConsent()).toBe('missing');
  });

  // The instance's own 200, sealed back, whose body holds no date: a 200 is not a consent.
  for (const [named, body] of [
    ['a null date', { healthDataConsentedAt: null }],
    ['no date at all', {}],
  ] as const) {
    it(`says it was not recorded when the instance answers 200 with ${named}`, async () => {
      const w = await world();
      const net = wire(w);
      let answerConsent = false;
      const answered = w.answeringAs('/v1/auth/health-data-consent', () => Response.json(body));
      const send: InstanceSend = (url, init) =>
        answerConsent ? answered(new Request(url, init)) : net.send(url, init);
      const on = await device(send);
      await importRides(on.harness, []);
      await on.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
      answerConsent = true;
      expect(await on.sync.consentToHealthData()).toEqual({
        kind: 'refused',
        text: SYNC_REFUSAL_TEXT['consent-not-given'],
      });
      answerConsent = false;
      expect(await on.sync.healthDataConsent()).toBe('missing');
    });
  }

  it('sends nothing from a copy a website served', async () => {
    const w = await world();
    const net = wire(w);
    const local = await device(net.send);
    await importRides(local.harness, []);
    await local.instance.connect(testing.TEST_ORIGIN, 'Anna', (await w.instanceKeys.show()).card);
    const website = await device(net.send, LOADED_FROM_A_WEBSITE);
    for (const key of [INSTANCE_ACCOUNT_STORAGE_KEY, INSTANCE_SESSION_STORAGE_KEY]) {
      const value = local.storage.getItem(key);
      if (value !== null) website.storage.setItem(key, value);
    }
    net.seen.length = 0;
    expect(await website.sync.healthDataConsent()).toBe('unknown');
    expect(await website.sync.consentToHealthData()).toEqual({
      kind: 'refused',
      text: WEB_BUILD_TEXT,
    });
    expect(net.seen).toEqual([]);
  });
});
