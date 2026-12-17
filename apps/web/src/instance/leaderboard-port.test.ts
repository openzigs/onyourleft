// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Segments and leaderboards on an instance (#68), end to end against the REAL
 * instance: Bea publishes a segment cut from her own ride and shares her
 * effort on it; Anna, a different athlete, finds it in the instance's list,
 * adds it to her device, and reads Bea's time on its board — every request
 * sealed. Then everything that must send nothing: a private segment, an end in
 * a privacy zone, no instance, and an answer that is not what it claims.
 */

import { readFileSync } from 'node:fs';

import {
  createSegment,
  geographicPosition,
  publishedDefinitionOf,
  publishedSegmentId,
  seconds,
  metres,
  toHex,
  unixSeconds,
  type DegreesLatitude,
  type DegreesLongitude,
  type SegmentVisibility,
} from '@onyourleft/domain';
import {
  activityId as toActivityId,
  ensureDeviceSigningKey,
  privacyZoneId,
  segmentEffortId,
  segmentId as toSegmentId,
  webCryptoSha256,
  type ActivityId,
  type SegmentEffortRecord,
  type SegmentRecord,
} from '@onyourleft/store';
import {
  createStoreHarness,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { rideSummaryOf } from '../ride-analysis/ride-summary';
import { raceRouteOf } from '../detail/race-consent';
import { importActivityFiles } from '../transfer/import-batch';
import type { LoadedFrom } from './instance-pin';
import {
  createInstancePort,
  INSTANCE_SESSION_STORAGE_KEY,
  instanceEraser,
  type InstanceStorage,
} from './instance-port';
import type { InstanceSend } from './instance-transport';
import {
  createLeaderboardPort,
  FROM_THE_INSTANCE_REFUSAL,
  HELD_STORAGE_KEY,
  IN_A_ZONE_REFUSAL,
  MAXIMUM_LISTED_RIDES,
  MAXIMUM_SWEEP_PAGES,
  MAXIMUM_SWEEP_WITHDRAWAL_CALLS,
  NOT_PUBLIC_REFUSAL,
  parseBoard,
  parseSegmentList,
  pathEntersPrivacyZone,
  type ZoneSweep,
} from './leaderboard-port';
import { shareSentence, shareTone } from '../segments/InstanceBoard';
import { ACCOUNT_UNCONFIRMED_TEXT } from './account-unconfirmed';
import { INSTANCE_ACCOUNT_STORAGE_KEY, readInstanceAccount } from './sign-in';
import { createSyncPort } from './sync-port';
import { LOADED_LOCALLY } from './testing';

interface IdentityInstance {
  readonly instance: { handler(request: Request): Promise<Response> };
  /** The instance's segments, which its routes call: spied on to count, or hold, what a sweep reads (#4470). */
  readonly segments: Record<
    'get' | 'board' | 'list' | 'shareEfforts',
    (...args: never[]) => Promise<unknown>
  >;
  readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
  answeringAs(
    path: string,
    answer: () => Response,
    options?: { readonly sealed?: boolean },
  ): (request: Request) => Promise<Response>;
  /** A second connection to the instance's file: a read the instance's own store did not serve. */
  freshRead<T>(
    read: (store: {
      getActivityRecord(
        athleteId: string,
        contentSha256: string,
      ): Promise<{ readonly visibility?: string } | undefined>;
      setActivityVisibility(
        athleteId: string,
        contentSha256: string,
        visibility: 'private' | 'followers' | 'public',
      ): Promise<boolean>;
      withdrawSegment(athleteId: string, segmentId: string): Promise<boolean>;
      putBlock(athleteId: string, blockedAthleteId: string, at: number): Promise<void>;
      putActivityRecord(record: {
        athleteId: string;
        contentSha256: string;
        signedRecord: Uint8Array;
        receivedAt: number;
      }): Promise<unknown>;
      publishSegment(
        athleteId: string,
        segment: {
          id: string;
          name: string;
          sport: 'ride' | 'run';
          distanceMetres: number;
          definition: string;
          createdAt: number;
        },
      ): Promise<string>;
      replaceSegmentEfforts(
        athleteId: string,
        segmentId: string,
        contentSha256: string,
        efforts: readonly {
          id: string;
          startedAt: number;
          elapsedSeconds: number;
          visibility: 'public' | 'private-match';
          excludedReason: string | null;
        }[],
        now: number,
      ): Promise<string>;
    }) => Promise<T>,
  ): Promise<T>;
  close(): Promise<void>;
}

interface IdentityTesting {
  readonly TEST_ORIGIN: string;
  startIdentityInstance(options?: {
    bodyLimitBytes?: number;
    /** #3983: the hosted sign-up, which holds an unconfirmed account's writes. */
    usernames?: 'required';
    emailRecovery?: boolean;
    config?: { usernames?: 'required' };
    /** #4485: its store's commits not synced to the disk, for a case of hundreds of writes. */
    unsynced?: boolean;
  }): Promise<IdentityInstance>;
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

async function world(
  hosted = false,
  unsynced = false,
): Promise<{ w: IdentityInstance; send: InstanceSend; seen: string[] }> {
  const w = await testing.startIdentityInstance({
    bodyLimitBytes: 1024 * 1024,
    unsynced,
    // #3983: one setting, read by the identity and by `GET /instance`, as one Config is.
    ...(hosted
      ? { usernames: 'required', emailRecovery: true, config: { usernames: 'required' } }
      : {}),
  });
  worlds.push(w);
  const seen: string[] = [];
  const send: InstanceSend = async (url, init) => {
    seen.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    return w.instance.handler(new Request(url, init));
  };
  return { w, send, seen };
}

function mapStorage(): InstanceStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

let counter = 0;

async function device(send: InstanceSend, loadedFrom: LoadedFrom = LOADED_LOCALLY) {
  const harness = createStoreHarness();
  harnesses.push(harness);
  let open: PersistentStore | undefined;
  await harness.write((store) => {
    open = store;
    return ensureLocalAthlete(store, NOW);
  });
  const store = (): PersistentStore => open as PersistentStore;
  const storage = mapStorage();
  const signingKey = () => ensureDeviceSigningKey(store(), LOCAL_ATHLETE, { now: () => NOW });
  const sealing = { storage, loadedFrom, signingKey, send, now: () => NOW * 1000 };
  const instance = createInstancePort({
    ...sealing,
    ensureLocalAthlete: () => ensureLocalAthlete(store(), NOW),
  });
  const boards = createLeaderboardPort({ ...sealing, store, athleteId: LOCAL_ATHLETE });
  const sync = createSyncPort({
    ...sealing,
    store,
    athleteId: LOCAL_ATHLETE,
    timeZone: 'Europe/London',
    rideSummary: (id) => rideSummaryOf(store(), LOCAL_ATHLETE)(id),
    newDocumentId: () => crypto.randomUUID(),
    raceRoute: (id) => raceRouteOf(store(), LOCAL_ATHLETE, webCryptoSha256)(id),
    // #4283: as `late-ports.ts` binds it.
    afterSync: () => boards.sweepZones(),
  });
  /** A fresh handle for the device's code after a `harness.read`, which closes the old one. */
  const reopen = (): Promise<void> =>
    harness.write((fresh) => {
      open = fresh;
      return Promise.resolve();
    });
  return { harness, storage, store, reopen, instance, sync, boards };
}

type Device = Awaited<ReturnType<typeof device>>;

async function connected(send: InstanceSend, w: IdentityInstance, name: string): Promise<Device> {
  const on = await device(send);
  const card = (await w.instanceKeys.show()).card;
  expect(await on.instance.connect(testing.TEST_ORIGIN, name, card)).toMatchObject({
    kind: 'connected',
  });
  return on;
}

/** A ride from the corpus, imported on the device only. */
async function importedRide(
  on: Device,
  fileName = 'nominal-outdoor-ride.fit',
): Promise<ActivityId> {
  const report = await on.harness.write((store) =>
    importActivityFiles({
      sources: [
        {
          fileName,
          bytes: () => Promise.resolve(new Uint8Array(readFileSync(new URL(fileName, CORPUS)))),
        },
      ],
      store,
      athleteId: LOCAL_ATHLETE,
      newActivityId: () => toActivityId(`board-ride-${String((counter += 1))}`),
      now: () => NOW,
      digest: async (bytes) => toHex(await webCryptoSha256(bytes)),
      timeZone: 'Europe/London',
    }),
  );
  return report.outcomes[0]?.activityId as ActivityId;
}

/**
 * A sync, and the zone sweep it started after reporting (#4470), both done:
 * what the sweep came to.
 */
async function syncedAndSwept(on: Device): Promise<ZoneSweep | undefined> {
  const outcome = await on.sync.sync();
  expect(outcome).toMatchObject({ kind: 'synced', report: { failures: [] } });
  return outcome.kind === 'synced' ? outcome.swept : undefined;
}

/** A ride from the corpus, imported, and synced to the instance. */
async function syncedRide(on: Device): Promise<{ id: ActivityId; startedAt: number }> {
  const id = await importedRide(on);
  await syncedAndSwept(on);
  const ride = await on.store().getActivity(LOCAL_ATHLETE, id);
  return { id, startedAt: ride!.startedAt };
}

/** A segment on this device: a northbound 555 m, at made-up coordinates, with its own random id. */
function ownSegment(visibility: SegmentVisibility = 'public', name = 'North climb'): SegmentRecord {
  const segment = createSegment({
    id: `local-${String((counter += 1))}`,
    createdBy: LOCAL_ATHLETE,
    name,
    sport: 'ride',
    geometry: Array.from({ length: 6 }, (_, index) =>
      geographicPosition((10 + index * 0.001) as DegreesLatitude, 20 as DegreesLongitude),
    ),
    elevationSource: 'none',
    visibility,
    createdAt: NOW,
  });
  return { ...segment, id: toSegmentId(segment.id), createdBy: LOCAL_ATHLETE };
}

async function withSegment(on: Device, segment: SegmentRecord): Promise<SegmentRecord> {
  await on.harness.write((store) => store.putSegment(segment));
  return segment;
}

function effortOn(
  segment: SegmentRecord,
  ride: { id: ActivityId; startedAt: number },
  elapsed: number,
  visibility: SegmentEffortRecord['visibility'] = 'public',
): SegmentEffortRecord {
  return {
    id: segmentEffortId(`effort-${String((counter += 1))}`),
    athleteId: LOCAL_ATHLETE,
    segmentId: segment.id,
    activityId: ride.id,
    startedAt: unixSeconds(ride.startedAt + 10),
    elapsed: seconds(elapsed),
    deviation: metres(3),
    visibility,
    attributes: {},
  };
}

describe('a board across two riders, through the instance (#68)', () => {
  it('lets Anna add Bea’s published segment and read Bea’s time on it — every call sealed', async () => {
    const { w, send, seen } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);

    expect(await bea.boards.publishRefusal(segment)).toBeUndefined();
    expect(await bea.boards.standing(segment)).toEqual({ kind: 'not-published', segmentId });
    expect(await bea.boards.publish(segment)).toBe('published');
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'published',
      segmentId,
      yours: true,
    });
    expect(await bea.boards.share(segment, [effortOn(segment, ride, 95)])).toEqual({
      rides: 1,
      notSynced: 0,
      failed: 0,
    });
    // The ride is public HERE too, read back off the device's own store.
    expect((await bea.store().getActivity(LOCAL_ATHLETE, ride.id))?.visibility).toBe('public');

    const anna = await connected(send, w, 'Anna');
    seen.length = 0;
    const listed = await anna.boards.listSegments();
    expect(
      listed?.map((each) => ({ segmentId: each.segmentId, name: each.name, yours: each.yours })),
    ).toEqual([{ segmentId, name: 'North climb', yours: false }]);
    // Measured by the instance from the path, never told it.
    expect(listed?.[0]?.distanceMetres).toBeCloseTo(segment.distance, 6);
    expect(await anna.boards.addSegment(segmentId)).toBe('added');
    const added = await anna.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId));
    expect(added?.name).toBe('North climb');
    expect(added?.geometry).toEqual(segment.geometry);
    // Added from the instance: never offered back to it, and already on it.
    expect(await anna.boards.publishRefusal(added!)).toBe(FROM_THE_INSTANCE_REFUSAL);
    expect(await anna.boards.addSegment(segmentId)).toBe('already');

    const board = await anna.boards.board(segmentId, 'instance', 'all-time');
    expect(board).toEqual({
      scope: 'instance',
      period: 'all-time',
      hazardous: false,
      rows: [
        {
          rank: 1,
          rider: 'Bea',
          yours: false,
          elapsedSeconds: 95,
          effortId: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
          excluded: null,
        },
      ],
    });
    // Sealed, like every instance call: no segment, ride or name leaves in the clear.
    expect(new Set(seen)).toEqual(new Set(['GET /v1/instance/keys', 'POST /v1/sealed']));

    // Bea takes it off: the board is empty, and her ride as it was.
    expect(await bea.boards.withdraw(segment, [effortOn(segment, ride, 95)])).toEqual({
      rides: 1,
      notSynced: 0,
      failed: 0,
    });
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    // Only its publisher withdraws the segment; then it is gone for everybody.
    expect(await anna.boards.withdrawSegment(segmentId)).toBe(false);
    expect(await bea.boards.withdrawSegment(segmentId)).toBe(true);
    expect(await anna.boards.board(segmentId, 'instance', 'all-time')).toBeUndefined();
    expect(await bea.boards.standing(segment)).toEqual({ kind: 'not-published', segmentId });
    expect(
      (await bea.harness.read((store) => store.getActivity(LOCAL_ATHLETE, ride.id)))?.visibility,
    ).toBe('public');
  }, 30_000);

  it('shares a `private-match` effort for the rider alone, and counts a ride not synced yet', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    const unsynced = { id: toActivityId('never-synced'), startedAt: ride.startedAt };
    expect(
      await bea.boards.share(segment, [
        effortOn(segment, ride, 95, 'private-match'),
        effortOn(segment, unsynced, 90),
        // An excluded effort is not sent at all (#69's).
        effortOn(
          segment,
          { id: toActivityId('excluded'), startedAt: ride.startedAt },
          1,
          'excluded',
        ),
      ]),
    ).toEqual({ rides: 1, notSynced: 1, failed: 0 });
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', yours: true, elapsedSeconds: 95 }),
    ]);
  }, 30_000);
});

