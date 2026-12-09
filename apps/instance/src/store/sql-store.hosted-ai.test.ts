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
  createStoreHarness,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';
import type { HostedAiReservation } from './sql-store.ts';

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
    });
    expect(await h.read((store) => store.hostedAiUsage(ATHLETE_B, MONTH))).toEqual({
      athleteId: ATHLETE_B,
      freeWriteUps: 1,
      writeUps: 1,
      rePlans: 1,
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
