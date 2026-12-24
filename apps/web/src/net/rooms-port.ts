// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the game may ask about a rider's rooms** — #784's private group ride
 * and #785's private race: make one on your own route, join one by its code,
 * start a race, and read a race's result — and #788's public rooms: make one
 * listed, read the listing, and join one from it.
 *
 * A `*-port.ts` on purpose, as `room-port.ts` is: `check:wiring` watches every
 * method here, and `late-ports.ts` is the only production code that names
 * {@link createRoomsPort}.
 *
 * ## Through the one instance module — ADR 0036 D-3 (a)
 *
 * Every request goes through `instance/instance-transport.ts`'s one `fetch`,
 * with the session `instance/instance-port.ts` keeps — SEALED since #1210
 * (ADR 0047 D-7 phase 2), or in plaintext from a device with no card, which
 * an instance holding keys refuses (`cannot-seal`). A rider with no instance
 * has no session, and every method answers `not-signed-in` without sending a
 * byte.
 *
 * ## What leaves the device, and what does not
 *
 * - **Making a room** sends the ROUTE the rider chose — its GPX, with no name
 *   and no times — and the course the room re-simulates it on (a length and
 *   grade steps), plus the kind of room and the riding position. A route
 *   anywhere inside one of the rider's privacy zones is refused
 *   (`rooms/share.ts`) BEFORE any request is made: `rooms-port.test.ts`
 *   counts the requests.
 * - **Making a room on a BUILT-IN course** (#4590, ADR 0115) sends the
 *   course's id, the SHA-256 this device computed for the road it rides, and
 *   the same length and grade steps — and NO route: every rider's app holds
 *   the course already. Joining one fetches no route either: the instance
 *   answers the id, and the course is read from this device's own bundle
 *   and ridden only if its digest is the room's.
 * - **Making a PUBLIC room** (#788) sends the same, and the start the rider
 *   chose; the route goes through the same privacy-zone refusal first.
 * - **Joining** sends the code the rider typed, in a POST body — never in a
 *   path — and the code is kept nowhere on this device but the screen that
 *   shows it (`rooms/RoomPanel.tsx`), and never written to the console.
 * - **The listing** sends nothing but the session; joining from it sends the
 *   room's id. The listing answers each room's length and climb, never its
 *   route: the route is fetched, as for a code, only once the rider joined.
 * - **Starting** and **a result** send nothing but the room's id.
 * - **Blocking a rider from a result** (#1516) sends the room's id and the
 *   ROW the result names them on — never a name, and never an athlete id,
 *   which this device does not hold.
 * - **Never** the rider's weight here: that goes once, with a room's ticket
 *   (`room-port.ts`), and only when the rider has declared one.
 */

import type { RouteProfile, SigningKey } from '@onyourleft/domain';
import { isBuiltInCourseId } from '@onyourleft/protocol';
import type { PrivacyZoneRecord } from '@onyourleft/store';

import {
  heldAccountSession,
  heldInstanceSession,
  isSealedRequired,
  type HeldAccountSession,
  type InstanceStorage,
} from '../instance/instance-port';
import { isAccountUnconfirmed } from '../instance/account-unconfirmed';
import type { LoadedFrom } from '../instance/instance-pin';
import { LAP_RACE_MOST_LAPS } from '../game/lap-race/choice';
import {
  isRoomId,
  roomPath,
  MAXIMUM_ROOM_ROUTE_ANSWER_BYTES,
  type InstanceSend,
} from '../instance/instance-transport';
import {
  builtInRoomRoute,
  roomRouteFrom,
  routeDigest,
  sharedRoomRoute,
  type RoomCourse,
  type RoomRouteRefusal,
  type RoomRouteSource,
} from '../rooms/share';
import { instancePageUrl, NOTICE_PAGE_PATH } from '../views/InstancePages';

/** Where a rider's hands are, fixed by the room for everybody in it (ADR 0028 D-1). */
export type RoomRidingPosition = 'upright' | 'hoods' | 'drops';

/** A room this device is in: made here, or joined by its code. */
export interface EnteredRoom {
  readonly roomId: string;
  readonly kind: 'group' | 'race';
  readonly ridingPosition: RoomRidingPosition;
  /**
   * Whether the room drafts its riders — #787, the owner's ruling of
   * 2026-09-30: its maker's choice, fixed for the room, and said to every
   * rider before the start.
   */
  readonly drafting: boolean;
  /**
   * The room's draft strength, in whole percent — #4591, the owner's ruling
   * of 2026-12-20: a race's maker's choice, fixed for the room, and said to
   * every rider before the start. In a group ride each rider moves their own
   * while riding. Absent where the instance does not say one (a build before
   * #4591), which is full strength — and for a group ride made on this device
   * ({@link madeHere}), where no instance of any age is asked or says one.
   */
  readonly draftStrengthPercent?: number | undefined;
  /**
   * #4716: this device MADE the room, with {@link RoomsPort.create}, rather
   * than joined it. Not {@link madeIt}, which a join answers too for a maker
   * who comes back by the code or from the listing: that room was joined, and
   * carries what the instance's join answer said. A room made here carries
   * only what this device asked for, so an absent
   * {@link draftStrengthPercent} on it is not the instance's word
   * (`rooms/RoomPanel.tsx` §`takesOwnDraftStrength`).
   */
  readonly madeHere?: boolean | undefined;
  /** The code, for the rider who made the room to share. Absent for one who joined, and for a public room. */
  readonly code?: string | undefined;
  /**
   * Whether this rider made the room — on this device, or as the instance
   * answers a join (#948, #929's N1): a maker who joins their own room by its
   * code after a reload, or from another device, is still the one offered
   * *Start the race*. An instance that does not say is read as "not".
   */
  readonly madeIt: boolean;
  /**
   * #788: a PUBLIC room — listed on the instance for eligible riders, with no
   * code — and its start. Absent for a room shared by its code.
   */
  readonly listed?: { readonly startsAt: number } | undefined;
  /**
   * #1912: a LAP RACE — its laps of the room's loop and whether items are on,
   * as its maker chose them and the instance told a joiner. Absent for any
   * other room.
   */
  readonly lapRace?: RoomLapRaceSettings | undefined;
  /** The road everybody in the room rides — read back from the room's own route. */
  readonly profile: RouteProfile;
  /**
   * The SHA-256 of that route's bytes — what the room's `welcome.routeRef`
   * must name when this device joins it (`net/room-session.ts`).
   */
  readonly routeSha256: string;
  /**
   * #4590, ADR 0115: the id of the built-in course the room names, when it is
   * on one — {@link profile} was then read from this device's own bundle, and
   * a ride on it owes the map data's credit in every world (D-5). Absent for
   * a room on a rider's own route.
   */
  readonly builtInCourse?: string | undefined;
}

/** A lap race's settings, as a room is made with them and a joiner is told them (#1912). */
export interface RoomLapRaceSettings {
  /** Laps of the room's loop: 1 to `apps/instance` §`MAXIMUM_ROOM_LAPS`. */
  readonly laps: number;
  readonly items: boolean;
}

/** Why a request about a room will not be answered as asked, however often it is asked. */
export type RoomsRefusal =
  | 'not-signed-in'
  | 'no-such-room'
  | 'rate-limited'
  | 'not-the-rooms-route'
  | 'instance-refused'
  /**
   * #788: the account may not make, see or join a public room yet — not
   * confirmed 18 or over, or another of #775's requirements. The instance's
   * account page says which.
   */
  | 'not-eligible'
  /** #788: this instance offers no public rooms: its operator has not turned them on. */
  | 'no-public-rooms'
  /**
   * #3749: the instance runs as many rooms as its operator set (503
   * `instance_full`). Nothing is asked again until the rider asks.
   */
  | 'instance-full'
  /**
   * #4318: the rider has made as many rooms in the last day as the instance's
   * operator allows each rider (409 `room_limit_reached`). No room was made.
   */
  | 'room-limit'
  /**
   * #4591: the instance is older than draft strengths, and refused the field
   * that names a race's (400, naming `draftStrengthPercent`). No room was made.
   */
  | 'instance-without-draft-strength'
  /**
   * #3983: the hosted sign-up holds making, joining and starting a room
   * (403 `account_unconfirmed`) until the rider's address is confirmed.
   */
  | 'account-unconfirmed'
  /**
   * #1210: the room routes are sealed-only (ADR 0047 D-7 phase 2) and this
   * device cannot seal to its instance now — no card, a copy a website
   * served, or keys refused. Nothing was sent about the room.
   */
  | 'cannot-seal'
  /**
   * #4590, ADR 0115 D-5: the room names a built-in course this app's bundle
   * does not hold — an older app than the room's maker's, or an id that is
   * not one. Nothing is ridden.
   */
  | 'course-not-in-this-app'
  /**
   * #4590, ADR 0115 D-5: this app holds the course the room names, but not
   * the version the room was made on: its digest is not the room's. Riding it
   * would be riding a road the room does not simulate, so nothing is ridden.
   */
  | 'course-differs'
  /**
   * #4590, ADR 0115 D-5: the instance is older than built-in courses in
   * rooms, and refused the field that names one. No room was made.
   */
  | 'instance-without-built-in-courses';

export type CreateRoomAnswer =
  | { readonly kind: 'created'; readonly room: EnteredRoom }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal | RoomRouteRefusal }
  | { readonly kind: 'unreachable' };

export type JoinRoomAnswer =
  | { readonly kind: 'joined'; readonly room: EnteredRoom }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal }
  | { readonly kind: 'unreachable' };

export type StartRaceAnswer =
  | { readonly kind: 'started' }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal }
  | { readonly kind: 'unreachable' };

