// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted instance's AI allowance in the store (#3513, migration 0060, ADR
 * 0105 D-6.4): a job's reservation is taken in one transaction against the
 * rider's counter and the month's budget, settled to what it spent, and read
 * back on a fresh connection (`StoreHarness.read`), which is what a restart
 * reads. Three athletes, so "not B's" is not the same set as "A's".
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  ATHLETE_A,
  ATHLETE_B,
  ATHLETE_C,
  ATHLETES,
  confirmationTokenFixture,
  createStoreHarness,
  deviceKeyFixture,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';
import { openDatabase } from './node-sqlite.ts';
import type { HostedAiReservation, SqlStore } from './sql-store.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

const MONTH = '2026-12';

async function registered(): Promise<StoreHarness> {
  const h = await createStoreHarness();
  await h.write(async (store) => {
    for (const athlete of ATHLETES) await store.registerAthlete(registrationFixture(athlete));
  });
  return h;
}

function reservation(
  jobId: string,
  overrides: Partial<HostedAiReservation> = {},
): HostedAiReservation {
  return {
    jobId,
    athleteId: ATHLETE_A,
    month: MONTH,
    counter: 'free-write-ups',
    limit: 3,
    amount: 1_000,
    budget: 10_000,
    at: 1_790_000_000_000,
    ...overrides,
  };
}

