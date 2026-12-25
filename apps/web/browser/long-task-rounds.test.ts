// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The strip's long-task rule, held in the fast suite — #4904.
 * `vitest.config.ts` includes `browser/**` tests, as for `ride-start.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { stripCostsAFrame, worseRounds, type LongTaskRound } from './long-task-rounds';

/** Rounds written as `[control, strip]`. */
const rounds = (...pairs: readonly (readonly [number, number])[]): LongTaskRound[] =>
  pairs.map(([control, strip]) => ({ control, strip }));

describe('stripCostsAFrame', () => {
  it('is no when neither ride has a long task', () => {
    expect(stripCostsAFrame(rounds([0, 0], [0, 0], [0, 0], [0, 0], [0, 0]))).toBe(false);
  });

  it('is not decided by one stall, in whichever round of the strip’s it falls', () => {
    for (let stalled = 0; stalled < 5; stalled += 1) {
      const ride = Array.from({ length: 5 }, (_, round) => ({
        control: 0,
        strip: round === stalled ? 1 : 0,
      }));
      expect(stripCostsAFrame(ride), `a stall in round ${String(stalled + 1)}`).toBe(false);
    }
  });

  it('is not decided by one stall that the browser reports as several long tasks', () => {
    expect(stripCostsAFrame(rounds([0, 0], [0, 4], [0, 0], [0, 0], [0, 0]))).toBe(false);
  });

  it('is yes for a strip that blocks on its tick: every round has its long tasks', () => {
    expect(stripCostsAFrame(rounds([0, 4], [0, 3], [0, 4], [0, 4], [0, 3]))).toBe(true);
  });

  it('is yes for a strip whose long task comes back in only two of the rounds', () => {
    expect(stripCostsAFrame(rounds([0, 0], [0, 1], [0, 0], [0, 1], [0, 0]))).toBe(true);
  });

  it('is yes for a strip that blocks while a stall hides it in one round', () => {
    expect(stripCostsAFrame(rounds([0, 3], [5, 3], [0, 3], [0, 3], [0, 3]))).toBe(true);
  });

  it('is no on a runner that stalls as often with no workout drawn', () => {
    expect(stripCostsAFrame(rounds([0, 1], [2, 0], [0, 1], [1, 0], [1, 1]))).toBe(false);
  });

  it('refuses a ride too short for anything to recur in', () => {
    expect(() => stripCostsAFrame(rounds([0, 4]))).toThrow(RangeError);
  });
});

describe('worseRounds', () => {
  it('counts a round once however many long tasks it holds, and an even round for neither', () => {
    expect(worseRounds(rounds([0, 7], [3, 1], [2, 2], [0, 0], [0, 1]))).toEqual({
      control: 1,
      strip: 2,
    });
  });
});