/**
 * A public room as the listing tells of it (#788): never its route, and in
 * the instance's one order — the start its maker gave, then when it was made.
 */
export interface ListedRoom {
  readonly roomId: string;
  readonly kind: 'group' | 'race';
  readonly ridingPosition: RoomRidingPosition;
  readonly drafting: boolean;
  /** @see EnteredRoom.draftStrengthPercent */
  readonly draftStrengthPercent?: number | undefined;
  readonly loop: boolean;
  /** Unix seconds. */
  readonly startsAt: number;
  readonly lengthMetres: number;
  readonly climbMetres: number;
}

export type PublicRoomsAnswer =
  | { readonly kind: 'listed'; readonly rooms: readonly ListedRoom[] }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal }
  | { readonly kind: 'unreachable' };

/** A plausibility flag as every rider in a race sees it (`apps/instance` §`publication.ts`). */
export interface RaceFlag {
  readonly durationSeconds: number;
  readonly overWattsPerKilogram: number;
}

/** One row of a race's result, as the instance publishes it: W/kg, never watts. */
export interface RaceResultRow {
  readonly place: number | null;
  /** `null` for "a rider": one who erased their account, or one this rider may not see. */
  readonly displayName: string | null;
  readonly you: boolean;
  readonly finishMs: number | null;
  readonly wattsPerKilogram: number | null;
  readonly flags: readonly RaceFlag[];
}

