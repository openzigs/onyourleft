// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's round-trip persistence harness (#769) — the server-side twin
 * of `@onyourleft/store/testing` (#28).
 *
 * > **write through the port → close every connection → open a fresh one →
 * > read through the port → compare.**
 *
 * `read()` closes every store this harness has opened before it opens
 * another, so no read can be served by the connection that wrote: the
 * "wrong harness" cause of `docs/agents/quality-gate.md` §5's defect shape is not expressible
 * here. The database is a FILE in a fresh temporary directory, because an
 * in-memory database cannot be reopened and a reopen is the whole point.
 *
 * The assertions throw {@link RoundTripFailure} rather than calling `expect`,
 * so one assertion body runs green against the real store and red against the
 * deliberately broken stores in `fakes.ts`. That pair is the only evidence a
 * harness can fail.
 *
 * Test support, never shipped: nothing but a test imports it.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql, type Kysely } from 'kysely';
import { supersedesHealthDataConsent } from '../../auth/health-data-consent.ts';
import { migrateToLatest } from '../migrate.ts';
import { MIGRATIONS, type InstanceMigration } from '../migrations/index.ts';
import { openKysely, openSqlStore } from '../open-sql-store.ts';
import type {
  ActivityRecord,
  Athlete,
  DeviceKeyWrite,
  HostedConsent,
  Registration,
  Result,
  Room,
  Session,
  SqlStore,
  SyncItemWrite,
  HistoryIndexWrite,
  ModerationLogEntry,
  PublishedSegment,
} from '../sql-store.ts';
import { createSqlStore } from '../sql-store.ts';

/**
 * Write `consent` on the database at `path` exactly as given, `shared` and all
 * (#4250): a row a raced write or an earlier build left behind, which
 * `SqlStore.putHostedConsent` never writes on request, because it decides
 * `shared` itself. For tests of what the instance does with such a row.
 */
export async function writeHostedConsentRow(path: string, consent: HostedConsent): Promise<void> {
  const db = openKysely(path);
  try {
    const row = {
      origin: consent.origin,
      recorded_at: consent.recordedAt,
      shared: consent.shared === true ? 1 : 0,
    };
    await db
      .insertInto('athlete_hosted_consent')
      .values({ athlete_id: consent.athleteId, ...row })
      .onConflict((conflict) => conflict.column('athlete_id').doUpdateSet(row))
      .execute();
  } finally {
    await db.destroy();
  }
}

/** Opens a store over a database file. The real one is {@link openSqlStore}. */
export type StoreFactory = (path: string) => Promise<SqlStore>;

/**
 * {@link openSqlStore}, on a connection whose commits are not synced to the
 * disk (`synchronous = off`, #4485): every commit and every read the same, so
 * only a power cut could tell the two apart. For a test of hundreds of
 * writes, each its own transaction, where a loaded runner spent seconds on the
 * syncs alone — never for a test of what survives a crash.
 */
export const openUnsyncedSqlStore: StoreFactory = async (path) => {
  const db = openKysely(path);
  try {
    await sql`pragma synchronous = off`.execute(db);
    await migrateToLatest(db as Kysely<unknown>);
  } catch (error) {
    await db.destroy();
    throw error;
  }
  return createSqlStore(db);
};

export interface StoreHarness {
  /** The database file. */
  readonly path: string;
  /** How many stores this harness has opened, so a test can hold it to its word. */
  readonly connectionsOpened: number;
  write<T>(operation: (store: SqlStore) => Promise<T>): Promise<T>;
  /** Closes every open store, then reads through a new one. */
  read<T>(operation: (store: SqlStore) => Promise<T>): Promise<T>;
  roundTrip<T>(
    write: (store: SqlStore) => Promise<unknown>,
    read: (store: SqlStore) => Promise<T>,
  ): Promise<T>;
  /** Close everything and delete the directory. */
  destroy(): Promise<void>;
}

