// SPDX-License-Identifier: Apache-2.0

/**
 * **Deleting an athlete leaves nothing of theirs, and everything of everyone
 * else's.**
 *
 * [#35](https://github.com/openzigs/onyourleft/issues/35)'s fourth acceptance
 * criterion, in the shape a local-first store can have it:
 *
 * > A test enumerates every table containing athlete-scoped data and asserts
 * > each is empty for that athlete after deletion — **with the enumeration
 * > derived from the schema**, so a table added later by #12 or #13 fails the
 * > test rather than being silently missed.
 *
 * #35's revision block says the local half of that issue is already delivered
 * and this file should not duplicate it. It does not: #62 deletes one
 * *activity* from the local store. Nothing until now asserted the *athlete*
 * cascade against anything but a hand-written list of tables, and a
 * hand-written list is exactly what that criterion rules out.
 *
 * ## Why the enumeration is the whole point
 *
 * `deleteAthlete` names fifteen tables. Every one of them was added by hand, in
 * the pull request that added the table, by somebody who remembered. Schema
 * version 9 is the ninth time that had to happen, and the failure mode when it
 * does not is silent: the row survives under an athlete id that no longer
 * exists, no scoped read can reach it, and it sits on the device holding
 * whatever it held — for `streamBlobs` and `recordingChunks`, a GPS trace of
 * where a person who asked to be erased lives.
 *
 * So the table list here comes from `SCHEMA_VERSIONS`, merged the way Dexie
 * merges it. A table added in a future version is in this test the moment it is
 * in the schema, and it fails until the cascade covers it or the test is told
 * why it holds nothing athlete-scoped.
 *
 * ⚠️ **`UNSCOPED_TABLES` is the escape hatch and it is deliberately awkward.**
 * A table listed there is claimed to hold nothing belonging to an athlete. That
 * claim is checked rather than believed: the test asserts such a table really
 * has no row carrying an athlete key, so mislabelling one to silence a failure
 * turns a different assertion red. There are none today.
 *
 * ## Read through a second connection, not through the writer
 *
 * The counts come from a raw Dexie handle opened on the same database — the
 * `packages/store` pattern for reading what actually landed, used by
 * `migrations.test.ts` and three others. Counting through `ActivityStore`'s own
 * scoped reads would ask the code under test whether it deleted the rows, which
 * is the "wrong harness" cause in `docs/agents/quality-gate.md` section 5: a read filtered by the
 * same predicate as the delete returns nothing either way.
 */

import { unixSeconds } from '@onyourleft/domain';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AthleteHoldings } from './activity-store';
import { StoreConflictError } from './errors';
import { SCHEMA_VERSIONS } from './schema';
import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  createStoreHarness,
  lapFor,
  resetFixtureIds,
  rideFor,
  seedAthletes,
  seedEveryTable,
  seedRide,
} from './testing';
import type { StoreHarness } from './testing';

/**
 * The keys a row uses to say whose it is.
 *
 * Four rather than one because the store genuinely uses four: `athleteId` on
 * most rows, `createdBy` on a segment and a workout, `owner` on a world
 * corridor (#1545), and the primary key itself on `athletes` and `deviceKeys`,
 * which are keyed *by* the athlete.
 */
const ATHLETE_KEYS = ['athleteId', 'createdBy', 'owner'] as const;

/**
 * Tables whose primary key **is** the athlete id, so a row belongs to whoever
 * it is keyed by and carries no separate column saying so.
 */
const KEYED_BY_ATHLETE = new Set(['athletes', 'deviceKeys', 'matchCheckpoints']);

/**
 * Tables claimed to hold nothing athlete-scoped. Empty, and the assertion below
 * checks the claim rather than taking it.
 */
const UNSCOPED_TABLES: readonly string[] = [];

/** Every table the schema has ever declared, the way Dexie merges the versions. */
function tablesInSchema(): readonly string[] {
  const names = new Set<string>();
  for (const version of SCHEMA_VERSIONS) {
    for (const table of Object.keys(version)) {
      names.add(table);
    }
  }
  return [...names].sort();
}

/** Which athlete a row belongs to, or `undefined` if it says nothing about one. */
function ownerOfRow(table: string, key: unknown, row: Record<string, unknown>): string | undefined {
  for (const field of ATHLETE_KEYS) {
    const value = row[field];
    if (typeof value === 'string') {
      return value;
    }
  }
  if (KEYED_BY_ATHLETE.has(table) && typeof key === 'string') {
    return key;
  }
  return undefined;
}