describe('hosted AI reservations (#3513)', () => {
  it('reserves against the month and the rider, and reads both back on a fresh connection', async () => {
    harness = await registered();
    const h = harness;
    expect(await h.write((store) => store.reserveHostedAi(reservation('job-1')))).toBe('reserved');
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 1_000,
      spent: 0,
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 1,
      writeUps: 0,
      rePlans: 0,
      rideMinutes: 0,
    });
  });

  it('says a job holds a reservation only for its own athlete, and only until it is settled (#3513)', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    const has = (athleteId: string, jobId: string) =>
      h.read((store) => store.hasHostedAiReservation(athleteId, jobId));
    expect(await has(ATHLETE_A, 'job-1')).toBe(true);
    expect(await has(ATHLETE_B, 'job-1')).toBe(false);
    expect(await has(ATHLETE_A, 'job-2')).toBe(false);
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', { spent: 10 }));
    expect(await has(ATHLETE_A, 'job-1')).toBe(false);
  });

  // The Fable review of #3976: each counter read in the admission filters on
  // the athlete. A at their limit, B under it: B is admitted and A refused,
  // whichever rider's row was written first, so row order cannot pass it.
  for (const counter of ['free-write-ups', 'write-ups', 're-plans'] as const) {
    for (const first of [ATHLETE_A, ATHLETE_B]) {
      it(`decides each rider’s admission on their own ${counter} counter, never another’s (${first === ATHLETE_A ? 'A' : 'B'}’s row first)`, async () => {
        harness = await registered();
        const h = harness;
        const take = (athleteId: string, jobId: string) =>
          h.write((store) =>
            store.reserveHostedAi(reservation(jobId, { athleteId, counter, limit: 2 })),
          );
        const writes =
          first === ATHLETE_A
            ? [ATHLETE_A, ATHLETE_A, ATHLETE_B]
            : [ATHLETE_B, ATHLETE_A, ATHLETE_A];
        for (const [index, athleteId] of writes.entries()) {
          expect(await take(athleteId, `before-${String(index)}`)).toBe('reserved');
        }
        expect(await take(ATHLETE_A, 'a-over')).toBe('quota');
        expect(await take(ATHLETE_B, 'b-under')).toBe('reserved');
        const field = {
          'free-write-ups': 'freeWriteUps',
          'write-ups': 'writeUps',
          're-plans': 'rePlans',
        }[counter];
        expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toMatchObject({
          [field]: 2,
        });
        expect(await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).toMatchObject({
          [field]: 2,
        });
      });
    }
  }

  it('refuses past the rider’s limit and past the budget, writing nothing', async () => {
    harness = await registered();
    const h = harness;
    for (const id of ['job-1', 'job-2']) {
      expect(await h.write((store) => store.reserveHostedAi(reservation(id, { limit: 2 })))).toBe(
        'reserved',
      );
    }
    expect(
      await h.write((store) => store.reserveHostedAi(reservation('job-3', { limit: 2 }))),
    ).toBe('quota');
    // B is under their own limit; the budget of 2 500 holds two jobs' 1 000 and not a third.
    expect(
      await h.write((store) =>
        store.reserveHostedAi(reservation('job-4', { athleteId: ATHLETE_B, budget: 2_500 })),
      ),
    ).toBe('ceiling');
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 2_000,
      spent: 0,
    });
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).freeWriteUps).toBe(2);
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).freeWriteUps).toBe(0);
  });

  it('a limit of zero admits nothing', async () => {
    harness = await registered();
    expect(
      await harness.write((store) =>
        store.reserveHostedAi(reservation('job-1', { counter: 're-plans', limit: 0 })),
      ),
    ).toBe('quota');
  });

  it('counts write-ups and re-plans a month, apart from the free write-ups', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) =>
      store.reserveHostedAi(reservation('w-1', { counter: 'write-ups', limit: 30 })),
    );
    await h.write((store) =>
      store.reserveHostedAi(reservation('r-1', { counter: 're-plans', limit: 5 })),
    );
    await h.write((store) =>
      store.reserveHostedAi(
        reservation('w-next', { counter: 'write-ups', limit: 30, month: '2027-01' }),
      ),
    );
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 0,
      writeUps: 1,
      rePlans: 1,
      rideMinutes: 0,
    });
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_A, '2027-01'))).writeUps).toBe(1);
  });

  it('settles to what was spent, releases the rest, and a second settle changes nothing', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', { spent: 120 }))).toBe(
      true,
    );
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', { spent: 999 }))).toBe(
      false,
    );
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 0,
      spent: 120,
    });
    // A job that ran keeps its count.
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).freeWriteUps).toBe(1);
  });

  it('a release spends nothing and gives the counter back', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    await h.write((store) =>
      store.reserveHostedAi(reservation('job-2', { counter: 're-plans', limit: 1 })),
    );
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', 'released'));
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-2', 'released'));
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({ reserved: 0, spent: 0 });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 0,
      writeUps: 0,
      rePlans: 0,
      rideMinutes: 0,
    });
  });

  it('a release gives back only the releasing athlete’s counters, never another athlete’s', async () => {
    harness = await registered();
    const h = harness;
    const counters = ['free-write-ups', 'write-ups', 're-plans'] as const;
    for (const athleteId of [ATHLETE_A, ATHLETE_B]) {
      for (const counter of counters) {
        await h.write((store) =>
          store.reserveHostedAi(
            reservation(`${athleteId}-${counter}`, { athleteId, counter, limit: 5 }),
          ),
        );
      }
    }
    for (const counter of counters) {
      await h.write((store) =>
        store.settleHostedAi(ATHLETE_A, `${ATHLETE_A}-${counter}`, 'released'),
      );
    }
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 0,
      writeUps: 0,
      rePlans: 0,
      rideMinutes: 0,
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).toEqual({
      athleteId: ATHLETE_B,
      freeWriteUps: 1,
      writeUps: 1,
      rePlans: 1,
      rideMinutes: 0,
    });
  });

  it('settles only the athlete’s own reservation: another athlete naming the job finds nothing', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_B, 'job-1', 'released'))).toBe(
      false,
    );
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 1_000,
      spent: 0,
    });
  });

  it('settles every open reservation at its worst case after a restart', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    await h.write((store) =>
      store.reserveHostedAi(reservation('job-2', { athleteId: ATHLETE_B, amount: 500 })),
    );
    expect(await h.write((store) => store.settleOpenHostedAi())).toBe(2);
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 0,
      spent: 1_500,
    });
    expect(await h.write((store) => store.settleOpenHostedAi())).toBe(0);
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).freeWriteUps).toBe(1);
  });

  it('reads each athlete’s own counters, and nobody else’s', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('a-1')));
    await h.write((store) =>
      store.reserveHostedAi(reservation('b-1', { athleteId: ATHLETE_B, counter: 'write-ups' })),
    );
    await h.write((store) =>
      store.reserveHostedAi(reservation('c-1', { athleteId: ATHLETE_C, counter: 're-plans' })),
    );
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toMatchObject({
      freeWriteUps: 1,
      writeUps: 0,
      rePlans: 0,
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).toMatchObject({
      freeWriteUps: 0,
      writeUps: 1,
      rePlans: 0,
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_C, MONTH))).toMatchObject({
      freeWriteUps: 0,
      writeUps: 0,
      rePlans: 1,
    });
  });

  it('refuses an athlete the instance does not hold', async () => {
    harness = await createStoreHarness();
    expect(await harness.write((store) => store.reserveHostedAi(reservation('job-1')))).toBe(
      'no-athlete',
    );
  });

  it('an erased account takes its counters and leaves the month’s spend', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(reservation('job-1')));
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'job-1', { spent: 300 }));
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 0,
      spent: 300,
    });
  });
});

