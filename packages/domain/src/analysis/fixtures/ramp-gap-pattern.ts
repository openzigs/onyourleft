// SPDX-License-Identifier: Apache-2.0

/**
 * A synthetic ramp test with the gap shape of the ramp the owner rode on
 * 2026-12-06 and was refused for — #3831. Every number here is made up; only
 * the shape is the ride's:
 *
 * - **One second missing about every four**, through the whole recording and
 *   not only the effort: about 15 of every 60 seconds absent, every hole a
 *   single second, never more than 7 seconds in a row present. Power was
 *   heard throughout; it was never a long dropout and never the screen
 *   sleeping (one long hole).
 * - **The effort bounds are where the ride's blocks put them**: from the
 *   first step's start to the point the rider stopped part way into a step,
 *   with both marks off the whole second, as a saved ride's block marks are.
 *
 * So the refusal "No minute-long stretch of the test has power in every
 * second" came from the gap pattern alone: no window of 60 seconds is whole.
 * The same ride with no gaps ({@link rampGapPattern} with `gaps: false`) gives
 * an estimate from the same bounds.
 *
 * Sample `i` is the second `[i, i + 1)` (`power-duration.ts`), and holds the
 * power of whatever was being ridden at its middle, `i + 0.5`.
 */

import { watts, type Watts } from '../../quantities';
import { RAMP_START_SHARE, RAMP_STEP_SECONDS, RAMP_STEP_SHARE } from '../../workout/library/test';
import type { PowerSeries } from '../power-duration';
import type { ThresholdTestRecording } from '../threshold-estimate';

/** The threshold the synthetic ramp is ridden against, in watts. */
export const GAP_PATTERN_THRESHOLD_WATTS = 250;
/** Pedalling before the workout began, in seconds: off the whole second, as a block mark is. */
export const GAP_PATTERN_LEAD_IN_SECONDS = 40.5;
/** The ramp's warm-up, in seconds (`RAMP_TEST`'s). */
export const GAP_PATTERN_WARM_UP_SECONDS = 480;
/** Steps ridden whole. */
export const GAP_PATTERN_WHOLE_STEPS = 15;
/** How far into the next step the rider stopped, in seconds. */
export const GAP_PATTERN_LAST_STEP_SECONDS = 50;
/** The cool-down ridden before the ride was stopped, in seconds. */
export const GAP_PATTERN_COOL_DOWN_SECONDS = 70;

/**
 * The spacing, in seconds, from one missing second to the next, repeated
 * from second 3 to the end: ten holes in every forty seconds (15 a minute),
 * and the longest run of present seconds is 7.
 */
export const GAP_PATTERN_SPACINGS: readonly number[] = [4, 4, 3, 4, 5, 2, 4, 8, 3, 3];

/** The synthetic ride's power when the rider is not on a ramp step. */
const LEAD_IN_WATTS = 100;
const WARM_UP_WATTS = 125;
const COOL_DOWN_WATTS = 150;

/** Step `index` (0 for the first) as the rider held it: its target, in whole watts. */
export function gapPatternStepWatts(index: number): number {
  const share = Math.round((RAMP_START_SHARE + index * RAMP_STEP_SHARE) * 100) / 100;
  return Math.round(GAP_PATTERN_THRESHOLD_WATTS * share);
}

/** Where the effort begins, in seconds from sample 0: after the lead-in and the warm-up. */
export const GAP_PATTERN_EFFORT_STARTS_AT =
  GAP_PATTERN_LEAD_IN_SECONDS + GAP_PATTERN_WARM_UP_SECONDS;
/** Where the rider stopped, part way into the step after the last whole one. */
export const GAP_PATTERN_EFFORT_ENDS_AT =
  GAP_PATTERN_EFFORT_STARTS_AT +
  GAP_PATTERN_WHOLE_STEPS * RAMP_STEP_SECONDS +
  GAP_PATTERN_LAST_STEP_SECONDS;
/** Where the recording ends: after the part of the cool-down ridden. */
export const GAP_PATTERN_RIDE_ENDS_AT = GAP_PATTERN_EFFORT_ENDS_AT + GAP_PATTERN_COOL_DOWN_SECONDS;

