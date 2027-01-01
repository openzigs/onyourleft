// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Upcoming group rides, as a signed-in rider reads them (#5129, ADR 0128).
 *
 * Two reads — the list, and one event — and, since #5130, *Join*. An operator
 * adds and cancels events on the host (`operator/commands.ts` §`eventAdd`).
 *
 * - **Neither says who is coming, or how many, or who planned it** (D-3.1,
 *   D-1.1). There is nothing to leave out: the row names no athlete.
 * - **Neither read leaves a trace of who asked, or when** (D-2.6). The routes are
 *   `leavesNoTrace` (`route-kit.ts`), nothing here writes, and the limit on
 *   how often one account may ask is a count in memory that goes when its
 *   window ends.
 * - **The first *Join* makes the event's one room** (D-1.4), at most
 *   {@link JOIN_OPENS_SECONDS} before the start and until the planned length
 *   has passed, and the room starts by its own clock (`room/core/room.ts`).
 *   Who joined is held in memory alone (`admissions.ts`): no row says it.
 * - **Every answer says the instance's own time** (D-4.4), so a wrong clock on
 *   a device changes no countdown.
 */

import type { Caller, Outcome } from '../auth/identity.ts';
import type { RateLimit, RateLimiters } from '../auth/rate-limit.ts';
import { randomHex } from '../auth/crypto.ts';
import type { ListedEvent, SqlStore } from '../store/sql-store.ts';
import { PHYSICS_VERSION, type RidingPosition } from '@onyourleft/physics';
import type { EventAdmissions } from './admissions.ts';
import { everybodyIsAMember, type MayTakePart, type Participation } from './participation.ts';

/** The most events one list answers, soonest first. *The author's choice*: 8 weeks of one a day, and room. */
export const MAXIMUM_LISTED_EVENTS = 100;

/**
 * How often one account may ask, the list and single events together. *The
 * author's choice*: *Home* asks at most once every five minutes (D-2.6), and
 * the rest is a rider opening and closing pages.
 */
export const EVENT_READS_PER_ATHLETE: RateLimit = { limit: 60, windowMs: 10 * 60_000 };

/** How long before its start an event may be joined (D-1.4, Q4). */
export const JOIN_OPENS_SECONDS = 30 * 60;

/** How often one account may press *Join*: the private rooms' own figure (D-10). */
export const EVENT_JOINS_PER_ATHLETE: RateLimit = { limit: 10, windowMs: 15 * 60_000 };

/** Where every rider's hands are in an event's room. *The author's choice*: the app's own start. */
export const EVENT_RIDING_POSITION: RidingPosition = 'hoods';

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
  /**
   * Whether the instance has a place for its room (#5131, ADR 0128 D-1.8).
   * `waiting` from when it can be joined, while there is none; then, 15
   * minutes after its start, `could-not-start`, and it is over.
   */
  readonly opening: 'as-planned' | 'waiting' | 'could-not-start';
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

/** What a *Join* that is let in answers: the room to take a ticket for. */
export interface JoinedEvent {
  readonly now: number;
  /** `member`, or `guest` once one can be: only an operator's event is joined here, which takes no guests. */
  readonly mayTakePart: Participation;
  readonly roomId: string;
  readonly startsAt: number;
  readonly ridingPosition: RidingPosition;
  readonly drafting: boolean;
}

export interface Events {
  join(caller: Caller, eventId: string): Promise<Outcome<JoinedEvent>>;
  list(caller: Caller): Promise<Outcome<EventList>>;
  get(caller: Caller, eventId: string): Promise<Outcome<EventPage>>;
}

export interface EventsOptions {
  readonly store: Pick<
    SqlStore,
    'listEvents' | 'getEvent' | 'openEventRoom' | 'hasOpenEventRoom' | 'isRemovedFromEvent'
  >;
  /** An event's room was made or found: what is kept back is read again (#5131) before its rider comes. */
  readonly afterJoin?: () => Promise<void>;
  /** Who a *Join* let in: the one book the ticket route reads too (`auth/identity.ts` §`ticket`). */
  readonly admissions: EventAdmissions;
  /** Whether the rider has said they are 18 or over (D-2.3), through the identity's own account read. */
  readonly saidAdult: (caller: Caller) => Promise<boolean>;
  /** Whether an event's room that is not open could not be ridden now (#5131): `router.ts` §`noPlaceForEvent`. Absent is never. */
  readonly full?: () => boolean;
  /** Unix milliseconds. */
  readonly now: () => number;
  /** The set the limit is made in, so the instance's sweep empties it (#4469). */
  readonly limiters: RateLimiters;
  readonly mayTakePart?: MayTakePart;
  readonly reads?: RateLimit;
  readonly joins?: RateLimit;
}

