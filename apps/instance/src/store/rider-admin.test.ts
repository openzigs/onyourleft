// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's pages about riders read, asked of the store itself (#5119,
 * ADR 0130 D-2, D-6): the owner is checked where the data is read, whatever
 * its caller had checked, and an entry and its page are both there or neither.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase } from './node-sqlite.ts';
import type { LookUp, RidersQuery } from './rider-admin.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const EVERYBODY: RidersQuery = { state: null, sort: 'newest', search: null, after: null };
const keyOf = (athlete: string): string => registrationFixture(athlete).key.publicKey;
const lookUp = (athleteId: string, ownerKey: string): LookUp => ({
  owner: { athleteId, ownerKey },
  tokenSha256: '0'.repeat(64),
  source: 'admin_loopback',
  at: 1_790_003_000,
  outside: false,
  stops: true,
});

async function twoRiders(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete({ ...registrationFixture(ATHLETE_B), joinedBy: 'invitation' });
  });
  return harness;
}

const inFile = (h: StoreHarness, sql: string): void => {
  const database = openDatabase(h.path);
  try {
    database.exec(sql);
  } finally {
    database.close();
  }
};
const entries = (h: StoreHarness) => h.read((store) => store.listOperatorLogPage(undefined, 100));
const riders = (h: StoreHarness, owner = lookUp(ATHLETE_A, keyOf(ATHLETE_A))) =>
  h.write((store) => store.listRidersForOwner(owner, EVERYBODY));

describe('listRidersForOwner (#5119)', () => {
  it('answers the owner, with its entry, and how each account joined', async () => {
    const h = await twoRiders();
    const page = await riders(h);
    if (page === 'gone') throw new Error('no page');
    expect(page.riders.map(({ id, joinedBy }) => [id, joinedBy]).sort()).toEqual(
      [
        [ATHLETE_A, null],
        [ATHLETE_B, 'invitation'],
      ].sort(),
    );
    expect(await entries(h)).toMatchObject([
      { action: 'riders_listed', detail: 'shown=2', source: 'admin_loopback' },
    ]);
  });

  it.each([
    ['another athlete, with the owner’s key', ATHLETE_B, keyOf(ATHLETE_A), ''],
    ['the owner, with another’s key', ATHLETE_A, keyOf(ATHLETE_B), ''],
    ['an athlete who is not there', 'nobody', keyOf(ATHLETE_A), ''],
    [
      'the owner, whose key was revoked',
      ATHLETE_A,
      keyOf(ATHLETE_A),
      `update device_key set revoked_at = 5 where athlete_id = '${ATHLETE_A}'`,
    ],
    [
      'the owner, suspended',
      ATHLETE_A,
      keyOf(ATHLETE_A),
      `update athlete set suspended_at = 5 where id = '${ATHLETE_A}'`,
    ],
    [
      'the owner, not yet active',
      ATHLETE_A,
      keyOf(ATHLETE_A),
      `update athlete set registration_state = 'pending' where id = '${ATHLETE_A}'`,
    ],
  ])('throws for %s, and writes no entry', async (_who, athleteId, ownerKey, before) => {
    const h = await twoRiders();
    inFile(h, before);
    await expect(riders(h, lookUp(athleteId, ownerKey))).rejects.toMatchObject({
      name: 'NotTheOwnerError',
      message: '',
    });
    expect(await entries(h)).toEqual([]);
  });

  it('leaves no entry of a page that could not be read', async () => {
    const h = await twoRiders();
    // Read once the entry is there, the device keys throw; before it, for the owner's check, they do not.
    inFile(h, 'alter table device_key rename to device_keys_elsewhere');
    inFile(
      h,
      `create view device_key as select public_key, athlete_id, revoked_at from device_keys_elsewhere
        where case when (select count(*) from operator_log) = 0 then 1 else abs(-9223372036854775808) end`,
    );
    await expect(riders(h)).rejects.toThrow('integer overflow');
    expect(await entries(h)).toEqual([]);
  });
});
