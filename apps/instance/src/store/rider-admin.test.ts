// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's pages about riders read, asked of the store itself (#5119,
 * ADR 0130 D-2, D-6): the owner is checked where the data is read, whatever
 * its caller had checked, and an entry and its page are both there or neither.
 */

import { sql } from 'kysely';
import { afterEach, describe, expect, it } from 'vitest';

import type { AuditQuery } from './audit.ts';
import { openDatabase } from './node-sqlite.ts';
import { openKysely } from './open-sql-store.ts';
import { EMAILS_AN_HOUR, LOG_ROWS_SHOWN, ROWS_SHOWN, type RiderQuery } from './one-rider.ts';
import {
  cutOf,
  excerpt,
  startOf,
  TEXT_SHOWN,
  type LookUp,
  type RidersQuery,
} from './rider-admin.ts';
import type { SignInsQuery } from './sign-ins-page.ts';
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
const EVERY_ENTRY: AuditQuery = {
  since: null,
  until: null,
  log: null,
  who: null,
  action: null,
  outcome: null,
  search: null,
  before: null,
};
const EVERY_SIGN_IN: SignInsQuery = {
  from: null,
  until: null,
  kind: null,
  country: null,
  who: null,
  after: null,
};
const tokenOf = (athlete: string): string => (athlete === ATHLETE_A ? '0' : '1').repeat(64);
const keyOf = (athlete: string): string => registrationFixture(athlete).key.publicKey;
const lookUp = (athleteId: string, ownerKey: string): LookUp => ({
  owner: { athleteId, ownerKey },
  tokenSha256: tokenOf(ATHLETE_A),
  source: 'admin_loopback',
  at: 1_790_003_000,
  outside: false,
  answerLasts: 900,
});

async function twoRiders(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete({ ...registrationFixture(ATHLETE_B), joinedBy: 'invitation' });
  });
  // The session of each look-up below, whose passkey answered a minute before.
  for (const [athleteId, key] of [
    [ATHLETE_A, keyOf(ATHLETE_A)],
    [ATHLETE_B, keyOf(ATHLETE_B)],
  ] as const) {
    inFile(
      harness,
      `insert into admin_session (token_sha256, athlete_id, owner_key, listener, strength, csrf_sha256, created_at, last_seen_at, expires_at, passkey_answered_at)
       values ('${tokenOf(athleteId)}', '${athleteId}', '${key}', 'loopback', 'passkey', '${tokenOf(athleteId)}', 1790002940, 1790002940, 1790010140, 1790002940)`,
    );
  }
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
const OWNER = lookUp(ATHLETE_A, keyOf(ATHLETE_A));
const rider = (h: StoreHarness, id: string, query: RiderQuery = null, asked = OWNER) =>
  h.write((store) => store.readRiderForOwner(asked, id, query));
const email = (h: StoreHarness, id: string, asked = OWNER) =>
  h.write((store) => store.showRiderEmailToOwner(asked, id));
/** The page of an account that is there. */
const opened = async (h: StoreHarness, id: string, query: RiderQuery = null) => {
  const page = await rider(h, id, query);
  if (typeof page === 'string') throw new Error(page);
  return page;
};
/** The entries with the account each is about, oldest first, read from the file: no route returns it. */
const about = (h: StoreHarness): unknown[] => {
  const database = openDatabase(h.path);
  try {
    return database
      .prepare('select action, outcome, detail, account_id from operator_log order by id')
      .all()
      .map((row) => Object.values(row as Record<string, unknown>));
  } finally {
    database.close();
  }
};
const addressOf = (h: StoreHarness, id: string, address: string): void =>
  inFile(
    h,
    `insert into recovery_email (athlete_id, address, confirmed_at) values ('${id}', '${address}', 1)`,
  );

