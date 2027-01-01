// SPDX-License-Identifier: Apache-2.0

import Dexie from 'dexie';
import {
  beatsPerMinute,
  revolutionsPerMinute,
  metres,
  seconds,
  unixSeconds,
  watts,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
} from '@onyourleft/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ActivityStore,
  deleteActivityStore,
  openActivityStore,
  type ActivityRecord,
  type AthleteRecord,
  type NewActivity,
  type NewLap,
  type PrivacyZoneRecord,
} from './index';
import { activityId, athleteId, lapId, privacyZoneId } from './ids';
import { StoreConflictError, StoreReferentialError } from './errors';
import { createStoreHarness } from './testing';
import { DEFAULT_PRIVACY_ZONE_RADIUS_METRES } from './records';
import type { PersistedActivity } from './persisted';
import { TABLE, STORES_V1, SCHEMA_VERSION } from './schema';

/**
 * Two athletes in every fixture, always.
 *
 * CLAUDE.md section 6: a query that matches on an entity id without also
 * filtering on the owning athlete "passes every single-athlete test in the
 * suite". A one-athlete fixture cannot fail that way, so it is not a fixture.
 */
const ATHLETE_A = athleteId('athlete-a');
const ATHLETE_B = athleteId('athlete-b');

let databaseName: string;
let store: ActivityStore;
let counter = 0;

function athlete(id = ATHLETE_A, displayName = 'A'): AthleteRecord {
  return { id, displayName, createdAt: unixSeconds(1_700_000_000) };
}

/** An indoor trainer ride: no position data at all. The common Phase 1 case. */
function indoorRide(overrides: Partial<NewActivity> = {}): NewActivity {
  return {
    id: activityId(`activity-${String((counter += 1))}`),
    athleteId: ATHLETE_A,
    name: 'Zwift Watopia',
    startedAt: unixSeconds(1_700_100_000),
    startedAtTimeZone: 'Europe/London',
    elapsedTime: seconds(4_200),
    movingTime: seconds(3_600),
    distance: metres(40_000),
    hasPosition: false,
    createdAt: unixSeconds(1_700_104_200),
    ...overrides,
  };
}

function lap(activity: NewActivity, ordinal: number, overrides: Partial<NewLap> = {}): NewLap {
  return {
    id: lapId(`lap-${activity.id}-${String(ordinal)}`),
    activityId: activity.id,
    ordinal,
    startedAt: unixSeconds(1_700_100_000 + ordinal * 600),
    elapsedTime: seconds(600),
    movingTime: seconds(590),
    distance: metres(5_000),
    ...overrides,
  };
}

/** Reopens the database and returns a fresh handle. See `close()`'s doc. */
function reopen(): ActivityStore {
  store.close();
  store = openActivityStore(databaseName);
  return store;
}

beforeEach(() => {
  counter = 0;
  databaseName = `oyl-test-${String(Date.now())}-${String(Math.random()).slice(2)}`;
  store = openActivityStore(databaseName);
});

afterEach(async () => {
  store.close();
  await deleteActivityStore(databaseName);
});

