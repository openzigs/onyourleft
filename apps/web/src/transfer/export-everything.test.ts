// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The account export, tested against the real store rather than a double.
 *
 * The interesting assertions are the ones about what is *not* in the output —
 * a private key, a trimmed coordinate — and both of those are only meaningful
 * against real rows written through the real write path.
 */

import {
  ATHLETE_A,
  ATHLETE_B,
  cameraFrameFor,
  createStoreHarness,
  extractableDeviceKey,
  framingReferenceFor,
  framingReferenceWithoutCheck,
  resetFixtureIds,
  rideFor,
  sideCameraReportFor,
  rideWriteUpFor,
  riderTextFor,
  routeFor,
  seedAthletes,
  signedRecordFor,
  snapshotFor,
  streamSetFor,
  workoutFor,
  workoutGoalsFor,
} from '@onyourleft/store/testing';
import type { ActivityId, PrivacyZoneRecord } from '@onyourleft/store';
import { activityId, privacyZoneId, TABLE, webCryptoVerifier } from '@onyourleft/store';
import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  isVerified,
  metres,
  seconds,
  unixSeconds,
  verifyRecordSignature,
  watts,
} from '@onyourleft/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { coordinatesIn, insideZone } from '../privacy/boundaries';
import { testTrimKey } from '../detail/trim-key-testing';

import {
  ACCOUNT_EXPORT_FRAME_LIMIT,
  ACCOUNT_EXPORT_VERSION,
  CAMERA_CANNOT_CARRY,
  MANIFEST_FILE_NAME,
  SIGNED_RECORD_SUFFIX,
  accountManifest,
  cameraFrameFileName,
  exportEverything,
  RIDE_WRITE_UP_UNREADABLE,
  RIDER_TEXTS_UNREADABLE,
  SIDE_CAMERA_REPORT_UNREADABLE,
  signedRecordFileName,
  snapshotFileName,
  WORKOUT_GOALS_UNREADABLE,
  type AccountExportCursor,
} from './export-everything';
import type { DownloadableFile } from './store-port';

const SAMPLE_COUNT = 120;

let harness: ReturnType<typeof createStoreHarness>;

beforeEach(() => {
  resetFixtureIds();
  harness = createStoreHarness();
});

afterEach(async () => {
  await harness.destroy();
});

function zoneFor(owner: typeof ATHLETE_A, latitude: number): PrivacyZoneRecord {
  return {
    id: privacyZoneId(`zone-${owner}`),
    athleteId: owner,
    centre: geographicPosition(degreesLatitude(latitude), degreesLongitude(-0.12)),
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
  };
}

/** Seeds a library and returns what was written, so a test can name any of it. */
async function seedLibrary(rides = 3) {
  await seedAthletes(harness);
  const {
    record: deviceKey,
    key: signingKey,
    privateKeyHex,
  } = await extractableDeviceKey(ATHLETE_A);
  const written: { ride: ReturnType<typeof rideFor>; streams: ReturnType<typeof streamSetFor> }[] =
    [];
  for (let index = 0; index < rides; index += 1) {
    const ride = rideFor(ATHLETE_A, {
      hasPosition: true,
      startedAt: unixSeconds(1_700_000_000 + index * 86_400),
    });
    const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
    written.push({ ride, streams });
  }
  const route = routeFor(ATHLETE_A);
  const workout = workoutFor(ATHLETE_A);
  const firstLatitude = (written[0]?.streams.channels.latitude?.[SAMPLE_COUNT / 2] ??
    51.5) as number;
  const zone = zoneFor(ATHLETE_A, firstLatitude);

  await harness.write(async (store) => {
    for (const { ride, streams } of written) {
      await store.putActivity(ride);
      await store.putStreamSet(streams);
    }
    await store.putRoute(route);
    await store.putWorkout(workout);
    await store.putPrivacyZone(zone);
    await store.putDeviceKey(deviceKey);
    await store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(250) });
    // A second athlete with their own ride, so "everything" can be checked to
    // mean "everything of this athlete's" rather than "everything on the disk".
    const theirs = rideFor(ATHLETE_B, { hasPosition: true });
    await store.putActivity(theirs);
    await store.putStreamSet(streamSetFor(theirs, { sampleCount: 20 }));
  });

  return { written, route, workout, zone, privateKeyHex, signingKey };
}

/** Runs an export, collecting the files it hands over. */
async function runExport(
  options: Partial<Parameters<typeof exportEverything>[0]> = {},
): Promise<{ files: DownloadableFile[]; report: Awaited<ReturnType<typeof exportEverything>> }> {
  const files: DownloadableFile[] = [];
  const report = await harness.read(async (store) =>
    exportEverything({
      store,
      athleteId: ATHLETE_A,
      format: 'gpx',
      onFile: (file) => {
        files.push(file);
      },
      ...options,
    }),
  );
  return { files, report };
}

function manifestOf(files: readonly DownloadableFile[]): Record<string, unknown> {
  const file = files.find((each) => each.fileName === MANIFEST_FILE_NAME);
  expect(file).toBeDefined();
  return JSON.parse(new TextDecoder().decode(file?.bytes ?? new Uint8Array())) as Record<
    string,
    unknown
  >;
}

