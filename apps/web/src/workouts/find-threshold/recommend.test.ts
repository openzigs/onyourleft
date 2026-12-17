// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which threshold test is suggested — #3683. Every combination of the three
 * answers, under both contexts: 4 × 3 × 2 × 2 = 48 rows.
 */

import { describe, expect, it } from 'vitest';

import type { Answers } from './answers';
import { recommend, selfPacedRideable } from './recommend';
import {
  PACED_CHOICES,
  RAMP_OTHER_NOTE,
  RAMP_REASONS,
  RIDING_CHOICES,
  TIME_CHOICES,
  TWENTY_MINUTE_NOT_OFFERED_NOTE,
  TWENTY_MINUTE_OTHER_NOTE,
  TWENTY_MINUTE_REASONS,
} from './text';

const ROWS = RIDING_CHOICES.flatMap(([riding]) =>
  PACED_CHOICES.flatMap(([paced]) =>
    TIME_CHOICES.flatMap(([time]) =>
      [true, false].map((selfPacedRideable) => ({ riding, paced, time, selfPacedRideable })),
    ),
  ),
);

/** The rule, written out once more and independently of the code under test. */
function allFourHold(row: (typeof ROWS)[number]): boolean {
  return (
    ['most-weeks', 'trains-or-races'].includes(row.riding) &&
    row.paced === 'well' &&
    row.time === 'hour' &&
    row.selfPacedRideable
  );
}

describe('recommend — #3683', () => {
  it('walks all 48 rows', () => {
    expect(ROWS).toHaveLength(48);
    // Exactly two rows meet all four conditions: most weeks, and trains or races.
    expect(ROWS.filter(allFourHold)).toHaveLength(2);
  });

  it.each(ROWS)(
    'riding $riding, paced $paced, time $time, self-paced $selfPacedRideable',
    ({ riding, paced, time, selfPacedRideable }) => {
      const row = { riding, paced, time, selfPacedRideable };
      const suggestion = recommend({ riding, paced, time }, { selfPacedRideable });
      if (allFourHold(row)) {
        expect(suggestion).toEqual({
          test: 'twenty-minute',
          reasons: TWENTY_MINUTE_REASONS,
          other: { test: 'ramp', offered: true, note: RAMP_OTHER_NOTE },
        });
      } else {
        expect(suggestion?.test).toBe('ramp');
        expect(suggestion?.reasons).toEqual(RAMP_REASONS);
        expect(suggestion?.other).toEqual(
          selfPacedRideable
            ? { test: 'twenty-minute', offered: true, note: TWENTY_MINUTE_OTHER_NOTE }
            : { test: 'twenty-minute', offered: false, note: TWENTY_MINUTE_NOT_OFFERED_NOTE },
        );
      }
      // While the trainer cannot hold no target, the 20-minute test is neither given nor offered.
      if (!selfPacedRideable) {
        expect(suggestion?.test).not.toBe('twenty-minute');
        expect(suggestion?.other.test === 'twenty-minute' ? suggestion.other.offered : false).toBe(
          false,
        );
      }
    },
  );

  const missing: readonly Answers[] = [
    {},
    { riding: 'most-weeks' },
    { riding: 'most-weeks', paced: 'well' },
    { riding: 'most-weeks', time: 'hour' },
    { paced: 'well', time: 'hour' },
  ];
  it.each(missing)('is undefined with an answer missing: %o', (answers) => {
    expect(recommend(answers, { selfPacedRideable: true })).toBeUndefined();
    expect(recommend(answers, { selfPacedRideable: false })).toBeUndefined();
  });
});

describe('whether the 20-minute test can be ridden on the trainer — #3686', () => {
  it('is false only where a trainer this app can control cannot take a flat road', () => {
    expect(selfPacedRideable({ controllable: true, canSimulate: false })).toBe(false);
    expect(selfPacedRideable({ controllable: true, canSimulate: true })).toBe(true);
    // None paired: not known yet, and the Ride screen asks again once one is.
    expect(selfPacedRideable({ controllable: false, canSimulate: false })).toBe(true);
  });
});