describe('a drafted effort is not offered to an instance’s board (#2451, ADR 0066 D-5.2)', () => {
  it('sends none, and makes no ride public for one', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    const before = (await bea.harness.read((store) => store.getActivity(LOCAL_ATHLETE, ride.id)))
      ?.visibility;
    expect(before).not.toBe('public');
    await bea.reopen();
    const drafted = { ...effortOn(segment, ride, 80), drafted: true };

    // A ride whose only effort here was drafted: nothing is sent, nothing made public.
    expect(await bea.boards.share(segment, [drafted])).toEqual({
      rides: 0,
      notSynced: 0,
      failed: 0,
    });
    expect(
      (await bea.harness.read((store) => store.getActivity(LOCAL_ATHLETE, ride.id)))?.visibility,
    ).toBe(before);
    await bea.reopen();

    // Beside an undrafted one, only the undrafted is on either board.
    expect(await bea.boards.share(segment, [drafted, effortOn(segment, ride, 95)])).toEqual({
      rides: 1,
      notSynced: 0,
      failed: 0,
    });
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', yours: true, elapsedSeconds: 95 }),
    ]);
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', elapsedSeconds: 95 }),
    ]);
  }, 30_000);
});

describe('integrity, through the instance (#69)', () => {
  it('flags another rider’s time off the board, and a segment as hazardous, from the device', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const beaRide = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    await bea.boards.share(segment, [effortOn(segment, beaRide, 95)]);

    const anna = await connected(send, w, 'Anna');
    const annaRide = await syncedRide(anna);
    expect(await anna.boards.addSegment(segmentId)).toBe('added');
    // Before Anna has an effort of her own there, her flag is refused.
    const beaEffort = (await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows[0]
      ?.effortId;
    expect(await anna.boards.flagEffort(segmentId, beaEffort ?? '', 'vehicle')).toBe('refused');
    const added = await anna.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId));
    await anna.boards.share(added!, [effortOn(added!, annaRide, 100)]);

    expect(await anna.boards.flagEffort(segmentId, beaEffort ?? '', 'vehicle')).toBe('flagged');
    expect(await anna.boards.flagEffort(segmentId, beaEffort ?? '', 'vehicle')).toBe('already');
    expect(
      (await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows.map((row) => row.rider),
    ).toEqual(['Anna']);
    const own = await bea.boards.board(segmentId, 'personal', 'all-time');
    expect(own?.rows).toEqual([
      expect.objectContaining({
        rank: null,
        excluded: expect.stringMatching(/^Flagged/) as string,
      }),
    ]);

    // Two riders are not enough to switch a board off; the third is.
    const cy = await connected(send, w, 'Cy');
    const cyRide = await syncedRide(cy);
    expect(await cy.boards.addSegment(segmentId)).toBe('added');
    const cySegment = (await cy.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    await cy.boards.share(cySegment, [effortOn(cySegment, cyRide, 105)]);
    expect(await anna.boards.flagHazard(segmentId, 'junction')).toBe('flagged');
    expect(await bea.boards.flagHazard(segmentId, 'junction')).toBe('flagged');
    expect(await bea.boards.board(segmentId, 'instance', 'all-time')).toMatchObject({
      hazardous: false,
    });
    expect(await cy.boards.flagHazard(segmentId, 'junction')).toBe('flagged');
    const hazardous = await bea.boards.board(segmentId, 'instance', 'all-time');
    expect(hazardous).toMatchObject({ hazardous: true, rows: [] });
  }, 30_000);

  it('excludes an impossible time a device sent as public, and tells only its rider why', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    // Five seconds over about 555 m: more than 100 m/s, sent as though it counted.
    expect(await bea.boards.share(segment, [effortOn(segment, ride, 5)])).toMatchObject({
      rides: 1,
    });
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({
        rank: null,
        excluded: expect.stringMatching(/^Excluded automatically/) as string,
      }),
    ]);
  }, 30_000);
});

/** A privacy zone on Bea's device, centred on `centre`. */
async function zoneAt(on: Device, centre: SegmentRecord['start']['position']): Promise<void> {
  await on.harness.write((store) =>
    store.putPrivacyZone({
      id: privacyZoneId(`zone-${String((counter += 1))}`),
      athleteId: LOCAL_ATHLETE,
      centre,
      radius: metres(200),
      label: 'Zone',
      createdAt: NOW,
    }),
  );
}

/** The ride's visibility on the instance, read off a store the instance's own did not serve. */
async function onTheInstance(w: IdentityInstance, on: Device, ride: ActivityId): Promise<unknown> {
  const account = readInstanceAccount(on.storage);
  const file = (await on.store().listSyncBase(LOCAL_ATHLETE)).find(
    (row) => row.activityId === ride,
  )?.key;
  expect(account).toBeDefined();
  expect(file).toBeDefined();
  return (
    await w.freshRead((store) =>
      store.getActivityRecord(account!.instanceAthleteId, file as string),
    )
  )?.visibility;
}

/** Set the ride's visibility on the instance directly, as an earlier share would have. */
async function setOnTheInstance(
  w: IdentityInstance,
  on: Device,
  ride: ActivityId,
  visibility: 'private' | 'followers' | 'public',
): Promise<void> {
  const account = readInstanceAccount(on.storage);
  const file = (await on.store().listSyncBase(LOCAL_ATHLETE)).find(
    (row) => row.activityId === ride,
  )?.key;
  expect(
    await w.freshRead((store) =>
      store.setActivityVisibility(account!.instanceAthleteId, file as string, visibility),
    ),
  ).toBe(true);
}

/** This device's leaderboard record, read straight from its storage by its name. */
const heldRecord = (on: Device): string | null =>
  on.storage.getItem('oyl.instance-leaderboards.v1');

/** The ride's visibility on the device, read on a fresh connection. */
async function onDevice(on: Device, ride: ActivityId): Promise<unknown> {
  const visibility = (await on.harness.read((store) => store.getActivity(LOCAL_ATHLETE, ride)))
    ?.visibility;
  await on.reopen();
  return visibility;
}

describe('withdrawing, and a share that fails (#68)', () => {
  it('takes a ride’s efforts off one segment only, and leaves its visibility as it was', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const north = await withSegment(bea, ownSegment('public', 'North climb'));
    const south = await withSegment(bea, ownSegment('public', 'South climb'));
    expect(await bea.boards.publish(north)).toBe('published');
    expect(await bea.boards.publish(south)).toBe('published');
    const northId = await publishedSegmentId(publishedDefinitionOf(north), webCryptoSha256);
    const southId = await publishedSegmentId(publishedDefinitionOf(south), webCryptoSha256);
    expect((await bea.boards.share(north, [effortOn(north, ride, 95)])).rides).toBe(1);
    expect((await bea.boards.share(south, [effortOn(south, ride, 80)])).rides).toBe(1);

    expect((await bea.boards.withdraw(north, [effortOn(north, ride, 95)])).rides).toBe(1);

    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.board(northId, 'instance', 'all-time'))?.rows).toEqual([]);
    // The other segment's effort is still on its board, from the same ride…
    expect((await anna.boards.board(southId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', yours: false, elapsedSeconds: 80 }),
    ]);
    // …and the ride is as the rider left it, here and there.
    expect(await onDevice(bea, ride.id)).toBe('public');
    expect(await onTheInstance(w, bea, ride.id)).toBe('public');
  }, 30_000);

  it('puts the ride back as it was, here and there, when the instance does not take the efforts', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    // Before the ride began: the instance refuses an effort outside its recorded time.
    const outside = {
      ...effortOn(segment, ride, 95),
      startedAt: unixSeconds(ride.startedAt - 600),
    };
    expect(await bea.boards.share(segment, [outside])).toEqual({
      rides: 0,
      notSynced: 0,
      failed: 1,
    });
    expect(await onDevice(bea, ride.id)).toBe('private');
    expect(await onTheInstance(w, bea, ride.id)).toBe('private');
  }, 30_000);

  it('puts the instance’s visibility back to what the INSTANCE had, not what the device had', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    // Public here, private there: the instance's default for every synced ride.
    await bea.harness.write((store) =>
      store.setActivityVisibility(LOCAL_ATHLETE, ride.id, 'public'),
    );
    const outside = {
      ...effortOn(segment, ride, 95),
      startedAt: unixSeconds(ride.startedAt - 600),
    };
    expect((await bea.boards.share(segment, [outside])).failed).toBe(1);
    expect(await onDevice(bea, ride.id)).toBe('public');
    expect(await onTheInstance(w, bea, ride.id)).toBe('private');
  }, 30_000);

  for (const held of ['followers', 'public'] as const) {
    it(`puts the instance back to \`${held}\` when it had that and the efforts are refused`, async () => {
      const { w, send } = await world();
      const bea = await connected(send, w, 'Bea');
      const ride = await syncedRide(bea);
      const segment = await withSegment(bea, ownSegment());
      expect(await bea.boards.publish(segment)).toBe('published');
      await setOnTheInstance(w, bea, ride.id, held);
      const outside = {
        ...effortOn(segment, ride, 95),
        startedAt: unixSeconds(ride.startedAt - 600),
      };
      expect((await bea.boards.share(segment, [outside])).failed).toBe(1);
      expect(await onTheInstance(w, bea, ride.id)).toBe(held);
      expect(await onDevice(bea, ride.id)).toBe('private');
    }, 30_000);
  }

  it('puts the ride back as it was on the device when the instance does not take its visibility', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const file = (await bea.store().listSyncBase(LOCAL_ATHLETE)).find(
      (row) => row.activityId === ride.id,
    )?.key as string;
    const refusing = w.answeringAs(`/v1/sync/records/${file}/visibility`, () =>
      Response.json({ error: { code: 'internal' } }, { status: 500 }),
    );
    const flaky = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => refusing(new Request(url, init)),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    expect((await flaky.share(segment, [effortOn(segment, ride, 95)])).failed).toBe(1);
    expect(await onDevice(bea, ride.id)).toBe('private');
    expect(await onTheInstance(w, bea, ride.id)).toBe('private');
  }, 30_000);
});

