// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the owner's phone is told of, counted from the real records (#5124):
 * each once, only past the mark, and numbers alone. Every read is on a fresh
 * connection, never the one that wrote.
 */

import { afterEach, describe, expect, it } from 'vitest';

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
  reports: 0,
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

  it('adds up the refused sign-ins, and leaves out what a signed-in session was refused', async () => {
    const h = await withAthletes();
    const start = await now(h);
    const actor = { source: 'admin_tunnel', athleteId: null } as const;
    for (const detail of [
      'code,refused=3',
      'passkey,refused=2',
      'counter,refused=1',
      'address,refused=10',
      'rate_limited,refused=200',
    ]) {
      await logged(h, 'admin_refused', detail, 'refused', actor);
    }
    expect((await since(h, start)).refusedSignIns).toBe(216);
    for (const detail of ['step_up,refused=7', 'csrf,refused=7', 'origin,refused=7']) {
      await logged(h, 'admin_refused', detail, 'refused', actor);
    }
    expect((await since(h, start)).refusedSignIns).toBe(216);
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
    expect(await since(h, start)).toEqual({ ...NOTHING, reports: 2 });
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