export type RaceResultAnswer =
  | {
      readonly kind: 'result';
      readonly rows: readonly RaceResultRow[];
      /**
       * How the race drafted — #4591: whether the room drafted, and the
       * strength every rider was ridden at. Absent where the instance does
       * not say (a build before #4591).
       */
      readonly draft?: RaceDraft | undefined;
    }
  /**
   * The room is over and its race was never decided — a restart interrupted
   * it (#948 N-d): there is no result, and asking again will not make one.
   */
  | { readonly kind: 'no-result' }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal }
  | { readonly kind: 'unreachable' };

/** How a race drafted, as its result says it (#4591). */
export interface RaceDraft {
  readonly drafting: boolean;
  /** Whole percent, 0 to 100. */
  readonly strengthPercent: number;
}

/** A draft strength as an instance may say it: a whole percent from 0 to 100, or nothing. */
function draftStrengthOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

/**
 * Whether an instance refused a new room for the field that names a race's
 * draft strength (#4591, the review of #4601): an instance from before draft
 * strengths refuses a body carrying any field it does not read, naming it
 * (`apps/instance` §`rooms.ts`). Asked only of a body that named the field,
 * and an instance that reads it has nothing to refuse in what `create` sends
 * — a whole percent from 0 to 99, for a race.
 */
function refusedTheStrengthField(answer: {
  readonly status: number;
  readonly body: unknown;
}): boolean {
  const fields = (answer.body as { error?: { fields?: unknown } } | null)?.error?.fields;
  return (
    answer.status === 400 &&
    Array.isArray(fields) &&
    fields.some((each) => (each as { field?: unknown } | null)?.field === 'draftStrengthPercent')
  );
}