describe('publishing a segment the instance holds already (#4448)', () => {
  it('says `hidden` when it came from a rider hidden from this one, and records nothing to withdraw', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const bea = await connected(send, w, 'Bea');
    const idOn = (on: Device) => readInstanceAccount(on.storage)!.instanceAthleteId;
    const annas = await withSegment(anna, ownSegment());
    expect(await anna.boards.publish(annas)).toBe('published');
    await w.freshRead((store) => store.putBlock(idOn(anna), idOn(bea), NOW));

    // The same definition, cut on Bea's own device.
    const beas = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(beas), webCryptoSha256);
    expect(await bea.boards.publish(beas)).toBe('hidden');
    // What it said is what her app reads: not there for her, and nothing held.
    expect(await bea.boards.standing(beas)).toEqual({ kind: 'not-published', segmentId });
    expect(bea.storage.getItem(HELD_STORAGE_KEY) ?? '').not.toContain(segmentId);
  });

  it('the control: from a rider this one sees, it is published as before', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const bea = await connected(send, w, 'Bea');
    expect(await anna.boards.publish(await withSegment(anna, ownSegment()))).toBe('published');
    const beas = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(beas), webCryptoSha256);
    expect(await bea.boards.publish(beas)).toBe('published');
    expect(await bea.boards.standing(beas)).toEqual({ kind: 'published', segmentId, yours: false });
  });

  it('reads an instance from before #4448, which sends no `visible`, as before: published, and still recorded to withdraw', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    // Published again: an instance from before #4448 answers "already here"
    // with no `visible` at all.
    const older = w.answeringAs(
      '/v1/segments',
      () => Response.json({ segmentId, createdAt: NOW, published: false }),
      { sealed: true },
    );
    const port = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => older(new Request(url, init)),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    expect(await port.publish(segment)).toBe('published');
    // Read back as her app reads it: still hers, still on record to withdraw.
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'published',
      segmentId,
      yours: true,
    });
    expect(heldRecord(bea)).toContain(segmentId);
  });
});

describe('withdrawing by the rider’s own list of shared efforts (#4473)', () => {
  /** Anna publishes; Bea adds it and shares an effort; Cy reads the board. */
  async function sharedOnAnnas() {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const published = await withSegment(anna, ownSegment());
    expect(await anna.boards.publish(published)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(published), webCryptoSha256);
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const segment = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    const cy = await connected(send, w, 'Cy');
    const onCysBoard = async () =>
      (await cy.boards.board(segmentId, 'instance', 'all-time'))?.rows.map((row) => row.rider);
    expect(await onCysBoard()).toEqual(['Bea']);
    const idOn = (on: Device) => readInstanceAccount(on.storage)!.instanceAthleteId;
    return { w, anna, bea, segment, segmentId, onCysBoard, idOn };
  }

  it('takes off an effort on a segment the rider can no longer see, one this device holds no record of', async () => {
    const { w, anna, bea, segment, segmentId, onCysBoard, idOn } = await sharedOnAnnas();
    await w.freshRead((store) => store.putBlock(idOn(anna), idOn(bea), NOW));
    // The segment is out of Bea's sight now, but her effort is still on Cy's board.
    expect(await bea.boards.board(segmentId, 'personal', 'all-time')).toBeUndefined();
    expect(await onCysBoard()).toEqual(['Bea']);

    // None of her efforts here: only the instance's list names the ride.
    expect(await bea.boards.withdraw(segment, [])).toEqual({ rides: 1, notSynced: 0, failed: 0 });
    expect(await onCysBoard()).toEqual([]);
  });

  it('the control: the same withdrawal on a segment the rider still sees', async () => {
    const { bea, segment, segmentId, onCysBoard } = await sharedOnAnnas();
    expect(await bea.boards.board(segmentId, 'personal', 'all-time')).toBeDefined();

    expect(await bea.boards.withdraw(segment, [])).toEqual({ rides: 1, notSynced: 0, failed: 0 });
    expect(await onCysBoard()).toEqual([]);
  });

  /** Bea's port, its instance's answer to the list replaced by `answer`. */
  function answeringList(
    w: IdentityInstance,
    bea: Device,
    answer: () => Response,
    sent?: string[],
    sealed = false,
  ) {
    const replaced = w.answeringAs('/v1/segment-efforts', answer, { sealed });
    return createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => {
        sent?.push(new URL(url).pathname);
        return replaced(new Request(url, init));
      },
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
  }

  /**
   * Bea, with an effort shared on a segment of her own from one synced ride —
   * on an `unsynced` world for a case of hundreds of writes (#4485).
   */
  async function beaShared(unsynced = false) {
    const { w, send } = await world(false, unsynced);
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    return { w, bea, ride, segment, segmentId };
  }

  it('says a list it could not read apart from a ride refused, and still offers the segment to withdraw', async () => {
    const { w, bea, ride, segment } = await beaShared();
    const flaky = answeringList(w, bea, () =>
      Response.json({ error: { code: 'internal' } }, { status: 500 }),
    );
    // The ride this device knows is still taken off; no ride was refused.
    const outcome = await flaky.withdraw(segment, [effortOn(segment, ride, 95)]);
    expect(outcome).toEqual({ rides: 1, notSynced: 0, failed: 0, unlisted: true });
    expect(shareSentence(outcome, 'Withdrew')).not.toContain('did not take');
    expect(shareSentence(outcome, 'Withdrew')).toBe(
      'Withdrew efforts from 1 ride. Your instance’s list of the efforts you shared could not be read, so efforts were withdrawn only from the rides this device knows about. Any others are still shared. Try again later.',
    );
    expect(shareTone(outcome)).toBe('warning');
    expect(JSON.parse(heldRecord(bea)!)).toMatchObject({
      segments: { [segment.id]: { shared: true } },
    });
  });

  it('says only that the list could not be read when nothing was withdrawn', async () => {
    const { w, bea, segment } = await beaShared();
    const flaky = answeringList(w, bea, () =>
      Response.json({ error: { code: 'internal' } }, { status: 500 }),
    );
    const outcome = await flaky.withdraw(segment, []);
    expect(outcome).toEqual({ rides: 0, notSynced: 0, failed: 0, unlisted: true });
    expect(shareSentence(outcome, 'Withdrew')).toBe(
      'Your instance’s list of the efforts you shared could not be read, so efforts were withdrawn only from the rides this device knows about. Any others are still shared. Try again later.',
    );
  });

  it('says what happened, rides refused included, when the instance could not be reached at all', async () => {
    const { bea, ride, segment } = await beaShared();
    const offline = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: () => Promise.reject(new Error('offline')),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    const outcome = await offline.withdraw(segment, [effortOn(segment, ride, 95)]);
    expect(outcome).toEqual({ rides: 0, notSynced: 0, failed: 1, unlisted: true });
    expect(shareSentence(outcome, 'Withdrew')).toBe(
      'Withdrew efforts from 0 rides. Your instance did not take 1 ride; nothing about it changed there. Your instance’s list of the efforts you shared could not be read either, so any efforts there are still shared. Try again later.',
    );
    // A ride not synced, or one held for an unconfirmed address, is said too.
    const unlisted = { rides: 0, failed: 0, unlisted: true } as const;
    expect(shareSentence({ ...unlisted, notSynced: 1 }, 'Withdrew')).toContain(
      '1 ride is not on your instance yet',
    );
    expect(shareSentence({ ...unlisted, notSynced: 0, unconfirmed: true }, 'Withdrew')).toContain(
      ACCOUNT_UNCONFIRMED_TEXT,
    );
  });

  it('takes a not-found answer that did not come from the instance as a list it could not read', async () => {
    const { w, bea, ride, segment } = await beaShared();
    const between = answeringList(w, bea, () =>
      Response.json({ error: { code: 'not_found' } }, { status: 404 }),
    );
    const outcome = await between.withdraw(segment, [effortOn(segment, ride, 95)]);
    expect(outcome).toEqual({ rides: 1, notSynced: 0, failed: 0, unlisted: true });
    expect(shareTone(outcome)).toBe('warning');
    // Still offered: efforts this device does not know of may still be shared.
    expect(JSON.parse(heldRecord(bea)!)).toMatchObject({
      segments: { [segment.id]: { shared: true } },
    });
  });

  it('goes by this device’s own record, as before, on an instance that has no list (a sealed `404`)', async () => {
    const { w, bea, ride, segment, segmentId } = await beaShared();
    const older = answeringList(
      w,
      bea,
      () => Response.json({ error: { code: 'not_found' } }, { status: 404 }),
      undefined,
      true,
    );
    const outcome = await older.withdraw(segment, [effortOn(segment, ride, 95)]);
    expect(outcome).toEqual({ rides: 1, notSynced: 0, failed: 0 });
    expect(shareTone(outcome)).toBe('success');
    // Withdrawn, so no longer offered as shared; and off the board.
    expect(JSON.parse(heldRecord(bea)!)).toMatchObject({
      segments: { [segment.id]: { shared: false } },
    });
    expect((await bea.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
  });

  it('asks the list for this segment only, so a rider with many efforts elsewhere can still withdraw', async () => {
    const { w, bea, segment, segmentId } = await beaShared(true);
    const athlete = readInstanceAccount(bea.storage)!.instanceAthleteId;
    const file = (await bea.store().listSyncBase(LOCAL_ATHLETE)).find(
      (row) => row.kind === 'activity',
    )!.key;
    // A hundred other segments, twenty efforts each from the same ride: a list
    // of every one is larger than the app reads of any answer.
    await w.freshRead(async (store) => {
      for (let other = 0; other < 100; other += 1) {
        const id = other.toString(16).padStart(32, 'c');
        await store.publishSegment(athlete, {
          id,
          name: `Elsewhere ${String(other)}`,
          sport: 'ride',
          distanceMetres: 555,
          definition: '{}',
          createdAt: NOW,
        });
        await store.replaceSegmentEfforts(
          athlete,
          id,
          file,
          Array.from({ length: 20 }, (_, index) => ({
            id: `${id}${index.toString(16).padStart(2, '0')}`,
            startedAt: NOW + index,
            elapsedSeconds: 200,
            visibility: 'public' as const,
            excludedReason: null,
          })),
          NOW,
        );
      }
      return Promise.resolve();
    });

    // None of her efforts here: only the list names the ride.
    expect(await bea.boards.withdraw(segment, [])).toEqual({ rides: 1, notSynced: 0, failed: 0 });
    expect((await bea.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
  });

  it('sends at most a hundred listed rides one by one, and reports the rest as still to withdraw', async () => {
    const { w, bea, segment, segmentId } = await beaShared(true);
    const athlete = readInstanceAccount(bea.storage)!.instanceAthleteId;
    // A hundred and five more of her rides on the instance, each with an effort
    // shared on this segment, none of which this device knows.
    await w.freshRead(async (store) => {
      for (let index = 0; index < 105; index += 1) {
        const content = index.toString(16).padStart(64, 'd');
        await store.putActivityRecord({
          athleteId: athlete,
          contentSha256: content,
          signedRecord: new TextEncoder().encode(`ride ${String(index)}`),
          receivedAt: NOW,
        });
        await store.replaceSegmentEfforts(
          athlete,
          segmentId,
          content,
          [
            {
              id: index.toString(16).padStart(32, 'e'),
              startedAt: NOW,
              elapsedSeconds: 200,
              visibility: 'public',
              excludedReason: null,
            },
          ],
          NOW,
        );
      }
      return Promise.resolve();
    });
    const first = await bea.boards.withdraw(segment, []);
    // A hundred taken off; the other six (her synced ride's among them) not asked.
    expect(first).toEqual({ rides: 100, notSynced: 0, failed: 0, remaining: 6 });
    expect(shareSentence(first, 'Withdrew')).toBe(
      'Withdrew efforts from 100 rides. 6 more rides have efforts you shared on this segment, not withdrawn this time: withdraw again to take them off.',
    );
    expect(shareTone(first)).toBe('warning');
    expect(JSON.parse(heldRecord(bea)!)).toMatchObject({
      segments: { [segment.id]: { shared: true } },
    });

    // The next withdrawal lists, and takes off, the rest.
    const second = await bea.boards.withdraw(segment, []);
    expect(second).toEqual({ rides: 6, notSynced: 0, failed: 0 });
    expect(shareTone(second)).toBe('success');
    expect(JSON.parse(heldRecord(bea)!)).toMatchObject({
      segments: { [segment.id]: { shared: false } },
    });
    expect((await bea.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
  });

  it('sends nothing for a listed file that is not a SHA-256, nor for one on another segment', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    const forged = w.answeringAs('/v1/segment-efforts', () =>
      Response.json({
        items: [
          { segmentId, content: '../../v1/account' },
          { segmentId: 'f'.repeat(32), content: 'a'.repeat(64) },
        ],
      }),
    );
    const sent: string[] = [];
    const listing = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => {
        sent.push(new URL(url).pathname);
        return forged(new Request(url, init));
      },
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    expect(await listing.withdraw(segment, [])).toEqual({ rides: 0, notSynced: 0, failed: 0 });
    // The one sealed call was the list itself.
    expect(sent.filter((path) => path === '/v1/sealed')).toHaveLength(1);
  });
});

describe('a segment whose path passes through a privacy zone (#68, ADR 0004 C)', () => {
  it('is refused when a line between two points crosses a zone that holds neither', () => {
    // Two points about 445 m apart, as across a gap in a recording.
    const at = (latitude: number) =>
      geographicPosition(latitude as DegreesLatitude, 20 as DegreesLongitude);
    const sparse = [at(10), at(10.004), at(10.008)];
    const zone = (latitude: number, longitude: number) => ({
      centre: geographicPosition(latitude as DegreesLatitude, longitude as DegreesLongitude),
      radius: metres(100),
    });
    // Centred between the first two points: neither is within 100 m of it.
    expect(pathEntersPrivacyZone(sparse, [zone(10.002, 20)])).toBe(true);
    // The same zone 300 m to the side: the line passes it by.
    expect(pathEntersPrivacyZone(sparse, [zone(10.002, 20.0027)])).toBe(false);
    // Past the last point, on the line's extension: the line stops short of it.
    expect(pathEntersPrivacyZone(sparse, [zone(10.0095, 20)])).toBe(false);
  });

  it('is not offered, is not asked about, and sends nothing', async () => {
    const { w, send, seen } = await world();
    const bea = await connected(send, w, 'Bea');
    const through = await withSegment(bea, ownSegment('public', 'Through a zone'));
    // Centred on the path's middle: neither end is in it.
    await zoneAt(bea, through.geometry[3]!);
    seen.length = 0;
    expect(await bea.boards.publishRefusal(through)).toBe(IN_A_ZONE_REFUSAL);
    expect(await bea.boards.standing(through)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
    });
    expect(await bea.boards.publish(through)).toBe('refused');
    expect(seen).toEqual([]);
  }, 30_000);

  it('keeps an effort on it to the rider’s own board when the zone came after publishing', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    await zoneAt(bea, segment.geometry[3]!);
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', yours: true, elapsedSeconds: 95 }),
    ]);
  }, 30_000);
});

describe('a segment this rider published, withheld afterwards (#68)', () => {
  it('can still be withdrawn, efforts and all, once a zone covers part of it — and nothing is asked on the way', async () => {
    const { w, send, seen } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    await zoneAt(bea, segment.geometry[3]!);

    seen.length = 0;
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
      held: { segmentId, yours: true, shared: true },
    });
    // Known from this device's own record: the instance was not asked.
    expect(seen).toEqual([]);

    expect((await bea.boards.withdraw(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([]);
    expect(await bea.boards.withdrawSegment(segmentId)).toBe(true);
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
    });

    // Gone for everybody: not listed, and its path no longer served.
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.listSegments())?.map((each) => each.segmentId)).toEqual([]);
    expect(await anna.boards.addSegment(segmentId)).toBe('unavailable');
  }, 30_000);

  it('can still be withdrawn once the rider makes it private on this device', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    const hidden = await withSegment(bea, { ...segment, visibility: 'private' });
    expect(await bea.boards.standing(hidden)).toEqual({
      kind: 'withheld',
      refusal: NOT_PUBLIC_REFUSAL,
      held: { segmentId, yours: true, shared: false },
    });
    expect(await bea.boards.withdrawSegment(segmentId)).toBe(true);
    const anna = await connected(send, w, 'Anna');
    expect(await anna.boards.listSegments()).toEqual([]);
  }, 30_000);
});