/** The database itself, behind the store's back, and closed after. */
async function withRaw<T>(name: string, use: (database: Dexie) => Promise<T>): Promise<T> {
  const database = new Dexie(name);
  SCHEMA_VERSIONS.forEach((stores, index) => {
    database.version(index + 1).stores(stores);
  });
  await database.open();
  try {
    return await use(database);
  } finally {
    database.close();
  }
}

/** Rows per athlete, per table, read through a connection nothing wrote on. */
async function censusOf(databaseName: string): Promise<Map<string, Map<string, number>>> {
  const database = new Dexie(databaseName);
  SCHEMA_VERSIONS.forEach((stores, index) => {
    database.version(index + 1).stores(stores);
  });
  await database.open();
  try {
    const census = new Map<string, Map<string, number>>();
    for (const table of tablesInSchema()) {
      const counts = new Map<string, number>();
      await database.table(table).each((row: unknown, cursor) => {
        const owner = ownerOfRow(table, cursor.primaryKey, row as Record<string, unknown>);
        if (owner !== undefined) {
          counts.set(owner, (counts.get(owner) ?? 0) + 1);
        }
      });
      census.set(table, counts);
    }
    return census;
  } finally {
    database.close();
  }
}

describe('the erasure enumeration comes from the schema', () => {
  it('finds tables at all', () => {
    // Twelve stores existed at version 7; two arrived after it and #384's
    // `cameraFrames` is the fifteenth. A derivation that returned nothing would
    // make every assertion below vacuous.
    // #528's `framingReferences` is the sixteenth, #388's `sideCameraReports`
    // the seventeenth, #800's `rideWriteUps` the eighteenth, #776's
    // `syncBases` (#893's review) the nineteenth, #836's `riderTexts` the
    // twentieth, #898's `trustedDeviceKeys` the twenty-first, #1236's
    // `workoutGoals` the twenty-second, #1431's `recentlyDeleted` the
    // twenty-third, #1545's `worldCorridors` the twenty-fourth, #2891's
    // `riddenBlocks` the twenty-fifth.
    expect(tablesInSchema().length).toBeGreaterThanOrEqual(25);
  });

  it('claims no table is unscoped without that being checked', () => {
    // The escape hatch exists; nothing uses it. If something ever does, the
    // assertion in "every table is athlete-scoped" is what checks the claim.
    expect(UNSCOPED_TABLES).toStrictEqual([]);
  });
});