describe('exporting everything', () => {
  it('produces one file per ride plus a manifest', async () => {
    await seedLibrary(3);
    const { files, report } = await runExport();

    expect(report.exported).toBe(3);
    expect(report.failed).toBe(0);
    expect(files).toHaveLength(4);
    expect(files.at(-1)?.fileName).toBe(MANIFEST_FILE_NAME);
  });

  it('leaves out a ride in Recently deleted, and its note — #1431', async () => {
    const { written } = await seedLibrary(2);
    const kept = written[0]!.ride;
    const deleted = written[1]!.ride;
    await harness.write(async (store) => {
      await store.putRiderText(riderTextFor(ATHLETE_A, 'note', deleted.id));
      await store.moveActivityToRecentlyDeleted(ATHLETE_A, deleted.id, unixSeconds(1_800_000_000));
    });
    const { files, report } = await runExport();

    expect(report.exported).toBe(1);
    expect(report.outcomes.map((outcome) => outcome.activityId)).toStrictEqual([kept.id]);
    const manifest = manifestOf(files);
    expect((manifest['riderTexts'] as { rideNotes: unknown[] }).rideNotes).toStrictEqual([]);
    expect(JSON.stringify(manifest)).not.toContain(deleted.id);
  });

  it('exports this athlete and nobody else', async () => {
    await seedLibrary(3);
    const { report } = await runExport();

    // ATHLETE_B has a ride too. Three, not four: the export is a scoped read
    // like every other, and this is the assertion that says so.
    expect(report.outcomes).toHaveLength(3);
  });

  it('carries the account data an activity file cannot', async () => {
    const { route, workout, zone } = await seedLibrary(1);
    const { files } = await runExport();
    const manifest = manifestOf(files);

    expect(manifest['onYourLeftAccountExport']).toBe(ACCOUNT_EXPORT_VERSION);
    expect((manifest['athlete'] as Record<string, unknown>)['thresholdPower']).toBe(250);
    expect(manifest['privacyZones']).toHaveLength(1);
    expect((manifest['privacyZones'] as { id: string }[])[0]?.id).toBe(zone.id);
    expect((manifest['routes'] as { id: string }[])[0]?.id).toBe(route.id);
    expect((manifest['workouts'] as { id: string }[])[0]?.id).toBe(workout.id);
    expect(manifest['activities']).toHaveLength(1);
  });

  it('carries a loop’s best lap with its route — #2319', async () => {
    const { route } = await seedLibrary(1);
    await harness.write(async (store) => store.recordBestLap(ATHLETE_A, route.id, seconds(287.5)));
    const { files } = await runExport();
    const routes = manifestOf(files)['routes'] as { id: string; bestLap?: number }[];
    expect(routes.map((each) => [each.id, each.bestLap])).toEqual([[route.id, 287.5]]);
  });

  it('never writes the private key, in any file', async () => {
    // #61's second criterion, applied to a path that did not exist when it was
    // written. The fixture key is extractable precisely so its bytes are known
    // and can be searched for; the production key has none to find, which is
    // why this assertion needs the fixture to mean anything.
    const { privateKeyHex } = await seedLibrary(2);
    const { files } = await runExport();

    expect(privateKeyHex.length).toBeGreaterThan(32);
    for (const file of files) {
      expect(new TextDecoder().decode(file.bytes)).not.toContain(privateKeyHex);
    }
  });

  it('carries the public key, which is the identity a verifier needs', async () => {
    await seedLibrary(1);
    const manifest = manifestOf((await runExport()).files);
    const key = manifest['deviceKey'] as Record<string, unknown> | undefined;

    expect(typeof key?.['publicKey']).toBe('string');
    expect(key?.['privateKey']).toBeUndefined();
  });

  it("does not trim the athlete's own coordinates", async () => {
    // The `retained` direction, asserted on the exported bytes. A sweep that
    // trimmed everywhere would pass every other test in this file.
    const { zone } = await seedLibrary(1);
    const { files } = await runExport();

    const ride = files.find((each) => each.fileName !== MANIFEST_FILE_NAME);
    expect(ride).toBeDefined();
    const text = new TextDecoder().decode(ride?.bytes ?? new Uint8Array());
    const positions = [...text.matchAll(/lat="([-\d.]+)"\s+lon="([-\d.]+)"/g)].map((match) => ({
      latitude: Number(match[1]),
      longitude: Number(match[2]),
    }));

    expect(positions.length).toBeGreaterThan(0);
    expect(
      (await insideZone(coordinatesIn(positions), zone, 'irrelevant', await testTrimKey())).length,
    ).toBeGreaterThan(0);
  });

  it('reports a ride it could not write and carries on', async () => {
    await seedAthletes(harness);
    const good = rideFor(ATHLETE_A, {
      hasPosition: true,
      startedAt: unixSeconds(1_700_000_000),
    });
    // A ride with no streams at all: `exportActivity` refuses it, because a
    // zero-sample file is one every reader accepts and no rider wants.
    const bare = rideFor(ATHLETE_A, { startedAt: unixSeconds(1_700_100_000) });
    await harness.write(async (store) => {
      await store.putActivity(good);
      await store.putStreamSet(streamSetFor(good, { sampleCount: 20 }));
      await store.putActivity(bare);
    });

    const { files, report } = await runExport();

    expect(report.exported).toBe(1);
    expect(report.failed).toBe(1);
    // An archive missing one ride is worth having; an export that aborted on
    // the first bad ride would not be.
    expect(files).toHaveLength(2);
    const failed = report.outcomes.find((each) => each.kind === 'failed');
    expect(failed?.reason).toBeTruthy();

    // The manifest lists BOTH rides, and says which one is not in the archive.
    // An archive whose index simply omitted the failure would leave nothing
    // saying that ride ever existed — and the rider who then erases the device
    // has lost it without ever being told which one.
    const listed = manifestOf(files)['activities'] as {
      written: boolean;
      reason?: string;
    }[];
    expect(listed).toHaveLength(2);
    expect(listed.filter((each) => each.written)).toHaveLength(1);
    const missing = listed.find((each) => !each.written);
    expect(missing?.reason).toBeTruthy();
  });

  it('stops between rides when cancelled and keeps what it handed over', async () => {
    await seedLibrary(3);
    const controller = new AbortController();
    const files: DownloadableFile[] = [];
    const report = await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'gpx',
        signal: controller.signal,
        onFile: (file) => {
          files.push(file);
          controller.abort();
        },
      }),
    );

    expect(report.exported).toBe(1);
    expect(report.cancelled).toBe(2);
    // One ride and the manifest: cancelling stops the loop, it does not unwrite
    // a file the caller already has.
    expect(files).toHaveLength(2);
    expect(manifestOf(files)['activities']).toHaveLength(1);
  });

  it('does not step the cursor past a ride a Stop skipped', async () => {
    // The bug this replaces lost rides permanently: `continueAfter` was the
    // last ride the run *looked at*, so resuming after a Stop began past
    // everything the Stop had skipped — while the screen invited exactly that
    // by offering Stop and then "run it again to continue".
    const { written } = await seedLibrary(3);
    const controller = new AbortController();
    const files: DownloadableFile[] = [];
    const report = await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'gpx',
        signal: controller.signal,
        onFile: (file) => {
          files.push(file);
          controller.abort();
        },
      }),
    );

    expect(report.exported).toBe(1);
    expect(report.cancelled).toBe(2);
    // The first ride, not the third — and the id beside the instant, because
    // the instant alone names a set of rides rather than a place in the list.
    expect(report.continueAfter).toEqual({
      startedAt: written[0]?.ride.startedAt,
      activityId: written[0]?.ride.id,
    });

    const rest = await runExport({ after: report.continueAfter });
    expect(rest.report.exported).toBe(2);
  });

  it('reports where to continue when the library is longer than the limit', async () => {
    const { written } = await seedLibrary(3);
    const { report } = await runExport({ limit: 2 });

    expect(report.exported).toBe(2);
    expect(report.continueAfter).toEqual({
      startedAt: written[1]?.ride.startedAt,
      activityId: written[1]?.ride.id,
    });

    const rest = await runExport({ limit: 2, after: report.continueAfter });
    expect(rest.report.exported).toBe(1);
    expect(rest.report.continueAfter).toBeUndefined();
  });

  /**
   * Three rides where the first two started in the same second — the shape
   * #306 is about.
   *
   * Ids are written out rather than left to the fixture counter, because the
   * list is ordered by `[startedAt, id]` and `activity-10` sorts before
   * `activity-9`. A test whose expected order depends on how many rides
   * earlier tests happened to mint is a test that passes for the wrong reason.
   *
   * Two rides at one instant is not a contrived fixture: `import-batch.ts` run
   * twice over one file produces it, and so does any two indoor sessions
   * started from a clock with second resolution.
   */
  async function seedTiedLibrary(): Promise<
    { id: ActivityId; startedAt: ReturnType<typeof unixSeconds> }[]
  > {
    await seedAthletes(harness);
    const at = unixSeconds(1_700_000_000);
    const rides = [
      rideFor(ATHLETE_A, { id: activityId('tie-a'), hasPosition: true, startedAt: at }),
      rideFor(ATHLETE_A, { id: activityId('tie-b'), hasPosition: true, startedAt: at }),
      rideFor(ATHLETE_A, {
        id: activityId('z-later'),
        hasPosition: true,
        startedAt: unixSeconds(at + 3_600),
      }),
    ];
    await harness.write(async (store) => {
      for (const ride of rides) {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 20 }));
      }
    });
    return rides.map((ride) => ({ id: ride.id, startedAt: ride.startedAt }));
  }

  it('takes the ride that shares a startedAt with the one a page ended on', async () => {
    // #306's first criterion, through the real store rather than a stub — the
    // whole defect is in how the store interprets the bound, so a double that
    // agreed with the caller would prove nothing.
    //
    // ⚠️ **The page boundary falls BETWEEN the tied pair**, which is the only
    // arrangement that shows it. A boundary after both is exclusive of both
    // under either cursor and is green whatever the bound means.
    const rides = await seedTiedLibrary();

    const exported: ActivityId[] = [];
    const manifested: unknown[] = [];
    let after: AccountExportCursor | undefined;
    let presses = 0;
    for (; presses < 6; presses += 1) {
      const run = await runExport({ limit: 1, ...(after === undefined ? {} : { after }) });
      exported.push(
        ...run.report.outcomes
          .filter((outcome) => outcome.kind === 'exported')
          .map((outcome) => outcome.activityId),
      );
      manifested.push(
        ...(manifestOf(run.files)['activities'] as { activityId: ActivityId; written: boolean }[])
          .filter((entry) => entry.written)
          .map((entry) => entry.activityId),
      );
      after = run.report.continueAfter;
      if (after === undefined) {
        break;
      }
    }

    // Three presses, three rides, in list order. Against the instant-only
    // cursor the second press begins strictly after that instant, `tie-b` is
    // unreachable for ever, and the library reads as exhausted after two.
    expect(after).toBeUndefined();
    expect(exported).toEqual([rides[0]?.id, rides[1]?.id, rides[2]?.id]);
    // #306's second criterion: present-and-unlisted is the failure a manifest
    // exists to make impossible, so the index has to name the recovered ride
    // too rather than the file merely existing beside it.
    expect(manifested).toEqual(exported);
  });

  it('says nothing about a library that ended exactly on the limit', async () => {
    await seedLibrary(2);
    const { report } = await runExport({ limit: 2 });

    // The off-by-one worth having a case for: reading `limit + 1` rows is what
    // makes "there are more" a fact rather than "we returned as many as we
    // were allowed", which is true of a library of exactly `limit`.
    expect(report.exported).toBe(2);
    expect(report.continueAfter).toBeUndefined();
  });
});

