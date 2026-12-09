// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Short, very hard stretches are ridden as free rides — #3619's third item.
 *
 * The owner's sprint ruling (ruling 6 on #2295, 2026-11-06) made every
 * built-in sprint of 20 s or less a free-ride block (`packages/domain`
 * §`library/sprint.ts`). It covers the built-in library only: a 15 s block at
 * twice threshold in an imported or hand-made workout is written as an ERG
 * target, and an ERG target that high and that short is the spiral #14 names —
 * the rider cannot spin up to it before the machine has loaded them to a stop.
 *
 * ⚠️ **Maintainer decision (#3619, 2026-12-04): ridden as a free ride, not
 * flagged at import.** A flag at import leaves the target on the trainer for
 * any rider who does not read it, and does nothing for a workout made on this
 * device; riding it free is what the sprint ruling already does for the
 * built-in library, so one rule now covers every workout. The plan is not
 * changed: the stretch keeps its target, drawn and shown as a guide, and only
 * what the trainer is told changes (`session.ts` §`rideFree`).
 *
 * Decided per SEGMENT, not per block: an intervals block of 15 s hard and 15 s
 * easy is two stretches, and only the hard one is ridden free.
 */

import type { WorkoutSegment } from '@onyourleft/domain';

/**
 * The longest stretch ridden free for being short and hard, in seconds —
 * inclusive, as the sprint ruling's "20 seconds or less" is.
 *
 * ⚠️ **A pick matching a ruling, not a measurement.** The ruling's own number
 * is 20 s; apps that advise ERG off for short intervals put the line near 30 s.
 */
export const SHORT_HARD_MAX_SECONDS = 20;

/**
 * The share of threshold a short stretch must be ABOVE to be ridden free —
 * 150 %, where a stretch stops being a hard interval and becomes a sprint.
 *
 * ⚠️ **A pick, not a measurement.** Set where a 15/15 at 120–130 % of
 * threshold, which is ridden in ERG on purpose, stays in ERG.
 */
export const SHORT_HARD_MIN_SHARE = 1.5;

/**
 * Whether this stretch is ridden as a free ride for being short and hard: at
 * most {@link SHORT_HARD_MAX_SECONDS} long, and asking on average for more
 * than {@link SHORT_HARD_MIN_SHARE} of threshold. A free-ride stretch is a
 * free ride already and is not this.
 *
 * ⚠️ **A ramp is judged by its mean, not its top.** A sprint is a hard effort
 * the whole way; a short ramp from 60 % to 180 % asks for 120 % on average and
 * is not one, and riding it free would drop the ERG a ramp exists to give.
 */
export function ridesAsShortHard(
  segment: Pick<WorkoutSegment, 'startsAt' | 'endsAt' | 'from' | 'to'>,
): boolean {
  if (segment.from === undefined || segment.to === undefined) {
    return false;
  }
  return (
    segment.endsAt - segment.startsAt <= SHORT_HARD_MAX_SECONDS &&
    (segment.from + segment.to) / 2 > SHORT_HARD_MIN_SHARE
  );
}