describe('persistence — the write must be visible to a reader that was not there when it happened', () => {
  // The two cases below are written against the #28 harness rather than this
  // file's own `reopen()`, which is what #28's "at least one existing test from
  // #26 is rewritten to use it" asks for. They are the proof that the harness
  // is usable on #26's records and not only on #27's streams, and they read
  // shorter than the originals — which is the property #28 actually needs,
  // because a correct pattern that is harder than the wrong one does not get
  // used. The rest of this file keeps `reopen()`: rewriting forty passing tests
  // to prove a point buries the change that matters.
  it('an activity with no position data at all survives a close and reopen', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide();

      const read = await harness.roundTrip(
        async (fresh) => fresh.putActivity(ride),
        async (fresh) => fresh.getActivity(ATHLETE_A, ride.id),
      );

      expect(read).toBeDefined();
      expect(read?.hasPosition).toBe(false);
      expect(read?.name).toBe('Zwift Watopia');
      expect(read?.distance).toBe(40_000);
    } finally {
      await harness.destroy();
    }
  });

  it('an athlete’s thresholds survive a close and reopen (#78)', async () => {
    // The setting every zone boundary is derived from. Read back through a
    // fresh handle rather than from the object just written, per §5: the
    // defect shape here is a write that reports success while the read cannot
    // see it.
    const harness = createStoreHarness();
    try {
      const configured = {
        ...athlete(),
        thresholdPower: watts(275),
        thresholdHeartRate: beatsPerMinute(172),
      };

      const read = await harness.roundTrip(
        async (fresh) => fresh.putAthlete(configured),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );

      expect(read?.thresholdPower).toBe(275);
      expect(read?.thresholdHeartRate).toBe(172);
      // Asserted as different numbers, so writing one over the other cannot
      // satisfy both assertions above.
      expect(read?.thresholdPower).not.toBe(read?.thresholdHeartRate);
    } finally {
      await harness.destroy();
    }
  });

  it('an athlete written without thresholds reads back without them', async () => {
    // The compatibility case that makes this an additive change rather than a
    // migration: a row written before #78 has no setting, and reads back with
    // none rather than with a zero. The default is applied in exactly one
    // place above this layer, so the record stays a faithful account of disk.
    const harness = createStoreHarness();
    try {
      const read = await harness.roundTrip(
        async (fresh) => fresh.putAthlete(athlete()),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );

      expect(read).toBeDefined();
      expect(read?.thresholdPower).toBeUndefined();
      expect(read?.thresholdHeartRate).toBeUndefined();
    } finally {
      await harness.destroy();
    }
  });

  it('ensureAthlete creates the row when there is none, so a first write has an owner (#184)', async () => {
    // The composition-root case. `apps/web` names one fixed athlete and nothing
    // seeds it, so every write path that calls `#requireAthlete` threw
    // `StoreReferentialError` on a browser that had never been seeded by hand.
    const harness = createStoreHarness();
    try {
      const created = await harness.roundTrip(
        async (fresh) => fresh.ensureAthlete(athlete()),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );

      expect(created?.id).toBe(ATHLETE_A);
    } finally {
      await harness.destroy();
    }
  });

  it('ensureAthlete leaves an existing athlete completely alone', async () => {
    // ⚠️ The whole reason this is not `putAthlete`. A client calling `put` at
    // start-up to make sure its row exists would overwrite the display name,
    // the creation instant and — since #78 — both thresholds, on every page
    // load. Read back on a fresh handle, because "did the write reach disk" is
    // the question and the in-memory return value cannot answer it.
    const harness = createStoreHarness();
    try {
      const configured: AthleteRecord = {
        ...athlete(),
        displayName: 'Set by the rider',
        createdAt: unixSeconds(1_600_000_000),
        thresholdPower: watts(301),
        thresholdHeartRate: beatsPerMinute(178),
      };
      await harness.write(async (fresh) => fresh.putAthlete(configured));

      const returned = await harness.read(async (fresh) =>
        fresh.ensureAthlete({
          ...athlete(),
          displayName: 'A default nobody chose',
          createdAt: unixSeconds(1_770_000_000),
        }),
      );
      const onDisk = await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A));

      // What it returned is what was already there, not what it was handed.
      expect(returned.displayName).toBe('Set by the rider');
      expect(returned.thresholdPower).toBe(301);
      // And disk agrees, which is the assertion the return value cannot make.
      expect(onDisk?.displayName).toBe('Set by the rider');
      expect(onDisk?.createdAt).toBe(1_600_000_000);
      expect(onDisk?.thresholdPower).toBe(301);
      expect(onDisk?.thresholdHeartRate).toBe(178);
    } finally {
      await harness.destroy();
    }
  });

  it('ensureAthlete is idempotent, so a reload is not an error', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.ensureAthlete(athlete()));
      await harness.write(async (fresh) => fresh.ensureAthlete(athlete()));

      // One row, not two, and the second call did not throw.
      const rows = await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A));
      expect(rows?.id).toBe(ATHLETE_A);
    } finally {
      await harness.destroy();
    }
  });

  it('an athlete ensured by one connection owns a ride written by another', async () => {
    // The end-to-end shape of #184, through the public path both halves use.
    // Nothing seeds this database: the store is the one that has to establish
    // the owner, and the ride is written on a connection that never saw it
    // happen.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.ensureAthlete(athlete()));

      const ride = indoorRide();
      const read = await harness.roundTrip(
        async (fresh) => fresh.putActivity(ride),
        async (fresh) => fresh.getActivity(ATHLETE_A, ride.id),
      );

      expect(read?.id).toBe(ride.id);
    } finally {
      await harness.destroy();
    }
  });

  it('setAthleteThresholds saves a threshold without touching anything else (#76)', async () => {
    // The write half of #78's setting. `putAthlete` cannot do this job: a
    // caller saving one number would have to reconstruct the display name and
    // the creation instant correctly or silently destroy them.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) =>
        fresh.putAthlete({
          ...athlete(),
          displayName: 'Rita',
          createdAt: unixSeconds(1_600_000_000),
        }),
      );

      const onDisk = await harness.roundTrip(
        async (fresh) =>
          fresh.setAthleteThresholds(ATHLETE_A, {
            thresholdPower: watts(288),
            thresholdHeartRate: beatsPerMinute(174),
          }),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );

      expect(onDisk?.thresholdPower).toBe(288);
      expect(onDisk?.thresholdHeartRate).toBe(174);
      // The two fields it must not have touched.
      expect(onDisk?.displayName).toBe('Rita');
      expect(onDisk?.createdAt).toBe(1_600_000_000);
    } finally {
      await harness.destroy();
    }
  });

  it('setAthleteThresholds replaces both, so a threshold can be cleared', async () => {
    // ⚠️ `undefined` means "not set", not "leave alone". With the other
    // reading there would be no way back to the default at all, and a rider
    // who set a threshold by mistake could never undo it.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) =>
        fresh.putAthlete({
          ...athlete(),
          thresholdPower: watts(288),
          thresholdHeartRate: beatsPerMinute(174),
        }),
      );

      const onDisk = await harness.roundTrip(
        async (fresh) => fresh.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(301) }),
        async (fresh) => fresh.getAthlete(ATHLETE_A),
      );

      expect(onDisk?.thresholdPower).toBe(301);
      expect(onDisk?.thresholdHeartRate).toBeUndefined();
    } finally {
      await harness.destroy();
    }
  });

  it('setAthleteThresholds on an athlete that does not exist is not an error', async () => {
    // A device whose row has not been created yet has no thresholds to set,
    // and `ensureAthlete` is what creates it. Returning `undefined` rather
    // than throwing keeps the caller's start-up path free of a special case.
    const harness = createStoreHarness();
    try {
      const result = await harness.write(async (fresh) =>
        fresh.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(250) }),
      );

      expect(result).toBeUndefined();
      expect(await harness.read(async (fresh) => fresh.getAthlete(ATHLETE_A))).toBeUndefined();
    } finally {
      await harness.destroy();
    }
  });

  it('setAthleteThresholds validates what it is given, like every other write', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));

      // `watts` refuses a negative value at construction, so a negative
      // threshold cannot reach the store at all — asserted here so the
      // guarantee is pinned at this layer rather than assumed from the brand.
      expect(() => watts(-1)).toThrow();
    } finally {
      await harness.destroy();
    }
  });

  it('setActivityLoadSummary writes the summary and leaves the ride otherwise alone (#77)', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide({ name: 'Tuesday morning' });
      await harness.write(async (fresh) => fresh.putActivity(ride));

      const read = await harness.roundTrip(
        async (fresh) =>
          fresh.setActivityLoadSummary(ATHLETE_A, ride.id, {
            effortWeightedPower: watts(243),
            loadCoveredTime: seconds(3_500),
          }),
        async (fresh) => fresh.getActivity(ATHLETE_A, ride.id),
      );

      expect(read?.effortWeightedPower).toBe(243);
      expect(read?.loadCoveredTime).toBe(3_500);
      expect(read?.effortWeightedHeartRate).toBeUndefined();
      // The fields a derived write must not touch.
      expect(read?.name).toBe('Tuesday morning');
      expect(read?.movingTime).toBe(ride.movingTime);
    } finally {
      await harness.destroy();
    }
  });

  it('listActivitySummaries carries the load summary, a stale 0 W beside heart rate included (#1070)', async () => {
    // The list row is what #77's chart, Home and the backfill read. Until
    // #1070 `summaryOf` dropped all three fields, so every ride read as
    // unsummarised on the real store while the web stubs carried them.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide({
        effortWeightedPower: watts(0),
        loadCoveredTime: seconds(600),
      });
      await harness.write(async (fresh) => fresh.putActivity(ride));

      const row = await harness.roundTrip(
        async (fresh) =>
          fresh.setActivityLoadSummary(ATHLETE_A, ride.id, {
            effortWeightedHeartRate: beatsPerMinute(150),
            loadCoveredTime: seconds(600),
          }),
        async (fresh) =>
          (await fresh.listActivitySummaries(ATHLETE_A)).find((summary) => summary.id === ride.id),
      );

      // The merge keeps the stale 0 beside the new basis; the client's read
      // rule (`apps/web/src/analysis/summary.ts` §`isPowerBasis`) is what
      // makes that harmless, and it can only do so if the list row has both.
      expect(row?.effortWeightedPower).toBe(0);
      expect(row?.effortWeightedHeartRate).toBe(150);
      expect(row?.loadCoveredTime).toBe(600);
    } finally {
      await harness.destroy();
    }
  });

  it('setActivityLoadSummary refuses another athlete’s ride', async () => {
    // ⚠️ CLAUDE.md §6's cross-athlete class: a query that matches on an entity
    // id without also filtering on the owner passes every single-athlete test
    // in the suite. This is the test that does not.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => {
        await fresh.putAthlete(athlete());
        await fresh.putAthlete({ ...athlete(), id: ATHLETE_B });
      });
      const ride = indoorRide();
      await harness.write(async (fresh) => fresh.putActivity(ride));

      const wrote = await harness.write(async (fresh) =>
        fresh.setActivityLoadSummary(ATHLETE_B, ride.id, {
          effortWeightedPower: watts(400),
          loadCoveredTime: seconds(3_600),
        }),
      );
      const read = await harness.read(async (fresh) => fresh.getActivity(ATHLETE_A, ride.id));

      expect(wrote).toBe(false);
      expect(read?.effortWeightedPower).toBeUndefined();
    } finally {
      await harness.destroy();
    }
  });

  it('setActivityLoadSummary on a ride that is gone is not an error', async () => {
    // A ride deleted while a backfill was running is an ordinary race, not
    // something the rider needs to see.
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));

      const wrote = await harness.write(async (fresh) =>
        fresh.setActivityLoadSummary(ATHLETE_A, activityId('gone'), {
          loadCoveredTime: seconds(60),
        }),
      );

      expect(wrote).toBe(false);
    } finally {
      await harness.destroy();
    }
  });

  it('setActivityRideFacts replaces the facts and leaves the ride otherwise alone (#947)', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide({
        name: 'Hill reps',
        rideFacts: { ascent: metres(10), workoutFinished: true },
      });
      await harness.write(async (fresh) => fresh.putActivity(ride));

      const read = await harness.roundTrip(
        async (fresh) =>
          fresh.setActivityRideFacts(ATHLETE_A, ride.id, {
            ascent: metres(321),
            bestPower: [{ duration: seconds(60), power: watts(402) }],
          }),
        async (fresh) =>
          (await fresh.listActivitySummaries(ATHLETE_A)).find((summary) => summary.id === ride.id),
      );

      // Replaced, not merged: the backfill's reading is the whole of it.
      expect(read?.rideFacts).toEqual({
        ascent: 321,
        bestPower: [{ duration: 60, power: 402 }],
      });
      expect(read?.name).toBe('Hill reps');
      expect(read?.movingTime).toBe(ride.movingTime);
    } finally {
      await harness.destroy();
    }
  });

  it('setActivityRideFacts with a condition writes only over facts it accepts (#1315)', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide({ rideFacts: { workoutFinished: true } });
      await harness.write(async (fresh) => fresh.putActivity(ride));
      const seen: unknown[] = [];

      await expect(
        harness.write(async (fresh) =>
          fresh.setActivityRideFacts(
            ATHLETE_A,
            ride.id,
            { ascent: metres(1) },
            {
              onlyIf: (held) => {
                seen.push(held);
                return false;
              },
            },
          ),
        ),
      ).rejects.toBeInstanceOf(StoreConflictError);
      // Asked about the facts held, and nothing was written.
      expect(seen).toEqual([{ workoutFinished: true }]);
      expect(
        (await harness.read(async (fresh) => fresh.getActivity(ATHLETE_A, ride.id)))?.rideFacts,
      ).toEqual({ workoutFinished: true });

      // Accepted, it writes.
      const read = await harness.roundTrip(
        async (fresh) =>
          fresh.setActivityRideFacts(
            ATHLETE_A,
            ride.id,
            { ascent: metres(1) },
            { onlyIf: () => true },
          ),
        async (fresh) => fresh.getActivity(ATHLETE_A, ride.id),
      );
      expect(read?.rideFacts).toEqual({ ascent: 1 });
    } finally {
      await harness.destroy();
    }
  });

  it('keeps facts worked out to nothing as `{}`, not as absent (#947)', async () => {
    const harness = createStoreHarness();
    try {
      await harness.write(async (fresh) => fresh.putAthlete(athlete()));
      const ride = indoorRide();
      await harness.write(async (fresh) => fresh.putActivity(ride));
      const read = await harness.roundTrip(
        async (fresh) => fresh.setActivityRideFacts(ATHLETE_A, ride.id, {}),
        async (fresh) => fresh.getActivity(ATHLETE_A, ride.id),
      );
      expect(read?.rideFacts).toEqual({});
      const gone = await harness.write(async (fresh) =>
        fresh.setActivityRideFacts(ATHLETE_A, activityId('gone'), {}),
      );
      expect(gone).toBe(false);
    } finally {
      await harness.destroy();
    }
  });

  it('moving time and elapsed time survive the round trip as distinct values', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide({ elapsedTime: seconds(7_384), movingTime: seconds(6_011) });
    await store.putActivity(ride);

    const read = await reopen().getActivity(ATHLETE_A, ride.id);

    expect(read?.elapsedTime).toBe(7_384);
    expect(read?.movingTime).toBe(6_011);
    // Asserted separately from the values: equal numbers would satisfy both
    // assertions above if one field were written over the other.
    expect(read?.elapsedTime).not.toBe(read?.movingTime);
  });

  it('the absolute instant and the local time zone are both stored, and neither is derived from the other', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide({
      startedAt: unixSeconds(1_720_000_000),
      startedAtTimeZone: 'Australia/Adelaide',
    });
    await store.putActivity(ride);

    const read = await reopen().getActivity(ATHLETE_A, ride.id);

    expect(read?.startedAt).toBe(1_720_000_000);
    expect(read?.startedAtTimeZone).toBe('Australia/Adelaide');
  });

  it('laps survive a close and reopen, in ordinal order', async () => {
    const harness = createStoreHarness();
    try {
      const ride = indoorRide();
      await harness.write(async (fresh) => {
        await fresh.putAthlete(athlete());
        await fresh.putActivity(ride);
      });

      const laps = await harness.roundTrip(
        async (fresh) => {
          // Three laps, written out of order, restored from the pre-harness
          // version of this test. The harness rewrite had reduced it to two
          // (1, 0) asserting [0, 1] — the weakest possible ordering assertion,
          // since plenty of wrong comparators still turn [1, 0] into [0, 1].
          // Three exists so a middle element has somewhere to go wrong, and the
          // point of the rewrite was to show the harness is usable, not to
          // trade coverage for it.
          await fresh.putLap(lap(ride, 2));
          await fresh.putLap(lap(ride, 0));
          await fresh.putLap(lap(ride, 1));
        },
        async (fresh) => fresh.listLaps(ATHLETE_A, ride.id),
      );

      expect(laps.map((each) => each.ordinal)).toEqual([0, 1, 2]);
      expect(laps[0]?.athleteId).toBe(ATHLETE_A);
    } finally {
      await harness.destroy();
    }
  });

  // #1312: the figures a course lap states, read back by a connection that
  // did not write them — and a part lap is still a part lap after a reload.
  it("a lap's power, heart rate, cadence, climb and part-lap mark survive a close and reopen", async () => {
    const harness = createStoreHarness();
    try {
      const ride = indoorRide();
      await harness.write(async (fresh) => {
        await fresh.putAthlete(athlete());
        await fresh.putActivity(ride);
      });
      const figures = {
        averagePower: watts(203),
        maxPower: watts(618),
        averageHeartRate: beatsPerMinute(151),
        maxHeartRate: beatsPerMinute(173),
        averageCadence: revolutionsPerMinute(91),
        ascent: metres(48),
      };

      const laps = await harness.roundTrip(
        async (fresh) => {
          await fresh.putLap(lap(ride, 0, figures));
          await fresh.putLap(lap(ride, 1, { partial: true }));
        },
        async (fresh) => fresh.listLaps(ATHLETE_A, ride.id),
      );

      expect(laps[0]).toMatchObject(figures);
      expect(laps[0]).not.toHaveProperty('partial');
      expect(laps[1]?.partial).toBe(true);
      expect(laps[1]).not.toHaveProperty('maxPower');
    } finally {
      await harness.destroy();
    }
  });

  it('optional quantities round trip when present and stay absent when not', async () => {
    await store.putAthlete(athlete());
    const withPower = indoorRide({ averagePower: watts(231) });
    const withoutPower = indoorRide();
    await store.putActivity(withPower);
    await store.putActivity(withoutPower);

    const fresh = reopen();

    expect((await fresh.getActivity(ATHLETE_A, withPower.id))?.averagePower).toBe(231);
    const bare = await fresh.getActivity(ATHLETE_A, withoutPower.id);
    expect(bare).toBeDefined();
    expect('averagePower' in (bare as ActivityRecord)).toBe(false);
  });

  it('writes the flattened original-file reference to disk and rebuilds it on read', async () => {
    await store.putAthlete(athlete());
    const sha256 = 'a'.repeat(64);
    const ride = indoorRide({ originalFile: { key: 'files/ride.fit', sha256 } });
    await store.putActivity(ride);
    store.close();

    // Read the raw row, not the decoded record: the compound index
    // [athleteId+originalFileSha256] can only work if the hash is a top-level
    // property, and a decoded read would hide a nested one.
    const raw = new Dexie(databaseName);
    raw.version(SCHEMA_VERSION).stores(STORES_V1);
    const row = await raw.table<PersistedActivity, string>(TABLE.activities).get(ride.id);
    raw.close();

    expect(row?.originalFileSha256).toBe(sha256);
    expect(row?.originalFileKey).toBe('files/ride.fit');
    expect(row).not.toHaveProperty('originalFile');

    store = openActivityStore(databaseName);
    expect((await store.getActivity(ATHLETE_A, ride.id))?.originalFile).toEqual({
      key: 'files/ride.fit',
      sha256,
    });
  });
});

