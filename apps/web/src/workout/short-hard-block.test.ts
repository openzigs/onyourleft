// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3619's short-hard rule: at, just under and just over each limit. What the
 * trainer is then sent is `session.test.ts` §"#3619", on the simulator.
 */

import { seconds, thresholdShare } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { ridesAsShortHard, SHORT_HARD_MAX_SECONDS, SHORT_HARD_MIN_SHARE } from './short-hard-block';

const stretch = (length: number, from: number | undefined, to: number | undefined = from) => ({
  startsAt: seconds(100),
  endsAt: seconds(100 + length),
  from: from === undefined ? undefined : thresholdShare(from),
  to: to === undefined ? undefined : thresholdShare(to),
});

describe('a short hard stretch is ridden as a free ride — #3619', () => {
  it('is named: 20 s, matching the sprint ruling, and above 150 % of threshold', () => {
    expect(SHORT_HARD_MAX_SECONDS).toBe(20);
    expect(SHORT_HARD_MIN_SHARE).toBe(1.5);
  });

  it('takes the length limit as inclusive: 19 s and 20 s are free, 21 s is ERG', () => {
    expect(ridesAsShortHard(stretch(19, 2.0))).toBe(true);
    expect(ridesAsShortHard(stretch(20, 2.0))).toBe(true);
    expect(ridesAsShortHard(stretch(21, 2.0))).toBe(false);
  });

  it('takes the share limit as exclusive: 150 % and 149 % are ERG, 151 % is free', () => {
    expect(ridesAsShortHard(stretch(15, 1.49))).toBe(false);
    expect(ridesAsShortHard(stretch(15, 1.5))).toBe(false);
    expect(ridesAsShortHard(stretch(15, 1.51))).toBe(true);
  });

  it('judges a ramp by its mean, not its top', () => {
    expect(ridesAsShortHard(stretch(20, 0.6, 1.8))).toBe(false);
    expect(ridesAsShortHard(stretch(20, 1.4, 1.8))).toBe(true);
  });

  it('is not a free-ride stretch, which is a free ride already', () => {
    expect(ridesAsShortHard(stretch(10, undefined))).toBe(false);
  });
});
