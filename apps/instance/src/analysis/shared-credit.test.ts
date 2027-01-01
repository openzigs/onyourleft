// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { createHostedAllowance } from './allowance.ts';
import { createSharedCredit, NO_CREDIT_PAUSE_MS, type SharedCredit } from './shared-credit.ts';

/** A credit on a clock the test moves, whose bots' calls `first` found the balance empty. */
function paused() {
  const clock = { ms: 1_000 };
  const lines: string[] = [];
  const credit = createSharedCredit({ now: () => clock.ms, log: (line) => lines.push(line) });
  expect(credit.admit('ride-ai', 'first')).toBe(true);
  credit.refused('first');
  credit.ended('first');
  return { clock, credit, lines };
}

/** The real allowance on `credit`, over a store that answers every reservation `how`, telling `settled` what it is asked to settle. */
function allowanceOn(
  clock: { readonly ms: number },
  credit: SharedCredit,
  how: 'reserved' | 'quota' | 'throws' | ((jobId: string) => Promise<'reserved' | 'quota'>),
  onProjectKey: (athleteId: string) => boolean = () => true,
  settled: (...asked: unknown[]) => void = () => undefined,
  log?: (line: string) => void,
) {
  return createHostedAllowance({
    settings: {
      ceiling: 20_000_000,
      hostingBill: 0,
      price: { input: 1, output: 1 },
      freeWriteUps: 3,
      writeUpsPerMonth: 0,
      replansPerMonth: 0,
      rideMinutesPerMonth: 1,
    },
    store: {
      reserveHostedAi: ({ jobId }) =>
        typeof how === 'function'
          ? how(jobId)
          : how === 'throws'
            ? Promise.reject(new Error('no store'))
            : Promise.resolve(how),
      settleHostedAi: (...asked) => {
        settled(...asked);
        return Promise.resolve(true);
      },
      settleOpenHostedAi: () => Promise.resolve(0),
      hostedAiMonth: () => Promise.resolve({ reserved: 0, spent: 0 }),
      hostedAiMonthEstimated: () => Promise.resolve(0),
      hostedAiUsage: () => Promise.reject(new Error('not read')),
    },
    onProjectKey: (athleteId) => Promise.resolve(onProjectKey(athleteId)),
    credit,
    ...(log === undefined ? {} : { log }),
    now: () => clock.ms,
  });
}

