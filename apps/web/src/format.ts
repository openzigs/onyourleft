// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The formatting decisions that do **not** depend on which units a rider reads
 * in: a duration, a power (and whether a stored average is one to show at all),
 * and the instant a ride started.
 *
 * ⚠️ **Speed and distance are not here any more, and this file used to be
 * where they were.** A reviewer who remembers `SPEED_UNIT`, `DISTANCE_UNIT`,
 * `formatSpeedValue` and `formatDistanceValue` is reading the old file: #238
 * moved all four into `units/format.ts`, because a *constant* is exactly the
 * mechanism that cannot carry a preference, and the note on `formatSpeedValue`
 * about two places deciding how precise a speed is now applies one level up.
 * Nothing in this file is a unit a rider may choose — a watt is a watt in both
 * systems, and a minute is a minute — which is why these four stayed.
 */

import type { UnixSeconds, Watts } from '@onyourleft/domain';

/** The unit label an average power is shown in. Not a preference: see above. */
export const POWER_UNIT = 'W';

/**
 * The one name for a stored ride's moving time on Home, History and the ride's
 * page — #1437. Until then History said "Duration" and meant elapsed time, and
 * the ride's page said "Moving" and "Elapsed".
 */
export const MOVING_TIME_LABEL = 'Moving time';

/** The one name for a stored ride's elapsed time, wherever it is shown — #1437. */
export const ELAPSED_TIME_LABEL = 'Elapsed time';

/**
 * What follows a moving time that differs from the elapsed one — #1437:
 * "0:10 of 10:31:26 elapsed", so a recording left running is readable at a
 * glance rather than taken for the ride.
 */
export function ofElapsed(elapsed: string): string {
  return `of ${elapsed} elapsed`;
}

/**
 * What follows a moving time of `movingTime` seconds, or `undefined` when
 * nothing should: {@link ofElapsed} of the elapsed time where the two differ.
 *
 * ⚠️ **Nothing when the moving time is the longer** (#1437's review). A
 * moving time over the elapsed one is a record no clock can produce, but an
 * import or an old save can hold one, and "1:00 of 0:50 elapsed" says
 * something false about the ride. The moving time is then shown alone. And
 * nothing when the two READ the same, as a ride that never paused does, so
 * its time is said once.
 */
export function elapsedBeside(movingTime: number, elapsedTime: number): string | undefined {
  const elapsed = formatDuration(elapsedTime);
  return movingTime > elapsedTime || elapsed === formatDuration(movingTime)
    ? undefined
    : ofElapsed(elapsed);
}

/**
 * `3725` → `1:02:05`. Hours only when there are some.
 *
 * Moved here from `views/RideView.tsx` by #62, which needed the same format for
 * a library row's duration. It was exported from a view and tested there, and
 * copying it would have been the second place deciding how a duration reads —
 * which the note at the top of `units/format.ts` records as the mistake these
 * two modules exist to prevent. `RideView` imports it now.
 *
 * Takes a plain `number` rather than {@link Seconds}, deliberately: the live
 * ride screen counts elapsed seconds it has not made a quantity of, and a
 * signature that refused those would push a cast into the caller. Where a
 * caller *does* hold a `Seconds` — a stored ride's `elapsedTime` — it is
 * assignable, so nothing is lost at the stricter call site.
 */
export function formatDuration(totalSeconds: number, hours: DurationHours = 'when-some'): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const wholeHours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return wholeHours > 0 || hours === 'always'
    ? `${String(wholeHours)}:${pad(minutes)}:${pad(secs)}`
    : `${String(minutes)}:${pad(secs)}`;
}

/**
 * Whether {@link formatDuration} writes the hour when there is none — #1111.
 *
 * `when-some` (`2:05`) is every screen that reads a duration once: a library
 * row, the Ride screen's clock, a result card. `always` (`0:02:05`) is the
 * ride HUD's moving time, which a rider glances at for a second at a time over
 * an hour (#94: found by position, not by reading) — so it keeps ONE shape for
 * the whole ride rather than growing a field at the hour, and its layout was
 * measured at that shape (`browser/ride.browser.spec.ts`). An argument here
 * rather than a second function, so there is still one place that decides how
 * a duration reads.
 */
export type DurationHours = 'when-some' | 'always';

