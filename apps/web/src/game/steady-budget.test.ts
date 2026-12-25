// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { drawnOver, nthLowest } from './steady-budget';

describe('the one run of steps something is drawn over — #4833', () => {
  const over = (outside: readonly number[]) =>
    drawnOver(5, -1, -3, (step) => !outside.includes(step));

  it('is the whole of the view where it is within the budget all along it', () => {
    expect(over([])).toEqual({ ahead: 5, behind: -3 });
  });

  it('starts ahead only where it is within the budget from there to the camera', () => {
    // Within it again at 4 and 5: there it would come in, go and come back.
    expect(over([3])).toEqual({ ahead: 2, behind: -3 });
  });

  it('goes behind the camera at the first step it is outside it, and does not come back', () => {
    expect(over([-2])).toEqual({ ahead: 5, behind: -1 });
  });

  it('is none where it is outside it as the camera goes by', () => {
    expect(over([-1])).toBeUndefined();
  });
});

describe('the nth lowest of some numbers', () => {
  it('is what sorting them would give, for every n, ties among them, and leaves them as they were', () => {
    const values = Float64Array.from([5, 1, 4, 1, 9, 2, 6, 5, 3, 5, -1]);
    const before = [...values];
    // The last is past the count, so it is none of them.
    const sorted = before.slice(0, 10).sort((a, b) => a - b);
    expect(sorted.map((_, at) => nthLowest(values, 10, at + 1))).toEqual(sorted);
    expect([...values]).toEqual(before);
  });
});