describe('a zone added after publishing, swept on the next sync (#4283, ADR 0004 C)', () => {
  it('withdraws the rider’s own segment it covers, efforts and all — though this device kept no record of it', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    // A segment the zone leaves alone, published beside it.
    const elsewhere = await withSegment(bea, {
      ...ownSegment('public', 'Elsewhere'),
      geometry: segment.geometry.map((at) =>
        geographicPosition(at.latitude, (at.longitude + 1) as DegreesLongitude),
      ),
    });
    expect(await bea.boards.publish(elsewhere)).toBe('published');
    // As on an erased device, or a second one: nothing recorded here says it is Bea’s.
    bea.storage.removeItem(HELD_STORAGE_KEY);
    await zoneAt(bea, segment.geometry[3]!);

    await syncedAndSwept(bea);

    // Gone for everybody, read back through another rider’s device.
    const anna = await connected(send, w, 'Anna');
    expect((await anna.boards.listSegments())?.map((each) => each.name)).toEqual(['Elsewhere']);
    expect(await anna.boards.addSegment(segmentId)).toBe('unavailable');
    expect(await bea.boards.board(segmentId, 'personal', 'all-time')).toBeUndefined();
    // Swept again, there is nothing left to take off.
    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 0,
    });
  });

  it('takes the rider’s ranked efforts off another rider’s segment it covers, and leaves that segment', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');

    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rider: 'Bea', elapsedSeconds: 95 }),
    ]);
    bea.storage.removeItem(HELD_STORAGE_KEY);
    await zoneAt(bea, added.geometry[3]!);

    await syncedAndSwept(bea);

    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([]);
    // Anna’s segment is Anna’s: it stays.
    expect((await anna.boards.listSegments())?.map((each) => each.segmentId)).toEqual([segmentId]);
  });

  it('forgets its record of the segment it withdrew, so standing offers nothing to withdraw', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    // The record is kept: it is what a stale device would still be offering from.
    expect(bea.storage.getItem(HELD_STORAGE_KEY)).toContain(segmentId);
    await zoneAt(bea, segment.geometry[3]!);

    await syncedAndSwept(bea);

    expect(bea.storage.getItem(HELD_STORAGE_KEY) ?? '').not.toContain(segmentId);
    // Withheld by the zone, with no record left to offer a withdrawal from.
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
    });
  });

  it('forgets the efforts it took off another rider’s segment as no longer shared', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    const sharedOf = (): boolean[] =>
      Object.values(
        (
          JSON.parse(bea.storage.getItem(HELD_STORAGE_KEY) ?? '{}') as {
            segments?: Record<string, { segmentId: string; shared: boolean }>;
          }
        ).segments ?? {},
      )
        .filter((held) => held.segmentId === segmentId)
        .map((held) => held.shared);
    expect(sharedOf()).toEqual([true]);
    await zoneAt(bea, added.geometry[3]!);

    await syncedAndSwept(bea);

    // Not yours and no longer shared: nothing is left to record.
    expect(sharedOf()).toEqual([]);
  });

  it('leaves an effort already kept to the rider’s own board, and asks nothing with no zone', async () => {
    const { w, send, seen } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;

    seen.length = 0;
    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 0,
    });
    expect(seen).toEqual([]);

    // Shared with the zone already there: `private-match`, ranked on nobody’s board.
    await zoneAt(bea, added.geometry[3]!);
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    const definitions = vi.spyOn(w.segments, 'get');
    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 0,
    });
    // Nothing of Bea's is ranked on it, so its path is not even asked for.
    expect(definitions).not.toHaveBeenCalled();
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rider: 'Bea', yours: true, elapsedSeconds: 95 }),
    ]);
  });

  it('takes off the ride ranked on it, and leaves one whose effort is kept to the rider’s own board (#4471)', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ranked = await syncedRide(bea);
    const id = await importedRide(bea, 'paused-laps.fit');
    await syncedAndSwept(bea);
    const later = { id, startedAt: (await bea.store().getActivity(LOCAL_ATHLETE, id))!.startedAt };
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ranked, 95)])).rides).toBe(1);
    await zoneAt(bea, added.geometry[3]!);
    // Shared with the zone already there: `private-match`, on Bea’s own board alone.
    expect((await bea.boards.share(added, [effortOn(added, later, 90)])).rides).toBe(1);
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toHaveLength(2);

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });

    // The instance names each effort's ride, so the ranked one goes and the kept one stays.
    expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rider: 'Bea', elapsedSeconds: 90 }),
    ]);
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([]);
    // Something of Bea's is still on it, so it is still offered to take off.
    expect(sharedOn(bea, segmentId)).toEqual([true]);
  });

  /** Whether this device records the rider's efforts as shared on `segmentId`, read off its storage. */
  const sharedOn = (on: Device, segmentId: string): boolean[] =>
    Object.values(
      (
        JSON.parse(on.storage.getItem(HELD_STORAGE_KEY) ?? '{}') as {
          segments?: Record<string, { segmentId: string; shared: boolean }>;
        }
      ).segments ?? {},
    )
      .filter((held) => held.segmentId === segmentId)
      .map((held) => held.shared);

  /** A port on `on`'s storage and store whose calls to `path` get `answer` instead. */
  const sweepingWith = (
    w: IdentityInstance,
    on: Device,
    path: string,
    answer: () => Response,
  ): ReturnType<typeof createLeaderboardPort> => {
    const answering = w.answeringAs(path, answer);
    return createLeaderboardPort({
      storage: on.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(on.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => answering(new Request(url, init)),
      now: () => NOW * 1000,
      store: on.store,
      athleteId: LOCAL_ATHLETE,
    });
  };

  /**
   * Bea's effort ranked on Anna's segment, and a zone of Bea's on its path. With
   * `secondRide`, a second ride is synced first: a sync with the zone there sweeps.
   */
  async function rankedOnAnnas(secondRide = false) {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const later = secondRide ? await importedRide(bea, 'paused-laps.fit') : undefined;
    if (later !== undefined) {
      await syncedAndSwept(bea);
    }
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    await zoneAt(bea, added.geometry[3]!);
    expect(sharedOn(bea, segmentId)).toEqual([true]);
    const ranked = async (): Promise<unknown> =>
      (await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows;
    return { w, send, anna, bea, added, segmentId, ranked, later };
  }

  /** Drop `on`'s own copy of the segment `id`: the device then holds no path for it. */
  const withoutCopy = async (on: Device, id: string): Promise<void> => {
    expect(
      await on.harness.write((store) => store.deleteSegment(LOCAL_ATHLETE, toSegmentId(id))),
    ).toBe(true);
  };

  it('counts an efforts list it cannot read as not checked, and keeps the record (#4471)', async () => {
    const { w, bea, segmentId, ranked } = await rankedOnAnnas();
    const sweeping = sweepingWith(
      w,
      bea,
      '/v1/segment-efforts',
      () => new Response(null, { status: 500 }),
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(sharedOn(bea, segmentId)).toEqual([true]);
    expect(await ranked()).toEqual([expect.objectContaining({ rider: 'Bea' })]);
  });

  /** The file Bea's one synced ride is on the instance as. */
  const fileOf = async (on: Device): Promise<string> =>
    (await on.store().listSyncBase(LOCAL_ATHLETE)).find((row) => row.kind === 'activity')!.key;

  /** The efforts list `items`, as the instance answers it. */
  const listing = (items: readonly unknown[]) => () => Response.json({ items });

  /** What each withdrawal the instance was asked for named: its segment, its ride, its efforts. */
  const askedOf = (spy: { mock: { calls: readonly (readonly unknown[])[] } }) =>
    spy.mock.calls.map(([, segmentId, content, body]) => ({ segmentId, content, body }));

  it('skips a malformed item on the efforts list and counts it, still takes the well-formed ones off, and keeps the record (#4471)', async () => {
    const { w, bea, segmentId, ranked } = await rankedOnAnnas();
    const file = await fileOf(bea);
    const sweeping = sweepingWith(
      w,
      bea,
      '/v1/segment-efforts',
      listing([
        { segmentId, content: file, startedAt: 1, elapsedSeconds: 95, visibility: 'public' },
        {
          segmentId,
          content: '../elsewhere',
          startedAt: 1,
          elapsedSeconds: 1,
          visibility: 'public',
        },
      ]),
    );
    const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 1,
    });
    expect(await ranked()).toEqual([]);
    // Nothing of the malformed item went into a path.
    expect(askedOf(withdrawals)).toEqual([{ segmentId, content: file, body: { efforts: [] } }]);
    // What the malformed item was is not known: the segment is still offered to withdraw.
    expect(sharedOn(bea, segmentId)).toEqual([true]);
  });

  it('acts on nothing for an item whose segment is not a published id, and counts it (#4471)', async () => {
    const { w, bea, segmentId, ranked } = await rankedOnAnnas();
    const file = await fileOf(bea);
    const unpublished = 'not-a-published-id';
    const sweeping = sweepingWith(
      w,
      bea,
      '/v1/segment-efforts',
      listing([
        { segmentId, content: file, startedAt: 1, elapsedSeconds: 95, visibility: 'public' },
        {
          segmentId: unpublished,
          content: file,
          startedAt: 1,
          elapsedSeconds: 95,
          visibility: 'public',
        },
      ]),
    );
    const paths = vi.spyOn(w.segments, 'get');
    const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 1,
    });
    expect(await ranked()).toEqual([]);
    // Neither its path nor a withdrawal under it was asked for.
    expect(paths.mock.calls.map(([, id]) => id)).not.toContain(unpublished);
    expect(askedOf(withdrawals)).toEqual([{ segmentId, content: file, body: { efforts: [] } }]);
  });

  for (const order of [
    ['public', 'private-match'],
    ['private-match', 'public'],
  ] as const) {
    it(`takes a ride off whole when one of its efforts there is ranked and another kept, listed ${order.join(' then ')} (#4471)`, async () => {
      const { w, bea, segmentId, ranked } = await rankedOnAnnas();
      const file = await fileOf(bea);
      const sweeping = sweepingWith(
        w,
        bea,
        '/v1/segment-efforts',
        listing(
          order.map((visibility, index) => ({
            segmentId,
            content: file,
            startedAt: 1 + index,
            elapsedSeconds: 95,
            visibility,
          })),
        ),
      );
      const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

      expect(await sweeping.sweepZones()).toEqual({
        withdrawnSegments: 0,
        withdrawnRides: 1,
        failed: 0,
      });
      // One withdrawal for the ride, with no efforts: every effort of it there is taken off.
      expect(askedOf(withdrawals)).toEqual([{ segmentId, content: file, body: { efforts: [] } }]);
      expect(await ranked()).toEqual([]);
      expect((await bea.boards.board(segmentId, 'personal', 'all-time'))?.rows).toEqual([]);
    });
  }

  it('counts as not checked the path of a segment the rider shared on that cannot be read, nor held on this device, and keeps the record (#4471)', async () => {
    const { w, bea, segmentId, ranked } = await rankedOnAnnas();
    await withoutCopy(bea, segmentId);
    const sweeping = sweepingWith(
      w,
      bea,
      `/v1/segments/${segmentId}`,
      () => new Response(null, { status: 500 }),
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(sharedOn(bea, segmentId)).toEqual([true]);
    expect(await ranked()).toEqual([expect.objectContaining({ rider: 'Bea' })]);
  });

  /**
   * Bea's effort ranked on Anna's segment and a zone of Bea's on its path, and
   * the segment out of Bea's sight: the instance serves her no path for it.
   * Cy, a third rider, reads the board.
   */
  async function rankedOutOfSight() {
    const ranked = await rankedOnAnnas();
    const { w, send, anna, bea, segmentId } = ranked;
    const idOn = (on: Device) => readInstanceAccount(on.storage)!.instanceAthleteId;
    await w.freshRead((store) => store.putBlock(idOn(anna), idOn(bea), NOW));
    expect(await bea.boards.board(segmentId, 'personal', 'all-time')).toBeUndefined();
    const cy = await connected(send, w, 'Cy');
    const onCysBoard = async () =>
      (await cy.boards.board(segmentId, 'instance', 'all-time'))?.rows.map((row) => row.rider);
    expect(await onCysBoard()).toEqual(['Bea']);
    return { ...ranked, onCysBoard };
  }

  it('reads the path from this device’s own copy when the instance serves none, and takes the ranked ride off (#4471)', async () => {
    const { w, bea, segmentId, onCysBoard } = await rankedOutOfSight();
    const paths = vi.spyOn(w.segments, 'get');

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });
    // The instance was asked, and served nothing: the path came from the device.
    expect(paths.mock.calls.map(([, id]) => id)).toEqual([segmentId]);
    expect(await onCysBoard()).toEqual([]);
    // Nothing of Bea's is left on it: no longer offered to take off.
    expect(sharedOn(bea, segmentId)).toEqual([]);
  });

  it('reads the path from a copy this device added, by the segment’s id, when it keeps no record of the segment (#4471)', async () => {
    const { w, bea, segmentId, onCysBoard } = await rankedOutOfSight();
    // As after a disconnect: this device's record of what it shared is gone; its copy is not.
    bea.storage.removeItem(HELD_STORAGE_KEY);
    expect(sharedOn(bea, segmentId)).toEqual([]);
    expect(await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId))).toBeDefined();
    const paths = vi.spyOn(w.segments, 'get');

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });
    // The instance was asked, and served nothing: the path came from the device.
    expect(paths.mock.calls.map(([, id]) => id)).toEqual([segmentId]);
    expect(await onCysBoard()).toEqual([]);
  });

  it('does not use a copy on this device that is not the definition the segment’s id names (#4471)', async () => {
    const { w, bea, added, segmentId, onCysBoard } = await rankedOutOfSight();
    // Another path under the same id: a zone covers it, but it is not the segment's.
    const other = {
      ...added,
      geometry: added.geometry.map((at) =>
        geographicPosition(at.latitude, (at.longitude + 1) as DegreesLongitude),
      ),
    };
    await bea.harness.write((store) => store.putSegment(other));
    expect(await bea.store().getSegment(LOCAL_ATHLETE, added.id)).toMatchObject({
      geometry: other.geometry,
    });
    await zoneAt(bea, other.geometry[3]!);
    const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(withdrawals).not.toHaveBeenCalled();
    expect(await onCysBoard()).toEqual(['Bea']);
    expect(sharedOn(bea, segmentId)).toEqual([true]);
  });

  it('counts as not checked a segment the instance serves no path for and this device holds no copy of (#4471)', async () => {
    const { w, bea, segmentId, onCysBoard } = await rankedOutOfSight();
    await withoutCopy(bea, segmentId);
    const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(withdrawals).not.toHaveBeenCalled();
    expect(await onCysBoard()).toEqual(['Bea']);
    expect(sharedOn(bea, segmentId)).toEqual([true]);
  });

  it('takes off a ride listed with a visibility this device does not know, as one that may rank (#4471)', async () => {
    const { w, bea, segmentId, ranked } = await rankedOnAnnas();
    const file = await fileOf(bea);
    const sweeping = sweepingWith(
      w,
      bea,
      '/v1/segment-efforts',
      listing([
        { segmentId, content: file, startedAt: 1, elapsedSeconds: 95, visibility: 'shown-later' },
      ]),
    );
    const withdrawals = vi.spyOn(w.segments, 'shareEfforts');

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });
    expect(askedOf(withdrawals)).toEqual([{ segmentId, content: file, body: { efforts: [] } }]);
    expect(await ranked()).toEqual([]);
  });

  it('counts a refused withdrawal of the rider’s own segment as failed, and keeps the record', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    await zoneAt(bea, segment.geometry[3]!);
    // The same path answers the read of the definition, then the `DELETE`.
    let calls = 0;
    const sweeping = sweepingWith(w, bea, `/v1/segments/${segmentId}`, () =>
      (calls += 1) === 1
        ? Response.json({ definition: publishedDefinitionOf(segment), yours: true })
        : new Response(null, { status: 500 }),
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(calls).toBe(2);
    expect(heldRecord(bea)).toContain(segmentId);
    expect((await bea.boards.listSegments())?.map((each) => each.segmentId)).toEqual([segmentId]);
  });

  it('keeps the record when one ride’s withdrawal is refused, and still takes the other off', async () => {
    const { w, bea, added, segmentId, ranked, later } = await rankedOnAnnas(true);
    const id = later!;
    // The second ride's effort, ranked too: shared as `public`, as a device without the zone would.
    const startedAt = (await bea.store().getActivity(LOCAL_ATHLETE, id))!.startedAt;
    await bea.harness.write(async (store) => {
      for (const zone of await store.listPrivacyZones(LOCAL_ATHLETE)) {
        await store.putPrivacyZone({
          ...zone,
          centre: geographicPosition(0 as DegreesLatitude, 0 as DegreesLongitude),
        });
      }
    });
    expect((await bea.boards.share(added, [effortOn(added, { id, startedAt }, 90)])).rides).toBe(1);
    await zoneAt(bea, added.geometry[3]!);
    const file = (await bea.store().listSyncBase(LOCAL_ATHLETE)).find(
      (row) => row.activityId === id,
    )!.key;
    const sweeping = sweepingWith(
      w,
      bea,
      `/v1/segments/${segmentId}/efforts/${file}`,
      () => new Response(null, { status: 500 }),
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 1,
    });
    expect(await ranked()).toEqual([expect.objectContaining({ rider: 'Bea', elapsedSeconds: 90 })]);
    expect(sharedOn(bea, segmentId)).toEqual([true]);
  });

  it('takes off a ride this device has not pulled: the instance names it (#4471)', async () => {
    const { bea, segmentId, ranked } = await rankedOnAnnas();
    // As on a device that has not pulled the ride the ranked effort came from.
    await bea.harness.write(async (store) => {
      for (const row of await store.listSyncBase(LOCAL_ATHLETE)) {
        if (row.kind === 'activity') await store.deleteSyncBase(LOCAL_ATHLETE, 'activity', row.key);
      }
    });
    await bea.reopen();

    expect(await bea.boards.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });
    expect(await ranked()).toEqual([]);
    expect(sharedOn(bea, segmentId)).toEqual([]);
  });

  /**
   * Bea's ranked effort on Anna's segment, a zone on it, and an efforts list
   * naming `count` rides; each withdrawal is taken or refused by `takes`,
   * given how many came before it.
   */
  async function manyListed(count: number, takes: (before: number) => boolean) {
    const { w, bea, segmentId } = await rankedOnAnnas();
    const files = Array.from({ length: count }, (_, index) => index.toString(16).padStart(64, '0'));
    const sweeping = sweepingWith(
      w,
      bea,
      '/v1/segment-efforts',
      listing(
        files.map((content) => ({
          segmentId,
          content,
          startedAt: 1,
          elapsedSeconds: 95,
          visibility: 'public',
        })),
      ),
    );
    let before = 0;
    const withdrawals = vi
      .spyOn(w.segments, 'shareEfforts')
      .mockImplementation(() =>
        Promise.resolve(
          takes((before += 1) - 1)
            ? { ok: true, value: { efforts: 0 } }
            : { ok: false, code: 'not_found' },
        ),
      );
    return { sweeping, withdrawals };
  }

  it('takes off at most a hundred rides in one sweep, and counts the rest as not done', async () => {
    const { sweeping, withdrawals } = await manyListed(MAXIMUM_LISTED_RIDES + 1, () => true);

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: MAXIMUM_LISTED_RIDES,
      failed: 1,
    });
    expect(withdrawals).toHaveBeenCalledTimes(MAXIMUM_LISTED_RIDES);
  });

  it('counts only withdrawals taken against the hundred: rides past a run of refused ones are still tried', async () => {
    const { sweeping, withdrawals } = await manyListed(
      MAXIMUM_LISTED_RIDES + 1,
      (before) => before >= MAXIMUM_LISTED_RIDES,
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: MAXIMUM_LISTED_RIDES,
    });
    expect(withdrawals).toHaveBeenCalledTimes(MAXIMUM_LISTED_RIDES + 1);
  });

  it('makes no more withdrawal calls in one sweep than its bound, every one refused, and counts the rest as not done', async () => {
    const { sweeping, withdrawals } = await manyListed(
      MAXIMUM_SWEEP_WITHDRAWAL_CALLS + 1,
      () => false,
    );

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: MAXIMUM_SWEEP_WITHDRAWAL_CALLS + 1,
    });
    expect(withdrawals).toHaveBeenCalledTimes(MAXIMUM_SWEEP_WITHDRAWAL_CALLS);
  });

  /** The rider's published segment, a path the instance serves in its place, and a sweeping port. */
  async function servedInstead(zoneOnServed: boolean) {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    // No copy on this device either: what is checked is the served path alone.
    expect(await bea.harness.write((store) => store.deleteSegment(LOCAL_ATHLETE, segment.id))).toBe(
      true,
    );
    // Another path, never published: a valid definition, but not the one `segmentId` names.
    const other = {
      ...segment,
      geometry: segment.geometry.map((at) =>
        geographicPosition(at.latitude, (at.longitude + 1) as DegreesLongitude),
      ),
    };
    await zoneAt(bea, (zoneOnServed ? other : segment).geometry[3]!);
    let served = 0;
    const answering = w.answeringAs(`/v1/segments/${segmentId}`, () => {
      served += 1;
      return Response.json({ definition: publishedDefinitionOf(other), yours: true });
    });
    const sweeping = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => answering(new Request(url, init)),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    return { bea, segmentId, sweeping, served: () => served };
  }

  it('sends no withdrawal on a served path that is not the one the segment’s id names, though it enters a zone', async () => {
    const { bea, segmentId, sweeping, served } = await servedInstead(true);

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    // Asked once, for the path: a `DELETE` would have been a second call on the same one.
    expect(served()).toBe(1);
    expect((await bea.boards.listSegments())?.map((each) => each.segmentId)).toEqual([segmentId]);
  });

  it('counts as not checked, not as clear, a served path that is not the one the segment’s id names', async () => {
    const { sweeping, served } = await servedInstead(false);

    // The served path misses the zone, the real one enters it: nothing is said to be clear.
    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(served()).toBe(1);
  });

  it('follows the list page by page, no further than its bound, and counts it cut off as not checked', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    await zoneAt(bea, ownSegment().geometry[3]!);
    let pages = 0;
    const endless = w.answeringAs('/v1/segments', () => {
      pages += 1;
      return Response.json({ items: [], next: `page-${String(pages)}` });
    });
    const sweeping = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => endless(new Request(url, init)),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    // #4471: what lies past the bound was not listed, so it is not checked, never clear.
    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    expect(pages).toBe(MAXIMUM_SWEEP_PAGES);
  });

  it('answers `undefined`, and takes nothing off, when the list is not one', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    await zoneAt(bea, segment.geometry[3]!);
    const garbled = w.answeringAs('/v1/segments', () => Response.json({ items: 'none' }));
    const sweeping = createLeaderboardPort({
      storage: bea.storage,
      loadedFrom: LOADED_LOCALLY,
      signingKey: () => ensureDeviceSigningKey(bea.store(), LOCAL_ATHLETE, { now: () => NOW }),
      send: async (url, init) => garbled(new Request(url, init)),
      now: () => NOW * 1000,
      store: bea.store,
      athleteId: LOCAL_ATHLETE,
    });
    expect(await sweeping.sweepZones()).toBeUndefined();
    expect((await bea.boards.listSegments())?.length).toBe(1);
  });
});