/**
 * What became of a block made from a race's result — #1516: `blocked` (204),
 * a refusal — `no-such-room` is a result this rider may no longer read — or
 * `unreachable`.
 */
export type RaceBlockAnswer =
  | { readonly kind: 'blocked' }
  | { readonly kind: 'refused'; readonly reason: RoomsRefusal }
  | { readonly kind: 'unreachable' };

/** Whether an instance's answer names a lap race's settings, and nothing else (#1912). */
function isLapRaceSettings(value: unknown): value is RoomLapRaceSettings {
  if (typeof value !== 'object' || value === null) return false;
  const { laps, items, ...rest } = value as Record<string, unknown>;
  return (
    Object.keys(rest).length === 0 &&
    typeof laps === 'number' &&
    Number.isInteger(laps) &&
    laps >= 1 &&
    laps <= LAP_RACE_MOST_LAPS &&
    typeof items === 'boolean'
  );
}

/** What the game may ask about rooms. */
export interface RoomsPort {
  /**
   * Make a room on one of the rider's own routes — or, since #4590 (ADR
   * 0115), on a built-in course: a `route` whose id is a built-in course's
   * (`@onyourleft/protocol` §`isBuiltInCourseId`) is named to the instance by
   * that id, read from this device's bundle, and never sent.
   */
  create(request: {
    readonly kind: 'group' | 'race';
    readonly ridingPosition: RoomRidingPosition;
    /** On unless the rider making the room turns it off (#787). */
    readonly drafting: boolean;
    /**
     * A race's draft strength, in whole percent, 0 to 100 (#4591). Absent or
     * 100 is full strength, and is not sent: an instance before #4591 refuses
     * a body naming it. Never sent for a group ride.
     */
    readonly draftStrengthPercent?: number | undefined;
    readonly route: RoomRouteSource;
    /** #788: list it as a PUBLIC room starting then, in Unix seconds. Absent: a private room, by its code. */
    readonly startsAt?: number | undefined;
    /**
     * #1912: make it a private LAP RACE on the route, which must be a loop;
     * `kind` is then `race`. The instance refuses one that is public.
     */
    readonly lapRace?: RoomLapRaceSettings | undefined;
  }): Promise<CreateRoomAnswer>;
  /** Join a room by the code a friend shared, and fetch and check its route. */
  join(code: string): Promise<JoinRoomAnswer>;
  /** #788: the public rooms this rider may join, in the instance's one order. */
  listPublic(): Promise<PublicRoomsAnswer>;
  /** #788: join a public room from the listing, and fetch and check its route. */
  joinPublic(room: ListedRoom): Promise<JoinRoomAnswer>;
  /** Start a race's countdown — only the rider who made the room may (the owner's ruling of 2026-09-30). */
  start(roomId: string): Promise<StartRaceAnswer>;
  /** A race's result, for its riders only. */
  results(roomId: string): Promise<RaceResultAnswer>;
  /**
   * #1516: block the rider on `row` of the race's result, counted from 1 —
   * the instance's `POST /v1/rooms/{roomId}/blocks`. By ROW: the result says
   * who is on it, and blocks only a rider it names to this rider.
   */
  blockRider(roomId: string, row: number): Promise<RaceBlockAnswer>;
  /**
   * #1381: the address of the notice page on the instance these rooms are on
   * — where anybody reports content they think is illegal (`apps/instance`
   * §`notices.ts`), the same page About links to. Only an address: asking for
   * it sends nothing. `undefined` on a device holding no instance session.
   */
  noticePage(): string | undefined;
}

