// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Everything in one file, saved once — #5068. Over a real store, through the
 * real shell code and a scripted plugin, and read back from the file that ended
 * on the rider's disk.
 */

import { seconds, unixSeconds } from '@onyourleft/domain';
import {
  activityId,
  privacyZoneId,
  StoreDecodeError,
  type AthleteHoldings,
  type AthleteId,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  cameraFrameFor,
  createStoreHarness,
  lapFor,
  recordingFor,
  resetFixtureIds,
  rideFor,
  routeFor,
  seedAthletes,
  seedEveryTable,
  segmentFor,
  streamSetFor,
  workoutFor,
  type PersistentStore,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedAppFiles, type AppFiles } from '../testing/app-files';
import { unzip } from '../testing/unzip';

import { webCryptoDigest } from './browser';
import {
  archiveFileName,
  exportArchive,
  type ArchiveOptions,
  type ArchiveOutcome,
} from './export-archive';
import {
  ACCOUNT_EXPORT_FRAME_LIMIT,
  exportEverything,
  MANIFEST_FILE_NAME,
  RIDE_WRITE_UP_UNREADABLE,
  RIDER_TEXTS_UNREADABLE,
  WORKOUT_GOALS_UNREADABLE,
  type AccountExportCursor,
} from './export-everything';
import { RIDE_UNREADABLE_TEXT } from './export-activity';
import type { ActivityFileFormat } from './file-format';
import { heldInCopy, marksOf, stillHolds } from './held';
import { importActivityFiles } from './import-batch';
import type { DownloadableFile } from './store-port';

const MADE = new Date(2026, 11, 9, 8, 30);

let harness: StoreHarness;

const never = (): never => {
  throw new Error('the seed has none');
};

beforeEach(async () => {
  // The save screen waits for the page to be on the display. No jsdom here: a
  // picture read back from its store is not a `Uint8Array` of that realm.
  vi.stubGlobal('document', { visibilityState: 'visible' });
  resetFixtureIds();
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await harness.destroy();
});

/** Rides with these names, a day apart, 60 samples each. */
async function seed(names: readonly string[]): Promise<void> {
  await harness.write(async (store) => {
    for (const [index, name] of names.entries()) {
      const ride = rideFor(ATHLETE_A, {
        name,
        hasPosition: true,
        startedAt: unixSeconds(1_700_000_000 + index * 86_400),
        elapsedTime: seconds(60),
        movingTime: seconds(60),
      });
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 60 }));
    }
  });
}

async function archive(
  app: AppFiles,
  options: Partial<ArchiveOptions> = {},
  /** The store as the export is given it, where that is not the store itself. */
  over: (store: ArchiveOptions['store']) => ArchiveOptions['store'] = (store) => store,
): Promise<ArchiveOutcome> {
  return harness.read(async (store) =>
    exportArchive({
      store: over(store),
      athleteId: ATHLETE_A,
      format: 'gpx',
      openFile: app.saver.openFile,
      signal: new AbortController().signal,
      onReady: () => undefined,
      now: () => MADE,
      ...options,
    }),
  );
}

/** Spoil the first row of a table that is this owner's, behind the store's back, and say which. */
async function damageRow(
  table: string,
  damage: object,
  kind?: string,
  owner: AthleteId = ATHLETE_A,
): Promise<Readonly<Record<string, unknown>>> {
  await harness.discard();
  const done = async <T>(request: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new Error('the database refused'));
      };
    });
  const database = await done(indexedDB.open(harness.databaseName));
  const rows = database.transaction(table, 'readwrite').objectStore(table);
  const row = ((await done(rows.getAll())) as Record<string, unknown>[]).find(
    (each) =>
      (table === 'athletes' ? each['id'] : (each['athleteId'] ?? each['createdBy'])) === owner &&
      (kind === undefined || each['kind'] === kind),
  );
  if (row === undefined) throw new Error(`no row in ${table}`);
  await done(rows.put({ ...row, ...damage }));
  database.close();
  return row;
}

/** The files a browser downloads for the same library. */
async function downloads(format: ActivityFileFormat): Promise<readonly DownloadableFile[]> {
  const files: DownloadableFile[] = [];
  await harness.read(async (store) =>
    exportEverything({
      store,
      athleteId: ATHLETE_A,
      format,
      onFile: (file) => {
        files.push(file);
      },
    }),
  );
  return files;
}

const inside = (app: AppFiles, index = 0): readonly string[] =>
  unzip(app.saved[index]?.bytes ?? new Uint8Array()).map((each) => each.name);

/** What the device holds and those files do not. */
const missing = (now: readonly string[], carried: readonly string[] = []): readonly string[] =>
  now.filter((each) => !carried.includes(each));

/** A manifest's own time is the moment it was made, so that line is not compared. */
const settled = (name: string, bytes: Uint8Array): string => {
  const text = Buffer.from(bytes).toString('latin1');
  return name === MANIFEST_FILE_NAME ? text.replace(/"exportedAt": \d+/, '') : text;
};

