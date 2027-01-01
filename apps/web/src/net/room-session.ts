// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One room, from this client's side** — #782: the hello and its ticket,
 * reporting the rider's power, the frames the room sends, and getting back in
 * when the connection goes.
 *
 * ```text
 * connecting ──welcome──▶ joined ──socket closes, or frames stop──▶ lost ──backoff, fresh ticket──▶ connecting
 *     │                      │                                     │
 *     └──refuse / 4001–4007──┼──▶ refused                          └──past the rejoin window──▶ gone
 *                            └──back in front, link dead──▶ lost ──at once, backoff reset──▶ connecting
 * ```
 *
 * Once welcomed, `instance-full` (4007) is not final: see "Rejoin".
 *
 * Nothing here names a socket, a timer or a clock: they arrive as a
 * {@link RoomLink}, a {@link RoomTimers} and a `now`, so the whole machine is
 * driven by a test with a scripted room (`net/testing.ts`). The production link
 * is `room-port.ts`'s, over `instance/instance-transport.ts` — the ONE module
 * this client may reach an instance through (ADR 0036 D-3 (a)).
 *
 * ## What is sent, exactly
 *
 * A `hello` with a single-use ticket and this build's two versions, then a
 * `report` every `reportIntervalMs` (500 ms, ADR 0037 D-4) until the socket
 * closes: an increasing sequence, this device's clock, the power in watts and
 * the cadence when there is one. **Never a position** — `@onyourleft/protocol`
 * has no field for one, the room re-simulates every rider from their power
 * (ADR 0028 D-2), and `room-session.test.ts` walks every message sent for a
 * coordinate-named field.
 *
 * ## The keepalive — ADR 0037 D-8.1, ruling Q3/Q6
 *
 * A Cloudflare Tunnel closes a WebSocket that idles, and ADR 0037 D-8.1 asks a
 * client to send something at least every 30 s. A browser cannot send a
 * WebSocket ping, so **the reports are the keepalive**: one every
 * `reportIntervalMs` from the welcome to the close, whether or not the ride is
 * moving, carrying 0 W when there is no live power reading. That is the same
 * physics the room applies to silence (rule 1: coast at 0 W), so the room
 * computes nothing different, and the socket never idles for more than
 * {@link KEEPALIVE_INTERVAL_MS}.
 *
 * ## Rejoin — ADR 0037 D-8.2
 *
 * Any close the room did not refuse — the tunnel's idle close, Cloudflare
 * restarting a server, a phone changing network — is `lost`, and the session
 * reconnects by itself: a FRESH ticket (a ticket is single use, #772), after
 * {@link backoffMs}. The room keeps a dropped rider's seat and place on the
 * road for its rejoin window (#779, 60 s by default) and coasts them at 0 W
 * meanwhile; past {@link REJOIN_GIVE_UP_MS} this stops trying, because the
 * room would seat a rider who came back later as somebody new at 0 m.
 *
 * While it holds a seat — the room has welcomed it, and it is inside that
 * window — `instance-full` is a lost connection too (#3770): an instance at its
 * socket ceiling can refuse a rejoin when strangers' sockets arrive within one
 * round trip of it, and the seat is still the rider's, so the session tries
 * again with the same backoff. Before any welcome it is final, as before.
 *
 * ## The app in the background — #3750
 *
 * A WebView's JavaScript and timers stop while the app is in the background,
 * and the socket can die there without a close event. Two checks find out:
 *
 * - **Frame silence is a lost link.** The room sends a frame every
 *   `frameIntervalMs` while a ride runs; {@link FRAME_SILENCE_INTERVALS} of
 *   them with none, while the page is visible, closes the socket and goes
 *   `lost` exactly as a close does. Armed only from the link's first frame,
 *   and off once a race has finished, because a race's room sends none
 *   before its start or after its finish. Never while the page is hidden: a
 *   throttled timer is not a silent room.
 * - **Back in front of the rider** ({@link RoomSession.returned}: the page
 *   shown again, or the network back): a link with no socket reconnects at
 *   once with the backoff reset; a socket whose newest frame is older than the
 *   same bound gets {@link RETURN_GRACE_MS} for the frames a frozen page has
 *   queued to arrive, and then the same. A link that is alive is left alone.
 *   Time away is measured on `wallNow`, a clock that kept running while the
 *   app was suspended: from the room's last word, past
 *   {@link REJOIN_GIVE_UP_MS}, the session is `gone` without one more request.
 *
 * ⚠️ What neither can see: a race's room before its first frame sends
 * nothing, so a socket that died there is found only by its close.
 *
 * ## A lap race — #1911, ADR 0060 D-5.4
 *
 * A welcome whose `roomConfig.lapRace` is set makes the room a lap race. The
 * session then keeps the newest frame's lap slots — every rider's race
 * offset, lane, held item and laps — and its item events ({@link
 * RoomSession.lapRace}), and sends the rider's two INPUTS when the game asks
 * ({@link RoomSession.useItem}, {@link RoomSession.changeLane}): never an
 * outcome, which the protocol would refuse anyway. An input takes the next
 * number of the one sequence the reports count on, so a frame's
 * `ackSequence` past it says the room had the input before that tick.
 * A rejoin forgets the lap slots, as it forgets the standings: what the game
 * shows after one is the room's own word again, from its next frame.
 *
 * ## A draft strength — #4591, ADR 0038's amendment of 2026-12-20
 *
 * A welcome's `roomConfig.draftStrengthPercent` is the strength the room
 * rides this rider at. In a race that is the room's, what every rider is
 * ridden at, and this client only predicts with it. In a group ride it is
 * this rider's own: full on a new seat, and on a seat that kept a strength —
 * a rejoin by a session that never held it, an app started again or a second
 * device — that strength, which the control, the prediction and the saved
 * ride then start from. In a group ride that drafts the rider may move it
 * ({@link RoomSession.setDraftStrength}): the prediction uses it at once, and
 * the room is told with the next report (a `draft-strength`) — so at most
 * one a report interval, two a second, however fast a control is dragged, and
 * always the value the control came to rest on. A room that says no strength
 * (an instance before version 7) is sent none.
 *
 * ### Set before the ride — #4602, the owner's ruling of 2026-12-20
 *
 * A phone's overlay draws no slider (`theme.css` §"#4591: NOT DRAWN ON A
 * PHONE'S OVERLAY"), so the room panel offers one before the ride
 * (`rooms/RoomPanel.tsx`) and the session is made holding what it stood at
 * ({@link RoomSessionOptions.draftStrengthPercent}): a wish from the first
 * welcome on, said with the first report unless the seat rides at it already.
 *
 * ### Which figure wins after a welcome — #4602
 *
 * This session keeps the figure the room holds for its seat as far as it
 * KNOWS: what the last welcome said, or a figure of its own that the room has
 * acknowledged since. Handing a strength to the socket is not knowing — a
 * link that is dead but not yet closed takes the text too — so a strength
 * said is only *unheard* until a frame's `ackSequence` is past its number.
 * The strength counts on the one sequence the reports count on, the room
 * reads a link's messages in order, and `ackSequence` is the last report it
 * admitted on this link: past the strength's number, the room had the
 * strength before that report. An unheard strength is not said twice on one
 * link; every welcome forgets the unheard ones, because the room starts each
 * link's sequence again and a later report's acknowledgement would cover
 * numbers the room never saw.
 *
 * A later welcome is then one of four things, and the seat's number tells
 * the first three from the last:
 *
 * - **The same seat at the figure this session knows.** Nothing changed that
 *   this session can see: the wish stands. Whatever was unheard was lost
 *   with the link, so a wish at another figure is said again with the first
 *   report — the rider on a phone has no slider on the ride to put it back.
 * - **The same seat at a figure this session said and had not heard back.**
 *   It arrived after all: the room has it, the wish stands, and it is said
 *   again only if the rider has moved it since.
 * - **The same seat at any other figure.** The rider set it meanwhile from
 *   somewhere else — a second device on the seat. That is the newer setting,
 *   so this session DROPS its own wish and rides at the welcome's (the
 *   maintainer's scope of 2026-12-23: "the newest setting wins"). Until
 *   #4602 the wish was said again, and two devices put the seat back and
 *   forth at every reconnect.
 * - **Another seat.** The first was given up while the link was down (the
 *   room's rejoin window) and the new one starts at the room's strength,
 *   which nobody set: the wish stands and is said with the first report.
 *
 * ⚠️ What a welcome and an acknowledgement cannot tell apart:
 *
 * - A room that lost its seats and numbers them again from the start is
 *   read as the third case, and the wish is dropped for the room's figure.
 * - An unheard strength that did arrive, after which another device put the
 *   seat back to the figure this session knew, is read as the first case:
 *   the wish is said again and wins, though the other setting was newer.
 * - An unheard strength that was lost, on a seat another device then set to
 *   a third figure, is read as the third case and the wish is dropped,
 *   whichever of the two the rider made last.
 * - An acknowledgement says the strength REACHED the room, not that the
 *   room took it: the room takes at most eight in a second (this client
 *   says at most two). Since #4716 the room keeps the newest one past the
 *   eight and takes it when that second has passed, or at the seat's next
 *   welcome if that comes first, so a room on that code ends on the last
 *   figure it was sent. A frame names no strength, so for one past the
 *   eight in a room from before #4716 the next welcome is what puts that
 *   right. A seat the room holds for a rejoin is no such case (#4785): it
 *   has no connection, so a strength that arrives on the link that dropped
 *   is not taken and no report after it is either. Nothing acknowledges it,
 *   and it stays unheard.
 */

import { draftAtStrength, fieldDraftFactors } from '@onyourleft/physics';
import {
  ACCEPTED_PROTOCOL_VERSIONS,
  decodeRoomMessage,
  encodeMessage,
  FLAG_FINISHED,
  MAXIMUM_DRAFT_STRENGTH_PERCENT,
  PROTOCOL_VERSION,
  type ClientMessage,
  type Finish,
  type Frame,
  type HeldItem,
  type ItemEvent,
  type LapRaceConfig,
  type RefuseReason,
  type RoomConfig,
  type Standings,
} from '@onyourleft/protocol';

import {
  isRoomId,
  type InstanceSocket,
  type InstanceSocketEvents,
} from '../instance/instance-transport';
import { SnapshotBuffer, type DrawnRemoteRider } from './snapshots';

/** The first reconnect waits this long; each after doubles it. */
export const BACKOFF_BASE_MS = 500;

/** The longest one reconnect waits. */
export const BACKOFF_CEILING_MS = 8_000;

/**
 * How long after losing the room this stops trying: **55 s**, inside the
 * room's own 60 s rejoin window (`room/core/settings.ts`
 * §`DEFAULT_REJOIN_WINDOW_MS`), so a rider who comes back comes back to their
 * own seat or not at all.
 */
export const REJOIN_GIVE_UP_MS = 55_000;

/**
 * The longest the socket goes without this client sending anything, once
 * joined: one report interval, 500 ms (ADR 0037 D-4) — against ADR 0037
 * D-8.1's "at least every 30 seconds" and a tunnel idle timeout reported at
 * 100 s.
 */
export const KEEPALIVE_INTERVAL_MS = 500;

/**
 * How many frame intervals without a frame, while the page is visible, are a
 * lost link — #3750: 4 s at the room's 1 Hz.
 */
export const FRAME_SILENCE_INTERVALS = 4;

/**
 * How long, after the app comes back, a socket the system still calls open has
 * for a frame to arrive before it is taken as dead — #3750. A page that was
 * frozen gets the frames queued for it at once, and a live room sends its next
 * within one interval, so this is short of the one second a dead link is
 * allowed before the fresh ticket goes.
 */
export const RETURN_GRACE_MS = 500;

/** How many refused tickets in a row are retried before the session gives up. */
const TICKET_REFUSALS_RETRIED = 2;

/**
 * Close codes a room ends a connection with that mean "do not come back" (`close-codes.ts`).
 * 4007 is `instance-full` (#3749): the rider is told, and nothing more is asked
 * of the instance until they ask again — never a retry loop against a box
 * that is already carrying all it can. Except while the session holds a seat
 * (#3770): then it is retried with the backoff, inside the rejoin window only.
 */
const FINAL_CLOSE_CODES: ReadonlySet<number> = new Set([4001, 4002, 4004, 4005, 4006, 4007]);

/** The refusal a final close code says, when no `refuse` came before it. */
function refusalOfCloseCode(code: number): RefuseReason | 'replaced' {
  if (code === 4006) return 'replaced';
  if (code === 4007) return 'instance-full';
  return 'room-closed';
}

/**
 * Why no ticket will come, however often it is asked — each its own sentence
 * in `game/room-ride.ts` §`ROOM_REFUSED_TEXT` (#782's review, N6):
 *
 * - `not-signed-in` — this device holds no session on the instance, or the
 *   instance answered 401;
 * - `not-eligible` — 403: the account may not join this room;
 * - `no-such-room` — 404: the instance has no room by that id;
 * - `no-declared-mass` — the rider has declared no weight, so no ticket is
 *   asked for at all (ADR 0028 D-1: a default is not a declaration);
 * - `instance-refused` — any other 4xx but 429;
 * - `cannot-seal` — the ticket route is sealed-only (#1210, ADR 0047 D-7
 *   phase 2) and this device cannot seal to its instance now: no card, a copy
 *   a website served, or keys refused. Nothing was asked of the room.
 * - `account-unconfirmed` — 403 `account_unconfirmed` (#3983): the hosted
 *   sign-up holds the ticket until the rider's address is confirmed.
 */
export type TicketRefusal =
  | 'not-signed-in'
  | 'not-eligible'
  | 'no-such-room'
  | 'no-declared-mass'
  | 'instance-refused'
  | 'cannot-seal'
  | 'account-unconfirmed';

/** A ticket, or why there is none. */
export type TicketAnswer =
  | {
      readonly kind: 'ticket';
      readonly ticket: string;
      /**
       * What the instance sent beside the ticket for the socket's upgrade
       * (#3793), if it sent one: it tells the instance whose socket this is
       * before the hello, and admits nobody.
       */
      readonly rejoinToken?: string | undefined;
    }
  /** The instance refused, or would: final. */
  | { readonly kind: 'refused'; readonly reason: TicketRefusal }
  /** Nothing answered: try again later. */
  | { readonly kind: 'unreachable' };

/**
 * The short fixed list a rider reports another from inside a ride by — #789.
 * The instance's own list is `apps/instance` §`ROOM_REPORT_REASONS`, and
 * `room-port.test.ts` holds the two equal: a key the instance does not know
 * would be refused as `validation_failed` on every press.
 */
export const ROOM_REPORT_REASON_KEYS = ['display-name', 'cheating', 'other'] as const;
export type RoomReportReason = (typeof ROOM_REPORT_REASON_KEYS)[number];

/**
 * What became of an in-ride report — #789:
 *
 * - `reported` — 204: filed for the moderators;
 * - `rate-limited` — 429: this rider's hourly allowance of reports is spent;
 * - `gone` — 404: the rider is no longer in that seat, or this rider is no
 *   longer in the room, so there was nobody to file it about;
 * - `refused` — no session, a device that cannot seal, or any other refusal;
 * - `unreachable` — nothing answered.
 */
export type RoomReportAnswer =
  | { readonly kind: 'reported' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'refused' }
  | { readonly kind: 'unreachable' };

/** How a session reaches a room. `room-port.ts` builds the production one. */
export interface RoomLink {
  ticket(roomId: string): Promise<TicketAnswer>;
  /** `rejoinToken` is the ticket answer's, for this socket's upgrade (#3793). */
  open(roomId: string, events: InstanceSocketEvents, rejoinToken?: string): InstanceSocket;
  /**
   * Report the rider in seat `riderId` of `roomId` — #789, the instance's
   * `POST /v1/rooms/{roomId}/reports`. By SEAT: the room says who sits there.
   */
  report(roomId: string, riderId: number, reason: RoomReportReason): Promise<RoomReportAnswer>;
}

/** The timers a session schedules on. The platform's own in production. */
export interface RoomTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** What the rider is putting out, read at each report. */
export interface RoomSample {
  /** `undefined` when there is no live power reading: 0 W is reported. */
  readonly powerWatts: number | undefined;
  readonly cadenceRpm?: number | undefined;
}

/**
 * Where a RACE is, as this client knows it — #785. A group ride is
 * `not-a-race`, but for an upcoming one held on its start line (#5130), which
 * is `waiting` or `counting` with `ride` set, until the room's first frame or
 * until this rider rides on alone.
 *
 * ⚠️ **The room's word, never this client's clock.** `counting` holds the local
 * instant the room's countdown should end, computed from when its `countdown`
 * arrived — a duration the room sent, so a client clock minutes out shows the
 * right number — but `running` begins only with the room's first FRAME: a
 * rider is held on the line until the room itself says the race is on.
 */
export type RoomRace =
  | { readonly kind: 'not-a-race' }
  | { readonly kind: 'waiting'; readonly ride?: true }
  | { readonly kind: 'counting'; readonly endsAtLocalMs: number; readonly ride?: true }
  | { readonly kind: 'running' }
  | {
      readonly kind: 'finished';
      readonly order: readonly number[];
      /**
       * This rider's place in the room's order, 1 for the winner, or `null`
       * when they are not in it (#785) — read off the room's order, never
       * worked out here.
       */
      readonly place: number | null;
    };

/**
 * One row of a race's standings, as the room sent it — #1347, ADR 0051. Every
 * number is the ROOM's: the gap it took from its own positions, to this rider,
 * and the W/kg it simulated. Nothing here is computed on this device.
 */
export interface RoomStandingsRow {
  readonly riderId: number;
  /** The rider's public name, once the room has named them; `undefined` until then. */
  readonly displayName: string | undefined;
  /** Whether this row is this rider's own. */
  readonly you: boolean;
  /** Seconds behind this rider, positive; ahead, negative; 0 on the own row. */
  readonly gapSeconds: number;
  readonly wattsPerKilogram: number;
  /** `@onyourleft/protocol`'s `FLAG_*`, or'd. */
  readonly flags: number;
}

/** A race's standings, in the room's order, and the tick they are of. */
export interface RoomStandings {
  readonly tick: number;
  readonly rows: readonly RoomStandingsRow[];
}

/** One rider's lap-race slots in a frame, as the room sent them (#1911). */
export interface RoomLapRider {
  /** Effort distance along the route, metres: the frame's `decimetres`. */
  readonly effortMetres: number;
  /** How far items have moved them, metres, within ±10 m. Drawn only (ADR 0060 D-3.3). */
  readonly raceOffsetMetres: number;
  readonly lane: number;
  readonly held: HeldItem;
  readonly lapsDone: number;
}

/** A lap race's newest frame, as this client keeps it (#1911). */
export interface RoomLapFrame {
  readonly tick: number;
  /** The local instant the frame arrived. */
  readonly atLocalMs: number;
  /**
   * The last report sequence the room had admitted from this rider at that
   * tick: an input sent with a smaller sequence than it reached the room
   * before the tick. Absent before the first report.
   */
  readonly ackSequence: number | undefined;
  readonly riders: ReadonlyMap<number, RoomLapRider>;
  /** The tick's item events, in the room's order. */
  readonly events: readonly ItemEvent[];
}

/**
 * The draft strength this rider is ridden at, as far as this client knows
 * (#4591). `adjustable` in a group ride that drafts, where the rider may move
 * it; never in a race, whose strength is the room's and fixed.
 */
export interface RoomDraftStrength {
  /** Whole percent, 0 to 100. */
  readonly percent: number;
  readonly adjustable: boolean;
}

/** A lap race as the room has said it (#1911): its settings, and its newest frame. */
export interface RoomLapRace {
  readonly config: LapRaceConfig;
  readonly frameIntervalMs: number;
  /** This rider's seat. */
  readonly riderId: number;
  /** `undefined` before the first frame, and after a rejoin until the room's next. */
  readonly newest: RoomLapFrame | undefined;
}

/** Where a session is. */
export type RoomSessionStatus =
  | { readonly kind: 'connecting' }
  | {
      readonly kind: 'joined';
      readonly riderId: number;
      readonly config: RoomConfig;
      /**
       * The room's Discord voice link, from its welcome (#875): only where the
       * instance offers voice for this room, and only once the room let the
       * rider in. Held to Discord's invite host by the decoder
       * (`@onyourleft/protocol` §`VOICE_INVITE_PATTERN`). `game/room-voice.ts`.
       */
      readonly voiceInvite?: string;
    }
  /** Connection lost; reconnecting by itself. `since` is the local instant it went. */
  | { readonly kind: 'lost'; readonly since: number }
  /** The room said no, and will keep saying it. */
  | {
      readonly kind: 'refused';
      /**
       * `invalid-room`: an id no instance could route, refused before anything
       * is sent. `not-the-rooms-route`: the room's `routeRef` is not the route
       * this device rides (#784).
       */
      readonly reason:
        RefuseReason | TicketRefusal | 'replaced' | 'invalid-room' | 'not-the-rooms-route';
    }
  /** Lost for longer than the room keeps a seat. */
  | { readonly kind: 'gone' }
  /** The rider left. */
  | { readonly kind: 'left' };

export interface RoomSessionOptions {
  readonly roomId: string;
  readonly link: RoomLink;
  readonly timers: RoomTimers;
  /** This device's clock, in milliseconds. */
  readonly now: () => number;
  /** `@onyourleft/physics`' `PHYSICS_VERSION` of this build (ADR 0028 D-2 rule 5). */
  readonly physicsVersion: number;
  /** Read at every report. */
  readonly sample: () => RoomSample;
  /**
   * The SHA-256 of the route this device fetched and checked for the room
   * (#784, `rooms/share.ts`). A welcome whose `routeRef` names other bytes is
   * refused as `not-the-rooms-route`: the room would simulate a road this
   * device is not drawing. Absent, the welcome's `routeRef` is not compared.
   */
  readonly routeSha256?: string | undefined;
  /** Told after every change of {@link RoomSession.status}. */
  readonly onChange?: (() => void) | undefined;
  /** 0 ≤ x < 1, for the backoff's jitter. `Math.random` in production. */
  readonly random?: (() => number) | undefined;
  /**
   * Whether an arriving frame is kept. Always, in the product; the browser
   * gate's control turns fan-out off with it (`browser/room-harness.ts`).
   */
  readonly acceptFrame?: (() => boolean) | undefined;
  /**
   * Whether the page is in front of the rider (#3750): frame silence is not
   * read as a lost link while it is not. Always, when absent.
   */
  readonly visible?: (() => boolean) | undefined;
  /**
   * A clock that kept running while the app was suspended, in milliseconds
   * (#3750): what time away is measured on. `Date.now` when absent. `now`
   * is the platform's monotonic clock, which may stand still in a deep sleep.
   */
  readonly wallNow?: (() => number) | undefined;
  /**
   * The draft strength the rider set before the ride, on the room panel, in
   * whole percent from 0 to 100 (#4602): the session's wish from its first
   * welcome, kept and said only where {@link RoomSession.draftStrength} is
   * `adjustable`. Absent, or not such a figure, the session holds none and
   * rides at what its seat is welcomed at.
   */
  readonly draftStrengthPercent?: number | undefined;
  /**
   * The room starts by its own clock — an event's (#5130, ADR 0128 D-1.5): the
   * rider is on its line from before the room has said a word, so nothing is
   * ridden first. Absent for every other room.
   */
  readonly startsByClock?: boolean | undefined;
}

/** Whether `value` is a draft strength a rider may ask for: a whole percent from 0 to 100. */
function isDraftStrengthPercent(value: number | undefined): value is number {
  return (
    value !== undefined &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAXIMUM_DRAFT_STRENGTH_PERCENT
  );
}

/**
 * How long reconnect `attempt` (0 first) waits: {@link BACKOFF_BASE_MS} × 2ⁿ,
 * at most {@link BACKOFF_CEILING_MS}, less up to a quarter at random so that
 * fifty riders dropped by one edge restart do not all come back on one tick.
 */
export function backoffMs(attempt: number, random: number): number {
  const exact = Math.min(BACKOFF_CEILING_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.round(exact * (1 - 0.25 * Math.min(Math.max(random, 0), 1)));
}

/** One room, joined and kept joined. */
export class RoomSession {
  readonly #options: RoomSessionOptions;
  #status: RoomSessionStatus = { kind: 'connecting' };
  #socket: InstanceSocket | undefined;
  #reporter: unknown;
  #retry: unknown;
  #attempt = 0;
  #ticketRefusals = 0;
  /**
   * The version this session says hello with: {@link PROTOCOL_VERSION}, until
   * an instance refuses it `protocol-mismatch` — an instance still on version
   * 5 (#3749, the owner's ruling of 2026-12-05) — and then the oldest this
   * build still speaks, once. Such an instance never sends `instance-full`.
   */
  #protocol = PROTOCOL_VERSION;
  #sequence = 0;
  #lostSince: number | undefined;
  #snapshots: SnapshotBuffer | undefined;
  #finish: Finish | undefined;
  /** A race's riders' public names, by rider id (#1347). */
  readonly #names = new Map<number, string>();
  /** A race's newest standings (#1347). */
  #standings: Standings | undefined;
  /** The room's countdown, and the local instant it arrived (#785). */
  #countdown: { readonly startsInMs: number; readonly atLocalMs: number } | undefined;
  /** Whether the room has sent a frame: a race is on from its first (#785). */
  #framed = false;
  #kind: 'race' | 'ride' | undefined;
  /** A lap race's settings, from the last welcome (#1911); `undefined` in any other room. */
  #lapConfig: { readonly config: LapRaceConfig; readonly frameIntervalMs: number } | undefined;
  /** A lap race's newest frame (#1911). */
  #lapFrame: RoomLapFrame | undefined;
  /** How many times a welcome has arrived: 1 is the join, more are rejoins. */
  #welcomes = 0;
  #riderId: number | undefined;
  /** Bumped per connection, so a late event from a superseded socket is ignored. */
  #generation = 0;
  /** Bumped per connection attempt, so a ticket a newer attempt superseded opens nothing (#3750). */
  #run = 0;
  /** The room's frame interval, from the last welcome (#3750). */
  #frameIntervalMs = 0;
  /** Whether a frame has arrived on the current link: only then is silence a sign (#3750). */
  #heardFrame = false;
  /** When the newest frame arrived, on `now`: the silence check's reading (#3750). */
  #frameAtMs = 0;
  /** When the room was last heard from — a welcome or a frame — on `wallNow` (#3750). */
  #heardAtWall: number | undefined;
  /** When the link was first lost since the last welcome, on `wallNow`: time away counts from the later of this and the last word. */
  #lostAtWall: number | undefined;
  #silenceCheck: unknown;
  #returnCheck: unknown;
  /**
   * The strength the rider asked for in a group ride (#4591) — before the
   * ride, on the room panel (#4602), or on the HUD; `undefined` until they
   * do, and again once a welcome says a newer one (#4602).
   */
  #draftStrength: number | undefined;
  /**
   * The strength the room holds for this seat, as far as this session knows
   * (#4602): what the last welcome said, or a figure of this session's that a
   * frame has acknowledged since.
   */
  #draftStrengthHeld: number | undefined;
  /**
   * The strengths said on the current link that no frame has acknowledged
   * yet (#4602), oldest first, one entry a figure: handed to the socket,
   * which is not the room having them. Emptied by every welcome.
   */
  #draftStrengthUnheard: { readonly sequence: number; readonly percent: number }[] = [];

  constructor(options: RoomSessionOptions) {
    this.#options = options;
    if (isDraftStrengthPercent(options.draftStrengthPercent)) {
      this.#draftStrength = options.draftStrengthPercent;
    }
    void this.#connect();
  }

  get status(): RoomSessionStatus {
    return this.#status;
  }

  /**
   * How many times the room has welcomed this rider — the join, then each
   * rejoin. ⚠️ Read by tests only, as the count a rejoin is asserted by; no
   * screen says it. `check:wiring` watches this directory since #782's review
   * but looks at exports and port methods, never a class member, so this
   * sentence is the record.
   */
  get welcomes(): number {
    return this.#welcomes;
  }

  /**
   * A race's finish order, once the room has sent it — read through
   * {@link race}, which `room-port.ts` hands the game (#785). Not a tag
   * `check:wiring` can hold, since it does not look at class members:
   * `room-port.test.ts` §"#785" reads it through the port.
   */
  get finish(): Finish | undefined {
    return this.#finish;
  }

  /** Where a race is, as the room has said — see {@link RoomRace}. */
  race(): RoomRace {
    if (this.#kind !== 'race') return this.#rideStart();
    if (this.#finish !== undefined) {
      const order = this.#finish.order;
      const at = this.#riderId === undefined ? -1 : order.indexOf(this.#riderId);
      return { kind: 'finished', order, place: at === -1 ? null : at + 1 };
    }
    if (this.#framed) return { kind: 'running' };
    const countdown = this.#countdown;
    if (countdown !== undefined) {
      return { kind: 'counting', endsAtLocalMs: countdown.atLocalMs + countdown.startsInMs };
    }
    return { kind: 'waiting' };
  }

  /**
   * An upcoming group ride on its start line — #5130, ADR 0128 D-1.5: held
   * there by the room's word until its first frame, as a race's rider is, and
   * by nothing in any other ride, whatever its room sends. ⚠️ A room that refused this rider, or that
   * they lost for good, holds nobody: they ride on alone, from the line.
   */
  #rideStart(): RoomRace {
    const { kind } = this.#status;
    if (this.#options.startsByClock !== true) return { kind: 'not-a-race' };
    if (this.#framed || kind === 'refused' || kind === 'gone' || kind === 'left') {
      return { kind: 'not-a-race' };
    }
    const countdown = this.#countdown;
    if (countdown !== undefined) {
      return {
        kind: 'counting',
        endsAtLocalMs: countdown.atLocalMs + countdown.startsInMs,
        ride: true,
      };
    }
    return { kind: 'waiting', ride: true };
  }

  /**
   * A race's newest standings, joined with the names the room sent — #1347.
   * `undefined` before the first, and in a group ride, which has none.
   */
  standings(): RoomStandings | undefined {
    const standings = this.#standings;
    if (standings === undefined) return undefined;
    const own = this.#riderId;
    return {
      tick: standings.tick,
      rows: standings.riders.map((rider) => ({
        riderId: rider.riderId,
        displayName: this.#names.get(rider.riderId),
        you: rider.riderId === own,
        gapSeconds: rider.gapDeciseconds / 10,
        wattsPerKilogram: rider.wattsPerKilogramTenths / 10,
        flags: rider.flags,
      })),
    };
  }

  /**
   * The draft multiplier `k` this client predicts for its own rider — #787,
   * ADR 0038 D-4: from the room's NEWEST frame, every rider where the room
   * held them on one tick, through the same `fieldDraftFactors` the room
   * runs, so it is the `k` the room will ride this rider at on its next tick.
   * The room corrects the rest (`correction.ts`). `1` — riding alone — in a
   * room with drafting off, before a frame, and while the room is not joined.
   * Only riders the room holds are counted: a bot pacer or a ghost is never
   * in a frame, so neither shelters nor is sheltered (#327).
   */
  draftFactor(): number {
    const status = this.#status;
    const own = this.#riderId;
    if (status.kind !== 'joined' || status.config.drafting !== 'on' || own === undefined) return 1;
    const riders = this.#snapshots?.newestRiders() ?? [];
    const index = riders.findIndex((rider) => rider.riderId === own);
    if (index === -1) return 1;
    const k = fieldDraftFactors(riders.map((rider) => rider.distanceMetres))[index] as number;
    // #4591: at the strength the room rides this rider at — the same integer
    // over 100, through the same function, as `apps/instance` §`draft`.
    return draftAtStrength(k, (this.draftStrength()?.percent ?? 100) / 100);
  }

  /**
   * The draft strength this rider is ridden at — #4591: the room's in a race,
   * and in a group ride the rider's own once they have set it — before the
   * ride (#4602) or on it — and what the welcome said until then, and again
   * once a welcome says a newer one: the seat's, which is the room's on a
   * new seat. `undefined` while not joined, in a room with drafting off,
   * and in a room that says no strength (an instance before version 7).
   */
  draftStrength(): RoomDraftStrength | undefined {
    const status = this.#status;
    if (status.kind !== 'joined' || status.config.drafting !== 'on') return undefined;
    const rooms = status.config.draftStrengthPercent;
    if (rooms === undefined) return undefined;
    return status.config.kind === 'ride'
      ? { percent: this.#draftStrength ?? rooms, adjustable: true }
      : { percent: rooms, adjustable: false };
  }

  /**
   * The rider moved their draft strength — #4591. Kept only where
   * {@link draftStrength} is `adjustable`; a value that is not a whole percent
   * from 0 to 100 changes nothing. The room is told with the next report.
   */
  setDraftStrength(percent: number): void {
    if (this.draftStrength()?.adjustable !== true) return;
    if (!isDraftStrengthPercent(percent)) return;
    this.#draftStrength = percent;
  }

  /**
   * A lap race, as the room has said it — #1911: its laps and items, and its
   * newest frame's lap slots and item events. `undefined` in a room that is
   * not a lap race, and before the welcome.
   */
  lapRace(): RoomLapRace | undefined {
    const lap = this.#lapConfig;
    const riderId = this.#riderId;
    if (lap === undefined || riderId === undefined) return undefined;
    return { ...lap, riderId, newest: this.#lapFrame };
  }

  /**
   * Ask the room to use the item it holds for this rider — #1911. Sent only
   * while joined to a lap race with items on; answers the input's sequence,
   * or `undefined` when nothing was sent. Which item, and what it did, are the
   * room's: the input names none.
   */
  useItem(): number | undefined {
    if (this.#lapConfig?.config.items !== 'on') return undefined;
    return this.#input({ type: 'item-use' });
  }

  /** Ask the room for lane `lane` — #1911. As {@link useItem}, in any lap race. */
  changeLane(lane: number): number | undefined {
    if (this.#lapConfig === undefined) return undefined;
    return this.#input({ type: 'lane', lane });
  }

  #input(input: { readonly type: 'item-use' } | { readonly type: 'lane'; readonly lane: number }) {
    if (this.#status.kind !== 'joined' || this.#socket === undefined) return undefined;
    this.#sequence += 1;
    const sequence = this.#sequence;
    const atMs = Math.max(0, Math.round(this.#options.now()));
    const sent = this.#send(
      input.type === 'lane'
        ? { type: 'lane', sequence, atMs, lane: input.lane }
        : { type: 'item-use', sequence, atMs },
    );
    return sent ? sequence : undefined;
  }

  /** Every OTHER rider, where the room has them at `localMs`. @see SnapshotBuffer.at */
  others(localMs: number): readonly DrawnRemoteRider[] {
    const own = this.#riderId;
    return (this.#snapshots?.at(localMs) ?? []).filter((rider) => rider.riderId !== own);
  }

  /**
   * The room's newest word on THIS rider, and the local instant it describes —
   * what `correction.ts` compares with the local simulation.
   */
  own(): { readonly rider: DrawnRemoteRider; readonly atLocalMs: number } | undefined {
    const riderId = this.#riderId;
    const snapshots = this.#snapshots;
    if (riderId === undefined || snapshots === undefined) return undefined;
    const newest = snapshots.newest(riderId);
    if (newest === undefined) return undefined;
    const atLocalMs = snapshots.localTimeOf(newest.roomMs);
    return atLocalMs === undefined ? undefined : { rider: newest.rider, atLocalMs };
  }

  /**
   * Where the room has THIS rider at `localMs`, in metres, carried exactly as
   * {@link others} are — #4957: what the gap to each of them is measured from.
   * `undefined` while the room is not riding them (no frame yet, none for
   * longer than anybody is carried, or across a race's line): then nothing
   * new is known of any gap.
   */
  ownAt(localMs: number): number | undefined {
    const own = this.#riderId;
    return own === undefined ? undefined : this.#snapshots?.riddenTo(own, localMs);
  }

  /** Leave the room: close the socket and stop reconnecting. */
  leave(): void {
    if (this.#status.kind === 'left') return;
    this.#setStatus({ kind: 'left' });
    this.#stopReporting();
    this.#stopWatching();
    this.#clearRetry();
    const socket = this.#socket;
    this.#socket = undefined;
    this.#generation += 1;
    socket?.close(1000, 'left');
  }

  /**
   * The app is back in front of the rider, or the network is back — #3750.
   * A link with no socket reconnects now, the backoff reset; a socket whose
   * newest frame is older than the silence bound gets {@link RETURN_GRACE_MS}
   * to show it is alive, and then the same; a link that is alive is left
   * alone, and so is a session still making its first connection. Away
   * longer than {@link REJOIN_GIVE_UP_MS}, on `wallNow`, it is `gone`.
   */
  returned(): void {
    const kind = this.#status.kind;
    if (kind !== 'joined' && kind !== 'lost') return;
    if (kind === 'joined' && this.#socket !== undefined) {
      if (this.#fresh() || this.#returnCheck !== undefined) return;
      this.#returnCheck = this.#options.timers.setTimeout(() => {
        this.#returnCheck = undefined;
        if (this.#status.kind === 'joined' && !this.#fresh()) this.#reconnectNow();
      }, RETURN_GRACE_MS);
      return;
    }
    this.#reconnectNow();
  }

  #setStatus(status: RoomSessionStatus): void {
    this.#status = status;
    this.#options.onChange?.();
  }

  #finished(): boolean {
    const kind = this.#status.kind;
    return kind === 'left' || kind === 'refused' || kind === 'gone';
  }

  async #connect(): Promise<void> {
    const run = ++this.#run;
    // Never synchronously inside the constructor: a link that answered at once
    // would report a change before the caller holds the session it is about.
    await Promise.resolve();
    if (this.#finished() || run !== this.#run) return;
    const { link, roomId } = this.#options;
    // #782's review (B1): an id the instance could not route is refused for
    // good HERE, before a ticket is asked for — never lost and retried, since
    // every retry would be one more request built from it.
    if (!isRoomId(roomId)) {
      this.#setStatus({ kind: 'refused', reason: 'invalid-room' });
      return;
    }
    let answer: TicketAnswer;
    try {
      answer = await link.ticket(roomId);
    } catch {
      answer = { kind: 'unreachable' };
    }
    // #3750: a return that reconnected at once while this ticket was on its way.
    if (this.#finished() || run !== this.#run) return;
    if (answer.kind === 'refused') {
      this.#setStatus({ kind: 'refused', reason: answer.reason });
      return;
    }
    if (answer.kind === 'unreachable') {
      this.#lose();
      return;
    }
    const ticket = answer.ticket;
    const rejoinToken = answer.rejoinToken;
    const generation = ++this.#generation;
    const current = (): boolean => this.#generation === generation;
    let refusedWith: RefuseReason | undefined;
    const events: InstanceSocketEvents = {
      onOpen: () => {
        if (!current()) return;
        this.#send({
          type: 'hello',
          protocol: this.#protocol,
          physicsVersion: this.#options.physicsVersion,
          ticket,
        });
      },
      onText: (text) => {
        if (!current()) return;
        const decoded = decodeRoomMessage(text);
        if (!decoded.ok) return;
        const message = decoded.message;
        switch (message.type) {
          case 'welcome': {
            const expected = this.#options.routeSha256;
            if (expected !== undefined && message.routeRef.sha256 !== expected) {
              // Not a lost link to retry: the same room answers the same way.
              this.#setStatus({ kind: 'refused', reason: 'not-the-rooms-route' });
              this.#generation += 1;
              this.#stopReporting();
              const socket = this.#socket;
              this.#socket = undefined;
              socket?.close(1000, 'left');
              return;
            }
            this.#welcomes += 1;
            this.#attempt = 0;
            this.#ticketRefusals = 0;
            this.#lostSince = undefined;
            this.#lostAtWall = undefined;
            // #3750: the room's word, and a new link whose silence counts from its first frame.
            this.#heardAtWall = this.#wallNow();
            this.#heardFrame = false;
            this.#frameIntervalMs = message.roomConfig.frameIntervalMs;
            // A rejoin is the same seat and the same room clock; a first join
            // starts the buffer.
            this.#snapshots ??= new SnapshotBuffer(message.roomConfig.frameIntervalMs);
            // #4602: the seat this session held is welcomed at another figure
            // than the one this session knew it at — the rider set it from
            // somewhere else meanwhile, and the newest setting wins. A new
            // seat's figure is the room's, which nobody set: the wish stands.
            // A figure this session said and never heard back is its own,
            // arrived after all; one it never said is the other device's.
            const strengthSaid = message.roomConfig.draftStrengthPercent;
            const unheard = this.#draftStrengthUnheard;
            if (
              this.#riderId === message.riderId &&
              this.#draftStrengthHeld !== undefined &&
              strengthSaid !== this.#draftStrengthHeld &&
              !unheard.some((said) => said.percent === strengthSaid)
            ) {
              this.#draftStrength = undefined;
            }
            this.#draftStrengthHeld = strengthSaid;
            // A new link is a new sequence at the room: a report on it would
            // acknowledge numbers the room never saw. What was lost is said
            // again, because the wish is not what the room holds.
            this.#draftStrengthUnheard = [];
            this.#riderId = message.riderId;
            this.#kind = message.roomConfig.kind;
            // #1347: standings from before a loss are gaps that stopped
            // moving; the room's next ones replace them within a tick.
            this.#standings = undefined;
            // #1911: and a lap race's slots are the room's again from its next frame.
            this.#lapFrame = undefined;
            const lapRace = message.roomConfig.lapRace;
            this.#lapConfig =
              lapRace === undefined
                ? undefined
                : { config: lapRace, frameIntervalMs: message.roomConfig.frameIntervalMs };
            this.#startReporting(message.roomConfig.reportIntervalMs);
            this.#setStatus({
              kind: 'joined',
              riderId: message.riderId,
              config: message.roomConfig,
              ...(message.voiceInvite === undefined ? {} : { voiceInvite: message.voiceInvite }),
            });
            return;
          }
          case 'refuse':
            refusedWith = message.reason;
            return;
          case 'frame':
            // #3750: a frame that arrived is a link that is alive, kept or not.
            this.#frameArrived();
            // #4602: and what it acknowledges reached the room, kept or not.
            this.#draftStrengthHeard(message.ackSequence);
            if (this.#options.acceptFrame?.() === false) return;
            this.#framed = true;
            this.#snapshots?.push(message, this.#options.now());
            if (this.#lapConfig !== undefined) this.#keepLapFrame(message);
            return;
          case 'countdown':
            this.#countdown = { startsInMs: message.startsInMs, atLocalMs: this.#options.now() };
            this.#options.onChange?.();
            return;
          case 'name':
            this.#names.set(message.riderId, message.displayName);
            return;
          case 'standings':
            // The browser gate's control turns these off with the frames.
            if (this.#options.acceptFrame?.() === false) return;
            this.#standings = message;
            // #4957: the room leaves a finisher where they crossed.
            this.#snapshots?.stand(
              new Set(
                message.riders
                  .filter((rider) => (rider.flags & FLAG_FINISHED) !== 0)
                  .map((rider) => rider.riderId),
              ),
            );
            return;
          case 'finish':
            this.#finish = message;
            this.#options.onChange?.();
            return;
          case 'voice': {
            // #876: the room's voice link changed under this rider — the
            // channel was replaced after a removal or a ban. Only a rider the
            // room has welcomed is told; absent is no voice any more.
            const status = this.#status;
            if (status.kind !== 'joined') return;
            this.#setStatus({
              kind: 'joined',
              riderId: status.riderId,
              config: status.config,
              ...(message.voiceInvite === undefined ? {} : { voiceInvite: message.voiceInvite }),
            });
            return;
          }
        }
      },
      onClose: (code) => {
        if (!current()) return;
        this.#generation += 1;
        this.#socket = undefined;
        this.#stopReporting();
        this.#stopWatching();
        if (this.#finished()) return;
        if (refusedWith === 'ticket-refused' || code === 4003) {
          // A ticket spent or expired on the way: one more, fresh, a couple of times.
          this.#ticketRefusals += 1;
          if (this.#ticketRefusals > TICKET_REFUSALS_RETRIED) {
            this.#setStatus({ kind: 'refused', reason: 'ticket-refused' });
            return;
          }
          this.#lose();
          return;
        }
        const oldest = Math.min(...ACCEPTED_PROTOCOL_VERSIONS);
        if ((refusedWith === 'protocol-mismatch' || code === 4001) && this.#protocol > oldest) {
          // An instance on an older version: say hello again in it, at once.
          this.#protocol = oldest;
          void this.#connect();
          return;
        }
        const full =
          refusedWith === 'instance-full' || (refusedWith === undefined && code === 4007);
        if (full && this.#welcomes > 0) {
          // #3770: the room still holds this rider's seat; strangers' sockets
          // filled the instance's spare places a moment before this rejoin.
          // Lost, not refused: tried again with the backoff, inside the window.
          this.#lose();
          return;
        }
        if (refusedWith !== undefined) {
          this.#setStatus({ kind: 'refused', reason: refusedWith });
          return;
        }
        if (FINAL_CLOSE_CODES.has(code)) {
          this.#setStatus({ kind: 'refused', reason: refusalOfCloseCode(code) });
          return;
        }
        this.#lose();
      },
    };
    try {
      this.#socket = link.open(roomId, events, rejoinToken);
    } catch {
      this.#lose();
    }
  }

  /** The connection went, or never came: reconnect after a backoff, unless it has been too long. */
  #lose(): void {
    if (this.#finished()) return;
    const now = this.#options.now();
    this.#lostSince ??= now;
    this.#lostAtWall ??= this.#wallNow();
    if (now - this.#lostSince >= REJOIN_GIVE_UP_MS) {
      this.#setStatus({ kind: 'gone' });
      return;
    }
    if (this.#status.kind !== 'lost') {
      this.#setStatus({ kind: 'lost', since: this.#lostSince });
    }
    const wait = backoffMs(this.#attempt, (this.#options.random ?? Math.random)());
    this.#attempt += 1;
    this.#clearRetry();
    this.#retry = this.#options.timers.setTimeout(() => {
      this.#retry = undefined;
      void this.#connect();
    }, wait);
  }

  #clearRetry(): void {
    if (this.#retry !== undefined) this.#options.timers.clearTimeout(this.#retry);
    this.#retry = undefined;
  }

  #wallNow(): number {
    return (this.#options.wallNow ?? Date.now)();
  }

  /** {@link FRAME_SILENCE_INTERVALS} frame intervals: a frame later than this is a lost link. */
  #silenceBoundMs(): number {
    return FRAME_SILENCE_INTERVALS * this.#frameIntervalMs;
  }

  /**
   * Whether the link looks alive from here, on `wallNow`: no frame is due
   * (none yet on this link, or the race is over), or the newest came within
   * the silence bound.
   */
  #fresh(): boolean {
    if (!this.#heardFrame || this.#finish !== undefined) return true;
    return (
      this.#wallNow() - (this.#heardAtWall ?? Number.NEGATIVE_INFINITY) < this.#silenceBoundMs()
    );
  }

  #frameArrived(): void {
    this.#frameAtMs = this.#options.now();
    this.#heardAtWall = this.#wallNow();
    this.#heardFrame = true;
    if (this.#silenceCheck === undefined) this.#watchSilence(this.#silenceBoundMs());
  }

  /** Look at the frames again in `afterMs`: one timer, moved on rather than reset per frame. */
  #watchSilence(afterMs: number): void {
    this.#silenceCheck = this.#options.timers.setTimeout(() => {
      this.#silenceCheck = undefined;
      this.#checkSilence();
    }, afterMs);
  }

  #checkSilence(): void {
    // A finished race's room sends no more frames: nothing to read.
    if (this.#status.kind !== 'joined' || this.#finish !== undefined) return;
    const bound = this.#silenceBoundMs();
    const quiet = this.#options.now() - this.#frameAtMs;
    if (quiet < bound) {
      this.#watchSilence(bound - quiet);
      return;
    }
    // Hidden, a throttled timer says nothing about the link: look again
    // later, and the return looks at once.
    if (!(this.#options.visible?.() ?? true)) {
      this.#watchSilence(bound);
      return;
    }
    this.#dropLink('silent');
    this.#lose();
  }

  #stopWatching(): void {
    if (this.#silenceCheck !== undefined) this.#options.timers.clearTimeout(this.#silenceCheck);
    if (this.#returnCheck !== undefined) this.#options.timers.clearTimeout(this.#returnCheck);
    this.#silenceCheck = undefined;
    this.#returnCheck = undefined;
  }

  /** Close the current socket as this client's own act: its close event is no longer heard. */
  #dropLink(reason: string): void {
    this.#generation += 1;
    this.#stopReporting();
    this.#stopWatching();
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close(1000, reason);
  }

  /**
   * Back with a dead link — #3750: `gone` if the room has not heard from this
   * rider for longer than it keeps a seat, on the clock that kept running;
   * else a fresh ticket now, the backoff reset, and a give-up that counts the
   * time away.
   */
  #reconnectNow(): void {
    this.#dropLink('returned');
    this.#clearRetry();
    // A lobby or countdown sends no frames, so the last word can be old while the loss is new.
    const since = Math.max(
      this.#heardAtWall ?? Number.NEGATIVE_INFINITY,
      this.#lostAtWall ?? Number.NEGATIVE_INFINITY,
    );
    const away = Number.isFinite(since) ? Math.max(0, this.#wallNow() - since) : 0;
    if (away >= REJOIN_GIVE_UP_MS) {
      this.#setStatus({ kind: 'gone' });
      return;
    }
    this.#attempt = 0;
    const lostAt = this.#options.now() - away;
    this.#lostSince = Math.min(this.#lostSince ?? lostAt, lostAt);
    if (this.#status.kind !== 'lost') this.#setStatus({ kind: 'lost', since: this.#lostSince });
    void this.#connect();
  }

  #startReporting(intervalMs: number): void {
    this.#stopReporting();
    const every = Math.min(intervalMs, KEEPALIVE_INTERVAL_MS);
    const tick = (): void => {
      this.#report();
      this.#reporter = this.#options.timers.setTimeout(tick, every);
    };
    this.#reporter = this.#options.timers.setTimeout(tick, every);
  }

  #stopReporting(): void {
    if (this.#reporter !== undefined) this.#options.timers.clearTimeout(this.#reporter);
    this.#reporter = undefined;
  }

  /**
   * The rider's draft strength, said to the room when it is not what the room
   * holds for the seat (#4591, #4602) — or will, once the newest strength
   * said on this link is heard: before the report, on the report's own timer.
   * Said is not held: {@link #draftStrengthHeard} decides that.
   */
  #sayDraftStrength(): void {
    const wanted = this.#draftStrength;
    const unheard = this.#draftStrengthUnheard;
    const newest = unheard[unheard.length - 1];
    if (wanted === undefined || wanted === (newest?.percent ?? this.#draftStrengthHeld)) return;
    if (this.draftStrength()?.adjustable !== true) return;
    this.#sequence += 1;
    const sequence = this.#sequence;
    const said = this.#send({
      type: 'draft-strength',
      sequence,
      atMs: Math.max(0, Math.round(this.#options.now())),
      percent: wanted,
    });
    if (!said) return;
    // One entry a figure, so the list is bounded by the figures there are.
    this.#draftStrengthUnheard = [
      ...unheard.filter((earlier) => earlier.percent !== wanted),
      { sequence, percent: wanted },
    ];
  }

  /**
   * A frame's `ackSequence` — #4602: the room admitted a report with that
   * number on this link, so it had every strength said before that report.
   * The newest of them is what the room holds for the seat.
   */
  #draftStrengthHeard(ackSequence: number | undefined): void {
    if (ackSequence === undefined) return;
    const unheard = this.#draftStrengthUnheard;
    const heard = unheard.filter((said) => said.sequence < ackSequence);
    const newest = heard[heard.length - 1];
    if (newest === undefined) return;
    this.#draftStrengthHeld = newest.percent;
    this.#draftStrengthUnheard = unheard.filter((said) => said.sequence >= ackSequence);
  }

  #report(): void {
    this.#sayDraftStrength();
    const sample = this.#options.sample();
    const power = sample.powerWatts;
    const cadence = sample.cadenceRpm;
    this.#sequence += 1;
    this.#send({
      type: 'report',
      sequence: this.#sequence,
      atMs: Math.max(0, Math.round(this.#options.now())),
      powerWatts: power !== undefined && Number.isFinite(power) && power > 0 ? power : 0,
      ...(cadence !== undefined && Number.isFinite(cadence) && cadence >= 0
        ? { cadenceRpm: Math.min(cadence, 255) }
        : {}),
    });
  }

  /** A lap race's frame, kept for {@link lapRace}: only the riders that carry the four slots. */
  #keepLapFrame(frame: Frame): void {
    const riders = new Map<number, RoomLapRider>();
    for (const rider of frame.riders) {
      if (
        rider.raceOffsetCentimetres === undefined ||
        rider.lane === undefined ||
        rider.held === undefined ||
        rider.lapsDone === undefined
      ) {
        continue;
      }
      riders.set(rider.riderId, {
        effortMetres: rider.decimetres / 10,
        raceOffsetMetres: rider.raceOffsetCentimetres / 100,
        lane: rider.lane,
        held: rider.held,
        lapsDone: rider.lapsDone,
      });
    }
    this.#lapFrame = {
      tick: frame.tick,
      atLocalMs: this.#options.now(),
      ackSequence: frame.ackSequence,
      riders,
      events: frame.itemEvents ?? [],
    };
  }

  /** Send `message`; `false` when nothing went (no socket, or the encoder refused it). */
  #send(message: ClientMessage): boolean {
    const socket = this.#socket;
    if (socket === undefined) return false;
    try {
      socket.send(encodeMessage(message));
      return true;
    } catch {
      // A value the encoder refuses (a power past the protocol's bound): the
      // room coasts the rider for that report, which is rule 1 anyway.
      return false;
    }
  }
}