describe('minutes of the AI pacer and AI bots (#4004, migration 0062)', () => {
  /** A call of A's at `at`, under a quota of `limit` minutes. */
  const call = (jobId: string, at: number, limit = 2, athleteId = ATHLETE_A) =>
    reservation(jobId, { athleteId, counter: 'ride-minutes', limit, at });
  /** 12:00:00 UTC on 9 December 2026. */
  const NOON = Date.UTC(2026, 11, 9, 12);

  it('counts a minute once however many calls it holds, and refuses a new minute past the quota', async () => {
    harness = await registered();
    const h = harness;
    const admitted = [];
    for (const [jobId, at] of [
      ['c-1', NOON],
      ['c-2', NOON + 30_000],
      ['c-3', NOON + 59_999],
      ['c-4', NOON + 60_000],
      ['c-5', NOON + 90_000],
    ] as const) {
      admitted.push(await h.write((store) => store.reserveHostedAi(call(jobId, at))));
    }
    expect(admitted).toEqual(['reserved', 'reserved', 'reserved', 'reserved', 'reserved']);
    // A third minute is past the quota of two: refused, and nothing is written.
    expect(await h.write((store) => store.reserveHostedAi(call('c-6', NOON + 120_000)))).toBe(
      'quota',
    );
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 0,
      writeUps: 0,
      rePlans: 0,
      rideMinutes: 2,
    });
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({
      reserved: 5_000,
      spent: 0,
    });
    // Another athlete's minutes are their own.
    expect(
      await h.write((store) => store.reserveHostedAi(call('b-1', NOON + 120_000, 2, ATHLETE_B))),
    ).toBe('reserved');
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).rideMinutes).toBe(1);
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_C, MONTH))).rideMinutes).toBe(0);
  });

  it('settles a call to what it spent, and a release keeps the minute it counted and touches no other counter', async () => {
    harness = await registered();
    const h = harness;
    // A re-plan counted this month, which a ride call's release must leave alone.
    await h.write((store) =>
      store.reserveHostedAi(reservation('r-1', { counter: 're-plans', limit: 5, at: NOON })),
    );
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'r-1', { spent: 0 }));
    await h.write((store) => store.reserveHostedAi(call('c-1', NOON)));
    await h.write((store) => store.reserveHostedAi(call('c-2', NOON + 1_000)));
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, 'c-1', { spent: 40 }))).toBe(
      true,
    );
    expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, 'c-2', 'released'))).toBe(true);
    expect(await h.read((store) => store.hostedAiMonth(MONTH))).toEqual({ reserved: 0, spent: 40 });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).toEqual({
      athleteId: ATHLETE_A,
      freeWriteUps: 0,
      writeUps: 0,
      rePlans: 1,
      rideMinutes: 1,
    });
  });

  it('admits a call in a minute already counted though the quota is used, and counts nothing more', async () => {
    harness = await registered();
    const h = harness;
    await h.write((store) => store.reserveHostedAi(call('c-1', NOON, 1)));
    expect(await h.write((store) => store.reserveHostedAi(call('c-2', NOON + 5_000, 1)))).toBe(
      'reserved',
    );
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).rideMinutes).toBe(1);
  });

  it('refuses a call the month’s budget has no room for, and counts no minute for it', async () => {
    harness = await registered();
    const h = harness;
    expect(
      await h.write((store) =>
        store.reserveHostedAi({ ...call('c-1', NOON), amount: 20_000, budget: 10_000 }),
      ),
    ).toBe('ceiling');
    expect((await h.read((store) => store.hostedAiUsage(ATHLETE_A, MONTH))).rideMinutes).toBe(0);
    expect(await h.read((store) => store.hasHostedAiReservation(ATHLETE_A, 'c-1'))).toBe(false);
  });
});

/**
 * #3987: a new account's free write-ups follow the person's confirmed email
 * address, not the account. Erasing the account takes everything else
 * (`sql-store.erasure.test.ts` still holds that); what an address used stays,
 * as an HMAC with no athlete, so registering again with it gives nothing back.
 */