describe('one archive, saved once — #5068', () => {
  it('opens one save screen, for one file that holds what a browser downloads, byte for byte', async () => {
    await seed(['Morning ride', 'Morning ride', 'Hill']);
    const app = scriptedAppFiles();
    const ended = await archive(app);
    expect(ended).toMatchObject({ kind: 'saved', report: { exported: 3, failed: 0 } });
    expect(app.screens).toStrictEqual(['on-your-left-2026-12-09.zip']);
    expect(app.saved).toHaveLength(1);
    expect(app.held()).toBe(0);

    const files = await downloads('gpx');
    const read = unzip(app.saved[0]?.bytes ?? new Uint8Array());
    expect(read.map((each) => each.name)).toStrictEqual(files.map((each) => each.fileName));
    expect(read.map((each) => settled(each.name, each.bytes))).toStrictEqual(
      files.map((each) => settled(each.fileName, each.bytes)),
    );
  });

  it.each(['fit', 'gpx', 'tcx'] as const)(
    'holds .%s files that this app’s own import reads, once each is out of it',
    async (format) => {
      await seed(['One', 'Two']);
      const app = scriptedAppFiles();
      await archive(app, { format });
      const rides = unzip(app.saved[0]?.bytes ?? new Uint8Array()).filter((each) =>
        each.name.endsWith(`.${format}`),
      );
      expect(rides).toHaveLength(2);

      const other = createStoreHarness();
      try {
        await seedAthletes(other);
        const report = await other.write(async (store) => {
          let next = 0;
          return importActivityFiles({
            sources: rides.map(({ name, bytes }) => ({
              fileName: name,
              byteLength: bytes.length,
              bytes: () => Promise.resolve(bytes),
            })),
            store,
            athleteId: ATHLETE_A,
            newActivityId: () => activityId(`back-${String((next += 1))}`),
            now: () => unixSeconds(1_760_000_000),
            digest: webCryptoDigest,
            timeZone: 'Europe/London',
          });
        });
        expect(report.outcomes.map((each) => each.kind)).toStrictEqual(['imported', 'imported']);
        const back = await other.read(async (store) =>
          store.getStreamSet(ATHLETE_A, activityId('back-1')),
        );
        expect(back?.sampleCount).toBe(60);
        expect(back?.channels.latitude?.[30]).toBeDefined();
      } finally {
        await other.destroy();
      }
    },
  );

  it('gives two rides one name each, though one is named like the other’s copy', async () => {
    // Unpacked, a second file of one name replaces the first: a ride lost.
    await seed(['Loop (2)', 'Loop', 'loop', 'LOOP (2)']);
    const app = scriptedAppFiles();
    await archive(app);
    const rides = inside(app).filter((each) => each.endsWith('.gpx'));
    expect(rides).toHaveLength(4);
    expect(new Set(rides.map((each) => each.toLowerCase())).size).toBe(4);
    expect(rides.slice(0, 2)).toStrictEqual(['Loop (2).gpx', 'Loop.gpx']);
  });

  it('hands each ride over before it reads the next, and no large part', async () => {
    await seed(['One', 'Two', 'Three']);
    const did: string[] = [];
    const app = scriptedAppFiles(undefined, {
      append: () => {
        if (did.at(-1) !== 'part') did.push('part');
        return Promise.resolve();
      },
    });
    await harness.read(async (store) =>
      exportArchive({
        store: new Proxy(store, {
          get: (target, key) => {
            const value: unknown = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            return (...given: unknown[]): unknown => {
              if (key === 'getStreamSet') did.push('read');
              return (value as (...all: unknown[]) => unknown).apply(target, given);
            };
          },
        }),
        athleteId: ATHLETE_A,
        format: 'tcx',
        openFile: app.saver.openFile,
        signal: new AbortController().signal,
        onReady: () => did.push('ready'),
        now: () => MADE,
      }),
    );
    expect(did).toStrictEqual(['read', 'part', 'read', 'part', 'read', 'part', 'ready']);
    // Half a megabyte, in base64.
    expect(Math.max(...app.parts)).toBeLessThanOrEqual(Math.ceil((512 * 1024) / 3) * 4);
  });

  it('says that the save screen is coming only once the file is whole', async () => {
    await seed(['One']);
    const said: string[] = [];
    const app = scriptedAppFiles(() => {
      said.push('screen');
      return 'choose';
    });
    await archive(app, { onReady: () => said.push('ready') });
    expect(said).toStrictEqual(['ready', 'screen']);
  });

  it('calls it by the day it was made', () => {
    expect(archiveFileName(MADE)).toBe('on-your-left-2026-12-09.zip');
    expect(archiveFileName(MADE, 2)).toBe('on-your-left-2026-12-09-part-2.zip');
    expect(archiveFileName(MADE, 13)).toBe('on-your-left-2026-12-09-part-13.zip');
  });
});

