// SPDX-License-Identifier: Apache-2.0

/**
 * **Every athlete-scoped read and write, proved not to cross athletes.**
 *
 * [#34](https://github.com/openzigs/onyourleft/issues/34) asks for three things
 * this file delivers and one it cannot:
 *
 * 1. *"Every activity read path is enumerated … and each has a test."*
 * 2. *"For **each** of those paths, a fixture containing two athletes' data
 *    proves athlete A's request cannot return athlete B's data."* — with #34's
 *    own revision block raising two to **three**, for the reason below.
 * 3. *"Authorization is enforced at a single choke point … and a test fails if
 *    a new activity route is added without passing through it."*
 *
 * What it cannot: #34's remaining criteria are about an HTTP response — 404
 * rather than 403, a pre-signed URL, a cache. There is no server (owner
 * decision D6) and this file does not pretend otherwise.
 *
 * ## Why this is the defect worth spending a suite on
 *
 * `CLAUDE.md` section 6 names it: *"**Cross-athlete exposure.** Any query
 * matching on an entity id **without also filtering on the owning athlete**.
 * This passes every single-athlete test in the suite."* That is the whole
 * problem in two sentences. Every other test in `packages/store` seeds one
 * athlete, writes, reads it back and passes — and would pass identically with
 * the `owner` component deleted from every index lookup in the file. The filter
 * could be entirely absent and this package would be green.
 *
 * The payload here is not a preference or a score. It is
 * `getStreamChannel(owner, activity, 'latitude')` — the raw GPS trace of where
 * a named person lives and when they leave the house — and
 * `listPrivacyZones(owner)`, which is the centre of that person's home given
 * directly, and `getDeviceKey(owner)`, which is a signing identity.
 *
 * ## Derived, not written down
 *
 * The enumeration is taken from `ActivityStore.prototype` at run time:
 * **every member whose first parameter is named `owner` is athlete-scoped by
 * construction**, and each one must have a probe here. That is #34's third
 * criterion in the shape a local-first client can have it — there is no route
 * table to derive from, but there is a store surface, and it is the thing a new
 * feature actually adds to.
 *
 * A hand-written list is the failure mode #34 calls out and this repository has
 * shipped before: it silently misses every path added after it was written.
 * Here, adding `getSomethingNew(owner, …)` turns this file red until somebody
 * says what a missing filter on it would leak.
 *
 * ⚠️ **It fails closed, three ways**, because an enumeration that quietly
 * enumerates nothing is worse than no enumeration:
 *
 * - a derivation returning **no** members is a failure, not a clean run;
 * - a member whose source cannot be parsed for its parameters is a failure
 *   rather than a member silently treated as unscoped;
 * - a **stale** probe — one naming a member that no longer exists or no longer
 *   takes `owner` — is a failure, the same rule `LIC006` applies to
 *   `.spdx-exempt`. An assertion that has stopped meaning something stops the
 *   build.
 *
 * ⚠️ The parameter name is read with `Function.prototype.toString()`, which is
 * ECMAScript rather than a platform API — this package may not name a Node
 * builtin, and `packages/store/tsconfig.json` sets `types: []`, so reading the
 * `.ts` source off disk is a compile error here and deliberately stays one.
 * Vitest transforms but does not minify, so parameter names survive; if a
 * future toolchain minifies the test program, the *fail-closed* parse check
 * above turns red rather than the suite passing vacuously.
 *
 * ## Three athletes, not two
 *
 * `seedAthletes` has seeded three since #26 and `docs/agents/quality-gate.md` section 5 says why
 * the assertions that need the third were left for this issue: **with two
 * athletes, "everything except B's rows" and "everything A is entitled to" are
 * the same set.** A store that returned every row it could reach would pass a
 * two-athlete test that only checks B's row is absent, because there is nothing
 * else for it to hand over. The third athlete is what separates a filter from
 * an exclusion.
 *
 * So each probe seeds a whole world for **all three** and asserts on the two
 * that are not the caller.
 *
 * ## What each probe asserts, and what it deliberately does not
 *
 * Reads: the call as A, given B's id, returns nothing of B's — and the list
 * reads additionally assert that **every** row returned belongs to A, which is
 * the assertion that catches "returns everything" rather than "returns B".
 *
 * Deletes: `false` is not enough on its own and is not what is asserted. A
 * delete that reported `false` and removed the row anyway would pass that; the
 * probe re-reads **as the owner** afterwards and requires the row to still be
 * there. The return value is the weaker half.
 *
 * Writes: the same shape — whatever the call does or throws, the other
 * athlete's rows are unchanged afterwards, read back through their own scope.
 */

import { beforeEach, afterEach, describe, expect, it } from 'vitest';

import { ActivityStore } from './activity-store';
import { StoreValidationError } from './errors';
import type {
  CameraFrameRecord,
  FramingReferenceRecord,
  SideCameraReportRecord,
  RideWriteUpRecord,
  SyncBaseRecord,
  RiderTextRecord,
  TrustedDeviceKeyRecord,
  WorkoutGoalsRecord,
  WorldCorridorRecord,
  RiddenBlockRecord,
  MatchCheckpointRecord,
  PrivacyZoneRecord,
  SegmentEffortRecord,
} from './records';
import type { TrimKeyRecord } from './identity';
import type { AthleteId } from './ids';
import { athleteId, circuitRouteId, levelRouteId, privacyZoneId, segmentEffortId } from './ids';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  cameraFrameFor,
  snapshotFor,
  chunksOf,
  framingReferenceFor,
  sideCameraReportFor,
  rideWriteUpFor,
  syncBaseFor,
  riderTextFor,
  trimKeyFor,
  trustedDeviceKeyFor,
  workoutGoalsFor,
  unpackWorldCorridorFeatures,
  worldCorridorFeaturesFor,
  worldCorridorFor,
  riddenBlockFor,
  createStoreHarness,
  effortFor,
  extractableDeviceKey,
  FIXTURE_EPOCH,
  lapFor,
  resetFixtureIds,
  recordingFor,
  rideFor,
  routeFor,
  seedAthletes,
  segmentFor,
  signedRecordFor,
  streamSetFor,
  workoutFor,
} from './testing';
import type { PersistentStore, StoreHarness } from './testing';
import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  seconds,
  toHex,
  unixSeconds,
  watts,
} from '@onyourleft/domain';

/**
 * Small on purpose. #27's four-hour fixture exists to measure retrieval latency
 * and this file measures nothing of the sort — it seeds three worlds per probe
 * and the samples are only here so the position channels have something in them
 * to leak.
 */
const SAMPLE_COUNT = 120;

/** Chunks per recording. Two, so a recovery has more than one row to find. */
const CHUNK_SAMPLES = 60;