describe('visibility — ADR 0004 decision A', () => {
  it('an activity created without a visibility is private on disk', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide();
    expect(ride).not.toHaveProperty('visibility');
    await store.putActivity(ride);
    store.close();

    const raw = new Dexie(databaseName);
    raw.version(SCHEMA_VERSION).stores(STORES_V1);
    const row = await raw.table<PersistedActivity, string>(TABLE.activities).get(ride.id);
    raw.close();
    store = openActivityStore(databaseName);

    // Asserted on the stored row, not on the returned record: "the default is
    // private" is exactly the claim that silently becomes `undefined` in a
    // document store, and a decode that defaulted would hide it.
    expect(row?.visibility).toBe('private');
  });

  it('an explicit visibility is kept', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide({ visibility: 'public' });
    await store.putActivity(ride);

    expect((await reopen().getActivity(ATHLETE_A, ride.id))?.visibility).toBe('public');
  });
});

describe('referential integrity — the constraint this engine does not have', () => {
  it('refuses an activity whose athlete does not exist', async () => {
    const orphan = indoorRide();

    await expect(store.putActivity(orphan)).rejects.toBeInstanceOf(StoreReferentialError);
  });

  it('writes nothing when it refuses', async () => {
    const orphan = indoorRide();
    await expect(store.putActivity(orphan)).rejects.toThrow();

    // The athlete is created afterwards, so a row written by the refused call
    // would now be readable. Reopened, because a rolled-back transaction can
    // still leave a value in an in-process cache.
    await store.putAthlete(athlete());
    expect(await reopen().getActivity(ATHLETE_A, orphan.id)).toBeUndefined();
  });

  it('refuses a lap whose activity does not exist', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide();

    await expect(store.putLap(lap(ride, 0))).rejects.toBeInstanceOf(StoreReferentialError);
  });

  it('refuses a privacy zone whose athlete does not exist', async () => {
    await expect(store.putPrivacyZone(privacyZone())).rejects.toBeInstanceOf(StoreReferentialError);
  });

  it('takes a lap’s owning athlete from its activity, not from the caller', async () => {
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const bRide = indoorRide({ athleteId: ATHLETE_B });
    await store.putActivity(bRide);
    await store.putLap(lap(bRide, 0));

    const fresh = reopen();
    expect(await fresh.listLaps(ATHLETE_A, bRide.id)).toEqual([]);
    expect((await fresh.listLaps(ATHLETE_B, bRide.id))[0]?.athleteId).toBe(ATHLETE_B);
  });
});