describe('deleting an athlete leaves nothing of theirs in any table', () => {
  let harness: StoreHarness;

  beforeEach(async () => {
    resetFixtureIds();
    harness = createStoreHarness();
    await seedAthletes(harness);
    for (const athlete of ATHLETES) {
      await seedEveryTable(harness, athlete);
    }
  });

  afterEach(async () => {
    await harness.destroy();
  });

  it('every table in the schema holds rows for every athlete before deletion', async () => {
    // Without this, "empty afterwards" passes for a table the fixture never
    // filled — the vacuous half of an erasure test, and the reason a criterion
    // that only checks emptiness afterwards is not enough.
    await harness.discard();
    const census = await censusOf(harness.databaseName);

    const unseeded = tablesInSchema().filter(
      (table) => !UNSCOPED_TABLES.includes(table) && (census.get(table)?.get(ATHLETE_A) ?? 0) === 0,
    );
    expect(
      unseeded,
      'this table has no row for ATHLETE_A, so an emptiness check on it would prove nothing',
    ).toStrictEqual([]);
  });

  it('every table is empty for the deleted athlete', async () => {
    await harness.write(async (store) => store.deleteAthlete(ATHLETE_A));
    await harness.discard();
    const census = await censusOf(harness.databaseName);

    const remaining = tablesInSchema().filter(
      (table) => (census.get(table)?.get(ATHLETE_A) ?? 0) > 0,
    );
    expect(
      remaining,
      'this table still holds rows for an athlete who asked to be erased',
    ).toStrictEqual([]);
  });

  it.each(tablesInSchema().filter((table) => table !== 'athletes'))(
    'finds something to erase in a device that holds one row, in %s — #5194',
    async (table) => {
      await harness.write(async (store) => {
        await store.deleteAthlete(ATHLETE_A);
        await store.ensureAthlete({
          id: ATHLETE_A,
          displayName: 'You',
          createdAt: unixSeconds(1_760_000_000),
        });
      });
      const holds = async (): Promise<boolean> =>
        harness.read(async (store) => store.holdsAnything(ATHLETE_A));
      // The bare row, and two other athletes' rows in every table, are nothing of hers.
      expect(await holds()).toBe(false);
      await harness.discard();
      await withRaw(harness.databaseName, async (database) => {
        const rows = database.table(table);
        // One of B's rows, made A's.
        const all = (await rows.toArray()) as Record<string, unknown>[];
        const theirs = all.find((row) => Object.values(row).includes(ATHLETE_B));
        if (theirs === undefined) throw new Error(`no row in ${table}`);
        await rows.put(
          Object.fromEntries(
            Object.entries(theirs).map(([field, value]) => [
              field,
              value === ATHLETE_B ? ATHLETE_A : field === 'id' ? 'only' : value,
            ]),
          ),
        );
      });
      expect(await holds(), 'an erase empties this table and is not offered for it').toBe(true);
    },
  );

  it('counts what the rider set on their own row as something to erase — #5194', async () => {
    await harness.write(async (store) => {
      await store.deleteAthlete(ATHLETE_A);
      await store.ensureAthlete({
        id: ATHLETE_A,
        displayName: 'You',
        createdAt: unixSeconds(1_760_000_000),
      });
      expect(await store.holdsAnything(ATHLETE_A)).toBe(false);
      await store.setAthleteBirthYear(ATHLETE_A, 1980);
      expect(await store.holdsAnything(ATHLETE_A)).toBe(true);
      // Cleared, it is nothing again.
      await store.setAthleteBirthYear(ATHLETE_A, undefined);
      expect(await store.holdsAnything(ATHLETE_A)).toBe(false);
    });
  });

  it('no other athlete loses a single row', async () => {
    await harness.discard();
    const before = await censusOf(harness.databaseName);

    await harness.write(async (store) => store.deleteAthlete(ATHLETE_A));
    await harness.discard();
    const after = await censusOf(harness.databaseName);

    // Both survivors, not one: with a single other athlete, "B kept their rows"
    // and "the delete did nothing to anybody but A" are the same statement, and
    // a cascade keyed on the wrong athlete would satisfy the weaker one.
    for (const survivor of [ATHLETE_B, ATHLETE_C]) {
      for (const table of tablesInSchema()) {
        expect(
          after.get(table)?.get(survivor) ?? 0,
          `${table} lost rows belonging to ${survivor}`,
        ).toBe(before.get(table)?.get(survivor) ?? 0);
      }
    }
  });

  it('erases nothing when the caller refuses what is held at that moment — #5068', async () => {
    await harness.discard();
    const before = await censusOf(harness.databaseName);
    const checked = await harness.read(async (store) => store.readHoldings(ATHLETE_A));
    // Written after the caller looked, and before the erase.
    const late = await seedRide(harness, ATHLETE_A);
    let seen: AthleteHoldings | undefined;
    await expect(
      harness.write(async (store) =>
        store.deleteAthlete(ATHLETE_A, {
          onlyIf: (held) => {
            seen = held;
            return held?.rides.length === checked.rides.length;
          },
        }),
      ),
    ).rejects.toThrow(StoreConflictError);
    expect(seen?.rides.map((ride) => ride.id)).toContain(late.id);
    await harness.discard();
    const after = await censusOf(harness.databaseName);
    for (const table of tablesInSchema())
      expect(after.get(table)?.get(ATHLETE_A) ?? 0, table).toBeGreaterThanOrEqual(
        before.get(table)?.get(ATHLETE_A) ?? 0,
      );
  });

  it('asks its condition in the transaction that deletes, so no write comes between — #5068', async () => {
    const other = createStoreHarness({ databaseName: harness.databaseName });
    try {
      const { rides } = await harness.read(async (store) => store.readHoldings(ATHLETE_A));
      // Open before the race, so the write waits for nothing but the erase.
      await other.read(async (store) => store.getAthlete(ATHLETE_A));
      let late: Promise<string> | undefined;
      await harness.write(async (store) => {
        const erase = store.deleteAthlete(ATHLETE_A, {
          onlyIf: (held) => held?.rides.length === rides.length,
        });
        late = other.write(async (second) =>
          second.putActivity(rideFor(ATHLETE_A, { name: 'Late' })).then(
            () => 'written',
            () => 'refused',
          ),
        );
        await erase;
      });
      // Its athlete has gone. Written, it would have gone with them, unseen.
      expect(await late).toBe('refused');
    } finally {
      await other.discard();
    }
  });

  it('erases when the caller accepts it, told every kind of thing a copy can hold — #5068', async () => {
    const [listed, routes, workouts, pictures, recordings] = await harness.read(async (store) =>
      Promise.all([
        store.listActivitySummaries(ATHLETE_A),
        store.listRoutes(ATHLETE_A),
        store.listWorkouts(ATHLETE_A),
        store.listCameraFrames(ATHLETE_A),
        store.readRecordingSessions(ATHLETE_A),
      ]),
    );
    let seen: AthleteHoldings | undefined;
    const counts = await harness.write(async (store) =>
      store.deleteAthlete(ATHLETE_A, {
        onlyIf: (held) => {
          seen = held;
          return true;
        },
      }),
    );
    expect(counts.activities).toBeGreaterThan(0);
    expect({ ...seen, pictures: [...(seen?.pictures ?? [])].sort() }).toStrictEqual({
      rides: listed,
      routes,
      workouts,
      pictures: pictures.map((picture) => picture.id).sort(),
      recordings,
      unlisted: [],
    });
    for (const rows of [listed, routes, workouts, pictures, recordings.sessions])
      expect(rows.length).toBeGreaterThan(0);
  });

  it('does not take the laps of a ride in Recently deleted for lost ones — #5098', async () => {
    const ride = rideFor(ATHLETE_A, { name: 'Deleted' });
    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putLap(lapFor(ride, 1));
      expect(await store.moveActivityToRecentlyDeleted(ATHLETE_A, ride.id, ride.startedAt)).toBe(
        true,
      );
    });
    const { rides, unlisted } = await harness.read(async (store) => store.readHoldings(ATHLETE_A));
    expect(rides.map((each) => each.id)).not.toContain(ride.id);
    expect(unlisted).toStrictEqual([]);
  });

  it('is idempotent — a retry after a crash is not an error', async () => {
    const first = await harness.write(async (store) => store.deleteAthlete(ATHLETE_A));
    const second = await harness.write(async (store) => store.deleteAthlete(ATHLETE_A));

    expect(first.activities).toBeGreaterThan(0);
    // Every count zero, without naming the fields: a count added to
    // `AthleteDeletionCounts` later is covered without editing this line.
    expect(Object.values(second).filter((count) => count !== 0)).toStrictEqual([]);
  });

  it('every row in every table says whose it is', async () => {
    // The claim `UNSCOPED_TABLES` would make, checked for every table rather
    // than only the ones that use it: a row that names no athlete cannot be
    // erased by an athlete-scoped cascade, whatever the cascade does.
    await harness.discard();
    const database = new Dexie(harness.databaseName);
    SCHEMA_VERSIONS.forEach((stores, index) => {
      database.version(index + 1).stores(stores);
    });
    await database.open();
    try {
      const anonymous: string[] = [];
      for (const table of tablesInSchema()) {
        await database.table(table).each((row: unknown, cursor) => {
          if (ownerOfRow(table, cursor.primaryKey, row as Record<string, unknown>) === undefined) {
            // The key is stringified only to name the offending row in the
            // failure message; Dexie types it as `IndexableType`, which
            // includes an array key, so it is JSON rather than `String`.
            anonymous.push(`${table}/${JSON.stringify(cursor.primaryKey)}`);
          }
        });
      }
      expect(
        anonymous,
        'this row belongs to nobody, so no athlete-scoped erasure can remove it',
      ).toStrictEqual([]);
    } finally {
      database.close();
    }
  });
});