/** The power being ridden at `instant` seconds from sample 0. */
function wattsAt(instant: number): number {
  if (instant < GAP_PATTERN_LEAD_IN_SECONDS) return LEAD_IN_WATTS;
  if (instant < GAP_PATTERN_EFFORT_STARTS_AT) return WARM_UP_WATTS;
  if (instant < GAP_PATTERN_EFFORT_ENDS_AT) {
    return gapPatternStepWatts(
      Math.floor((instant - GAP_PATTERN_EFFORT_STARTS_AT) / RAMP_STEP_SECONDS),
    );
  }
  return COOL_DOWN_WATTS;
}

/** The seconds the pattern leaves empty, in a recording of `length` seconds. */
export function gapPatternMissingSeconds(length: number): ReadonlySet<number> {
  const missing = new Set<number>();
  let second = 3;
  for (let index = 0; second < length; index += 1) {
    missing.add(second);
    second += GAP_PATTERN_SPACINGS[index % GAP_PATTERN_SPACINGS.length] ?? 4;
  }
  return missing;
}

/**
 * The synthetic ramp's recording: its power at 1 Hz and its effort bounds.
 * With `gaps: false` it is the same ride with every second heard.
 */
export function rampGapPattern(options: { readonly gaps: boolean }): ThresholdTestRecording & {
  readonly power: PowerSeries;
} {
  const length = Math.floor(GAP_PATTERN_RIDE_ENDS_AT);
  const missing = options.gaps ? gapPatternMissingSeconds(length) : new Set<number>();
  const power: (Watts | undefined)[] = Array.from({ length }, (_, second) =>
    missing.has(second) ? undefined : watts(wattsAt(second + 0.5)),
  );
  return {
    power,
    effortStartsAt: GAP_PATTERN_EFFORT_STARTS_AT,
    effortEndsAt: GAP_PATTERN_EFFORT_ENDS_AT,
  };
}

// --- Owner decision D3's fixtures (#3835) ------------------------------------
//
// The same synthetic ramp with every second heard, and then chosen seconds
// taken out. Its effort's whole seconds are [521, 1470); its last minute,
// where the ramp peaked, is [1410, 1470): 10 s of step 15 (360 W) and 50 s of
// step 16 (375 W). Step 14 (345 W) is [1300, 1360) and step 13 (330 W)
// [1240, 1300).

/** The first second of the synthetic ramp's last minute, where it peaked. */
export const D3_LAST_MINUTE_FROM = Math.floor(GAP_PATTERN_EFFORT_ENDS_AT) - RAMP_STEP_SECONDS;

/** The synthetic ramp with every second for which `missing` answers `true` taken out. */
export function rampWithout(missing: (second: number) => boolean): ThresholdTestRecording & {
  readonly power: PowerSeries;
} {
  const whole = rampGapPattern({ gaps: false });
  return {
    ...whole,
    power: whole.power.map((sample, second) => (missing(second) ? undefined : sample)),
  };
}

/** The first `count` seconds of the last minute missing: 5 leaves 55, the least D3 allows. */
export function rampMissingInLastMinute(count: number): ThresholdTestRecording & {
  readonly power: PowerSeries;
} {
  return rampWithout(
    (second) => second >= D3_LAST_MINUTE_FROM && second < D3_LAST_MINUTE_FROM + count,
  );
}

/** A gap over the ramp's last two minutes, up to where the rider stopped. */
export function rampLastTwoMinutesMissing(): ThresholdTestRecording & {
  readonly power: PowerSeries;
} {
  const end = Math.floor(GAP_PATTERN_EFFORT_ENDS_AT);
  return rampWithout((second) => second >= end - 2 * RAMP_STEP_SECONDS && second < end);
}

/** A 10 s gap every 50 s through the whole recording: no window of 60 s has 55 seconds, or 60. */
export function rampGapsEveryFiftySeconds(): ThresholdTestRecording & {
  readonly power: PowerSeries;
} {
  return rampWithout((second) => second % 50 < 10);
}