describe('the pause after a call refused for no credit (#4002)', () => {
  it('pauses that kind of call and no other, for five minutes, and says one line', () => {
    const { clock, credit, lines } = paused();
    expect(lines).toEqual([JSON.stringify({ event: 'hosted-ai-no-credit' })]);
    expect(credit.refusals()).toBe(1);
    clock.ms += NO_CREDIT_PAUSE_MS - 1;
    expect(credit.admit('ride-ai', 'a')).toBe(false);
    expect(credit.admit('write-up', 'w')).toBe(true);
    expect(credit.admit('re-plan', 'r')).toBe(true);
    clock.ms += 1;
    expect(credit.admit('ride-ai', 'a')).toBe(true);
  });

  it('refuses at use a call admitted before the pause, and one never admitted', () => {
    const { clock, credit } = paused();
    expect(credit.mayUse('never')).toBe(false);
    expect(credit.admit('write-up', 'w1')).toBe(true);
    expect(credit.admit('write-up', 'w2')).toBe(true);
    credit.refused('w1');
    expect(credit.mayUse('w2')).toBe(false);
    // Still waiting when the pause ends, it may be the trial.
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.mayUse('w2')).toBe(true);
    expect(credit.admit('write-up', 'w3')).toBe(false);
  });

  it('lets one trial through after the pause, refused starts it over, and answered opens the kind', () => {
    const { clock, credit } = paused();
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(['a', 'b', 'c'].map((id) => credit.admit('ride-ai', id))).toEqual([true, false, false]);
    expect(credit.mayUse('a')).toBe(true);
    credit.refused('a');
    credit.ended('a');
    expect(credit.admit('ride-ai', 'b')).toBe(false);
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.admit('ride-ai', 'b')).toBe(true);
    credit.answered('b');
    expect(credit.admit('ride-ai', 'c')).toBe(true);
    expect(credit.admit('ride-ai', 'd')).toBe(true);
  });

  it('passes the trial on when it ends without an answer, and after one more pause when it never ends', () => {
    const { clock, credit } = paused();
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.admit('ride-ai', 'a')).toBe(true);
    credit.ended('a');
    expect(credit.admit('ride-ai', 'b')).toBe(true);
    expect(credit.admit('ride-ai', 'c')).toBe(false);
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.admit('ride-ai', 'c')).toBe(true);
  });

  it('is not ended by an answer to a call that was already out', () => {
    const { clock, credit } = paused();
    expect(credit.admit('write-up', 'w1')).toBe(true);
    expect(credit.admit('write-up', 'w2')).toBe(true);
    credit.refused('w1');
    credit.answered('w2');
    expect(credit.admit('write-up', 'w3')).toBe(false);
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.admit('write-up', 'w3')).toBe(true);
  });

  it('forgets a call once it has ended: it may not go on, and a late refusal of it pauses nothing (#5167)', () => {
    const { credit } = paused();
    expect(credit.admit('write-up', 'w')).toBe(true);
    expect(credit.mayUse('w')).toBe(true);
    credit.ended('w');
    expect(credit.mayUse('w')).toBe(false);
    credit.refused('w');
    expect(credit.paused('write-up')).toBe(false);
  });

  it('makes nothing the trial by asking whether the kind is paused (#5167)', () => {
    const { clock, credit } = paused();
    expect(credit.paused('ride-ai')).toBe(true);
    expect(credit.paused('write-up')).toBe(false);
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(credit.paused('ride-ai')).toBe(false);
    expect(credit.admit('ride-ai', 'a')).toBe(true);
    expect(credit.paused('ride-ai')).toBe(true);
  });

  it('is the trial only once its reservation is taken: one refused for its rider’s quota makes nobody else wait (#5167)', async () => {
    const { clock, credit } = paused();
    clock.ms += NO_CREDIT_PAUSE_MS;
    const answers = new Map<string, (how: 'reserved' | 'quota') => void>();
    const settled: unknown[] = [];
    const allowance = allowanceOn(
      clock,
      credit,
      (jobId) => new Promise((resolve) => answers.set(jobId, resolve)),
      undefined,
      (...asked) => settled.push(asked),
    );
    const ask = (athleteId: string, jobId: string) =>
      allowance.admit(athleteId, jobId, 'instance-hosted', 'ride-ai');
    // Three at once: the first is out of minutes, and the others are asked while it is being decided.
    const first = ask('used-up', 'a');
    const second = ask('rider', 'b');
    const third = ask('other', 'c');
    await expect.poll(() => answers.size).toBe(3);
    answers.get('a')?.('quota');
    expect(await first).toBe('hosted_quota_used');
    answers.get('b')?.('reserved');
    expect(await second).toBeUndefined();
    // One trial and no more: the other's reservation is given back, and nothing of it is sent.
    answers.get('c')?.('reserved');
    expect(await third).toBe('hosted_unavailable');
    expect(credit.mayUse('b')).toBe(true);
    expect(credit.mayUse('c')).toBe(false);
    expect(settled).toEqual([['other', 'c', 'released']]);
  });

  it('says so, and nothing of the rider’s, when a reservation cannot be given back (#5167)', async () => {
    const { clock, credit } = paused();
    clock.ms += NO_CREDIT_PAUSE_MS;
    const lines: string[] = [];
    const allowance = allowanceOn(
      clock,
      credit,
      'reserved',
      undefined,
      () => {
        throw new Error('no settle for rider b');
      },
      (line) => lines.push(line),
    );
    const ask = (athleteId: string, jobId: string) =>
      allowance.admit(athleteId, jobId, 'instance-hosted', 'ride-ai');
    const both = await Promise.all([ask('other', 'a'), ask('rider', 'b')]);
    expect(both).toEqual([undefined, 'hosted_unavailable']);
    expect(lines).toEqual([JSON.stringify({ event: 'hosted-ai-release-failed' })]);
  });

  it('refuses no rider on a key of their own, and passes the trial on once a call is settled', async () => {
    const { clock, credit } = paused();
    const own = new Set(['own-key']);
    const allowance = allowanceOn(clock, credit, 'reserved', (athleteId) => !own.has(athleteId));
    credit.admit('write-up', 'w');
    credit.refused('w');
    const ask = (athleteId: string, jobId: string) =>
      allowance.admit(athleteId, jobId, 'instance-hosted', 'write-up');
    expect(await ask('rider', 'w1')).toBe('hosted_unavailable');
    expect(await ask('own-key', 'w2')).toBeUndefined();
    clock.ms += NO_CREDIT_PAUSE_MS;
    expect(await ask('rider', 'w3')).toBeUndefined();
    expect(await ask('rider', 'w4')).toBe('hosted_unavailable');
    await allowance.settle('rider', 'w3', 'unknown');
    expect(await ask('rider', 'w4')).toBeUndefined();
  });

  it.each(['quota', 'throws'] as const)(
    'passes the trial on when its admission is refused after all: %s',
    async (how) => {
      const { clock, credit } = paused();
      clock.ms += NO_CREDIT_PAUSE_MS;
      const allowance = allowanceOn(clock, credit, how);
      const admitted = allowance.admit('rider', 'a', 'instance-hosted', 'ride-ai');
      if (how === 'throws') await expect(admitted).rejects.toThrow('no store');
      else expect(await admitted).toBe('hosted_quota_used');
      expect(credit.admit('ride-ai', 'b')).toBe(true);
    },
  );
});