/** Everything one athlete owns, so a probe can name any of it. */
interface World {
  readonly owner: AthleteId;
  readonly ride: ReturnType<typeof rideFor>;
  readonly fileHash: string;
  readonly route: ReturnType<typeof routeFor>;
  readonly workout: ReturnType<typeof workoutFor>;
  readonly segment: ReturnType<typeof segmentFor>;
  readonly effort: SegmentEffortRecord;
  readonly recording: ReturnType<typeof recordingFor>;
  readonly zone: PrivacyZoneRecord;
  readonly checkpoint: MatchCheckpointRecord;
  readonly frame: CameraFrameRecord;
  /** #1063. A side-camera snapshot of this athlete's own ride. */
  readonly snapshot: CameraFrameRecord;
  readonly reference: FramingReferenceRecord;
  /** #4449. This athlete's trim key on this device. */
  readonly trimKey: TrimKeyRecord;
  readonly report: SideCameraReportRecord;
  readonly writeUp: RideWriteUpRecord;
  readonly syncBase: SyncBaseRecord;
  readonly goal: RiderTextRecord;
  readonly note: RiderTextRecord;
  readonly document: RiderTextRecord;
  readonly trustedKey: TrustedDeviceKeyRecord;
  readonly workoutGoals: WorkoutGoalsRecord;
  /** #1545: the map features around {@link World.route}. */
  readonly corridor: WorldCorridorRecord;
  /**
   * #2293, ADR 0064 D-2.2: the map features around a built-in circuit, kept
   * under the SAME `circuit:` key by every athlete — a circuit is the app's,
   * so its key is shared, and only the owner half of it tells them apart.
   */
  readonly circuitCorridor: WorldCorridorRecord;
  /**
   * #2361, ADR 0065 D-2.4: what the store answered when this athlete offered it
   * a corridor under a built-in level's `level:` key, which every athlete
   * shares. A level keeps no corridor, so the answer is a refusal, and no
   * owner's read may find one.
   */
  readonly levelCorridorRefusal: unknown;
  /** #2891: a block this athlete's open-world ride read, at a block no other athlete has. */
  readonly riddenBlock: RiddenBlockRecord;
  /**
   * #2891: the SAME block every athlete has ridden, each with different
   * features — the owner is all that tells their rows apart.
   */
  readonly sharedBlock: RiddenBlockRecord;
  /** #1431: a second ride, with a lap and a note, moved to Recently deleted. */
  readonly binned: ReturnType<typeof rideFor>;
}

/** The database that the probes read, for the one that damages a row in it. */
let databaseName = '';

/** Take the date from a ride, behind the store's back: no list by date has it then. */
async function undate(ride: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(databaseName);
    opening.onerror = () => {
      reject(new Error('the database refused'));
    };
    opening.onsuccess = () => {
      const change = opening.result.transaction('activities', 'readwrite');
      const rides = change.objectStore('activities');
      const reading = rides.get(ride);
      reading.onsuccess = () => {
        rides.put({ ...(reading.result as object), startedAt: null });
      };
      change.oncomplete = () => {
        opening.result.close();
        resolve();
      };
    };
  });
}

/** When each world's {@link World.binned} ride was deleted — #1431. */
const BINNED_AT = unixSeconds(FIXTURE_EPOCH + 1_000_000);

/** A distinct 64-character lowercase hex digest per athlete. */
function fileHashFor(owner: AthleteId): string {
  const seed = owner.replaceAll(/[^a-f0-9]/g, '') || 'a';
  return seed.repeat(Math.ceil(64 / seed.length)).slice(0, 64);
}

/**
 * Seeds one athlete's entire footprint through the public write path.
 *
 * Everything an `owner`-taking member can read is written here, so that a probe
 * failing means the filter is missing rather than that nothing was there to
 * find. A probe over an empty table passes whatever the query does — the same
 * vacuous pass the fail-closed checks above exist to prevent, one level down.
 */
async function seedWorld(harness: StoreHarness, owner: AthleteId): Promise<World> {
  const route = routeFor(owner);
  const workout = workoutFor(owner);
  const segment = segmentFor(owner);
  const fileHash = fileHashFor(owner);
  const ride = rideFor(owner, {
    routeId: route.id,
    hasPosition: true,
    originalFile: { key: `${owner}/original.fit`, sha256: fileHash },
  });
  const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
  const lap = lapFor(ride, 1);
  const effort = effortFor(owner, segment.id, ride.id);
  const recording = recordingFor(owner);
  const chunks = chunksOf(recording, streams, CHUNK_SAMPLES);
  const zone: PrivacyZoneRecord = {
    id: privacyZoneId(`zone-${owner}`),
    athleteId: owner,
    // A different centre per athlete: a probe that returned the *right* number
    // of zones with the wrong athlete's centre in them would otherwise pass.
    centre: geographicPosition(
      degreesLatitude(51.5 + ATHLETES.indexOf(owner) * 0.01),
      degreesLongitude(-0.12),
    ),
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(FIXTURE_EPOCH),
  };
  const checkpoint: MatchCheckpointRecord = {
    athleteId: owner,
    lastStartedAt: ride.startedAt,
    lastActivityId: ride.id,
    swept: ATHLETES.indexOf(owner) + 1,
    updatedAt: unixSeconds(FIXTURE_EPOCH),
  };
  const { record: deviceKey, key } = await extractableDeviceKey(owner);
  const signed = await signedRecordFor(ride, key);
  // ⚠️ Distinct bytes per athlete — `cameraFrameFor` salts them with the owner.
  // A probe that returned the RIGHT NUMBER of pictures belonging to the WRONG
  // athlete would otherwise pass, which is the shape the different privacy-zone
  // centre above guards against one field along.
  const frame = cameraFrameFor(owner);
  // #1063. Distinct bytes and outline per athlete, on this athlete's own ride.
  const snapshot = snapshotFor(owner, ride.id);
  // #528. Different numbers per athlete, so a probe that handed back the
  // wrong athlete's reference cannot pass on shape alone.
  const reference = framingReferenceFor(owner);
  // #4449. A key of its own per athlete, so two reads can be told apart by
  // what they sign.
  const trimKey = await trimKeyFor(owner);
  // #388. Different sentences per athlete, on this athlete's own ride.
  const report = sideCameraReportFor(owner, ride.id);
  // #800. Different text per athlete, on this athlete's own ride.
  const writeUp = rideWriteUpFor(owner, ride.id);
  // #776 (#893's review). Different digests per athlete. The item row's key is
  // the ride's id, and the ACTIVITY row's key is a content hash — the same
  // shape two riders who sent the same file would share.
  const syncBase = syncBaseFor(owner, ride.id, 'write-up');
  // #836. ⚠️ Every athlete's goals share ONE key, `goals` — so a point read
  // or a delete that matched on the key alone would find another athlete's.
  const goal = riderTextFor(owner, 'goal');
  const note = riderTextFor(owner, 'note', ride.id);
  const document = riderTextFor(owner, 'document');
  // #898. A different key per athlete.
  const trustedKey = trustedDeviceKeyFor(owner);
  // #1236. Different numbers per athlete.
  const workoutGoals = workoutGoalsFor(owner);
  // #1431. A second ride per athlete, deleted, so Recently deleted has a row
  // of each athlete's for every probe of it to be tempted by.
  const binned = rideFor(owner, { name: `Deleted by ${owner}` });
  // #1545. Different features per athlete, around this athlete's own route.
  const corridor = await worldCorridorFor(owner, route.id);
  // #2293. The same circuit key for every athlete, different features each.
  const circuitCorridor = await worldCorridorFor(owner, SCOPING_CIRCUIT, { seed: 5 });
  // #2361. The same level key for every athlete, different features each.
  const levelCorridor = await worldCorridorFor(owner, SCOPING_LEVEL, { seed: 7 });
  let levelCorridorRefusal: unknown;
  // #2891. One block per athlete, and one block every athlete has ridden.
  const riddenBlock = await riddenBlockFor(owner);
  const sharedBlock = await riddenBlockFor(owner, { block: SCOPING_BLOCK, seed: 3 });

  await harness.write(async (store) => {
    await store.putRoute(route);
    await store.putWorkout(workout);
    await store.putSegment(segment);
    await store.putActivity(ride);
    await store.putStreamSet(streams);
    await store.putLap(lap);
    await store.putPrivacyZone(zone);
    // #69: and one the rule excluded, for `listExcludedEfforts` to be tempted by.
    await store.putActivityEfforts(owner, ride.id, [
      effort,
      { ...effort, id: segmentEffortId(`${effort.id}-excluded`), visibility: 'excluded' },
    ]);
    await store.putRecordingSession(recording);
    for (const chunk of chunks) {
      await store.appendRecordingChunk(chunk);
    }
    await store.putDeviceKey(deviceKey);
    await store.putTrimKey(trimKey);
    await store.putActivityRecord(signed);
    await store.putMatchCheckpoint(checkpoint);
    await store.putCameraFrame(frame);
    await store.putCameraFrame(snapshot);
    await store.putFramingReference(reference);
    await store.putSideCameraReport(report);
    await store.putRideWriteUp(writeUp);
    await store.putSyncBase(syncBase);
    await store.putRiderText(goal);
    await store.putRiderText(note);
    await store.putRiderText(document);
    await store.putTrustedDeviceKey(trustedKey);
    await store.putWorkoutGoals(workoutGoals);
    await store.setActivityLoadSummary(owner, ride.id, {
      effortWeightedPower: watts(210 + ATHLETES.indexOf(owner)),
      loadCoveredTime: seconds(SAMPLE_COUNT),
    });
    await store.putActivity(binned);
    await store.putLap(lapFor(binned, 1));
    await store.putRiderText(riderTextFor(owner, 'note', binned.id));
    await store.moveActivityToRecentlyDeleted(owner, binned.id, BINNED_AT);
    await store.putWorldCorridor(corridor);
    await store.putWorldCorridor(circuitCorridor);
    await store.putRiddenBlock(riddenBlock);
    await store.putRiddenBlock(sharedBlock);
    levelCorridorRefusal = await store.putWorldCorridor(levelCorridor).then(
      () => undefined,
      (error: unknown) => error,
    );
  });

  return {
    owner,
    ride,
    fileHash,
    route,
    workout,
    segment,
    effort,
    recording,
    zone,
    checkpoint,
    frame,
    snapshot,
    reference,
    trimKey,
    report,
    writeUp,
    syncBase,
    goal,
    note,
    document,
    trustedKey,
    workoutGoals,
    corridor,
    circuitCorridor,
    levelCorridorRefusal,
    riddenBlock,
    sharedBlock,
    binned,
  };
}