describe('free write-ups follow the confirmed address, not the account (#3987)', () => {
  const ATHLETE_D = 'athlete-d';
  const ATHLETE_E = 'athlete-e';
  const CONFIRMED_AT = 1_790_000_050;

  async function confirm(store: SqlStore, athleteId: string): Promise<void> {
    const confirmed = await store.confirmRecoveryEmail(
      athleteId,
      confirmationTokenFixture(athleteId),
      CONFIRMED_AT,
      deviceKeyFixture(athleteId).publicKey,
      2,
    );
    if (confirmed.outcome !== 'taken') throw new Error(`could not confirm ${athleteId}’s address`);
  }

  /** Register `athleteId` giving `address`, not yet confirmed. */
  async function registerGiving(store: SqlStore, athleteId: string, address: string) {
    await store.registerAthlete({
      ...registrationFixture(athleteId),
      recoveryEmailConfirmation: {
        tokenSha256: confirmationTokenFixture(athleteId),
        address,
        expiresAt: 1_790_086_400,
      },
    });
  }

  /** Register `athleteId` giving `address`, and confirm it. */
  async function registerConfirmed(store: SqlStore, athleteId: string, address: string) {
    await registerGiving(store, athleteId, address);
    await confirm(store, athleteId);
  }

  const take = (h: StoreHarness, athleteId: string, jobId: string) =>
    h.write((store) => store.reserveHostedAi(reservation(jobId, { athleteId })));

  const freeUsed = async (h: StoreHarness, athleteId: string) =>
    (await h.read((store) => store.hostedAiUsage(athleteId, MONTH))).freeWriteUps;

  /** Every address row, read straight from the file. */
  function addressTable(h: StoreHarness): { address_hmac: string; used: number }[] {
    const database = openDatabase(h.path);
    try {
      return database
        .prepare('SELECT address_hmac, used FROM hosted_ai_free_write_up_address')
        .all() as unknown as { address_hmac: string; used: number }[];
    } finally {
      database.close();
    }
  }

  const addressRows = (h: StoreHarness): number => addressTable(h).length;

  it('gives an account registered again with an erased account’s confirmed address none of its free write-ups, read on a fresh connection', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    for (const id of ['a-1', 'a-2', 'a-3']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    // What outlives the account is a keyed hash and a count: not the address, not the athlete.
    const kept = addressTable(h);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.address_hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(kept[0]!.used).toBe(3);
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(3);
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('quota');
    // The control: another address is another person, and gets all three.
    await h.write((store) => registerConfirmed(store, ATHLETE_E, 'someone-else@example.org'));
    expect(await freeUsed(h, ATHLETE_E)).toBe(0);
    expect(await take(h, ATHLETE_E, 'e-1')).toBe('reserved');
  });

  it('keeps the count of an address cleared before the account was erased', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    expect(await take(h, ATHLETE_A, 'a-2')).toBe('reserved');
    // Held (confirmed after `heldSince`), so the key that gave it clears it alone.
    expect(
      await h.write((store) =>
        store.clearRecoveryEmail({
          athleteId: ATHLETE_A,
          address: 'rider@example.org',
          at: CONFIRMED_AT + 60,
          actorKey: deviceKeyFixture(ATHLETE_A).publicKey,
          heldSince: CONFIRMED_AT - 1,
          proof: null,
        }),
      ),
    ).toBe('cleared');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(2);
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('reserved');
    expect(await take(h, ATHLETE_D, 'd-2')).toBe('quota');
  });

  it('carries to the address, at the erase, what the account used before it was confirmed', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerGiving(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    expect(await take(h, ATHLETE_A, 'a-2')).toBe('reserved');
    expect(addressRows(h)).toBe(0);
    await h.write((store) => confirm(store, ATHLETE_A));
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(2);
  });

  it('gives a released free write-up back to the account and its address alike', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    for (const id of ['a-1', 'a-2', 'a-3']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'a-3', 'released'));
    expect(await freeUsed(h, ATHLETE_A)).toBe(2);
    expect(await take(h, ATHLETE_A, 'a-4')).toBe('reserved');
    expect(await take(h, ATHLETE_A, 'a-5')).toBe('quota');
  });

  it('makes no key and writes no row for a free write-up it refuses', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await h.write((store) => store.reserveHostedAi(reservation('a-1', { limit: 0 })))).toBe(
      'quota',
    );
    const database = openDatabase(h.path);
    try {
      expect(
        database.prepare('SELECT count(*) AS n FROM hosted_ai_free_write_up_key').get(),
      ).toEqual({ n: 0 });
    } finally {
      database.close();
    }
    expect(addressRows(h)).toBe(0);
  });

  it('erases an account that never used a free write-up leaving no row for its address', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(
      await h.write((store) =>
        store.reserveHostedAi(reservation('w-1', { counter: 'write-ups', limit: 30 })),
      ),
    ).toBe('reserved');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(addressRows(h)).toBe(0);
  });
});