describe('listRidersForOwner (#5119)', () => {
  it('answers the owner, with its entry, and how each account joined', async () => {
    const h = await twoRiders();
    const page = await riders(h);
    if (page === 'gone' || page === 'ask') throw new Error('no page');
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
    const asked = lookUp(athleteId, ownerKey);
    for (const reading of [
      () => riders(h, asked),
      () => rider(h, ATHLETE_B, null, asked),
      () => email(h, ATHLETE_B, asked),
      () => h.write((store) => store.readAuditForOwner(asked, EVERY_ENTRY)),
      () => h.write((store) => store.listSignInsForOwner(asked, EVERY_SIGN_IN)),
    ]) {
      await expect(reading()).rejects.toMatchObject({ name: 'NotTheOwnerError', message: '' });
    }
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

  it.each([
    ['has not answered', 'passkey_answered_at = null'],
    ['answered 15 minutes ago', 'passkey_answered_at = 1790002100'],
    ['answered at a time still to come', 'passkey_answered_at = 1790003001'],
    ['opened another account’s session', `athlete_id = '${ATHLETE_B}'`],
    ['opened it under another owner key', `owner_key = 'another'`],
  ])('answers `ask` where the session’s passkey %s, and writes no entry', async (_how, set) => {
    const h = await twoRiders();
    inFile(h, `update admin_session set ${set} where token_sha256 = '${tokenOf(ATHLETE_A)}'`);
    expect(await riders(h)).toBe('ask');
    expect(await rider(h, ATHLETE_B)).toBe('ask');
    expect(await rider(h, 'nobody')).toBe('ask');
    expect(await email(h, ATHLETE_B)).toBe('ask');
    expect(await h.write((store) => store.readAuditForOwner(OWNER, EVERY_ENTRY))).toBe('ask');
    expect(await h.write((store) => store.listSignInsForOwner(OWNER, EVERY_SIGN_IN))).toBe('ask');
    for (const action of ['accounts_listed', 'rooms_listed'] as const) {
      const asked = lookUp(ATHLETE_A, keyOf(ATHLETE_A));
      expect(await h.write((store) => store.recordListing(asked, action, 1))).toBe('ask');
    }
    expect(await entries(h)).toEqual([]);
  });

  it.each(['accounts_listed', 'rooms_listed'] as const)(
    'logs one %s of many sent together at 199, and asks the rest',
    async (action) => {
      const h = await twoRiders();
      inFile(h, 'update admin_session set riders_shown = 199');
      const asked = lookUp(ATHLETE_A, keyOf(ATHLETE_A));
      const answers = await h.write((store) =>
        Promise.all(Array.from({ length: 20 }, () => store.recordListing(asked, action, 3))),
      );
      expect(answers.filter((answer) => answer === 'logged')).toHaveLength(1);
      expect(await entries(h)).toHaveLength(1);
    },
  );
});

describe('readRiderForOwner (#5119, ADR 0130 D-7)', () => {
  const THREE = ['rider-one', 'rider-two', 'rider-three'];

  /** Three riders, each with a row of their own in everything the page reads, marked with their id. */
  async function threeRiders(): Promise<StoreHarness> {
    const h = await twoRiders();
    inFile(h, 'pragma foreign_keys = off; pragma ignore_check_constraints = on');
    for (const [index, id] of THREE.entries()) {
      const n = index + 1;
      inFile(
        h,
        `pragma foreign_keys = off;
         insert into athlete (id, display_name, created_at, registration_state) values ('${id}', 'name of ${id}', ${String(n)}, 'active');
         insert into athlete_username (athlete_id, username, set_at) values ('${id}', 'user${String(n)}', 1);
         insert into device_key (public_key, athlete_id, added_at) values ('key of ${id}', '${id}', ${String(n)});
         insert into earlier_health_data_consent (athlete_id, version, consented_at, superseded_at) values ('${id}', 'v of ${id}', 1, 2);
         insert into report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id, outcome) values (${String(n)}, '${ATHLETE_B}', '${id}', 'report of ${id}', 1, 1, '${ATHLETE_A}', 'dismiss_report');
         insert into moderation_log (id, at, action, actor_athlete_id, report_id, reason) values (${String(n)}, 1, 'dismiss_report', '${ATHLETE_A}', ${String(n)}, 'reason of ${id}');
         insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at) values (${String(n)}, ${String(n)}, '${id}', 'grounds of ${id}', 1);`,
      );
      addressOf(h, id, `${id}@example.org`);
    }
    return h;
  }

  it('holds one rider for each of three asked for in turn, in every part of it', async () => {
    const h = await threeRiders();
    for (const id of THREE) {
      const page = await opened(h, id);
      const text = JSON.stringify(page);
      expect(page.rider).toMatchObject({ id, displayName: `name of ${id}`, devices: 1 });
      expect(page.devices.rows).toHaveLength(1);
      for (const part of ['key', 'v', 'report', 'reason', 'grounds']) {
        expect(text, part).toContain(`${part} of ${id}`);
      }
      for (const other of THREE.filter((each) => each !== id)) {
        expect(text, id).not.toContain(other);
      }
      // An address is counted, and never read.
      expect(page.email).toEqual({ confirmed: 1, waiting: 0 });
      expect(text).not.toContain('example.org');
      expect(page.log.rows.map(({ action }) => action)).toEqual(['rider_opened']);

      const shown = await email(h, id);
      if (typeof shown === 'string' || 'wait' in shown) throw new Error(JSON.stringify(shown));
      expect(shown.addresses).toEqual([{ address: `${id}@example.org`, confirmed: true }]);
    }
  });

  it('says none of what only another account has: a consent, an open report, and something stored', async () => {
    const h = await threeRiders();
    const consents = (id: string): string =>
      `pragma foreign_keys = off;
       insert into athlete_hosted_consent (athlete_id, origin, recorded_at) values ('${id}', 'https://example.org', 7);
       insert into athlete_tactics_consent (athlete_id, model_address, recorded_at) values ('${id}', 'x', 8);`;
    for (const id of [ATHLETE_A, 'rider-two']) {
      inFile(h, consents(id));
      inFile(
        h,
        `insert into sync_item (athlete_id, kind, item_key, digest, body, received_at) values ('${id}', 'settings', 'x', 'd', x'0102030405', 1)`,
      );
    }
    inFile(h, `update report set closed_at = null where target_athlete_id = 'rider-two'`);
    const one = await opened(h, 'rider-one');
    const two = await opened(h, 'rider-two');
    expect([one.consents.writeUpsAt, one.consents.tacticsAt, one.rider.openReports]).toEqual([
      null,
      null,
      0,
    ]);
    expect([two.consents.writeUpsAt, two.consents.tacticsAt, two.rider.openReports]).toEqual([
      7, 8, 1,
    ]);
    expect([one.storedBytes, two.storedBytes]).toEqual([0, 5]);
  });

  it('writes one entry with the account’s id, and for an id nobody has one refused that names none', async () => {
    const h = await threeRiders();
    await opened(h, 'rider-one');
    expect(await rider(h, 'nobody')).toBe('unknown');
    expect(await email(h, 'nobody')).toBe('unknown');
    expect(about(h)).toEqual([
      // The page names the reporter and the moderator beside the rider.
      ['rider_opened', 'done', 'shown=3', 'rider-one'],
      ['rider_opened', 'refused', null, null],
      ['rider_email_shown', 'refused', null, null],
    ]);
  });

  it('leaves no entry of a page that could not be read', async () => {
    const h = await threeRiders();
    inFile(h, 'alter table appeal rename to appeals_elsewhere');
    await expect(rider(h, 'rider-one')).rejects.toThrow('appeal');
    await expect(email(h, 'rider-one')).rejects.toThrow('appeal');
    expect(about(h)).toEqual([]);
  });

  it('never fetches the reason or a figure of a report a room made', async () => {
    const h = await threeRiders();
    inFile(
      h,
      `pragma foreign_keys = off; pragma ignore_check_constraints = on;
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, room_id, flag_ceiling_watts_per_kilogram, flag_duration_seconds)
       values (9, null, 'rider-one', '431 W at 61.7 kg', 5, 'a-room', 6.98, 1234)`,
    );
    // The reason of such a report throws for whoever reads it.
    inFile(
      h,
      `pragma legacy_alter_table = on; pragma foreign_keys = off;
       alter table report rename to reports_elsewhere;
       create view report as select id, athlete_id, target_athlete_id, created_at, room_id, closed_at, closed_by_athlete_id, outcome,
         case when athlete_id is null then abs(-9223372036854775808) else reason end as reason from reports_elsewhere`,
    );
    const page = await opened(h, 'rider-one');
    expect(page.reports.rows[0]).toEqual({
      id: 9,
      at: 5,
      by: null,
      roomId: 'a-room',
      closed: null,
    });
    expect(JSON.stringify(page)).not.toMatch(/431|61\.7|6\.98|1234/);
  });

  it('goes on in the one list that is named, from its row, to the end, with every total whole', async () => {
    const h = await threeRiders();
    const many = ROWS_SHOWN + 3;
    for (let index = 0; index < many; index += 1) {
      const n = String(100 + index);
      inFile(
        h,
        `pragma foreign_keys = off;
         insert into device_key (public_key, athlete_id, added_at) values ('key ${n}', 'rider-two', 1);
         insert into earlier_health_data_consent (athlete_id, version, consented_at, superseded_at) values ('rider-two', 'v ${n}', 1, 2);
         insert into report (id, athlete_id, target_athlete_id, reason, created_at) values (${n}, '${ATHLETE_B}', 'rider-two', 'r', 1);
         insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason) values (${n}, 1, 'suspend', '${ATHLETE_A}', 'rider-two', 'r');
         insert into appeal (id, statement_log_id, appellant_athlete_id, grounds, filed_at) values (${n}, ${n}, 'rider-two', 'g', 1);
         insert into operator_log (at, source, action, outcome, account_id) values (1, 'admin_loopback', 'rider_opened', 'refused', 'rider-two');`,
      );
    }
    const first = await opened(h, 'rider-two');
    const listsOf = (record: typeof first) => ({
      ...record,
      consents: record.consents.earlierHealth,
    });
    for (const list of ['devices', 'consents', 'reports', 'appeals', 'actions', 'log'] as const) {
      const { older, rows, total } = listsOf(first)[list];
      expect(rows, list).toHaveLength(list === 'log' ? LOG_ROWS_SHOWN : ROWS_SHOWN);
      if (older === null) throw new Error(`${list} has no older rows`);
      const next = listsOf(await opened(h, 'rider-two', { list, before: older }));
      expect(next[list].older, list).toBeNull();
      const whole = [...rows, ...next[list].rows].map((row) => JSON.stringify(row));
      expect(whole, list).toHaveLength(total);
      expect(new Set(whole).size, list).toBe(total);
      // The others are where they were, but for the log, which each opening adds to.
      for (const other of ['devices', 'consents', 'reports', 'appeals', 'actions'] as const) {
        if (other !== list) {
          expect(next[other], `${list}, ${other}`).toEqual(listsOf(first)[other]);
        }
      }
    }
  });

  it('counts an address once that is waiting, and none that lapsed, was used, was replaced or is confirmed since', async () => {
    const h = await threeRiders();
    const at = OWNER.at;
    for (const [token, address, expires, used, superseded] of [
      ['1', 'waiting@example.org', at + 1, 'null', 'null'],
      ['2', 'waiting@example.org', at + 2, 'null', 'null'],
      ['3', 'lapsed@example.org', at, 'null', 'null'],
      ['4', 'used@example.org', at + 1, '5', 'null'],
      ['5', 'replaced@example.org', at + 1, 'null', '5'],
      ['6', 'rider-one@example.org', at + 1, 'null', 'null'],
    ] as const) {
      inFile(
        h,
        `insert into recovery_email_confirmation (token_sha256, athlete_id, address, expires_at, used_at, superseded_at)
         values ('${token.repeat(64)}', 'rider-one', '${address}', ${String(expires)}, ${used}, ${superseded})`,
      );
    }
    expect((await opened(h, 'rider-one')).email).toEqual({ confirmed: 1, waiting: 1 });
    const shown = await email(h, 'rider-one');
    if (typeof shown === 'string' || 'wait' in shown) throw new Error(JSON.stringify(shown));
    expect(shown.addresses).toEqual([
      { address: 'rider-one@example.org', confirmed: true },
      { address: 'waiting@example.org', confirmed: false },
    ]);
    // One entry for each address, and one for the rider's page it is drawn on.
    expect(about(h).map((entry) => (entry as unknown[])[0])).toEqual([
      'rider_opened',
      'rider_email_shown',
      'rider_email_shown',
      'rider_opened',
    ]);
  });

  /** `count` addresses shown at `at`, as the log keeps them. */
  const shownBefore = (h: StoreHarness, count: number, at: number): void => {
    for (let index = 0; index < count; index += 1) {
      inFile(
        h,
        `insert into operator_log (at, source, action, outcome, account_id) values (${String(at)}, 'admin_loopback', 'rider_email_shown', 'done', 'rider-two')`,
      );
    }
  };

  it('shows 20 addresses in an hour, whichever session asks, and the 21st only when one is an hour old', async () => {
    const h = await threeRiders();
    shownBefore(h, EMAILS_AN_HOUR - 1, OWNER.at - 3_599);
    expect(await email(h, 'rider-one')).toHaveProperty('addresses');
    // A second session of the owner's.
    const second = { ...OWNER, tokenSha256: tokenOf(ATHLETE_B) };
    inFile(
      h,
      `update admin_session set athlete_id = '${ATHLETE_A}', owner_key = '${keyOf(ATHLETE_A)}'`,
    );
    // It says how long until enough of them are an hour old: here one second.
    expect(await email(h, 'rider-three', second)).toEqual({ wait: 1 });
    expect(about(h).at(-1)).toEqual(['rider_email_shown', 'refused', null, 'rider-three']);
    expect(await email(h, 'rider-three', { ...second, at: OWNER.at + 1 })).toHaveProperty(
      'addresses',
    );
  });

  it('shows none of two addresses where only one is left', async () => {
    const h = await threeRiders();
    addressOf(h, 'rider-one', 'second@example.org');
    shownBefore(h, 1, OWNER.at - 3_000);
    shownBefore(h, 1, OWNER.at - 2_000);
    shownBefore(h, EMAILS_AN_HOUR - 3, OWNER.at);
    addressOf(h, 'rider-one', 'third@example.org');
    // Three where there is room for one: the second to leave the hour says when.
    expect(await email(h, 'rider-one')).toEqual({ wait: 1_600 });
    inFile(h, "delete from recovery_email where address = 'third@example.org'");
    expect(await email(h, 'rider-one')).toEqual({ wait: 600 });
    expect(await email(h, 'rider-three')).toHaveProperty('addresses');
  });

  it('counts exactly when many are asked for at once', async () => {
    const h = await threeRiders();
    shownBefore(h, EMAILS_AN_HOUR - 2, OWNER.at);
    const answers = await h.write((store) =>
      Promise.all(
        Array.from({ length: 10 }, () => store.showRiderEmailToOwner(OWNER, 'rider-one')),
      ),
    );
    const kept = answers.filter((answer) => typeof answer === 'object');
    expect(kept.filter((answer) => 'addresses' in answer)).toHaveLength(2);
    expect(kept.filter((answer) => 'wait' in answer)).toHaveLength(8);
  });

  it('counts each page opened by the riders it names: in the session, which is asked at 200, and in the day', async () => {
    const h = await threeRiders();
    inFile(h, 'update admin_session set riders_shown = 194');
    inFile(
      h,
      `insert into operator_log (at, source, action, detail, outcome) values (${String(OWNER.at)}, 'admin_loopback', 'riders_listed', 'shown=194', 'done')`,
    );
    const answers = await h.write((store) =>
      Promise.all(
        Array.from({ length: 5 }, () => store.readRiderForOwner(OWNER, 'rider-one', null)),
      ),
    );
    expect(answers.map((answer) => typeof answer === 'object')).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(about(h).slice(1)).toEqual([
      ['rider_opened', 'done', 'shown=3', 'rider-one'],
      ['rider_opened', 'done', 'shown=3', 'rider-one'],
      ['riders_shown', 'done', expect.any(String), null],
    ]);
  });

  it('counts each other account the page names once, on the rows it shows and no others', async () => {
    const h = await threeRiders();
    const shownFor = async (query: RiderQuery): Promise<unknown> => {
      await opened(h, 'rider-one', query);
      return (about(h).at(-1) as unknown[])[2];
    };
    inFile(
      h,
      `pragma foreign_keys = off;
       insert into report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id) values (10, null, 'rider-one', 'x', 1, 5, 'closer'), (11, 'rider-two', 'rider-one', 'x', 1, null, null);
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, reason) values (10, 1, 'suspend', 'actor', 'rider-one', 'x'), (11, 1, 'suspend', 'closer', 'rider-one', 'x'), (12, 1, 'activate_moderator_key', 'rider-one', 'rider-one', 'x');`,
    );
    // The rider, two reporters, the one who closed a report and acted too, the owner who dismissed, one who acted.
    expect(await shownFor(null)).toBe('shown=6');
    expect(await shownFor({ list: 'reports', before: 11 })).toBe('shown=5');
    expect(await shownFor({ list: 'actions', before: 1 })).toBe('shown=5');
    // The 51st row is asked for, to know there is one, and is not on the page.
    for (let index = 0; index < ROWS_SHOWN; index += 1) {
      inFile(
        h,
        `pragma foreign_keys = off;
         insert into report (athlete_id, target_athlete_id, reason, created_at) values (null, 'rider-three', 'x', 1);
         insert into moderation_log (at, action, actor_athlete_id, target_athlete_id, reason) values (1, 'suspend', 'actor', 'rider-three', 'x');`,
      );
    }
    await opened(h, 'rider-three');
    expect((about(h).at(-1) as unknown[])[2]).toBe('shown=2');
  });

  it('has a dismissal by the report it is about, and not an entry about somebody else that says such a report’s number', async () => {
    const h = await threeRiders();
    inFile(
      h,
      `insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, report_id, reason) values (20, 1, 'refused_remove_from_room', '${ATHLETE_A}', '${ATHLETE_B}', 1, 'about another')`,
    );
    const { actions } = await opened(h, 'rider-one');
    expect([actions.total, actions.rows.map(({ id, reportId }) => [id, reportId])]).toEqual([
      1,
      [[1, 1]],
    ]);
    expect((await opened(h, ATHLETE_B)).actions.rows.map(({ id }) => id)).toEqual([20]);
  });

  it('takes a report for the one an entry says only while it is that one, and not by its number', async () => {
    const h = await threeRiders();
    /** The entries this test makes, with the report each is shown with. */
    const said = async (id: string): Promise<unknown> =>
      (await opened(h, id)).actions.rows
        .filter((row) => row.id > 20)
        .map((row) => [row.id, row.reportId]);
    inFile(
      h,
      `insert into report (id, athlete_id, target_athlete_id, reason, created_at, closed_at, closed_by_athlete_id, outcome) values (30, 'rider-two', 'rider-one', 'x', 5, 9, 'gone', 'dismiss_report');
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, report_id, reason) values
         (21, 9, 'dismiss_report', 'gone', null, 30, 'of a moderator who has left'),
         (22, 9, 'refused_dismiss_report', '${ATHLETE_A}', 'rider-one', 30, 'refused'),
         (23, 9, 'refused_remove_from_room', '${ATHLETE_A}', 'rider-three', 30, 'with the number of another’s'),
         (24, 8, 'suspend', 'gone', 'rider-one', 30, 'an earlier report that had the number'),
         (25, 9, 'suspend', '${ATHLETE_A}', 'rider-one', 30, 'by somebody who closed another'),
         (26, 5, 'refused_suspend', '${ATHLETE_A}', 'rider-one', 30, 'in the second this one was made, so perhaps before');`,
    );
    expect(await said('rider-one')).toEqual([
      [26, null],
      [25, null],
      [24, null],
      [22, 30],
      [21, 30],
    ]);
    expect(await said('rider-three')).toEqual([[23, null]]);
    // The number is given to a report about somebody else, open at first, and then decided.
    inFile(
      h,
      `update report set target_athlete_id = 'rider-three', created_at = 10, closed_at = null, closed_by_athlete_id = null where id = 30`,
    );
    expect(await said('rider-three')).toEqual([[23, null]]);
    inFile(h, `update report set closed_at = 11, closed_by_athlete_id = 'gone' where id = 30`);
    expect(await said('rider-three')).toEqual([[23, null]]);
    const left = [
      [26, null],
      [25, null],
      [24, null],
      [22, null],
    ];
    expect(await said('rider-one')).toEqual(left);
    // Decided in the very second of the decision that had the number, by the same moderator.
    inFile(
      h,
      `update report set created_at = 9, closed_at = 9 where id = 30;
       insert into moderation_log (id, at, action, actor_athlete_id, target_athlete_id, report_id, reason) values
         (27, 9, 'dismiss_report', 'gone', null, 30, 'the later report'),
         (28, 9, 'refused_dismiss_report', 'gone', 'rider-three', 30, 'refused after it');`,
    );
    expect(await said('rider-three')).toEqual([
      [28, null],
      [27, 30],
      [23, null],
    ]);
    expect(await said('rider-one')).toEqual(left);
  });

  it('refuses more than 20 addresses of one account as more than an hour ever shows, with one entry', async () => {
    const h = await threeRiders();
    for (let index = 1; index < EMAILS_AN_HOUR; index += 1) {
      addressOf(h, 'rider-one', `more${String(index)}@example.org`);
    }
    // As many as an hour shows are shown.
    expect(await email(h, 'rider-one')).toMatchObject({ addresses: { length: EMAILS_AN_HOUR } });
    const before = about(h).length;
    addressOf(h, 'rider-one', 'one.more@example.org');
    expect(await email(h, 'rider-one')).toBe('many');
    expect(about(h).slice(before)).toEqual([['rider_email_shown', 'refused', null, 'rider-one']]);
  });

  it('keeps the entries about a rider whose account is erased, and then has no page for them', async () => {
    const h = await threeRiders();
    await opened(h, ATHLETE_B);
    await h.write((store) => store.eraseAthlete(ATHLETE_B));
    expect(await rider(h, ATHLETE_B)).toBe('unknown');
    expect(about(h)).toEqual([
      ['rider_opened', 'done', 'shown=1', ATHLETE_B],
      ['rider_opened', 'refused', null, null],
    ]);
  });
});

describe('the start of a stored text (#5123)', () => {
  it('is bounded in the query itself, and says whether there is more, whatever its characters take', async () => {
    const db = openKysely(':memory:');
    try {
      for (const character of ['a', '\u0000', '\u00ad', '\u20ac', '\u{1f6b2}']) {
        for (const length of [0, 1, TEXT_SHOWN, TEXT_SHOWN + 1, TEXT_SHOWN * 9]) {
          const whole = character.repeat(length);
          const { rows } = await sql<{ start: string; cut: number }>`
            select ${startOf('it')} as start, ${cutOf('it')} as cut from (select ${whole} as it)`.execute(
            db,
          );
          const [{ start, cut } = { start: '', cut: 0 }] = rows;
          const said = `${String(length)} of ${character.codePointAt(0)?.toString(16) ?? ''}`;
          // One half character at the end may be drawn as one of three bytes.
          expect(Buffer.byteLength(start), said).toBeLessThanOrEqual(TEXT_SHOWN * 4 + 2);
          expect(excerpt(start, cut), said).toEqual({
            text: character.repeat(Math.min(length, TEXT_SHOWN)),
            cut: length > TEXT_SHOWN,
          });
        }
      }
    } finally {
      await db.destroy();
    }
  });
});
