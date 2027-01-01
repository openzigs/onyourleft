// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's phone is told of, counted from the real records (#5124):
 * each once, only past the mark, and numbers alone. Every read is on a fresh
 * connection, never the one that wrote.
 */

import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import { openSqlStore } from './open-sql-store.ts';
import type { AlertActivity, OperatorAction, OperatorEntry } from './sql-store.ts';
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
const NOTHING: Omit<AlertActivity, 'marks'> = {
  adminSignIns: 0,
  passkeysAdded: 0,
  passkeysConfirmed: 0,
  refusedSignIns: 0,
  refusedAddresses: 0,
  refusedChanges: 0,
  copiedPasskeys: 0,
  ridersShown200: 0,
  ridersShown1000: 0,
  ridersShown5000: 0,
  reports: 0,
  notices: 0,
};

async function withAthletes(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
  });
  return harness;
}

/** One operator log entry, as the code that makes it writes it. */
const logged = (
  h: StoreHarness,
  action: OperatorAction,
  detail: string | null,
  outcome: 'done' | 'refused' = 'done',
  actor: OperatorEntry['actor'] = { source: 'admin_tunnel', athleteId: ATHLETE_A },
) =>
  h.write((store) =>
    store.recordOperatorAction({ actor, action, at: AT }, () => ({
      outcome,
      detail,
      value: undefined,
    })),
  );

/** Everything counted past `after`, its marks left out. */
async function since(h: StoreHarness, after: AlertActivity) {
  const { marks, ...counts } = await h.read((store) => store.alertActivity(after.marks));
  expect(marks).toBeDefined();
  return counts;
}

const now = (h: StoreHarness) => h.read((store) => store.alertActivity(undefined));