describe('the rider’s goals, ride notes and documents — #836, ADR 0040 D-10', () => {
  it('carries all three as the rider’s own data, and nobody else’s', async () => {
    const { written } = await seedLibrary(1);
    const ride = written[0]!.ride;
    await harness.write(async (store) => {
      await store.putRiderText(riderTextFor(ATHLETE_A, 'goal'));
      await store.putRiderText(riderTextFor(ATHLETE_A, 'note', ride.id));
      await store.putRiderText(riderTextFor(ATHLETE_A, 'document'));
      await store.putRiderText(riderTextFor(ATHLETE_B, 'goal'));
      await store.putRiderText(riderTextFor(ATHLETE_B, 'document'));
    });
    const manifest = manifestOf((await runExport()).files);

    const goal = riderTextFor(ATHLETE_A, 'goal');
    const note = riderTextFor(ATHLETE_A, 'note', ride.id);
    const document = riderTextFor(ATHLETE_A, 'document');
    expect(manifest['riderTexts']).toStrictEqual({
      goals: { text: goal.text, savedAt: goal.savedAt },
      rideNotes: [{ activityId: ride.id, text: note.text, savedAt: note.savedAt }],
      documents: [{ name: document.name, text: document.text, savedAt: document.savedAt }],
    });
    const text = JSON.stringify(manifest);
    expect(text).not.toContain(riderTextFor(ATHLETE_B, 'goal').text);
    expect(text).not.toContain(riderTextFor(ATHLETE_B, 'document').name);
  });

  it('says there are none, rather than omitting them', async () => {
    await seedLibrary(1);
    expect(manifestOf((await runExport()).files)['riderTexts']).toStrictEqual({
      goals: null,
      rideNotes: [],
      documents: [],
    });
  });

  it('says a row could not be read, carries nothing of it, and still writes every good row beside it (#924)', async () => {
    await seedLibrary(1);
    const good = { ...riderTextFor(ATHLETE_A, 'document'), key: 'a-good-one', name: 'Kept' };
    await harness.write(async (store) => {
      await store.putRiderText(riderTextFor(ATHLETE_A, 'goal'));
      await store.putRiderText(riderTextFor(ATHLETE_A, 'document'));
      await store.putRiderText(good);
    });
    // A row a later build — or a hand — wrote, which this build refuses.
    await harness.discard();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(harness.databaseName);
      opening.onsuccess = () => {
        resolve(opening.result);
      };
      opening.onerror = () => {
        reject(new Error('could not open the database'));
      };
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(TABLE.riderTexts, 'readwrite');
      transaction
        .objectStore(TABLE.riderTexts)
        .put({ ...riderTextFor(ATHLETE_A, 'document'), text: 'zzzz\u0000' });
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onerror = () => {
        reject(new Error('could not write the row'));
      };
    });
    database.close();

    const { files, report } = await runExport();
    const texts = manifestOf(files)['riderTexts'] as Record<string, unknown>;
    // The good document is kept; the bad one is a placeholder carrying nothing of it.
    expect(texts['documents']).toStrictEqual([
      { name: good.name, text: good.text, savedAt: good.savedAt },
      { unreadable: RIDER_TEXTS_UNREADABLE },
    ]);
    expect((texts['goals'] as { text: string }).text).toBe(riderTextFor(ATHLETE_A, 'goal').text);
    expect(JSON.stringify(texts)).not.toContain('zzzz');
    expect(report.exported).toBe(1);
  });
});

describe('the rider’s typed workout goals — #1236, ADR 0048 D-10', () => {
  it('carries them, every field, read through the real store, and nobody else’s', async () => {
    await seedLibrary(1);
    const mine = workoutGoalsFor(ATHLETE_A);
    await harness.write(async (store) => {
      await store.putWorkoutGoals(mine);
      await store.putWorkoutGoals(workoutGoalsFor(ATHLETE_B));
    });

    const manifest = manifestOf((await runExport()).files);

    // Through JSON, so a brand is a number here, exactly as a reader sees it.
    expect(manifest['workoutGoals']).toStrictEqual(
      JSON.parse(JSON.stringify({ goals: mine.goals, savedAt: mine.savedAt })),
    );
    // Fields, not the row: the athlete is the manifest's own, not repeated.
    expect(Object.keys(manifest['workoutGoals'] as object).sort()).toStrictEqual([
      'goals',
      'savedAt',
    ]);
    const theirs = workoutGoalsFor(ATHLETE_B).goals;
    expect(JSON.stringify(manifest['workoutGoals'])).not.toContain(
      `"durationMinutes":${String(theirs.durationMinutes)}`,
    );
  });

  it('says there are none rather than omitting the key', async () => {
    await seedLibrary(1);
    expect(manifestOf((await runExport()).files)).toHaveProperty('workoutGoals', null);
  });

  it('says a row could not be read and carries nothing of it', async () => {
    await seedLibrary(1);
    await harness.discard();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(harness.databaseName);
      opening.onsuccess = () => {
        resolve(opening.result);
      };
      opening.onerror = () => {
        reject(new Error('could not open the database'));
      };
    });
    // A hand-edited row: a range 2 bpm wide, which the store's re-check refuses.
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(TABLE.workoutGoals, 'readwrite');
      transaction.objectStore(TABLE.workoutGoals).put({
        ...workoutGoalsFor(ATHLETE_A),
        goals: { holdRange: { low: 131, high: 133 } },
      });
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onerror = () => {
        reject(new Error('could not write the row'));
      };
    });
    database.close();

    const { files, report } = await runExport();
    expect(manifestOf(files)['workoutGoals']).toStrictEqual({
      unreadable: WORKOUT_GOALS_UNREADABLE,
    });
    expect(report.exported).toBe(1);
  });
});

