// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's pages change about one rider, asked of the store itself
 * (#5119, ADR 0130 D-2): the owner and the passkey's answer are asked where
 * the account is changed, whatever the caller had checked. What each change
 * does is `admin/rider-changes.test.ts`'s, through the pages.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { openDatabase } from './node-sqlite.ts';
import type { LookUp } from './rider-admin.ts';
import type { SqlStore } from './sql-store.ts';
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

const AT = 1_790_003_000;
const TOKEN = '0'.repeat(64);
const keyOf = (athlete: string): string => registrationFixture(athlete).key.publicKey;
const OWNER: LookUp = {
  owner: { athleteId: ATHLETE_A, ownerKey: keyOf(ATHLETE_A) },
  tokenSha256: TOKEN,
  source: 'admin_loopback',
  at: AT,
  outside: false,
  answerLasts: 900,
};

const inFile = (h: StoreHarness, sql: string): void => {
  const database = openDatabase(h.path);
  try {
    database.exec(sql);
  } finally {
    database.close();
  }
};
/** All that a change of either kind could have changed or logged. */
const kept = (h: StoreHarness): string => {
  const database = openDatabase(h.path);
  try {
    return JSON.stringify(
      ['device_key', 'session', 'account_change', 'operator_log'].map((table) =>
        database.prepare(`select * from ${table}`).all(),
      ),
    );
  } finally {
    database.close();
  }
};

async function start(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
  });
  inFile(
    harness,
    `insert into device_key (public_key, athlete_id, added_at) values ('${'b'.repeat(64)}', '${ATHLETE_B}', 1);
     insert into admin_session (token_sha256, athlete_id, owner_key, listener, strength, csrf_sha256, created_at, last_seen_at, expires_at, passkey_answered_at)
     values ('${TOKEN}', '${ATHLETE_A}', '${keyOf(ATHLETE_A)}', 'loopback', 'passkey', '${TOKEN}', ${String(AT)}, ${String(AT)}, ${String(AT + 7200)}, ${String(AT - 60)})`,
  );
  return harness;
}

const CALLS: Readonly<
  Record<string, (store: SqlStore, asked: LookUp, id: string) => Promise<unknown>>
> = {
  'the page to suspend': (store, asked, id) => store.readRiderToDecide(asked, id, null),
  'the sessions': (store, asked, id) => store.endRiderSessionsAsOwner(asked, id, 'other'),
  'a device': (store, asked, id) =>
    store.revokeRiderDeviceAsOwner(
      asked,
      id,
      { publicKey: 'b'.repeat(64), heldSince: AT - 604_800 },
      'other',
    ),
};

describe.each(Object.entries(CALLS))('%s (#5119, ADR 0130 D-2)', (_what, call) => {
  it.each([
    ['another athlete, with the owner’s key', { athleteId: ATHLETE_B, ownerKey: keyOf(ATHLETE_A) }],
    ['the owner, with another’s key', { athleteId: ATHLETE_A, ownerKey: keyOf(ATHLETE_B) }],
    ['an athlete who is not there', { athleteId: 'nobody', ownerKey: keyOf(ATHLETE_A) }],
  ])('is refused to %s, and nothing is changed or logged', async (_who, owner) => {
    const h = await start();
    const before = kept(h);
    await expect(h.write((store) => call(store, { ...OWNER, owner }, ATHLETE_B))).rejects.toThrow();
    expect(kept(h)).toBe(before);
  });

  it('asks for the passkey where its answer is 15 minutes old, or was never given', async () => {
    const h = await start();
    const before = kept(h);
    for (const answered of [AT - 900, 'null']) {
      inFile(h, `update admin_session set passkey_answered_at = ${String(answered)}`);
      expect(await h.write((store) => call(store, OWNER, ATHLETE_B))).toBe('ask');
    }
    expect(kept(h)).toBe(before);
    // The control: with an answer, it is made.
    inFile(h, `update admin_session set passkey_answered_at = ${String(AT - 60)}`);
    expect(await h.write((store) => call(store, OWNER, ATHLETE_B))).toBeInstanceOf(Object);
    expect(kept(h)).not.toBe(before);
  });

  it('is unknown for an id nobody has, with an entry that names none', async () => {
    const h = await start();
    const answer = await h.write((store) => call(store, OWNER, 'f'.repeat(32)));
    expect(answer).toBe('unknown');
    expect(kept(h)).toContain('"outcome":"refused"');
    expect(kept(h)).not.toContain('f'.repeat(32));
  });
});

it('leaves a room connection no session to last by, once the owner has ended it or revoked its device (#5119)', async () => {
  const [first, second, own] = ['c'.repeat(64), 'd'.repeat(64), 'e'.repeat(64)] as const;
  const lasting = async (h: StoreHarness): Promise<readonly string[]> =>
    // What a room asks of each session its riders came in with (`auth/room-sessions.ts`).
    [...(await h.write((store) => store.unrevokedSessions([first, second, own])))].sort();
  const h = await start();
  inFile(
    h,
    `insert into session (token_sha256, athlete_id, device_key, expires_at, scope)
     values ('${first}', '${ATHLETE_B}', '${'b'.repeat(64)}', ${String(AT + 99)}, 'full'),
            ('${second}', '${ATHLETE_B}', '${keyOf(ATHLETE_B)}', ${String(AT + 99)}, 'full'),
            ('${own}', '${ATHLETE_A}', '${keyOf(ATHLETE_A)}', ${String(AT + 99)}, 'full')`,
  );
  expect(await lasting(h)).toEqual([first, second, own]);
  const device = { publicKey: 'b'.repeat(64), heldSince: AT - 604_800 };
  await h.write((store) => store.revokeRiderDeviceAsOwner(OWNER, ATHLETE_B, device, 'other'));
  expect(await lasting(h)).toEqual([second, own]);
  await h.write((store) => store.endRiderSessionsAsOwner(OWNER, ATHLETE_B, 'other'));
  expect(await lasting(h)).toEqual([own]);
});
