// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Find your threshold screen's answers, to and from its address — #3683.
 *
 * ## The address is the state
 *
 * As a built-in's choices are (`workouts/built-in-ride.ts`), the three
 * answers live in the hash's query —
 * `#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour` — so a
 * reload, Back and a shared link all show the same questions answered the
 * same way, and nothing is held between screens or written anywhere.
 *
 * ## An unknown value is unanswered
 *
 * `riding=expert` is not an answer this screen asked for, so it reads as no
 * answer, never as the nearest one: a guessed answer would be a recommendation
 * the rider did not ask for.
 */

import type { RidingLately } from '@onyourleft/domain';

import { FIND_THRESHOLD_ROUTE, hrefFor } from '../../shell/routes';
import { PACED_CHOICES, RIDING_CHOICES, TIME_CHOICES, type Paced, type TimeToday } from './text';

export interface Answers {
  readonly riding?: RidingLately | undefined;
  readonly paced?: Paced | undefined;
  readonly time?: TimeToday | undefined;
}

/** The query keys, in the order the address writes them. */
export const ANSWER_KEYS = { riding: 'riding', paced: 'paced', time: 'time' } as const;

/** `value` when it is one of `choices`' keys, else `undefined`. */
function known<T extends string>(
  choices: readonly (readonly [T, string])[],
  value: string | null,
): T | undefined {
  return choices.find(([key]) => key === value)?.[0];
}

/** The answers in an address's query. Total: anything unknown is unanswered. */
export function answersFromQuery(query: string | undefined): Answers {
  const params = new URLSearchParams(query ?? '');
  const riding = known(RIDING_CHOICES, params.get(ANSWER_KEYS.riding));
  const paced = known(PACED_CHOICES, params.get(ANSWER_KEYS.paced));
  const time = known(TIME_CHOICES, params.get(ANSWER_KEYS.time));
  return {
    ...(riding === undefined ? {} : { riding }),
    ...(paced === undefined ? {} : { paced }),
    ...(time === undefined ? {} : { time }),
  };
}

/** The answers as a query, `''` for none. The inverse of {@link answersFromQuery}. */
export function answersQuery(answers: Answers): string {
  const params = new URLSearchParams();
  if (answers.riding !== undefined) params.set(ANSWER_KEYS.riding, answers.riding);
  if (answers.paced !== undefined) params.set(ANSWER_KEYS.paced, answers.paced);
  if (answers.time !== undefined) params.set(ANSWER_KEYS.time, answers.time);
  return params.toString();
}

/** The screen's address with these answers. */
export function hrefForAnswers(answers: Answers): string {
  const query = answersQuery(answers);
  const base = hrefFor(FIND_THRESHOLD_ROUTE);
  return query === '' ? base : `${base}?${query}`;
}
