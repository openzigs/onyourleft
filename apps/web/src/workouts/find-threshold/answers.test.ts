// SPDX-License-Identifier: AGPL-3.0-or-later

/** The answers to and from the address — #3683. */

import { describe, expect, it } from 'vitest';

import {
  answersFromQuery,
  answersQuery,
  hrefForAnswers,
  ridingChosenHere,
  type Answers,
} from './answers';
import { PACED_CHOICES, RIDING_CHOICES, TIME_CHOICES } from './text';

/** Every combination, each answer present or not: 5 × 4 × 3 = 60. */
const EVERY: readonly Answers[] = [undefined, ...RIDING_CHOICES.map(([key]) => key)].flatMap(
  (riding) =>
    [undefined, ...PACED_CHOICES.map(([key]) => key)].flatMap((paced) =>
      [undefined, ...TIME_CHOICES.map(([key]) => key)].map((time) => ({
        ...(riding === undefined ? {} : { riding }),
        ...(paced === undefined ? {} : { paced }),
        ...(time === undefined ? {} : { time }),
      })),
    ),
);

describe('the answers in the address — #3683', () => {
  it('writes the three answers in the order the screen asks them', () => {
    expect(answersQuery({ time: 'hour', paced: 'well', riding: 'most-weeks' })).toBe(
      'riding=most-weeks&paced=well&time=hour',
    );
    expect(hrefForAnswers({ riding: 'now-and-then' })).toBe(
      '#/workouts/find-threshold?riding=now-and-then',
    );
    expect(hrefForAnswers({})).toBe('#/workouts/find-threshold');
  });

  it('reads back every combination it writes, and writes back every address it reads', () => {
    expect(EVERY).toHaveLength(60);
    for (const answers of EVERY) {
      const query = answersQuery(answers);
      expect(answersFromQuery(query)).toEqual(answers);
      expect(answersQuery(answersFromQuery(query))).toBe(query);
    }
  });

  it('reads an unknown value as unanswered, never as a guess', () => {
    expect(answersFromQuery('riding=expert')).toEqual({});
    expect(answersFromQuery('riding=expert&paced=well&time=hour')).toEqual({
      paced: 'well',
      time: 'hour',
    });
    expect(answersFromQuery('riding=Most-Weeks&paced=&time=hours')).toEqual({});
    expect(answersFromQuery(undefined)).toEqual({});
    expect(answersFromQuery('')).toEqual({});
  });
});

describe('whether the riding answer was pressed here — #3771’s review', () => {
  it('is only for the mark of this very answer', () => {
    expect(ridingChosenHere('trains-or-races', { oylRidingChosenHere: 'trains-or-races' })).toBe(
      true,
    );
    expect(ridingChosenHere('trains-or-races', { oylRidingChosenHere: 'most-weeks' })).toBe(false);
    for (const state of [null, undefined, {}, 'trains-or-races', 1]) {
      expect(ridingChosenHere('trains-or-races', state), JSON.stringify(state)).toBe(false);
    }
    expect(ridingChosenHere(undefined, { oylRidingChosenHere: 'most-weeks' })).toBe(false);
  });
});
