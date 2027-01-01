// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The hosted instance's AI allowance in the store (#3513, migration 0060, ADR
 * 0105 D-6.4): a job's reservation is taken in one transaction against the
 * rider's counter and the month's budget, settled to what it spent, and read
 * back on a fresh connection (`StoreHarness.read`), which is what a restart
 * reads. Three athletes, so "not B's" is not the same set as "A's".
 */

import { createHash, createHmac } from 'node:crypto';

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
import type { HostedAiReservation, HostedAiSettlement, SqlStore } from './sql-store.ts';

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

  it('keeps apart how much of the month is an estimate, and settles one at no less than the reservation (#5167)', async () => {
    harness = await registered();
    const h = harness;
    const settle = async (jobId: string, how: HostedAiSettlement) => {
      await h.write((store) =>
        store.reserveHostedAi(reservation(jobId, { counter: 'write-ups', limit: 30 })),
      );
      expect(await h.write((store) => store.settleHostedAi(ATHLETE_A, jobId, how))).toBe(true);
      return [
        (await h.read((store) => store.hostedAiMonth(MONTH))).spent,
        await h.read((store) => store.hostedAiMonthEstimated(MONTH)),
      ];
    };
    expect(await h.read((store) => store.hostedAiMonthEstimated(MONTH))).toBe(0);
    expect(await settle('said', { spent: 120 })).toEqual([120, 0]);
    expect(await settle('back', 'released')).toEqual([120, 0]);
    expect(await settle('unknown', 'worst-case')).toEqual([1_120, 1_000]);
    expect(await settle('under', { estimated: 40 })).toEqual([2_120, 2_000]);
    expect(await settle('over', { estimated: 1_500 })).toEqual([3_620, 3_500]);
    // Another month's is its own.
    expect(await h.read((store) => store.hostedAiMonthEstimated('2027-01'))).toBe(0);
    // One a stopped instance left open is an estimate too.
    await h.write((store) =>
      store.reserveHostedAi(reservation('open', { counter: 'write-ups', limit: 30 })),
    );
    await h.write((store) => store.settleOpenHostedAi());
    expect(await h.read((store) => store.hostedAiMonthEstimated(MONTH))).toBe(4_500);
  });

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

  /** The instance's free-write-up key, read straight from the file, or `undefined` for none. */
  function keyOf(h: StoreHarness): Uint8Array | undefined {
    const database = openDatabase(h.path);
    try {
      const row = database.prepare('SELECT key FROM hosted_ai_free_write_up_key').get() as
        { key: Uint8Array } | undefined;
      return row?.key;
    } finally {
      database.close();
    }
  }

  /** `address`'s row's count, found by its HMAC under the stored key, or `undefined` for none. */
  function countOf(h: StoreHarness, address: string): number | undefined {
    const key = keyOf(h);
    if (key === undefined) return undefined;
    const hmac = createHmac('sha256', key).update(address).digest('hex');
    return addressTable(h).find((row) => row.address_hmac === hmac)?.used;
  }

  /** Confirm `address` as `athleteId`'s second address. */
  async function confirmAnother(store: SqlStore, athleteId: string, address: string) {
    const token = confirmationTokenFixture(`${athleteId}-second`);
    const key = deviceKeyFixture(athleteId).publicKey;
    await store.putEmailConfirmation({
      tokenSha256: token,
      athleteId,
      address,
      expiresAt: 1_790_086_400,
      requestedByKey: key,
    });
    const confirmed = await store.confirmRecoveryEmail(athleteId, token, CONFIRMED_AT, key, 2);
    if (confirmed.outcome !== 'taken') throw new Error(`could not confirm ${address}`);
  }

  /** Clear `address`, held since before it was confirmed, so the key that gave it clears it alone. */
  async function clear(store: SqlStore, athleteId: string, address: string) {
    const cleared = await store.clearRecoveryEmail({
      athleteId,
      address,
      at: CONFIRMED_AT + 60,
      actorKey: deviceKeyFixture(athleteId).publicKey,
      heldSince: CONFIRMED_AT - 1,
      proof: null,
    });
    if (cleared !== 'cleared') throw new Error(`could not clear ${address}`);
  }

  /** An erased account that used all three free write-ups under `address`. */
  async function usedUpAndErased(h: StoreHarness, address: string) {
    await h.write((store) => registerConfirmed(store, ATHLETE_A, address));
    for (const id of ['a-1', 'a-2', 'a-3']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
  }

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

  it('a release lowers only the counts its own admission raised: not an address confirmed since, and still one cleared since', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await usedUpAndErased(h, 'rider@example.org');
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'fresh@example.org'));
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('reserved');
    // Confirmed after the admission, so the admission raised nothing of its.
    await h.write((store) => confirmAnother(store, ATHLETE_D, 'rider@example.org'));
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-1', 'released'));
    expect(countOf(h, 'rider@example.org')).toBe(3);
    expect(countOf(h, 'fresh@example.org')).toBeUndefined();
    expect(await freeUsed(h, ATHLETE_D)).toBe(3);
    // And an address the admission raised, cleared before the release, is lowered all the same.
    await h.write((store) => registerConfirmed(store, ATHLETE_E, 'other@example.org'));
    expect(await take(h, ATHLETE_E, 'e-1')).toBe('reserved');
    expect(countOf(h, 'other@example.org')).toBe(1);
    await h.write((store) => clear(store, ATHLETE_E, 'other@example.org'));
    await h.write((store) => store.settleHostedAi(ATHLETE_E, 'e-1', 'released'));
    expect(countOf(h, 'other@example.org')).toBeUndefined();
    expect(addressRows(h)).toBe(1);
  });

  it('leaves another rider’s address unchanged when one rider’s free write-up is released', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    await h.write((store) => registerConfirmed(store, ATHLETE_B, 'someone-else@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    expect(await take(h, ATHLETE_B, 'b-1')).toBe('reserved');
    await h.write((store) => store.settleHostedAi(ATHLETE_B, 'b-1', 'released'));
    expect(countOf(h, 'rider@example.org')).toBe(1);
    expect(countOf(h, 'someone-else@example.org')).toBeUndefined();
    expect(await freeUsed(h, ATHLETE_A)).toBe(1);
  });

  it('deletes an address’s row when a release brings its count back to 0', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    expect(addressRows(h)).toBe(1);
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'a-1', 'released'));
    expect(addressRows(h)).toBe(0);
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(addressRows(h)).toBe(0);
  });

  it('keeps an address as its HMAC-SHA-256 under the stored key, not an unkeyed digest', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    const key = keyOf(h);
    expect(key).toBeDefined();
    const [row] = addressTable(h);
    expect(row!.address_hmac).toBe(
      createHmac('sha256', key!).update('rider@example.org').digest('hex'),
    );
    expect(row!.address_hmac).not.toBe(
      createHash('sha256').update('rider@example.org').digest('hex'),
    );
  });

  it('makes a random 32-byte key: not all zero, and another instance’s is different', async () => {
    const keyAfterOne = async (h: StoreHarness) => {
      await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
      expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
      return keyOf(h)!;
    };
    harness = await createStoreHarness();
    const first = await keyAfterOne(harness);
    const other = await createStoreHarness();
    try {
      const second = await keyAfterOne(other);
      expect(first).toHaveLength(32);
      expect(first.some((byte) => byte !== 0)).toBe(true);
      expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
    } finally {
      await other.destroy();
    }
  });

  it('raises the account’s own count past an inherited one, so clearing the address does not lower it', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    for (const id of ['a-1', 'a-2']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    // One used before the address is confirmed, so the account has a row of its own at 1.
    await h.write((store) => registerGiving(store, ATHLETE_D, 'rider@example.org'));
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('reserved');
    await h.write((store) => confirm(store, ATHLETE_D));
    expect(await freeUsed(h, ATHLETE_D)).toBe(2);
    expect(await take(h, ATHLETE_D, 'd-2')).toBe('reserved');
    await h.write((store) => clear(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(3);
    expect(await take(h, ATHLETE_D, 'd-3')).toBe('quota');
  });

  it('carries nothing to a second address at the erase of an account that used none itself', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await usedUpAndErased(h, 'rider@example.org');
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'fresh@example.org'));
    await h.write((store) => confirmAnother(store, ATHLETE_D, 'rider@example.org'));
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('quota');
    await h.write((store) => store.eraseAthlete(ATHLETE_D));
    expect(countOf(h, 'fresh@example.org')).toBeUndefined();
    expect(countOf(h, 'rider@example.org')).toBe(3);
    expect(addressRows(h)).toBe(1);
  });

  it('keeps no insertion order: the address table has no rowid', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    const database = openDatabase(h.path);
    try {
      expect(() =>
        database.prepare('SELECT rowid FROM hosted_ai_free_write_up_address').all(),
      ).toThrow(/no such column/);
    } finally {
      database.close();
    }
  });

  it('an erase never lowers an address’s count: an account with 1 of its own erased holding an address at 3 leaves it at 3', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await usedUpAndErased(h, 'rider@example.org');
    // One used before the address is confirmed, so the account's own count is 1.
    await h.write((store) => registerGiving(store, ATHLETE_D, 'rider@example.org'));
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('reserved');
    await h.write((store) => confirm(store, ATHLETE_D));
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-1', { spent: 10 }));
    await h.write((store) => store.eraseAthlete(ATHLETE_D));
    expect(countOf(h, 'rider@example.org')).toBe(3);
    await h.write((store) => registerConfirmed(store, ATHLETE_E, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_E)).toBe(3);
  });

  it('a release lowers an address by what its admission raised and no more, read from the address', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    for (const id of ['a-1', 'a-2', 'a-3']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'a-3', 'released'));
    expect(countOf(h, 'rider@example.org')).toBe(2);
    // Out of order: a-2 was raised past a-1's count, so a-1's release lowers it by 1.
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'a-1', 'released'));
    expect(countOf(h, 'rider@example.org')).toBe(1);
    expect(await freeUsed(h, ATHLETE_A)).toBe(1);
  });

  it('a release gives back a raise above 1 whole: the account’s own count and a fresh address’s both go back to none', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await usedUpAndErased(h, 'rider@example.org');
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'fresh@example.org'));
    await h.write((store) => confirmAnother(store, ATHLETE_D, 'rider@example.org'));
    // A limit of 5, so the admission past the inherited 3 is let in: every row goes to 4.
    expect(
      await h.write((store) =>
        store.reserveHostedAi(reservation('d-1', { athleteId: ATHLETE_D, limit: 5 })),
      ),
    ).toBe('reserved');
    expect(countOf(h, 'fresh@example.org')).toBe(4);
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-1', 'released'));
    expect(countOf(h, 'fresh@example.org')).toBeUndefined();
    expect(countOf(h, 'rider@example.org')).toBe(3);
    // With the address cleared, what is left is the account's own count: none.
    await h.write((store) => clear(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(0);
  });

  it('a release after a later write-up was spent keeps the inherited count on the account’s own row', async () => {
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'rider@example.org'));
    // d-1 raises the account from 0 past the inherited 1 to 2; d-2 to 3.
    expect(await take(h, ATHLETE_D, 'd-1')).toBe('reserved');
    expect(await take(h, ATHLETE_D, 'd-2')).toBe('reserved');
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-2', { spent: 10 }));
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-1', 'released'));
    expect(countOf(h, 'rider@example.org')).toBe(2);
    // The inherited 1 and the spent d-2 stay with the account once the address is gone.
    await h.write((store) => clear(store, ATHLETE_D, 'rider@example.org'));
    expect(await freeUsed(h, ATHLETE_D)).toBe(2);
  });

  it('a release by another account lowers a count an erase carried onto the same address, so a mailbox can win back all 3 of the hosted free write-ups (accepted, #4299)', async () => {
    // The accounting gap #4220's last review found, kept as accepted rather
    // than closed (`sql-store.ts` §`FreeWriteUpRaise`). One mailbox, two
    // accounts in turn: D confirms it, opens three free write-ups (the whole
    // hosted allowance) and clears it; A gives it and uses all three before
    // confirming it, so A's admissions raise only A's own count, and A's
    // erase carries them over.
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_D, 'shared@example.org'));
    for (const id of ['d-1', 'd-2', 'd-3']) expect(await take(h, ATHLETE_D, id)).toBe('reserved');
    await h.write((store) => clear(store, ATHLETE_D, 'shared@example.org'));
    expect(countOf(h, 'shared@example.org')).toBe(3);
    await h.write((store) => registerGiving(store, ATHLETE_A, 'shared@example.org'));
    for (const id of ['a-1', 'a-2', 'a-3']) expect(await take(h, ATHLETE_A, id)).toBe('reserved');
    await h.write((store) => confirm(store, ATHLETE_A));
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(countOf(h, 'shared@example.org')).toBe(3);
    // D's first release finds the row exactly at its `to`, so it lowers the
    // row by its whole amount; the later two read it past theirs and lower it
    // by 1 each. Exact accounting would leave A's 3; this leaves none.
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-3', 'released'));
    expect(countOf(h, 'shared@example.org')).toBe(2);
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-2', 'released'));
    expect(countOf(h, 'shared@example.org')).toBe(1);
    await h.write((store) => store.settleHostedAi(ATHLETE_D, 'd-1', 'released'));
    expect(countOf(h, 'shared@example.org')).toBeUndefined();
    // So the next account to confirm the mailbox is offered all 3 again.
    await h.write((store) => registerConfirmed(store, ATHLETE_E, 'shared@example.org'));
    expect(await freeUsed(h, ATHLETE_E)).toBe(0);
  });

  it('a release never takes a count below 0, whatever else lowered it first', async () => {
    // The `max(0, …)` in the release: an admission recorded raising the
    // account's own count by 1, and the row since found at 0.
    harness = await createStoreHarness();
    const h = harness;
    await h.write((store) => registerConfirmed(store, ATHLETE_A, 'rider@example.org'));
    expect(await take(h, ATHLETE_A, 'a-1')).toBe('reserved');
    const database = openDatabase(h.path);
    try {
      database.prepare('UPDATE hosted_ai_free_write_ups SET used = 0').run();
      database.prepare('UPDATE hosted_ai_free_write_up_address SET used = 0').run();
    } finally {
      database.close();
    }
    await h.write((store) => store.settleHostedAi(ATHLETE_A, 'a-1', 'released'));
    expect(await freeUsed(h, ATHLETE_A)).toBe(0);
    // And the address at 0 leaves no row, as one a release brought to 0 does.
    expect(addressRows(h)).toBe(0);
  });
});