export interface RoomsPortOptions {
  /** This device's `localStorage`: where `instance-port.ts` keeps the session. */
  readonly storage: InstanceStorage;
  /** Where this copy of the app was loaded from: a website's copy seals nothing (ADR 0047 D-11). */
  readonly loadedFrom: LoadedFrom;
  /** `ensureDeviceSigningKey`, bound: the session's key, which signs every sealed request. */
  readonly signingKey: () => Promise<SigningKey>;
  /** The rider's privacy zones, read from this device's store. */
  readonly zones: () => Promise<readonly PrivacyZoneRecord[]>;
  /**
   * #4590, ADR 0115: the road of a built-in course, by its id, from this
   * device's own bundle (`rooms/built-in-course.ts` §`loadBuiltInCourse`) —
   * `undefined` for an id this app does not have. Required, so a build that
   * stopped supplying it does not typecheck.
   */
  readonly builtInCourse: (id: string) => Promise<RouteProfile | undefined>;
  /** Injected so a test needs no network. */
  readonly send?: InstanceSend | undefined;
}

/** The two fields of a new room that only an instance with ADR 0115 reads. */
const BUILT_IN_ROOM_FIELDS: readonly unknown[] = ['course', 'routeSha256'];

/**
 * Whether an instance refused a new room for a field that names a built-in
 * course (#4590): an instance from before ADR 0115 refuses a body carrying any
 * field it does not read, naming the first it meets (`apps/instance`
 * §`rooms.ts`). Either of the two fields, wherever the answer names it, so
 * this does not rest on the order `create` writes its body in.
 */
function refusedTheCourseField(answer: {
  readonly status: number;
  readonly body: unknown;
}): boolean {
  const fields = (answer.body as { error?: { fields?: unknown } } | null)?.error?.fields;
  return (
    answer.status === 400 &&
    Array.isArray(fields) &&
    fields.some((each) =>
      BUILT_IN_ROOM_FIELDS.includes((each as { field?: unknown } | null)?.field),
    )
  );
}

/** What an answer says, when it says "never". 429 is a refusal here: a limit on tries. */
function refusalOf(answer: {
  readonly status: number;
  readonly body: unknown;
}): RoomsRefusal | undefined {
  if (isSealedRequired(answer)) return 'cannot-seal';
  if (isAccountUnconfirmed(answer)) return 'account-unconfirmed';
  const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
  if (code === 'not_eligible') return 'not-eligible';
  if (code === 'instance_full') return 'instance-full';
  if (code === 'room_limit_reached') return 'room-limit';
  return refusalOfStatus(answer.status);
}

function refusalOfStatus(status: number): RoomsRefusal | undefined {
  if (status === 401) return 'not-signed-in';
  if (status === 404) return 'no-such-room';
  if (status === 429) return 'rate-limited';
  if (status >= 400 && status < 500) return 'instance-refused';
  return undefined;
}

const POSITIONS: readonly RoomRidingPosition[] = ['upright', 'hoods', 'drops'];

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function isListedRoom(value: unknown): value is ListedRoom {
  const room = value as Partial<ListedRoom> | null;
  return (
    typeof room === 'object' &&
    room !== null &&
    typeof room.roomId === 'string' &&
    isRoomId(room.roomId) &&
    (room.kind === 'group' || room.kind === 'race') &&
    POSITIONS.includes(room.ridingPosition as RoomRidingPosition) &&
    typeof room.drafting === 'boolean' &&
    (room.draftStrengthPercent === undefined ||
      draftStrengthOf(room.draftStrengthPercent) !== undefined) &&
    typeof room.loop === 'boolean' &&
    finite(room.startsAt) &&
    finite(room.lengthMetres) &&
    finite(room.climbMetres)
  );
}

function isFlag(value: unknown): value is RaceFlag {
  const flag = value as Partial<RaceFlag> | null;
  return (
    typeof flag === 'object' &&
    flag !== null &&
    typeof flag.durationSeconds === 'number' &&
    typeof flag.overWattsPerKilogram === 'number'
  );
}

const numberOrNull = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isFinite(value));

function isRow(value: unknown): value is RaceResultRow {
  const row = value as Partial<RaceResultRow> | null;
  return (
    typeof row === 'object' &&
    row !== null &&
    numberOrNull(row.place) &&
    (row.displayName === null || typeof row.displayName === 'string') &&
    typeof row.you === 'boolean' &&
    numberOrNull(row.finishMs) &&
    numberOrNull(row.wattsPerKilogram) &&
    Array.isArray(row.flags) &&
    row.flags.every(isFlag)
  );
}

