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

/** The real allowance on `credit`, over a store that answers every reservation `how`. */
function allowanceOn(
  clock: { readonly ms: number },
  credit: SharedCredit,
  how: 'reserved' | 'quota' | 'throws',
  onProjectKey: (athleteId: string) => boolean = () => true,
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
      reserveHostedAi: () =>
        how === 'throws' ? Promise.reject(new Error('no store')) : Promise.resolve(how),
      settleHostedAi: () => Promise.resolve(true),
      settleOpenHostedAi: () => Promise.resolve(0),
      hostedAiMonth: () => Promise.resolve({ reserved: 0, spent: 0 }),
      hostedAiUsage: () => Promise.reject(new Error('not read')),
    },
    onProjectKey: (athleteId) => Promise.resolve(onProjectKey(athleteId)),
    credit,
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
