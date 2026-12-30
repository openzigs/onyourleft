// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The list behind *Erase this device*'s ⓘ, held to a real export** — #5068.
 *
 * Nothing here says what an archive holds. Each table and each field of a row is
 * changed or removed, the library is exported again as FIT, and the two archives
 * are compared: the same bytes mean that no copy holds it, so the list has to
 * name it. ⚠️ The tables below are typed by the records' own keys, so a field
 * that a record gains is a type error here until somebody says where it is.
 */

import {
  beatsPerMinute,
  kilocalories,
  metres,
  revolutionsPerMinute,
  seconds,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import {
  routeId,
  SCHEMA_VERSIONS,
  THRESHOLD_POWER_SOURCES,
  type ActivityRecord,
  type AthleteRecord,
  type LapRecord,
  type RideFacts,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  athleteRecord,
  createStoreHarness,
  extractableDeviceKey,
  lapFor,
  resetFixtureIds,
  rideFor,
  seedAthletes,
  seedEveryTable,
  signedRecordFor,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedAppFiles } from '../testing/app-files';
import { unzip } from '../testing/unzip';

import { ERASE_NOT_IN_THE_COPY, eraseDevice } from './erase-device';
import { exportArchive } from './export-archive';
import { MANIFEST_FILE_NAME } from './export-everything';

type Line = keyof typeof ERASE_NOT_IN_THE_COPY;

let harness: StoreHarness;

beforeEach(async () => {
  vi.stubGlobal('document', { visibilityState: 'visible' });
  resetFixtureIds();
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await harness.destroy();
});

/** All that a FIT archive of this library holds, as text, less the time it was made. */
async function archived(): Promise<string> {
  const app = scriptedAppFiles();
  await harness.read(async (store) =>
    exportArchive({
      store,
      athleteId: ATHLETE_A,
      format: 'fit',
      openFile: app.saver.openFile,
      signal: new AbortController().signal,
      onReady: () => undefined,
      now: () => new Date(2026, 11, 9, 8, 30),
    }),
  );
  return unzip(app.saved[0]?.bytes ?? new Uint8Array())
    .map(({ name, bytes }) => {
      const text = Buffer.from(bytes).toString('latin1');
      return `${name}\n${name === MANIFEST_FILE_NAME ? text.replace(/"exportedAt": \d+/, '') : text}`;
    })
    .join('\n');
}

/** Every row of one table gone, behind the store's back. */
async function empty(table: string): Promise<void> {
  await harness.discard();
  await new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open(harness.databaseName);
    opening.onerror = () => {
      reject(new Error('the database did not open'));
    };
    opening.onsuccess = () => {
      const database = opening.result;
      const change = database.transaction(table, 'readwrite');
      change.objectStore(table).clear();
      change.oncomplete = () => {
        database.close();
        resolve();
      };
      change.onerror = () => {
        reject(new Error('the database refused'));
      };
    };
  });
}

const IN = 'in the copy';
/** Not said in the copy, and worked out again from the samples in it. */
const SAMPLES = 'said by the samples';

const TABLES: Readonly<Record<string, Line | typeof IN>> = {
  activities: IN,
  activityRecords: IN,
  athletes: IN,
  cameraFrames: IN,
  deviceKeys: IN,
  framingReferences: IN,
  laps: IN,
  matchCheckpoints: 'efforts',
  privacyZones: IN,
  recentlyDeleted: 'deleted',
  recordingChunks: 'recordings',
  recordingSessions: 'recordings',
  riddenBlocks: 'map',
  rideWriteUps: IN,
  riderTexts: IN,
  routes: IN,
  segmentEfforts: 'efforts',
  segments: IN,
  sideCameraReports: IN,
  streamBlobs: IN,
  streamSets: IN,
  syncBases: 'instance',
  trimKeys: 'keys',
  trustedDeviceKeys: 'keys',
  workoutGoals: IN,
  workouts: IN,
  worldCorridors: 'map',
};

/** What `eraseDevice` forgets outside the store, where no export looks. */
const BESIDE: Readonly<
  Record<keyof NonNullable<Parameters<typeof eraseDevice>[2]>, Line | 'nothing is lost'>
> = {
  drafts: 'draft',
  theme: 'theme',
  // A key that no version still keeps (#1103).
  retiredHostedKey: 'nothing is lost',
  instance: 'signIn',
  // An erase that rests on a copy refuses while there is one (`held.ts`).
  heldSnapshots: 'nothing is lost',
  instanceAnalysis: 'instance',
  trainerTargets: 'sensors',
  rememberedSensors: 'sensors',
  changedWorkouts: 'instance',
  // The name of a recording, and none of it.
  restorationHold: 'nothing is lost',
  athlete: 'nothing is lost',
  copy: 'nothing is lost',
};