describe('a file that was not saved is not called saved — #5068', () => {
  it('when the rider leaves the save screen', async () => {
    await seed(['One']);
    const app = scriptedAppFiles(() => 'leave');
    expect(await archive(app)).toStrictEqual({ kind: 'cancelled' });
    expect(app.saved).toStrictEqual([]);
    expect(app.held()).toBe(0);
  });

  it('when the write fails there', async () => {
    await seed(['One']);
    const app = scriptedAppFiles(() => 'fail');
    await expect(archive(app)).rejects.toThrow();
    expect(app.saved).toStrictEqual([]);
  });

  it('when a part cannot be written, and the shell keeps no copy', async () => {
    await seed(['One', 'Two']);
    const app = scriptedAppFiles(undefined, {
      append: () => Promise.reject(new Error('No space')),
    });
    await expect(archive(app)).rejects.toThrow('No space');
    expect(app.screens).toStrictEqual([]);
    expect(app.held()).toBe(0);
  });

  it('when the rider stops it: no save screen opens, and the shell keeps no copy', async () => {
    await seed(['One', 'Two']);
    const app = scriptedAppFiles();
    const stop = new AbortController();
    const ended = await archive(app, {
      signal: stop.signal,
      onProgress: () => {
        stop.abort();
      },
    });
    expect(ended).toStrictEqual({ kind: 'stopped' });
    expect(app.screens).toStrictEqual([]);
    expect(app.held()).toBe(0);
  });
});