/**
 * The time of day — #2072: `HH:MM`, 24-hour, in the device's own zone, which
 * is what "the time" means to a rider looking at a screen mid-ride (unlike
 * {@link formatStartedAt}, a STORED ride's instant, which keeps the zone it
 * was ridden in). Zero-padded, so `09:05` and `21:05` are one width and the
 * figure never shifts as the hour turns. The ride HUD's clock and the Ride
 * screen's say it with this, so the two cannot read differently.
 */
export function formatTimeOfDay(at: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** An average power as whole watts. A fractional watt is not a thing a rider reads. */
export function formatPowerValue(power: Watts): string {
  return String(Math.round(power));
}

/**
 * A ride's stored average power, as a figure worth showing — or `undefined`
 * when it says nothing was measured (#1054).
 *
 * The store holds no `averagePower` for a ride with no power channel
 * (`recording/totals.ts` §`rideAveragePower`, `transfer/read-activity-file.ts`).
 * But a ride whose power readings were ALL 0 stores `0`, and so does one whose
 * mean rounds to under a watt: the mean of readings that exist, and every one
 * of them was nought. That ride and a trainer that sent 0 W for every reading
 * without measuring anything cannot be told apart from the stored figure, and
 * "0 W" drawn large reads as a measurement either way — #1041's invented zero,
 * for power. So a figure that shows as `0` is shown as no figure at all: no
 * reading on a card, the surface's own words for "no power" elsewhere.
 *
 * ⚠️ **This decides what is SHOWN, not what is stored.** The stored 0 stays as
 * it was written — it is what the readings averaged, it travels in an export
 * and a signed record as such, and a row already on a rider's device is read
 * correctly with no migration. A lap's average is not passed through this: a
 * lap ridden at 0 W inside a ride with power (a descent) is a real fact, and
 * the lap table states it small, in a column of other laps' figures.
 */
export function shownAveragePower(power: Watts | undefined): Watts | undefined {
  return power === undefined || formatPowerValue(power) === '0' ? undefined : power;
}

/**
 * What to say in place of an average power that `shownAveragePower` withheld.
 * An absent figure means no power channel at all; a stored figure that shows
 * as nought means a channel existed and read nought throughout (the Power
 * trace is still drawn for it), so claiming "No power meter" would contradict
 * the page and state something about hardware the store cannot know (#1054).
 */
export function noPowerText(stored: Watts | undefined): string {
  return stored === undefined ? 'No power meter' : 'Power read zero throughout';
}

/**
 * A ride's start, rendered **in the zone it was ridden in**.
 *
 * Not the viewer's zone. `ActivityRecord` stores `startedAtTimeZone` beside the
 * instant precisely so this is possible, and the reason is in that field's own
 * doc comment: a ride done at 7am in Lisbon is a 7am ride forever, and
 * re-rendering it as 8am because the rider has since flown to Paris is wrong in
 * a way they would notice and could not correct.
 *
 * An invalid zone — a hand-edited row, a zone this browser's ICU does not carry
 * — falls back to UTC rather than throwing. A library that refuses to list a
 * ride because of its time zone would be worse than one that lists it an hour
 * out, and the row is still identifiable by everything else on it.
 */
export function formatStartedAt(startedAt: UnixSeconds, timeZone: string): string {
  const at = new Date(startedAt * 1000);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(at);
  }
}

/**
 * The day a ride started, as a sentence names it — `14 November` — in the
 * zone it was ridden in, for {@link formatStartedAt}'s reason (#3680). No year:
 * a sentence that uses it is about the last few weeks. An invalid zone falls
 * back to UTC rather than throwing, as there.
 */
export function formatRideDay(startedAt: UnixSeconds, timeZone: string): string {
  const at = new Date(startedAt * 1000);
  try {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone }).format(at);
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(at);
  }
}

/**
 * A day as a sentence names it with its year — `3 December 2026` — in this
 * device's own zone: when something was done here, which is not a ride with a
 * zone of its own (#3689, a threshold's "set on").
 */
export function formatCalendarDay(at: UnixSeconds): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(at * 1000));
}

/**
 * A count and its noun, singular for exactly one — #4010: Analysis said
 * "None of the 1 rides". `pluralCount(1, 'ride')` is `1 ride`, `pluralCount(0,
 * 'ride')` is `0 rides`; a noun whose plural is not an added `s` names it.
 * Not `countText`: that name is `@onyourleft/operate-text`'s
 * (`views/operate-text-moved.test.ts`).
 */
export function pluralCount(count: number, one: string, many = `${one}s`): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