/** Another value for each field of a ride, and the line that names it when no copy does. */
const RIDE: Readonly<
  Record<
    Exclude<keyof ActivityRecord, 'id' | 'athleteId' | 'rideFacts'>,
    readonly [unknown, Line | typeof IN | typeof SAMPLES]
  >
> = {
  name: ['Another name', IN],
  startedAt: [unixSeconds(1_700_000_000), IN],
  startedAtTimeZone: ['Asia/Tokyo', 'unsigned'],
  elapsedTime: [seconds(90), IN],
  movingTime: [seconds(50), IN],
  distance: [metres(777), IN],
  visibility: ['public', 'ride'],
  hasPosition: [true, SAMPLES],
  routeId: [routeId('a-route'), 'ride'],
  averagePower: [watts(222), 'unsigned'],
  calories: [{ energy: kilocalories(432), basis: 'file' }, 'ride'],
  effortWeightedPower: [watts(240), 'ride'],
  effortWeightedHeartRate: [beatsPerMinute(150), 'ride'],
  loadCoveredTime: [seconds(55), 'ride'],
  originalFile: [{ key: 'a-key', sha256: 'a'.repeat(64) }, 'file'],
  mayBeRaced: [true, 'ride'],
  createdAt: [unixSeconds(1_700_009_999), IN],
};

const FACTS: Readonly<Record<keyof RideFacts, readonly [unknown, Line | typeof IN]>> = {
  ascent: [metres(120), IN],
  bestPower: [[{ duration: seconds(5), power: watts(700) }], IN],
  workoutFinished: [true, IN],
  ghostRaced: [true, IN],
  replans: [undefined, IN],
  replansDropped: [2, IN],
  races: [[{ roomId: 'room', place: 1, finishers: 3 }], IN],
  workoutBlocks: [undefined, IN],
  workoutThreshold: [watts(250), 'workout'],
  lapRaces: [
    [
      {
        version: 1,
        seed: 7,
        log: [],
        rider: { effortDistances: [0.4], wattsPerKilogram: [3], lanes: [1], uses: [] },
      },
    ],
    'bots',
  ],
  drafted: [true, 'drafting'],
  draftSpans: [[{ from: unixSeconds(1_700_000_000), to: unixSeconds(1_700_000_010) }], 'drafting'],
  draftStrength: [{ minimumPercent: 50, maximumPercent: 100 }, 'drafting'],
  pacerModel: [
    {
      version: 1,
      decisions: [{ askedAtS: 5, arrivedAtS: 11, outcome: 'late' }],
      pacerWPerKg: 2.9,
      startedAt: unixSeconds(1_700_000_012),
      routeId: 'a-route',
      position: 'hoods',
    },
    'bots',
  ],
  openWorld: [true, 'workout'],
  groupRide: [
    {
      version: 1,
      seed: 7,
      startedAt: 0,
      targetSpeed: 8,
      bots: 5,
      log: [{ at: 0, phase: 'forming', role: 'last-wheel', groupSpeed: 0 }],
    },
    'bots',
  ],
  thresholdTest: [{ test: 'ramp', firstBlock: 0 }, 'workout'],
};

const LAP: Readonly<
  Record<
    Exclude<keyof LapRecord, 'id' | 'activityId' | 'athleteId' | 'ordinal'>,
    readonly [unknown, Line | typeof IN]
  >
> = {
  startedAt: [undefined, IN],
  elapsedTime: [seconds(20), IN],
  movingTime: [seconds(11), IN],
  distance: [metres(99), IN],
  averagePower: [watts(200), 'laps'],
  maxPower: [watts(400), 'laps'],
  averageHeartRate: [beatsPerMinute(140), 'laps'],
  maxHeartRate: [beatsPerMinute(170), 'laps'],
  averageCadence: [revolutionsPerMinute(88), 'laps'],
  ascent: [metres(30), 'laps'],
  partial: [true, IN],
};

/** Less the two that `export-everything.test.ts` holds in the manifest by name. */
const RIDER: Readonly<
  Record<
    Exclude<keyof AthleteRecord, 'id' | 'kitColour' | 'bicyclePaint'>,
    readonly [unknown, Line | typeof IN]
  >
> = {
  displayName: ['Another rider', IN],
  createdAt: [unixSeconds(1_600_000_000), IN],
  thresholdPower: [watts(260), IN],
  thresholdPowerSetBy: [{ how: THRESHOLD_POWER_SOURCES[0], at: unixSeconds(1_700_000_000) }, IN],
  thresholdHeartRate: [beatsPerMinute(165), IN],
  mass: [70, IN],
  calorieSex: ['female', IN],
  birthYear: [1980, IN],
  units: ['imperial', IN],
  riderBody: ['female', IN],
  maskedWords: [['Zebedee'], 'words'],
};

