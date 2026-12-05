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

/**
 * The key in `history.state` under which the screen marks the `riding` answer
 * of the entry it made as the rider's own press — #3771's trainer-safety
 * review.
 */
const RIDING_CHOSEN_HERE_STATE = 'oylRidingChosenHere';

/**
 * Whether `riding` is an answer the rider gave on this screen, not one that
 * came in the address — #3771's review: the starting point the screen sends
 * as the app's own (`rideFromAppStartingPoint`) scales with this answer, so
 * one that came in a link could raise it. `true` only when `state`, the
 * current entry's `history.state`, carries the mark {@link chooseAnswers}
 * left for this very answer. A link followed, an address typed and a new tab
 * all make an entry whose state is `null`; another page cannot write this
 * page's `history.state`.
 */
export function ridingChosenHere(riding: RidingLately | undefined, state: unknown): boolean {
  if (riding === undefined || typeof state !== 'object' || state === null) return false;
  return (state as Record<string, unknown>)[RIDING_CHOSEN_HERE_STATE] === riding;
}

/**
 * Go to the screen's address for `next`, the rider's press of a radio, and
 * mark the new entry's `riding` answer as theirs when it is: when this press
 * gave it, or when it is the answer the entry pressed from already had marked.
 * An answer that came in an address and was never pressed stays unmarked.
 */
export function chooseAnswers(next: Answers, pressed: Partial<Answers>, state: unknown): void {
  const riding = pressed.riding ?? (ridingChosenHere(next.riding, state) ? next.riding : undefined);
  globalThis.location.hash = hrefForAnswers(next);
  if (riding === undefined) return;
  // The new entry, before its `hashchange` reaches the router: that event is
  // queued, and this runs first (as `rideFromAppStartingPoint` relies on).
  const now: unknown = globalThis.history.state;
  globalThis.history.replaceState(
    {
      ...(typeof now === 'object' && now !== null ? now : {}),
      [RIDING_CHOSEN_HERE_STATE]: riding,
    },
    '',
  );
}