describe('a library too large for one file — #5068', () => {
  it('goes on in the next one from the ride it stopped at, and every file opens', async () => {
    await seed(['One', 'Two', 'Three']);
    const app = scriptedAppFiles();
    // Full after its first ride.
    const first = await archive(app, { stopAt: 1 });
    if (first.kind !== 'saved') throw new Error('not saved');
    expect(first.report.exported).toBe(1);
    expect(first.report.continueAfter).toBeDefined();
    const second = await archive(app, { after: first.report.continueAfter });
    if (second.kind !== 'saved') throw new Error('not saved');
    expect(second.report.continueAfter).toBeUndefined();
    const rides = (index: number): readonly string[] =>
      inside(app, index).filter((each) => each !== MANIFEST_FILE_NAME);
    expect([rides(0), rides(1)]).toStrictEqual([['One.gpx'], ['Two.gpx', 'Three.gpx']]);
    // Each file has its own list of what is in it.
    expect(inside(app, 0)).toContain(MANIFEST_FILE_NAME);
    expect(inside(app, 1)).toContain(MANIFEST_FILE_NAME);
  });

  it('takes more rides than one press in a browser does', async () => {
    await seed(['One']);
    const app = scriptedAppFiles();
    let asked: number | undefined;
    await harness.read(async (store) =>
      exportArchive({
        store: new Proxy(store, {
          get: (target, key) => {
            const value: unknown = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            return (...given: unknown[]): unknown => {
              if (key === 'listActivityEntries') {
                asked = (given[1] as { readonly limit: number }).limit;
              }
              return (value as (...all: unknown[]) => unknown).apply(target, given);
            };
          },
        }),
        athleteId: ATHLETE_A,
        format: 'gpx',
        openFile: app.saver.openFile,
        signal: new AbortController().signal,
        onReady: () => undefined,
      }),
    );
    expect(asked).toBe(20_001);
  });

  it('counts the pictures it left out', async () => {
    await seed(['One', 'Two']);
    await harness.write(async (store) => store.putCameraFrame(cameraFrameFor(ATHLETE_A)));
    const whole = await archive(scriptedAppFiles());
    expect(whole).toMatchObject({ report: { pictures: { kept: 1, written: 1 } } });
    const full = await archive(scriptedAppFiles(), { stopAt: 1 });
    expect(full).toMatchObject({ report: { pictures: { kept: 1, written: 0 } } });
  });

  it('carries every kept picture once the files of a library hold them all between them', async () => {
    await seed(['One', 'Two']);
    await harness.write(async (store) => store.putCameraFrame(cameraFrameFor(ATHLETE_A)));
    const now = await harness.read(async (store) => marksOf(await store.readHoldings(ATHLETE_A)));
    expect(now).toHaveLength(3);
    const first = await archive(scriptedAppFiles(), { format: 'fit', stopAt: 1 });
    const one = first.kind === 'saved' ? first.report : undefined;
    expect(one?.pictures).toStrictEqual({ kept: 1, written: 0 });
    expect(missing(now, one?.carried)).toHaveLength(2);
    const second = await archive(scriptedAppFiles(), {
      format: 'fit',
      after: one?.continueAfter,
    });
    const two = second.kind === 'saved' ? second.report : undefined;
    expect(missing(now, [...(one?.carried ?? []), ...(two?.carried ?? [])])).toStrictEqual([]);
  });

  /** Rows that this build cannot list or read: the table, the damage, and which of a table's kinds. */
  const UNREADABLE = [
    ['a ride with a damaged date', 'activities', { startedAt: null }],
    ['a route with a damaged date', 'routes', { createdAt: null }],
    ['a workout with a damaged date', 'workouts', { createdAt: null }],
    ['a segment with a damaged date', 'segments', { createdAt: null }],
    ['a picture with a damaged date', 'cameraFrames', { capturedAt: null }],
    ['a lap with a damaged number', 'laps', { ordinal: null }],
    ['a lap whose number is not one', 'laps', { ordinal: Number.NaN }],
    ['a lap with a damaged ride', 'laps', { activityId: null }],
    ['a lap of a ride that is not here', 'laps', { activityId: 'no-such-ride' }],
    ['a note', 'riderTexts', { text: 5 }, 'note'],
    ['a document', 'riderTexts', { text: 5 }, 'document'],
    ['the goals', 'riderTexts', { text: 5 }, 'goal'],
    ['a write-up', 'rideWriteUps', { text: 5 }],
    ['a side camera’s report', 'sideCameraReports', { summary: 5 }],
    ['the workout goals', 'workoutGoals', { goals: 5 }],
    ['a ride', 'activities', { elapsedTime: null }],
    ['a signed record', 'activityRecords', { record: 5 }],
    ['a privacy zone', 'privacyZones', { radius: null }],
    ['a segment', 'segments', { name: 5 }],
    ['a route', 'routes', { name: 5 }],
    ['a workout', 'workouts', { name: 5 }],
    ['a picture', 'cameraFrames', { bytes: 5 }],
    ['the framing reference', 'framingReferences', { aspect: null }],
    ['the device’s key', 'deviceKeys', { publicKey: 5 }],
    ['the rider’s own row', 'athletes', { displayName: 5 }],
  ] as const;

  it.each(UNREADABLE)(
    'does not hold a row that this build cannot read: %s',
    async (_, table, damage, kind?: string) => {
      await seedEveryTable(harness, ATHLETE_A);
      await harness.write(async (store) => {
        for (const recording of await store.listRecordingSessions(ATHLETE_A))
          await store.deleteRecordingSession(ATHLETE_A, recording.id);
      });
      const heldNow = async (): Promise<AthleteHoldings | undefined> => {
        const ended = await archive(scriptedAppFiles(), { format: 'fit' });
        const carried = new Set(ended.kind === 'saved' ? ended.report.carried : []);
        return harness.read(async (store) => heldInCopy({ store, athleteId: ATHLETE_A }, carried));
      };
      const whole = await heldNow();
      expect(whole).toBeDefined();
      await damageRow(table, damage, kind);
      expect(await heldNow()).toBeUndefined();
      // And one damaged between the check and the erase stops it as well.
      const now = await harness.read(async (store) => store.readHoldings(ATHLETE_A));
      if (whole !== undefined && table !== 'cameraFrames')
        expect(stillHolds(whole).onlyIf(now)).toBe(false);
    },
  );

  it.each(UNREADABLE)(
    'is not stopped by a row of another athlete’s that this build cannot read: %s',
    async (_, table, damage, kind?: string) => {
      const read = async (): Promise<AthleteHoldings> =>
        harness.read(async (store) => store.readHoldings(ATHLETE_A));
      await seedEveryTable(harness, ATHLETE_A);
      await seedEveryTable(harness, ATHLETE_B);
      const before = await read();
      expect(before.unlisted).toStrictEqual([]);
      await damageRow(table, damage, kind, ATHLETE_B);
      expect(await read()).toStrictEqual(before);
    },
  );

  it.each([
    ['start', { startedAt: null }],
    ['length', { elapsedTime: null }],
    ['distance', { distance: null }],
    ['number', { ordinal: 'first' }],
  ])(
    'holds every ride but the one with a lap whose %s is damaged, and names it — #5206',
    async (_, damage) => {
      await seed(['One', 'Two', 'Three']);
      const rides = await harness.read(async (store) =>
        store.listActivitySummaries(ATHLETE_A, { direction: 'ascending' }),
      );
      const broken = rides[1];
      if (broken === undefined) throw new Error('no second ride');
      await harness.write(async (store) => store.putLap(lapFor(broken, 1)));
      await damageRow('laps', damage);

      const app = scriptedAppFiles();
      const ended = await archive(app, { format: 'fit' });
      if (ended.kind !== 'saved') throw new Error(ended.kind);
      expect([ended.report.exported, ended.report.failed]).toStrictEqual([2, 1]);

      // Read back from the file the rider has.
      const files = unzip(app.saved[0]?.bytes ?? new Uint8Array());
      expect(files.map((file) => file.name).sort()).toStrictEqual([
        'One.fit',
        'Three.fit',
        MANIFEST_FILE_NAME,
      ]);
      const manifest = JSON.parse(
        new TextDecoder().decode(files.find((file) => file.name === MANIFEST_FILE_NAME)?.bytes),
      ) as {
        activities: { activityId: string; written: boolean; reason?: string }[];
      };
      expect(
        manifest.activities.map(({ activityId: id, written, reason }) => [id, written, reason]),
      ).toStrictEqual([
        [rides[0]?.id, true, undefined],
        [broken.id, false, RIDE_UNREADABLE_TEXT],
        [rides[2]?.id, true, undefined],
      ]);

      // And it is not a copy that an erase may rest on.
      const carried = new Set(ended.report.carried);
      const held = await harness.read(async (store) =>
        heldInCopy({ store, athleteId: ATHLETE_A }, carried),
      );
      expect(held).toBeUndefined();
    },
  );

  interface Manifest {
    readonly athlete: object;
    readonly activities: readonly {
      readonly activityId: string;
      readonly fileName: string;
      readonly signedRecord: unknown;
    }[];
    readonly camera: { readonly files: readonly string[] };
    readonly [member: string]: unknown;
  }
  const LEFT_OUT = { unreadable: RIDER_TEXTS_UNREADABLE } as const;
  /** A setting of a later version of the app, which this one does not know. */
  const FRIENDS = { visibility: 'friends' } as const;
  type Damaged = Readonly<Record<string, unknown>>;

  /** A list without the damaged row, and after the good ones what stands for it. */
  const without =
    (list: string) =>
    (whole: Manifest, { id }: Damaged): object => ({
      [list]: [
        ...(whole[list] as readonly { readonly id: string }[]).filter((each) => each.id !== id),
        LEFT_OUT,
      ],
    });
  const ridesWith =
    (
      change: (row: Damaged, was: Manifest['activities'][number]) => object,
      of: 'id' | 'activityId' = 'activityId',
    ) =>
    (whole: Manifest, row: Damaged): object => ({
      activities: whole.activities.map((each) =>
        each.activityId === row[of] ? { ...each, ...change(row, each) } : each,
      ),
    });
  const notWritten = { written: false, reason: RIDE_UNREADABLE_TEXT };
  /** A ride with no date has no place among the others, so it comes last (#5257). */
  const undated = (whole: Manifest, row: Damaged): object => ({
    activities: [
      ...whole.activities.filter((each) => each.activityId !== row['id']),
      ...whole.activities
        .filter((each) => each.activityId === row['id'])
        .map((each) => ({ ...each, ...notWritten, rideFacts: null })),
    ],
  });

  it.each([
    [
      'a ride',
      'activities',
      { elapsedTime: null },
      [1, 1, 0],
      ridesWith(() => ({ ...notWritten, rideFacts: null }), 'id'),
    ],
    ['a ride with no date', 'activities', { startedAt: null }, [1, 1, 0], undated],
    [
      'a ride whose date is not a number',
      'activities',
      { startedAt: Number.NaN },
      [1, 1, 0],
      undated,
    ],
    [
      'a ride shared with friends',
      'activities',
      FRIENDS,
      [1, 1, 0],
      ridesWith(() => ({ ...notWritten, rideFacts: null }), 'id'),
    ],
    [
      'a ride’s name',
      'activities',
      { name: 5 },
      [1, 1, 0],
      ridesWith(
        ({ id }, { signedRecord }) => ({
          ...notWritten,
          rideFacts: null,
          fileName: `activity-${String(id)}.fit`,
          signedRecord: signedRecord === null ? null : `activity-${String(id)}.record.json`,
        }),
        'id',
      ),
    ],
    [
      'a ride’s samples',
      'streamBlobs',
      { values: new Uint8Array([1, 2, 3]) },
      [1, 1, 0],
      ridesWith(() => notWritten),
    ],
    [
      'a signed record',
      'activityRecords',
      { record: 5 },
      [2, 0, 1],
      ridesWith(() => ({ signedRecord: LEFT_OUT })),
    ],
    [
      'a write-up',
      'rideWriteUps',
      { text: 5 },
      [2, 0, 1],
      ridesWith(() => ({ rideWriteUp: { unreadable: RIDE_WRITE_UP_UNREADABLE } })),
    ],
    [
      'the workout goals',
      'workoutGoals',
      { goals: 5 },
      [2, 0, 1],
      () => ({ workoutGoals: { unreadable: WORKOUT_GOALS_UNREADABLE } }),
    ],
    ['a privacy zone', 'privacyZones', { radius: null }, [2, 0, 1], without('privacyZones')],
    ['a segment', 'segments', { name: 5 }, [2, 0, 1], without('segments')],
    ['a segment shared with friends', 'segments', FRIENDS, [2, 0, 1], without('segments')],
    ['a segment with no date', 'segments', { createdAt: null }, [2, 0, 1], without('segments')],
    ['a route', 'routes', { name: 5 }, [2, 0, 1], without('routes')],
    ['a route shared with friends', 'routes', FRIENDS, [2, 0, 1], without('routes')],
    ['a route with no date', 'routes', { createdAt: null }, [2, 0, 1], without('routes')],
    ['a workout', 'workouts', { name: 5 }, [2, 0, 1], without('workouts')],
    ['a workout with no block', 'workouts', { blocks: [null] }, [2, 0, 1], without('workouts')],
    ['a workout with no date', 'workouts', { createdAt: null }, [2, 0, 1], without('workouts')],
    [
      'the framing reference',
      'framingReferences',
      { aspect: null },
      [2, 0, 1],
      () => ({ framingReference: LEFT_OUT }),
    ],
    [
      'the device’s key',
      'deviceKeys',
      { publicKey: 5 },
      [2, 0, 1],
      () => ({ deviceKey: LEFT_OUT }),
    ],
    [
      'the device’s key with no date',
      'deviceKeys',
      { createdAt: Number.NaN },
      [2, 0, 1],
      () => ({ deviceKey: LEFT_OUT }),
    ],
    [
      'the rider’s own row',
      'athletes',
      { displayName: 5 },
      [2, 0, 1],
      () => ({ athlete: { id: ATHLETE_A, displayName: '', createdAt: 0, ...LEFT_OUT } }),
    ],
  ] as const)(
    'holds all the rest when this build cannot read %s, and names it — #5208',
    async (_, table, damage, counts, changed) => {
      await seedEveryTable(harness, ATHLETE_A);
      // Each kind again, so that there is a good one beside the damaged one.
      const ride = rideFor(ATHLETE_A, { name: 'Another ride' });
      await harness.write(async (store) => {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 60 }));
        await store.putPrivacyZone({
          ...((await store.listPrivacyZones(ATHLETE_A))[0] ?? never()),
          id: privacyZoneId('another-zone'),
        });
        await store.putSegment(segmentFor(ATHLETE_A));
        await store.putRoute(routeFor(ATHLETE_A));
        await store.putWorkout(workoutFor(ATHLETE_A));
      });
      /** The manifest, and every file by name, read back from the file the rider has. */
      const copy = async (): Promise<{
        readonly manifest: Manifest;
        readonly names: readonly string[];
        readonly counts: readonly number[];
      }> => {
        const app = scriptedAppFiles();
        const ended = await archive(app, { format: 'fit' });
        if (ended.kind !== 'saved') throw new Error(ended.kind);
        const files = unzip(app.saved[0]?.bytes ?? new Uint8Array());
        const manifest = JSON.parse(
          new TextDecoder().decode(files.find((file) => file.name === MANIFEST_FILE_NAME)?.bytes),
        ) as Manifest;
        return {
          // The one line that differs from one copy to the next.
          manifest: { ...manifest, exportedAt: 0 },
          names: files.map((file) => file.name).sort(),
          counts: [ended.report.exported, ended.report.failed, ended.report.unreadable],
        };
      };
      const whole = await copy();
      expect(whole.counts).toStrictEqual([2, 0, 0]);
      const row = await damageRow(table, damage);

      const now = await copy();
      expect(now.counts).toStrictEqual(counts);
      const expected = { ...whole.manifest, ...changed(whole.manifest, row) };
      expect(now.manifest).toStrictEqual(expected);
      // The files are those the manifest names, and no other.
      expect(now.names).toStrictEqual(
        [
          MANIFEST_FILE_NAME,
          ...expected.camera.files,
          ...expected.activities.flatMap((each) => [
            ...('written' in each && each.written === true ? [each.fileName] : []),
            ...(typeof each.signedRecord === 'string' ? [each.signedRecord] : []),
          ]),
        ].sort(),
      );
    },
  );

  it.each(['getDeviceKey', 'getActivityRecord', 'listPrivacyZones'] as const)(
    'stops at a fault that is not a damaged row: %s — #5208',
    async (broken) => {
      await seedEveryTable(harness, ATHLETE_A);
      const over = (store: ArchiveOptions['store']): ArchiveOptions['store'] =>
        new Proxy(store, {
          get(target, name) {
            if (name === broken) return () => Promise.reject(new TypeError('a fault'));
            const value: unknown = Reflect.get(target, name);
            return typeof value === 'function' ? (value.bind(target) as unknown) : value;
          },
        });
      await expect(archive(scriptedAppFiles(), {}, over)).rejects.toThrow('a fault');
    },
  );

  it.each([
    ['bytes', { bytes: 5 }],
    ['date', { capturedAt: null }],
  ])('holds the good picture beside one whose %s this build cannot read', async (_, damage) => {
    await harness.write(async (store) => {
      await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
      await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
    });
    await damageRow('cameraFrames', damage);
    const app = scriptedAppFiles();
    const ended = await archive(app, { format: 'fit' });
    expect(ended).toMatchObject({
      report: { pictures: { kept: 2, written: 1 }, unreadable: 1 },
    });
    expect(inside(app).filter((name) => name.endsWith('.jpg'))).toHaveLength(1);
  });

  it('goes on past a ride that it cannot read at the end of a page — #5208', async () => {
    await seed(['One', 'Two', 'Three']);
    await damageRow('activities', { elapsedTime: null });
    const names: string[] = [];
    let after: AccountExportCursor | undefined;
    for (let page = 0; page < 3; page += 1) {
      const report = await harness.read(async (store) =>
        exportEverything({
          store,
          athleteId: ATHLETE_A,
          format: 'fit',
          limit: 1,
          after,
          onFile: () => undefined,
        }),
      );
      names.push(...report.outcomes.map((each) => `${each.fileName} ${each.kind}`));
      after = report.continueAfter;
    }
    expect(names.sort()).toStrictEqual([
      expect.stringMatching(/failed$/),
      expect.stringMatching(/exported$/),
      expect.stringMatching(/exported$/),
    ]);
    expect(new Set(names.map((each) => each.split('.')[0])).size).toBe(3);
    expect(after).toBeUndefined();
  });

  it('names a ride with no date once, in the file that ends the library — #5257', async () => {
    await seed(['One', 'Two', 'Three']);
    await damageRow('activities', { startedAt: null });
    const files: (readonly string[])[] = [];
    let after: AccountExportCursor | undefined;
    for (let page = 0; page < 2; page += 1) {
      const report = await harness.read(async (store) =>
        exportEverything({
          store,
          athleteId: ATHLETE_A,
          format: 'fit',
          limit: 1,
          after,
          onFile: () => undefined,
        }),
      );
      files.push(report.outcomes.map((each) => each.kind));
      after = report.continueAfter;
    }
    expect(files).toStrictEqual([['exported'], ['exported', 'failed']]);
    expect(after).toBeUndefined();
  });

  it.each([
    ['before', 2, ['exported', 'exported', 'cancelled', 'cancelled']],
    ['between', 3, ['exported', 'exported', 'failed', 'cancelled']],
  ] as const)('goes on after a stop %s two rides with no date — #5257', async (_, at, kinds) => {
    await seed(['One', 'Two', 'Three']);
    await damageRow('activities', { startedAt: null });
    // Its key puts it first, so this is the one that is damaged next.
    const ride = rideFor(ATHLETE_A, { id: activityId('a-ride') });
    await harness.write(async (store) => store.putActivity(ride));
    await damageRow('activities', { startedAt: null });
    const run = async (stopAt?: number, after?: AccountExportCursor) => {
      const stop = new AbortController();
      if (stopAt === 0) stop.abort();
      return harness.read(async (store) =>
        exportEverything({
          store,
          athleteId: ATHLETE_A,
          format: 'fit',
          after,
          signal: stop.signal,
          onProgress: ({ completed }) => {
            if (completed === stopAt) stop.abort();
          },
          onFile: () => undefined,
        }),
      );
    };
    const first = await run(at);
    expect(first.outcomes.map((each) => each.kind)).toStrictEqual(kinds);
    // The last ride with a date, whatever was finished after it.
    expect(first.continueAfter).toBeDefined();
    // Stopped again, before or among the two, it is still the same place.
    for (const [again, ended] of [
      [0, ['cancelled', 'cancelled']],
      [1, ['failed', 'cancelled']],
    ] as const) {
      const stopped = await run(again, first.continueAfter);
      expect(stopped.outcomes.map((each) => each.kind)).toStrictEqual(ended);
      expect(stopped.continueAfter).toStrictEqual(first.continueAfter);
    }
    const last = await run(undefined, first.continueAfter);
    expect(last.outcomes.map((each) => each.kind)).toStrictEqual(['failed', 'failed']);
    expect(last.continueAfter).toBeUndefined();
  });

  it.each([
    ['privacyZones', { radius: null }, async (store) => store.listPrivacyZones(ATHLETE_A)],
    ['routes', { name: 5 }, async (store) => store.listRoutes(ATHLETE_A)],
    ['activities', { name: 5 }, async (store) => store.listActivitySummaries(ATHLETE_A)],
  ] as const satisfies readonly [string, object, (store: PersistentStore) => Promise<unknown>][])(
    'is the only reader that a damaged row does not stop: %s — #5208',
    async (table, damage, list) => {
      // A zone left out unseen would be a place that a shared ride does not hide.
      await seedEveryTable(harness, ATHLETE_A);
      await damageRow(table, damage);
      await expect(harness.read<unknown>(list)).rejects.toThrow(StoreDecodeError);
    },
  );

  it('does not take a damaged lap of a ride in Recently deleted for a lost one — #5206', async () => {
    const ride = rideFor(ATHLETE_A);
    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putLap(lapFor(ride, 1));
      await store.moveActivityToRecentlyDeleted(ATHLETE_A, ride.id, ride.startedAt);
    });
    await damageRow('laps', { ordinal: null });
    const { unlisted } = await harness.read(async (store) => store.readHoldings(ATHLETE_A));
    expect(unlisted).toStrictEqual([]);
  });

  it('says nothing of a picture with no date whose ride is in Recently deleted — #5257', async () => {
    const ride = rideFor(ATHLETE_A);
    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putCameraFrame({
        ...cameraFrameFor(ATHLETE_A),
        source: 'snapshot',
        activityId: ride.id,
      });
      await store.moveActivityToRecentlyDeleted(ATHLETE_A, ride.id, ride.startedAt);
    });
    await damageRow('cameraFrames', { capturedAt: null });
    expect(await archive(scriptedAppFiles(), { format: 'fit' })).toMatchObject({
      report: { pictures: { kept: 0, written: 0 }, unreadable: 0 },
    });
  });

  it('does not hold the picture after the last one that a file takes', async () => {
    await harness.write(async (store) => {
      for (let index = 0; index <= ACCOUNT_EXPORT_FRAME_LIMIT; index += 1)
        await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
    });
    const ended = await archive(scriptedAppFiles(), { format: 'fit' });
    const carried = new Set(ended.kind === 'saved' ? ended.report.carried : []);
    expect(carried.size).toBe(ACCOUNT_EXPORT_FRAME_LIMIT);
    await harness.read(async (store) => {
      const now = await marksOf(await store.readHoldings(ATHLETE_A));
      expect(now).toHaveLength(ACCOUNT_EXPORT_FRAME_LIMIT + 1);
      expect(missing(now, [...carried])).toHaveLength(1);
      expect(await heldInCopy({ store, athleteId: ATHLETE_A }, carried)).toBeUndefined();
    });
  });

  it('does not hold in full a ride that lost something in its file', async () => {
    // 1970: a start that FIT has no instant for.
    const ride = rideFor(ATHLETE_A, { startedAt: unixSeconds(1000) });
    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streamSetFor(ride, { sampleCount: 60 }));
    });
    const ended = await archive(scriptedAppFiles(), { format: 'fit' });
    const report = ended.kind === 'saved' ? ended.report : undefined;
    expect(report?.outcomes[0]?.lost).not.toStrictEqual([]);
    expect(report?.carried).toStrictEqual([]);
  });

  it.each([
    [
      'a picture, though as many are kept',
      async (store: PersistentStore) => {
        await store.deleteCameraFrames(ATHLETE_A);
        await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
      },
    ],
    [
      'a workout',
      async (store: PersistentStore) => {
        await store.putWorkout(workoutFor(ATHLETE_A));
      },
    ],
    [
      'an edit to a route',
      async (store: PersistentStore) => {
        const [route] = await store.listRoutes(ATHLETE_A);
        if (route !== undefined) await store.putRoute({ ...route, name: 'Renamed' });
      },
    ],
    [
      'an edit to a workout',
      async (store: PersistentStore) => {
        const [workout] = await store.listWorkouts(ATHLETE_A);
        if (workout !== undefined) await store.putWorkout({ ...workout, name: 'Renamed' });
      },
    ],
    [
      'an edit to a ride',
      async (store: PersistentStore) => {
        const [ride] = await store.listActivitySummaries(ATHLETE_A);
        const row = ride && (await store.getActivity(ATHLETE_A, ride.id));
        if (row !== undefined) await store.putActivity({ ...row, name: 'Renamed' });
      },
    ],
  ] as const)('does not hold what was written since: %s', async (_, write) => {
    await seed(['One']);
    await harness.write(async (store) => {
      await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
      await store.putRoute(routeFor(ATHLETE_A));
      await store.putWorkout(workoutFor(ATHLETE_A));
    });
    const ended = await archive(scriptedAppFiles(), { format: 'fit' });
    const carried = ended.kind === 'saved' ? ended.report.carried : undefined;
    const read = async (): Promise<AthleteHoldings> =>
      harness.read(async (store) => store.readHoldings(ATHLETE_A));
    const checked = await read();
    expect(missing(await marksOf(checked), carried)).toStrictEqual([]);
    expect(stillHolds(checked).onlyIf(await read())).toBe(true);
    await harness.write(write);
    const now = await read();
    expect(missing(await marksOf(now), carried)).toHaveLength(1);
    // What the erase asks in its own transaction.
    expect(stillHolds(checked).onlyIf(now)).toBe(false);
  });

  it('is asked in the erase of a recording begun since, and of nothing the app works out later', async () => {
    await seed(['One']);
    const read = async (): Promise<AthleteHoldings> =>
      harness.read(async (store) => store.readHoldings(ATHLETE_A));
    const checked = await read();
    await harness.write(async (store) =>
      store.setActivityRideFacts(ATHLETE_A, checked.rides[0]?.id ?? activityId('none'), {}),
    );
    expect(stillHolds(checked).onlyIf(await read())).toBe(true);
    await harness.write(async (store) => store.putRecordingSession(recordingFor(ATHLETE_A)));
    expect(stillHolds(checked).onlyIf(await read())).toBe(false);
    expect(stillHolds(checked).onlyIf(undefined)).toBe(false);
  });
});
