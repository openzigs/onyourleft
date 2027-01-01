// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **When a planned ride is, in the rider's own words** — #5132, ADR 0128 D-4.
 *
 * An event is an instant. It is shown in this device's own time zone and in the
 * rider's own clock style, 24-hour or 12-hour. Which day it is, and how long
 * there is to wait, are worked out from the INSTANCE's time, which every answer
 * carries (D-4.4), so a device whose clock is wrong is not told a wrong day.
 *
 * Days are counted on the calendar and never as 24 hours: on the two nights a
 * year the clocks change a day is 23 or 25 hours long, and "tomorrow" is still
 * tomorrow.
 */

/** *Join* opens this long before the start: the instance's own rule (D-2, Q4), which it enforces. */
export const JOIN_OPENS_SECONDS = 30 * 60;

/** From this hour of the day a ride is *Tonight* and no longer *Today*. */
const EVENING_HOUR = 17;

const DAY_MS = 86_400_000;

/** The calendar day and hour an instant falls in, in `zone`: this device's own when absent. */
function calendar(instant: number, zone: string | undefined): { day: number; hour: number } {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
    timeZone: zone,
  }).formatToParts(instant * 1000)) {
    parts[type] = Number(value);
  }
  return {
    day: Date.UTC(parts.year ?? 0, (parts.month ?? 1) - 1, parts.day ?? 1) / DAY_MS,
    hour: parts.hour ?? 0,
  };
}

/** A day as the list heads it: *Tonight*, and the date beside it. */
export interface EventDay {
  /** *Today*, *Tonight*, *Tomorrow*, or the day's own name. */
  readonly day: string;
  /** *Wednesday 30 December* beside one of the first three, *2 January* beside a day's name. */
  readonly date: string;
}

/** Which day `startsAt` is, for a rider at `now`. Both are Unix seconds. */
export function eventDay(startsAt: number, now: number, zone?: string): EventDay {
  const start = calendar(startsAt, zone);
  const ahead = start.day - calendar(now, zone).day;
  const told = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat('en-GB', { ...options, timeZone: zone }).format(startsAt * 1000);
  const date = { day: 'numeric', month: 'long' } as const;
  if (ahead !== 0 && ahead !== 1) return { day: told({ weekday: 'long' }), date: told(date) };
  return {
    day: ahead === 1 ? 'Tomorrow' : start.hour >= EVENING_HOUR ? 'Tonight' : 'Today',
    date: told({ weekday: 'long', ...date }),
  };
}

/** The time of day, in the rider's own clock style, as a public room's start is told. */
export function eventTime(instant: number, zone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: zone,
  }).format(instant * 1000);
}

/** Whole minutes until the start, and never fewer than one before it. */
export function minutesUntil(startsAt: number, now: number): number {
  return Math.max(1, Math.ceil((startsAt - now) / 60));
}
