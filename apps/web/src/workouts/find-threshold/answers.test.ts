// SPDX-License-Identifier: AGPL-3.0-or-later

/** The answers to and from the address — #3683. */

import { describe, expect, it } from 'vitest';

import {
  answersFromQuery,
  answersQuery,
  hrefForAnswers,
  ridingChosenHere,
  stepFor,
  typedHere,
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

describe('the Before you start step in the address — #3684', () => {
  it('writes the test, the step and the typed number after the answers, and reads them back', () => {
    const step = { ...stepFor({ riding: 'most-weeks', paced: 'well', time: 'hour' }, 'ramp') };
    expect(answersQuery(step)).toBe('riding=most-weeks&paced=well&time=hour&test=ramp&step=ready');
    const typed = { ...step, from: '165' };
    expect(answersFromQuery(answersQuery(typed))).toEqual(typed);
  });

  it('starts a step with nothing typed, whatever the answers held', () => {
    expect(stepFor({ riding: 'now-and-then', from: '300', test: 'ramp' }, 'twenty-minute')).toEqual(
      {
        riding: 'now-and-then',
        test: 'twenty-minute',
        step: 'ready',
      },
    );
  });

  it('reads an unknown test, step or number as absent', () => {
    expect(answersFromQuery('test=sprint&step=go&from=lots')).toEqual({});
    expect(answersFromQuery('from=-5')).toEqual({});
    expect(answersFromQuery('from=12345')).toEqual({});
    expect(answersFromQuery('from=1e3')).toEqual({});
    expect(answersFromQuery('from=162.5')).toEqual({ from: '162.5' });
  });

  it('knows a typed number as the rider’s only by the mark of that very number', () => {
    expect(typedHere('165', { oylStartingPointTypedHere: '165' })).toBe(true);
    expect(typedHere('165', { oylStartingPointTypedHere: '160' })).toBe(false);
    expect(typedHere(undefined, { oylStartingPointTypedHere: '165' })).toBe(false);
    for (const state of [null, undefined, {}, '165']) {
      expect(typedHere('165', state), JSON.stringify(state)).toBe(false);
    }
  });
});