describe('what a sweep asks again, sync after sync (#4470)', () => {
  /** `segment`'s path moved `east` degrees: another segment, with another id. */
  const moved = (segment: SegmentRecord, east: number, name: string): SegmentRecord => ({
    ...ownSegment('public', name),
    geometry: segment.geometry.map((at) =>
      geographicPosition(at.latitude, (at.longitude + east) as DegreesLongitude),
    ),
  });

  it('reads no definition and no board again for a segment it checked, until the zones change', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const first = await withSegment(anna, ownSegment('public', 'Anna’s first'));
    expect(await anna.boards.publish(first)).toBe('published');
    // Bea shares nothing on this one, so no sweep of hers asks about it (#4471).
    expect(
      await anna.boards.publish(await withSegment(anna, moved(first, 1, 'Anna’s second'))),
    ).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.publish(await withSegment(bea, moved(first, 2, 'Bea’s')))).toBe(
      'published',
    );
    const firstId = await publishedSegmentId(publishedDefinitionOf(first), webCryptoSha256);
    expect(await bea.boards.addSegment(firstId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(firstId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    // A zone of Bea's that none of them passes through.
    await zoneAt(bea, moved(first, 3, 'Nowhere').geometry[3]!);
    const definitions = vi.spyOn(w.segments, 'get');
    const boards = vi.spyOn(w.segments, 'board');
    const clear = { withdrawnSegments: 0, withdrawnRides: 0, failed: 0 };

    // The first sweep checks the path of Bea's own and of the one she shared on, once each.
    expect(await syncedAndSwept(bea)).toEqual(clear);
    expect([definitions.mock.calls.length, boards.mock.calls.length]).toEqual([2, 0]);

    // The same zones and the same segments: nothing is read again.
    definitions.mockClear();
    expect(await syncedAndSwept(bea)).toEqual(clear);
    expect([definitions.mock.calls.length, boards.mock.calls.length]).toEqual([0, 0]);

    // A new segment of Bea's is checked, and only it.
    expect(await bea.boards.publish(await withSegment(bea, moved(first, 4, 'Bea’s second')))).toBe(
      'published',
    );
    definitions.mockClear();
    expect(await syncedAndSwept(bea)).toEqual(clear);
    expect([definitions.mock.calls.length, boards.mock.calls.length]).toEqual([1, 0]);

    // A zone added: every segment is checked again, and the one it covers
    // has Bea's effort taken off — with no board read.
    await zoneAt(bea, first.geometry[3]!);
    definitions.mockClear();
    expect(await syncedAndSwept(bea)).toEqual({ ...clear, withdrawnRides: 1 });
    expect([definitions.mock.calls.length, boards.mock.calls.length]).toEqual([3, 0]);
  });

  it('checks every segment again when a zone is enlarged', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    await zoneAt(bea, moved(segment, 3, 'Nowhere').geometry[3]!);
    const definitions = vi.spyOn(w.segments, 'get');
    await syncedAndSwept(bea);
    await syncedAndSwept(bea);
    expect(definitions).toHaveBeenCalledTimes(1);
    const [zone] = await bea.store().listPrivacyZones(LOCAL_ATHLETE);
    await bea.harness.write((store) => store.putPrivacyZone({ ...zone!, radius: metres(300) }));
    await syncedAndSwept(bea);
    expect(definitions).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['north–south', (at: SegmentRecord['start']['position']) => ({ ...at, latitude: 11 })],
    ['east–west', (at: SegmentRecord['start']['position']) => ({ ...at, longitude: 23 })],
  ] as const)(
    'checks every segment again when a zone is moved %s onto one it missed',
    async (_, away) => {
      const { w, send } = await world();
      const bea = await connected(send, w, 'Bea');
      const segment = await withSegment(bea, ownSegment());
      expect(await bea.boards.publish(segment)).toBe('published');
      const on = segment.geometry[3]!;
      // The zone misses the segment by one coordinate alone, the other is the same.
      await zoneAt(bea, away(on) as typeof on);
      expect(await syncedAndSwept(bea)).toEqual({
        withdrawnSegments: 0,
        withdrawnRides: 0,
        failed: 0,
      });

      // Moved onto the segment, the radius as it was: a new zone set.
      const [zone] = await bea.store().listPrivacyZones(LOCAL_ATHLETE);
      await bea.harness.write((store) => store.putPrivacyZone({ ...zone!, centre: on }));
      expect(await syncedAndSwept(bea)).toEqual({
        withdrawnSegments: 1,
        withdrawnRides: 0,
        failed: 0,
      });
      // Gone for everybody, read back through another rider's device.
      const anna = await connected(send, w, 'Anna');
      expect(await anna.boards.listSegments()).toEqual([]);
    },
  );

  it('remembers nothing for a path it could not read, and sweeps it on the next sync', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    await zoneAt(bea, segment.geometry[3]!);
    // No copy on this device: the instance is the only place the path is read from.
    expect(await bea.harness.write((store) => store.deleteSegment(LOCAL_ATHLETE, segment.id))).toBe(
      true,
    );
    // The first sweep's read of the path is refused.
    vi.spyOn(w.segments, 'get').mockResolvedValueOnce({ ok: false, code: 'not_found' });

    expect(await syncedAndSwept(bea)).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 0,
      failed: 1,
    });
    const anna = await connected(send, w, 'Anna');
    expect(await anna.boards.listSegments()).toHaveLength(1);

    // The next sync reads it again, finds it in the zone, and takes it off.
    expect(await syncedAndSwept(bea)).toEqual({
      withdrawnSegments: 1,
      withdrawnRides: 0,
      failed: 0,
    });
    expect(await anna.boards.listSegments()).toEqual([]);
  });

  it('reads the path of a segment this device published from its own copy when the instance serves none', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    await zoneAt(bea, segment.geometry[3]!);
    // The instance serves no path; the copy is kept under this device's own id.
    vi.spyOn(w.segments, 'get').mockResolvedValueOnce({ ok: false, code: 'not_found' });

    expect(await syncedAndSwept(bea)).toEqual({
      withdrawnSegments: 1,
      withdrawnRides: 0,
      failed: 0,
    });
    const anna = await connected(send, w, 'Anna');
    expect(await anna.boards.listSegments()).toEqual([]);
  });

  it('never lets a sweep still running against older zones answer for the new ones', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    // A zone the segment does not pass through.
    await zoneAt(bea, moved(segment, 3, 'Nowhere').geometry[3]!);

    /** A call to the instance's segments held until `release`, and `reached` once it is. */
    const held = () => {
      let release!: () => void;
      let reached!: () => void;
      return {
        released: new Promise<void>((resolve) => (release = resolve)),
        reached: new Promise<void>((resolve) => (reached = resolve)),
        release: () => release(),
        arrive: () => reached(),
      };
    };
    const definition = held();
    const list = held();
    const get = w.segments.get.bind(w.segments);
    const listed = w.segments.list.bind(w.segments);
    vi.spyOn(w.segments, 'get').mockImplementationOnce(async (...args) => {
      definition.arrive();
      await definition.released;
      return get(...args);
    });
    vi.spyOn(w.segments, 'list')
      .mockImplementationOnce(listed)
      .mockImplementationOnce(async (...args) => {
        list.arrive();
        await list.released;
        return listed(...args);
      });

    // The first sweep reads the path against the zone that misses it, and is held there.
    const older = bea.boards.sweepZones();
    await definition.reached;
    // The zones change under it: one now covers the segment.
    await zoneAt(bea, segment.geometry[3]!);
    // The second sweep has taken the new zone set's answers, and is held at the list.
    const newer = bea.boards.sweepZones();
    await list.reached;

    // The first sweep finishes: its answer, "outside every zone", was for the old set.
    definition.release();
    expect(await older).toEqual({ withdrawnSegments: 0, withdrawnRides: 0, failed: 0 });
    // So the second does not take it: it reads the path again and withdraws the segment.
    list.release();
    expect(await newer).toEqual({ withdrawnSegments: 1, withdrawnRides: 0, failed: 0 });
    const anna = await connected(send, w, 'Anna');
    expect(await anna.boards.listSegments()).toEqual([]);
  });

  it('keeps the withdrawal offered when the sweep after a sync could not take it off', async () => {
    const { w } = await world();
    const segment = ownSegment();
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    // Every call to the segment is answered with its definition: a read of
    // the path is served, and a withdrawal (which wants a `204`) is refused.
    let calls = 0;
    const answering = w.answeringAs(`/v1/segments/${segmentId}`, () => {
      calls += 1;
      return Response.json({ definition: publishedDefinitionOf(segment), yours: true });
    });
    const bea = await connected(async (url, init) => answering(new Request(url, init)), w, 'Bea');
    const ride = await syncedRide(bea);
    await withSegment(bea, segment);
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    await zoneAt(bea, segment.geometry[3]!);

    const failed = { withdrawnSegments: 0, withdrawnRides: 0, failed: 1 };
    expect(await syncedAndSwept(bea)).toEqual(failed);
    // Where it shows today: the segment screen still offers to take it off.
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
      held: { segmentId, yours: true, shared: true },
    });
    // One read of the path and one withdrawal so far.
    expect(calls).toBe(2);
    // The next sync tries the withdrawal again, and does not read the path
    // again: one call more, where a second read would make it two.
    expect(await syncedAndSwept(bea)).toEqual(failed);
    expect(calls).toBe(3);
  });
});

