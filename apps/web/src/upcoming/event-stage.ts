// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where a planned ride has got to**, from what the instance said of it and
 * the instance's own time (#5132, ADR 0128 D-4.4), and the words for it.
 *
 * ⚠️ What a screen says, and never a permission: the instance alone decides
 * whether a *Join* is let in, by its own clock.
 *
 * The sentences are ADR 0128 D-13's, approved on 2026-12-30. The ones it has
 * no words for are marked, and wait for the maintainer's approval.
 */

import type { UpcomingEvent } from '../instance/events-port';
import { eventTime, JOIN_OPENS_SECONDS, minutesUntil } from './event-time';

export type EventStage =
  /** Planned, and *Join* is not open yet. */
  | 'not-open'
  | 'open'
  /** On the road: a ride takes riders until its planned end. */
  | 'started'
  /** Due, and the server has no place for its room yet. */
  | 'waiting-for-room'
  /** Past its end, and it never had one. */
  | 'no-room'
  | 'cancelled'
  | 'ended';

/** Which stage `event` is at, at `now`, the instance's time in Unix seconds. */
export function eventStage(event: UpcomingEvent, now: number): EventStage {
  if (event.state === 'cancelled') return 'cancelled';
  if (event.opening === 'could-not-start') return 'no-room';
  if (event.state === 'over') return 'ended';
  if ('minutes' in event.length && now >= event.startsAt + event.length.minutes * 60) {
    return 'ended';
  }
  if (event.opening === 'waiting') return 'waiting-for-room';
  if (now >= event.startsAt) return 'started';
  return now >= event.startsAt - JOIN_OPENS_SECONDS ? 'open' : 'not-open';
}

export const UPCOMING_TEXT = {
  kind: 'Group ride',
  see: 'See ride',
  joinOpensBefore: 'Join opens 30 minutes before.',
  loading: 'Getting the list from your server…',
  nothing: 'Nothing is planned yet',
  nothingMore: 'New rides appear here when they are added on your server.',
  unreachable: 'Your server could not be reached',
  unreachableList: 'So this list cannot be shown. You can still ride everything on this device.',
  again: 'Try again',
  rideARoute: 'Ride a route',
  others: 'See other rides',
  back: 'Upcoming',
  how: 'How it works',
  howItWorks:
    'Join up to 30 minutes early and warm up on the start line. The ride starts by itself. ' +
    'Everybody rides at their own speed.',
  unnamed: 'On the road, other riders see you as “A rider”.',
  cancelled: 'This ride will not start.',
  cancelledInList: 'This has been cancelled.',
  ended: 'This ride has ended.',
  waitingForRoom: 'Waiting for room on the server. This will start as soon as it can.',
  noRoom: 'There was no room on the server, so this did not start.',
  cannotJoin: 'You cannot join this ride.',
  /** ⚠️ The next four wait for approval (#5132): D-13 has no words for them. */
  started: 'It has started. You can still join.',
  loadingEvent: 'Getting this ride from your server…',
  unreachableEvent: 'So this ride cannot be shown. You can still ride everything on this device.',
  tooOften: 'Your server has been asked too often. Try again in a few minutes.',
} as const;

/** The line of a stage that a rider reads by itself: on the list, and over the event's own button. */
export function stageLine(event: UpcomingEvent, now: number, where: 'list' | 'page'): string {
  const stage = eventStage(event, now);
  switch (stage) {
    case 'not-open':
      return where === 'list'
        ? UPCOMING_TEXT.joinOpensBefore
        : `Join opens ${eventTime(event.startsAt - JOIN_OPENS_SECONDS)}`;
    case 'open':
      return `Starts in ${String(minutesUntil(event.startsAt, now))} min`;
    case 'started':
      return UPCOMING_TEXT.started;
    case 'waiting-for-room':
      return UPCOMING_TEXT.waitingForRoom;
    case 'no-room':
      return UPCOMING_TEXT.noRoom;
    case 'cancelled':
      return where === 'list' ? UPCOMING_TEXT.cancelledInList : UPCOMING_TEXT.cancelled;
    case 'ended':
      return UPCOMING_TEXT.ended;
  }
}

/** An event's length as it is told: *45 min* or *5 laps*. */
export function eventLength(event: UpcomingEvent): string {
  if ('minutes' in event.length) return `${String(event.length.minutes)} min`;
  const { laps } = event.length;
  return `${String(laps)} ${laps === 1 ? 'lap' : 'laps'}`;
}
