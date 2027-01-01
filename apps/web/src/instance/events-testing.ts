// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Planned group rides for a test and for the pictures (#5132): an answer as
 * `apps/instance` gives it, and a port that gives a scripted one. Names made
 * up, courses the app's own circuits. Test support, never shipped.
 */

import courses from '../../event-courses.json' with { type: 'json' };
import { parseEventPage, type EventsPort, type UpcomingEventPage } from './events-port';

/** Wednesday 30 December 2026, 18:42, on the clock of whatever machine runs the test. */
export const EVENTS_NOW = new Date(2026, 11, 30, 18, 42).getTime() / 1000;

const FIGURES = courses.courses;

/** An event as the instance's page for it says it, on one of the shipped courses. */
export function answeredEvent(
  over: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const course = typeof over.course === 'string' ? over.course : 'circuit:kestrel';
  const figures = FIGURES.find((each) => each.course === course);
  return {
    eventId: 'a'.repeat(32),
    name: 'Evening Spin',
    kind: 'ride',
    state: 'planned',
    startsAt: EVENTS_NOW + 18 * 60,
    laps: null,
    minutes: 45,
    course,
    loop: figures?.loop ?? true,
    lengthMetres: figures?.lengthMetres ?? 4000,
    climbMetres: figures?.climbMetres ?? 40,
    seats: 20,
    drafting: true,
    opening: 'as-planned',
    routeSha256: figures?.routeSha256 ?? 'f'.repeat(64),
    grades: figures?.grades ?? [[0, 0]],
    ...over,
  };
}

/** {@link answeredEvent} through the client's own check, as a screen is given it. */
export function upcomingEvent(over: Readonly<Record<string, unknown>> = {}): UpcomingEventPage {
  const event = parseEventPage(answeredEvent(over));
  if (event === undefined) throw new Error('the scripted event is not one the client reads');
  return event;
}

/** Three rides on three evenings: what the approved picture shows. */
export const SCRIPTED_EVENTS: readonly UpcomingEventPage[] = [
  upcomingEvent(),
  upcomingEvent({
    eventId: 'b'.repeat(32),
    name: 'Long Slow Saturday',
    startsAt: new Date(2027, 0, 2, 9).getTime() / 1000,
    minutes: 90,
    course: 'circuit:fieldfare',
  }),
  upcomingEvent({
    eventId: 'c'.repeat(32),
    name: 'Sunday Social',
    startsAt: new Date(2027, 0, 3, 10).getTime() / 1000,
    minutes: 60,
    course: 'circuit:bellwether',
  }),
];

/** A port over `events`, at a time that stands still; any of its answers may be replaced. */
export function scriptedEvents(
  events: readonly UpcomingEventPage[] = SCRIPTED_EVENTS,
  over: Partial<EventsPort> = {},
  now: () => number = () => EVENTS_NOW,
): EventsPort {
  return {
    offered: () => true,
    shown: () => Promise.resolve(true),
    list: () => Promise.resolve({ kind: 'listed', now, mayTakePart: true, events }),
    event: (eventId) => {
      const event = events.find((each) => each.eventId === eventId);
      return Promise.resolve(
        event === undefined ? { kind: 'gone' } : { kind: 'event', now, mayTakePart: true, event },
      );
    },
    ...over,
  };
}