/**
 * A port on `on`'s storage and store to which the instance answers every read of
 * `segmentId`'s board with a board that ranks nobody (#4471).
 */
function sweepingWithBoard(
  w: IdentityInstance,
  on: Device,
  segmentId: string,
): ReturnType<typeof createLeaderboardPort> {
  const empty = w.answeringAs(`/v1/segments/${segmentId}/leaderboard`, () =>
    Response.json({
      scope: 'instance',
      period: 'all-time',
      rankedBy: 'elapsed',
      hazardous: false,
      rows: [],
    }),
  );
  return createLeaderboardPort({
    storage: on.storage,
    loadedFrom: LOADED_LOCALLY,
    signingKey: () => ensureDeviceSigningKey(on.store(), LOCAL_ATHLETE, { now: () => NOW }),
    send: async (url, init) => empty(new Request(url, init)),
    now: () => NOW * 1000,
    store: on.store,
    athleteId: LOCAL_ATHLETE,
  });
}

describe('the rider’s efforts on every board, from the instance’s list of them (#4471)', () => {
  it('finds and withdraws an effort whatever board it ranks on: no board is read', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rider: 'Bea' }),
    ]);
    await zoneAt(bea, added.geometry[3]!);
    // Every board as Bea would read it shows nothing of hers — as when her effort
    // ranks below a board's first page, or only on a board of another period.
    const boards = vi.spyOn(w.segments, 'board');
    const sweeping = sweepingWithBoard(w, bea, segmentId);

    expect(await sweeping.sweepZones()).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });

    expect(boards).not.toHaveBeenCalled();
    for (const period of ['last-30-days', 'last-90-days', 'all-time'] as const) {
      expect((await anna.boards.board(segmentId, 'instance', period))?.rows).toEqual([]);
      expect((await bea.boards.board(segmentId, 'personal', period))?.rows).toEqual([]);
    }
  });

  it('takes off only the rider’s own efforts: another rider’s on the same segment stay', async () => {
    const { w, send } = await world();
    const anna = await connected(send, w, 'Anna');
    // Another file than Bea's, so the two riders' rides are two files on the instance.
    const annasId = await importedRide(anna, 'paused-laps.fit');
    await syncedAndSwept(anna);
    const annasRide = {
      id: annasId,
      startedAt: (await anna.store().getActivity(LOCAL_ATHLETE, annasId))!.startedAt,
    };
    const annas = await withSegment(anna, ownSegment('public', 'Anna’s climb'));
    const segmentId = await publishedSegmentId(publishedDefinitionOf(annas), webCryptoSha256);
    expect(await anna.boards.publish(annas)).toBe('published');
    expect((await anna.boards.share(annas, [effortOn(annas, annasRide, 80)])).rides).toBe(1);
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    expect(await bea.boards.addSegment(segmentId)).toBe('added');
    const added = (await bea.store().getSegment(LOCAL_ATHLETE, toSegmentId(segmentId)))!;
    expect((await bea.boards.share(added, [effortOn(added, ride, 95)])).rides).toBe(1);
    await zoneAt(bea, added.geometry[3]!);

    expect(await syncedAndSwept(bea)).toEqual({
      withdrawnSegments: 0,
      withdrawnRides: 1,
      failed: 0,
    });

    expect((await anna.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rider: 'Anna', yours: true, elapsedSeconds: 80 }),
    ]);
  });
});