describe('a row whose owner cannot be read — #5209', () => {
  /** What a row's owner can be damaged to, that IndexedDB will still store. */
  const DAMAGES: readonly (readonly [string, unknown])[] = [
    ['null', null],
    ['left out', undefined],
    ['empty', ''],
    ['a number', 7],
    ['an object', {}],
  ];

  /** The parts of each table's primary key. */
  const KEYS = new Map<string, readonly string[]>();
  {
    const declared = new Dexie('only-declared');
    SCHEMA_VERSIONS.forEach((stores, index) => {
      declared.version(index + 1).stores(stores);
    });
    for (const table of declared.tables)
      KEYS.set(table.name, [table.schema.primKey.keyPath ?? []].flat());
  }
  /** The tables that can hold one: in the rest the owner is the key, or a part of it. */
  const CAN_HOLD_ONE = tablesInSchema().filter(
    (table) =>
      !KEYED_BY_ATHLETE.has(table) &&
      !ATHLETE_KEYS.some((field) => KEYS.get(table)?.includes(field)),
  );

  let harness: StoreHarness;
  beforeEach(async () => {
    resetFixtureIds();
    harness = createStoreHarness();
    await seedAthletes(harness);
    await harness.write(async (store) => {
      await store.deleteAthlete(ATHLETE_B);
      await store.deleteAthlete(ATHLETE_C);
    });
    await seedEveryTable(harness, ATHLETE_A);
  });
  afterEach(async () => {
    await harness.destroy();
  });

  type Row = Record<string, unknown>;
  const whose = (row: Row): string | undefined =>
    ATHLETE_KEYS.find((field) => row[field] === ATHLETE_A);

  /** Damage the owner of the first of A's rows in `table`, and answer its key. */
  async function damageOwner(table: string, damage: unknown = null): Promise<unknown> {
    await harness.discard();
    return withRaw(harness.databaseName, async (database) => {
      const rows = (await database.table(table).toArray()) as Row[];
      const row = rows.find((each) => whose(each) !== undefined);
      const field = row === undefined ? undefined : whose(row);
      if (row === undefined || field === undefined) throw new Error(`no row in ${table}`);
      return database.table(table).put({ ...row, [field]: damage });
    });
  }

  /** The keys in a table, read behind the store's back. */
  async function keysIn(table: string): Promise<readonly unknown[]> {
    await harness.discard();
    return withRaw(harness.databaseName, async (database) =>
      database.table(table).toCollection().primaryKeys(),
    );
  }

  const holdings = async (): Promise<AthleteHoldings> =>
    harness.read(async (store) => store.readHoldings(ATHLETE_A));
  /** What is counted as in no copy, of one table. */
  const countedIn = async (table: string): Promise<readonly string[]> =>
    (await holdings()).unlisted.filter((each) => each.startsWith(`${table} `));
  const erase = async (athlete = ATHLETE_A): Promise<unknown> =>
    harness.write(async (store) => store.deleteAthlete(athlete));
  const addB = async (): Promise<void> => {
    await harness.write(async (store) =>
      store.ensureAthlete({
        id: ATHLETE_B,
        displayName: 'B',
        createdAt: unixSeconds(1_760_000_000),
      }),
    );
  };

  it('can be in sixteen tables, and the database refuses one in the rest', async () => {
    expect(CAN_HOLD_ONE).toHaveLength(16);
    for (const table of tablesInSchema().filter((each) => !CAN_HOLD_ONE.includes(each))) {
      const [key = ''] = KEYS.get(table) ?? [];
      await harness.discard();
      await withRaw(harness.databaseName, async (database) => {
        const row = (await database.table(table).toCollection().first()) as Row;
        await expect(database.table(table).put({ ...row, [key]: null }), table).rejects.toThrow();
      });
    }
  });

  it.each(CAN_HOLD_ONE)(
    'in %s, is counted as in no copy, and goes with the only athlete here',
    async (table) => {
      expect((await holdings()).unlisted).toStrictEqual([]);
      const key = await damageOwner(table);
      // That one and no other: not the rest of A's, and nothing of B's.
      expect(await countedIn(table)).toStrictEqual([`${table} ${JSON.stringify(key)}`]);
      expect(await keysIn(table)).toContainEqual(key);
      await erase();
      for (const each of tablesInSchema()) expect(await keysIn(each), each).toStrictEqual([]);
      expect((await holdings()).unlisted).toStrictEqual([]);
    },
  );

  it.each(CAN_HOLD_ONE)(
    'in %s, is counted and stays while another athlete is here, and goes with the last',
    async (table) => {
      await addB();
      await seedEveryTable(harness, ATHLETE_B);
      await harness.discard();
      const before = await censusOf(harness.databaseName);
      const key = await damageOwner(table);
      // That one and no other: not the rest of A's, and nothing of B's.
      expect(await countedIn(table)).toStrictEqual([`${table} ${JSON.stringify(key)}`]);
      await erase();
      await harness.discard();
      const after = await censusOf(harness.databaseName);
      for (const each of tablesInSchema()) {
        const theirs = before.get(each)?.get(ATHLETE_B) ?? 0;
        expect(after.get(each)?.get(ATHLETE_B), each).toBe(theirs);
        // Nothing but B's, and the one row that names nobody.
        expect(await keysIn(each), each).toHaveLength(theirs + (each === table ? 1 : 0));
      }
      expect(await keysIn(table)).toContainEqual(key);
      await erase(ATHLETE_B);
      for (const each of tablesInSchema()) expect(await keysIn(each), each).toStrictEqual([]);
    },
  );

  /** Give the first of A's rows in `table` another name, as damage would. */
  async function rename(table: string, to: string): Promise<unknown> {
    await harness.discard();
    return withRaw(harness.databaseName, async (database) => {
      const rows = (await database.table(table).toArray()) as Row[];
      const row = rows.find((each) => Object.values(each).includes(ATHLETE_A));
      if (row === undefined) throw new Error(`no row in ${table}`);
      return database.table(table).put(
        Object.fromEntries(
          Object.entries(row).map(([field, value]) => [
            field,
            // A row of its own, where the key is not the athlete's.
            value === ATHLETE_A ? to : KEYS.get(table)?.[0] === field ? 'only' : value,
          ]),
        ),
      );
    });
  }
  const WITH_OWNER = tablesInSchema().filter((table) => table !== 'athletes');

  it.each(WITH_OWNER)(
    'in %s, counts and goes as well when its owner is a text that is nobody’s — #5274',
    async (table) => {
      const key = await rename(table, ' ');
      expect(await countedIn(table)).toStrictEqual([`${table} ${JSON.stringify(key)}`]);
      expect(await erase()).toMatchObject({ leftBehind: 0 });
      for (const each of tablesInSchema()) expect(await keysIn(each), each).toStrictEqual([]);
    },
  );

  it.each(WITH_OWNER)(
    'in %s, never goes when it names an athlete of this device — #5274',
    async (table) => {
      await addB();
      const key = await rename(table, ATHLETE_B);
      expect(await countedIn(table)).toStrictEqual([]);
      expect(await erase()).toMatchObject({ leftBehind: 0 });
      for (const each of WITH_OWNER)
        expect(await keysIn(each), each).toStrictEqual(each === table ? [key] : []);
    },
  );

  it('is not made somebody’s by another damaged row — #5274', async () => {
    // One text that is nobody's does not make a second athlete of this device.
    await rename('routes', ' ');
    await damageOwner('privacyZones');
    await erase();
    for (const each of tablesInSchema()) expect(await keysIn(each), each).toStrictEqual([]);
  });

  it('says how many an erase left, for the other athlete here — #5274', async () => {
    await addB();
    await damageOwner('privacyZones');
    await rename('routes', ' ');
    expect(await erase()).toMatchObject({ leftBehind: 2 });
    expect(await erase(ATHLETE_B)).toMatchObject({ leftBehind: 0 });
    for (const each of tablesInSchema()) expect(await keysIn(each), each).toStrictEqual([]);
  });

  it.each(DAMAGES)('is one whose owner is %s', async (_, damage) => {
    const key = await damageOwner('routes', damage);
    expect(await countedIn('routes')).toStrictEqual([`routes ${JSON.stringify(key)}`]);
    await erase();
    expect(await keysIn('routes')).toStrictEqual([]);
  });

  it('is something to erase, when it is all there is, and not while another athlete is here', async () => {
    await damageOwner('privacyZones');
    await withRaw(harness.databaseName, async (database) => {
      for (const table of database.tables) if (table.name !== 'privacyZones') await table.clear();
      const zones = database.table('privacyZones');
      await zones.where('athleteId').equals(ATHLETE_A).delete();
    });
    const holds = async (): Promise<boolean> =>
      harness.read(async (store) => store.holdsAnything(ATHLETE_A));
    expect(await keysIn('privacyZones')).toHaveLength(1);
    expect(await holds()).toBe(true);
    await addB();
    expect(await holds()).toBe(false);
  });

  it('stops an erase whose caller saw the device before the damage', async () => {
    const checked = (await holdings()).unlisted.length;
    await damageOwner('routes');
    await expect(
      harness.write(async (store) =>
        store.deleteAthlete(ATHLETE_A, { onlyIf: (held) => held?.unlisted.length === checked }),
      ),
    ).rejects.toThrow(StoreConflictError);
    expect(await keysIn('routes')).not.toHaveLength(0);
  });
});
