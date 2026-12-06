// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Find your threshold screen's answers, to and from its address — #3683,
 * and the *Before you start* step's test and starting point — #3684.
 *
 * ## The address is the state
 *
 * As a built-in's choices are (`workouts/built-in-ride.ts`), the three
 * answers live in the hash's query —
 * `#/workouts/find-threshold?riding=most-weeks&paced=well&time=hour` — so a
 * reload, Back and a shared link all show the same questions answered the
 * same way, and nothing is held between screens or written anywhere. The
 * step is the same address with the chosen test, `step=ready`, and the
 * starting point the rider typed there (`&test=ramp&step=ready&from=165`).
 *
 * ## An unknown value is unanswered
 *
 * `riding=expert` is not an answer this screen asked for, so it reads as no
 * answer, never as the nearest one: a guessed answer would be a recommendation
 * the rider did not ask for. The same holds for `test`, `step` and a `from`
 * that is not a number of watts written in digits.
 */

import type { RidingLately, ThresholdTestKind } from '@onyourleft/domain';

import { FIND_THRESHOLD_ROUTE, hrefFor } from '../../shell/routes';
import { PACED_CHOICES, RIDING_CHOICES, TIME_CHOICES, type Paced, type TimeToday } from './text';

export interface Answers {
  readonly riding?: RidingLately | undefined;
  readonly paced?: Paced | undefined;
  readonly time?: TimeToday | undefined;
  /** The test chosen for the *Before you start* step (#3684). */
  readonly test?: ThresholdTestKind | undefined;
  /** `'ready'` on the *Before you start* step (#3684). */
  readonly step?: 'ready' | undefined;
  /** The starting point the rider typed on that step, as typed: digits, perhaps a decimal. */
  readonly from?: string | undefined;
}

/** The query keys, in the order the address writes them. */
export const ANSWER_KEYS = {
  riding: 'riding',
  paced: 'paced',
  time: 'time',
  test: 'test',
  step: 'step',
  from: 'from',
} as const;

const TESTS: readonly (readonly [ThresholdTestKind, string])[] = [
  ['ramp', 'ramp'],
  ['twenty-minute', 'twenty-minute'],
];
const STEPS: readonly (readonly ['ready', string])[] = [['ready', 'ready']];

/** A starting point as an address may carry one: watts in digits, at most four before a point. */
const TYPED_WATTS = /^\d{1,4}(?:\.\d{1,2})?$/;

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
  const test = known(TESTS, params.get(ANSWER_KEYS.test));
  const step = known(STEPS, params.get(ANSWER_KEYS.step));
  const typed = params.get(ANSWER_KEYS.from);
  const from = typed !== null && TYPED_WATTS.test(typed) ? typed : undefined;
  return {
    ...(riding === undefined ? {} : { riding }),
    ...(paced === undefined ? {} : { paced }),
    ...(time === undefined ? {} : { time }),
    ...(test === undefined ? {} : { test }),
    ...(step === undefined ? {} : { step }),
    ...(from === undefined ? {} : { from }),
  };
}

/** The answers as a query, `''` for none. The inverse of {@link answersFromQuery}. */
export function answersQuery(answers: Answers): string {
  const params = new URLSearchParams();
  for (const key of Object.values(ANSWER_KEYS)) {
    const value = answers[key];
    if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

/** The screen's address with these answers. */
export function hrefForAnswers(answers: Answers): string {
  const query = answersQuery(answers);
  const base = hrefFor(FIND_THRESHOLD_ROUTE);
  return query === '' ? base : `${base}?${query}`;
}

/** The three answers alone: what the questions hold. */
export function questionsOf(answers: Answers): Answers {
  const { riding, paced, time } = answers;
  return {
    ...(riding === undefined ? {} : { riding }),
    ...(paced === undefined ? {} : { paced }),
    ...(time === undefined ? {} : { time }),
  };
}

/** The *Before you start* step for `test`, with the three answers and nothing typed. */
export function stepFor(answers: Answers, test: ThresholdTestKind): Answers {
  return { ...questionsOf(answers), test, step: 'ready' };
}

/**
 * The key in `history.state` under which the screen marks the `riding` answer
 * of the entry it made as the rider's own press — #3771's trainer-safety
 * review.
 */
const RIDING_CHOSEN_HERE_STATE = 'oylRidingChosenHere';

/**
 * The key under which the step marks the starting point of the entry it made
 * as one the rider typed there — #3684, for #3771's reason: a `from` in the
 * address may have come in a link.
 */
const TYPED_HERE_STATE = 'oylStartingPointTypedHere';

/** `state`'s value at `key`, when `state` is an object. */
function markIn(state: unknown, key: string): unknown {
  return typeof state === 'object' && state !== null
    ? (state as Record<string, unknown>)[key]
    : undefined;
}

/**
 * Whether `riding` is an answer the rider gave on this screen, not one that
 * came in the address — #3771's review: the starting point the screen sends
 * as the app's own (`rideFromAppStartingPoint`) scales with this answer, so
 * one that came in a link could raise it. `true` only when `state`, the
 * current entry's `history.state`, carries the mark {@link goWithin} left for
 * this very answer. A link followed, an address typed and a new tab all make
 * an entry whose state is `null`; another page cannot write this page's
 * `history.state`.
 */
export function ridingChosenHere(riding: RidingLately | undefined, state: unknown): boolean {
  return riding !== undefined && markIn(state, RIDING_CHOSEN_HERE_STATE) === riding;
}

/**
 * Whether `from` is the starting point the rider typed on the step, not one
 * that came in the address — #3684, by {@link ridingChosenHere}'s rule.
 */
export function typedHere(from: string | undefined, state: unknown): boolean {
  return from !== undefined && markIn(state, TYPED_HERE_STATE) === from;
}

/**
 * Go to the screen's address for `next` after the rider's own press —
 * `pressed` holds what that press gave — and mark the new entry's `riding`
 * answer and typed starting point as theirs when they are: when this press
 * gave it, or when it is what the entry pressed from already had marked.
 * Anything that came in an address and was never pressed stays unmarked.
 *
 * `'replace'` replaces the entry instead of adding one: typing on the step
 * changes the address at each key, and Back should leave the step, not undo
 * a digit.
 */
export function goWithin(
  next: Answers,
  pressed: Partial<Answers>,
  state: unknown,
  how: 'push' | 'replace' = 'push',
): void {
  const riding = pressed.riding ?? (ridingChosenHere(next.riding, state) ? next.riding : undefined);
  const from = pressed.from ?? (typedHere(next.from, state) ? next.from : undefined);
  const href = hrefForAnswers(next);
  if (how === 'replace') {
    globalThis.location.replace(href);
  } else {
    globalThis.location.hash = href;
  }
  if (riding === undefined && from === undefined) return;
  // The new entry, before its `hashchange` reaches the router: that event is
  // queued, and this runs first (as `rideFromAppStartingPoint` relies on).
  const now: unknown = globalThis.history.state;
  globalThis.history.replaceState(
    {
      ...(typeof now === 'object' && now !== null ? now : {}),
      ...(riding === undefined ? {} : { [RIDING_CHOSEN_HERE_STATE]: riding }),
      ...(from === undefined ? {} : { [TYPED_HERE_STATE]: from }),
    },
    '',
  );
}

/** A radio pressed on the questions: {@link goWithin}, adding an entry. */
export function chooseAnswers(next: Answers, pressed: Partial<Answers>, state: unknown): void {
  goWithin(next, pressed, state);
}
