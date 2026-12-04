// SPDX-License-Identifier: Apache-2.0

/**
 * A starting point for a threshold test ridden with no threshold set — #3678,
 * under the epic #3675.
 *
 * Both threshold tests (`test.ts`) are written as shares of the threshold they
 * are ridden against: the ramp warms up from 0.45 to 0.60 of it, steps up by
 * 0.06 a minute and stops at 2.0. A rider who does not know their threshold
 * has no such number, so the test is sized from a **starting point**: a number
 * of watts from the best source there is. It is shown to the rider before they
 * start, it is never saved as their threshold, and it counts as an assumed
 * threshold everywhere else (the owner's ruling on #3676 question 5,
 * 2026-12-03).
 *
 * ## Which way an error runs
 *
 * Let `T` be the rider's real threshold and `S` the starting point. A ramp
 * ends at a best minute near `T / 0.75`, which is the step at a share of about
 * `1.33 × T / S`.
 *
 * | `S` against `T`        | What happens                                                         | Cost |
 * |------------------------|----------------------------------------------------------------------|------|
 * | about `T`              | Ends around step 12                                                  | None |
 * | `0.67 × T` or less     | The rider reaches the top of the ramp (about 2.0 × `S`) unstopped     | A long ramp and only an "at least" number; a second ride gives a closer one. **Safe** |
 * | `1.33 × T`             | The ramp starts at 0.8 × `T` and ends after about 7 steps            | A short test with large steps; the estimate reads a little high |
 * | `1.67 × T` or more     | The ramp starts above threshold; the warm-up ends at threshold       | A warm-up too hard, and a test refused for ending in its first three steps. **The direction to avoid** |
 *
 * So a starting point **errs low, and has a ceiling**.
 *
 * ## Where it comes from, in order
 *
 * 1. A number the rider **typed**: refused, never clamped, outside
 *    {@link STARTING_POINT_TYPED_MINIMUM} to {@link STARTING_POINT_TYPED_MAXIMUM}.
 * 2. An estimate from the rider's own **rides** (#3680): as it is, on the
 *    grid, never under {@link STARTING_POINT_FLOOR}. It is their riding, so the
 *    guess ceiling does not apply. One above
 *    {@link STARTING_POINT_TYPED_MAXIMUM} is **ignored, not clamped**, and the
 *    order falls through to mass, then the answer: no source the rider did not
 *    type may start a ramp above what they could type (the owner's ruling on
 *    trainer safety, #3678, 2026-12-03). A clamp would turn a broken estimate
 *    into a 500 W ramp; falling through errs low.
 * 3. Their own recorded **mass** × the watts per kilogram for their answer,
 *    clamped to the floor and {@link STARTING_POINT_GUESS_CEILING}.
 * 4. Their **answer** alone.
 *
 * ## "Start again lower" can return the same number
 *
 * {@link lowerStartingPoint} never offers more than it is given, and never
 * offers less than the floor unless given less. So for a `from` from
 * {@link STARTING_POINT_TYPED_MINIMUM} to {@link STARTING_POINT_FLOOR} W (only
 * a typed point can be there) it returns `from` unchanged: rule 7 of #3678,
 * read under the floor. A screen should hide "start again lower" when the
 * result equals `from`, since the button would do nothing (review of PR #3694,
 * noted on #3678, 2026-12-03).
 *
 * ## The numbers are picks, not literature
 *
 * {@link STARTING_WATTS_PER_KILOGRAM} and {@link STARTING_WATTS_WITHOUT_MASS}
 * are picks on the low side of what a rider giving each answer is likely to
 * hold, chosen for the error table above and not taken from a study. The
 * owner approved them as picks, to be revisited after the owner's own test
 * ride (#3676 question 8, ruled 2026-12-03). A changed pick is a one-line
 * change here and a red test in `starting-point.test.ts` if it would start a
 * weak rider's ramp above their threshold.
 *
 * ## Naming
 *
 * This is a **starting point**, not a threshold and not an estimate; it uses
 * none of the load-metric marks (`docs/agents/scope-and-ip.md` §6), and its
 * output is checked for them.
 */

import { watts, type Kilograms, type Watts } from '../../quantities';

/** The rider's answer to "how much have you ridden in the last three months?". */
export type RidingLately = 'new-or-returning' | 'now-and-then' | 'most-weeks' | 'trains-or-races';

/** Watts per kilogram of the rider's own recorded mass, by answer. PICKS, on the low side. */
export const STARTING_WATTS_PER_KILOGRAM: Readonly<Record<RidingLately, number>> = {
  'new-or-returning': 1.5,
  'now-and-then': 2.0,
  'most-weeks': 2.5,
  'trains-or-races': 3.0,
};

