// SPDX-License-Identifier: Apache-2.0

/**
 * #26's first acceptance criterion asks that every migration be "applied and
 * then rolled back against a database containing rows, and the schema verified
 * to return to its prior shape".
 *
 * That criterion was written for a SQL server. **It cannot be executed as
 * written on IndexedDB**, and not because it is difficult: `onupgradeneeded`
 * fires only when the version increases, and opening at a lower version raises
 * `VersionError`. There is no downgrade event to run a `down` migration in. The
 * first test below proves that, against the real engine, rather than asserting
 * it in a comment.
 *
 * ADR 0005 section F and packages/CLAUDE.md section 5 decided what discharges the intent
 * instead, and it is what the rest of this file does:
 *
 * - apply `up` to a fixture **containing records**;
 * - apply `down` to the result;
 * - assert the records are back to their prior shape.
 *
 * Both halves are exercised twice — once as pure functions, and once through a
 * real Dexie version bump against a real (fake-indexeddb) IndexedDB, with the
 * database closed and reopened in between so the assertion reads what is on
 * disk rather than what is in the connection.
 */

import {
  contentHashOf,
  metres,
  seconds,
  signActivityRecord,
  toHex,
  unixSeconds,
  verifyRecordSignature,
  watts,
} from '@onyourleft/domain';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deleteActivityStore, openActivityStore } from './activity-store';
import { StoreDecodeError } from './errors';
import { activityId, athleteId, recordingSessionId, routeId } from './ids';

import {
  migrateDown,
  migrateUp,
  SCHEMA_MIGRATIONS,
  ACTIVITY_LAP_RACES,
  ACTIVITY_MAY_BE_RACED,
  CAMERA_FRAME_SOURCE,
  SIDE_REPORT_POSE_SUMMARY,
  upgradeWith,
  type RecordMigration,
} from './migrations';
import { SCHEMA_VERSION, SCHEMA_VERSIONS, STORES_V1, STORES_V2, STORES_V3, TABLE } from './schema';
import type {
  PersistedActivity,
  PersistedCameraFrame,
  PersistedCameraFrameV20,
  PersistedActivityV14,
  PersistedSideCameraReport,
  PersistedSideCameraReportV12,
} from './persisted';
import type { RiddenBlockRecord, WorldCorridorRecord } from './records';
import {
  cameraFrameFor,
  framingReferenceFor,
  rideWriteUpFor,
  snapshotFor,
  syncBaseFor,
  riderTextFor,
  trustedDeviceKeyFor,
  workoutGoalsFor,
  sideCameraReportFor,
  ATHLETES,
  createStoreHarness,
  openOlderSchema,
  seedAthletes,
  seedEveryTable,
  riddenBlockFor,
  unpackWorldCorridorFeatures,
} from './testing';
import type { StoreHarness } from './testing';
import {
  ensureDeviceSigningKey,
  ensureTrimKey,
  webCryptoSha256,
  webCryptoVerifier,
} from './web-crypto';

/**
 * A fixture migration. Not a production one — see `SCHEMA_MIGRATIONS`.
 *
 * It does the two things a real schema change does: it **renames** a field
 * (losslessly reversible) and it **adds** one with a default (reversible by
 * dropping it again). Written to be pure and total in both directions, which is
 * what the contract requires and what makes the round trip below meaningful.
 */
interface RideV1 {
  id: string;
  athleteId: string;
  duration: number;
}

interface RideV2 {
  id: string;
  athleteId: string;
  elapsedTime: number;
  visibility: string;
}

const RENAME_DURATION: RecordMigration<RideV1, RideV2> = {
  toVersion: 2,
  table: 'rides',
  description: 'renamed duration to elapsedTime and defaulted visibility to private',
  up(before: RideV1): RideV2 {
    return {
      id: before.id,
      athleteId: before.athleteId,
      elapsedTime: before.duration,
      visibility: 'private',
    };
  },
  down(after: RideV2): RideV1 {
    return { id: after.id, athleteId: after.athleteId, duration: after.elapsedTime };
  },
};

const FIXTURE: readonly RideV1[] = [
  { id: 'r1', athleteId: 'athlete-a', duration: 3_600 },
  { id: 'r2', athleteId: 'athlete-a', duration: 0 },
  { id: 'r3', athleteId: 'athlete-b', duration: 7_384 },
];

const TEST_STORES = { rides: 'id, athleteId' };

let databaseName: string;

beforeEach(() => {
  databaseName = `oyl-migration-${String(Date.now())}-${String(Math.random()).slice(2)}`;
});

afterEach(async () => {
  await Dexie.delete(databaseName);
});

async function openAt(version: number, upgrade?: (tx: never) => Promise<void>): Promise<Dexie> {
  const db = new Dexie(databaseName);
  db.version(1).stores(TEST_STORES);
  if (version >= 2) {
    const v2 = db.version(2).stores(TEST_STORES);
    if (upgrade !== undefined) {
      v2.upgrade(upgrade as never);
    }
  }
  await db.open();
  return db;
}

describe('IndexedDB has no downgrade event — the premise the criterion has to be translated around', () => {
  it('the engine refuses to open a version-2 database at version 1', async () => {
    const upgraded = await openAt(2);
    const upgradedIdbVersion = upgraded.backendDB().version;
    upgraded.close();

    const outcome = await new Promise<string>((resolve) => {
      const request = indexedDB.open(databaseName, upgradedIdbVersion - 1);
      request.onsuccess = (): void => {
        request.result.close();
        resolve('opened');
      };
      request.onerror = (): void => {
        resolve(request.error?.name ?? 'unknown error');
      };
    });

    // `VersionError`, not a Dexie error: this is the engine's own refusal, and
    // it is why `down` is a pure function over records rather than an upgrade
    // hook that runs backwards. Dexie's *own* behaviour here is softer than the
    // engine's and is covered in `activity-store.version-guard.test.ts`.
    expect(outcome).toBe('VersionError');
  });
});

describe('the up/down pair is a rollback at the record level', () => {
  it('up then down returns every record to its prior shape', () => {
    const upgraded = migrateUp(RENAME_DURATION, FIXTURE);
    const rolledBack = migrateDown(RENAME_DURATION, upgraded);

    expect(rolledBack).toEqual(FIXTURE);
  });

  it('up actually changed something, so the round trip is not a no-op', () => {
    const upgraded = migrateUp(RENAME_DURATION, FIXTURE);

    expect(upgraded[0]).toEqual({
      id: 'r1',
      athleteId: 'athlete-a',
      elapsedTime: 3_600,
      visibility: 'private',
    });
    expect(upgraded[0]).not.toHaveProperty('duration');
  });

  it('is pure — the fixture is not mutated', () => {
    const before = structuredClone(FIXTURE);
    migrateDown(RENAME_DURATION, migrateUp(RENAME_DURATION, FIXTURE));

    expect(FIXTURE).toEqual(before);
  });

  it('maps an empty set to an empty set in both directions', () => {
    expect(migrateUp(RENAME_DURATION, [])).toEqual([]);
    expect(migrateDown(RENAME_DURATION, [])).toEqual([]);
  });
});