const summary = (event: ListedEvent, opening: EventSummary['opening']): EventSummary => ({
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
  opening,
});

export function createEvents(options: EventsOptions): Events {
  const { store } = options;
  const mayTakePart = options.mayTakePart ?? everybodyIsAMember;
  const reads = options.limiters.make(options.reads ?? EVENT_READS_PER_ATHLETE);
  const joins = options.limiters.make(options.joins ?? EVENT_JOINS_PER_ATHLETE);
  const seconds = (): number => Math.floor(options.now() / 1000);
  const openingOf = async (event: ListedEvent, now: number): Promise<EventSummary['opening']> => {
    // The one way an event that is over is still in an answer.
    if (event.state === 'over') return 'could-not-start';
    if (event.state === 'cancelled' || event.startsAt > now + JOIN_OPENS_SECONDS) {
      return 'as-planned';
    }
    if (options.full?.() !== true) return 'as-planned';
    return (await store.hasOpenEventRoom(event.id)) ? 'as-planned' : 'waiting';
  };
  const answered = async (caller: Caller, now: number): Promise<Answered> => ({
    now,
    mayTakePart: await mayTakePart(caller),
  });
  return {
    async join(caller, eventId) {
      if (!joins.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      // D-16.1: about the caller alone, and before any event is looked at. An
      // operator's event takes no guests, so *guest* is a no here. D-16.4:
      // coming back to the same ride asks nothing new for a while.
      if (
        !options.admissions.holds(caller.athleteId, eventId) &&
        (await mayTakePart(caller)) !== 'member'
      ) {
        return { ok: false, code: 'cannot_take_part' };
      }
      if (!(await options.saidAdult(caller))) return { ok: false, code: 'adult_unconfirmed' };
      const now = seconds();
      const event = await store.getEvent(eventId, now);
      // #5131: a rider a moderator removed is told what no event tells them, as
      // for a room (`auth/identity.ts` §`ticket`). Their statement says why.
      if (event === undefined || (await store.isRemovedFromEvent(eventId, caller.athleteId))) {
        return { ok: false, code: 'not_found' };
      }
      if (
        event.state === 'cancelled' ||
        event.state === 'over' ||
        event.startsAt > now + JOIN_OPENS_SECONDS
      ) {
        return { ok: false, code: 'event_not_open' };
      }
      if (options.full?.() === true && !(await store.hasOpenEventRoom(eventId))) {
        return { ok: false, code: 'instance_full' };
      }
      const roomId = await store.openEventRoom({
        eventId,
        roomId: randomHex(16),
        physicsVersion: PHYSICS_VERSION,
        ridingPosition: EVENT_RIDING_POSITION,
        // 32 random bytes nobody is told, and the digest of no code.
        codeSha256: randomHex(32),
        at: now,
        startsBy: now + JOIN_OPENS_SECONDS,
      });
      // Cancelled between the two reads.
      if (roomId === undefined) return { ok: false, code: 'event_not_open' };
      await options.afterJoin?.();
      options.admissions.joined(caller.athleteId, eventId, roomId);
      return {
        ok: true,
        value: {
          now,
          mayTakePart: 'member',
          roomId,
          startsAt: event.startsAt,
          ridingPosition: EVENT_RIDING_POSITION,
          drafting: event.drafting,
        },
      };
    },
    async list(caller) {
      if (!reads.allow(caller.athleteId)) return { ok: false, code: 'rate_limited' };
      const now = seconds();
      const events = await store.listEvents(now, MAXIMUM_LISTED_EVENTS);
      const summaries: EventSummary[] = [];
      for (const event of events) summaries.push(summary(event, await openingOf(event, now)));
      return { ok: true, value: { ...(await answered(caller, now)), events: summaries } };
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
          event: {
            ...summary(event, await openingOf(event, now)),
            routeSha256: event.routeSha256,
            grades: event.grades,
          },
        },
      };
    },
  };
}
