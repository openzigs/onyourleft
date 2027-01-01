// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The upcoming group rides on this device's instance** (#5132, ADR 0128):
 * what the Upcoming screens may ask, and the one production implementation.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` watches every method of
 * {@link EventsPort}, and `late-ports.ts` is the only production code that
 * names {@link createEventsPort}.
 *
 * ## Nothing for a rider with no instance (D-2.5)
 *
 * {@link EventsPort.offered} reads this device's storage and sends nothing.
 * Every other method asks it first, so a device that is signed in to nothing,
 * or that cannot seal, makes no request at all: not even for the keys.
 *
 * ## What leaves, and what stays
 *
 * Out: sealed `GET`s that say nothing but the session and one event's id, and
 * are marked on the instance as leaving no trace of when (D-2.6). Through
 * `instance-transport.ts`, the one module of this client that sends instance
 * traffic (ADR 0036 D-3 (a)). Back: a timetable, which is kept in memory by
 * the screen that shows it and **nowhere on the device** (D-3.7).
 *
 * ## Untrusted on arrival
 *
 * An instance may answer anything. An event with any field that is not what
 * it should be is left out, whole ({@link parseEvent}); a name is held to the
 * display-name rule; and nothing here is ridden. The road is this app's own
 * (`rooms/event-course.ts`), and no figure from an answer is on the path to a
 * trainer.
 *
 * ## The instance's clock, and never the device's (D-4.4)
 *
 * Every answer says the time on the instance. {@link EventsAnswer.now} carries
 * it on by a clock that only runs forward, so a device whose own clock is
 * wrong, or is put right meanwhile, changes no countdown.
 */

import { checkDisplayName } from '@onyourleft/domain';
import { isBuiltInCourseId } from '@onyourleft/protocol';

import { isAccountUnconfirmed } from './account-unconfirmed';
import { sealedRouteGate } from './instance-pin';
import {
  heldInstanceSession,
  heldSealedSession,
  isSealedRequired,
  type SealingDependencies,
} from './instance-port';
import type { InstanceAnswer } from './instance-transport';
import { readInstanceAccount } from './sign-in';

/** The most events an answer may hold: the instance's own limit (`events/events.ts`). */
export const MAXIMUM_EVENTS = 100;

/**
 * How long the answer to "are there any here" stands before the navigation asks
 * again: D-2.6's five minutes, and what the list is read again after.
 */
export const EVENTS_STAND_MS = 5 * 60_000;

/** One planned group ride, as the list tells of it. Every field was checked. */
export interface UpcomingEvent {
  readonly eventId: string;
  /** Held to the display-name rule: no control, bidirectional or invisible character, and short. */
  readonly name: string;
  readonly state: 'planned' | 'moved' | 'cancelled' | 'over';
  /** Unix seconds. */
  readonly startsAt: number;
  /** Its length, in laps or in minutes: always one of the two, and never both. */
  readonly length: { readonly laps: number } | { readonly minutes: number };
  /** A built-in course's id: one this app may not hold. */
  readonly course: string;
  readonly loop: boolean;
  /** One lap's length, or the whole course's where it is no loop. */
  readonly lengthMetres: number;
  readonly climbMetres: number;
  /** `waiting`: the server has no place for its room yet. `could-not-start`: it never had. */
  readonly opening: 'as-planned' | 'waiting' | 'could-not-start';
}

/** And as its own page is told of it. */
export interface UpcomingEventPage extends UpcomingEvent {
  /**
   * The course as the instance has it: compared with this app's own copy by
   * `rooms/event-course.ts` §`eventCourseRoad`, and believed nowhere.
   */
  readonly answeredCourse: {
    readonly course: string;
    readonly loop: boolean;
    readonly lengthMetres: number;
    readonly routeSha256: string;
    readonly grades: readonly unknown[];
  };
}

/** Why an answer will not come, however often it is asked. */
export type EventsRefusal =
  'not-signed-in' | 'cannot-seal' | 'account-unconfirmed' | 'rate-limited' | 'refused';

interface Told {
  /** The instance's own time now, in Unix seconds, carried on by a clock that only runs forward. */
  readonly now: () => number;
  /** Whether this rider may take part, in the instance's word. */
  readonly mayTakePart: boolean;
}

export type EventsAnswer =
  | ({ readonly kind: 'listed'; readonly events: readonly UpcomingEvent[] } & Told)
  /** The instance plans no rides: its operator has not turned them on, or it is older than them. */
  | { readonly kind: 'not-offered' }
  | { readonly kind: 'refused'; readonly reason: EventsRefusal }
  | { readonly kind: 'unreachable' };

export type EventAnswer =
  | ({ readonly kind: 'event'; readonly event: UpcomingEventPage } & Told)
  /** No such event now: over, long cancelled, or never one. The instance tells them apart to nobody. */
  | { readonly kind: 'gone' }
  | { readonly kind: 'refused'; readonly reason: EventsRefusal }
  | { readonly kind: 'unreachable' };

/** What the Upcoming screens may ask of the instance. */
export interface EventsPort {
  /** Whether there is an instance to ask at all, from this device's storage, sending nothing. */
  offered(): boolean;
  /**
   * Whether the navigation shows *Upcoming*: asked of the instance at most
   * once in {@link EVENTS_STAND_MS}. An instance that could not be reached is
   * a yes, so that the page can say so; one that plans no rides is a no.
   */
  shown(): Promise<boolean>;
  /** The upcoming rides, soonest first. */
  list(): Promise<EventsAnswer>;
  /** One of them, with its course's figures. */
  event(eventId: string): Promise<EventAnswer>;
}

export interface EventsPortDependencies extends SealingDependencies {
  /** Milliseconds on a clock that only runs forward: `performance.now` when absent. */
  readonly monotonic?: (() => number) | undefined;
}

const EVENT_ID = /^[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** 1 January 2100: later is no instant this app will meet. */
const MAXIMUM_INSTANT = 4_102_444_800;

const wholeWithin = (value: unknown, least: number, most: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;

const numberWithin = (value: unknown, least: number, most: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= least && value <= most;

function isOneOf<T extends string>(value: unknown, of: readonly T[]): value is T {
  return of.some((each) => each === value);
}

const STATES = ['planned', 'moved', 'cancelled', 'over'] as const;
const OPENINGS = ['as-planned', 'waiting', 'could-not-start'] as const;

/** An event's length, or `undefined` for one with none, with both, or out of the instance's own bounds. */
function parseLength(laps: unknown, minutes: unknown): UpcomingEvent['length'] | undefined {
  if (wholeWithin(laps, 1, 100) && minutes === null) return { laps };
  if (wholeWithin(minutes, 1, 720) && laps === null) return { minutes };
  return undefined;
}

/**
 * One event of an answer, or `undefined` for anything else. ⚠️ A race is left
 * out: this version of the app cannot ride one, and must not draw it as a
 * group ride.
 */
export function parseEvent(value: unknown): UpcomingEvent | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const told = value as Readonly<Record<string, unknown>>;
  if (typeof told.eventId !== 'string' || !EVENT_ID.test(told.eventId)) return undefined;
  if (told.kind !== 'ride' || typeof told.name !== 'string') return undefined;
  const name = checkDisplayName(told.name);
  const length = parseLength(told.laps, told.minutes);
  if (!name.ok || length === undefined) return undefined;
  if (!isOneOf(told.state, STATES) || !isOneOf(told.opening, OPENINGS)) return undefined;
  if (!wholeWithin(told.startsAt, 1, MAXIMUM_INSTANT)) return undefined;
  const { course } = told;
  if (!isBuiltInCourseId(course)) return undefined;
  if (typeof told.loop !== 'boolean') return undefined;
  if (!numberWithin(told.lengthMetres, 1, 1_000_000)) return undefined;
  if (!numberWithin(told.climbMetres, 0, 100_000)) return undefined;
  return {
    eventId: told.eventId,
    name: name.name,
    state: told.state,
    startsAt: told.startsAt,
    length,
    course,
    loop: told.loop,
    lengthMetres: told.lengthMetres,
    climbMetres: told.climbMetres,
    opening: told.opening,
  };
}

/** One event's page, or `undefined` for anything else. */
export function parseEventPage(value: unknown): UpcomingEventPage | undefined {
  const event = parseEvent(value);
  if (event === undefined) return undefined;
  const { routeSha256, grades } = value as { routeSha256?: unknown; grades?: unknown };
  if (typeof routeSha256 !== 'string' || !SHA256.test(routeSha256)) return undefined;
  if (!Array.isArray(grades)) return undefined;
  const { course, loop, lengthMetres } = event;
  return { ...event, answeredCourse: { course, loop, lengthMetres, routeSha256, grades } };
}

/** What a status that is no answer says, or `undefined` for "could not be reached". */
function refusalOf(answer: InstanceAnswer): EventsRefusal | undefined {
  if (isSealedRequired(answer)) return 'cannot-seal';
  if (isAccountUnconfirmed(answer)) return 'account-unconfirmed';
  if (answer.status === 401) return 'not-signed-in';
  if (answer.status === 429) return 'rate-limited';
  return answer.status >= 400 && answer.status < 500 ? 'refused' : undefined;
}

const UNREACHABLE = { kind: 'unreachable' } as const;
type Unanswered = typeof UNREACHABLE | { readonly kind: 'refused'; readonly reason: EventsRefusal };

/** The production {@link EventsPort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createEventsPort(dependencies: EventsPortDependencies): EventsPort {
  const session = heldSealedSession(dependencies);
  const monotonic = dependencies.monotonic ?? (() => performance.now());
  /** The navigation's last answer, and whose it was: in memory, and gone with the page. */
  let known: { readonly of: string; readonly shown: boolean; readonly atMs: number } | undefined;

  const offered = (): boolean => {
    const account = readInstanceAccount(dependencies.storage);
    if (account === undefined || heldInstanceSession(dependencies.storage) === undefined) {
      return false;
    }
    return sealedRouteGate(account, dependencies.loadedFrom).kind === 'open';
  };

  /** Whose answer it would be: a rider who signs in elsewhere is not told of the last instance. */
  const asked = (): string => heldInstanceSession(dependencies.storage)?.token ?? '';

  /** One sealed read: what came, or why nothing did. ⚠️ Nothing is sent unless {@link offered}. */
  async function read(path: string): Promise<InstanceAnswer | Unanswered> {
    if (!offered()) {
      const signedOut = heldInstanceSession(dependencies.storage) === undefined;
      return { kind: 'refused', reason: signedOut ? 'not-signed-in' : 'cannot-seal' };
    }
    try {
      const held = await session();
      if (held.kind === 'closed') {
        if (held.why === 'unreachable') return UNREACHABLE;
        return {
          kind: 'refused',
          reason: held.why === 'signed-out' ? 'not-signed-in' : 'cannot-seal',
        };
      }
      const answer = await held.sealed.call('GET', path, { token: held.token });
      if (answer.status === 200 || answer.status === 404) return answer;
      const reason = refusalOf(answer);
      return reason === undefined ? UNREACHABLE : { kind: 'refused', reason };
    } catch {
      return UNREACHABLE;
    }
  }

  /** What every answer says beside its events, or `undefined` where it is no answer. */
  function toldIn(body: unknown): Told | undefined {
    const { now, mayTakePart } = (body ?? {}) as { now?: unknown; mayTakePart?: unknown };
    if (!wholeWithin(now, 1, MAXIMUM_INSTANT)) return undefined;
    const atMs = monotonic();
    return {
      now: () => now + Math.max(0, monotonic() - atMs) / 1000,
      mayTakePart: mayTakePart === 'member',
    };
  }

  async function list(): Promise<EventsAnswer> {
    const of = asked();
    const remember = (shown: boolean): void => {
      known = { of, shown, atMs: monotonic() };
    };
    const answer = await read('/v1/events');
    if ('kind' in answer) return answer;
    if (answer.status === 404) {
      remember(false);
      return { kind: 'not-offered' };
    }
    const told = toldIn(answer.body);
    const events = (answer.body as { events?: unknown } | null)?.events;
    if (told === undefined || !Array.isArray(events)) return UNREACHABLE;
    remember(true);
    return {
      kind: 'listed',
      ...told,
      events: events
        .slice(0, MAXIMUM_EVENTS)
        .map(parseEvent)
        .filter((event) => event !== undefined)
        .sort((a, b) => a.startsAt - b.startsAt),
    };
  }

  return {
    offered,
    list,
    shown: async () => {
      if (!offered()) return false;
      if (known?.of === asked() && monotonic() - known.atMs < EVENTS_STAND_MS) return known.shown;
      const answer = await list();
      return answer.kind === 'listed' || answer.kind === 'unreachable';
    },
    event: async (eventId) => {
      // An address somebody typed: asked of nobody, and told as the instance tells it.
      if (!EVENT_ID.test(eventId)) return { kind: 'gone' };
      const answer = await read(`/v1/events/${eventId}`);
      if ('kind' in answer) return answer;
      if (answer.status === 404) return { kind: 'gone' };
      const told = toldIn(answer.body);
      const event = parseEventPage((answer.body as { event?: unknown } | null)?.event);
      return told === undefined || event === undefined || event.eventId !== eventId
        ? UNREACHABLE
        : { kind: 'event', ...told, event };
    },
  };
}