describe('this device’s record of what it published and shared (#68)', () => {
  it('is gone after a disconnect', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    expect(await bea.boards.publish(await withSegment(bea, ownSegment()))).toBe('published');
    expect(heldRecord(bea)).not.toBeNull();
    await bea.instance.disconnect();
    expect(heldRecord(bea)).toBeNull();
  }, 30_000);

  it('is gone after this device is erased', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    expect(await bea.boards.publish(await withSegment(bea, ownSegment()))).toBe('published');
    expect(heldRecord(bea)).not.toBeNull();
    // What `eraseDevice` calls for the instance (`main.tsx`).
    instanceEraser(bea.storage).forget();
    expect(heldRecord(bea)).toBeNull();
  }, 30_000);

  it('is never offered to another account on the same instance', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    const hidden = await withSegment(bea, { ...segment, visibility: 'private' });
    expect(await bea.boards.standing(hidden)).toMatchObject({
      held: { segmentId, yours: true },
    });
    // The same device, signed in as Anna on the same instance.
    const anna = await connected(send, w, 'Anna');
    for (const key of [INSTANCE_ACCOUNT_STORAGE_KEY, INSTANCE_SESSION_STORAGE_KEY]) {
      bea.storage.setItem(key, anna.storage.getItem(key) as string);
    }
    expect(await bea.boards.standing(hidden)).toEqual({
      kind: 'withheld',
      refusal: NOT_PUBLIC_REFUSAL,
    });
  }, 30_000);

  it('is written again after a disconnect and a sign-in, so a segment withheld later is still withdrawable', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const ride = await syncedRide(bea);
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    expect((await bea.boards.share(segment, [effortOn(segment, ride, 95)])).rides).toBe(1);
    const athlete = readInstanceAccount(bea.storage)!.instanceAthleteId;
    await bea.instance.disconnect();
    expect(heldRecord(bea)).toBeNull();
    // Signed in again: an instance that knows this device's key signs it in to the same account.
    const card = (await w.instanceKeys.show()).card;
    expect(await bea.instance.connect(testing.TEST_ORIGIN, 'Bea', card)).toMatchObject({
      kind: 'connected',
    });
    expect(readInstanceAccount(bea.storage)!.instanceAthleteId).toBe(athlete);
    expect(heldRecord(bea)).toBeNull();

    // Opening the page asks, as for any segment it would offer, and reads the board.
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'published',
      segmentId,
      yours: true,
    });
    expect((await bea.boards.board(segmentId, 'instance', 'all-time'))?.rows).toEqual([
      expect.objectContaining({ rank: 1, rider: 'Bea', yours: true, elapsedSeconds: 95 }),
    ]);
    await zoneAt(bea, segment.geometry[3]!);
    expect(await bea.boards.standing(segment)).toEqual({
      kind: 'withheld',
      refusal: IN_A_ZONE_REFUSAL,
      held: { segmentId, yours: true, shared: true },
    });
    expect(await bea.boards.withdrawSegment(segmentId)).toBe(true);
  }, 30_000);

  it('forgets a segment the instance no longer has, when withdrawing it finds it gone', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    expect(await bea.boards.publish(segment)).toBe('published');
    // Removed on the instance behind this device's back.
    const athlete = readInstanceAccount(bea.storage)!.instanceAthleteId;
    expect(await w.freshRead((store) => store.withdrawSegment(athlete, segmentId))).toBe(true);
    const hidden = await withSegment(bea, { ...segment, visibility: 'private' });
    expect(await bea.boards.standing(hidden)).toMatchObject({ held: { segmentId } });
    expect(await bea.boards.withdrawSegment(segmentId)).toBe(false);
    expect(await bea.boards.standing(hidden)).toEqual({
      kind: 'withheld',
      refusal: NOT_PUBLIC_REFUSAL,
    });
  }, 30_000);
});

