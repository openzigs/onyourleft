// SPDX-License-Identifier: Apache-2.0

/**
 * **A threshold test ride keeps which test it was** — #3834, Owner decision
 * D2: the ride's page works out the same estimate the Ride screen offered,
 * so the ride keeps which test it was ridden as, where its blocks begin and
 * the number it was ridden against (`RideFacts.thresholdTest`).
 *
 * Through the real store on a fresh connection: written by `putActivity`,
 * read by `getActivity` for its rider only. ⚠️ **A fact that does not read is
 * dropped whole, never the ride** — on the way in (the store's own write
 * path) and on the way out (a row planted with a raw Dexie handle, because
 * the store will not write one).
 */

import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';

import { thresholdTestFactOf } from './persisted';
import type { ThresholdTestFact } from './records';
import { SCHEMA_VERSIONS, TABLE } from './schema';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  rideFor,
  seedAthletes,
  type StoreHarness,
} from './testing';

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function opened(): Promise<StoreHarness> {
  const open = createStoreHarness();
  harness = open;
  await seedAthletes(open);
  return open;
}

async function behindTheStore<T>(
  databaseName: string,
  use: (raw: Dexie) => Promise<T>,
): Promise<T> {
  const raw = new Dexie(databaseName);
  SCHEMA_VERSIONS.forEach((stores, index) => {
    raw.version(index + 1).stores(stores);
  });
  try {
    return await use(raw);
  } finally {
    raw.close();
  }
}

const FACT: ThresholdTestFact = {
  test: 'ramp',
  firstBlock: 3,
  thresholdWatts: 230,
  against: 'starting-point',
};

/** Facts that do not read, each for one reason. */
const BAD: readonly unknown[] = [
  'ramp',
  [FACT],
  { ...FACT, test: 'step-test' },
  { ...FACT, firstBlock: -1 },
  { ...FACT, firstBlock: 1.5 },
  { ...FACT, firstBlock: '3' },
  { ...FACT, thresholdWatts: 0 },
  { ...FACT, thresholdWatts: Number.POSITIVE_INFINITY },
  { ...FACT, thresholdWatts: '230' },
  { ...FACT, against: 'someone' },
];

describe('the threshold test kept with its ride — #3834', () => {
  it('is written by putActivity and read back on a fresh connection, by its rider only', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, { rideFacts: { workoutFinished: true, thresholdTest: FACT } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => ({
        mine: await store.getActivity(ATHLETE_A, ride.id),
        theirs: await store.getActivity(ATHLETE_B, ride.id),
      }),
    );
    expect(read.mine?.rideFacts).toStrictEqual({ workoutFinished: true, thresholdTest: FACT });
    expect(read.theirs).toBeUndefined();
  });

  it('keeps a fact with no threshold and no "against" without inventing either', async () => {
    const open = await opened();
    const bare: ThresholdTestFact = { test: 'twenty-minute', firstBlock: 0 };
    const ride = rideFor(ATHLETE_A, { rideFacts: { thresholdTest: bare } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.thresholdTest).toStrictEqual(bare);
  });

  it('is absent from a ride saved without it', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, { rideFacts: {} });
    await open.write(async (store) => store.putActivity(ride));
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.rideFacts).toStrictEqual({});
  });

  it.each(BAD.map((fact) => [JSON.stringify(fact), fact]))(
    'drops %s whole and keeps the ride, on the way in and on the way out',
    async (_name, bad) => {
      expect(thresholdTestFactOf(bad)).toBeUndefined();
      const open = await opened();
      const ride = rideFor(ATHLETE_A, {
        rideFacts: { workoutFinished: true, thresholdTest: bad as never },
      });
      await open.write(async (store) => store.putActivity(ride));
      expect(
        (await open.read((store) => store.getActivity(ATHLETE_A, ride.id)))?.rideFacts,
      ).toStrictEqual({ workoutFinished: true });

      const planted = rideFor(ATHLETE_A, {
        rideFacts: { workoutFinished: true, thresholdTest: FACT },
      });
      await open.write(async (store) => store.putActivity(planted));
      await open.discard();
      await behindTheStore(open.databaseName, async (raw) => {
        const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
        const row = await table.get(planted.id);
        await table.put({ ...row, rideFacts: { workoutFinished: true, thresholdTest: bad } });
      });
      const read = await open.read((store) => store.getActivity(ATHLETE_A, planted.id));
      expect(read?.id).toBe(planted.id);
      expect(read?.rideFacts).toStrictEqual({ workoutFinished: true });
    },
  );
});