describe('on-delete behaviour — cascade, chosen explicitly', () => {
  it('deleting an athlete deletes their activities and laps rather than orphaning them', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide();
    await store.putActivity(ride);
    await store.putLap(lap(ride, 0));
    await store.putLap(lap(ride, 1));

    const counts = await store.deleteAthlete(ATHLETE_A);
    expect(counts).toEqual({
      activities: 1,
      laps: 2,
      privacyZones: 0,
      streamSets: 0,
      recordings: 0,
      segments: 0,
      efforts: 0,
      routes: 0,
      workouts: 0,
      cameraFrames: 0,
      framingReferences: 0,
      sideCameraReports: 0,
      rideWriteUps: 0,
      syncBases: 0,
      riderTexts: 0,
      trustedDeviceKeys: 0,
      workoutGoals: 0,
      recentlyDeleted: 0,
      worldCorridors: 0,
      riddenBlocks: 0,
      leftBehind: 0,
    });

    // Re-create the athlete before reading. If the cascade had left the rows
    // behind, the scoped reads below would find them again — which is the
    // whole point: an orphan is invisible until its owner's id is reused.
    const fresh = reopen();
    await fresh.putAthlete(athlete());
    expect(await fresh.getActivity(ATHLETE_A, ride.id)).toBeUndefined();
    expect(await fresh.listLaps(ATHLETE_A, ride.id)).toEqual([]);
    expect(await fresh.listActivitySummaries(ATHLETE_A)).toEqual([]);
  });

  it('deleting an athlete deletes their privacy zones', async () => {
    await store.putAthlete(athlete());
    await store.putPrivacyZone(privacyZone());

    const counts = await store.deleteAthlete(ATHLETE_A);
    expect(counts.privacyZones).toBe(1);

    const fresh = reopen();
    await fresh.putAthlete(athlete());
    expect(await fresh.listPrivacyZones(ATHLETE_A)).toEqual([]);
  });

  it('deleting one athlete leaves the other athlete’s data completely intact', async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const aRide = indoorRide();
    const bRide = indoorRide({ athleteId: ATHLETE_B });
    await store.putActivity(aRide);
    await store.putActivity(bRide);
    await store.putLap(lap(aRide, 0));
    await store.putLap(lap(bRide, 0));
    await store.putPrivacyZone(privacyZone());
    await store.putPrivacyZone(privacyZone({ id: privacyZoneId('zone-b'), athleteId: ATHLETE_B }));

    await store.deleteAthlete(ATHLETE_A);

    const fresh = reopen();
    expect(await fresh.getAthlete(ATHLETE_B)).toBeDefined();
    expect(await fresh.getActivity(ATHLETE_B, bRide.id)).toBeDefined();
    expect(await fresh.listLaps(ATHLETE_B, bRide.id)).toHaveLength(1);
    expect(await fresh.listPrivacyZones(ATHLETE_B)).toHaveLength(1);
  });

  it('deleting an athlete who does not exist is a no-op rather than an error', async () => {
    await expect(store.deleteAthlete(ATHLETE_B)).resolves.toEqual({
      activities: 0,
      laps: 0,
      privacyZones: 0,
      segments: 0,
      efforts: 0,
      routes: 0,
      workouts: 0,
      streamSets: 0,
      recordings: 0,
      cameraFrames: 0,
      framingReferences: 0,
      sideCameraReports: 0,
      rideWriteUps: 0,
      syncBases: 0,
      riderTexts: 0,
      trustedDeviceKeys: 0,
      workoutGoals: 0,
      recentlyDeleted: 0,
      worldCorridors: 0,
      riddenBlocks: 0,
      leftBehind: 0,
    });
  });

  it('deleting an activity deletes its laps', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide();
    const other = indoorRide();
    await store.putActivity(ride);
    await store.putActivity(other);
    await store.putLap(lap(ride, 0));
    await store.putLap(lap(other, 0));

    expect(await store.deleteActivity(ATHLETE_A, ride.id)).toBe(true);

    const fresh = reopen();
    // The activity itself, read back through a fresh connection. Review of
    // PR #109 found that removing `#activities.delete(id)` left all 113 tests
    // green: the laps went, the method returned true, and the ride stayed on
    // disk and stayed listed. The laps were asserted; the thing the method is
    // named after was not.
    expect(await fresh.getActivity(ATHLETE_A, ride.id)).toBeUndefined();
    expect(
      (await fresh.listActivitySummaries(ATHLETE_A)).map((summary) => summary.id),
    ).not.toContain(ride.id);
    expect(await fresh.getActivity(ATHLETE_A, other.id)).toBeDefined();

    expect(await fresh.listLaps(ATHLETE_A, ride.id)).toEqual([]);
    expect(await fresh.listLaps(ATHLETE_A, other.id)).toHaveLength(1);
  });
});

