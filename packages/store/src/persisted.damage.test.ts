// SPDX-License-Identifier: Apache-2.0

/**
 * A damaged row is refused in one way — #5208.
 *
 * The export goes on past a row that it cannot read, and it knows one by
 * `StoreDecodeError`. Anything else a decoder throws is a fault of the program
 * or of the disk, and stops it. So a decoder that lets a `TypeError` or a
 * `StoreValidationError` out costs the rider the copy of everything else.
 *
 * Every field of a real row of each table is damaged in turn, in objects and
 * lists within it too, so a field added later is asked about here.
 */

import Dexie from 'dexie';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { StoreDecodeError } from './errors';
import {
  fromPersistedActivityRecord,
  fromPersistedDeviceKey,
  fromPersistedTrimKey,
} from './identity';
import {
  decodedId,
  fromPersistedActivity,
  fromPersistedAthlete,
  fromPersistedCameraFrame,
  fromPersistedFramingReference,
  fromPersistedLap,
  fromPersistedPrivacyZone,
  fromPersistedRideWriteUp,
  fromPersistedRoute,
  fromPersistedSegment,
  fromPersistedSideCameraReport,
  fromPersistedWorkout,
} from './persisted';
import { ATHLETE_A, createStoreHarness, seedAthletes, seedEveryTable } from './testing';
import type { StoreHarness } from './testing';

const DECODERS: Readonly<Record<string, (row: never) => unknown>> = {
  athletes: fromPersistedAthlete,
  activities: fromPersistedActivity,
  laps: fromPersistedLap,
  routes: fromPersistedRoute,
  workouts: fromPersistedWorkout,
  segments: fromPersistedSegment,
  privacyZones: fromPersistedPrivacyZone,
  cameraFrames: fromPersistedCameraFrame,
  framingReferences: fromPersistedFramingReference,
  sideCameraReports: fromPersistedSideCameraReport,
  rideWriteUps: fromPersistedRideWriteUp,
  activityRecords: fromPersistedActivityRecord,
  deviceKeys: fromPersistedDeviceKey,
  trimKeys: fromPersistedTrimKey,
};

const DAMAGES: readonly unknown[] = [
  undefined,
  null,
  '',
  'friends',
  Number.NaN,
  -1,
  1e9,
  true,
  {},
  [],
  [null],
];

type Row = Record<string, unknown>;

/** Every place in a row, in its objects and its lists too; of a list, its first. */
function placesIn(value: unknown, path: readonly string[] = []): (readonly string[])[] {
  const plain =
    (typeof value === 'object' &&
      value !== null &&
      Object.getPrototypeOf(value) === Object.prototype) ||
    Array.isArray(value);
  if (!plain) return path.length === 0 ? [] : [path];
  const keys = Array.isArray(value) ? Object.keys(value).slice(0, 1) : Object.keys(value);
  return [
    ...(path.length === 0 ? [] : [path]),
    ...keys.flatMap((key) => placesIn((value as Row)[key], [...path, key])),
  ];
}

/** A copy of a row with one place damaged. */
function damaged(value: unknown, [key = '', ...rest]: readonly string[], damage: unknown): unknown {
  const copy = (Array.isArray(value) ? [...(value as unknown[])] : { ...(value as Row) }) as Row;
  copy[key] = rest.length === 0 ? damage : damaged(copy[key], rest, damage);
  return copy;
}

describe('a decoder refuses a damaged row as a damaged row', () => {
  let harness: StoreHarness;
  const rows = new Map<string, readonly Row[]>();

  beforeAll(async () => {
    harness = createStoreHarness();
    await seedAthletes(harness, [ATHLETE_A]);
    await seedEveryTable(harness, ATHLETE_A);
    await harness.discard();
    const database = new Dexie(harness.databaseName);
    await database.open();
    for (const table of Object.keys(DECODERS))
      rows.set(table, (await database.table(table).toArray()) as Row[]);
    database.close();
  });
  afterAll(async () => {
    await harness.destroy();
  });

  it.each(Object.entries(DECODERS))('in %s', (table, decode) => {
    const seeded = rows.get(table) ?? [];
    expect(seeded.length).toBeGreaterThan(0);
    const otherwise = new Set<string>();
    let refused = 0;
    for (const row of seeded) {
      // As it was written, it is read.
      decode(row as never);
      for (const place of placesIn(row))
        for (const damage of DAMAGES) {
          try {
            decode(damaged(row, place, damage) as never);
          } catch (error) {
            if (error instanceof StoreDecodeError) refused += 1;
            else otherwise.add(`${place.join('.')} = ${JSON.stringify(damage)}: ${String(error)}`);
          }
        }
    }
    expect([...otherwise]).toStrictEqual([]);
    expect(refused).toBeGreaterThan(0);
  });

  it('and lets a fault of the program out as it is', () => {
    const fault = (): never => {
      throw new TypeError('a fault');
    };
    expect(() => decodedId('ride.id', 'one', fault)).toThrow(TypeError);
  });
});