describe('the manifest names its fields rather than spreading the row', () => {
  it('carries the kit colour the rider chose — #623', async () => {
    // Through the store's own narrow write and the export's own read, so a
    // manifest that dropped the field — or a store that misfiled it — is red.
    // Magenta, not the house colour, which an absent field also reads as.
    await seedLibrary(1);
    await harness.write(async (store) => store.setAthleteKitColour(ATHLETE_A, 'magenta'));
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['kitColour']).toBe('magenta');
  });

  it('carries the paint of the bicycle the rider chose, and none for one who never chose — #5046', async () => {
    await seedLibrary(1);
    const paint = async (): Promise<unknown> =>
      (manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>)['bicyclePaint'];
    expect(await paint()).toBeUndefined();
    await harness.write(async (store) => store.setAthleteBicyclePaint(ATHLETE_A, 'black-green'));
    expect(await paint()).toBe('black-green');
  });

  it('carries the sex and year of birth the rider entered — #2432', async () => {
    await seedLibrary(1);
    await harness.write(async (store) => {
      await store.setAthleteRider(ATHLETE_A, 'female');
      await store.setAthleteBirthYear(ATHLETE_A, 1985);
    });
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['calorieSex']).toBe('female');
    expect(athlete['birthYear']).toBe(1985);
  });

  it('carries neither for a rider who entered neither — #2432', async () => {
    await seedLibrary(1);
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['calorieSex']).toBeUndefined();
    expect(athlete['birthYear']).toBeUndefined();
  });

  it('carries the rider the athlete chose, beside a calorie sex it never came from — #2839', async () => {
    // `female` is not the default, which an absent field also draws; and the
    // calorie sex is the OTHER word, so a manifest that filled one field from
    // the other is red.
    await seedLibrary(1);
    // A row written before the owner's ruling of 2026-11-20, whose two fields
    // disagree: the export carries each as stored, never one filled from the other.
    await harness.write(async (store) => {
      const row = await store.getAthlete(ATHLETE_A);
      if (row === undefined) throw new Error('no athlete row');
      await store.putAthlete({ ...row, calorieSex: 'male', birthYear: 1985, riderBody: 'female' });
    });
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['riderBody']).toBe('female');
    expect(athlete['calorieSex']).toBe('male');
  });

  it('carries no rider for an athlete who never chose one, whatever their calorie sex — #2839', async () => {
    await seedLibrary(1);
    // A row as #2432 left it: the calorie sex, and no rider chosen.
    await harness.write(async (store) => {
      const row = await store.getAthlete(ATHLETE_A);
      if (row === undefined) throw new Error('no athlete row');
      await store.putAthlete({ ...row, calorieSex: 'female', birthYear: 1985 });
    });
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['riderBody']).toBeUndefined();
  });

  it('carries no kit colour for a rider who never chose one', async () => {
    await seedLibrary(1);
    const athlete = manifestOf((await runExport()).files)['athlete'] as Record<string, unknown>;

    expect(athlete['kitColour']).toBeUndefined();
  });

  it('omits a field the record grew that nobody added here', () => {
    // The behaviour the file header argues for, asserted: an export that spread
    // the athlete row would carry whatever it grows next.
    const file = accountManifest({
      athleteId: ATHLETE_A,
      athlete: {
        displayName: 'A',
        createdAt: 1,
        // A field this manifest does not know about.
        ...({ secretDiary: 'nobody meant to publish this' } as unknown as Record<string, never>),
      },
      deviceKey: undefined,
      privacyZones: [],
      segments: [],
      routes: [],
      workouts: [],
      activities: [],
      camera: { kept: 0, written: 0, files: [], snapshots: [], cannotCarry: 'nothing kept' },
      framingReference: undefined,
      exportedAt: 1,
    });

    expect(new TextDecoder().decode(file.bytes)).not.toContain('secretDiary');
  });

  it('is valid JSON ending in a newline', () => {
    const file = accountManifest({
      athleteId: ATHLETE_A,
      athlete: undefined,
      deviceKey: undefined,
      privacyZones: [],
      segments: [],
      routes: [],
      workouts: [],
      activities: [],
      camera: { kept: 0, written: 0, files: [], snapshots: [], cannotCarry: 'nothing kept' },
      framingReference: undefined,
      exportedAt: 1,
    });
    const text = new TextDecoder().decode(file.bytes);

    expect(text.endsWith('\n')).toBe(true);
    expect(() => JSON.parse(text) as unknown).not.toThrow();
    expect(file.mediaType).toBe('application/json');
  });
});

/**
 * #221's first half: the signed record leaves with the ride.
 *
 * The assertion that matters is the verification one, and its whole value is
 * where it reads from — **the exported bytes**, parsed as JSON, with the public
 * key taken out of the record itself. Nothing in it touches the store, so it is
 * the same thing a stranger holding the archive can do, and it would go red for
 * an export that wrote a plausible-looking object with the signature dropped or
 * a member renamed.
 */
describe('exporting the signed records (#221)', () => {
  /** A library where the first `signed` rides carry a record. */
  async function seedSignedLibrary(rides: number, signed: number) {
    // ⚠️ Signed with the key `seedLibrary` already **stored**, not with a fresh
    // one. `putActivityRecord` refuses a record signed by a key that is not
    // this athlete's — the guard that stops one identity's rides being filed
    // under another — and a second `extractableDeviceKey` call generates a
    // second identity, which that guard correctly rejects.
    const { written, privateKeyHex, signingKey } = await seedLibrary(rides);
    await harness.write(async (store) => {
      for (const { ride } of written.slice(0, signed)) {
        await store.putActivityRecord(await signedRecordFor(ride, signingKey));
      }
    });
    return { written, privateKeyHex };
  }

  it('writes one record file per ride that has one, beside its activity file', async () => {
    const { written } = await seedSignedLibrary(3, 2);
    const { files, report } = await runExport();

    // Three rides, two records, one manifest.
    expect(files).toHaveLength(6);
    expect(report.signedRecords).toBe(2);
    const names = files.map((each) => each.fileName);
    const rideFile = report.outcomes[0]?.fileName ?? '';
    expect(names).toContain(signedRecordFileName(rideFile));
    // The one with no record produced no file and claimed none.
    expect(report.outcomes[2]?.signedRecord).toBeUndefined();
    expect(written).toHaveLength(3);
  });

  it('verifies from the exported bytes alone, with the key inside the record', async () => {
    await seedSignedLibrary(1, 1);
    const { files } = await runExport();

    const file = files.find((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX));
    expect(file).toBeDefined();
    // Everything below this line reads the archive and nothing else. No store,
    // no fixture object, no key handed in from the side — #221's second
    // criterion in as many words, and ADR 0019 D-4's `verifyRecordSignature`
    // rather than `verifyActivityRecord`, because the activity file beside it
    // is a re-encode and is not the bytes the record vouches for.
    const parsed: unknown = JSON.parse(new TextDecoder().decode(file?.bytes ?? new Uint8Array()));

    const outcome = await verifyRecordSignature(parsed, webCryptoVerifier);

    expect(outcome.status).toBe('verified');
    expect(isVerified(outcome) && outcome.record.publicKey).toBeTruthy();
  });

  it('writes a record a tampered copy of which does not verify', async () => {
    // The other half of the assertion above: a verification that cannot fail
    // proves nothing about the bytes it was handed. One flipped claim, and the
    // same code path answers `signature-mismatch`.
    await seedSignedLibrary(1, 1);
    const { files } = await runExport();
    const file = files.find((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX));
    const record = JSON.parse(new TextDecoder().decode(file?.bytes ?? new Uint8Array())) as {
      claims: { distance: number };
    };
    record.claims.distance += 1;

    expect((await verifyRecordSignature(record, webCryptoVerifier)).status).toBe(
      'signature-mismatch',
    );
  });

  it('says in the manifest, per ride, whether a record went with it', async () => {
    await seedSignedLibrary(2, 1);
    const { files } = await runExport();
    const listed = manifestOf(files)['activities'] as {
      fileName: string;
      signedRecord: string | null;
    }[];

    expect(listed).toHaveLength(2);
    expect(listed[0]?.signedRecord).toBe(signedRecordFileName(listed[0]?.fileName ?? ''));
    // ⚠️ `null`, not absent. An omitted member is exactly as unreadable as no
    // member at all — "this ride never had a record" would be indistinguishable
    // from "the export dropped it", which is the confusion the member exists to
    // remove. `toBeNull` and not `toBeUndefined` is the whole assertion.
    expect(listed[1]?.signedRecord).toBeNull();
    // And the raw text, because `JSON.parse` cannot tell a written `null` from
    // an absent member either way round for a reader that used `in`.
    const text = new TextDecoder().decode(
      files.find((each) => each.fileName === MANIFEST_FILE_NAME)?.bytes ?? new Uint8Array(),
    );
    expect(text).toContain('"signedRecord": null');
  });

  it('exports a library with no records at all, cleanly and as no failure', async () => {
    await seedLibrary(2);
    const { files, report } = await runExport();

    // Not every ride has one: an imported ride never did. Two rides and a
    // manifest, nothing reported as failed.
    expect(report.exported).toBe(2);
    expect(report.failed).toBe(0);
    expect(report.signedRecords).toBe(0);
    expect(files).toHaveLength(3);
    expect(files.some((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX))).toBe(false);
  });

  it('carries the record of a ride whose file could not be written', async () => {
    await seedAthletes(harness);
    const { record: deviceKey, key } = await extractableDeviceKey(ATHLETE_A);
    // A ride with no streams: `exportActivity` refuses it. Its record is still
    // the athlete's, is still destroyed by the erase, and can never be minted
    // again — so dropping it here would be the exact loss #221 is about.
    const bare = rideFor(ATHLETE_A, { startedAt: unixSeconds(1_700_000_000) });
    await harness.write(async (store) => {
      await store.putActivity(bare);
      await store.putDeviceKey(deviceKey);
      await store.putActivityRecord(await signedRecordFor(bare, key));
    });

    const { files, report } = await runExport();

    expect(report.failed).toBe(1);
    expect(report.signedRecords).toBe(1);
    const listed = manifestOf(files)['activities'] as {
      fileName: string;
      written: boolean;
      signedRecord: string | null;
    }[];
    expect(listed[0]?.written).toBe(false);
    expect(listed[0]?.signedRecord).toBe(signedRecordFileName(listed[0]?.fileName ?? ''));
    expect(files.filter((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX))).toHaveLength(1);
  });

  it('writes no record for a ride the export was cancelled before reaching', async () => {
    await seedSignedLibrary(3, 3);
    const controller = new AbortController();
    const files: DownloadableFile[] = [];
    const report = await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'gpx',
        signal: controller.signal,
        onFile: (file) => {
          files.push(file);
          controller.abort();
        },
      }),
    );

    // A cancelled ride is one no file was handed over for — the record is a
    // file, so the same rule binds it.
    expect(report.cancelled).toBe(2);
    expect(report.signedRecords).toBe(1);
    expect(files.filter((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX))).toHaveLength(1);
  });

  it('gives two rides of the same name two record files, not one', async () => {
    await seedAthletes(harness);
    const { record: deviceKey, key } = await extractableDeviceKey(ATHLETE_A);
    const rides = [0, 1].map((index) =>
      rideFor(ATHLETE_A, {
        name: 'Morning ride',
        startedAt: unixSeconds(1_700_000_000 + index * 86_400),
      }),
    );
    await harness.write(async (store) => {
      await store.putDeviceKey(deviceKey);
      for (const ride of rides) {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 20 }));
        await store.putActivityRecord(await signedRecordFor(ride, key));
      }
    });

    const { files } = await runExport();
    const names = files.filter((each) => each.fileName.endsWith(SIGNED_RECORD_SUFFIX));

    // The record names are derived from the DE-DUPLICATED activity file names,
    // so a collision there is the only way to get one here — and there is not
    // one. Two files with one name is an archive that silently holds one.
    expect(names).toHaveLength(2);
    expect(new Set(names.map((each) => each.fileName)).size).toBe(2);
  });

  it('puts no trace of another athlete’s identity in this athlete’s archive', async () => {
    // ⚠️ **What this does and does not pin, stated because the obvious reading
    // is wrong.** It is *not* a test of `getActivityRecord`'s scoping argument:
    // the loop only ever visits summaries `listActivitySummaries(athleteId)`
    // returned, and an activity id belongs to exactly one athlete, so swapping
    // the owner for the summary's own — or even dropping the owner from the
    // store's index query — is behaviourally equivalent here. Both mutations
    // were tried and both stayed green. The cross-athlete class is closed at
    // the store, which exposes no unscoped record lookup at all.
    //
    // What it does pin is the outcome that would matter if any of that changed
    // shape: **athlete B's public key appears in no byte of athlete A's
    // archive.** A public key is the identity, so this is the greppable form of
    // "whose records are in here" — and it is exactly the shape of the
    // private-key assertion above, which is the one that has already caught a
    // real leak once.
    const { written } = await seedSignedLibrary(1, 1);
    const { record: keyB, key } = await extractableDeviceKey(ATHLETE_B);
    const theirs = rideFor(ATHLETE_B);
    await harness.write(async (store) => {
      await store.putActivity(theirs);
      await store.putStreamSet(streamSetFor(theirs, { sampleCount: 20 }));
      await store.putDeviceKey(keyB);
      await store.putActivityRecord(await signedRecordFor(theirs, key));
    });

    const { files, report } = await runExport();

    expect(written).toHaveLength(1);
    expect(report.outcomes).toHaveLength(1);
    expect(report.signedRecords).toBe(1);
    expect(keyB.publicKey.length).toBe(64);
    for (const file of files) {
      expect(new TextDecoder().decode(file.bytes)).not.toContain(keyB.publicKey);
    }
  });
});