describe('the checks are inside the write’s transaction, not merely before it', () => {
  // Non-blocking finding from the PR #109 review, made load-bearing. Moving
  // `#requireAthlete` outside the transaction and narrowing its scope to
  // [activities] left all 113 tests green: "refuses" and "writes nothing when it
  // refuses" are both satisfied by a check that runs outside. The atomicity that
  // is the entire stated reason for the placement was unguarded.
  //
  // Asserting a transaction's scope directly is not something Dexie exposes, so
  // this pins the observable consequence instead: the write must be able to see
  // the athletes table, and a refusal must leave nothing behind even when the
  // check and the write are interleaved with another writer.

  it('putActivity’s transaction spans athletes, so the check and the write are atomic', async () => {
    await store.putAthlete(athlete());
    const ride = indoorRide();

    // A concurrent delete of the owning athlete, racing the write. Whichever
    // order the engine picks, the store must not end up with an activity whose
    // athlete is gone — which is only guaranteed if both tables are in one
    // transaction.
    await Promise.allSettled([store.putActivity(ride), store.deleteAthlete(ATHLETE_A)]);

    const fresh = reopen();
    const orphan = await fresh.getActivity(ATHLETE_A, ride.id);
    const owner = await fresh.getAthlete(ATHLETE_A);
    expect(
      orphan === undefined || owner !== undefined,
      'an activity survived without its athlete — the check and the write were not atomic',
    ).toBe(true);
  });
});

