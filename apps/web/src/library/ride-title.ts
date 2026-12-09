// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a ride is called on screen — #4009.
 *
 * A ride no workout named is saved as `Ride 2026-12-08` (`recording/finish.ts`
 * §`rideName`): the local day in ISO order, which is the right key for the
 * store and the fitness chart and reads like a developer's label beside
 * "Started 8 Dec 2026". So every screen that names a ride shows that stored
 * name as **"Indoor ride · 8 Dec"** instead — what kind of ride, and the day —
 * and any other name (a workout's, or one an imported file carried) as it is.
 *
 * ⚠️ **Display only.** The stored name is unchanged, so an export, a sync and
 * the instance keep the name they always had, and a ride saved before this
 * is shown the same way as one saved after it.
 *
 * The day is read out of the name itself rather than from `startedAt`: the
 * name already IS the local day the ride was counted against, in the zone it
 * was ridden in, so the two cannot disagree. The year is said only when it is
 * not this year's, so two rides a year apart are never one title.
 */

/** The name `rideName` gives a ride no workout named: `Ride YYYY-MM-DD`. */
const DEFAULT_RIDE_NAME = /^Ride (\d{4})-(\d{2})-(\d{2})$/;

/** Short month names, fixed rather than `Intl`'s, whose `en-GB` September varies by ICU. */
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Whether {@link rideTitle} says what kind of ride it is — so the History card
 * does not say "indoor" a second time after "Indoor ride · 8 Dec".
 */
export function titleSaysKind(ride: TitledRide): boolean {
  return rideTitle(ride) !== ride.name;
}

/** What {@link rideTitle} reads of a ride: its stored name, and whether it has a track. */
export interface TitledRide {
  readonly name: string;
  readonly hasPosition: boolean;
}

/**
 * The ride's title as every screen shows it.
 *
 * @param thisYear the year a title leaves out — the device's, unless a test
 *   fixes it.
 */
export function rideTitle(ride: TitledRide, thisYear = new Date().getFullYear()): string {
  const parts = DEFAULT_RIDE_NAME.exec(ride.name);
  if (parts === null) {
    return ride.name;
  }
  const year = Number(parts[1]);
  const monthName = MONTHS[Number(parts[2]) - 1];
  const day = Number(parts[3]);
  if (monthName === undefined || day < 1 || day > 31) {
    return ride.name;
  }
  const kind = ride.hasPosition ? 'Outdoor ride' : 'Indoor ride';
  const date = `${String(day)} ${monthName}`;
  return year === thisYear ? `${kind} · ${date}` : `${kind} · ${date} ${String(year)}`;
}