/** The production {@link RoomsPort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createRoomsPort(options: RoomsPortOptions): RoomsPort {
  const accountSession = heldAccountSession({
    storage: options.storage,
    loadedFrom: options.loadedFrom,
    signingKey: options.signingKey,
    send: options.send,
  });

  /** The session, or the refusal for one this device holds none of, or cannot seal (#1210). */
  async function held(): Promise<
    Extract<HeldAccountSession, { kind: 'open' }> | { readonly refused: RoomsRefusal }
  > {
    const session = await accountSession();
    if (session.kind === 'open') return session;
    return { refused: session.why === 'signed-out' ? 'not-signed-in' : 'cannot-seal' };
  }

  /**
   * A room's route, checked against the room's own `routeRef`: fetched, for a
   * room on a rider's route — or, for a room that names a built-in course
   * (#4590, ADR 0115 D-4), read from this device's bundle by the id the
   * instance answers. Either way the road is ridden only if its digest is the
   * room's.
   */
  async function routeOf(
    roomId: string,
    routeSha256: string,
    loop: boolean,
  ): Promise<
    | { readonly profile: RouteProfile; readonly builtInCourse?: string }
    | RoomsRefusal
    | 'unreachable'
  > {
    const session = await held();
    if ('refused' in session) return session.refused;
    const answer = await session.sealedOrKeyless.call('GET', roomPath(roomId, 'route'), {
      token: session.token,
      maximumAnswerBytes: MAXIMUM_ROOM_ROUTE_ANSWER_BYTES,
    });
    if (answer.status !== 200) return refusalOf(answer) ?? 'unreachable';
    const { gpx, course } = (answer.body ?? {}) as { gpx?: unknown; course?: unknown };
    if (course !== undefined) {
      // A room carries a route or names a course, never both: an answer with
      // both is not one this app made, and is not ridden.
      if (gpx !== undefined) return 'not-the-rooms-route';
      // The instance's word is untrusted too: anything that is not an id is
      // not looked up, and is a course this app does not have.
      if (!isBuiltInCourseId(course)) return 'course-not-in-this-app';
      const bundled = await options.builtInCourse(course);
      const built = bundled === undefined ? undefined : await builtInRoomRoute(bundled);
      if (built === undefined) return 'course-not-in-this-app';
      if (built.routeSha256 !== routeSha256 || built.loop !== loop) return 'course-differs';
      return { profile: built.profile, builtInCourse: course };
    }
    if (typeof gpx !== 'string') return 'not-the-rooms-route';
    const profile = await roomRouteFrom(gpx, routeSha256, loop);
    return profile === undefined ? 'not-the-rooms-route' : { profile };
  }

  /**
   * Join a room — by a code (`/v1/rooms/join`) or from the listing (#788,
   * `/v1/rooms/{roomId}/join`) — then fetch its route and check it against
   * the room's own digest. One path, so a room joined either way is entered
   * the same.
   */
  async function entered(
    path: string,
    body: { readonly code: string } | undefined,
    listed: EnteredRoom['listed'],
  ): Promise<JoinRoomAnswer> {
    try {
      const session = await held();
      if ('refused' in session) return { kind: 'refused', reason: session.refused };
      const answer = await session.sealedOrKeyless.call('POST', path, {
        token: session.token,
        ...(body === undefined ? {} : { body }),
      });
      const room = answer.body as {
        roomId?: unknown;
        kind?: unknown;
        ridingPosition?: unknown;
        drafting?: unknown;
        draftStrengthPercent?: unknown;
        loop?: unknown;
        routeSha256?: unknown;
        creator?: unknown;
        lapRace?: unknown;
      } | null;
      if (answer.status !== 200) {
        const reason = refusalOf(answer);
        return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
      }
      if (
        typeof room?.roomId !== 'string' ||
        !isRoomId(room.roomId) ||
        (room.kind !== 'group' && room.kind !== 'race') ||
        !POSITIONS.includes(room.ridingPosition as RoomRidingPosition) ||
        typeof room.drafting !== 'boolean' ||
        typeof room.loop !== 'boolean' ||
        typeof room.routeSha256 !== 'string' ||
        (room.lapRace !== undefined && !isLapRaceSettings(room.lapRace))
      ) {
        return { kind: 'refused', reason: 'instance-refused' };
      }
      const route = await routeOf(room.roomId, room.routeSha256, room.loop);
      if (typeof route === 'string') {
        return route === 'unreachable'
          ? { kind: 'unreachable' }
          : { kind: 'refused', reason: route };
      }
      return {
        kind: 'joined',
        room: {
          roomId: room.roomId,
          kind: room.kind,
          ridingPosition: room.ridingPosition as RoomRidingPosition,
          drafting: room.drafting,
          draftStrengthPercent: draftStrengthOf(room.draftStrengthPercent),
          madeIt: room.creator === true,
          profile: route.profile,
          // The route's bytes were just checked against this digest (`routeOf`).
          routeSha256: room.routeSha256,
          ...(route.builtInCourse === undefined ? {} : { builtInCourse: route.builtInCourse }),
          ...(listed === undefined ? {} : { listed }),
          ...(room.lapRace === undefined ? {} : { lapRace: room.lapRace }),
        },
      };
    } catch {
      return { kind: 'unreachable' };
    }
  }

  return {
    async create(request) {
      // #4590, ADR 0115: a built-in course is named by its id and never sent.
      // Read from this device's bundle by that id — not taken from the
      // request — so the id a room names is always the road it rides.
      const builtInCourse = isBuiltInCourseId(request.route.id) ? request.route.id : undefined;
      let shared: {
        readonly loop: boolean;
        readonly course: RoomCourse;
        readonly profile: RouteProfile;
        readonly routeSha256: string;
        /** The route's GPX, for a rider's own route. A built-in course has none to send. */
        readonly gpx?: string;
      };
      if (builtInCourse !== undefined) {
        const bundled = await options.builtInCourse(builtInCourse);
        const built = bundled === undefined ? undefined : await builtInRoomRoute(bundled);
        if (built === undefined) return { kind: 'refused', reason: 'course-not-in-this-app' };
        shared = built;
      } else {
        // First, before anything is sent: a route in a privacy zone never leaves.
        const own = sharedRoomRoute(request.route, await options.zones());
        if (own.kind === 'refused') return own;
        // The bytes this device sends, digested here rather than taken from the answer.
        shared = { ...own, routeSha256: await routeDigest(own.gpx) };
      }
      try {
        const session = await held();
        if ('refused' in session) return { kind: 'refused', reason: session.refused };
        // #4591: a race's strength, named only when it is not full.
        const asked = draftStrengthOf(request.draftStrengthPercent);
        const strength = request.kind === 'race' && asked !== 100 ? asked : undefined;
        const answer = await session.sealedOrKeyless.call('POST', '/v1/rooms', {
          token: session.token,
          body: {
            kind: request.kind,
            ridingPosition: request.ridingPosition,
            drafting: request.drafting,
            ...(strength === undefined ? {} : { draftStrengthPercent: strength }),
            loop: shared.loop,
            lengthMetres: shared.course.lengthMetres,
            grades: shared.course.grades,
            ...(builtInCourse === undefined
              ? { gpx: shared.gpx }
              : { course: builtInCourse, routeSha256: shared.routeSha256 }),
            ...(request.startsAt === undefined
              ? {}
              : { visibility: 'public', startsAt: request.startsAt }),
            ...(request.lapRace === undefined
              ? {}
              : { lapRace: { laps: request.lapRace.laps, items: request.lapRace.items } }),
          },
        });
        const made = answer.body as { roomId?: unknown; code?: unknown } | null;
        // #4591: an instance from before draft strengths, said as that.
        if (strength !== undefined && refusedTheStrengthField(answer)) {
          return { kind: 'refused', reason: 'instance-without-draft-strength' };
        }
        const listed = request.startsAt !== undefined;
        if (
          answer.status !== 200 ||
          typeof made?.roomId !== 'string' ||
          !isRoomId(made.roomId) ||
          // A private room answers its code; a public one has none to share.
          (listed ? made.code !== undefined : typeof made.code !== 'string')
        ) {
          if (builtInCourse !== undefined && refusedTheCourseField(answer)) {
            return { kind: 'refused', reason: 'instance-without-built-in-courses' };
          }
          const reason = refusalOf(answer);
          return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
        }
        return {
          kind: 'created',
          room: {
            roomId: made.roomId,
            kind: request.kind,
            ridingPosition: request.ridingPosition,
            drafting: request.drafting,
            draftStrengthPercent: request.kind === 'race' ? (strength ?? 100) : undefined,
            madeIt: true,
            madeHere: true,
            ...(request.startsAt === undefined
              ? { code: made.code as string }
              : { listed: { startsAt: request.startsAt } }),
            ...(request.lapRace === undefined ? {} : { lapRace: request.lapRace }),
            profile: shared.profile,
            routeSha256: shared.routeSha256,
            ...(builtInCourse === undefined ? {} : { builtInCourse }),
          },
        };
      } catch {
        return { kind: 'unreachable' };
      }
    },

    join: (code) => entered('/v1/rooms/join', { code }, undefined),

    async listPublic() {
      try {
        const session = await held();
        if ('refused' in session) return { kind: 'refused', reason: session.refused };
        const answer = await session.sealedOrKeyless.call('GET', '/v1/rooms/public', {
          token: session.token,
        });
        if (answer.status !== 200) {
          // Not found is the instance saying it lists none: its operator has
          // not turned public rooms on.
          const reason = answer.status === 404 ? 'no-public-rooms' : refusalOf(answer);
          return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
        }
        const rooms = (answer.body as { rooms?: unknown } | null)?.rooms;
        if (!Array.isArray(rooms) || !rooms.every(isListedRoom)) {
          return { kind: 'refused', reason: 'instance-refused' };
        }
        return { kind: 'listed', rooms };
      } catch {
        return { kind: 'unreachable' };
      }
    },

    joinPublic: (room) =>
      isRoomId(room.roomId)
        ? entered(roomPath(room.roomId, 'join'), undefined, { startsAt: room.startsAt })
        : Promise.resolve({ kind: 'refused', reason: 'instance-refused' }),

    async start(roomId) {
      try {
        const session = await held();
        if ('refused' in session) return { kind: 'refused', reason: session.refused };
        const answer = await session.sealedOrKeyless.call('POST', roomPath(roomId, 'start'), {
          token: session.token,
        });
        if (answer.status === 200) return { kind: 'started' };
        const reason = refusalOf(answer);
        return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
      } catch {
        return { kind: 'unreachable' };
      }
    },

    async results(roomId) {
      try {
        const session = await held();
        if ('refused' in session) return { kind: 'refused', reason: session.refused };
        const answer = await session.sealedOrKeyless.call('GET', roomPath(roomId, 'results'), {
          token: session.token,
        });
        const error = (answer.body as { error?: { code?: unknown } } | null)?.error;
        if (answer.status === 409 && error?.code === 'race_without_result') {
          return { kind: 'no-result' };
        }
        if (answer.status !== 200) {
          const reason = refusalOf(answer);
          return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
        }
        const rows = (answer.body as { rows?: unknown } | null)?.rows;
        if (!Array.isArray(rows) || !rows.every(isRow)) {
          return { kind: 'refused', reason: 'instance-refused' };
        }
        const said = answer.body as { drafting?: unknown; draftStrengthPercent?: unknown };
        const strengthPercent = draftStrengthOf(said.draftStrengthPercent);
        return {
          kind: 'result',
          rows,
          ...(typeof said.drafting !== 'boolean' || strengthPercent === undefined
            ? {}
            : { draft: { drafting: said.drafting, strengthPercent } }),
        };
      } catch {
        return { kind: 'unreachable' };
      }
    },

    async blockRider(roomId, row) {
      try {
        const session = await held();
        if ('refused' in session) return { kind: 'refused', reason: session.refused };
        const answer = await session.sealedOrKeyless.call('POST', roomPath(roomId, 'blocks'), {
          token: session.token,
          body: { row },
        });
        if (answer.status === 204) return { kind: 'blocked' };
        const reason = refusalOf(answer);
        return reason === undefined ? { kind: 'unreachable' } : { kind: 'refused', reason };
      } catch {
        return { kind: 'unreachable' };
      }
    },

    // #1381: the origin About reads (`instance-port.ts` §`current`), and the
    // notice page's path there.
    noticePage() {
      const origin = heldInstanceSession(options.storage, options.send)?.http.origin;
      return origin === undefined ? undefined : instancePageUrl(origin, NOTICE_PAGE_PATH);
    },
  };
}