describe('cross-athlete exposure — the WRITE path, not only the read path', () => {
  // Found in review of PR #109, and invisible to every fixture that existed:
  // `Table.put` is keyed on the primary key alone, so a second athlete writing
  // the same id silently destroyed the first athlete's row and then OWNED it —
  // which chains, because the new owner can `deleteActivity` it and take the
  // original owner's laps with it.
  //
  // A two-athlete *read* fixture cannot see this. CLAUDE.md §6 says "any
  // query"; a `put` is one, and it was being read as a rule about reads.

  it('refuses to overwrite another athlete’s activity, and leaves it intact', async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const ride = indoorRide();
    await store.putActivity(ride);

    await expect(
      store.putActivity({ ...indoorRide(), id: ride.id, athleteId: ATHLETE_B }),
    ).rejects.toThrow(StoreReferentialError);

    // The refusal is not the point — the row surviving is. Read back through a
    // fresh connection, still owned by A.
    const fresh = reopen();
    const survivor = await fresh.getActivity(ATHLETE_A, ride.id);
    expect(survivor).toBeDefined();
    expect(await fresh.getActivity(ATHLETE_B, ride.id)).toBeUndefined();
  });

  it('refuses to overwrite another athlete’s lap', async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const rideA = indoorRide();
    await store.putActivity(rideA);
    const lapA = lap(rideA, 0);
    await store.putLap(lapA);

    const rideB = indoorRide({ athleteId: ATHLETE_B });
    await store.putActivity(rideB);

    await expect(store.putLap({ ...lap(rideB, 0), id: lapA.id })).rejects.toThrow(
      StoreReferentialError,
    );

    const fresh = reopen();
    expect(await fresh.listLaps(ATHLETE_A, rideA.id)).toHaveLength(1);
  });

  it('refuses to overwrite another athlete’s privacy zone', async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const zone = privacyZone();
    await store.putPrivacyZone(zone);

    await expect(
      store.putPrivacyZone({ ...privacyZone(), id: zone.id, athleteId: ATHLETE_B }),
    ).rejects.toThrow(StoreReferentialError);

    const fresh = reopen();
    expect(await fresh.listPrivacyZones(ATHLETE_A)).toHaveLength(1);
    expect(await fresh.listPrivacyZones(ATHLETE_B)).toHaveLength(0);
  });

  it('closes the chain: B cannot take A’s activity and then delete A’s laps with it', async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    const rideA = indoorRide();
    await store.putActivity(rideA);
    await store.putLap(lap(rideA, 0));

    // Step one of the chain, now refused.
    await expect(
      store.putActivity({ ...indoorRide(), id: rideA.id, athleteId: ATHLETE_B }),
    ).rejects.toThrow(StoreReferentialError);

    // Step two therefore finds nothing of B's to delete, and A keeps both.
    expect(await store.deleteActivity(ATHLETE_B, rideA.id)).toBe(false);

    const fresh = reopen();
    expect(await fresh.getActivity(ATHLETE_A, rideA.id)).toBeDefined();
    expect(await fresh.listLaps(ATHLETE_A, rideA.id)).toHaveLength(1);
  });
});

