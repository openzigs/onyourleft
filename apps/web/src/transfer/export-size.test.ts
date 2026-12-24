// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A ride this app exports is a ride it imports again, at any length it keeps.
 *
 * The importer takes a ride of at most `MAXIMUM_IMPORTED_SAMPLES`, 48 hours at
 * one a second, and a file of at most `maximumFileBytes(format)`. This holds
 * the two to each other: a short ride with every channel is exported by the
 * real exporter at two lengths, the difference is what one more second
 * writes, and that many bytes for every second of the longest ride must fit
 * in the largest file. Arithmetic from a short export, so no file of that
 * size is built here.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  beatsPerMinute,
  degreesCelsius,
  degreesLatitude,
  degreesLongitude,
  metresPerSecond,
  revolutionsPerMinute,
  watts,
} from '@onyourleft/domain';
import { MAXIMUM_FIT_FILE_BYTES, MAXIMUM_XML_DOCUMENT_BYTES } from '@onyourleft/fit';
import { activityId, type NewStreamSet } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';

import { exportActivity } from './export-activity';
import { maximumFileBytes, type ActivityFileFormat } from './file-format';
import { MAXIMUM_IMPORTED_SAMPLES, readActivityFile } from './read-activity-file';

const SHORT = 300;
const LONG = 600;

/**
 * What a point may grow by over a long ride that a short one does not show:
 * the distance so far is written with every point, and reaches seven digits
 * before the decimal point where a ride of ten minutes has four.
 */
const BYTES_A_POINT_FOR_A_LONGER_DISTANCE = 4;

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

/** Every channel, each value as wide as a ride writes it. */
function widestStreams(base: NewStreamSet, sampleCount: number): NewStreamSet {
  const each = <T>(value: (index: number) => T): T[] =>
    Array.from({ length: sampleCount }, (_, index) => value(index));
  return {
    ...base,
    sampleCount,
    channels: {
      power: each((index) => watts(1_000 + (index % 500))),
      heartRate: each((index) => beatsPerMinute(150 + (index % 40))),
      cadence: each((index) => revolutionsPerMinute(100 + (index % 20))),
      speed: each((index) => metresPerSecond(11 + (index % 7) / 8)),
      latitude: each((index) => degreesLatitude(-45.1234567 - index * 0.0000911)),
      longitude: each((index) => degreesLongitude(-122.1234567 - index * 0.0000911)),
      altitude: each((index) => altitudeMetres(1_234.4 + (index % 9) / 5)),
      temperature: each((index) => degreesCelsius(-11 - (index % 5))),
    },
  };
}

/** The bytes of a ride of `sampleCount` seconds, exported as `format` by the app's exporter. */
async function exported(format: ActivityFileFormat, sampleCount: number): Promise<Uint8Array> {
  const open = createStoreHarness();
  harness = open;
  await seedAthletes(open);
  const ride = rideFor(ATHLETE_A, {
    id: activityId(`size-${String(sampleCount)}`),
    hasPosition: true,
  });
  await open.write(async (store) => {
    await store.putActivity(ride);
    await store.putStreamSet(widestStreams(streamSetFor(ride, { sampleCount }), sampleCount));
  });
  const { file } = await open.read(async (store) =>
    exportActivity({ store, athleteId: ATHLETE_A, activityId: ride.id, format }),
  );
  await open.destroy();
  harness = undefined;
  return file.bytes;
}

describe('the longest ride this app keeps, exported, is a file it reads', () => {
  it.each(['tcx', 'gpx', 'fit'] as const)(
    'as %s: what a second writes, for every second of the longest ride, is within the largest file',
    async (format) => {
      const short = await exported(format, SHORT);
      const long = await exported(format, LONG);
      // The export is the real one: it reads back with every second in it.
      expect(readActivityFile(`ride.${format}`, long).sampleCount).toBe(LONG);

      const aPoint = (long.length - short.length) / (LONG - SHORT);
      expect(aPoint).toBeGreaterThan(format === 'fit' ? 10 : 200);
      const everythingElse = short.length - aPoint * SHORT;
      const longest =
        everythingElse + (aPoint + BYTES_A_POINT_FOR_A_LONGER_DISTANCE) * MAXIMUM_IMPORTED_SAMPLES;

      expect(longest).toBeLessThanOrEqual(maximumFileBytes(format));
    },
  );

  it('is 48 hours at one a second, against 128 MiB of GPX or TCX and 32 MiB of FIT', () => {
    expect(MAXIMUM_IMPORTED_SAMPLES).toBe(48 * 60 * 60);
    expect(MAXIMUM_XML_DOCUMENT_BYTES).toBe(128 * 1024 * 1024);
    expect(MAXIMUM_FIT_FILE_BYTES).toBe(32 * 1024 * 1024);
  });
});
