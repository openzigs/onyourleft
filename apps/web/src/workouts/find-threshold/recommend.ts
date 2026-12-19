// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which threshold test to suggest, from three answers — #3683, under the epic
 * #3675. Pure: it reads nothing and writes nothing.
 *
 * ## The rule
 *
 * **The 20-minute test only when all four hold**: the rider rides most weeks
 * or trains; they have paced a hard 20 minutes well; they have an hour today;
 * and the trainer can ride the 20 minutes with no target
 * ({@link Context.selfPacedRideable}). Otherwise the ramp, which needs no
 * pacing and suits a new or returning rider. The epic's research: the
 * 20-minute test repeats well for a rider who can pace it and is paced badly
 * by one who has not done it before.
 *
 * The rider is always shown the other test and may pick it, except that the
 * 20-minute test is not offered at all while it cannot be ridden as it is
 * meant to be; its note says why.
 *
 * Until every question is answered there is no suggestion: a recommendation
 * from two answers would be a guess at the third.
 */

import type { ThresholdTestKind } from '@onyourleft/domain';

import type { Answers } from './answers';
import {
  RAMP_OTHER_NOTE,
  RAMP_REASONS,
  TWENTY_MINUTE_NOT_OFFERED_NOTE,
  TWENTY_MINUTE_OTHER_NOTE,
  TWENTY_MINUTE_REASONS,
} from './text';

export interface Context {
  /**
   * Whether the 20-minute test can be ridden with the trainer holding no
   * target during the effort — since #3686, {@link selfPacedRideable} of the
   * paired trainer.
   */
  readonly selfPacedRideable: boolean;
}

/**
 * Whether the 20-minute test can be ridden on this trainer — #3686: its
 * efforts are free rides, ridden as a flat road (#3619), so the trainer must
 * take simulation parameters (FTMS Target Setting bit 13). `false` only where
 * a trainer this app can control said it cannot; with none paired it is not
 * known yet, and the Ride screen asks again once one is.
 */
export function selfPacedRideable(trainer: {
  readonly controllable: boolean;
  readonly canSimulate: boolean;
}): boolean {
  return !trainer.controllable || trainer.canSimulate;
}

export interface Recommendation {
  readonly test: ThresholdTestKind;
  /** Sentences from `text.ts`, saying why this test. */
  readonly reasons: readonly string[];
  readonly other: {
    readonly test: ThresholdTestKind;
    /** Whether the rider may choose it instead. */
    readonly offered: boolean;
    readonly note: string;
  };
}

/** The suggestion, or `undefined` until all three questions are answered. */
export function recommend(answers: Answers, context: Context): Recommendation | undefined {
  const { riding, paced, time } = answers;
  if (riding === undefined || paced === undefined || time === undefined) return undefined;
  const twentyMinutes =
    (riding === 'most-weeks' || riding === 'trains-or-races') &&
    paced === 'well' &&
    time === 'hour' &&
    context.selfPacedRideable;
  if (twentyMinutes) {
    return {
      test: 'twenty-minute',
      reasons: TWENTY_MINUTE_REASONS,
      other: { test: 'ramp', offered: true, note: RAMP_OTHER_NOTE },
    };
  }
  return {
    test: 'ramp',
    reasons: RAMP_REASONS,
    other: context.selfPacedRideable
      ? { test: 'twenty-minute', offered: true, note: TWENTY_MINUTE_OTHER_NOTE }
      : { test: 'twenty-minute', offered: false, note: TWENTY_MINUTE_NOT_OFFERED_NOTE },
  };
}
