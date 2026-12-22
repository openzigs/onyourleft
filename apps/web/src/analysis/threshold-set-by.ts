// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the Analysis screen says under the threshold power about how and when
 * it was set — #3689. Pure, so its words and its arithmetic are tested
 * without a screen.
 *
 * ## When it says to test again
 *
 * Once the number is **more than eight weeks old** (56 days to the second),
 * one more sentence says how many whole weeks, rounded down, and that a
 * fresh test keeps workout targets right; the screen's *Find your threshold*
 * link follows it. The research's cadence is a re-test every four to eight
 * weeks of regular training; eight is its far end, so a rider is not told
 * sooner than the longest of it. It is said where the threshold is, read when
 * the rider comes to it: never a notification, a badge, a toast or a Home
 * card (ADR 0030 R7's shape).
 *
 * A row written before #3689 has no `setBy`, which is "not known", and says
 * nothing: an older threshold is not called stale for having no date.
 */

import type { UnixSeconds } from '@onyourleft/domain';
import type { ThresholdPowerSetBy, ThresholdPowerSource } from '@onyourleft/store';

import { formatCalendarDay } from '../format';

/** Past this many days the re-test sentence is said. */
export const RETEST_AFTER_DAYS = 56;

const DAY_SECONDS = 24 * 60 * 60;
const WEEK_SECONDS = 7 * DAY_SECONDS;

/** DRAFT — how each source is said, before its date. */
const SET_FROM: Record<ThresholdPowerSource, string> = {
  typed: 'Typed in on',
  'ramp-test': 'Set from a ramp test on',
  'twenty-minute-test': 'Set from a 20-minute test on',
  'from-rides': 'Set from your rides on',
};

/** DRAFT — after the age in weeks. */
export const FRESH_TEST_KEEPS_TARGETS = 'A fresh test keeps workout targets right for you.';

export interface ThresholdSetByText {
  /** "Set from a ramp test on 3 December 2026." */
  readonly set: string;
  /** "That was 9 weeks ago. A fresh test …", past {@link RETEST_AFTER_DAYS}; else nothing. */
  readonly retest: string | undefined;
}

/** What is said for a threshold set by `setBy`, at `now`; nothing for an older row. */
export function thresholdSetByText(
  setBy: ThresholdPowerSetBy | undefined,
  now: UnixSeconds,
): ThresholdSetByText | undefined {
  if (setBy === undefined) return undefined;
  const age = now - setBy.at;
  const weeks = Math.floor(age / WEEK_SECONDS);
  return {
    set: `${SET_FROM[setBy.how]} ${formatCalendarDay(setBy.at)}.`,
    retest:
      age > RETEST_AFTER_DAYS * DAY_SECONDS
        ? `That was ${String(weeks)} weeks ago. ${FRESH_TEST_KEEPS_TARGETS}`
        : undefined,
  };
}
