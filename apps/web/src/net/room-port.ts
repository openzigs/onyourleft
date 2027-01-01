// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the game may ask of a room** — #782 — and the one production
 * implementation of it.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` watches every method on
 * a port interface (WIRE003) and every export of this file (WIRE002). The
 * production implementation, {@link createRoomPort}, is exported from HERE so
 * that `late-ports.ts` is the only production code that names it — and deleting
 * that wiring is a red `check:wiring`, not a game that quietly never joins.
 *
 * ## Where the socket is — ADR 0036 D-3 (a)
 *
 * Not here. This client has ONE module for instance traffic,
 * `instance/instance-transport.ts`, and a room's socket is opened through it
 * ({@link instanceRoomSocket}); the ticket is minted through the same module,
 * with the session `instance/instance-port.ts` keeps — SEALED since #1210
 * (ADR 0047 D-7 phase 2: the room routes' HTTP side is sealed, the socket is
 * not, D-14 Q5), or in plaintext from a device with no card, which an
 * instance holding keys refuses (`cannot-seal`). So a rider with no instance
 * has no session, {@link RoomLink.ticket} answers `refused` without sending a
 * byte, and the game rides exactly as it did before rooms existed.
 *
 * ## What leaves the device, and what does not
 *
 * - To mint a ticket, `POST /v1/rooms/{roomId}/ticket` with the rider's
 *   **declared mass** — ADR 0028 D-1's one per-rider input, which the room
 *   simulates with and never publishes (#774). It is handed to this port and
 *   to nothing the renderer reads: `GameView.test.tsx` §"#783" walks every
 *   frame the renderer was given for it.
 * - On the socket, the hello and the power reports `room-session.ts` lists.
 * - When the rider reports another from the HUD (#789),
 *   `POST /v1/rooms/{roomId}/reports` with the other rider's SEAT and one
 *   reason from a fixed list — never a screenshot, a position or a number.
 *
 * ## The screen off — #782, #524
 *
 * A joined room holds the ride controller's foreground service
 * ({@link RoomPortOptions.keepAlive}, `ride/controller.ts`
 * §`keepAliveForRoom`), so the socket lives while the screen is off exactly as
 * a recording's sensor links do. `room-port.test.ts` §"the screen off" drives
 * it down to a scripted keep-alive port; the device check is #733's.
 */

import { PHYSICS_VERSION } from '@onyourleft/physics';

import type { SigningKey } from '@onyourleft/domain';

import {
  heldAccountSession,
  heldInstanceSession,
  isSealedRequired,
  type InstanceStorage,
} from '../instance/instance-port';
import { isAccountUnconfirmed } from '../instance/account-unconfirmed';
import type { LoadedFrom } from '../instance/instance-pin';
import {
  instanceRoomSocket,
  roomPath,
  type InstanceSend,
  type OpenInstanceSocket,
} from '../instance/instance-transport';
import {
  RoomSession,
  type RoomDraftStrength,
  type RoomLapRace,
  type RoomLink,
  type RoomRace,
  type RoomReportAnswer,
  type RoomReportReason,
  type RoomSample,
  type RoomSessionStatus,
  type RoomStandings,
  type RoomTimers,
  type TicketAnswer,
} from './room-session';
import type { ForegroundPort } from './foreground-port';
import type { DrawnRemoteRider } from './snapshots';

/** What the game asks to join a room with. */
export interface RoomJoin {
  readonly roomId: string;
  /**
   * The rider's declared mass, in kilograms, for the ticket (ADR 0028 D-1).
   * ⚠️ Sent to the instance, and handed to nothing the renderer reads.
   * `undefined` when the rider has declared none: then no ticket is asked
   * for and the room refuses as `no-declared-mass` (#782's review, N5) — a
   * default weight is not a declaration, and a room would race it as one.
   */
  readonly declaredMassKilograms: number | undefined;
  /** Read at every report: the rider's power and cadence NOW. */
  readonly sample: () => RoomSample;
  /**
   * The SHA-256 of the route this device rides for the room — #784: the
   * room's `welcome.routeRef` must name the same bytes, or the room is left.
   * Absent for a room this device did not fetch a route for.
   */
  readonly routeSha256?: string | undefined;
  /** The room is an event's and starts by its own clock (#5130). @see RoomSessionOptions.startsByClock */
  readonly startsByClock?: boolean | undefined;
  /**
   * The draft strength the rider set on the room panel before the ride, in
   * whole percent — #4602, the owner's ruling of 2026-12-20: a phone's
   * overlay has no slider, so this is where a phone rider's strength comes
   * from. The session's wish from its first welcome, kept only in a group
   * ride that drafts. Absent, the ride starts at what its seat is welcomed at.
   * @see RoomSessionOptions.draftStrengthPercent
   */
  readonly draftStrengthPercent?: number | undefined;
}

/** One room, joined: kept joined until {@link RoomConnection.leave}. */
export interface RoomConnection {
  /** Where the connection is — joined, lost and rejoining, refused … */
  status(): RoomSessionStatus;
  /** Every other rider, where the room has them at `localMs` (`snapshots.ts`). */
  others(localMs: number): readonly DrawnRemoteRider[];
  /**
   * Where the room has THIS rider at `localMs`, in metres, carried as
   * {@link others} are — #4957: `room-ride.ts` measures every drawn gap from
   * it. `undefined` while the room is not riding them. @see RoomSession.ownAt
   */
  ownAt(localMs: number): number | undefined;
  /**
   * Where a race is — waiting, counting down, running, finished with its
   * order — or `not-a-race` for a group ride (#785). @see RoomRace
   */
  race(): RoomRace;
  /** The room's newest word on THIS rider, for `correction.ts`. */
  own(): { readonly rider: DrawnRemoteRider; readonly atLocalMs: number } | undefined;
  /**
   * A race's newest standings, as the room sent them — #1347, ADR 0051: the
   * field in the room's order, each with the room's gap to this rider and
   * their live W/kg. `undefined` in a group ride and before the first.
   */
  standings(): RoomStandings | undefined;
  /**
   * The draft multiplier this rider is predicted to ride at — #787: from the
   * room's newest frame, `1` alone or with drafting off. The room corrects it.
   */
  draftFactor(): number;
  /**
   * The draft strength this rider is ridden at, and whether they may move it
   * — #4591: the room's and fixed in a race, the rider's own in a group ride
   * that drafts. `undefined` in a room with drafting off, one that says no
   * strength, and while not joined. @see RoomSession.draftStrength
   */
  draftStrength(): RoomDraftStrength | undefined;
  /**
   * The rider moved their draft strength to `percent`, a whole number from 0
   * to 100 — #4591: an input the room validates again. Changes nothing where
   * {@link draftStrength} is not `adjustable`.
   */
  setDraftStrength(percent: number): void;
  /**
   * A lap race, as the room has said it — #1911: its laps and items, and its
   * newest frame's offsets, lanes, held items, laps and item events.
   * `undefined` in any other room. @see RoomSession.lapRace
   */
  lapRace(): RoomLapRace | undefined;
  /**
   * Ask the room to use the item it holds for this rider — #1911, ADR 0060
   * D-5.4: an input, never an outcome. Answers the input's sequence, or
   * `undefined` when nothing was sent (not joined, not a lap race, items off).
   */
  useItem(): number | undefined;
  /** Ask the room for lane `lane` — #1911. As {@link useItem}. */
  changeLane(lane: number): number | undefined;
  /**
   * Report the rider in seat `riderId` to the instance's moderators, with one
   * of the short fixed reasons — #789. By seat, never by athlete: the room
   * says who sits there and stamps its own tick. Nothing else is sent — no
   * screenshot, no position, no power.
   */
  report(riderId: number, reason: RoomReportReason): Promise<RoomReportAnswer>;
  /** Leave: close the socket, stop reconnecting, let the screen sleep. */
  leave(): void;
}

/** What the game may ask of a room. */
export interface RoomPort {
  join(request: RoomJoin): RoomConnection;
}

export interface RoomPortOptions {
  /** This device's `localStorage`: where `instance-port.ts` keeps the session. */
  readonly storage: InstanceStorage;
  /** Where this copy of the app was loaded from: a website's copy seals nothing (ADR 0047 D-11). */
  readonly loadedFrom: LoadedFrom;
  /** `ensureDeviceSigningKey`, bound: the session's key, which signs the sealed ticket request. */
  readonly signingKey: () => Promise<SigningKey>;
  /**
   * Hold the ride controller's foreground service while joined; returns its
   * release (`ride/controller.ts` §`keepAliveForRoom`). Absent in a browser.
   */
  readonly keepAlive?: (() => () => void) | undefined;
  /** Injected so a test needs no network. */
  readonly send?: InstanceSend | undefined;
  readonly openSocket?: OpenInstanceSocket | undefined;
  readonly timers?: RoomTimers | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * Whether the app is in front of the rider, and when it comes back (#3750,
   * `foreground-port.ts`): a joined session looks at its link on each return,
   * and reads no frame silence while hidden. Absent, always in front and
   * never told of a return.
   */
  readonly foreground?: ForegroundPort | undefined;
  /** @see RoomSessionOptions.wallNow — `Date.now` when absent. */
  readonly wallNow?: (() => number) | undefined;
  /** @see RoomSessionOptions.acceptFrame — the browser gate's control, never the product's. */
  readonly acceptFrame?: (() => boolean) | undefined;
}

const PLATFORM_TIMERS: RoomTimers = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

/** The production link: tickets and the socket, both through the one instance module. */
function instanceRoomLink(
  options: RoomPortOptions,
  accountSession: ReturnType<typeof heldAccountSession>,
  declaredMassKilograms: number,
): RoomLink {
  return {
    ticket: async (roomId): Promise<TicketAnswer> => {
      const session = await accountSession();
      if (session.kind === 'closed') {
        return {
          kind: 'refused',
          reason: session.why === 'signed-out' ? 'not-signed-in' : 'cannot-seal',
        };
      }
      // `roomPath` refuses an id the router could not route, so the rider's
      // session can only ever reach the room's own ticket (#782's review, B1).
      // `RoomSession` refuses such an id before this is reached.
      const answer = await session.sealedOrKeyless.call('POST', roomPath(roomId, 'ticket'), {
        token: session.token,
        body: { declaredMassKilograms },
      });
      if (isSealedRequired(answer)) return { kind: 'refused', reason: 'cannot-seal' };
      const body = answer.body as { ticket?: unknown; rejoinToken?: unknown } | null;
      const ticket = body?.ticket;
      if (answer.status === 200 && typeof ticket === 'string' && ticket !== '') {
        // #3793: an instance from before the rejoin token sends none.
        const rejoinToken = body?.rejoinToken;
        return typeof rejoinToken === 'string'
          ? { kind: 'ticket', ticket, rejoinToken }
          : { kind: 'ticket', ticket };
      }
      if (isAccountUnconfirmed(answer)) return { kind: 'refused', reason: 'account-unconfirmed' };
      return refusalFor(answer.status) ?? { kind: 'unreachable' };
    },
    report: async (roomId, riderId, reason): Promise<RoomReportAnswer> => {
      const session = await accountSession();
      if (session.kind === 'closed') return { kind: 'refused' };
      // #789: the room's own report route, built by the one room-path builder.
      const answer = await session.sealedOrKeyless.call('POST', roomPath(roomId, 'reports'), {
        token: session.token,
        body: { riderId, reason },
      });
      if (isSealedRequired(answer)) return { kind: 'refused' };
      return reportAnswerFor(answer.status);
    },
    open: (roomId, events, rejoinToken) => {
      const session = heldInstanceSession(options.storage, options.send);
      if (session === undefined) throw new Error('not signed in to an instance');
      return instanceRoomSocket(
        session.http.origin,
        roomId,
        events,
        options.openSocket,
        rejoinToken,
      );
    },
  };
}

/**
 * What a ticket request's status means, when it means "never" — the
 * instance's own error statuses (`apps/instance/src/errors.ts`): 401
 * `unauthenticated`, 403 `not_eligible`, and 404 for a room it does not have.
 * 429 and 5xx are `undefined`: try again later.
 */
function refusalFor(status: number): TicketAnswer | undefined {
  if (status === 401) return { kind: 'refused', reason: 'not-signed-in' };
  if (status === 403) return { kind: 'refused', reason: 'not-eligible' };
  if (status === 404) return { kind: 'refused', reason: 'no-such-room' };
  if (status >= 400 && status < 500 && status !== 429) {
    return { kind: 'refused', reason: 'instance-refused' };
  }
  return undefined;
}

/** What the report route's status means (`apps/instance/src/errors.ts`). */
function reportAnswerFor(status: number): RoomReportAnswer {
  if (status === 204) return { kind: 'reported' };
  if (status === 429) return { kind: 'rate-limited' };
  if (status === 404) return { kind: 'gone' };
  if (status >= 400 && status < 500) return { kind: 'refused' };
  return { kind: 'unreachable' };
}

/**
 * The link a join with no declared mass gets: it asks for no ticket and opens
 * nothing, so no weight — default or otherwise — reaches any instance, and
 * the session is refused as `no-declared-mass` (#782's review, N5).
 */
const NO_DECLARED_MASS: RoomLink = {
  ticket: () => Promise.resolve({ kind: 'refused', reason: 'no-declared-mass' }),
  open: () => {
    throw new Error('no ticket was asked for');
  },
  // Never joined, so there is no seat to report from.
  report: () => Promise.resolve({ kind: 'refused' }),
};

/** A port over a {@link RoomLink} — the production one, or a test's scripted room. */
export function roomPortOver(
  link: (declaredMassKilograms: number) => RoomLink,
  options: Omit<RoomPortOptions, 'storage' | 'send' | 'openSocket' | 'loadedFrom' | 'signingKey'>,
): RoomPort {
  return {
    join: (request) => {
      const release = options.keepAlive?.();
      let released = false;
      let stopListening: (() => void) | undefined;
      const joined =
        request.declaredMassKilograms === undefined
          ? NO_DECLARED_MASS
          : link(request.declaredMassKilograms);
      const session = new RoomSession({
        roomId: request.roomId,
        link: joined,
        timers: options.timers ?? PLATFORM_TIMERS,
        now: options.now ?? (() => performance.now()),
        physicsVersion: PHYSICS_VERSION,
        sample: request.sample,
        routeSha256: request.routeSha256,
        startsByClock: request.startsByClock,
        draftStrengthPercent: request.draftStrengthPercent,
        acceptFrame: options.acceptFrame,
        visible: () => options.foreground?.isForeground() ?? true,
        wallNow: options.wallNow ?? (() => Date.now()),
        onChange: () => {
          // A session that has stopped trying no longer needs the screen off,
          // nor to hear that the app came back (#3750).
          const kind = session.status.kind;
          if (!released && (kind === 'refused' || kind === 'gone' || kind === 'left')) {
            released = true;
            release?.();
            stopListening?.();
            stopListening = undefined;
          }
        },
      });
      // #3750: on each return, a look at the link.
      stopListening = options.foreground?.onForegroundReturn(() => {
        session.returned();
      });
      return {
        status: () => session.status,
        others: (localMs) => session.others(localMs),
        race: () => session.race(),
        ownAt: (localMs) => session.ownAt(localMs),
        own: () => session.own(),
        standings: () => session.standings(),
        draftFactor: () => session.draftFactor(),
        draftStrength: () => session.draftStrength(),
        setDraftStrength: (percent) => {
          session.setDraftStrength(percent);
        },
        lapRace: () => session.lapRace(),
        useItem: () => session.useItem(),
        changeLane: (lane) => session.changeLane(lane),
        report: async (riderId, reason) => {
          try {
            return await joined.report(request.roomId, riderId, reason);
          } catch {
            // A refused path or a failed fetch: nothing was filed.
            return { kind: 'unreachable' };
          }
        },
        leave: () => {
          session.leave();
        },
      };
    },
  };
}

/** The production {@link RoomPort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createRoomPort(options: RoomPortOptions): RoomPort {
  // One clock for the port's life (ADR 0047 D-9), whichever room it joins.
  const accountSession = heldAccountSession({
    storage: options.storage,
    loadedFrom: options.loadedFrom,
    signingKey: options.signingKey,
    send: options.send,
  });
  return roomPortOver((mass) => instanceRoomLink(options, accountSession, mass), options);
}