describe('the same pair, applied to a database that contains rows', () => {
  it('rewrites every stored record wholesale, and the result survives a close and reopen', async () => {
    const v1 = await openAt(1);
    await v1.table('rides').bulkPut([...FIXTURE]);
    v1.close();

    const v2 = await openAt(2, upgradeWith(RENAME_DURATION));
    v2.close();

    // Reopened a third time: the assertion must read what is on disk, not what
    // the connection that ran the upgrade happens to be holding.
    const reread = await openAt(2, upgradeWith(RENAME_DURATION));
    const rows = (await reread.table('rides').orderBy('id').toArray()) as RideV2[];
    reread.close();

    expect(rows).toEqual([
      { id: 'r1', athleteId: 'athlete-a', elapsedTime: 3_600, visibility: 'private' },
      { id: 'r2', athleteId: 'athlete-a', elapsedTime: 0, visibility: 'private' },
      { id: 'r3', athleteId: 'athlete-b', elapsedTime: 7_384, visibility: 'private' },
    ]);
    // Wholesale replacement, not a field edit: the old key is gone from disk.
    for (const row of rows) {
      expect(row).not.toHaveProperty('duration');
    }
  });

  it('rolls those stored rows back to their prior shape, which is the evidence the criterion asks for', async () => {
    const v1 = await openAt(1);
    await v1.table('rides').bulkPut([...FIXTURE]);
    v1.close();

    const v2 = await openAt(2, upgradeWith(RENAME_DURATION));
    const migrated = (await v2.table('rides').orderBy('id').toArray()) as RideV2[];
    v2.close();

    const rolledBack = migrateDown(RENAME_DURATION, migrated);

    expect(rolledBack).toEqual([...FIXTURE].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('leaves an empty table empty rather than failing', async () => {
    const v1 = await openAt(1);
    v1.close();

    const v2 = await openAt(2, upgradeWith(RENAME_DURATION));
    const rows = await v2.table('rides').toArray();
    v2.close();

    expect(rows).toEqual([]);
  });
});

describe('the production registry', () => {
  it('holds three record migrations, version 13’s, 15’s and 18’s, because only they changed a record’s shape', () => {
    // Version 2 (#27) **adds** `streamSets` and `streamBlobs`, version 3 (#46)
    // adds the recording stores, version 4 (#61) adds `deviceKeys` and
    // `activityRecords`, version 5 (#64) adds `segments`, and version 6 (#66)
    // adds `segmentEfforts` and `matchCheckpoints`. All five rewrite nothing,
    // so there is no record to transform and no `down` to write.
    //
    // ⚠️ Version 6 also adds an OPTIONAL field to an existing record —
    // `AthleteRecord.mass` — and that is still not a record migration. An
    // absent field reads back as `undefined`, exactly as `thresholdPower` does.
    // A **required** field would be the first entry in this registry, and
    // `records.ts` says what that would cost.
    //
    // ⚠️ Version 8 adds a store too — #14's saved workouts — and is the same
    // case as 6 and 7 for the same reason: a new store has no rows to migrate,
    // so no existing record's shape changes. What is worth reading is that a
    // workout's blocks are stored as written and expanded on the way out
    // (`records.ts` says why), so a later change to the *timeline* is not a
    // migration either; a change to a BLOCK would be, and would be the first
    // entry here.
    //
    // ⚠️ Version 9 (#93) is the first that **re-declares an existing store**
    // rather than adding a new one: it adds `[athleteId+routeId]` to
    // `activities`. That is a schema change and still not a *record* migration,
    // and the distinction is the one this registry turns on. `ActivityRecord.
    // routeId` is optional, so every row written at version 8 is already a valid
    // version-9 row and there is nothing to transform — Dexie builds the new
    // index over the rows as they stand, and a row without a `routeId` is simply
    // absent from a compound index naming it. An index is a way of *finding*
    // records; a migration is a way of *changing* them.
    //
    // ⚠️ Version 10 (#384) adds `cameraFrames` — a kept still picture — and is
    // the same case as 5, 6, 7 and 8: a new store with no rows to migrate.
    // `schema.ts` §`SCHEMA_VERSION` argues it at length and adds the half that
    // is particular to this one: what stands in for a `down` here is the
    // runtime rollback this engine actually has, **export → downgrade →
    // re-import**, and #384 is the issue that makes it real for a picture by
    // putting every kept frame in the account export (ADR 0029 D-3). A `down`
    // over a shape that does not change would be an identity function and a
    // test that it is one.
    //
    // Asserted rather than left implicit: the day a version does change a
    // record's shape, this test is what says the registry must gain an entry.
    // Version 11 (#528) adds `framingReferences`, the same case again: a new
    // store, keyed by the athlete, with no rows to migrate.
    // Version 12 (#388) adds `sideCameraReports`, the same case once more.
    //
    // ⚠️ Version 13 (#800) is the first that changes an existing record: every
    // side-camera report gains a REQUIRED `pose`. That is the first entry, and
    // the reason this test used to say "empty" and does not now.
    // Version 14 (#776, #893's review) adds `syncBases`: a new store again,
    // with no rows to migrate, so the registry does not grow.
    //
    // ⚠️ Version 15 (#793) is the second record migration: every activity
    // gains a REQUIRED `mayBeRaced`, false. So the registry holds two.
    // Version 16 (#836) adds `riderTexts`: a new store, so nothing again.
    // Version 17 (#898) adds `trustedDeviceKeys`: a new store, nothing again.
    // Version 18 (#1236) adds `workoutGoals`: a new store, nothing again.
    // Version 19 (#1431) adds `recentlyDeleted`: a new store, nothing again.
    // Version 20 (#1545) adds `worldCorridors`: a new store, nothing again.
    //
    // ⚠️ Version 21 (#1063) is the third record migration: every camera frame
    // gains a REQUIRED `source`, `activityId` and `outline`. So it holds three.
    //
    // ⚠️ Version 22 (#2710) is the fourth: a ride's facts may carry its races
    // with AI bots, and the pair's `down` drops them (ADR 0071 D-4.4). Four.
    // Version 23 (#2891) adds `riddenBlocks`: a new store, nothing again.
    // Version 24 (#4449) adds `trimKeys`: a new store, nothing again.
    expect(SCHEMA_VERSION).toBe(24);
    expect(SCHEMA_MIGRATIONS).toStrictEqual([
      SIDE_REPORT_POSE_SUMMARY,
      ACTIVITY_MAY_BE_RACED,
      CAMERA_FRAME_SOURCE,
      ACTIVITY_LAP_RACES,
    ]);
  });

  it('names a version this store declares for every migration, so each one is attached and runs', () => {
    // `ActivityStore` attaches a migration to the `version(n)` whose n is its
    // `toVersion`. One naming version 1 (which has no upgrade) or a version
    // past the last would attach to nothing and never run, with every other
    // test here still green.
    for (const migration of SCHEMA_MIGRATIONS) {
      expect(migration.toVersion).toBeGreaterThanOrEqual(2);
      expect(migration.toVersion).toBeLessThanOrEqual(SCHEMA_VERSIONS.length);
      expect(
        Object.keys(
          SCHEMA_VERSIONS.slice(0, migration.toVersion).reduce(
            (tables, stores) => ({ ...tables, ...stores }),
            {},
          ),
        ),
      ).toContain(migration.table);
    }
  });

  it('declares exactly as many schemas as the version it claims to be at', () => {
    // `ActivityStore` drives its `version(n).stores(...)` calls from this array,
    // so a schema added without bumping the version — or the reverse — is a
    // database that opens at the wrong version and quietly reads the wrong
    // shape. That is the same defect class as the downgrade `StoreVersionError`
    // guards against, arriving from the other direction.
    expect(SCHEMA_VERSIONS).toHaveLength(SCHEMA_VERSION);
  });

  it('would hold migrations in ascending toVersion order', () => {
    const versions = SCHEMA_MIGRATIONS.map((migration) => migration.toVersion);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
  });
});

describe('version 1 to version 2 — an additive schema change, against a database with rows in it', () => {
  /**
   * #27 bumps the schema to add two object stores. No record changes shape, so
   * there is no `up`/`down` pair to test — but "no migration needed" is a claim
   * about an athlete's existing data, and the only honest way to make it is to
   * put rows in a version-1 database and open them at version 2.
   */
  it('keeps every version-1 record and makes the new stores usable', async () => {
    const v1 = new Dexie(databaseName);
    v1.version(1).stores(STORES_V1);
    await v1.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v1.table(TABLE.activities).put({
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'before the upgrade',
      startedAt: 1_700_000_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 60,
      movingTime: 60,
      distance: 1_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_700_000_000,
    });
    const beforeVersion = v1.backendDB().version;
    v1.close();

    const store = openActivityStore(databaseName);
    const ride = await store.getActivity(athleteId('athlete-a'), activityId('ride-1'));
    await store.putStreamSet({
      activityId: activityId('ride-1'),
      athleteId: athleteId('athlete-a'),
      startedAt: unixSeconds(1_700_000_000),
      sampleInterval: seconds(1),
      sampleCount: 2,
      channels: { power: [watts(200), watts(210)] },
    });
    store.close();

    // A third connection, so the assertion reads what is on disk rather than
    // what the connection that ran the upgrade is holding.
    const reopened = openActivityStore(databaseName);
    const streams = await reopened.getStreamSet(athleteId('athlete-a'), activityId('ride-1'));
    const stillThere = await reopened.getActivity(athleteId('athlete-a'), activityId('ride-1'));
    reopened.close();

    expect(ride?.name).toBe('before the upgrade');
    expect(stillThere?.name).toBe('before the upgrade');
    expect(streams?.channels.power).toEqual([200, 210]);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 2 to version 3 — the same claim, for #46’s recording checkpoints', () => {
  /**
   * #46 bumps the schema to add `recordingSessions` and `recordingChunks`. No
   * record changes shape, so again there is no `up`/`down` pair to test — and
   * again "no migration needed" is a claim about an athlete's existing data,
   * which is only honest if rows written by the older build are opened by this
   * one and found intact.
   */
  it('keeps every version-2 record and makes the recording stores usable', async () => {
    // A database at version 2 exactly as the previous build left it: the four
    // version-1 stores plus the two stream stores, and no more.
    const v2 = new Dexie(databaseName);
    v2.version(1).stores(STORES_V1);
    v2.version(2).stores(STORES_V2);
    await v2.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v2.table(TABLE.activities).put({
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'recorded before the upgrade',
      startedAt: 1_700_000_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 60,
      movingTime: 60,
      distance: 1_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_700_000_000,
    });
    const beforeVersion = v2.backendDB().version;
    v2.close();

    const store = openActivityStore(databaseName);
    const recording = recordingSessionId('recovered-after-upgrade');
    await store.putRecordingSession({
      id: recording,
      athleteId: athleteId('athlete-a'),
      startedAt: unixSeconds(1_700_000_000),
      sampleInterval: seconds(1),
      state: 'recording',
      updatedAt: unixSeconds(1_700_000_060),
      pauses: [],
    });
    await store.appendRecordingChunk({
      sessionId: recording,
      athleteId: athleteId('athlete-a'),
      seq: 0,
      fromIndex: 0,
      sampleCount: 2,
      channels: { power: [watts(200), watts(210)] },
    });
    store.close();

    // A third connection, so the assertion reads what is on disk rather than
    // what the connection that ran the upgrade is holding.
    const reopened = openActivityStore(databaseName);
    const stillThere = await reopened.getActivity(athleteId('athlete-a'), activityId('ride-1'));
    const recovered = await reopened.recoverRecording(athleteId('athlete-a'), recording);
    reopened.close();

    expect(stillThere?.name).toBe('recorded before the upgrade');
    expect(recovered?.sampleCount).toBe(2);
    expect(recovered?.channels.power).toEqual([200, 210]);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 3 to version 4 — the same claim, for #61’s identity and signed records', () => {
  /**
   * #61 bumps the schema to add `deviceKeys` and `activityRecords`. No record
   * changes shape, so once again there is no `up`/`down` pair to test — and
   * once again "no migration needed" is a claim about an athlete's existing
   * data, which is only honest if rows written by the older build are opened by
   * this one and found intact.
   *
   * The rollback half of this schema change is **not** here, because on this
   * engine it is not a schema operation at all: `identity-rollback.test.ts`
   * runs it as export → downgrade → re-import, which is the path ADR 0005
   * section F names and the one the signed records themselves exist to make
   * safe.
   */
  it('keeps every version-3 record and makes the identity stores usable', async () => {
    // A database at version 3 exactly as the previous build left it.
    const v3 = new Dexie(databaseName);
    v3.version(1).stores(STORES_V1);
    v3.version(2).stores(STORES_V2);
    v3.version(3).stores(STORES_V3);
    await v3.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v3.table(TABLE.activities).put({
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'ridden before there were signatures',
      startedAt: 1_700_000_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 60,
      movingTime: 60,
      distance: 1_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_700_000_000,
    });
    const beforeVersion = v3.backendDB().version;
    v3.close();

    const store = openActivityStore(databaseName);
    const owner = athleteId('athlete-a');
    const ride = activityId('ride-1');
    const key = await ensureDeviceSigningKey(store, owner, {
      now: () => unixSeconds(1_700_000_100),
    });
    const activity = await store.getActivity(owner, ride);
    await store.putActivityRecord({
      athleteId: owner,
      activityId: ride,
      record: await signActivityRecord(
        {
          claims: {
            activityId: ride,
            name: activity?.name ?? '',
            startedAt: 1_700_000_000,
            startedAtTimeZone: 'UTC',
            elapsedTime: 60,
            movingTime: 60,
            distance: 1_000,
            hasPosition: false,
          },
          contentHash: await contentHashOf(new Uint8Array([1, 2, 3]), webCryptoSha256),
        },
        key,
      ),
    });
    store.close();

    // A third connection, so the assertion reads what is on disk rather than
    // what the connection that ran the upgrade is holding.
    const reopened = openActivityStore(databaseName);
    const stillThere = await reopened.getActivity(owner, ride);
    const signed = await reopened.getActivityRecord(owner, ride);
    const storedKey = await reopened.getDeviceKey(owner);
    reopened.close();

    expect(stillThere?.name).toBe('ridden before there were signatures');
    expect(storedKey?.createdAt).toBe(1_700_000_100);
    expect(
      signed === undefined
        ? undefined
        : await verifyRecordSignature(signed.record, webCryptoVerifier),
    ).toEqual({ status: 'verified', record: signed?.record });
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 8 to version 9 — the first bump that re-declares an existing store', () => {
  /**
   * #93 adds `[athleteId+routeId]` to `activities`. Every version before this
   * one added a **new** store, where "no migration needed" is nearly self-
   * evident: a store with no rows has nothing to migrate. This one changes the
   * declaration of a store that already holds the athlete's whole history, so
   * the claim is worth more and is proved the same way — write rows at version
   * 8, reopen at 9, and read them back through the public path.
   *
   * ⚠️ The interesting row is the one written **before** `routeId` existed. It
   * has no such field, it is valid at version 9 without being touched, and it
   * must be absent from an index that names a field it does not have. A
   * migration that "helpfully" defaulted it to something would put every legacy
   * ride on some route.
   */
  it('keeps rows written before routeId existed, and indexes the ones that have it', async () => {
    const v8 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 8).forEach((stores, index) => {
      v8.version(index + 1).stores(stores);
    });
    await v8.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const legacy = {
      athleteId: 'athlete-a',
      startedAtTimeZone: 'UTC',
      elapsedTime: 60,
      movingTime: 60,
      distance: 1_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_700_000_000,
    };
    // No `routeId` at all — the shape every ride recorded before #93 has.
    await v8.table(TABLE.activities).put({
      ...legacy,
      id: 'free-ride',
      name: 'before routeId existed',
      startedAt: 1_700_000_000,
    });
    // And one that would have carried the field, had it existed.
    await v8.table(TABLE.activities).put({
      ...legacy,
      id: 'on-a-route',
      name: 'ridden on the hill',
      startedAt: 1_700_000_100,
      routeId: 'the-hill',
    });
    const beforeVersion = v8.backendDB().version;
    v8.close();

    const store = openActivityStore(databaseName);
    const legacyRide = await store.getActivity(athleteId('athlete-a'), activityId('free-ride'));
    const routedRide = await store.getActivity(athleteId('athlete-a'), activityId('on-a-route'));
    const attempts = await store.listRouteAttempts(athleteId('athlete-a'), routeId('the-hill'));
    store.close();

    // Both rides survive the upgrade untouched.
    expect(legacyRide?.name).toBe('before routeId existed');
    expect(routedRide?.name).toBe('ridden on the hill');
    // The legacy ride reads back with no route, rather than a defaulted one.
    expect(legacyRide?.routeId).toBeUndefined();
    // And the new index answers over rows that predate it.
    expect(attempts.map((ride) => ride.id)).toEqual(['on-a-route']);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 9 to version 10 — #384’s kept camera frames', () => {
  /**
   * The same claim as versions 2 to 8, proved the same way: write rows at
   * version 9, reopen at 10, read them back through the public path, and use
   * the new store.
   *
   * ⚠️ **And it is the forward half executed rather than described, which is
   * what stands in for #384's `up`-then-`down` fixture.** There is no record
   * migration to write — no existing shape changes — so `SCHEMA_MIGRATIONS`
   * stays empty and `schema.ts` §`SCHEMA_VERSION` argues why. The *runtime*
   * rollback on this engine is `migrations.ts`'s: **export → downgrade →
   * re-import**, and #384 is the issue that makes it real for a picture by
   * putting every kept frame in the account export (ADR 0029 D-3). A rider who
   * downgrades has their pictures in a folder; the store cannot give them back
   * a version, and no `down` in this package would change that.
   */
  it('keeps every version-9 record and makes the camera store usable', async () => {
    const v9 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 9).forEach((stores, index) => {
      v9.version(index + 1).stores(stores);
    });
    await v9.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v9.table(TABLE.activities).put({
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'before the camera existed',
      startedAt: 1_700_000_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 60,
      movingTime: 60,
      distance: 1_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_700_000_000,
    });
    const beforeVersion = v9.backendDB().version;
    v9.close();

    const store = openActivityStore(databaseName);
    const owner = athleteId('athlete-a');
    const stillThere = await store.getActivity(owner, activityId('ride-1'));
    // The new store answers on a database that predates it, and answers the
    // only honest thing: nothing kept.
    const none = await store.countCameraFrames(owner);
    const frame = cameraFrameFor(owner);
    await store.putCameraFrame(frame);
    store.close();

    const reopened = openActivityStore(databaseName);
    const kept = await reopened.listCameraFrames(owner);
    reopened.close();

    expect(stillThere?.name).toBe('before the camera existed');
    expect(none).toBe(0);
    expect(kept.map((each) => each.id)).toStrictEqual([frame.id]);
    // Byte for byte across the upgrade, for `assertCameraFrameRoundTrip`'s
    // reason: a length check would pass against a store that re-encoded.
    expect(kept[0]?.bytes).toStrictEqual(frame.bytes);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 10 to version 11 — #528’s framing reference', () => {
  /**
   * The same claim as every additive version before it: rows written at
   * version 10 survive the reopen at 11, and the new store is usable on a
   * database that predates it — answering the only honest thing, *"no
   * reference yet"*.
   */
  it('keeps every version-10 record and makes the reference store usable', async () => {
    const v10 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 10).forEach((stores, index) => {
      v10.version(index + 1).stores(stores);
    });
    await v10.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const beforeVersion = v10.backendDB().version;
    v10.close();

    const store = openActivityStore(databaseName);
    const owner = athleteId('athlete-a');
    const athlete = await store.getAthlete(owner);
    const none = await store.getFramingReference(owner);
    const reference = framingReferenceFor(owner);
    await store.putFramingReference(reference);
    store.close();

    const reopened = openActivityStore(databaseName);
    const kept = await reopened.getFramingReference(owner);
    reopened.close();

    expect(athlete?.displayName).toBe('A');
    expect(none).toBeUndefined();
    expect(kept?.landmarks).toStrictEqual(reference.landmarks);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 11 to version 12 — #388’s side-camera reports', () => {
  /**
   * Additive again: rows written at version 11 survive the reopen at 12, and
   * the new store is usable on a database that predates it — answering "this
   * ride was not filmed" for a ride that already existed.
   */
  it('keeps every version-11 record and makes the report store usable', async () => {
    const v11 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 11).forEach((stores, index) => {
      v11.version(index + 1).stores(stores);
    });
    await v11.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const beforeVersion = v11.backendDB().version;
    v11.close();

    const store = openActivityStore(databaseName);
    const owner = athleteId('athlete-a');
    const ride = {
      id: activityId('ride-before-12'),
      athleteId: owner,
      name: 'Before twelve',
      startedAt: unixSeconds(1_760_000_000),
      startedAtTimeZone: 'Europe/London',
      elapsedTime: seconds(600),
      movingTime: seconds(600),
      distance: metres(5000),
      hasPosition: false,
      createdAt: unixSeconds(1_760_000_600),
    };
    await store.putActivity(ride);
    const none = await store.getSideCameraReport(owner, ride.id);
    const report = sideCameraReportFor(owner, ride.id);
    await store.putSideCameraReport(report);
    store.close();

    const reopened = openActivityStore(databaseName);
    const kept = await reopened.getSideCameraReport(owner, ride.id);
    reopened.close();

    expect(none).toBeUndefined();
    expect(kept?.observations).toStrictEqual(report.observations);
    expect(beforeVersion).toBeLessThan(SCHEMA_VERSION * 10);
  });
});

describe('version 12 to version 13 — #800, the first record migration', () => {
  /** Two reports exactly as version 12 wrote them: sentences, no `pose` key at all. */
  const V12_REPORTS: readonly PersistedSideCameraReportV12[] = [
    {
      activityId: 'ride-1',
      athleteId: 'athlete-a',
      summary: 'A summary written at version twelve.',
      observations: ['A first observation.', 'A second observation.'],
    },
    {
      activityId: 'ride-2',
      athleteId: 'athlete-b',
      summary: 'Nothing could be compared.',
      observations: [],
    },
  ];

  it('up then down returns every version-12 report to exactly its version-12 shape', () => {
    const rolledBack = migrateDown(
      SIDE_REPORT_POSE_SUMMARY,
      migrateUp(SIDE_REPORT_POSE_SUMMARY, V12_REPORTS),
    );
    // Strict: a `down` that left `pose: undefined` behind, or kept `pose: null`,
    // is not the version-12 shape, and `toEqual` would let both through.
    expect(rolledBack).toStrictEqual(V12_REPORTS);
    for (const row of rolledBack) {
      expect(Object.keys(row)).not.toContain('pose');
    }
  });

  it('up actually changes the shape — every report gains pose, null, and nothing else moves', () => {
    const migrated = migrateUp(SIDE_REPORT_POSE_SUMMARY, V12_REPORTS);
    expect(migrated).toStrictEqual(V12_REPORTS.map((row) => ({ ...row, pose: null })));
  });

  it('down drops a kept pose summary — the data loss its description names', () => {
    const kept: PersistedSideCameraReport = {
      ...V12_REPORTS[0]!,
      pose: {
        differences: { torso: -2 },
        posed: 10,
        noRider: 0,
        unreadable: 1,
        source: 'tablet',
      },
    };
    expect(SIDE_REPORT_POSE_SUMMARY.down(kept)).toStrictEqual(V12_REPORTS[0]);
    expect(SIDE_REPORT_POSE_SUMMARY.description).toMatch(/down drops/);
  });

  /**
   * #816, from #815's review: `down` carries the same `copiedIfArray` guard
   * as `up`, and until now no test sent a malformed row through it. A
   * downgrade that threw on one hand-edited report would strand every other.
   */
  it('down carries a malformed report across unchanged rather than throwing, and still drops its pose', () => {
    const malformed = {
      activityId: 'ride-bad',
      athleteId: 'athlete-a',
      summary: 'Edited.',
      observations: 42,
      pose: null,
    } as unknown as PersistedSideCameraReport;
    expect(SIDE_REPORT_POSE_SUMMARY.down(malformed)).toStrictEqual({
      activityId: 'ride-bad',
      athleteId: 'athlete-a',
      summary: 'Edited.',
      observations: 42,
    });
  });

  it('down copies a well-formed observation list rather than sharing it', () => {
    const kept: PersistedSideCameraReport = { ...V12_REPORTS[0]!, pose: null };
    const rolledBack = SIDE_REPORT_POSE_SUMMARY.down(kept);
    expect(rolledBack.observations).toStrictEqual(kept.observations);
    expect(rolledBack.observations).not.toBe(kept.observations);
  });

  it('is pure — the fixture is not mutated', () => {
    const before = structuredClone(V12_REPORTS);
    migrateDown(SIDE_REPORT_POSE_SUMMARY, migrateUp(SIDE_REPORT_POSE_SUMMARY, V12_REPORTS));
    expect(V12_REPORTS).toStrictEqual(before);
  });

  /**
   * The same pair, through a real Dexie version bump against a database with
   * version-12 rows in it — which is the first time `ActivityStore` runs an
   * `.upgrade()` at all.
   */
  it('migrates the reports on a real version-12 database, and they roll back exactly', async () => {
    const v12 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 12).forEach((stores, index) => {
      v12.version(index + 1).stores(stores);
    });
    await v12.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v12.table(TABLE.sideCameraReports).bulkPut([...V12_REPORTS]);
    const beforeVersion = v12.backendDB().version;
    v12.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const read = await store.getSideCameraReport(owner, activityId('ride-1'));
    // The new store is usable on a database that predates it.
    const ride = {
      id: activityId('ride-after-13'),
      athleteId: owner,
      name: 'After thirteen',
      startedAt: unixSeconds(1_760_000_000),
      startedAtTimeZone: 'Europe/London',
      elapsedTime: seconds(600),
      movingTime: seconds(600),
      distance: metres(5000),
      hasPosition: false,
      createdAt: unixSeconds(1_760_000_600),
    };
    await store.putActivity(ride);
    const writeUp = rideWriteUpFor(owner, ride.id);
    await store.putRideWriteUp(writeUp);
    store.close();

    // Read what is on disk through a connection that ran no upgrade.
    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = (await raw
      .table(TABLE.sideCameraReports)
      .orderBy('activityId')
      .toArray()) as PersistedSideCameraReport[];
    const writeUps = await raw.table(TABLE.rideWriteUps).count();
    raw.close();

    expect(beforeVersion).toBe(12 * 10);
    expect(read?.pose).toBeNull();
    expect(read?.observations).toStrictEqual(V12_REPORTS[0]?.observations);
    expect(onDisk).toStrictEqual(V12_REPORTS.map((row) => ({ ...row, pose: null })));
    expect(migrateDown(SIDE_REPORT_POSE_SUMMARY, onDisk)).toStrictEqual(V12_REPORTS);
    expect(writeUps).toBe(1);
  });

  /**
   * #815's review: `up` runs inside Dexie's versionchange transaction, so a
   * throw there aborts the upgrade and the database never opens — every ride
   * on the device unreadable, with no downgrade to go back to. At version 12 a
   * malformed report failed its own read and nothing else, and it must still.
   */
  it('a malformed version-12 report does not stop the database opening — only its own read fails', async () => {
    const v12 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 12).forEach((stores, index) => {
      v12.version(index + 1).stores(stores);
    });
    await v12.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v12.table(TABLE.sideCameraReports).bulkPut([
      V12_REPORTS[0]!,
      // Hand-edited: observations is not an array, so not iterable either.
      { activityId: 'ride-bad', athleteId: 'athlete-a', summary: 'Edited.', observations: 42 },
    ]);
    v12.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    try {
      expect((await store.getAthlete(owner))?.id).toBe('athlete-a');
      expect((await store.getSideCameraReport(owner, activityId('ride-1')))?.pose).toBeNull();
      await expect(store.getSideCameraReport(owner, activityId('ride-bad'))).rejects.toBeInstanceOf(
        StoreDecodeError,
      );
    } finally {
      store.close();
    }
  });
});

describe('version 13 to version 14 — #776’s sync base (#893’s review)', () => {
  /**
   * Additive: rows written at version 13 survive the reopen at 14, and the
   * new store is usable on a database that predates it.
   */
  it('keeps every version-13 record and makes the sync base usable', async () => {
    const v13 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 13).forEach((stores, index) => {
      v13.version(index + 1).stores(stores);
    });
    await v13.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const beforeVersion = v13.backendDB().version;
    v13.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const athlete = await store.getAthlete(owner);
    const empty = await store.listSyncBase(owner);
    const base = syncBaseFor(owner, activityId('ride-before-14'));
    await store.putSyncBase(base);
    store.close();

    const reopened = openActivityStore(databaseName);
    const kept = await reopened.listSyncBase(owner);
    reopened.close();

    expect(beforeVersion).toBe(13 * 10);
    expect(athlete?.displayName).toBe('A');
    expect(empty).toStrictEqual([]);
    expect(kept).toStrictEqual([base]);
  });
});

describe('version 14 to version 15 — #793’s “may be raced” consent', () => {
  /** Two rides exactly as version 14 wrote them: no `mayBeRaced` key at all. */
  const V14_RIDES: readonly PersistedActivityV14[] = [
    {
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'Written at fourteen',
      startedAt: 1_760_000_000,
      startedAtTimeZone: 'Europe/London',
      elapsedTime: 600,
      movingTime: 590,
      distance: 5000,
      visibility: 'public',
      hasPosition: true,
      routeId: 'route-1',
      createdAt: 1_760_000_600,
    },
    {
      id: 'ride-2',
      athleteId: 'athlete-b',
      name: 'Indoors',
      startedAt: 1_760_100_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 1200,
      movingTime: 1200,
      distance: 10_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_760_101_200,
    },
  ];

  it('up then down returns every version-14 ride to exactly its version-14 shape', () => {
    const rolledBack = migrateDown(
      ACTIVITY_MAY_BE_RACED,
      migrateUp(ACTIVITY_MAY_BE_RACED, V14_RIDES),
    );
    expect(rolledBack).toStrictEqual(V14_RIDES);
    for (const row of rolledBack) {
      expect(Object.keys(row)).not.toContain('mayBeRaced');
    }
  });

  it('up gives every ride the consent OFF — a shared ride included — and moves nothing else', () => {
    const migrated = migrateUp(ACTIVITY_MAY_BE_RACED, V14_RIDES);
    expect(migrated).toStrictEqual(V14_RIDES.map((row) => ({ ...row, mayBeRaced: false })));
  });

  it('up does not carry a consent nobody could have given at version 14', () => {
    const edited = { ...V14_RIDES[0]!, mayBeRaced: true } as PersistedActivityV14;
    expect(ACTIVITY_MAY_BE_RACED.up(edited).mayBeRaced).toBe(false);
  });

  it('down drops a consent given since — the safe direction, which its description names', () => {
    const consented: PersistedActivity = { ...V14_RIDES[0]!, mayBeRaced: true };
    expect(ACTIVITY_MAY_BE_RACED.down(consented)).toStrictEqual(V14_RIDES[0]);
    expect(ACTIVITY_MAY_BE_RACED.description).toMatch(/down drops/);
  });

  it('is pure — the fixture is not mutated', () => {
    const before = structuredClone(V14_RIDES);
    migrateDown(ACTIVITY_MAY_BE_RACED, migrateUp(ACTIVITY_MAY_BE_RACED, V14_RIDES));
    expect(V14_RIDES).toStrictEqual(before);
  });

  it('migrates the rides on a real version-14 database, and they roll back exactly', async () => {
    const v14 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 14).forEach((stores, index) => {
      v14.version(index + 1).stores(stores);
    });
    await v14.table(TABLE.athletes).bulkPut([
      { id: 'athlete-a', displayName: 'A', createdAt: 1 },
      { id: 'athlete-b', displayName: 'B', createdAt: 1 },
    ]);
    await v14.table(TABLE.activities).bulkPut([...V14_RIDES]);
    const beforeVersion = v14.backendDB().version;
    v14.close();

    const store = openActivityStore(databaseName);
    const read = await store.getActivity(athleteId('athlete-a'), activityId('ride-1'));
    // The consent is settable on a ride that predates it.
    const set = await store.setActivityMayBeRaced(
      athleteId('athlete-b'),
      activityId('ride-2'),
      true,
    );
    store.close();

    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = (await raw
      .table(TABLE.activities)
      .orderBy('id')
      .toArray()) as PersistedActivity[];
    raw.close();

    expect(beforeVersion).toBe(14 * 10);
    expect(read?.mayBeRaced).toBe(false);
    expect(read?.visibility).toBe('public');
    expect(set).toBe(true);
    expect(onDisk).toStrictEqual([
      { ...V14_RIDES[0]!, mayBeRaced: false },
      { ...V14_RIDES[1]!, mayBeRaced: true },
    ]);
    expect(migrateDown(ACTIVITY_MAY_BE_RACED, onDisk)).toStrictEqual(V14_RIDES);
  });
});

describe('version 15 to version 16 — #836’s rider texts', () => {
  /**
   * Additive: rows written at version 15 survive the reopen at 16, and the
   * new store is usable on a database that predates it.
   */
  it('keeps every version-15 record and makes rider texts usable', async () => {
    const v15 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 15).forEach((stores, index) => {
      v15.version(index + 1).stores(stores);
    });
    await v15.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const base = syncBaseFor(athleteId('athlete-a'), activityId('ride-before-16'), 'write-up');
    await v15.table(TABLE.syncBases).put(base);
    const beforeVersion = v15.backendDB().version;
    v15.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const kept = await store.listSyncBase(owner);
    const empty = await store.listRiderTexts(owner, 'goal');
    const goal = riderTextFor(owner, 'goal');
    await store.putRiderText(goal);
    store.close();

    const reopened = openActivityStore(databaseName);
    const read = await reopened.getRiderText(owner, 'goal', 'goals');
    reopened.close();

    expect(beforeVersion).toBe(15 * 10);
    expect(kept).toStrictEqual([base]);
    expect(empty).toStrictEqual([]);
    expect(read).toStrictEqual(goal);
  });
});

describe('version 16 to version 17 — #898’s trusted device keys', () => {
  /**
   * Additive: rows written at version 16 survive the reopen at 17, and the
   * new store is usable on a database that predates it.
   */
  it('keeps every version-16 record and makes trusted device keys usable', async () => {
    const v16 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 16).forEach((stores, index) => {
      v16.version(index + 1).stores(stores);
    });
    await v16.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    const goal = riderTextFor(athleteId('athlete-a'), 'goal');
    await v16.table(TABLE.riderTexts).put(goal);
    const beforeVersion = v16.backendDB().version;
    v16.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const kept = await store.getRiderText(owner, 'goal', 'goals');
    const empty = await store.listTrustedDeviceKeys(owner);
    const key = trustedDeviceKeyFor(owner);
    await store.putTrustedDeviceKey(key);
    store.close();

    const reopened = openActivityStore(databaseName);
    const read = await reopened.listTrustedDeviceKeys(owner);
    reopened.close();

    expect(beforeVersion).toBe(16 * 10);
    expect(kept).toStrictEqual(goal);
    expect(empty).toStrictEqual([]);
    expect(read).toStrictEqual([key]);
  });
});

describe('version 17 to version 18 — #1236’s typed workout goals', () => {
  /**
   * Additive: rides written at version 17 read back unchanged at 18, and the
   * new store is usable on a database that predates it. The rollback is
   * `workout-goals-store.test.ts` §"version 18 rolls back".
   */
  it('reads every version-17 ride unchanged and makes workout goals usable', async () => {
    const v17 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 17).forEach((stores, index) => {
      v17.version(index + 1).stores(stores);
    });
    const rides: PersistedActivity[] = [
      {
        id: 'ride-1',
        athleteId: 'athlete-a',
        name: 'Written at seventeen',
        startedAt: 1_760_000_000,
        startedAtTimeZone: 'Europe/London',
        elapsedTime: 600,
        movingTime: 590,
        distance: 5000,
        visibility: 'public',
        hasPosition: true,
        createdAt: 1_760_000_600,
        mayBeRaced: true,
      },
      {
        id: 'ride-2',
        athleteId: 'athlete-a',
        name: 'Indoors',
        startedAt: 1_760_100_000,
        startedAtTimeZone: 'UTC',
        elapsedTime: 1200,
        movingTime: 1200,
        distance: 10_000,
        visibility: 'private',
        hasPosition: false,
        createdAt: 1_760_101_200,
        mayBeRaced: false,
      },
    ];
    await v17.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v17.table(TABLE.activities).bulkPut(rides);
    const beforeVersion = v17.backendDB().version;
    v17.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const empty = await store.getWorkoutGoals(owner);
    const goals = workoutGoalsFor(owner);
    await store.putWorkoutGoals(goals);
    store.close();

    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = await raw.table(TABLE.activities).toArray();
    const afterVersion = raw.backendDB().version;
    raw.close();

    const reopened = openActivityStore(databaseName);
    const read = await reopened.getWorkoutGoals(owner);
    reopened.close();

    expect(beforeVersion).toBe(17 * 10);
    expect(afterVersion).toBe(SCHEMA_VERSION * 10);
    expect(onDisk).toStrictEqual(rides);
    expect(empty).toStrictEqual({ status: 'none' });
    expect(read).toStrictEqual({ status: 'kept', record: goals });
  });
});

describe('version 18 to version 19 — #1431’s Recently deleted', () => {
  /**
   * Additive: a ride written at version 18 reads back unchanged at 19, and can
   * be moved to Recently deleted and brought back on a database that predates
   * the store. The rollback is export → downgrade → re-import (`schema.ts`
   * §`STORES_V19`): a downgrade loses only the rides in Recently deleted.
   */
  it('reads a version-18 ride unchanged, and moves it to Recently deleted and back', async () => {
    const v18 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 18).forEach((stores, index) => {
      v18.version(index + 1).stores(stores);
    });
    const ride: PersistedActivity = {
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'Written at eighteen',
      startedAt: 1_760_000_000,
      startedAtTimeZone: 'Europe/London',
      elapsedTime: 600,
      movingTime: 590,
      distance: 5000,
      visibility: 'public',
      hasPosition: true,
      createdAt: 1_760_000_600,
      mayBeRaced: false,
    };
    await v18.table(TABLE.athletes).put({ id: 'athlete-a', displayName: 'A', createdAt: 1 });
    await v18.table(TABLE.activities).put(ride);
    const beforeVersion = v18.backendDB().version;
    v18.close();

    const owner = athleteId('athlete-a');
    const at = unixSeconds(1_760_100_000);
    const store = openActivityStore(databaseName);
    const moved = await store.moveActivityToRecentlyDeleted(owner, activityId('ride-1'), at);
    store.close();

    const reopened = openActivityStore(databaseName);
    const listed = await reopened.listRecentlyDeleted(owner, at);
    const restored = await reopened.restoreRecentlyDeleted(owner, activityId('ride-1'), at);
    reopened.close();

    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = await raw.table(TABLE.activities).toArray();
    raw.close();

    expect(beforeVersion).toBe(18 * 10);
    expect(moved).toBe(true);
    expect(listed.map((each) => each.summary.name)).toStrictEqual(['Written at eighteen']);
    expect(restored).toBe('restored');
    expect(onDisk).toStrictEqual([ride]);
  });
});

describe('version 19 to version 20 — #1545’s world corridors', () => {
  /**
   * Additive: a new store, `worldCorridors`, and nothing else changes. Both
   * halves run against a database with rows in **every** table — the tables
   * come from `SCHEMA_VERSIONS`, and the world is `seedEveryTable`'s, so a
   * table added later is in this test the day it is in the schema, and fails
   * here until the seed fills it.
   *
   * ⚠️ **The "export" here is every table but `worldCorridors`, read raw.**
   * ADR 0005 F's rollback is export → downgrade → re-import, and what this
   * version adds is a cache that the account export never carries (ADR 0054
   * D-3.5; `apps/web/src/transfer/world-corridor-not-exported.test.ts` holds
   * that) — so what a downgrade must keep is everything else, and the honest
   * way to say "everything else" in this package is every other table.
   */

  /** Every table any version declares, the way Dexie merges them. */
  function tablesOf(versions: readonly Readonly<Record<string, string>>[]): string[] {
    return [...new Set(versions.flatMap((stores) => Object.keys(stores)))].sort();
  }

  /** Every row of every table, read on a raw connection at the current version. */
  async function dumpEveryTable(name: string): Promise<Map<string, unknown[]>> {
    const raw = new Dexie(name);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    try {
      const dump = new Map<string, unknown[]>();
      for (const table of tablesOf(SCHEMA_VERSIONS)) {
        dump.set(table, await raw.table(table).toArray());
      }
      return dump;
    } finally {
      raw.close();
    }
  }

  /** The current build's database, with all three athletes' footprints in every table. */
  async function seededAtTwenty(): Promise<{
    harness: StoreHarness;
    dump: Map<string, unknown[]>;
  }> {
    const harness = createStoreHarness();
    await seedAthletes(harness);
    for (const athlete of ATHLETES) {
      await seedEveryTable(harness, athlete);
    }
    await harness.discard();
    const dump = await dumpEveryTable(harness.databaseName);
    const empty = [...dump].filter(([, rows]) => rows.length === 0).map(([table]) => table);
    expect(empty, 'seedEveryTable left this table empty, so nothing here checks it').toStrictEqual(
      [],
    );
    return { harness, dump };
  }

  /**
   * Re-imports `dump` into a database the version-19 build makes: deletes the
   * newer one first (IndexedDB refuses to open lower — `VersionError`), opens
   * at 19, and puts every row of every table version 19 has.
   */
  async function reimportAtNineteen(name: string, dump: Map<string, unknown[]>): Promise<string[]> {
    await deleteActivityStore(name);
    const older = await openOlderSchema(name, 19);
    try {
      expect(older.version).toBe(19);
      for (const table of older.tables) {
        for (const row of dump.get(table) ?? []) {
          await older.put(table, row);
        }
      }
      return [...older.tables].sort();
    } finally {
      older.close();
    }
  }

  it('carries every row of a version-19 database with rows in every table, and adds an empty, usable worldCorridors', async () => {
    const { harness, dump } = await seededAtTwenty();
    try {
      const tablesAtNineteen = await reimportAtNineteen(harness.databaseName, dump);
      expect(tablesAtNineteen).toStrictEqual(tablesOf(SCHEMA_VERSIONS.slice(0, 19)));
      expect(tablesAtNineteen).not.toContain(TABLE.worldCorridors);

      // Upgrade: the current build opens it.
      const store = openActivityStore(harness.databaseName);
      const [corridor] = dump.get(TABLE.worldCorridors) as WorldCorridorRecord[];
      expect(corridor).toBeDefined();
      if (corridor === undefined) return;
      const before = await store.getWorldCorridor(corridor.owner, corridor.routeId);
      store.close();

      const after = await dumpEveryTable(harness.databaseName);
      for (const table of tablesAtNineteen) {
        expect(after.get(table), `${table} did not come through the upgrade`).toStrictEqual(
          dump.get(table),
        );
      }
      expect(before).toBeUndefined();
      expect(after.get(TABLE.worldCorridors)).toStrictEqual([]);

      // And usable: a corridor kept at 20 reads back on a fresh connection.
      const writer = openActivityStore(harness.databaseName);
      await writer.putWorldCorridor(corridor);
      writer.close();
      const reader = openActivityStore(harness.databaseName);
      const read = await reader.getWorldCorridor(corridor.owner, corridor.routeId);
      reader.close();
      expect(read?.routeDigest).toBe(corridor.routeDigest);
      expect(read && (await unpackWorldCorridorFeatures(read.features))).toStrictEqual(
        await unpackWorldCorridorFeatures(corridor.features),
      );
    } finally {
      await harness.destroy();
    }
  });

  it('version 20 rolls back: export → open at 19 → re-import keeps every other table, and 20 again has no corridor', async () => {
    const { harness, dump } = await seededAtTwenty();
    try {
      const corridors = dump.get(TABLE.worldCorridors) as WorldCorridorRecord[];
      expect(corridors).toHaveLength(ATHLETES.length);

      // Export, downgrade, re-import.
      const tablesAtNineteen = await reimportAtNineteen(harness.databaseName, dump);

      // Upgrade again: every other table's rows survived, and the corridors
      // are gone — a cache, which #1539 reads again on the next ride.
      const store = openActivityStore(harness.databaseName);
      const reads = await Promise.all(
        corridors.map(async (each) => store.getWorldCorridor(each.owner, each.routeId)),
      );
      const routes = await Promise.all(
        corridors.map(async (each) => store.getRoute(each.owner, each.routeId)),
      );
      store.close();
      const after = await dumpEveryTable(harness.databaseName);

      // #2891's `riddenBlocks` (version 23) is newer than 20 too, so it is
      // not at 19 either; what version 20 itself added is the corridors.
      expect(
        tablesOf(SCHEMA_VERSIONS.slice(0, 20)).filter((table) => !tablesAtNineteen.includes(table)),
      ).toStrictEqual([TABLE.worldCorridors]);
      for (const table of tablesAtNineteen) {
        expect(after.get(table), `${table} lost rows in the rollback`).toStrictEqual(
          dump.get(table),
        );
      }
      expect(after.get(TABLE.worldCorridors)).toStrictEqual([]);
      expect(reads).toStrictEqual(corridors.map(() => undefined));
      // The routes the corridors were around are all still there.
      expect(routes.map((route) => route?.id)).toStrictEqual(corridors.map((each) => each.routeId));
    } finally {
      await harness.destroy();
    }
  });
});

describe('version 20 to version 21 — #1063’s side-camera snapshots, a record migration', () => {
  /** Two version-20 kept frames, as they sat on disk before #1063. */
  const v20Frame = (id: string, owner: string, salt: number): PersistedCameraFrameV20 => ({
    id,
    athleteId: owner,
    capturedAt: 1_760_000_000 + salt,
    mediaType: 'image/jpeg',
    width: 640,
    height: 480,
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, salt, salt + 1, 0xff, 0xd9]),
  });
  const V20_FRAMES: readonly PersistedCameraFrameV20[] = [
    v20Frame('frame-1', 'athlete-a', 1),
    v20Frame('frame-2', 'athlete-b', 2),
  ];

  it('up then down returns every version-20 frame to exactly its version-20 shape', () => {
    expect(
      migrateDown(CAMERA_FRAME_SOURCE, migrateUp(CAMERA_FRAME_SOURCE, V20_FRAMES)),
    ).toStrictEqual(V20_FRAMES);
  });

  it('up makes every frame a kept one with no ride and no outline, and moves nothing else', () => {
    expect(migrateUp(CAMERA_FRAME_SOURCE, V20_FRAMES)).toStrictEqual(
      V20_FRAMES.map((row) => ({ ...row, source: 'kept', activityId: null, outline: null })),
    );
  });

  it('up leaves a frame that already says what it is as it was — a version-21 row re-imported raw', () => {
    // The one way such a row reaches this upgrade: `seedEveryTable`'s snapshot,
    // exported raw and put back into a version-19 database by §"version 20
    // rolls back". Made a kept frame, it would lose its ride for nothing.
    const snapshot: PersistedCameraFrame = {
      ...V20_FRAMES[0]!,
      source: 'snapshot',
      activityId: 'ride-1',
      outline: { aspect: 1.5, landmarks: [{ name: 'knee', x: 0.5, y: 0.6 }] },
    };
    expect(CAMERA_FRAME_SOURCE.up(snapshot)).toStrictEqual(snapshot);
  });

  it('down drops a snapshot’s ride and outline and keeps its picture — the loss its description names', () => {
    const snapshot: PersistedCameraFrame = {
      ...V20_FRAMES[0]!,
      source: 'snapshot',
      activityId: 'ride-1',
      outline: { aspect: 1.5, landmarks: [{ name: 'knee', x: 0.5, y: 0.6 }] },
    };
    expect(CAMERA_FRAME_SOURCE.down(snapshot)).toStrictEqual(V20_FRAMES[0]);
    expect(CAMERA_FRAME_SOURCE.description).toMatch(/down drops/);
  });

  it('is pure — the fixture is not mutated', () => {
    const before = structuredClone(V20_FRAMES);
    migrateDown(CAMERA_FRAME_SOURCE, migrateUp(CAMERA_FRAME_SOURCE, V20_FRAMES));
    expect(V20_FRAMES).toStrictEqual(before);
  });

  it('migrates the frames on a real version-20 database, takes a snapshot after, and rolls back exactly', async () => {
    const v20 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 20).forEach((stores, index) => {
      v20.version(index + 1).stores(stores);
    });
    await v20.table(TABLE.athletes).bulkPut([
      { id: 'athlete-a', displayName: 'A', createdAt: 1 },
      { id: 'athlete-b', displayName: 'B', createdAt: 1 },
    ]);
    await v20.table(TABLE.cameraFrames).bulkPut([...V20_FRAMES]);
    const beforeVersion = v20.backendDB().version;
    v20.close();

    const owner = athleteId('athlete-a');
    const store = openActivityStore(databaseName);
    const kept = await store.listCameraFrames(owner);
    // A snapshot is storable on a database that predates it, against a ride.
    const ride = {
      id: activityId('ride-after-21'),
      athleteId: owner,
      name: 'After twenty-one',
      startedAt: unixSeconds(1_760_000_000),
      startedAtTimeZone: 'Europe/London',
      elapsedTime: seconds(600),
      movingTime: seconds(600),
      distance: metres(5000),
      hasPosition: false,
      createdAt: unixSeconds(1_760_000_600),
      mayBeRaced: false,
    };
    await store.putActivity(ride);
    const snapshot = snapshotFor(owner, ride.id);
    await store.putCameraFrame(snapshot);
    const snapshots = await store.listRideSnapshots(owner, ride.id);
    store.close();

    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = (await raw
      .table(TABLE.cameraFrames)
      .where('id')
      .anyOf(V20_FRAMES.map((row) => row.id))
      .sortBy('id')) as PersistedCameraFrame[];
    raw.close();

    expect(beforeVersion).toBe(20 * 10);
    expect(kept.map((frame) => [frame.id, frame.source, frame.activityId])).toStrictEqual([
      ['frame-1', 'kept', null],
    ]);
    expect(snapshots.map((frame) => frame.id)).toStrictEqual([snapshot.id]);
    expect(onDisk).toStrictEqual(
      V20_FRAMES.map((row) => ({ ...row, source: 'kept', activityId: null, outline: null })),
    );
    // The rollback, executed against what the real upgrade wrote.
    expect(migrateDown(CAMERA_FRAME_SOURCE, onDisk)).toStrictEqual(V20_FRAMES);
  });
});

