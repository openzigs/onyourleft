// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { inParts } from './in-parts';

/** A walk of three parts and a tail, and the steps it took. */
function threeParts(failsAt?: number) {
  const steps: number[] = [];
  const walk = inParts(function* () {
    for (let part = 1; part <= 3; part += 1) {
      if (part === failsAt) throw new Error('a step failed');
      steps.push(part);
      yield;
    }
    steps.push(4);
    return 'arrived';
  });
  return { steps, walk };
}

describe('one long walk as several cases — #5173', () => {
  it('walks each part once, in order, and its tail at the end', () => {
    const { steps, walk } = threeParts();
    walk.to(1);
    expect(steps).toEqual([1]);
    walk.to(1);
    walk.to(3);
    expect(steps).toEqual([1, 2, 3]);
    expect(walk.end()).toBe('arrived');
    expect(walk.end()).toBe('arrived');
    expect(steps).toEqual([1, 2, 3, 4]);
  });

  it('walks there from the start for a case run alone', () => {
    const { steps, walk } = threeParts();
    expect(walk.end()).toBe('arrived');
    expect(steps).toEqual([1, 2, 3, 4]);
  });

  it('fails every part after one that failed, and never ends', () => {
    const { steps, walk } = threeParts(2);
    walk.to(1);
    for (let time = 0; time < 2; time += 1) {
      expect(() => walk.to(2)).toThrow('a step failed');
      expect(() => walk.to(3)).toThrow('a step failed');
      expect(() => walk.end()).toThrow('a step failed');
    }
    expect(steps).toEqual([1]);
  });

  it('refuses a part the walk does not have', () => {
    const { walk } = threeParts();
    expect(() => walk.to(4)).toThrow('the walk has 3 parts');
  });
});