describe('alertActivity (#5124)', () => {
  it('starts at where the records stand: nothing from before is counted, then or later', async () => {
    const h = await withAthletes();
    await logged(h, 'admin_sign_in', 'code');
    const start = await now(h);
    expect(start).toEqual({
      marks: { operatorLogId: 1, reportId: 0, noticeId: 0 },
      ...NOTHING,
    });
    expect(await since(h, start)).toEqual(NOTHING);
  });

  it('counts a sign-in, a passkey added and one confirmed, on either listener or the host, once', async () => {
    const h = await withAthletes();
    const start = await now(h);
    await logged(h, 'admin_sign_in', 'code');
    await logged(h, 'admin_sign_in', 'passkey', 'done', {
      source: 'admin_loopback',
      athleteId: ATHLETE_A,
    });
    await logged(h, 'admin_passkey_enrolled', 'ed25519');
    await logged(h, 'admin_passkey_confirmed', null, 'done', { source: 'cli' });
    expect(await since(h, start)).toEqual({
      ...NOTHING,
      adminSignIns: 2,
      passkeysAdded: 1,
      passkeysConfirmed: 1,
    });
    const next = await h.read((store) => store.alertActivity(start.marks));
    expect(await since(h, next)).toEqual(NOTHING);
  });

  it('does not count a passkey that was refused, or any other action', async () => {
    const h = await withAthletes();
    const start = await now(h);
    await logged(h, 'admin_passkey_enrolled', null, 'refused');
    await logged(h, 'admin_passkey_confirmed', null, 'refused', { source: 'cli' });
    await logged(h, 'admin_passkey_revoked', 'sessions_ended=1');
    await logged(h, 'admin_code_minted', null, 'done', { source: 'cli' });
    await logged(h, 'setup_sign_in', null, 'done', { source: 'setup' });
    expect(await since(h, start)).toEqual(NOTHING);
  });

  it('adds up what was refused, a sign-in, an address and a signed-in session apart', async () => {
    const h = await withAthletes();
    const start = await now(h);
    const actor = { source: 'admin_tunnel', athleteId: null } as const;
    for (const detail of [
      'code,refused=3',
      'passkey,refused=2',
      'counter,refused=1',
      'rate_limited,refused=200',
      'address,refused=10',
      'enrol,refused=1',
      'step_up,refused=20',
      'step_up_counter,refused=300',
      'step_up_rate_limited,refused=4000',
      'read_check_counter,refused=5',
      // The owner's own, after a wait: told to nobody.
      'read_check,refused=7',
      'read_locked,refused=7',
      // A stale page's form, and another site's: told to nobody.
      'csrf,refused=7',
      'origin,refused=7',
    ]) {
      await logged(h, 'admin_refused', detail, 'refused', actor);
    }
    expect(await since(h, start)).toEqual({
      ...NOTHING,
      refusedSignIns: 206,
      refusedAddresses: 10,
      refusedChanges: 4321,
      copiedPasskeys: 5,
    });
  });

  it('counts each number of riders a day’s look-ups reached, apart, and no look-up itself (#5119)', async () => {
    const h = await withAthletes();
    const start = await now(h);
    await logged(h, 'riders_listed', 'shown=50,searched');
    await logged(h, 'accounts_listed', 'shown=1');
    expect(await since(h, start)).toEqual(NOTHING);
    await logged(h, 'riders_shown', 'reached_200');
    await logged(h, 'riders_shown', 'reached_1000');
    await logged(h, 'riders_shown', 'reached_1000');
    await logged(h, 'riders_shown', 'reached_5000');
    expect(await since(h, start)).toEqual({
      ...NOTHING,
      ridersShown200: 1,
      ridersShown1000: 2,
      ridersShown5000: 1,
    });
  });

  it('counts a report and a notice, and not a report about nobody, which no queue shows', async () => {
    const h = await withAthletes();
    const start = await now(h);
    await h.write(async (store) => {
      await store.putReport({
        athleteId: ATHLETE_A,
        targetAthleteId: 'nobody',
        reason: 'about nobody',
        createdAt: AT,
        closedAs: 'no_such_athlete',
      });
    });
    expect(await since(h, start)).toEqual(NOTHING);
    await h.write(async (store) => {
      await store.putReport({
        athleteId: ATHLETE_A,
        targetAthleteId: ATHLETE_B,
        reason: 'the reported text',
        createdAt: AT,
      });
      await store.putNotice({
        receivedAt: AT,
        kind: 'illegal_content',
        explanation: 'the notified text',
        items: [],
        location: 'somewhere',
        notifierName: 'A Notifier',
        notifierEmail: 'notifier@example.org',
        bonaFide: true,
      });
    });
    expect(await since(h, start)).toEqual({ ...NOTHING, reports: 1, notices: 1 });
  });

  it('counts a report filed after an erasure took the newest one, which SQLite would give its id', async () => {
    const h = await withAthletes();
    const report = (athleteId: string, targetAthleteId: string) => ({
      athleteId,
      targetAthleteId,
      reason: 'the reported text',
      createdAt: AT,
    });
    // One connection, as the instance has: what it remembers lives as long as the marks.
    await h.write(async (store) => {
      await store.putReport(report(ATHLETE_B, ATHLETE_A));
      const first = await store.putReport(report(ATHLETE_A, ATHLETE_B));
      const { marks } = await store.alertActivity(undefined);
      expect(marks.reportId).toBe(first);
      await store.eraseAthlete(ATHLETE_A);
      const second = await store.putReport(report(ATHLETE_B, 'somebody'));
      expect(second).toBeGreaterThan(first);
      const seen = await store.alertActivity(marks);
      expect(seen.reports).toBe(1);
      expect((await store.alertActivity(seen.marks)).reports).toBe(0);
    });
  });

  it('is not fooled either when another connection filed and erased the newest one', async () => {
    const h = await withAthletes();
    const instance = await openSqlStore(h.path);
    const other = await openSqlStore(h.path);
    try {
      const filed = { reason: 'the reported text', createdAt: AT };
      await other.putReport({ ...filed, athleteId: ATHLETE_A, targetAthleteId: ATHLETE_B });
      const { marks } = await instance.alertActivity(undefined);
      await other.eraseAthlete(ATHLETE_A);
      await instance.putReport({ ...filed, athleteId: null, targetAthleteId: ATHLETE_B });
      expect((await instance.alertActivity(marks)).reports).toBe(1);
    } finally {
      await instance.close();
      await other.close();
    }
  });

  it('counts once what another process records while the read is under way', async () => {
    const h = await withAthletes();
    const start = await now(h);
    // The operator's command, on a connection of its own, between the read of
    // where the log stands and the read of what is in it.
    const cli = new DatabaseSync(h.path);
    let entered = 0;
    const store = await openSqlStore(h.path, {
      onQuery: (statement) => {
        if (entered > 0 || !/max\(id\).*notice/i.test(statement)) return;
        entered += 1;
        cli.exec(
          `insert into operator_log (at, source, actor_athlete_id, action, detail, outcome)
             values (${String(AT)}, 'cli', null, 'admin_passkey_confirmed', null, 'done')`,
        );
        cli.exec(
          `insert into report (athlete_id, target_athlete_id, reason, created_at)
             values (null, '${ATHLETE_B}', 'a flag', ${String(AT)})`,
        );
      },
    });
    try {
      const first = await store.alertActivity(start.marks);
      const second = await store.alertActivity(first.marks);
      expect(entered).toBe(1);
      expect(first.passkeysConfirmed + second.passkeysConfirmed).toBe(1);
      expect(first.reports + second.reports).toBe(1);
      expect((await store.alertActivity(second.marks)).passkeysConfirmed).toBe(0);
    } finally {
      await store.close();
      cli.close();
    }
  });

  it('answers numbers and nothing else, whatever the records hold', async () => {
    const h = await withAthletes();
    const start = await now(h);
    await logged(h, 'admin_sign_in', 'code');
    await h.write((store) =>
      store.putReport({
        athleteId: ATHLETE_A,
        targetAthleteId: ATHLETE_B,
        reason: 'the reported text',
        createdAt: AT,
      }),
    );
    const { marks, ...counts } = await h.read((store) => store.alertActivity(start.marks));
    for (const value of Object.values<unknown>({ ...marks, ...counts })) {
      expect(typeof value).toBe('number');
    }
  });
});