describe('signedRecordFileName', () => {
  it('replaces the activity file’s extension rather than appending to it', () => {
    expect(signedRecordFileName('Morning ride.gpx')).toBe('Morning ride.record.json');
    expect(signedRecordFileName('Morning ride (2).fit')).toBe('Morning ride (2).record.json');
    expect(signedRecordFileName('Ride.2026.03.14.tcx')).toBe('Ride.2026.03.14.record.json');
  });

  it('appends when there is no extension to replace', () => {
    // Not reachable from `exportEverything`, which always appends a format —
    // and it is here because a name that lost its leading dot is a filename a
    // rider cannot see, which is worse than an ugly one.
    expect(signedRecordFileName('ride')).toBe('ride.record.json');
    expect(signedRecordFileName('.hidden')).toBe('.hidden.record.json');
  });
});

/* -------------------------------------------------------------------------- *
 * #384, ADR 0029 D-3: the athlete's own pictures come back to them.
 * -------------------------------------------------------------------------- */

describe('exporting the pictures the rider kept (#384)', () => {
  it('carries every one of them, untrimmed, as its own file', async () => {
    await seedLibrary(1);
    const mine = cameraFrameFor(ATHLETE_A);
    await harness.write(async (store) => store.putCameraFrame(mine));

    const { files } = await runExport();

    const pictures = files.filter((file) => file.mediaType === 'image/jpeg');
    expect(pictures).toHaveLength(1);
    // ⚠️ **Byte for byte.** ADR 0029 D-3: *"it is **not** obfuscated, trimmed
    // or downscaled"* — ADR 0004 E's invariant is that the athlete's own data
    // comes back whole, and #35 puts it plainly: *"privacy zones protect the
    // user from others, not from themselves."*
    expect(pictures[0]?.bytes).toStrictEqual(mine.bytes);
  });

  it('names them in the manifest, with what an activity file cannot carry', async () => {
    await seedLibrary(1);
    await harness.write(async (store) => store.putCameraFrame(cameraFrameFor(ATHLETE_A)));

    const { files } = await runExport();
    const manifest = manifestOf(files);
    const camera = manifest['camera'] as Record<string, unknown>;

    expect(camera['kept']).toBe(1);
    expect(camera['written']).toBe(1);
    expect(camera['files']).toStrictEqual([cameraFrameFileName(1_700_000_001, 1)]);
    // ADR 0029 D-3 asks for this line by name.
    expect(String(camera['cannotCarry'])).toContain('a photograph of you');
    expect(camera['cannotCarry']).toBe(CAMERA_CANNOT_CARRY);
  });

  it('carries a side-camera snapshot and names it against its ride in the manifest — #1063', async () => {
    // ADR 0044 D-5: *"The account export carries every snapshot … The manifest
    // names each one against its ride."* Read through the real store, written
    // through the public path.
    const { written } = await seedLibrary(2);
    const ride = written[1]!.ride;
    const snapshot = snapshotFor(ATHLETE_A, ride.id);
    await harness.write(async (store) => store.putCameraFrame(snapshot));

    const { files } = await runExport();
    const name = snapshotFileName(snapshot.capturedAt, 1);
    const file = files.find((each) => each.fileName === name);
    // The picture, byte for byte, as its own file.
    expect(file?.mediaType).toBe('image/jpeg');
    expect(file?.bytes).toStrictEqual(snapshot.bytes);

    const camera = manifestOf(files)['camera'] as Record<string, unknown>;
    expect(camera['kept']).toBe(1);
    expect(camera['files']).toStrictEqual([name]);
    expect(camera['snapshots']).toStrictEqual([
      { file: name, ride: ride.id, outline: snapshot.outline },
    ]);
    // Its ride, and nothing finer: no offset into the ride and no reading
    // (D-3). The manifest's snapshot entry has exactly these three keys.
    expect(Object.keys((camera['snapshots'] as object[])[0] ?? {})).toStrictEqual([
      'file',
      'ride',
      'outline',
    ]);
    // And the manifest itself never carries the picture's bytes.
    const manifestText = new TextDecoder().decode(
      files.find((each) => each.fileName === MANIFEST_FILE_NAME)?.bytes,
    );
    expect(manifestText).not.toContain('"bytes"');
  });

  it('leaves out the snapshot of a ride in Recently deleted, and carries it again once the ride is restored — #1063', async () => {
    // The owner's ruling of 2026-10-30: a snapshot follows its ride. One ride
    // live and one in Recently deleted, each with a snapshot, read back
    // through the export a rider runs.
    const { written } = await seedLibrary(2);
    const live = written[0]!.ride;
    const deleted = written[1]!.ride;
    const liveSnapshot = snapshotFor(ATHLETE_A, live.id);
    const deletedSnapshot = snapshotFor(ATHLETE_A, deleted.id);
    await harness.write(async (store) => {
      await store.putCameraFrame(liveSnapshot);
      await store.putCameraFrame(deletedSnapshot);
      await store.moveActivityToRecentlyDeleted(ATHLETE_A, deleted.id, unixSeconds(1_800_000_000));
    });

    const before = await runExport();
    const carried = (files: readonly DownloadableFile[]) =>
      files.filter((file) => file.mediaType === 'image/jpeg').map((file) => file.bytes);
    expect(carried(before.files)).toStrictEqual([liveSnapshot.bytes]);
    const camera = manifestOf(before.files)['camera'] as Record<string, unknown>;
    expect((camera['snapshots'] as { ride: string }[]).map((each) => each.ride)).toStrictEqual([
      live.id,
    ]);
    // The deleted ride's snapshot is not counted as kept-but-not-written: the
    // archive is whole, and says so.
    expect(camera['kept']).toBe(1);
    expect(camera['written']).toBe(1);
    expect(JSON.stringify(manifestOf(before.files))).not.toContain(deleted.id);

    await harness.write(async (store) => {
      await expect(
        store.restoreRecentlyDeleted(ATHLETE_A, deleted.id, unixSeconds(1_800_000_001)),
      ).resolves.toBe('restored');
    });
    const after = await runExport();
    const restoredCamera = manifestOf(after.files)['camera'] as Record<string, unknown>;
    expect(
      (restoredCamera['snapshots'] as { ride: string }[]).map((each) => each.ride).sort(),
    ).toStrictEqual([live.id, deleted.id].sort());
    expect(restoredCamera['kept']).toBe(2);
    expect(restoredCamera['written']).toBe(2);
    expect(carried(after.files)).toContainEqual(deletedSnapshot.bytes);
  });

  it('says so when a rider kept none, rather than omitting the row', async () => {
    // Silence is the defect #384 names: *"Either answer, asserted; **silence is
    // the defect**."* An absent `camera` key and "you kept none" read the same
    // to a program and completely differently to a rider.
    await seedLibrary(1);
    const { files } = await runExport();
    const camera = manifestOf(files)['camera'] as Record<string, unknown>;
    expect(camera['kept']).toBe(0);
    expect(camera['written']).toBe(0);
    expect(camera['files']).toStrictEqual([]);
  });

  it('carries no other athlete’s pictures', async () => {
    // The scoping half, at the boundary rather than at the store. `seedLibrary`
    // already puts a second athlete on the device.
    await seedLibrary(1);
    await harness.write(async (store) => {
      await store.putCameraFrame(cameraFrameFor(ATHLETE_A));
      await store.putCameraFrame(cameraFrameFor(ATHLETE_B));
    });

    const { files } = await runExport();

    expect(files.filter((file) => file.mediaType === 'image/jpeg')).toHaveLength(1);
    expect((manifestOf(files)['camera'] as Record<string, unknown>)['kept']).toBe(1);
  });

  it('bounds one run and says in the manifest that it did', async () => {
    // ⚠️ **`+ 25`, and the margin is the whole point of this case.** It seeded
    // exactly `LIMIT + 1` — and the implementation it was written against read
    // `listCameraFrames(LIMIT + 1)` and reported *that list's length* as
    // `kept`, so the capped answer and the true answer were both 201 and the
    // assertion could not fail. A rider holding three hundred was told the
    // archive contained "200 of 201": they conclude one picture is missing,
    // erase the device, and have lost a hundred. Any seed strictly greater
    // than `LIMIT + 1` separates the two reads; 25 is far enough clear that a
    // future off-by-one in the budget cannot close the gap again.
    const held = ACCOUNT_EXPORT_FRAME_LIMIT + 25;
    await seedLibrary(1);
    await harness.write(async (store) => {
      for (let index = 0; index < held; index += 1) {
        await store.putCameraFrame(cameraFrameFor(ATHLETE_A, { length: 64 }));
      }
    });

    const { files } = await runExport();
    const camera = manifestOf(files)['camera'] as Record<string, unknown>;

    expect(files.filter((file) => file.mediaType === 'image/jpeg')).toHaveLength(
      ACCOUNT_EXPORT_FRAME_LIMIT,
    );
    // ⚠️ The honest record: the archive says how many this device holds AND how
    // many it contains, so a rider can tell the difference without counting
    // files. `written < kept` is the state, not a failure.
    expect(camera['written']).toBe(ACCOUNT_EXPORT_FRAME_LIMIT);
    expect(camera['kept']).toBe(held);
    // Stated as the inequality a rider actually reasons with, so that a `kept`
    // silently clamped to the budget is red here however the clamp arrives.
    expect(camera['kept']).toBeGreaterThan(ACCOUNT_EXPORT_FRAME_LIMIT + 1);
    expect((camera['files'] as string[]).length).toBe(camera['written']);
  });

  it('writes no picture at all when the rider pressed Stop', async () => {
    // ⚠️ A Stop used to skip every remaining RIDE and then go on to write up to
    // two hundred photographs — the opposite of what a rider pressing Stop
    // asked for, on the most sensitive thing in the archive. `written < kept`
    // is what says the archive is short, exactly as it does for a budget.
    await seedLibrary(1);
    await harness.write(async (store) => {
      for (let index = 0; index < 3; index += 1) {
        await store.putCameraFrame(cameraFrameFor(ATHLETE_A, { length: 64 }));
      }
    });
    const controller = new AbortController();
    controller.abort();

    const { files } = await runExport({ signal: controller.signal });
    const camera = manifestOf(files)['camera'] as Record<string, unknown>;

    expect(files.filter((file) => file.mediaType === 'image/jpeg')).toHaveLength(0);
    expect(camera['written']).toBe(0);
    // Still the truth about the device: a Stop shortens the archive, it does
    // not change what this device is holding.
    expect(camera['kept']).toBe(3);
  });

  it('stops between two pictures, not only before the first', async () => {
    // ⚠️ **The case the one above cannot make.** Aborting before the run starts
    // is caught by the read-skipping guard *or* by the loop's own break, so
    // that test stays green with either one deleted. A rider who presses Stop
    // is almost never doing it before the first file — they are doing it while
    // files are going past — and only the break inside the loop answers that.
    await seedLibrary(1);
    await harness.write(async (store) => {
      for (let index = 0; index < 6; index += 1) {
        await store.putCameraFrame(cameraFrameFor(ATHLETE_A, { length: 64 }));
      }
    });
    const controller = new AbortController();
    const files: DownloadableFile[] = [];

    await harness.read(async (store) =>
      exportEverything({
        store,
        athleteId: ATHLETE_A,
        format: 'gpx',
        signal: controller.signal,
        onFile: (file) => {
          files.push(file);
          // Stop the moment the first picture has been handed over.
          if (file.mediaType === 'image/jpeg') {
            controller.abort();
          }
        },
      }),
    );

    const camera = manifestOf(files)['camera'] as Record<string, unknown>;
    expect(files.filter((file) => file.mediaType === 'image/jpeg')).toHaveLength(1);
    expect(camera['written']).toBe(1);
    expect(camera['kept']).toBe(6);
  });

  it('names a file after an instant and an ordinal, never after a ride', () => {
    // ADR 0004 decision D binds every layer that formats location data into a
    // string, and a ride's name is routinely a place.
    expect(cameraFrameFileName(1_700_000_000, 3)).toBe('picture-1700000000-3.jpg');
    expect(cameraFrameFileName(1_700_000_000, 3)).not.toMatch(/ride|morning|home/i);
  });

  it('puts no picture inside a shared activity file', async () => {
    // ADR 0029 D-3: *"An activity export to a third party never carries a
    // frame, whatever the rider's visibility setting says."* The account export
    // is `retained`; a ride file is what a rider hands to somebody.
    await seedLibrary(1);
    const mine = cameraFrameFor(ATHLETE_A);
    await harness.write(async (store) => store.putCameraFrame(mine));

    const { files } = await runExport();

    const signature = mine.bytes.subarray(32, 48);
    for (const file of files.filter((each) => each.mediaType !== 'image/jpeg')) {
      expect(
        containsBytes(file.bytes, signature),
        `${file.fileName} contains the picture's bytes`,
      ).toBe(false);
    }
  });
});

