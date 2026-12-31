// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Upcoming group rides, as a signed-in rider reads them (#5129, ADR 0128).
 *
 * Two reads and nothing else: the list, and one event. An operator adds and
 * cancels events on the host (`operator/commands.ts` §`eventAdd`).
 *
 * - **Neither says who is coming, or how many, or who planned it** (D-3.1,
 *   D-1.1). There is nothing to leave out: the row names no athlete.
 * - **Neither leaves a trace of who asked, or when** (D-2.6). The routes are
 *   `leavesNoTrace` (`route-kit.ts`), nothing here writes, and the limit on
 *   how often one account may ask is a count in memory that goes when its
 *   window ends.
 * - **Every answer says the instance's own time** (D-4.4), so a wrong clock on
 *   a device changes no countdown.
 */

import type { Caller, Outcome } from '../auth/identity.ts';
import type { RateLimit, RateLimiters } from '../auth/rate-limit.ts';
import type { ListedEvent, SqlStore } from '../store/sql-store.ts';
import { everybodyIsAMember, type MayTakePart, type Participation } from './participation.ts';

/** The most events one list answers, soonest first. *The author's choice*: 8 weeks of one a day, and room. */
export const MAXIMUM_LISTED_EVENTS = 100;

/**
 * How often one account may ask, the list and single events together. *The
 * author's choice*: *Home* asks at most once every five minutes (D-2.6), and
 * the rest is a rider opening and closing pages.
 */
export const EVENT_READS_PER_ATHLETE: RateLimit = { limit: 60, windowMs: 10 * 60_000 };

/** One event as the list answers it. Times are Unix seconds, UTC. */
export interface EventSummary {
  readonly eventId: string;
  readonly name: string;
  readonly kind: 'ride' | 'race';
  readonly state: ListedEvent['state'];
  readonly startsAt: number;
  readonly laps: number | null;
  readonly minutes: number | null;
  readonly course: string;
  readonly loop: boolean;
  readonly lengthMetres: number;
  readonly climbMetres: number;
  readonly seats: number;
  readonly drafting: boolean;
}

/** What every answer carries beside its events. */
interface Answered {
  /** The instance's own time, Unix seconds (D-4.4). */
  readonly now: number;
  /** Whether this rider may take part (D-16.1). */
  readonly mayTakePart: Participation;
}

export interface EventList extends Answered {
  readonly events: readonly EventSummary[];
}

export interface EventPage extends Answered {
  readonly event: EventSummary & {
    /** What the app compares with its own copy of the course before it rides it (D-1.3). */
    readonly routeSha256: string;
    readonly grades: readonly (readonly [number, number])[];
  };
}

export interface Events {
  list(caller: Caller): Promise<Outcome<EventList>>;
  get(caller: Caller, eventId: string): Promise<Outcome<EventPage>>;
}

export interface EventsOptions {
  readonly store: Pick<SqlStore, 'listEvents' | 'getEvent'>;
  /** Unix milliseconds. */
  readonly now: () => number;
  /** The set the limit is made in, so the instance's sweep empties it (#4469). */
  readonly limiters: RateLimiters;
  readonly mayTakePart?: MayTakePart;
  readonly reads?: RateLimit;
}

const summary = (event: ListedEvent): EventSummary => ({
  eventId: event.id,
  name: event.name,
  kind: event.kind,
  state: event.state,
  startsAt: event.startsAt,
  laps: event.laps,
  minutes: event.minutes,
  course: event.course,
  loop: event.loop,
  lengthMetres: event.lengthMetres,
  climbMetres: event.climbMetres,
  seats: event.seats,
  drafting: event.drafting,
});

export function createEvents(options: EventsOptions): Events {
  const { store } = options;
  const mayTakePart = options.mayTakePart ?? everybodyIsAMember;
  const reads = options.limiters.make(options.reads ?? EVENT_READS_PER_ATHLETE);
  const seconds = (): number => Math.floor(options.now() / 1000);
  const answered = async (caller: Caller, now: number): Promise<Answered> => ({
    now,
    mayTakePart: await mayTakePart(caller),
  });
  return {
    async list(caller) {
      if (!reads.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      const now = seconds();
      const events = await store.listEvents(now, MAXIMUM_LISTED_EVENTS);
      return { ok: true, value: { ...(await answered(caller, now)), events: events.map(summary) } };
    },
    async get(caller, eventId) {
      if (!reads.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      const now = seconds();
      // An id nobody made, one that is over and one long cancelled are one answer.
      const event = await store.getEvent(eventId, now);
      if (event === undefined) return { ok: false, code: 'not_found' };
      return {
        ok: true,
        value: {
          ...(await answered(caller, now)),
          event: { ...summary(event), routeSha256: event.routeSha256, grades: event.grades },
        },
      };
    },
  };
}