export async function createStoreHarness(
  factory: StoreFactory = openSqlStore,
): Promise<StoreHarness> {
  const directory = await mkdtemp(join(tmpdir(), 'oyl-instance-store-'));
  const path = join(directory, 'instance.sqlite');
  const open = new Set<SqlStore>();
  let opened = 0;

  async function closeAll(): Promise<void> {
    for (const store of [...open]) {
      open.delete(store);
      await store.close();
    }
  }

  async function fresh(): Promise<SqlStore> {
    await closeAll();
    const store = await factory(path);
    opened += 1;
    open.add(store);
    return store;
  }

  const harness: StoreHarness = {
    path,
    get connectionsOpened() {
      return opened;
    },
    write: async (operation) => {
      const store = await fresh();
      try {
        return await operation(store);
      } finally {
        await closeAll();
      }
    },
    read: async (operation) => {
      const store = await fresh();
      try {
        return await operation(store);
      } finally {
        await closeAll();
      }
    },
    roundTrip: async (write, read) => {
      await harness.write(write);
      return harness.read(read);
    },
    destroy: async () => {
      await closeAll();
      await rm(directory, { recursive: true, force: true });
    },
  };
  return harness;
}

/** A round trip that did not come back as it went in. */
export class RoundTripFailure extends Error {
  override readonly name = 'RoundTripFailure';
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

/** Write a signed activity record, read it back on a fresh connection, compare every field. */
export async function assertActivityRecordRoundTrip(
  harness: StoreHarness,
  record: ActivityRecord,
): Promise<void> {
  const outcome = await harness.write((store) => store.putActivityRecord(record));
  if (outcome !== 'stored') {
    throw new RoundTripFailure(`A new record was reported as ${outcome}.`);
  }
  const read = await harness.read((store) =>
    store.getActivityRecord(record.athleteId, record.contentSha256),
  );
  if (read === undefined) throw new RoundTripFailure('The record did not come back.');
  if (
    read.athleteId !== record.athleteId ||
    read.contentSha256 !== record.contentSha256 ||
    read.receivedAt !== record.receivedAt ||
    !sameBytes(read.signedRecord, record.signedRecord)
  ) {
    throw new RoundTripFailure('The record came back different.');
  }
  const listed = await harness.read((store) => store.listActivityRecords(record.athleteId));
  if (!listed.some((each) => each.contentSha256 === record.contentSha256)) {
    throw new RoundTripFailure('The record is not in its athlete’s list.');
  }
}

/** Write an athlete, read them back on a fresh connection, compare. */
export async function assertAthleteRoundTrip(
  harness: StoreHarness,
  athlete: Athlete,
): Promise<void> {
  const read = await harness.roundTrip(
    (store) => store.putAthlete(athlete),
    (store) => store.getAthlete(athlete.id),
  );
  const written =
    read === undefined
      ? undefined
      : {
          id: read.id,
          displayName: read.displayName,
          createdAt: read.createdAt,
          registrationState: read.registrationState,
        };
  if (JSON.stringify(written) !== JSON.stringify(athlete)) {
    throw new RoundTripFailure('The athlete came back different.');
  }
}

// --- Fixtures: three athletes, always -----------------------------------------
//
// Two athletes cannot tell "scoped correctly" from "returns everything the
// caller is not"; the third is what separates a filter from an exclusion
// (`docs/agents/quality-gate.md` §5).

export const ATHLETE_A = 'athlete-a';
export const ATHLETE_B = 'athlete-b';
export const ATHLETE_C = 'athlete-c';
export const ATHLETES = [ATHLETE_A, ATHLETE_B, ATHLETE_C] as const;

/** The event {@link seedWorld} removes this athlete from (#5131). */
export const eventOf = (athleteId: string): string => hexOf(`event-${athleteId}`).slice(0, 32);

/** The one room all three rode in, so a room's results hold every athlete. */
export const SHARED_ROOM: Room = {
  id: 'room-shared',
  kind: 'race',
  visibility: 'private',
  routeSha256: 'f'.repeat(64),
  physicsVersion: 1,
};

/**
 * A room one athlete made and the other two joined by its code (#784,
 * migration 0013): a `room_member` row for each of the three.
 */
export const SHARED_PRIVATE_ROOM: Room = {
  id: 'room-private',
  kind: 'group',
  visibility: 'private',
  routeSha256: 'e'.repeat(64),
  physicsVersion: 1,
};

const hexOf = (seed: string): string =>
  [...seed]
    .map((character) => character.charCodeAt(0).toString(16).padStart(2, '0'))
    .join('')
    .padEnd(64, '0')
    .slice(0, 64);

export function athleteFixture(id: string): Athlete {
  return { id, displayName: `Rider ${id}`, createdAt: 1_790_000_000, registrationState: 'active' };
}

export function deviceKeyFixture(athleteId: string): DeviceKeyWrite {
  return { publicKey: `key-of-${athleteId}`, athleteId, addedAt: 1_790_000_100, revokedAt: null };
}

export function sessionFixture(athleteId: string): Session {
  return {
    tokenSha256: hexOf(`session-${athleteId}`),
    athleteId,
    deviceKey: `key-of-${athleteId}`,
    expiresAt: 1_790_086_400,
    revokedAt: null,
  };
}

export function activityRecordFixture(athleteId: string, seed = 'ride'): ActivityRecord {
  return {
    athleteId,
    contentSha256: hexOf(`${seed}-${athleteId}`),
    signedRecord: new TextEncoder().encode(`signed ${seed} of ${athleteId}`),
    receivedAt: 1_790_000_200,
  };
}

export function resultFixture(athleteId: string, roomId = SHARED_ROOM.id): Result {
  return {
    roomId,
    athleteId,
    finishMs: 3_600_000,
    flags: 0,
    place: null,
    wattsPerKilogram: 3.5,
    flaggedDurationsSeconds: [],
  };
}

/**
 * A segment `athleteId` published (#68): an id that is 32 hex digits, as the
 * instance's are, and a definition that says whose it is.
 */
export function publishedSegmentFixture(athleteId: string): Omit<PublishedSegment, 'athleteId'> {
  return {
    // The athlete first: the first 32 digits are the first 16 characters.
    id: hexOf(`${athleteId}-seg`).slice(0, 32),
    name: `Segment of ${athleteId}`,
    sport: 'ride',
    distanceMetres: 555,
    definition: JSON.stringify({ of: athleteId }),
    createdAt: 1_790_000_150,
  };
}

/** A rename limit the fixtures never reach. */
export const FIXTURE_RENAME_LIMIT = { count: 100, windowSeconds: 86_400 } as const;

/**
 * A file all three athletes sent — two riders can upload identical bytes
 * (#776) — so a read keyed by content alone would find somebody else's record.
 */
export const SHARED_CONTENT_SHA256 = hexOf('the-same-file-for-everyone');

/**
 * One item of every kind #776's addition names but an activity — a write-up,
 * a side-camera report with its pose summary, a goal, a note and a reference
 * document — for `athleteId`. The bodies say whose they are, so a read that
 * crossed athletes would be visible in the bytes as well as in `athleteId`.
 */
export function syncItemFixtures(athleteId: string): readonly SyncItemWrite[] {
  const kinds = [
    'write-up',
    'ride-summary',
    'side-camera-report',
    'goal',
    'note',
    'document',
    // #1100: a saved workout, so the scoped reads and the erasure cover it.
    'workout',
    // #1237: the typed workout goals, for the same reason.
    'workout-goal',
    // #1315: a ride's re-plan record, for the same reason.
    'replan-record',
  ] as const;
  return kinds.map((kind) => ({
    athleteId,
    kind,
    key: `${kind}-of-${athleteId}`,
    body: new TextEncoder().encode(JSON.stringify({ kind, of: athleteId })),
    digest: hexOf(`${kind}-${athleteId}`),
    now: 1_790_000_400,
  }));
}

/** The model, convention and dimension the fixture history index is built with (#835). */
export const HISTORY_FIXTURE_MODEL = 'fixture-embedding';
export const HISTORY_FIXTURE_CONVENTION = 'fixture-prefixes';
export const HISTORY_FIXTURE_DIMENSION = 3;

/** An athlete's history index over their write-up fixture: two passages (#835). */
export function historyIndexFixture(athleteId: string): HistoryIndexWrite {
  const item = syncItemFixtures(athleteId).find((each) => each.kind === 'write-up');
  if (item === undefined) throw new Error('the fixtures carry a write-up');
  return {
    athleteId,
    kind: item.kind,
    key: item.key,
    digest: item.digest,
    model: HISTORY_FIXTURE_MODEL,
    convention: HISTORY_FIXTURE_CONVENTION,
    dimension: HISTORY_FIXTURE_DIMENSION,
    outcome: 'indexed',
    passages: [
      { ordinal: 0, text: `First passage of ${athleteId}`, vector: new Float32Array([1, 0, 0]) },
      { ordinal: 1, text: `Second passage of ${athleteId}`, vector: new Float32Array([0, 1, 0]) },
    ],
    now: 1_790_000_410,
  };
}

/** The id of a fixture athlete's analysis job (#1095). */
export function analysisJobIdFixture(athleteId: string): string {
  return `analysis-job-of-${athleteId}`;
}

/** A job for `athleteId` that ran and ended `succeeded`, with a progress event and its result. */
export async function seedAnalysisJob(store: SqlStore, athleteId: string): Promise<void> {
  const id = analysisJobIdFixture(athleteId);
  await store.createAnalysisJob({
    id,
    athleteId,
    source: 'instance-local',
    templateVersion: '1',
    inputJson: '{}',
    createdAt: 1_790_000_800_000,
  });
  const claimed = await store.claimAnalysisJob();
  if (claimed?.id !== id) throw new Error('another job was queued before this fixture’s');
  await store.appendAnalysisEvent(athleteId, id, 'progress', '{"step":1}', 1_790_000_801_000);
  // #1741: and one request it sent, as a hosted job's would be recorded.
  await store.appendAnalysisSent(
    athleteId,
    id,
    `{"system":"","messages":[{"role":"user","text":"Ride of ${athleteId}"}],"tools":[]}`,
    1_790_000_801_500,
  );
  await store.endAnalysisJob(athleteId, id, {
    status: 'succeeded',
    failure: null,
    candidate: `Write-up of ${athleteId}`,
    data: '{"status":"succeeded"}',
    at: 1_790_000_802_000,
  });
}

/** Every athlete-scoped row the schema has, for all three athletes. */
export async function seedWorld(store: SqlStore): Promise<void> {
  await store.putRoom(SHARED_ROOM);
  for (const athlete of ATHLETES) {
    // Signed up before migration 0059 kept the consent's version (#3982), so
    // agreeing to the first wording below really supersedes it.
    await store.registerAthlete({
      ...registrationFixture(athlete),
      healthDataConsentVersion: undefined,
    });
    // Bound only by following the mailed link (#865).
    await store.confirmRecoveryEmail(
      athlete,
      confirmationTokenFixture(athlete),
      1_790_000_050,
      deviceKeyFixture(athlete).publicKey,
      2,
    );
    await store.putSession(sessionFixture(athlete));
    // Migration 0066's (#3982): the unversioned sign-up consent, superseded by
    // agreeing to the first wording, as the identity's own rule decides.
    await store.agreeToHealthData(athlete, '2026-12-08', 1_790_000_055, (stored) =>
      supersedesHealthDataConsent('2026-12-08', stored),
    );
    await store.putActivityRecord(activityRecordFixture(athlete));
    await store.putActivityRecord(activityRecordFixture(athlete, 'second-ride'));
    // Migration 0009's manifest (#37, #776): an ingested ride, and every other kind.
    const synced = activityRecordFixture(athlete, 'synced-ride');
    await store.ingestActivity({
      athleteId: athlete,
      contentSha256: synced.contentSha256,
      signedRecord: synced.signedRecord,
      recordSha256: hexOf(`record-${athlete}`),
      now: synced.receivedAt,
    });
    await store.ingestActivity({
      athleteId: athlete,
      contentSha256: SHARED_CONTENT_SHA256,
      signedRecord: new TextEncoder().encode(`${athlete}'s record of the shared file`),
      recordSha256: hexOf(`shared-record-${athlete}`),
      now: 1_790_000_250,
    });
    for (const item of syncItemFixtures(athlete)) await store.putSyncItem(item);
    // Migration 0010's history index (#835), cut from the write-up above.
    await store.putHistoryIndex(historyIndexFixture(athlete));
    await store.putResult(resultFixture(athlete));
    // Migration 0004's athlete-scoped tables (#772, #773, #774), one row each.
    await store.putLinkCode(
      {
        codeSha256: hexOf(`link-${athlete}`),
        athleteId: athlete,
        mintedByKey: deviceKeyFixture(athlete).publicKey,
        expiresAt: 1_790_000_600,
      },
      1_790_000_350,
    );
    // Migration 0055's billing token (#3509), spent, and the billing
    // session it opened: one row each.
    await store.putBillingToken({
      tokenSha256: hexOf(`billing-${athlete}`),
      athleteId: athlete,
      address: `${athlete}@example.org`,
      expiresAt: 1_790_000_900,
    });
    // Spent once its address is established (confirmed above, no hold here).
    await store.redeemBillingToken(hexOf(`billing-${athlete}`), 1_790_000_355, 1_790_000_355, {
      tokenSha256: hexOf(`billing-session-${athlete}`),
      expiresAt: 1_790_002_155,
    });
    // Migration 0018's (#1193): the confirmation and the code above each
    // logged an entry, and the athlete's key has acknowledged the first.
    await store.acknowledgeAccountChanges(
      athlete,
      deviceKeyFixture(athlete).publicKey,
      (await store.listAccountChanges(athlete))[0]?.id ?? 0,
      1_790_000_360,
    );
    await store.renameAthlete(athlete, `Renamed ${athlete}`, 1_790_000_300, FIXTURE_RENAME_LIMIT);
    await store.putEmailRecoveryToken({
      tokenSha256: hexOf(`email-${athlete}`),
      athleteId: athlete,
      expiresAt: 1_790_000_900,
      address: `${athlete}@example.org`,
    });
    // Migration 0053's (#3743): a notice of recovery the budget refused.
    await store.oweRecoveryNotice({
      athleteId: athlete,
      address: `${athlete}@example.org`,
      changes: ['key_added'],
      at: 1_790_000_380,
    });
    // Migration 0007's (#83): each blocks both others, and reports the one after
    // them. Both, so erasing one athlete — which also removes the blocks OF
    // them — still leaves every other athlete a block of their own.
    const next = ATHLETES[(ATHLETES.indexOf(athlete) + 1) % ATHLETES.length] as string;
    for (const other of ATHLETES) {
      if (other !== athlete) await store.putBlock(athlete, other, 1_790_000_400);
    }
    // Migration 0008's (#775): an invitation each.
    await store.mintInviteCode(
      { codeSha256: hexOf(`invite-${athlete}`), athleteId: athlete, expiresAt: 1_790_600_000 },
      { reason: 'Seeded', at: 1_790_000_450 },
    );
    await store.putReport({
      athleteId: athlete,
      targetAthleteId: next,
      reason: `Report by ${athlete}`,
      createdAt: 1_790_000_500,
    });
    // Migration 0031's (#789): each removed from a room by the athlete after them.
    await store.moderate({
      action: 'remove_from_room',
      actorAthleteId: next,
      targetAthleteId: athlete,
      reportId: null,
      reason: 'Seeded',
      at: 1_790_000_550,
      roomId: `room-of-${athlete}`,
    });
    // #5131: and each from an event of their own, in its room.
    await store.putEvent({
      id: eventOf(athlete),
      name: 'Seeded',
      kind: 'ride',
      state: 'planned',
      startsAt: 1_790_000_560,
      endsAt: 1_790_004_160,
      laps: null,
      minutes: 60,
      course: 'circuit:seeded',
      routeSha256: hexOf('seeded-course'),
      loop: true,
      lengthMetres: 450,
      climbMetres: 0,
      grades: [[0, 0]],
      seats: 20,
      drafting: true,
      createdAt: 1_790_000_540,
    });
    const eventRoom = await store.openEventRoom({
      eventId: eventOf(athlete),
      roomId: `event-room-of-${athlete}`,
      physicsVersion: 1,
      ridingPosition: 'hoods',
      codeSha256: hexOf(`event-code-${athlete}`),
      at: 1_790_000_550,
      startsBy: 1_790_000_560,
    });
    await store.moderate({
      action: 'remove_from_room',
      actorAthleteId: next,
      targetAthleteId: athlete,
      reportId: null,
      reason: 'Seeded',
      at: 1_790_000_555,
      roomId: eventRoom ?? null,
    });
    // Over, so that it is in no list of open rooms.
    await store.closePrivateRoom(eventRoom ?? '', 1_790_000_556);
    // Migration 0020's (#1095): a job that ran, with a progress event and its result.
    await seedAnalysisJob(store, athlete);
    // Migration 0021's (#1199): the rider's own hosted key, and their consent naming its origin.
    await store.putAthleteHostedKey(athlete, {
      url: `https://models-of-${athlete}.example/v1`,
      model: `model-of-${athlete}`,
      iv: new Uint8Array(12),
      ciphertext: new TextEncoder().encode(`sealed-of-${athlete}`),
      setAt: 1_790_000_550,
    });
    await store.putHostedConsent(
      {
        athleteId: athlete,
        origin: `https://models-of-${athlete}.example`,
        recordedAt: 1_790_000_560,
      },
      false,
    );
    // Migration 0046's (#2709): a consent to model-chosen bot tactics each.
    await store.putTacticsConsent({
      athleteId: athlete,
      modelAddress: `http://ollama-of-${athlete}:11434/v1`,
      recordedAt: 1_790_000_565,
    });
    // Migration 0060's (#3513): a free write-up and a month's write-up each, both still reserved.
    for (const counter of ['free-write-ups', 'write-ups'] as const) {
      await store.reserveHostedAi({
        jobId: `hosted-ai-${counter}-of-${athlete}`,
        athleteId: athlete,
        month: '2026-12',
        counter,
        limit: 30,
        amount: 100,
        budget: 1_000_000,
        at: 1_790_000_566_000,
      });
    }
    // Migration 0044's (#2641): an admin session each, opened with a code.
    await store.mintAdminCode({
      codeSha256: hexOf(`admin-code-${athlete}`),
      mintedAt: 1_790_000_570,
      expiresAt: 1_790_001_170,
      mintedBy: 'cli',
    });
    await store.openAdminSessionWithCode({
      codeSha256: hexOf(`admin-code-${athlete}`),
      source: 'admin_tunnel',
      idleSeconds: 900,
      session: {
        tokenSha256: hexOf(`admin-session-${athlete}`),
        athleteId: athlete,
        ownerKey: deviceKeyFixture(athlete).publicKey,
        listener: 'tunnel',
        strength: 'code',
        csrfSha256: hexOf(`admin-csrf-${athlete}`),
        createdAt: 1_790_000_580,
        lastSeenAt: 1_790_000_580,
        expiresAt: 1_790_007_780,
        passkeyAnsweredAt: null,
      },
    });
  }
  // Migration 0038's (#68): each published a segment, and each shared an
  // effort from their synced ride on every one of the three — so erasing one
  // athlete takes the efforts the other two shared on their segment.
  for (const athlete of ATHLETES) {
    await store.publishSegment(athlete, publishedSegmentFixture(athlete));
  }
  for (const athlete of ATHLETES) {
    const ride = activityRecordFixture(athlete, 'synced-ride').contentSha256;
    for (const owner of ATHLETES) {
      await store.replaceSegmentEfforts(
        athlete,
        publishedSegmentFixture(owner).id,
        ride,
        [
          {
            id: `effort-of-${athlete}-on-${owner}`,
            startedAt: 1_790_000_100,
            elapsedSeconds: 300,
            visibility: 'public',
            excludedReason: null,
          },
          // Migration 0039's (#69): one the instance's rule excluded, which
          // the integrity log records with this athlete as its subject.
          ...(owner === athlete
            ? [
                {
                  id: `excluded-of-${athlete}`,
                  startedAt: 1_790_000_120,
                  elapsedSeconds: 1,
                  visibility: 'public' as const,
                  excludedReason: 'Seeded: impossible',
                },
              ]
            : []),
        ],
        1_790_000_160,
      );
    }
  }
  // And each flagged their own segment hazardous: a flag of their own, and a
  // log entry with them as its actor.
  for (const athlete of ATHLETES) {
    await store.flagSegment({
      athleteId: athlete,
      segmentId: publishedSegmentFixture(athlete).id,
      effortId: null,
      reason: 'traffic',
      at: 1_790_000_170,
      limit: 10,
      windowSeconds: 86_400,
    });
  }
  // Migration 0013's (#784): ATHLETE_A made a room, and the other two joined it.
  await store.createPrivateRoom({
    room: SHARED_PRIVATE_ROOM,
    course: {
      roomId: SHARED_PRIVATE_ROOM.id,
      lengthMetres: 1_000,
      grades: [[0, 0]],
      ridingPosition: 'hoods',
      capacity: null,
      countdownMs: 0,
      rejoinWindowMs: null,
      raceStartedAt: null,
    },
    codeSha256: hexOf('code-of-the-private-room'),
    routeLoop: false,
    creatorAthleteId: ATHLETE_A,
    createdAt: 1_790_000_600,
  });
  for (const athlete of ATHLETES) {
    await store.addRoomMember(SHARED_PRIVATE_ROOM.id, athlete, 1_790_000_700);
  }
}

/**
 * Migration 0027's rows (#910): a statement of reasons about each athlete,
 * for a display name the athlete after them hid. Not in {@link seedWorld},
 * whose log and names every other test counts on; the scoping test adds them.
 */
export async function seedStatements(store: SqlStore): Promise<void> {
  for (const athlete of ATHLETES) {
    const next = ATHLETES[(ATHLETES.indexOf(athlete) + 1) % ATHLETES.length] as string;
    await store.moderate({
      action: 'hide_display_name',
      actorAthleteId: next,
      targetAthleteId: athlete,
      reportId: null,
      reason: `Seeded statement about ${athlete}`,
      at: 1_790_000_800,
      statement: {
        facts: `The display name of ${athlete}`,
        decidedOn: 'own_initiative',
        legalGround: null,
        termsGround: 'Seeded terms',
        notifierNamed: null,
        moderatorConflict: false,
        endsAt: null,
      },
    });
  }
  // Migration 0028's (#911): each athlete appeals the statement about them.
  for (const athlete of ATHLETES) {
    const [statement] = await store.listStatements(athlete);
    if (statement === undefined) throw new Error(`no statement about ${athlete}`);
    await store.putAppeal({
      statementLogId: statement.logId,
      appellantAthleteId: athlete,
      grounds: `Appeal by ${athlete}`,
      filedAt: 1_790_000_900,
    });
  }
}

/** The SHA-256 of the token confirming a fixture athlete's address (#865). */
export function confirmationTokenFixture(athleteId: string): string {
  return hexOf(`confirm-${athleteId}`);
}

/** The SHA-256 of a fixture athlete's one recovery code, as `registrationFixture` registers it. */
export function recoveryCodeFixture(athleteId: string): string {
  return hexOf(`recovery-${athleteId}`);
}

/**
 * A fixture athlete's registration: their first key, a recovery code, and an
 * email address waiting to be confirmed (#865) — `seedWorld` confirms it.
 */
export function registrationFixture(athleteId: string): Registration {
  return {
    athlete: athleteFixture(athleteId),
    key: deviceKeyFixture(athleteId),
    recoveryCodeSha256s: [recoveryCodeFixture(athleteId)],
    recoveryEmailConfirmation: {
      tokenSha256: confirmationTokenFixture(athleteId),
      address: `${athleteId}@example.org`,
      expiresAt: 1_790_086_400,
    },
    // Migration 0055's (#3509): a username — the athlete id, where it is one
    // (the shared ids are) — and a consent date, so the erasure and scoping
    // tests see both.
    ...(/^[a-z0-9][a-z0-9_-]{2,29}$/.test(athleteId) ? { username: athleteId } : {}),
    healthDataConsentedAt: 1_790_000_001,
    healthDataConsentVersion: '2026-12-08',
  };
}

/**
 * A database file migrated through all but the newest `leaveOut` migrations
 * (#791): what a box coming back from a reboot looks like before its deploy's
 * migrate step has finished.
 */
export async function migrateAllBut(path: string, leaveOut: number): Promise<void> {
  const names = Object.keys(MIGRATIONS);
  const db = openKysely(path) as unknown as Kysely<unknown>;
  try {
    await migrateToLatest(
      db,
      Object.fromEntries(
        names
          .slice(0, names.length - leaveOut)
          .map((name) => [name, MIGRATIONS[name] as InstanceMigration]),
      ),
    );
  } finally {
    await db.destroy();
  }
}

/**
 * The whole moderation log, oldest first, read a page at a time through
 * `listModerationLogPage` — the read the log route makes (#1166). The store
 * has no unbounded read of the log, so a test that wants all of it pages.
 */
export async function wholeModerationLog(store: SqlStore): Promise<ModerationLogEntry[]> {
  const newestFirst: ModerationLogEntry[] = [];
  let beforeId: number | undefined;
  for (;;) {
    const page = await store.listModerationLogPage(beforeId, 200);
    newestFirst.push(...page);
    const last = page.at(-1);
    if (page.length < 200 || last === undefined) return newestFirst.reverse();
    beforeId = last.id;
  }
}