/* -------------------------------------------------------------------------- *
 * #528, ADR 0033 D-7: the side camera's framing reference comes back too.
 * -------------------------------------------------------------------------- */

describe('exporting the side camera’s framing reference (#528)', () => {
  it('carries it in the manifest, every number, read through the real store', async () => {
    await seedLibrary(1);
    const mine = framingReferenceFor(ATHLETE_A);
    await harness.write(async (store) => store.putFramingReference(mine));

    const { files } = await runExport();
    const reference = manifestOf(files)['framingReference'] as Record<string, unknown>;

    expect(reference['aspect']).toBe(mine.aspect);
    expect(reference['landmarks']).toStrictEqual(mine.landmarks);
    // #530, D-7: whether that session's framing check passed travels with it.
    expect(reference['check']).toBe(mine.check);
    // Fields, not the row: the athlete is the manifest's own, not repeated.
    expect(Object.keys(reference).sort()).toStrictEqual(['aspect', 'check', 'landmarks']);
  });

  it('writes down that a reference from before #530 has no recorded verdict', async () => {
    await seedLibrary(1);
    const before = framingReferenceWithoutCheck(ATHLETE_A);
    await harness.write(async (store) => store.putFramingReference(before));
    const { files } = await runExport();
    const reference = manifestOf(files)['framingReference'] as Record<string, unknown>;
    expect(reference).toHaveProperty('check', null);
  });

  it('says there is none rather than omitting the key', async () => {
    await seedLibrary(1);
    const { files } = await runExport();
    expect(manifestOf(files)).toHaveProperty('framingReference', null);
  });

  it('carries no other athlete’s', async () => {
    await seedLibrary(1);
    await harness.write(async (store) => store.putFramingReference(framingReferenceFor(ATHLETE_B)));
    const { files } = await runExport();
    expect(manifestOf(files)['framingReference']).toBeNull();
  });
});