/** With no mass recorded. PICKS. */
export const STARTING_WATTS_WITHOUT_MASS: Readonly<Record<RidingLately, number>> = {
  'new-or-returning': 100,
  'now-and-then': 130,
  'most-weeks': 160,
  'trains-or-races': 200,
};

/** Watts: under this, the ramp's first targets are below most trainers' floor. */
export const STARTING_POINT_FLOOR = 80;
/** Watts: a guess never exceeds this; a number from the rider or their rides may. */
export const STARTING_POINT_GUESS_CEILING = 300;
/** Watts: the least a rider may type. */
export const STARTING_POINT_TYPED_MINIMUM = 50;
/** Watts: the most a rider may type. */
export const STARTING_POINT_TYPED_MAXIMUM = 500;
/** Watts: every result is a multiple of this. */
export const STARTING_POINT_STEP = 5;

/** The share of a starting point that "start again lower" offers. */
const LOWER_SHARE = 0.75;

export interface StartingPointInput {
  readonly ridingLately: RidingLately;
  /** The rider's own recorded mass; never a default. */
  readonly mass?: Kilograms | undefined;
  /** #3680's estimate from the rider's own rides, when there is one. */
  readonly fromHistory?: Watts | undefined;
  /** A number the rider typed on the "before you start" screen. */
  readonly typed?: Watts | undefined;
}

export type StartingPoint =
  | {
      readonly kind: 'starting-point';
      readonly watts: Watts;
      readonly from: 'typed' | 'history' | 'mass' | 'answer';
    }
  | { readonly kind: 'refused'; readonly reason: string };

/**
 * A starting point for a threshold test, from the best source given.
 *
 * Total: it never throws. A `fromHistory` or `mass` that is not a finite
 * positive number is treated as absent, since neither is the rider's own
 * typing, and so is a `fromHistory` above {@link STARTING_POINT_TYPED_MAXIMUM}
 * (the owner's ruling, 2026-12-03); a `typed` one is refused with a reason.
 */
export function startingPoint(input: StartingPointInput): StartingPoint {
  if (input.typed !== undefined) {
    const typed: number = input.typed;
    if (
      !Number.isFinite(typed) ||
      typed < STARTING_POINT_TYPED_MINIMUM ||
      typed > STARTING_POINT_TYPED_MAXIMUM
    ) {
      return {
        kind: 'refused',
        reason:
          `A starting point must be a number of watts from ${String(STARTING_POINT_TYPED_MINIMUM)} ` +
          `to ${String(STARTING_POINT_TYPED_MAXIMUM)} W.`,
      };
    }
    // The rider's own number: on the grid, and no floor or ceiling over it.
    return { kind: 'starting-point', watts: watts(onGrid(typed)), from: 'typed' };
  }

  if (isPositive(input.fromHistory) && input.fromHistory <= STARTING_POINT_TYPED_MAXIMUM) {
    return {
      kind: 'starting-point',
      watts: watts(Math.max(STARTING_POINT_FLOOR, onGrid(input.fromHistory))),
      from: 'history',
    };
  }

  if (isPositive(input.mass)) {
    const guess = onGrid(input.mass * STARTING_WATTS_PER_KILOGRAM[input.ridingLately]);
    return {
      kind: 'starting-point',
      watts: watts(Math.min(STARTING_POINT_GUESS_CEILING, Math.max(STARTING_POINT_FLOOR, guess))),
      from: 'mass',
    };
  }

  return {
    kind: 'starting-point',
    watts: watts(STARTING_WATTS_WITHOUT_MASS[input.ridingLately]),
    from: 'answer',
  };
}

/**
 * A lower one, for "start again lower": 0.75 of it, on the same grid and
 * floor. Strictly less than `from` unless `from` is already at or under the
 * floor, where it is `from` itself (a typed 60 W is never raised to 80), so a
 * screen hides "start again lower" when the result equals `from`.
 * Total: it never throws; a `from` that is negative or not a finite number
 * gives the floor.
 */
export function lowerStartingPoint(from: Watts): Watts {
  if (!Number.isFinite(from) || from < 0) {
    return watts(STARTING_POINT_FLOOR);
  }
  // A typed point can sit under the floor; never offer more than `from`.
  return watts(Math.max(Math.min(STARTING_POINT_FLOOR, from), onGrid(from * LOWER_SHARE)));
}

/** To the nearest {@link STARTING_POINT_STEP}, a half rounded away from zero. */
function onGrid(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value) / STARTING_POINT_STEP) * STARTING_POINT_STEP;
}

function isPositive(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}