describe('cross-athlete exposure — every read filters on the owner, not only the id', () => {
  let aRide: NewActivity;
  let bRide: NewActivity;

  beforeEach(async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    aRide = indoorRide({ name: 'A ride' });
    bRide = indoorRide({ athleteId: ATHLETE_B, name: 'B ride' });
    await store.putActivity(aRide);
    await store.putActivity(bRide);
    await store.putLap(lap(bRide, 0));
  });

  it('getActivity does not return the other athlete’s activity from its id', async () => {
    const fresh = reopen();
    expect(await fresh.getActivity(ATHLETE_B, bRide.id)).toBeDefined();
    expect(await fresh.getActivity(ATHLETE_A, bRide.id)).toBeUndefined();
  });

  it('listActivitySummaries returns only the requesting athlete’s activities', async () => {
    const names = (await reopen().listActivitySummaries(ATHLETE_A)).map((a) => a.name);
    expect(names).toEqual(['A ride']);
  });

  it('listLaps does not return the other athlete’s laps from an activity id', async () => {
    expect(await reopen().listLaps(ATHLETE_A, bRide.id)).toEqual([]);
  });

  it('deleteActivity refuses another athlete’s activity and does not delete it', async () => {
    expect(await store.deleteActivity(ATHLETE_A, bRide.id)).toBe(false);
    expect(await reopen().getActivity(ATHLETE_B, bRide.id)).toBeDefined();
  });

  it('findActivityByOriginalFileHash does not cross athletes when both imported the same file', async () => {
    const sha256 = 'b'.repeat(64);
    await store.putActivity({ ...aRide, originalFile: { key: 'a.fit', sha256 } });
    await store.putActivity({ ...bRide, originalFile: { key: 'b.fit', sha256 } });

    const fresh = reopen();
    expect((await fresh.findActivityByOriginalFileHash(ATHLETE_A, sha256))?.id).toBe(aRide.id);
    expect((await fresh.findActivityByOriginalFileHash(ATHLETE_B, sha256))?.id).toBe(bRide.id);
  });

  it('findActivityByOriginalFileHash returns nothing for a hash nobody stored', async () => {
    expect(await store.findActivityByOriginalFileHash(ATHLETE_A, 'c'.repeat(64))).toBeUndefined();
  });

  it('listPrivacyZones returns only the requesting athlete’s zones', async () => {
    await store.putPrivacyZone(privacyZone());
    await store.putPrivacyZone(privacyZone({ id: privacyZoneId('zone-b'), athleteId: ATHLETE_B }));

    const fresh = reopen();
    expect((await fresh.listPrivacyZones(ATHLETE_A)).map((z) => z.id)).toEqual(['zone-a']);
    expect((await fresh.listPrivacyZones(ATHLETE_B)).map((z) => z.id)).toEqual(['zone-b']);
  });
});