/** Whether `haystack` contains `needle`, as bytes. */
function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    for (const [offset, byte] of needle.entries()) {
      if (haystack[start + offset] !== byte) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- *
 * #388: the side camera's report on a ride comes back with that ride.
 * -------------------------------------------------------------------------- */

describe('exporting the side camera’s reports (#388)', () => {
  function entries(files: readonly DownloadableFile[]): Record<string, unknown>[] {
    return manifestOf(files)['activities'] as Record<string, unknown>[];
  }

  it('carries a filmed ride’s sentences in that ride’s manifest entry, read through the real store', async () => {
    const { written } = await seedLibrary(2);
    const filmed = written[1]?.ride;
    expect(filmed).toBeDefined();
    if (filmed === undefined) {
      return;
    }
    const report = sideCameraReportFor(ATHLETE_A, filmed.id);
    await harness.write(async (store) => store.putSideCameraReport(report));

    const { files } = await runExport();
    const entry = entries(files).find((each) => each['activityId'] === filmed.id);
    expect(entry?.['sideCameraReport']).toStrictEqual({
      summary: report.summary,
      observations: report.observations,
      // #801: the pose summary, every field named — and a kind the session
      // did not compare is absent from `differences`, not a zero.
      pose: {
        differences: report.pose?.differences,
        posed: report.pose?.posed,
        noRider: report.pose?.noRider,
        unreadable: report.pose?.unreadable,
        source: report.pose?.source,
      },
    });
    const kinds = Object.keys(
      (entry?.['sideCameraReport'] as { pose: { differences: object } }).pose.differences,
    );
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.length).toBeLessThan(5);
  });

  it('writes a report’s pose summary as null, not nothing, when the session compared nothing (#801)', async () => {
    const { written } = await seedLibrary(1);
    const filmed = written[0]?.ride;
    expect(filmed).toBeDefined();
    if (filmed === undefined) {
      return;
    }
    const report = { ...sideCameraReportFor(ATHLETE_A, filmed.id), pose: null };
    await harness.write(async (store) => store.putSideCameraReport(report));
    const { files } = await runExport();
    const entry = entries(files).find((each) => each['activityId'] === filmed.id);
    expect(entry?.['sideCameraReport']).toHaveProperty('pose', null);
  });

  it('writes null, not nothing, for a ride that was not filmed', async () => {
    await seedLibrary(2);
    const { files } = await runExport();
    for (const entry of entries(files)) {
      expect(entry).toHaveProperty('sideCameraReport', null);
    }
  });

  /**
   * Overwrites one ride's stored report row with `observations` it cannot
   * decode — what a later build's longer report looks like to this one — by
   * the database directly, past the store's own validation on the way in.
   */
  async function corruptReportRow(ride: ActivityId): Promise<void> {
    await corruptRow('sideCameraReports', ride, { observations: ['x'.repeat(10_000)] });
  }

  /** {@link corruptReportRow}, for any per-ride table and any overwrite. */
  async function corruptRow(
    tableName: string,
    ride: ActivityId,
    overwrite: Record<string, unknown>,
  ): Promise<void> {
    await harness.discard();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(harness.databaseName);
      opening.onsuccess = () => {
        resolve(opening.result);
      };
      opening.onerror = () => {
        reject(new Error('could not open the database'));
      };
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(tableName, 'readwrite');
        const table = transaction.objectStore(tableName);
        const reading = table.get(ride);
        reading.onsuccess = () => {
          const row = reading.result as Record<string, unknown>;
          table.put({ ...row, ...overwrite });
        };
        transaction.oncomplete = () => {
          resolve();
        };
        transaction.onerror = () => {
          reject(new Error('could not write the row'));
        };
      });
    } finally {
      database.close();
    }
  }

  it('does not abort the whole export for one report it cannot read, and says so in that ride’s entry', async () => {
    // #561's review: one undecodable row used to throw out of the loop and
    // take the rider's whole pre-erase archive with it.
    const { written } = await seedLibrary(3);
    const broken = written[1]?.ride;
    const fine = written[2]?.ride;
    expect(broken).toBeDefined();
    expect(fine).toBeDefined();
    if (broken === undefined || fine === undefined) {
      return;
    }
    await harness.write(async (store) => {
      await store.putSideCameraReport(sideCameraReportFor(ATHLETE_A, broken.id));
      await store.putSideCameraReport(sideCameraReportFor(ATHLETE_A, fine.id));
    });
    await corruptReportRow(broken.id);
    // The store does refuse that row, read back through a fresh connection,
    // so the case below is about the export and not about a lenient store.
    await expect(
      harness.read(async (store) => store.getSideCameraReport(ATHLETE_A, broken.id)),
    ).rejects.toThrow();

    const { files, report } = await runExport();
    expect(report.exported).toBe(3);
    const listed = entries(files);
    expect(listed).toHaveLength(3);
    const brokenEntry = listed.find((each) => each['activityId'] === broken.id);
    expect(brokenEntry?.['written']).toBe(true);
    expect(brokenEntry?.['sideCameraReport']).toStrictEqual({
      unreadable: SIDE_CAMERA_REPORT_UNREADABLE,
    });
    // Nothing of the row is carried: not its sentences, not the store's message.
    expect(JSON.stringify(brokenEntry)).not.toContain('xxxx');
    // The ride after it is exported whole, report and all.
    expect(listed.find((each) => each['activityId'] === fine.id)?.['sideCameraReport']).toEqual(
      expect.objectContaining({ summary: expect.any(String) as unknown }),
    );
  });

  describe('a ride’s badge facts (#947)', () => {
    it('carries them in that ride’s entry, every field named, and null where none were worked out', async () => {
      const { written } = await seedLibrary(2);
      const ridden = written[1]?.ride;
      if (ridden === undefined) throw new Error('no ride');
      await harness.write(async (store) =>
        store.setActivityRideFacts(ATHLETE_A, ridden.id, {
          ascent: metres(240),
          bestPower: [{ duration: seconds(60), power: watts(380) }],
          workoutFinished: true,
          ghostRaced: true,
        }),
      );
      const { files } = await runExport();
      const all = entries(files);
      expect(all.find((each) => each['activityId'] === ridden.id)?.['rideFacts']).toStrictEqual({
        ascent: 240,
        bestPower: [{ duration: 60, power: 380 }],
        workoutFinished: true,
        ghostRaced: true,
      });
      const other = all.find((each) => each['activityId'] !== ridden.id);
      expect(other).toHaveProperty('rideFacts', null);
    });

    it('carries a ride’s re-plan decisions, each with its own keys and no other — #1244', async () => {
      const { written } = await seedLibrary(1);
      const ridden = written[0]?.ride;
      if (ridden === undefined) throw new Error('no ride');
      const replans = [
        {
          decision: 'accepted',
          move: { kind: 'shorten-block', block: 2, minutes: 2 },
          reason: 'heart-rate-high',
          revision: 1,
          at: seconds(1_700_000_300),
        },
        { decision: 'not-applied', why: 'kept', revision: 1, at: seconds(1_700_000_320) },
        { decision: 'refused', rule: 'P1', at: seconds(1_700_000_900) },
      ] as const;
      await harness.write(async (store) =>
        store.setActivityRideFacts(ATHLETE_A, ridden.id, { replans }),
      );
      const { files } = await runExport();
      expect(
        entries(files).find((each) => each['activityId'] === ridden.id)?.['rideFacts'],
      ).toStrictEqual({ replans });
    });

    it('carries a ride’s races, each field named and nothing of any other rider — #785 (#1360’s review, B1)', async () => {
      const { written } = await seedLibrary(1);
      const ridden = written[0]?.ride;
      if (ridden === undefined) throw new Error('no ride');
      const races = [
        { roomId: 'ab'.repeat(16), place: 2, finishers: 5 },
        { roomId: 'room-2', place: null, finishers: null, crossedTheLine: true as const },
        // #1364: a place among the riders already across, field by field.
        {
          roomId: 'room-3',
          place: null,
          finishers: null,
          crossedTheLine: true as const,
          placeAcross: 2,
          across: 4,
        },
      ];
      // Written through the store's own path and read back by the export
      // through the store, as a rider's export reads it.
      await harness.write(async (store) =>
        store.setActivityRideFacts(ATHLETE_A, ridden.id, { workoutFinished: true, races }),
      );
      const { files } = await runExport();
      expect(
        entries(files).find((each) => each['activityId'] === ridden.id)?.['rideFacts'],
      ).toStrictEqual({ workoutFinished: true, races });
    });

    it('carries a ride’s workout blocks, each with its own keys — #1319', async () => {
      const { written } = await seedLibrary(1);
      const ridden = written[0]?.ride;
      if (ridden === undefined) throw new Error('no ride');
      const workoutBlocks = [
        {
          outcome: 'cut-short',
          eased: true,
          block: { kind: 'steady', seconds: seconds(600), target: 0.6 },
          startedAt: 1_700_000_000,
          elapsedTime: 300,
          movingTime: 290,
          averagePower: 150,
        },
        { outcome: 'skipped', block: { kind: 'free-ride', seconds: seconds(300) } },
      ] as const;
      await harness.write(async (store) =>
        store.setActivityRideFacts(ATHLETE_A, ridden.id, { workoutBlocks } as never),
      );
      const { files } = await runExport();
      expect(
        entries(files).find((each) => each['activityId'] === ridden.id)?.['rideFacts'],
      ).toStrictEqual({ workoutBlocks });
    });
  });

  describe('a ride’s write-up (#800, #801)', () => {
    it('carries it in that ride’s entry, every field named, read through the real store', async () => {
      const { written } = await seedLibrary(2);
      const analysed = written[1]?.ride;
      expect(analysed).toBeDefined();
      if (analysed === undefined) {
        return;
      }
      const writeUp = rideWriteUpFor(ATHLETE_A, analysed.id);
      await harness.write(async (store) => store.putRideWriteUp(writeUp));
      const { files } = await runExport();
      const entry = entries(files).find((each) => each['activityId'] === analysed.id);
      expect(entry?.['rideWriteUp']).toStrictEqual({
        text: writeUp.text,
        templateId: writeUp.templateId,
        templateVersion: writeUp.templateVersion,
        source: writeUp.source,
        includedPose: writeUp.includedPose,
        missingSections: writeUp.missingSections,
        writtenAt: writeUp.writtenAt,
      });
    });

    it('writes null, not nothing, for a ride no model was asked about', async () => {
      await seedLibrary(2);
      const { files } = await runExport();
      for (const entry of entries(files)) {
        expect(entry).toHaveProperty('rideWriteUp', null);
      }
    });

    it('says a write-up it cannot read is there, and carries nothing of it', async () => {
      const { written } = await seedLibrary(2);
      const analysed = written[0]?.ride;
      if (analysed === undefined) {
        throw new Error('no ride');
      }
      await harness.write(async (store) =>
        store.putRideWriteUp(rideWriteUpFor(ATHLETE_A, analysed.id)),
      );
      await corruptRow('rideWriteUps', analysed.id, { text: 'zzzz\u0007' });
      await expect(
        harness.read(async (store) => store.getRideWriteUp(ATHLETE_A, analysed.id)),
      ).rejects.toThrow();
      const { files, report } = await runExport();
      expect(report.exported).toBe(2);
      const entry = entries(files).find((each) => each['activityId'] === analysed.id);
      expect(entry?.['rideWriteUp']).toStrictEqual({ unreadable: RIDE_WRITE_UP_UNREADABLE });
      expect(JSON.stringify(entry)).not.toContain('zzzz');
    });

    it('carries no other athlete’s write-up', async () => {
      await seedLibrary(1);
      const theirs = rideFor(ATHLETE_B);
      await harness.write(async (store) => {
        await store.putActivity(theirs);
        await store.putRideWriteUp(rideWriteUpFor(ATHLETE_B, theirs.id));
      });
      const { files } = await runExport();
      const text = new TextDecoder().decode(
        files.find((file) => file.fileName === MANIFEST_FILE_NAME)?.bytes,
      );
      expect(text).not.toContain(ATHLETE_B);
    });
  });

  /**
   * #816, from #819's review: both readers narrow their catch to
   * `StoreDecodeError` and rethrow anything else, and nothing tested the
   * rethrow. A plain `Error` is the store or this client being broken, and an
   * export that swallowed it would list the ride as having no report.
   */
  it.each(['getSideCameraReport', 'getRideWriteUp', 'listLaps'] as const)(
    'does not swallow an error from %s that is not a row it cannot decode',
    async (method) => {
      await seedLibrary(1);
      const broken = new Error('the store is broken');
      await expect(
        harness.read(async (store) =>
          exportEverything({
            store: new Proxy(store, {
              get(target, property, receiver) {
                if (property === method) {
                  return () => Promise.reject(broken);
                }
                const value: unknown = Reflect.get(target, property, receiver);
                if (typeof value !== 'function') {
                  return value;
                }
                const call = value as (...args: unknown[]) => unknown;
                return (...args: unknown[]) => call.apply(target, args);
              },
            }),
            athleteId: ATHLETE_A,
            format: 'gpx',
            onFile: () => undefined,
          }),
        ),
      ).rejects.toBe(broken);
    },
  );

  it('carries no other athlete’s report', async () => {
    await seedLibrary(1);
    const theirs = rideFor(ATHLETE_B);
    await harness.write(async (store) => {
      await store.putActivity(theirs);
      await store.putSideCameraReport(sideCameraReportFor(ATHLETE_B, theirs.id));
    });
    const { files } = await runExport();
    const text = new TextDecoder().decode(
      files.find((file) => file.fileName === MANIFEST_FILE_NAME)?.bytes,
    );
    expect(text).not.toContain(ATHLETE_B);
  });
});
