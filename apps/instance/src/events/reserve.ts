// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What is kept back for upcoming group rides** (#5131, ADR 0128 D-1.8): a
 * running room and its seats, for each planned event, from
 * {@link KEPT_BACK_SECONDS} before its start until its planned length has
 * passed, so that filling the instance cannot take its place.
 *
 * What may be kept back at any one moment, over every event that overlaps, is
 * at most **half** of the instance's ceiling on rooms and half of the one on
 * seats. It is held twice: `operator/commands.ts` §`eventAdd` refuses an event
 * that would pass it, and `room/node/router.ts` keeps no more than that back
 * whatever the table says, because an operator may have lowered a ceiling
 * since.
 */

import { JOIN_OPENS_SECONDS } from './events.ts';

/** How long before its start an event's places are kept back (D-1.8): from when it can be joined. */
export const KEPT_BACK_SECONDS = JOIN_OPENS_SECONDS;

/**
 * How long after its start an event waits for a place to open in (D-1.8),
 * before it is over and says that it could not start.
 */
export const WAITS_FOR_ROOM_SECONDS = 15 * 60;

/** When an event keeps places back, and how many seats. Unix seconds. */
export interface KeptBack {
  readonly startsAt: number;
  readonly endsAt: number;
  readonly seats: number;
}

/** An instance's two ceilings a reserve is measured against. None is no ceiling. */
export interface ReserveCeilings {
  readonly rooms?: number | undefined;
  readonly seated?: number | undefined;
}

/** The most of a ceiling that may be kept back: half, rounded down. */
export const halfOf = (ceiling: number): number => Math.floor(ceiling / 2);

/**
 * Which ceiling `event` would take too much of beside `others`, or
 * `undefined` where it fits. What is kept back is most where some event's
 * time begins, so those moments inside `event`'s own time are all that is
 * looked at.
 */
export function passesHalfOf(
  event: KeptBack,
  others: readonly KeptBack[],
  ceilings: ReserveCeilings,
): 'rooms' | 'seats' | undefined {
  const from = (each: KeptBack): number => each.startsAt - KEPT_BACK_SECONDS;
  const all = [event, ...others];
  const moments = all.map(from).filter((at) => at >= from(event) && at < event.endsAt);
  for (const at of moments) {
    const keeping = all.filter((each) => from(each) <= at && at < each.endsAt);
    if (ceilings.rooms !== undefined && keeping.length > halfOf(ceilings.rooms)) return 'rooms';
    const seats = keeping.reduce((sum, each) => sum + each.seats, 0);
    if (ceilings.seated !== undefined && seats > halfOf(ceilings.seated)) return 'seats';
  }
  return undefined;
}