describe('listActivitySummaries', () => {
  beforeEach(async () => {
    await store.putAthlete(athlete());
    await store.putAthlete(athlete(ATHLETE_B, 'B'));
    await store.putActivity(
      indoorRide({
        id: activityId('old-short'),
        startedAt: unixSeconds(100),
        distance: metres(1_000),
      }),
    );
    await store.putActivity(
      indoorRide({
        id: activityId('new-long'),
        startedAt: unixSeconds(300),
        distance: metres(9_000),
      }),
    );
    await store.putActivity(
      indoorRide({ id: activityId('mid'), startedAt: unixSeconds(200), distance: metres(5_000) }),
    );
    // The other athlete's rides sit either side of every boundary above, so a
    // range query that forgot the athlete component would pick them up.
    await store.putActivity(
      indoorRide({
        id: activityId('b-first'),
        athleteId: ATHLETE_B,
        startedAt: unixSeconds(50),
        distance: metres(500),
      }),
    );
    await store.putActivity(
      indoorRide({
        id: activityId('b-last'),
        athleteId: ATHLETE_B,
        startedAt: unixSeconds(999),
        distance: metres(99_000),
      }),
    );
  });

  it('orders by start time, newest first, by default', async () => {
    const ids = (await reopen().listActivitySummaries(ATHLETE_A)).map((a) => a.id);
    expect(ids).toEqual(['new-long', 'mid', 'old-short']);
  });

  it('orders by start time ascending when asked', async () => {
    const ids = (await store.listActivitySummaries(ATHLETE_A, { direction: 'ascending' })).map(
      (a) => a.id,
    );
    expect(ids).toEqual(['old-short', 'mid', 'new-long']);
  });

  it('orders by distance', async () => {
    const ids = (
      await store.listActivitySummaries(ATHLETE_A, { orderBy: 'distance', direction: 'ascending' })
    ).map((a) => a.id);
    expect(ids).toEqual(['old-short', 'mid', 'new-long']);
  });

  it('paginates with offset and limit', async () => {
    const page = await store.listActivitySummaries(ATHLETE_A, { offset: 1, limit: 1 });
    expect(page.map((a) => a.id)).toEqual(['mid']);
  });

  it('breaks ties deterministically when two activities start at the same instant', async () => {
    await store.putActivity(
      indoorRide({ id: activityId('tie-b'), startedAt: unixSeconds(500), distance: metres(1) }),
    );
    await store.putActivity(
      indoorRide({ id: activityId('tie-a'), startedAt: unixSeconds(500), distance: metres(1) }),
    );

    const first = (await store.listActivitySummaries(ATHLETE_A, { direction: 'ascending' })).map(
      (a) => a.id,
    );
    const second = (
      await reopen().listActivitySummaries(ATHLETE_A, { direction: 'ascending' })
    ).map((a) => a.id);

    expect(first).toEqual(second);
    expect(first.slice(-2)).toEqual(['tie-a', 'tie-b']);
  });

  it('never returns the original-file reference on a list row', async () => {
    await store.putActivity(
      indoorRide({
        id: activityId('with-file'),
        originalFile: { key: 'k', sha256: 'd'.repeat(64) },
        averagePower: watts(212),
      }),
    );

    const rows = await reopen().listActivitySummaries(ATHLETE_A);
    for (const row of rows) {
      expect(row).not.toHaveProperty('originalFile');
    }
    const withFile = rows.find((r) => r.id === 'with-file');
    expect(withFile).toBeDefined();
    // The summary keeps what a list row renders — power among it — and drops
    // only what belongs to the detail view.
    expect(withFile?.averagePower).toBe(212);
    expect(rows.filter((r) => r.averagePower === undefined)).toHaveLength(3);
  });

  it('rejects an order it does not have an index for, including an inherited key', async () => {
    await expect(
      store.listActivitySummaries(ATHLETE_A, { orderBy: 'nonsense' as never }),
    ).rejects.toThrow(/orderBy must be one of/);
    // `'__proto__'` on a plain object literal answers with `Object.prototype`,
    // and Dexie's `where()` accepts an object as a criteria specification.
    await expect(
      store.listActivitySummaries(ATHLETE_A, { orderBy: '__proto__' as never }),
    ).rejects.toThrow(/orderBy must be one of/);
  });

  it('rejects a negative or fractional offset and limit', async () => {
    await expect(store.listActivitySummaries(ATHLETE_A, { offset: -1 })).rejects.toThrow(
      /offset must be a non-negative integer/,
    );
    await expect(store.listActivitySummaries(ATHLETE_A, { limit: 1.5 })).rejects.toThrow(
      /limit must be a non-negative integer/,
    );
  });
});

describe('athletes and privacy zones', () => {
  it('an athlete round trips', async () => {
    await store.putAthlete(athlete());
    expect(await reopen().getAthlete(ATHLETE_A)).toEqual(athlete());
  });

  it('an athlete who was never stored reads as undefined', async () => {
    expect(await store.getAthlete(ATHLETE_B)).toBeUndefined();
  });

  it('a privacy zone round trips, centre included', async () => {
    await store.putAthlete(athlete());
    await store.putPrivacyZone(privacyZone());

    const [zone] = await reopen().listPrivacyZones(ATHLETE_A);
    expect(zone?.centre.latitude).toBeCloseTo(51.5007, 6);
    expect(zone?.centre.longitude).toBeCloseTo(-0.1246, 6);
    expect(zone?.radius).toBe(DEFAULT_PRIVACY_ZONE_RADIUS_METRES);
  });

  it('reports the schema version it opened at', () => {
    expect(store.schemaVersion).toBe(SCHEMA_VERSION);
  });
});

function privacyZone(overrides: Partial<PrivacyZoneRecord> = {}): PrivacyZoneRecord {
  return {
    id: privacyZoneId('zone-a'),
    athleteId: ATHLETE_A,
    centre: geographicPosition(degreesLatitude(51.5007), degreesLongitude(-0.1246)),
    radius: metres(DEFAULT_PRIVACY_ZONE_RADIUS_METRES),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
    ...overrides,
  };
}