/** #2293: the built-in circuit every athlete keeps a corridor for. */
const SCOPING_CIRCUIT = circuitRouteId('scoping-fixture');

/** #2891: a block every athlete in the scoping world has ridden. */
const SCOPING_BLOCK = 6000 * 2 ** 14 + 4000;

/** #2361: the built-in Delivery level every athlete offers the store a corridor for. */
const SCOPING_LEVEL = levelRouteId('scoping-fixture');

/**
 * One member of the scoped surface, and what a missing `owner` filter on it
 * would hand to the wrong athlete.
 *
 * `leaks` is not decoration. It is the sentence a reviewer reads when this test
 * goes red, and writing it is the step that makes somebody think about what the
 * member actually returns.
 */
interface ScopingProbe {
  readonly member: string;
  readonly leaks: string;
  /** `mine` is the caller. `theirs` is a second athlete whose rows must not appear. */
  run(store: PersistentStore, mine: World, theirs: World): Promise<void>;
}

/** Asserts every row in a list read belongs to the caller, and names the strays. */
function everyRowBelongsTo<
  T extends { readonly athleteId?: AthleteId; readonly createdBy?: AthleteId },
>(rows: readonly T[], owner: AthleteId): void {
  const owners = rows.map((row) => row.athleteId ?? row.createdBy);
  expect(owners.filter((each) => each !== owner)).toStrictEqual([]);
  // And it must not be empty, or "belongs to the caller" is vacuously true —
  // the caller seeded exactly one of each in `seedWorld`.
  expect(rows.length).toBeGreaterThan(0);
}