describe('version 21 to version 22 — #2710’s races with AI bots, a record migration', () => {
  const LAP_RACE = {
    version: 1,
    seed: 77,
    log: [
      {
        askedAtMs: 4_000,
        arrivedAtMs: 6_500,
        outcome: 'decision',
        moves: [{ bot: 0, move: 'attack' }],
      },
      { askedAtMs: 8_000, arrivedAtMs: 8_100, outcome: 'refused', reason: 'tactics_busy' },
    ],
    rider: { effortDistances: [0.4, 0.8], wattsPerKilogram: [3, null], lanes: [1, 1], uses: [] },
  } as const;
  /** Two rides as version 21 wrote them: one with facts, one with none. */
  const V21_RIDES: readonly PersistedActivity[] = [
    {
      id: 'ride-1',
      athleteId: 'athlete-a',
      name: 'Raced at twenty-one',
      startedAt: 1_760_000_000,
      startedAtTimeZone: 'Europe/London',
      elapsedTime: 600,
      movingTime: 590,
      distance: 5000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_760_000_600,
      mayBeRaced: false,
      rideFacts: { ghostRaced: true },
    },
    {
      id: 'ride-2',
      athleteId: 'athlete-a',
      name: 'No facts',
      startedAt: 1_760_100_000,
      startedAtTimeZone: 'UTC',
      elapsedTime: 1200,
      movingTime: 1200,
      distance: 10_000,
      visibility: 'private',
      hasPosition: false,
      createdAt: 1_760_101_200,
      mayBeRaced: false,
    },
  ];

  it('up then down returns every version-21 ride to exactly its version-21 shape', () => {
    expect(migrateDown(ACTIVITY_LAP_RACES, migrateUp(ACTIVITY_LAP_RACES, V21_RIDES))).toStrictEqual(
      V21_RIDES,
    );
    expect(migrateUp(ACTIVITY_LAP_RACES, V21_RIDES)).toStrictEqual(V21_RIDES);
  });

  it('down drops a race’s record and nothing else of the ride — the loss its description names', () => {
    const raced: PersistedActivity = {
      ...V21_RIDES[0]!,
      rideFacts: { ghostRaced: true, lapRaces: [LAP_RACE] },
    };
    expect(ACTIVITY_LAP_RACES.down(raced)).toStrictEqual(V21_RIDES[0]);
    expect(ACTIVITY_LAP_RACES.up(raced)).toStrictEqual(raced);
    expect(ACTIVITY_LAP_RACES.description).toMatch(/down drops/);
  });

  it('is pure — the fixture is not mutated', () => {
    const raced = { ...V21_RIDES[0]!, rideFacts: { lapRaces: [LAP_RACE] } };
    const before = structuredClone(raced);
    ACTIVITY_LAP_RACES.down(raced);
    expect(raced).toStrictEqual(before);
  });

  it('opens a real version-21 database, keeps a race’s record with a ride saved after, and rolls back exactly', async () => {
    const v21 = new Dexie(databaseName);
    SCHEMA_VERSIONS.slice(0, 21).forEach((stores, index) => {
      v21.version(index + 1).stores(stores);
    });
    await v21.table(TABLE.athletes).bulkPut([{ id: 'athlete-a', displayName: 'A', createdAt: 1 }]);
    await v21.table(TABLE.activities).bulkPut([...V21_RIDES]);
    const beforeVersion = v21.backendDB().version;
    v21.close();

    const store = openActivityStore(databaseName);
    const owner = athleteId('athlete-a');
    const old = await store.getActivity(owner, activityId('ride-1'));
    const updated = await store.setActivityRideFacts(owner, activityId('ride-1'), {
      ghostRaced: true,
      lapRaces: [LAP_RACE],
    });
    const read = await store.getActivity(owner, activityId('ride-1'));
    store.close();

    const raw = new Dexie(databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    const onDisk = (await raw
      .table(TABLE.activities)
      .orderBy('id')
      .toArray()) as PersistedActivity[];
    raw.close();

    expect(beforeVersion).toBe(21 * 10);
    expect(old?.rideFacts).toStrictEqual({ ghostRaced: true });
    expect(updated).toBe(true);
    expect(read?.rideFacts?.lapRaces).toStrictEqual([LAP_RACE]);
    expect(migrateDown(ACTIVITY_LAP_RACES, onDisk)).toStrictEqual(V21_RIDES);
  });
});

describe('version 22 to version 23 — #2891’s ridden blocks', () => {
  /**
   * Additive: a new store, `riddenBlocks`, and nothing else changes. The
   * rollback is version 20's ("version 20 rolls back" above), run against a
   * database with rows in **every** table: export every table but the ridden
   * blocks — a cache the account export never carries (ADR 0090 D-6.4) —
   * open at 22, re-import, and upgrade again. The corridors are the table
   * that matters most here, since the two caches sit side by side: they must
   * read back through the store's own `getWorldCorridor`, features and all.
   */

  function tablesOf(versions: readonly Readonly<Record<string, string>>[]): string[] {
    return [...new Set(versions.flatMap((stores) => Object.keys(stores)))].sort();
  }

  async function dumpEveryTable(name: string): Promise<Map<string, unknown[]>> {
    const raw = new Dexie(name);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    try {
      const dump = new Map<string, unknown[]>();
      for (const table of tablesOf(SCHEMA_VERSIONS)) {
        dump.set(table, await raw.table(table).toArray());
      }
      return dump;
    } finally {
      raw.close();
    }
  }

  async function seededAtTwentyThree(): Promise<{
    harness: StoreHarness;
    dump: Map<string, unknown[]>;
  }> {
    const harness = createStoreHarness();
    await seedAthletes(harness);
    for (const athlete of ATHLETES) {
      await seedEveryTable(harness, athlete);
    }
    await harness.discard();
    const dump = await dumpEveryTable(harness.databaseName);
    const empty = [...dump].filter(([, rows]) => rows.length === 0).map(([table]) => table);
    expect(empty, 'seedEveryTable left this table empty, so nothing here checks it').toStrictEqual(
      [],
    );
    return { harness, dump };
  }

  async function reimportAtTwentyTwo(
    name: string,
    dump: Map<string, unknown[]>,
  ): Promise<string[]> {
    await deleteActivityStore(name);
    const older = await openOlderSchema(name, 22);
    try {
      expect(older.version).toBe(22);
      for (const table of older.tables) {
        for (const row of dump.get(table) ?? []) {
          await older.put(table, row);
        }
      }
      return [...older.tables].sort();
    } finally {
      older.close();
    }
  }

  it('version 23 rolls back: export → open at 22 → re-import keeps every other table, and the corridors still read back', async () => {
    const { harness, dump } = await seededAtTwentyThree();
    try {
      const blocks = dump.get(TABLE.riddenBlocks) as RiddenBlockRecord[];
      const corridors = dump.get(TABLE.worldCorridors) as WorldCorridorRecord[];
      expect(blocks).toHaveLength(ATHLETES.length);
      // Every block kept at 23 carries its streets: the field the rollback drops with it.
      for (const each of blocks) expect(each.streets).toBeInstanceOf(Blob);
      expect(corridors).toHaveLength(ATHLETES.length);

      const tablesAtTwentyTwo = await reimportAtTwentyTwo(harness.databaseName, dump);
      expect(tablesAtTwentyTwo).toStrictEqual(tablesOf(SCHEMA_VERSIONS.slice(0, 22)));
      expect(
        tablesOf(SCHEMA_VERSIONS.slice(0, 23)).filter(
          (table) => !tablesAtTwentyTwo.includes(table),
        ),
      ).toStrictEqual([TABLE.riddenBlocks]);

      // Upgrade again, on a fresh connection.
      const store = openActivityStore(harness.databaseName);
      const corridorReads = await Promise.all(
        corridors.map(async (each) => store.getWorldCorridor(each.owner, each.routeId)),
      );
      const blockReads = await Promise.all(
        blocks.map(async (each) => store.getRiddenBlock(each.owner, each.block)),
      );
      store.close();
      const after = await dumpEveryTable(harness.databaseName);

      for (const table of tablesAtTwentyTwo) {
        expect(after.get(table), `${table} lost rows in the rollback`).toStrictEqual(
          dump.get(table),
        );
      }
      // The corridors read back through the store, features and all.
      expect(corridorReads.map((read) => read?.routeDigest)).toStrictEqual(
        corridors.map((each) => each.routeDigest),
      );
      for (const [index, read] of corridorReads.entries()) {
        const kept = corridors[index] as WorldCorridorRecord;
        expect(read && (await unpackWorldCorridorFeatures(read.features))).toStrictEqual(
          await unpackWorldCorridorFeatures(kept.features),
        );
      }
      // And the ridden blocks are gone: a cache, read again on the next ride.
      expect(after.get(TABLE.riddenBlocks)).toStrictEqual([]);
      expect(blockReads).toStrictEqual(blocks.map(() => undefined));

      // Usable at 23 again: a block kept now reads back on a fresh connection,
      // its streets as well as its features.
      const [mine] = blocks;
      if (mine === undefined) return;
      const again = await riddenBlockFor(mine.owner);
      const writer = openActivityStore(harness.databaseName);
      await writer.putRiddenBlock(again);
      writer.close();
      const reader = openActivityStore(harness.databaseName);
      const read = await reader.getRiddenBlock(mine.owner, mine.block);
      reader.close();
      expect(read?.owner).toBe(mine.owner);
      expect(await read?.streets.text()).toBe(await again.streets.text());
      expect(read && (await unpackWorldCorridorFeatures(read.features))).toStrictEqual(
        await unpackWorldCorridorFeatures(again.features),
      );
    } finally {
      await harness.destroy();
    }
  });
});

describe('version 23 to version 24 — #4449’s trim keys', () => {
  /**
   * Additive: a new store, `trimKeys`, and nothing else changes. The rollback
   * is version 23's, run against a database with rows in every table: export
   * every table but the trim keys, open at 23, re-import, and upgrade again.
   * ⚠️ The key cannot come back — it is a non-extractable `CryptoKey`, and a
   * database at 23 has nowhere to put one — so the loss the rollback names is
   * the key: the next `ensureTrimKey` makes a new one, and a copy shared after
   * that has new edges (`schema.ts` §`SCHEMA_VERSION`).
   */
  const tablesOf = (versions: readonly Readonly<Record<string, string>>[]): string[] =>
    [...new Set(versions.flatMap((stores) => Object.keys(stores)))].sort();

  async function dumpEveryTable(name: string): Promise<Map<string, unknown[]>> {
    const raw = new Dexie(name);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      raw.version(index + 1).stores(stores);
    });
    try {
      const dump = new Map<string, unknown[]>();
      for (const table of tablesOf(SCHEMA_VERSIONS)) {
        dump.set(table, await raw.table(table).toArray());
      }
      return dump;
    } finally {
      raw.close();
    }
  }

  const signs = async (key: CryptoKey): Promise<string> =>
    toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('x'))));

  it('version 24 rolls back: export → open at 23 → re-import keeps every other table, and a new key is made after', async () => {
    const harness = createStoreHarness();
    try {
      await seedAthletes(harness);
      for (const athlete of ATHLETES) await seedEveryTable(harness, athlete);
      await harness.discard();
      const dump = await dumpEveryTable(harness.databaseName);
      expect(dump.get(TABLE.trimKeys)).toHaveLength(ATHLETES.length);

      await deleteActivityStore(harness.databaseName);
      const older = await openOlderSchema(harness.databaseName, 23);
      let tablesAtTwentyThree: string[];
      try {
        expect(older.version).toBe(23);
        for (const table of older.tables) {
          for (const row of dump.get(table) ?? []) await older.put(table, row);
        }
        tablesAtTwentyThree = [...older.tables].sort();
      } finally {
        older.close();
      }
      expect(tablesAtTwentyThree).toStrictEqual(tablesOf(SCHEMA_VERSIONS.slice(0, 23)));
      expect(
        tablesOf(SCHEMA_VERSIONS).filter((table) => !tablesAtTwentyThree.includes(table)),
      ).toStrictEqual([TABLE.trimKeys]);

      // Upgrade again, on a fresh connection: no key, and every other row as it was.
      const [owner] = ATHLETES;
      if (owner === undefined) throw new Error('no athlete');
      const store = openActivityStore(harness.databaseName);
      const before = await store.getTrimKey(owner);
      store.close();
      const after = await dumpEveryTable(harness.databaseName);
      for (const table of tablesAtTwentyThree) {
        expect(after.get(table), `${table} lost rows in the rollback`).toStrictEqual(
          dump.get(table),
        );
      }
      expect(before).toBeUndefined();
      expect(after.get(TABLE.trimKeys)).toStrictEqual([]);

      // Usable at 24 again: a key made now is the one a fresh connection reads.
      const writer = openActivityStore(harness.databaseName);
      const made = await ensureTrimKey(writer, owner);
      writer.close();
      const reader = openActivityStore(harness.databaseName);
      const read = await reader.getTrimKey(owner);
      reader.close();
      expect(read && (await signs(read.key))).toBe(await signs(made));
    } finally {
      await harness.destroy();
    }
  });
});