describe('what is never offered, and sends nothing (#68)', () => {
  it('refuses a private segment, and one with an end in a privacy zone, before anything is sent', async () => {
    const { w, send, seen } = await world();
    const bea = await connected(send, w, 'Bea');
    const hidden = await withSegment(bea, ownSegment('private', 'Private climb'));
    expect(await bea.boards.publishRefusal(hidden)).toBe(NOT_PUBLIC_REFUSAL);
    seen.length = 0;
    // Not even asked about: its digest is a fingerprint of a segment the client refuses to send.
    expect(await bea.boards.standing(hidden)).toEqual({
      kind: 'withheld',
      refusal: NOT_PUBLIC_REFUSAL,
    });
    expect(seen).toEqual([]);
    const home = await withSegment(bea, ownSegment('public', 'From home'));
    await bea.harness.write((store) =>
      store.putPrivacyZone({
        id: privacyZoneId('zone-home'),
        athleteId: LOCAL_ATHLETE,
        centre: home.start.position,
        radius: metres(200),
        label: 'Home',
        createdAt: NOW,
      }),
    );
    expect(await bea.boards.publishRefusal(home)).toBe(IN_A_ZONE_REFUSAL);
    seen.length = 0;
    expect(await bea.boards.publish(hidden)).toBe('refused');
    expect(await bea.boards.publish(home)).toBe('refused');
    expect(seen).toEqual([]);
  }, 30_000);

  it('offers nothing, and sends nothing, on a device with no instance', async () => {
    const { send, seen } = await world();
    const alone = await device(send);
    expect(alone.boards.offered()).toBe(false);
    expect(alone.boards.instanceName()).toBeUndefined();
    expect(await alone.boards.board('a'.repeat(32), 'instance', 'all-time')).toBeUndefined();
    expect(await alone.boards.listSegments()).toBeUndefined();
    expect(seen).toEqual([]);
  });

  it('will not add a segment whose definition is not the one its id names', async () => {
    const { w, send } = await world();
    const bea = await connected(send, w, 'Bea');
    const segment = await withSegment(bea, ownSegment());
    expect(await bea.boards.publish(segment)).toBe('published');
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);
    const other = publishedDefinitionOf(ownSegment('public', 'Another road'));
    const forged = w.answeringAs(`/v1/segments/${segmentId}`, () =>
      Response.json({ segmentId, definition: other }),
    );
    const anna = await connected(async (url, init) => forged(new Request(url, init)), w, 'Anna');
    expect(await anna.boards.addSegment(segmentId)).toBe('unavailable');
    expect(
      await anna.harness.read((store) => store.getSegment(LOCAL_ATHLETE, toSegmentId(segmentId))),
    ).toBeUndefined();
  }, 30_000);
});

describe('what is taken as a board (#68)', () => {
  const row = {
    rank: 1,
    rider: 'Bea',
    yours: false,
    elapsedSeconds: 95,
    effortId: 'e'.repeat(32),
    excluded: null,
  };
  const good = {
    scope: 'instance',
    period: 'all-time',
    rankedBy: 'elapsed',
    hazardous: false,
    rows: [row],
  };

  it('takes a board', () => {
    expect(parseBoard({ ...good, segment: {} })).toEqual({
      scope: 'instance',
      period: 'all-time',
      hazardous: false,
      rows: [row],
    });
    // The rider's own effort that is not counted: a reason, and no place (#69).
    const mine = { ...row, yours: true, rank: null, excluded: 'Flagged by another rider.' };
    expect(
      parseBoard({ ...good, scope: 'personal', rows: [mine, { ...row, yours: true }] })?.rows,
    ).toEqual([mine, { ...row, yours: true }]);
  });

  it('refuses anything that is not one', () => {
    for (const body of [
      null,
      [],
      { ...good, scope: 'global' },
      { ...good, period: 'forever' },
      { ...good, rankedBy: 'moving' },
      { ...good, rows: [{ ...row, latitude: 51.5 }] },
      { ...good, rows: [{ ...row, rank: 2 }] },
      { ...good, rows: [{ ...row, rider: 'Bea\u202e' }] },
      { ...good, rows: [{ ...row, elapsedSeconds: -1 }] },
      // #69: a board must say whether it is hazardous; an uncounted row is the
      // rider's own, with a reason and no place; an effort id is opaque hex.
      { ...good, hazardous: undefined },
      { ...good, rows: [{ ...row, excluded: 'Flagged.', rank: null }] },
      { ...good, rows: [{ ...row, yours: true, excluded: 'Flagged.' }] },
      { ...good, rows: [{ ...row, rank: null }] },
      { ...good, rows: [{ ...row, effortId: 'athlete-a' }] },
      { ...good, rows: Array.from({ length: 51 }, (_, index) => ({ ...row, rank: index + 1 })) },
    ]) {
      expect(parseBoard(body), JSON.stringify(body).slice(0, 80)).toBeUndefined();
    }
  });

  it('takes a list of segments, and refuses one that names a segment by anything but its digest', () => {
    const item = {
      segmentId: 'a'.repeat(32),
      name: 'S',
      sport: 'ride',
      distanceMetres: 500,
      yours: false,
    };
    expect(parseSegmentList({ items: [item], next: null })).toEqual([item]);
    expect(parseSegmentList({ items: [{ ...item, segmentId: '../x' }] })).toBeUndefined();
    expect(parseSegmentList({ items: [{ ...item, sport: 'swim' }] })).toBeUndefined();
    expect(parseSegmentList({})).toBeUndefined();
  });
});

describe('an account the hosted sign-up still holds (#3983)', () => {
  it('reads each held refusal as `unconfirmed`, through the real instance, and nothing is kept', async () => {
    const { w, send } = await world(true);
    const bea = await device(send);
    const card = (await w.instanceKeys.show()).card;
    // Signed up with an address the rider has not confirmed yet: every held route refuses.
    expect(
      await bea.instance.connect(testing.TEST_ORIGIN, 'Bea', card, {
        username: 'bea_r',
        recoveryEmail: 'bea@example.org',
        confirmsAdult: true,
        consentsToHealthData: true,
      }),
    ).toMatchObject({ kind: 'connected' });
    const segment = await withSegment(bea, ownSegment());
    const segmentId = await publishedSegmentId(publishedDefinitionOf(segment), webCryptoSha256);

    expect(await bea.boards.publish(segment)).toBe('unconfirmed');
    // Read back through the instance: nothing was published.
    expect(await bea.boards.standing(segment)).toEqual({ kind: 'not-published', segmentId });
    expect(await bea.boards.flagHazard(segmentId, 'traffic')).toBe('unconfirmed');
    expect(await bea.boards.flagEffort(segmentId, 'c'.repeat(32), 'vehicle')).toBe('unconfirmed');

    // A ride this device synced before the hold (a recovery reset, say): the
    // instance holds making it public, so the share fails and says why.
    const id = await importedRide(bea);
    const ride = await bea.store().getActivity(LOCAL_ATHLETE, id);
    await bea.harness.write((store) =>
      store.putSyncBase({
        athleteId: LOCAL_ATHLETE,
        kind: 'activity',
        key: 'd'.repeat(64),
        activityId: id,
        localDigest: 'd'.repeat(64),
        remoteDigest: 'd'.repeat(64),
      }),
    );
    await bea.reopen();
    expect(
      await bea.boards.share(segment, [effortOn(segment, { id, startedAt: ride!.startedAt }, 95)]),
    ).toEqual({ rides: 0, notSynced: 0, failed: 1, unconfirmed: true });
    // Put back as it was on the device.
    expect((await bea.store().getActivity(LOCAL_ATHLETE, id))?.visibility).toBe(ride!.visibility);
  });

  it('stops sharing at the first hold: no other ride is made public and put back (#4020)', async () => {
    const { w, send } = await world(true);
    const bea = await device(send);
    const card = (await w.instanceKeys.show()).card;
    expect(
      await bea.instance.connect(testing.TEST_ORIGIN, 'Bea', card, {
        username: 'bea_r',
        recoveryEmail: 'bea@example.org',
        confirmsAdult: true,
        consentsToHealthData: true,
      }),
    ).toMatchObject({ kind: 'connected' });
    const segment = await withSegment(bea, ownSegment());
    // Three rides this device synced before the hold, each under its own file.
    const rides: { id: ActivityId; startedAt: number; visibility: string }[] = [];
    for (const [digest, file] of [
      ['d', 'nominal-outdoor-ride.fit'],
      ['e', 'paused-laps.fit'],
      ['f', 'sensor-dropout-30s.fit'],
    ] as const) {
      const id = await importedRide(bea, file);
      await bea.harness.write((store) =>
        store.putSyncBase({
          athleteId: LOCAL_ATHLETE,
          kind: 'activity',
          key: digest.repeat(64),
          activityId: id,
          localDigest: digest.repeat(64),
          remoteDigest: digest.repeat(64),
        }),
      );
      await bea.reopen();
      const ride = await bea.store().getActivity(LOCAL_ATHLETE, id);
      rides.push({ id, startedAt: ride!.startedAt, visibility: ride!.visibility });
    }
    expect(rides.every((ride) => ride.visibility !== 'public')).toBe(true);
    const flips = vi.spyOn(bea.store(), 'setActivityVisibility');

    expect(
      await bea.boards.share(
        segment,
        rides.map((ride) => effortOn(segment, ride, 95)),
      ),
    ).toEqual({ rides: 0, notSynced: 0, failed: 3, unconfirmed: true });
    // The first ride only: made public on the device, then put back.
    expect(flips.mock.calls.map(([, activity, visibility]) => [activity, visibility])).toEqual([
      [rides[0]!.id, 'public'],
      [rides[0]!.id, rides[0]!.visibility],
    ]);
    for (const ride of rides) {
      expect((await bea.store().getActivity(LOCAL_ATHLETE, ride.id))?.visibility).toBe(
        ride.visibility,
      );
    }
  });
});