const PROBES: readonly ScopingProbe[] = [
  {
    member: 'getActivity',
    leaks: "another athlete's ride: its name, route, distance and start time",
    async run(store, mine, theirs) {
      await expect(store.getActivity(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      await expect(store.getActivity(mine.owner, mine.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listActivitySummaries',
    leaks: 'every ride on the device, whoever rode it',
    async run(store, mine, theirs) {
      const rows = await store.listActivitySummaries(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.ride.id);
    },
  },
  {
    member: 'listActivityEntries',
    leaks: 'the id and the name of every ride on the device, readable or not',
    async run(store, mine, theirs) {
      const rows = await store.listActivityEntries(mine.owner);
      expect(rows.map((row) => row.id)).toContain(mine.ride.id);
      expect(rows.map((row) => row.id)).not.toContain(theirs.ride.id);
    },
  },
  {
    member: 'listUndatedActivities',
    leaks: 'the id and the name of a ride whose date is damaged',
    async run(store, mine, theirs) {
      await undate(theirs.ride.id);
      await undate(mine.ride.id);
      expect(await store.listUndatedActivities(mine.owner)).toStrictEqual([
        { id: mine.ride.id, name: mine.ride.name },
      ]);
    },
  },
  {
    member: 'findActivityByOriginalFileHash',
    leaks: "another athlete's ride, found by a hash an importer already has",
    async run(store, mine, theirs) {
      await expect(
        store.findActivityByOriginalFileHash(mine.owner, theirs.fileHash),
      ).resolves.toBeUndefined();
      await expect(
        store.findActivityByOriginalFileHash(mine.owner, mine.fileHash),
      ).resolves.toBeDefined();
    },
  },
  {
    member: 'listRouteAttempts',
    leaks: "another athlete's laps of a shared route — #93's ghost, raced against a stranger",
    async run(store, mine, theirs) {
      await expect(store.listRouteAttempts(mine.owner, theirs.route.id)).resolves.toStrictEqual([]);
      const mineRows = await store.listRouteAttempts(mine.owner, mine.route.id);
      everyRowBelongsTo(mineRows, mine.owner);
    },
  },
  {
    member: 'deleteActivity',
    leaks: "another athlete's ride, destroyed rather than disclosed",
    async run(store, mine, theirs) {
      await expect(store.deleteActivity(mine.owner, theirs.ride.id)).resolves.toBe(false);
      // The return value is the weak half. This is the half that matters.
      await expect(store.getActivity(theirs.owner, theirs.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'moveActivityToRecentlyDeleted',
    leaks: "another athlete's ride, taken out of their library rather than disclosed",
    async run(store, mine, theirs) {
      await expect(
        store.moveActivityToRecentlyDeleted(mine.owner, theirs.ride.id, BINNED_AT),
      ).resolves.toBe(false);
      await expect(store.getActivity(theirs.owner, theirs.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listRecentlyDeleted',
    leaks: 'every ride anybody on the device deleted, with its name and distance',
    async run(store, mine, theirs) {
      const rows = await store.listRecentlyDeleted(mine.owner, BINNED_AT);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.binned.id);
    },
  },
  {
    member: 'restoreRecentlyDeleted',
    leaks: "another athlete's deleted ride, brought back into the caller's library",
    async run(store, mine, theirs) {
      await expect(
        store.restoreRecentlyDeleted(mine.owner, theirs.binned.id, BINNED_AT),
      ).resolves.toBe('missing');
      await expect(store.getActivity(mine.owner, theirs.binned.id)).resolves.toBeUndefined();
      expect(await store.listRecentlyDeleted(theirs.owner, BINNED_AT)).toHaveLength(1);
    },
  },
  {
    member: 'deleteRecentlyDeletedForGood',
    leaks: "another athlete's deleted ride, destroyed before its thirty days were up",
    async run(store, mine, theirs) {
      await expect(store.deleteRecentlyDeletedForGood(mine.owner, theirs.binned.id)).resolves.toBe(
        false,
      );
      expect(await store.listRecentlyDeleted(theirs.owner, BINNED_AT)).toHaveLength(1);
      expect(await store.listLaps(theirs.owner, theirs.binned.id)).toHaveLength(1);
    },
  },
  {
    member: 'emptyRecentlyDeleted',
    leaks: "every athlete's Recently deleted, emptied by one of them",
    async run(store, mine, theirs) {
      await store.emptyRecentlyDeleted(mine.owner);
      expect(await store.listRecentlyDeleted(theirs.owner, BINNED_AT)).toHaveLength(1);
    },
  },
  {
    member: 'purgeRecentlyDeleted',
    leaks: "another athlete's deleted rides, removed on the caller's clock",
    async run(store, mine, theirs) {
      const later = unixSeconds(BINNED_AT + 365 * 24 * 60 * 60);
      await store.purgeRecentlyDeleted(mine.owner, later);
      expect(await store.listRecentlyDeleted(theirs.owner, BINNED_AT)).toHaveLength(1);
    },
  },
  {
    member: 'listLaps',
    leaks: "the splits of another athlete's ride",
    async run(store, mine, theirs) {
      await expect(store.listLaps(mine.owner, theirs.ride.id)).resolves.toStrictEqual([]);
      expect((await store.listLaps(mine.owner, mine.ride.id)).length).toBeGreaterThan(0);
    },
  },
  {
    member: 'listPrivacyZones',
    leaks: "the centre of another athlete's home, given directly rather than inferred",
    async run(store, mine, theirs) {
      const rows = await store.listPrivacyZones(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.zone.id);
      // Asserted on the centre too: a list of the right length carrying the
      // wrong athlete's coordinates is the failure this row exists for.
      expect(rows.map((row) => row.centre.latitude)).not.toContain(theirs.zone.centre.latitude);
    },
  },
  {
    member: 'getSegment',
    leaks: "another athlete's private segment and its geometry",
    async run(store, mine, theirs) {
      await expect(store.getSegment(mine.owner, theirs.segment.id)).resolves.toBeUndefined();
      await expect(store.getSegment(mine.owner, mine.segment.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listSegments',
    leaks: 'every segment on the device, including other athletes’ private ones',
    async run(store, mine, theirs) {
      const rows = await store.listSegments(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.segment.id);
    },
  },
  {
    member: 'deleteSegment',
    leaks: "another athlete's segment, destroyed",
    async run(store, mine, theirs) {
      await expect(store.deleteSegment(mine.owner, theirs.segment.id)).resolves.toBe(false);
      await expect(store.getSegment(theirs.owner, theirs.segment.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getRoute',
    leaks: "another athlete's saved route, whose first point is usually their front door",
    async run(store, mine, theirs) {
      await expect(store.getRoute(mine.owner, theirs.route.id)).resolves.toBeUndefined();
      await expect(store.getRoute(mine.owner, mine.route.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listRoutes',
    leaks: 'every route on the device, whoever planned it',
    async run(store, mine, theirs) {
      const rows = await store.listRoutes(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.route.id);
    },
  },
  {
    member: 'deleteRoute',
    leaks: "another athlete's route, destroyed",
    async run(store, mine, theirs) {
      await expect(store.deleteRoute(mine.owner, theirs.route.id)).resolves.toBe(false);
      await expect(store.getRoute(theirs.owner, theirs.route.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'recordBestLap',
    leaks:
      "another athlete's best lap of their loop, overwritten, and through the answer whether they have that route",
    async run(store, mine, theirs) {
      const before = await store.getRoute(theirs.owner, theirs.route.id);
      if (before === undefined) throw new Error('the fixture route is missing');
      // A lap so fast it would replace any kept one, were the owner not filtered on.
      await expect(store.recordBestLap(mine.owner, theirs.route.id, seconds(0.001))).resolves.toBe(
        false,
      );
      await expect(store.getRoute(theirs.owner, theirs.route.id)).resolves.toStrictEqual(before);
    },
  },
  {
    member: 'getWorkout',
    leaks: "another athlete's workout, and through its targets their threshold",
    async run(store, mine, theirs) {
      await expect(store.getWorkout(mine.owner, theirs.workout.id)).resolves.toBeUndefined();
      await expect(store.getWorkout(mine.owner, mine.workout.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listWorkouts',
    leaks: 'every workout on the device',
    async run(store, mine, theirs) {
      const rows = await store.listWorkouts(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.workout.id);
    },
  },
  {
    member: 'deleteWorkout',
    leaks: "another athlete's workout, destroyed",
    async run(store, mine, theirs) {
      await expect(store.deleteWorkout(mine.owner, theirs.workout.id)).resolves.toBe(false);
      await expect(store.getWorkout(theirs.owner, theirs.workout.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listEfforts',
    leaks: "another athlete's efforts on a segment — a leaderboard nobody consented to",
    async run(store, mine, theirs) {
      await expect(store.listEfforts(mine.owner, theirs.segment.id)).resolves.toStrictEqual([]);
      everyRowBelongsTo(await store.listEfforts(mine.owner, mine.segment.id), mine.owner);
    },
  },
  {
    member: 'listExcludedEfforts',
    leaks:
      "another athlete's excluded efforts on a segment — the times the rule said they could not have ridden (#69)",
    async run(store, mine, theirs) {
      await expect(store.listExcludedEfforts(mine.owner, theirs.segment.id)).resolves.toStrictEqual(
        [],
      );
      everyRowBelongsTo(await store.listExcludedEfforts(mine.owner, mine.segment.id), mine.owner);
    },
  },
  {
    member: 'listSharedEfforts',
    leaks: "another athlete's public efforts, which are theirs to publish and not ours",
    async run(store, mine, theirs) {
      await expect(store.listSharedEfforts(mine.owner, theirs.segment.id)).resolves.toStrictEqual(
        [],
      );
      everyRowBelongsTo(await store.listSharedEfforts(mine.owner, mine.segment.id), mine.owner);
    },
  },
  {
    member: 'listActivityEfforts',
    leaks: "the efforts inside another athlete's ride",
    async run(store, mine, theirs) {
      await expect(store.listActivityEfforts(mine.owner, theirs.ride.id)).resolves.toStrictEqual(
        [],
      );
      everyRowBelongsTo(await store.listActivityEfforts(mine.owner, mine.ride.id), mine.owner);
    },
  },
  {
    member: 'putActivityEfforts',
    leaks: "efforts written against another athlete's ride, attributed to them",
    async run(store, mine, theirs) {
      const before = await store.listActivityEfforts(theirs.owner, theirs.ride.id);
      const forged = effortFor(mine.owner, mine.segment.id, theirs.ride.id, {
        startedAt: unixSeconds(FIXTURE_EPOCH + 42),
      });
      // Whether it rejects or resolves is the store's business; that the other
      // athlete's ride is unchanged afterwards is not.
      await store.putActivityEfforts(mine.owner, theirs.ride.id, [forged]).catch(() => 0);
      const after = await store.listActivityEfforts(theirs.owner, theirs.ride.id);
      expect(after).toStrictEqual(before);
    },
  },
  {
    member: 'getMatchCheckpoint',
    leaks: "how far another athlete's library has been swept, and which ride it stopped on",
    async run(store, mine, theirs) {
      const checkpoint = await store.getMatchCheckpoint(mine.owner);
      expect(checkpoint?.athleteId).toBe(mine.owner);
      expect(checkpoint?.lastActivityId).not.toBe(theirs.ride.id);
    },
  },
  {
    member: 'clearMatchCheckpoint',
    leaks: "another athlete's sweep cursor, reset under them",
    async run(store, mine, theirs) {
      await store.clearMatchCheckpoint(mine.owner);
      await expect(store.getMatchCheckpoint(theirs.owner)).resolves.toBeDefined();
    },
  },
  {
    member: 'getStreamSet',
    leaks: "every per-second sample of another athlete's ride, latitude and longitude included",
    async run(store, mine, theirs) {
      await expect(store.getStreamSet(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      await expect(store.getStreamSet(mine.owner, mine.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getStreamSetSummary',
    leaks: "which channels another athlete's ride carries, and how long it was",
    async run(store, mine, theirs) {
      await expect(store.getStreamSetSummary(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      await expect(store.getStreamSetSummary(mine.owner, mine.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getStreamChannel',
    leaks: "another athlete's raw GPS trace, one channel at a time — the worst row in this table",
    async run(store, mine, theirs) {
      await expect(
        store.getStreamChannel(mine.owner, theirs.ride.id, 'latitude'),
      ).resolves.toBeUndefined();
      await expect(
        store.getStreamChannel(mine.owner, theirs.ride.id, 'longitude'),
      ).resolves.toBeUndefined();
      await expect(
        store.getStreamChannel(mine.owner, mine.ride.id, 'latitude'),
      ).resolves.toBeDefined();
    },
  },
  {
    member: 'deleteStreamSet',
    leaks: "another athlete's samples, destroyed",
    async run(store, mine, theirs) {
      await expect(store.deleteStreamSet(mine.owner, theirs.ride.id)).resolves.toBe(false);
      await expect(store.getStreamSet(theirs.owner, theirs.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getRecordingSession',
    leaks: "another athlete's ride in progress",
    async run(store, mine, theirs) {
      await expect(
        store.getRecordingSession(mine.owner, theirs.recording.id),
      ).resolves.toBeUndefined();
      await expect(store.getRecordingSession(mine.owner, mine.recording.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'listRecordingSessions',
    leaks: 'every unfinished recording on the device — what #212 offers back to be resumed',
    async run(store, mine, theirs) {
      const rows = await store.listRecordingSessions(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.recording.id);
    },
  },
  {
    member: 'readRecordingSessions',
    leaks: "every unfinished recording on the device, the unreadable ones too — #1325's report",
    async run(store, mine, theirs) {
      const { sessions, unreadable } = await store.readRecordingSessions(mine.owner);
      everyRowBelongsTo(sessions, mine.owner);
      expect(sessions.map((row) => row.id)).not.toContain(theirs.recording.id);
      expect(unreadable.map((row) => row.id)).not.toContain(theirs.recording.id);
    },
  },
  {
    member: 'readHoldings',
    leaks:
      'every ride, route, workout, picture and unfinished recording on the device, in one read',
    async run(store, mine, theirs) {
      const held = await store.readHoldings(mine.owner);
      everyRowBelongsTo(held.rides, mine.owner);
      everyRowBelongsTo(held.routes, mine.owner);
      everyRowBelongsTo(held.workouts, mine.owner);
      everyRowBelongsTo(held.recordings.sessions, mine.owner);
      expect(held.rides.map((row) => row.id)).toContain(mine.ride.id);
      expect([...held.pictures].sort()).toStrictEqual([mine.frame.id, mine.snapshot.id].sort());
      expect(held.pictures).not.toContain(theirs.frame.id);
    },
  },
  {
    member: 'holdsAnything',
    leaks:
      'whether another athlete has anything on the device, which would offer this one an erase',
    async run(store, mine, theirs) {
      await expect(store.holdsAnything(mine.owner)).resolves.toBe(true);
      await expect(store.holdsAnything(theirs.owner)).resolves.toBe(true);
      // And nothing for one who has nothing, in a store full of their rows.
      await expect(store.holdsAnything(athleteId('nobody'))).resolves.toBe(false);
    },
  },
  {
    member: 'recoverRecording',
    leaks: "the samples inside another athlete's interrupted ride",
    async run(store, mine, theirs) {
      await expect(
        store.recoverRecording(mine.owner, theirs.recording.id),
      ).resolves.toBeUndefined();
      await expect(store.recoverRecording(mine.owner, mine.recording.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getRecordingFootprint',
    leaks: "how long another athlete's interrupted ride is — what #212's offer quotes",
    async run(store, mine, theirs) {
      await expect(
        store.getRecordingFootprint(mine.owner, theirs.recording.id),
      ).resolves.toBeUndefined();
      await expect(
        store.getRecordingFootprint(mine.owner, mine.recording.id),
      ).resolves.toBeDefined();
    },
  },
  {
    member: 'deleteRecordingSession',
    leaks: "another athlete's ride in progress, destroyed mid-ride",
    async run(store, mine, theirs) {
      await expect(store.deleteRecordingSession(mine.owner, theirs.recording.id)).resolves.toBe(
        false,
      );
      await expect(
        store.getRecordingSession(theirs.owner, theirs.recording.id),
      ).resolves.toBeDefined();
    },
  },
  {
    member: 'getDeviceKey',
    leaks: "another athlete's signing identity — the handle their rides are signed with",
    async run(store, mine, theirs) {
      const key = await store.getDeviceKey(mine.owner);
      expect(key?.athleteId).toBe(mine.owner);
      const theirKey = await store.getDeviceKey(theirs.owner);
      expect(key?.publicKey).not.toBe(theirKey?.publicKey);
    },
  },
  {
    member: 'getTrimKey',
    leaks:
      'another athlete’s trim key, with which the edges of their privacy zones on every copy they share can be worked out',
    async run(store, mine, theirs) {
      // A key cannot be read out, so each is told apart by what it signs.
      const signs = async (key: CryptoKey | undefined): Promise<string> =>
        key === undefined
          ? 'none'
          : toHex(
              new Uint8Array(
                await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('ride\u001fzone')),
              ),
            );
      const read = await store.getTrimKey(mine.owner);
      expect(read?.athleteId).toBe(mine.owner);
      expect(await signs(read?.key)).toBe(await signs(mine.trimKey.key));
      expect(await signs(read?.key)).not.toBe(await signs(theirs.trimKey.key));
      // And read as THEM, so a read that returned the table's first row could not pass.
      const theirsRead = await store.getTrimKey(theirs.owner);
      expect(await signs(theirsRead?.key)).toBe(await signs(theirs.trimKey.key));
    },
  },
  {
    member: 'getActivityRecord',
    leaks: "another athlete's signed record, which carries their claims and their public key",
    async run(store, mine, theirs) {
      await expect(store.getActivityRecord(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      await expect(store.getActivityRecord(mine.owner, mine.ride.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'setActivityLoadSummary',
    leaks: "another athlete's ride, overwritten with a stranger's numbers",
    async run(store, mine, theirs) {
      const before = await store.getActivity(theirs.owner, theirs.ride.id);
      await store
        .setActivityLoadSummary(mine.owner, theirs.ride.id, {
          effortWeightedPower: watts(999),
          loadCoveredTime: seconds(1),
        })
        .catch(() => undefined);
      const after = await store.getActivity(theirs.owner, theirs.ride.id);
      expect(after).toStrictEqual(before);
    },
  },
  {
    member: 'setActivityRideFacts',
    leaks: "another athlete's ride, given badge facts a stranger worked out (#947)",
    async run(store, mine, theirs) {
      const before = await store.getActivity(theirs.owner, theirs.ride.id);
      await expect(
        store.setActivityRideFacts(mine.owner, theirs.ride.id, { workoutFinished: true }),
      ).resolves.toBe(false);
      const after = await store.getActivity(theirs.owner, theirs.ride.id);
      expect(after).toStrictEqual(before);
    },
  },
  {
    member: 'setActivityMayBeRaced',
    leaks:
      "another athlete's consent to be raced, given on their behalf — a stranger's ride offered as a ghost it never agreed to be",
    async run(store, mine, theirs) {
      await expect(store.setActivityMayBeRaced(mine.owner, theirs.ride.id, true)).resolves.toBe(
        false,
      );
      const after = await store.getActivity(theirs.owner, theirs.ride.id);
      expect(after?.mayBeRaced).toBe(false);
    },
  },
  {
    member: 'setActivityVisibility',
    leaks:
      "another athlete's ride, made public on their behalf — and with it every effort on it ranked on an instance's leaderboard (#68)",
    async run(store, mine, theirs) {
      const before = await store.getActivity(theirs.owner, theirs.ride.id);
      await expect(store.setActivityVisibility(mine.owner, theirs.ride.id, 'public')).resolves.toBe(
        false,
      );
      const after = await store.getActivity(theirs.owner, theirs.ride.id);
      expect(after).toStrictEqual(before);
      expect(after?.visibility).not.toBe('public');
    },
  },
  {
    member: 'listCameraFrames',
    leaks:
      'every picture kept on this device, whoever took it — a photograph of the inside of somebody else’s house',
    async run(store, mine, theirs) {
      const rows = await store.listCameraFrames(mine.owner);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).not.toContain(theirs.frame.id);
      // And the BYTES are the caller's own. A store that returned the right
      // number of rows with somebody else's picture in them would pass the two
      // assertions above, because the id and the owner are metadata and the
      // payload is what matters here.
      const kept = rows.find((row) => row.id === mine.frame.id);
      expect(kept?.bytes).toStrictEqual(mine.frame.bytes);
      expect(rows.map((row) => row.id).sort()).toStrictEqual(
        [mine.frame.id, mine.snapshot.id].sort(),
      );
    },
  },
  {
    member: 'countCameraFrames',
    leaks:
      'how many pictures everybody on this device has kept, which says that somebody else has been taking them',
    async run(store, mine, theirs) {
      expect(theirs.owner).not.toBe(mine.owner);
      // Two each — a kept frame and a snapshot (#1063) — so a count that
      // ignored the owner would be six.
      await expect(store.countCameraFrames(mine.owner)).resolves.toBe(2);
    },
  },
  {
    member: 'countExportableCameraFrames',
    leaks:
      'how many pictures everybody on this device has kept, which says that somebody else has been taking them',
    async run(store, mine, theirs) {
      // Two each — a kept frame and a snapshot (#1063) — so a count that
      // ignored the owner would be six.
      await expect(store.countExportableCameraFrames(mine.owner)).resolves.toBe(2);
      // Their ride in Recently deleted says nothing about my pictures, and
      // mine leaves my snapshot out of my count only.
      await store.moveActivityToRecentlyDeleted(
        theirs.owner,
        theirs.ride.id,
        theirs.ride.startedAt,
      );
      await expect(store.countExportableCameraFrames(mine.owner)).resolves.toBe(2);
      await store.moveActivityToRecentlyDeleted(mine.owner, mine.ride.id, mine.ride.startedAt);
      await expect(store.countExportableCameraFrames(mine.owner)).resolves.toBe(1);
      await expect(store.countExportableCameraFrames(theirs.owner)).resolves.toBe(1);
      // ⚠️ Put both back: every probe shares one seeded device, and this one
      // runs again against the third athlete.
      await expect(
        store.restoreRecentlyDeleted(theirs.owner, theirs.ride.id, theirs.ride.startedAt),
      ).resolves.toBe('restored');
      await expect(
        store.restoreRecentlyDeleted(mine.owner, mine.ride.id, mine.ride.startedAt),
      ).resolves.toBe('restored');
    },
  },
  {
    member: 'deleteCameraFrames',
    leaks: 'another athlete’s pictures, destroyed — and nothing can re-create one',
    async run(store, mine, theirs) {
      await store.deleteCameraFrames(mine.owner);
      // ⚠️ Read back **as the owner**, because the return value is the weaker
      // half: a delete that reported the right count and removed the wrong
      // rows would pass a count assertion. `survivingFrameStoreFactory` in
      // `testing/fakes.ts` is the store built to fail exactly here.
      const theirsAfter = await store.listCameraFrames(theirs.owner);
      expect(theirsAfter.map((row) => row.id)).toContain(theirs.frame.id);
    },
  },
  {
    member: 'deleteKeptCameraFramesCapturedBetween',
    leaks: 'another athlete’s kept pictures, destroyed by a ride they never rode',
    async run(store, mine, theirs) {
      // The widest window there is: an owner-blind delete takes every kept
      // frame on the device.
      await store.deleteKeptCameraFramesCapturedBetween(
        mine.owner,
        unixSeconds(0),
        unixSeconds(Number.MAX_SAFE_INTEGER),
      );
      const theirsAfter = await store.listCameraFrames(theirs.owner);
      expect(theirsAfter.map((row) => row.id)).toContain(theirs.frame.id);
      // A snapshot names its ride and follows it, not the window.
      const mineAfter = await store.listCameraFrames(mine.owner);
      expect(mineAfter.map((row) => row.id)).toContain(mine.snapshot.id);
    },
  },
  {
    member: 'listRideSnapshots',
    leaks:
      'a picture another rider saved of themselves, on their own ride’s page — a photograph of the inside of somebody else’s house',
    async run(store, mine, theirs) {
      const rows = await store.listRideSnapshots(mine.owner, mine.ride.id);
      everyRowBelongsTo(rows, mine.owner);
      expect(rows.map((row) => row.id)).toStrictEqual([mine.snapshot.id]);
      expect(rows[0]?.bytes).toStrictEqual(mine.snapshot.bytes);
      // Asked for THEIR ride while naming myself: nothing. An index on the
      // ride alone would hand theirs over here.
      await expect(store.listRideSnapshots(mine.owner, theirs.ride.id)).resolves.toStrictEqual([]);
    },
  },
  {
    member: 'countRideSnapshots',
    leaks: 'that somebody else saved pictures of themselves on a ride',
    async run(store, mine, theirs) {
      await expect(store.countRideSnapshots(mine.owner, mine.ride.id)).resolves.toBe(1);
      await expect(store.countRideSnapshots(mine.owner, theirs.ride.id)).resolves.toBe(0);
    },
  },
  {
    member: 'countSnapshots',
    leaks: 'that somebody else on this device saved pictures of themselves',
    async run(store, mine, theirs) {
      expect(theirs.owner).not.toBe(mine.owner);
      // One snapshot each, beside one kept frame each: an owner-blind count
      // would be three, and one that counted kept frames two.
      await expect(store.countSnapshots(mine.owner)).resolves.toBe(1);
    },
  },
  {
    member: 'deleteRideSnapshot',
    leaks: 'another rider’s snapshot, destroyed by somebody who only knew its id',
    async run(store, mine, theirs) {
      await expect(
        store.deleteRideSnapshot(mine.owner, theirs.ride.id, theirs.snapshot.id),
      ).resolves.toBe(false);
      await expect(
        store.deleteRideSnapshot(mine.owner, mine.ride.id, theirs.snapshot.id),
      ).resolves.toBe(false);
      // Read back as the owner: theirs is still there.
      const after = await store.listRideSnapshots(theirs.owner, theirs.ride.id);
      expect(after.map((row) => row.id)).toStrictEqual([theirs.snapshot.id]);
    },
  },
  {
    member: 'getFramingReference',
    leaks:
      'where somebody else’s knees and hips were in their own side camera’s picture, which is a set of numbers read off a photograph of them',
    async run(store, mine, theirs) {
      const read = await store.getFramingReference(mine.owner);
      expect(read?.athleteId).toBe(mine.owner);
      // The numbers are the caller's own, not merely the owner field: a store
      // that relabelled another athlete's row would pass the line above.
      expect(read?.landmarks).toStrictEqual(mine.reference.landmarks);
      expect(read?.landmarks).not.toStrictEqual(theirs.reference.landmarks);
      // ⚠️ And read as THEM too. The caller is always ATHLETE_A, whose row
      // sorts first, so a read that ignored the owner and returned the table's
      // first row would pass every line above by coincidence — a mutation
      // doing exactly that stayed green until this line.
      const theirsRead = await store.getFramingReference(theirs.owner);
      expect(theirsRead?.landmarks).toStrictEqual(theirs.reference.landmarks);
    },
  },
  {
    member: 'deleteFramingReference',
    leaks:
      'another athlete’s framing reference, destroyed — their next session is compared with nothing and they are not told why',
    async run(store, mine, theirs) {
      await store.deleteFramingReference(mine.owner);
      const theirsAfter = await store.getFramingReference(theirs.owner);
      expect(theirsAfter?.landmarks).toStrictEqual(theirs.reference.landmarks);
    },
  },
  {
    member: 'getSideCameraReport',
    leaks: 'what the side camera’s report said about somebody else’s body on somebody else’s ride',
    async run(store, mine, theirs) {
      const read = await store.getSideCameraReport(mine.owner, mine.ride.id);
      expect(read?.summary).toBe(mine.report.summary);
      // Asking for THEIR ride as ME answers nothing — the lookup is scoped on
      // the athlete as well as the ride, never on the ride alone.
      await expect(store.getSideCameraReport(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      // And read as THEM, so a read that ignored the owner and returned the
      // first row for the ride id could not pass by coincidence.
      const theirsRead = await store.getSideCameraReport(theirs.owner, theirs.ride.id);
      expect(theirsRead?.summary).toBe(theirs.report.summary);
      // #800. The pose summary is somebody's numbers, and it comes back with
      // its own report and no one else's.
      expect(read?.pose).toStrictEqual(mine.report.pose);
      expect(theirsRead?.pose).toStrictEqual(theirs.report.pose);
    },
  },
  {
    member: 'getRideWriteUp',
    leaks:
      'a model’s write-up of somebody else’s ride — and, where the pose summary was sent, of their body',
    async run(store, mine, theirs) {
      const read = await store.getRideWriteUp(mine.owner, mine.ride.id);
      expect(read?.text).toBe(mine.writeUp.text);
      // Their ride asked for as ME answers nothing: scoped on the athlete as
      // well as the ride, never on the ride alone.
      await expect(store.getRideWriteUp(mine.owner, theirs.ride.id)).resolves.toBeUndefined();
      const theirsRead = await store.getRideWriteUp(theirs.owner, theirs.ride.id);
      expect(theirsRead?.text).toBe(theirs.writeUp.text);
    },
  },
  {
    member: 'listSyncBase',
    leaks:
      'which rides another athlete synced and deleted, and the digests of their write-ups — a sync of mine would then push deletes of their rides',
    async run(store, mine) {
      const rows = await store.listSyncBase(mine.owner);
      expect(rows).toStrictEqual([mine.syncBase]);
    },
  },
  {
    member: 'deleteSyncBase',
    leaks:
      "another athlete's record of what they synced, so their next sync pulls back a ride they deleted",
    async run(store, mine, theirs) {
      // Their key, asked for as ME: nothing of theirs goes, and the answer says so.
      await expect(
        store.deleteSyncBase(mine.owner, theirs.syncBase.kind, theirs.syncBase.key),
      ).resolves.toBe(false);
      await expect(store.listSyncBase(theirs.owner)).resolves.toStrictEqual([theirs.syncBase]);
    },
  },
  {
    member: 'getRiderText',
    leaks:
      "another athlete's goals, a note on their ride or one of their documents — free text that can name anything",
    async run(store, mine, theirs) {
      // The goals key is the same for everybody: only the owner tells them apart.
      await expect(store.getRiderText(mine.owner, 'goal', 'goals')).resolves.toStrictEqual(
        mine.goal,
      );
      await expect(
        store.getRiderText(mine.owner, 'note', theirs.note.key),
      ).resolves.toBeUndefined();
      await expect(
        store.getRiderText(mine.owner, 'document', theirs.document.key),
      ).resolves.toBeUndefined();
    },
  },
  {
    member: 'listRiderTexts',
    leaks: "every one of another athlete's documents, notes or goals",
    async run(store, mine) {
      await expect(store.listRiderTexts(mine.owner, 'document')).resolves.toStrictEqual([
        mine.document,
      ]);
      await expect(store.listRiderTexts(mine.owner, 'goal')).resolves.toStrictEqual([mine.goal]);
      await expect(store.listRiderTexts(mine.owner, 'note')).resolves.toStrictEqual([mine.note]);
    },
  },
  {
    member: 'listTrustedDeviceKeys',
    leaks:
      "another athlete's admitted keys — a sync of mine would then take a record one of their devices signed as mine",
    async run(store, mine) {
      await expect(store.listTrustedDeviceKeys(mine.owner)).resolves.toStrictEqual([
        mine.trustedKey,
      ]);
    },
  },
  {
    member: 'getWorldCorridor',
    leaks:
      "the map features around another athlete's route — buildings and paths that outline where they ride from",
    async run(store, mine, theirs) {
      await expect(store.getWorldCorridor(mine.owner, theirs.route.id)).resolves.toBeUndefined();
      const read = await store.getWorldCorridor(mine.owner, mine.route.id);
      expect(read?.owner).toBe(mine.owner);
      expect(read?.routeId).toBe(mine.route.id);
      // The features themselves, decoded, are mine: a read that matched the
      // row and handed back another's blob would pass on the key fields.
      expect(read && (await unpackWorldCorridorFeatures(read.features))).toStrictEqual(
        worldCorridorFeaturesFor(mine.owner),
      );
      // #2293, ADR 0064 D-2.2: a built-in circuit's corridor is kept under a
      // key every athlete shares, so the owner filter is all that keeps
      // another athlete's — read round THEIR privacy zones — from being mine.
      const circuit = await store.getWorldCorridor(mine.owner, SCOPING_CIRCUIT);
      expect(circuit?.owner).toBe(mine.owner);
      expect(circuit?.routeDigest).toBe(mine.circuitCorridor.routeDigest);
      expect(circuit?.routeDigest).not.toBe(theirs.circuitCorridor.routeDigest);
      expect(circuit && (await unpackWorldCorridorFeatures(circuit.features))).toStrictEqual(
        await unpackWorldCorridorFeatures(mine.circuitCorridor.features),
      );
      // #2361, ADR 0065 D-2.4: a built-in level's corridor is never kept. Mine
      // was refused, and theirs, offered under the same key, is not mine to
      // read — nor anyone's.
      expect(mine.levelCorridorRefusal).toBeInstanceOf(StoreValidationError);
      expect(theirs.levelCorridorRefusal).toBeInstanceOf(StoreValidationError);
      await expect(store.getWorldCorridor(mine.owner, SCOPING_LEVEL)).resolves.toBeUndefined();
      await expect(store.getWorldCorridor(theirs.owner, SCOPING_LEVEL)).resolves.toBeUndefined();
    },
  },
  {
    member: 'deleteWorldCorridor',
    leaks: "the deletion of the map features kept around another athlete's route",
    async run(store, mine, theirs) {
      await store.deleteWorldCorridor(mine.owner, theirs.route.id);
      await expect(store.getWorldCorridor(theirs.owner, theirs.route.id)).resolves.toBeDefined();
    },
  },
  {
    member: 'getRiddenBlock',
    leaks:
      "the map features of a block another athlete's open-world ride read — which blocks they have ridden says where they ride",
    async run(store, mine, theirs) {
      await expect(
        store.getRiddenBlock(mine.owner, theirs.riddenBlock.block),
      ).resolves.toBeUndefined();
      const read = await store.getRiddenBlock(mine.owner, mine.riddenBlock.block);
      expect(read?.owner).toBe(mine.owner);
      expect(read && (await unpackWorldCorridorFeatures(read.features))).toStrictEqual(
        await unpackWorldCorridorFeatures(mine.riddenBlock.features),
      );
      // The block every athlete rode: the owner half of the key is all that
      // keeps theirs, read round where THEY ride, from being mine.
      const shared = await store.getRiddenBlock(mine.owner, SCOPING_BLOCK);
      expect(shared?.owner).toBe(mine.owner);
      expect(shared?.archive.identity).toBe(mine.sharedBlock.archive.identity);
      expect(shared?.archive.identity).not.toBe(theirs.sharedBlock.archive.identity);
      expect(shared && (await unpackWorldCorridorFeatures(shared.features))).toStrictEqual(
        await unpackWorldCorridorFeatures(mine.sharedBlock.features),
      );
    },
  },
  {
    member: 'markRiddenBlock',
    leaks:
      "another athlete's ridden block kept past its eviction, or a block of theirs said to exist by the answer",
    async run(store, mine, theirs) {
      await expect(
        store.markRiddenBlock(mine.owner, theirs.riddenBlock.block, '2099-01-01T00:00:00.000Z'),
      ).resolves.toBe(false);
      await expect(
        store.markRiddenBlock(mine.owner, SCOPING_BLOCK, '2099-01-01T00:00:00.000Z'),
      ).resolves.toBe(true);
      const theirShared = await store.getRiddenBlock(theirs.owner, SCOPING_BLOCK);
      expect(theirShared?.riddenAt).toBe(theirs.sharedBlock.riddenAt);
      const theirOwn = await store.getRiddenBlock(theirs.owner, theirs.riddenBlock.block);
      expect(theirOwn?.riddenAt).toBe(theirs.riddenBlock.riddenAt);
    },
  },
  {
    member: 'getWorkoutGoals',
    leaks:
      "another athlete's workout goals — a heart-rate hold of mine would then be bounded by the range somebody else chose",
    async run(store, mine) {
      await expect(store.getWorkoutGoals(mine.owner)).resolves.toStrictEqual({
        status: 'kept',
        record: mine.workoutGoals,
      });
    },
  },
  {
    member: 'deleteWorkoutGoals',
    leaks: "the deletion of another athlete's workout goals",
    async run(store, mine, theirs) {
      // Mine go; theirs stay. The world is shared and this runs twice, so
      // mine are put back afterwards.
      await expect(store.deleteWorkoutGoals(mine.owner)).resolves.toBe(true);
      await expect(store.getWorkoutGoals(mine.owner)).resolves.toStrictEqual({ status: 'none' });
      await expect(store.getWorkoutGoals(theirs.owner)).resolves.toStrictEqual({
        status: 'kept',
        record: theirs.workoutGoals,
      });
      await store.putWorkoutGoals(mine.workoutGoals);
    },
  },
  {
    member: 'listRiderTextKeys',
    leaks: "the keys of another athlete's documents or notes — which rides they wrote about",
    async run(store, mine) {
      await expect(store.listRiderTextKeys(mine.owner, 'document')).resolves.toStrictEqual([
        mine.document.key,
      ]);
      await expect(store.listRiderTextKeys(mine.owner, 'note')).resolves.toStrictEqual([
        mine.note.key,
      ]);
    },
  },
  {
    member: 'deleteRiderText',
    leaks: "another athlete's goals or documents, deleted by a rider who deleted their own",
    async run(store, mine, theirs) {
      await expect(
        store.deleteRiderText(mine.owner, 'document', theirs.document.key),
      ).resolves.toBe(false);
      // Mine go; theirs, under the same key, stay.
      // The world is shared by every probe and this one runs twice, so mine
      // are put back afterwards.
      await expect(store.deleteRiderText(mine.owner, 'goal', 'goals')).resolves.toBe(true);
      await expect(store.getRiderText(theirs.owner, 'goal', 'goals')).resolves.toStrictEqual(
        theirs.goal,
      );
      await store.putRiderText(mine.goal);
      await expect(store.listRiderTexts(theirs.owner, 'document')).resolves.toStrictEqual([
        theirs.document,
      ]);
    },
  },
];

/**
 * Every member of `ActivityStore` whose first parameter is named `owner`.
 *
 * @throws if a member's source cannot be parsed — see the fail-closed note in
 * this file's header.
 */
function ownerScopedMembers(): readonly string[] {
  const prototype = ActivityStore.prototype as unknown as Record<string, unknown>;
  const scoped: string[] = [];
  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === 'constructor') {
      continue;
    }
    const value = Object.getOwnPropertyDescriptor(prototype, key)?.value as unknown;
    if (typeof value !== 'function') {
      continue;
    }
    const source = String(value);
    const parameters = /^(?:async\s+)?[\w$#]+\s*\(([^)]*)\)/.exec(source)?.[1];
    if (parameters === undefined) {
      throw new Error(
        `cannot read the parameters of ActivityStore.${key} — the scoping enumeration ` +
          `cannot be trusted, so it fails rather than treating the member as unscoped`,
      );
    }
    const first =
      parameters
        .split(',')[0]
        ?.trim()
        .split(/[=\s:]/)[0] ?? '';
    if (first === 'owner') {
      scoped.push(key);
    }
  }
  return scoped;
}

describe('the athlete-scoped surface is enumerated from the store, not written down', () => {
  it('finds members at all', () => {
    // The vacuous pass this whole file is built to avoid: a derivation that
    // silently returns nothing would make every assertion below pass.
    expect(ownerScopedMembers().length).toBeGreaterThan(20);
  });

  it('has a probe for every scoped member', () => {
    const probed = new Set(PROBES.map((probe) => probe.member));
    const unprobed = ownerScopedMembers().filter((member) => !probed.has(member));
    expect(
      unprobed,
      'a new athlete-scoped member needs a scoping probe in this file',
    ).toStrictEqual([]);
  });

  it('has no stale probe', () => {
    // The `.spdx-exempt` rule, applied here: an assertion that has stopped
    // meaning something stops the build rather than sitting there unread.
    const scoped = new Set(ownerScopedMembers());
    const stale = PROBES.map((probe) => probe.member).filter((member) => !scoped.has(member));
    expect(stale, 'this probe names a member that no longer takes `owner`').toStrictEqual([]);
  });

  it('names exactly one probe per member', () => {
    const seen = new Set<string>();
    const duplicated = PROBES.map((probe) => probe.member).filter((member) => {
      if (seen.has(member)) {
        return true;
      }
      seen.add(member);
      return false;
    });
    expect(duplicated).toStrictEqual([]);
  });

  it('says what each one would leak', () => {
    expect(PROBES.filter((probe) => probe.leaks.trim().length < 20)).toStrictEqual([]);
  });
});

describe('no athlete-scoped call crosses athletes', () => {
  let harness: StoreHarness;
  let worlds: Map<AthleteId, World>;

  beforeEach(async () => {
    resetFixtureIds();
    harness = createStoreHarness();
    databaseName = harness.databaseName;
    await seedAthletes(harness);
    worlds = new Map();
    for (const athlete of ATHLETES) {
      worlds.set(athlete, await seedWorld(harness, athlete));
    }
  });

  afterEach(async () => {
    await harness.destroy();
  });

  // Read through a connection the writes never touched — docs/agents/quality-gate.md section 5's
  // "wrong harness" cause. A probe served by the writing handle would be
  // asserting against the objects it just constructed.
  it.each(PROBES.map((probe) => [probe.member, probe] as const))(
    '%s does not leak',
    async (_member, probe) => {
      const a = worlds.get(ATHLETE_A);
      const b = worlds.get(ATHLETE_B);
      const c = worlds.get(ATHLETE_C);
      expect(a && b && c).toBeTruthy();
      if (a === undefined || b === undefined || c === undefined) {
        return;
      }
      // Both of the other two, not just one: with a single other athlete,
      // "excluded B" and "returned everything I am entitled to" are the same
      // answer, which is the reason `seedAthletes` seeds three.
      await harness.read(async (store) => probe.run(store, a, b));
      await harness.read(async (store) => probe.run(store, a, c));
    },
  );
});