/** The fields with another value to try. One without is in the copy by its own test elsewhere. */
const tried = (
  all: Readonly<Record<string, readonly [unknown, string]>>,
): [string, unknown, string][] =>
  Object.entries(all).flatMap(([field, [value, where]]) =>
    value === undefined ? [] : [[field, value, where]],
  );

/** One ride of a minute with one lap, saved over itself with these changes. */
async function save(
  ride: object = {},
  lap: object = {},
  signedBy?: Awaited<ReturnType<typeof extractableDeviceKey>>['key'],
): Promise<ActivityRecord | undefined> {
  resetFixtureIds();
  const base = rideFor(ATHLETE_A, {
    name: 'One',
    startedAt: unixSeconds(1_700_000_100),
    elapsedTime: seconds(60),
    movingTime: seconds(60),
  });
  const saved = { ...base, ...ride };
  await harness.write(async (store) => {
    await store.putActivity(saved);
    await store.putStreamSet(streamSetFor(base, { sampleCount: 60 }));
    await store.putLap(
      lapFor(base, 1, {
        startedAt: base.startedAt,
        elapsedTime: seconds(30),
        movingTime: seconds(30),
        distance: metres(100),
        ...lap,
      }),
    );
    if (signedBy !== undefined)
      await store.putActivityRecord(await signedRecordFor(saved, signedBy));
  });
  return harness.read(async (store) => store.getActivity(ATHLETE_A, base.id));
}

describe('what a FIT copy lacks is what the ⓘ lists — #5068', () => {
  it('says where every table of the store is', () => {
    const tables = new Set(SCHEMA_VERSIONS.flatMap((version) => Object.keys(version)));
    expect(Object.keys(TABLES).sort()).toStrictEqual([...tables].sort());
  });

  it.each(Object.entries(TABLES))('the table %s: %s', async (table, where) => {
    await seedEveryTable(harness, ATHLETE_A);
    const before = await archived();
    await empty(table);
    // A ride whose samples have gone is no archive at all.
    expect((await archived().catch(() => 'none')) === before).toBe(where !== IN);
  });

  it.each(tried(RIDE))('a ride’s %s', async (field, value, where) => {
    await save();
    const before = await archived();
    expect(await save({ [field]: value })).toHaveProperty(field, value);
    expect((await archived()) === before).toBe(where !== IN);
  });

  it.each(tried(FACTS))('a ride’s %s, known only to the ride', async (field, value, where) => {
    await save({ rideFacts: {} });
    const before = await archived();
    const kept = await save({ rideFacts: { [field]: value } });
    expect(kept?.rideFacts).toHaveProperty(field, value);
    expect((await archived()) === before).toBe(where !== IN);
  });

  it.each(tried(LAP))('a lap’s %s', async (field, value, where) => {
    await save();
    const before = await archived();
    const ride = await save({}, { [field]: value });
    const [lap] = await harness.read(async (store) =>
      ride === undefined ? [] : store.listLaps(ATHLETE_A, ride.id),
    );
    expect(lap).toHaveProperty(field, value);
    expect((await archived()) === before).toBe(where !== IN);
  });

  it.each(tried(RIDER))('the rider’s %s', async (field, value, where) => {
    const put = async (more: object): Promise<void> => {
      await harness.write(async (store) =>
        store.putAthlete({ ...athleteRecord(ATHLETE_A), ...more }),
      );
    };
    await put({});
    const before = await archived();
    await put({ [field]: value });
    const row = await harness.read(async (store) => store.getAthlete(ATHLETE_A));
    expect(row).toHaveProperty(field, value);
    expect((await archived()) === before).toBe(where !== IN);
  });

  it('a name that a file cannot have, a time zone and an average power, unless the ride is signed', async () => {
    const said = {
      name: `Hill: 5/12 ${'é'.repeat(150)}`,
      startedAtTimeZone: 'Asia/Tokyo',
      averagePower: watts(222),
    };
    const holds = async (): Promise<readonly boolean[]> => {
      const text = Buffer.from(await archived(), 'latin1').toString('utf8');
      return [said.name, said.startedAtTimeZone, '"averagePower": 222'].map((each) =>
        text.includes(each),
      );
    };
    await save(said);
    expect(await holds()).toStrictEqual([false, false, false]);
    const { key } = await extractableDeviceKey(ATHLETE_A);
    await save(said, {}, key);
    expect((await holds()).slice(0, 2)).toStrictEqual([true, true]);
  });

  it('has no line that nothing here is behind', () => {
    const named = new Set<string>([
      ...Object.values(TABLES),
      ...Object.values(BESIDE),
      ...[RIDE, FACTS, LAP, RIDER].flatMap((all) =>
        Object.values(all).map(([, where]: readonly [unknown, string]) => where),
      ),
    ]);
    named.delete(IN);
    named.delete(SAMPLES);
    named.delete('nothing is lost');
    expect([...named].sort()).toStrictEqual(Object.keys(ERASE_NOT_IN_THE_COPY).sort());
  });
});
