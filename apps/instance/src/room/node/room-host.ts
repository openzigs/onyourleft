// SPDX-License-Identifier: AGPL-3.0-or-later

import { encodeMessage, MAXIMUM_MESSAGE_BYTES, type ItemEvent } from '@onyourleft/protocol';
import type { WebSocket } from 'ws';

import {
  closeFrames,
  FAILED,
  HELLO_EXPECTED,
  REFUSAL_CLOSE,
  TOO_SLOW,
  TRY_AGAIN,
  type CloseFrame,
} from '../close-codes.ts';
import {
  createRoom,
  type Admission,
  type ConnectionId,
  type Outbound,
  type Room,
  type RoomPhase,
  type RoomView,
} from '../core/room.ts';
import type { RoomSettings } from '../core/settings.ts';
import type { RaceStarter } from '../room-plan.ts';

/**
 * The room core (#779) mounted on Node and `ws` — the self-host adapter,
 * [#780](https://github.com/openzigs/onyourleft/issues/780), ADR 0037 D-2's
 * first. One {@link RoomHost} is one room worker's rooms: every socket the
 * router handed this process, every room those sockets are in, and each
 * room's tick.
 *
 * ```text
 * a socket's text ─▶ (a hello: ask the HTTP process for the ticket, once) ─▶ room.receive ─┐
 * a socket closes ─▶ room.disconnect                                                        ├─▶ send / close
 * the tick timer  ─▶ room.tick ─────────────────────────────────────────────────────────────┘
 * ```
 *
 * The core is mounted **unchanged**, as the Durable Object adapter mounts it,
 * and `../conformance.test.ts` holds both to the core byte for byte.
 *
 * ## A ticket is looked up once, at hello, in another process
 *
 * The ticket book is the HTTP process's (`auth/tickets.ts`, minted by
 * `POST /v1/rooms/{roomId}/ticket`), and the room core's admission is
 * synchronous. So a hello is held while {@link HostOptions.admit} asks for
 * the ticket — one IPC round trip — and the room is then handed the answer:
 * its admission reads the one it was given and spends it. Everything the same
 * socket sends meanwhile waits behind the hello, in order; nothing else in
 * the room waits at all. A report never costs a round trip.
 *
 * ## Backpressure: a client that stops reading is let go
 *
 * `ws` never blocks a send; what a client does not read waits in its socket's
 * buffer, in THIS process's memory. After every send the host reads the
 * socket's `bufferedAmount`, and past {@link HostOptions.maxBufferedBytes} it
 * terminates the socket (its bytes cannot drain, so a close frame could not
 * reach it either) and tells the room the rider dropped — a held seat,
 * coasting, rejoinable (ADR 0028 D-2 rule 1). The tick for everybody else is
 * never waited on: it is one synchronous call and a write per socket.
 *
 * ## Keepalive — the tunnel closes an idle socket
 *
 * Every {@link HostOptions.pingIntervalMs} each socket is sent a WebSocket
 * protocol ping, which keeps a quiet lobby's socket alive through a proxy that
 * closes idle connections (Cloudflare's tunnel, ADR 0037 D-8.1: the host's
 * own ping, beside the client's). A socket that has not answered the previous
 * ping — no pong and no message — for two pings running is terminated as
 * dead: one missed answer is a busy moment, two is a peer that has gone.
 *
 * ## An instance's ceilings — #3749
 *
 * A socket that is not seated within {@link HostOptions.helloDeadlineMs} is
 * closed `1008 hello-expected`, so a socket ceiling is spent on riders and
 * not on connections that never say who they are. The instance's ceiling on
 * riders seated is asked through {@link HostOptions.seatCeiling} beside the
 * ticket — the same round trip — and the room core asks the answer only for a
 * NEW seat (`core/room.ts` §`MayTakeSeat`), so a rider rejoining the seat they
 * hold is never refused by it. A socket the router took past its socket
 * ceiling (`probation`) is seated only as such a rejoin. Every change in this
 * host's seats is told to {@link HostOptions.onSeats}, which is how the router
 * counts them.
 *
 * ## Results
 *
 * A race rider's result is final once they cross the line or run out of
 * rejoin window, and it is handed to {@link HostOptions.onResult} THEN, not at
 * the end of the race — so a shutdown mid-race loses nothing already final.
 * Room workers never open the database (ADR 0037 D-5); the HTTP process
 * writes it.
 */

/** A timer, as `setTimeout` gives one. */
export type TimerHandle = ReturnType<typeof setTimeout>;

export interface HostOptions {
  /** The rooms' time, in milliseconds. `Date.now` in production. */
  readonly now: () => number;
  /**
   * Run `fn` after `delayMs` of ROOM time. `setTimeout` in production; a test
   * may run the rooms' clock faster than the wall's.
   */
  readonly setTimer?: (fn: () => void, delayMs: number) => TimerHandle;
  readonly clearTimer?: (handle: TimerHandle) => void;
  /**
   * The ticket's admission, looked up once per hello, and the socket that said
   * it. `undefined` refuses it, and a rejection is `TRY_AGAIN`.
   */
  readonly admit: (
    roomId: string,
    ticket: string,
    socketId: string,
  ) => Promise<Admission | undefined>;
  /** A rider's final result: they finished, or did not and cannot come back. */
  readonly onResult?: (roomId: string, result: RoomResult) => void;
  /**
   * A rider breached a plausibility ceiling (#789, ADR 0028 D-2 rule 3): a
   * flag is a report the room files. Once per rider and ceiling, as it is
   * first breached: a flag is never cleared, so it is never filed twice.
   */
  readonly onFlag?: (roomId: string, flag: RoomFlagRaised) => void;
  /**
   * A race has left its lobby. From here it can never be opened again as a
   * lobby — not after it finishes, and not after the instance restarts in the
   * middle of it (#807: an interrupted race does not resume). The HTTP
   * process records it, as the Durable Object keeps its `left-lobby` marker.
   */
  readonly onRaceStarted?: (roomId: string) => void;
  /**
   * A race is over — every rider across the line or out of it (#785). Its
   * result may be read from here, and not before: ADR 0028 D-7.7's "after the
   * race is decided", held by the instance rather than only by the client.
   */
  readonly onRaceFinished?: (roomId: string) => void;
  /**
   * A room has closed and holds no socket: forget where it was placed. `phase`
   * says whether it is over — `finished` (a race) or `closed` (a group ride
   * past its empty grace) — or only emptied in its lobby, which a later
   * socket opens again (#784: only a room that is over lets its route go).
   */
  readonly onRoomClosed?: (roomId: string, phase: RoomPhase) => void;
  /**
   * The room closed a socket for a protocol reason (#1400): `reason` is the
   * close frame's (`close-codes.ts`) — `hello-expected`, a refusal, `replaced`
   * or `too-slow` — and `count` how many sockets this room has closed for it
   * so far, this one included. Counts only: no athlete, no name, no ticket.
   */
  readonly onProtocolClose?: (roomId: string, reason: string, count: number) => void;
  /**
   * Handling what one socket sent, or its closing, threw (#5130). That socket
   * is closed `1011 failed`, and the host goes on for every other.
   */
  readonly onFailure?: (error: unknown) => void;
  /**
   * A lap race's item event on a tick (#1909), once for the room — the event
   * every connected rider's frame carries: a rider id, what happened and an
   * item key. Nothing else about a rider, and never a place.
   */
  readonly onItemEvent?: (roomId: string, event: ItemEvent) => void;
  /** A socket this host held has closed, however it closed. */
  readonly onSocketClosed?: (socketId: string) => void;
  /**
   * The instance's ceiling on riders seated (#3749), or none. Asked once per
   * hello, beside its ticket.
   */
  readonly seatCeiling?: SeatCeiling;
  /** This host's seats changed (#3749): how many are on the road, and how many of those are held. */
  readonly onSeats?: (seats: SeatCounts) => void;
  /**
   * A socket was welcomed, by the ticket its last {@link admit} was asked for.
   * The router frees the probation place it may hold (#3793). Told AFTER
   * {@link onSeats} has said the seat is no longer held (#3810's review): told
   * first, the router had a place free and the old count of held seats, and
   * took one socket too many in between.
   */
  readonly onSocketSeated?: (socketId: string, roomId: string, athleteId: string) => void;
  /**
   * Wall milliseconds a socket has to be seated in before it is closed
   * `1008 hello-expected` (#3749). {@link DEFAULT_HELLO_DEADLINE_MS}; `0` sets none.
   */
  readonly helloDeadlineMs?: number;
  /**
   * Wall milliseconds a socket the room closed has to answer the close before
   * it is terminated (#3749's review). {@link DEFAULT_CLOSE_GRACE_MS}.
   */
  readonly closeGraceMs?: number;
  /** Unsent bytes past which a client is terminated. {@link DEFAULT_MAXIMUM_BUFFERED_BYTES}. */
  readonly maxBufferedBytes?: number;
  /** How often each socket is pinged, in wall milliseconds. `0` sends no ping. */
  readonly pingIntervalMs?: number;
  /**
   * `true` when a test fires the ticks itself (the conformance script): no
   * tick timer is ever set. Production leaves it unset.
   */
  readonly driven?: boolean;
  /** Called once a socket's message or close has been handled: tests wait on it. */
  readonly onHandled?: (roomId: string, connection: ConnectionId) => void;
}

export interface RoomResult {
  readonly athleteId: string;
  /** Milliseconds from the start to the line, or `null` for a rider who did not finish. */
  readonly finishMs: number | null;
  readonly flags: number;
  /**
   * Where they finished, 1 first, from the room's own finish order — or
   * `null` for a rider who did not (#785). Kept so that a rider who later
   * erases their account leaves a gap the others' results show as "a rider",
   * with nothing of theirs in it.
   */
  readonly place: number | null;
  /** Mean power over the race per kilogram of declared mass (ruling Q17), or `null`. */
  readonly wattsPerKilogram: number | null;
  /** The durations of every plausibility ceiling breached, shortest first (#785). */
  readonly flaggedDurationsSeconds: readonly number[];
}

/** A plausibility flag a room raised (#789): whose, which ceiling, and when. Never a power trace. */
export interface RoomFlagRaised {
  readonly athleteId: string;
  readonly durationSeconds: number;
  readonly ceilingWattsPerKilogram: number;
  /** The room's tick when the host saw it. */
  readonly tick: number;
}

/**
 * One room this host holds, as the owner's Operate area is told of it
 * (#2612): its id, where it is, and the athletes in it — those connected, or
 * dropped inside their rejoin window, or across a race's line. **Never** a
 * rider's distance, speed, power, flags or result: the summary is built from
 * those three fields alone, so nothing else of a seat can cross the IPC.
 */
export interface HostedRoomSummary {
  readonly roomId: string;
  readonly phase: RoomPhase;
  readonly athleteIds: readonly string[];
}

/**
 * An instance's ceiling on riders seated across every room it runs (#3749),
 * as one host asks it. The router answers for the whole instance
 * (`router.ts`), counting each host's seats as {@link HostOptions.onSeats}
 * reports them and every `true` it gave out until it is released, so two
 * hellos on two workers at once cannot both take the last seat.
 */
export interface SeatCeiling {
  /** Whether a NEW seat may be taken now. A `true` is held for this host until {@link release}. */
  take(roomId: string): Promise<boolean>;
  /**
   * The hello a `take` answered `true` for has been handled; the seat it took,
   * if it took one, was in the count {@link HostOptions.onSeats} was told first.
   */
  release(): void;
}

/** A host's seats on the road: connected or held, and how many of them are held (#3749). */
export interface SeatCounts {
  readonly seated: number;
  readonly held: number;
  /** Whose the held seats are (#3793): a room id and an athlete id each, in room order. */
  readonly holders: readonly (readonly [roomId: string, athleteId: string])[];
  /** How many are on the road in each room that has any (#5131), in room order. */
  readonly rooms: readonly (readonly [roomId: string, seated: number])[];
}

/** Which seat a room's rider is, and the room's tick now (#789): what a report from the room names. */
export interface RoomSeat {
  readonly athleteId: string;
  readonly tick: number;
}

/**
 * Every race rider whose result is final in `view` — they crossed the line or
 * did not finish — as the result the HTTP process stores (#780, #785): the
 * place from the room's own finish order, and the figures the race publishes.
 */
export function finalResults(view: RoomView, frameIntervalMs: number): RoomResult[] {
  return view.seats.flatMap((seat): RoomResult[] => {
    if (seat.state !== 'finished' && seat.state !== 'dnf') return [];
    return [
      {
        athleteId: seat.athleteId,
        finishMs:
          seat.finishedAtTicks === null ? null : Math.round(seat.finishedAtTicks * frameIntervalMs),
        flags: seat.flags,
        place: seat.state === 'finished' ? view.finishOrder.indexOf(seat.riderId) + 1 : null,
        wattsPerKilogram: seat.wattsPerKilogram,
        flaggedDurationsSeconds: seat.flaggedDurationsSeconds,
      },
    ];
  });
}

/**
 * About twenty-five seconds of a 100-rider room's frames (~10 KB each at
 * 1 Hz, `@onyourleft/protocol`'s frame-size test) — room enough for a phone
 * changing network to catch up, and small enough that a thousand stalled
 * sockets hold 256 MB, not gigabytes. ⚠️ The author's choice, stated so an
 * operator can see it; #792's load run is what would move it.
 */
export const DEFAULT_MAXIMUM_BUFFERED_BYTES = 256 * 1024;

/**
 * Twenty-five seconds: under ADR 0037 D-8.1's thirty-second client ping, and
 * a quarter of the ~100 s idle timeout reported for Cloudflare's proxy — #807
 * records the timeout actually observed through the owner's tunnel.
 */
export const DEFAULT_PING_INTERVAL_MS = 25_000;

/**
 * Ten seconds for a socket to be seated (#3749): a client says hello as its
 * socket opens and the ticket is one local round trip, so a socket still
 * unseated after this is not a rider. ⚠️ The author's number.
 */
export const DEFAULT_HELLO_DEADLINE_MS = 10_000;

/**
 * One second for a peer to answer a close the room sent (#3749's review), as
 * the router gives a refused upgrade. ⚠️ `ws` alone waits thirty seconds for
 * a peer that never answers, and the router counts the socket until then — so
 * a socket closed at its hello deadline went on holding a place under the
 * socket ceiling long after it was "let go".
 */
export const DEFAULT_CLOSE_GRACE_MS = 1_000;

/** How many tick latenesses a host keeps for its percentiles: ten minutes of one room. */
const LATENESS_SAMPLES = 600;

interface Connection {
  readonly id: ConnectionId;
  readonly socketId: string;
  readonly socket: WebSocket;
  /** The room closed it: its later `close` event is not a rider dropping. */
  closedByRoom: boolean;
  /** Terminated or gone: nothing more is sent to it. */
  gone: boolean;
  /** Everything this socket sent is handled in order through this chain. */
  chain: Promise<void>;
  /** Pings sent since it last answered one or sent anything. */
  unanswered: number;
  /** Handling something it sent failed (#5130): it is closing, and nothing more it sends is read. */
  failed: boolean;
  /** Messages sent to it, closes included: tests compare it with what arrived. */
  sent: number;
  /** The room has welcomed it (#3749): its hello deadline is met. */
  seated: boolean;
  /** Taken past the instance's socket ceiling (#3749): seated only as a rejoin. */
  readonly probation: boolean;
  /** The hello deadline's timer, until it is seated or gone. */
  deadline: TimerHandle | undefined;
  /** It has sent a hello (#3749's review): it is not evicted while that is answered. */
  greeting: boolean;
}

interface HostedRoom {
  readonly roomId: string;
  readonly settings: RoomSettings;
  /** Who may start it, from the plan it was opened with: `room-plan.ts` §`RaceStarter`. */
  readonly startedBy: RaceStarter;
  readonly room: Room;
  readonly connections: Map<ConnectionId, Connection>;
  nextConnection: number;
  /** Admissions fetched for a hello, spent by the room's own admission. */
  readonly admitted: Map<string, Admission | undefined>;
  /** Whose admission the core spent last: who a welcome it says in the same call is to (#5131). */
  lastAdmitted: string | undefined;
  /** The socket each athlete was last seated by (#5131): which seat a {@link RoomHost.giveUp} means. */
  readonly seatedBy: Map<string, string>;
  timer: TimerHandle | undefined;
  nextTickAtMs: number | undefined;
  /** Athletes whose result has been handed on. */
  readonly reported: Set<string>;
  /** `athlete:duration` of every flag handed on (#789). */
  readonly flagged: Set<string>;
  raceStarted: boolean;
  raceFinished: boolean;
  /** How many sockets this room has closed, by close reason (#1400). */
  readonly closes: Map<string, number>;
  /** The owner ended it (#2612): it never ticks again, and is let go already. */
  ended: boolean;
  /** What the core's `MayTakeSeat` answers for the hello being handled now (#3749). */
  mayTakeSeat: boolean;
}

export interface HostMetrics {
  readonly rooms: number;
  readonly connectedRiders: number;
  /** Milliseconds a tick ran after it was due: the 50th and 99th percentiles, or `null` before any tick. */
  readonly tickLatenessP50Ms: number | null;
  readonly tickLatenessP99Ms: number | null;
  readonly refusals: Readonly<Record<string, number>>;
}

/** Whether `athleteId` may start `hosted`'s race: {@link RoomHost.start}. */
function mayStart(hosted: HostedRoom, athleteId: string): boolean {
  if (hosted.startedBy !== 'any-seated-rider' && hosted.startedBy.creator !== athleteId) {
    return false;
  }
  return hosted.room
    .view()
    .seats.some((seat) => seat.athleteId === athleteId && seat.state === 'connected');
}

function isTicking(phase: RoomPhase): boolean {
  return phase === 'countdown' || phase === 'running';
}

/** The ticket a text carries if it is a hello, without deciding anything else about it. */
function helloTicket(text: string): string | undefined {
  if (text.length > MAXIMUM_MESSAGE_BYTES) return undefined;
  try {
    const parsed = JSON.parse(text) as { type?: unknown; ticket?: unknown };
    return parsed.type === 'hello' && typeof parsed.ticket === 'string' ? parsed.ticket : undefined;
  } catch {
    return undefined;
  }
}

function percentile(sorted: readonly number[], share: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? null;
}

export class RoomHost {
  readonly #options: HostOptions;
  readonly #rooms = new Map<string, HostedRoom>();
  readonly #lateness: number[] = [];
  readonly #refusals = new Map<string, number>();
  readonly #pinger: TimerHandle | undefined;
  /** The seats last told to {@link HostOptions.onSeats}: the count, the rooms and the holders, as JSON. */
  #toldSeats = '[0,[],[]]';
  /** Each room's seats on the road, as `#reportSeats` last counted them. */
  readonly #roomSeats = new Map<string, Omit<SeatCounts, 'rooms'>>();
  /** Sockets welcomed since the seats were last counted: told once they are. */
  readonly #seatedSockets: (readonly [socketId: string, roomId: string, athleteId: string])[] = [];
  #stopping = false;

  constructor(options: HostOptions) {
    this.#options = options;
    const interval = options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
    if (interval > 0) {
      this.#pinger = setInterval(() => this.#ping(), interval);
      this.#pinger.unref();
    }
  }

  /**
   * Takes a socket the router placed here, for room `roomId` with these settings.
   *
   * `startedBy` is read from the plan that OPENS the room and kept for its
   * life; a room with no plan behind it (the conformance script, a test) has
   * no creator, so any seated rider may start it.
   *
   * ⚠️ `started` is the router's word that the room is a race that has left
   * its lobby (#897). Such a room is JOINED here only if this host still
   * holds it. The router forgets where a room is placed only when this
   * host's `room-closed` reaches it, so a rejoin sent while that message is
   * in flight lands on a host that has let the room go — and opening it
   * again would open a lobby for a race that has already finished. It is
   * refused `room-closed` instead, as the router refuses a started race no
   * worker holds.
   *
   * `probation` is the router's word that it took this socket past the
   * instance's socket ceiling (#3749): it is seated only if its hello rejoins
   * a seat its athlete holds, and otherwise refused `instance-full`.
   */
  accept(
    roomId: string,
    settings: RoomSettings,
    socket: WebSocket,
    socketId: string,
    started = false,
    startedBy: RaceStarter = 'any-seated-rider',
    voiceInvite?: string,
    probation = false,
  ): void {
    if (this.#stopping) {
      // #3841: an `error` nobody listens for is thrown, and in a worker that
      // ends it before it hands over its results or sends its other closes.
      socket.on('error', () => undefined);
      socket.close(1001, 'server-stopping');
      return;
    }
    if (started && !this.#rooms.has(roomId)) {
      this.#count('room-closed');
      socket.on('error', () => undefined);
      socket.on('close', () => this.#options.onSocketClosed?.(socketId));
      socket.send(encodeMessage({ type: 'refuse', reason: 'room-closed' }));
      const frame = REFUSAL_CLOSE['room-closed'];
      this.#closeSocket(socket, frame.code, frame.reason);
      return;
    }
    const hosted = this.#rooms.get(roomId) ?? this.#open(roomId, settings, startedBy);
    // #875: the newest plan's voice link, which this socket's welcome says —
    // and, if it changed, the riders already here are told it (#876).
    this.#apply(hosted, hosted.room.setVoiceInvite(voiceInvite));
    const connection: Connection = {
      id: hosted.nextConnection,
      socketId,
      socket,
      closedByRoom: false,
      gone: false,
      chain: Promise.resolve(),
      unanswered: 0,
      failed: false,
      sent: 0,
      seated: false,
      probation,
      deadline: undefined,
      greeting: false,
    };
    hosted.nextConnection += 1;
    hosted.connections.set(connection.id, connection);
    const deadlineMs = this.#options.helloDeadlineMs ?? DEFAULT_HELLO_DEADLINE_MS;
    if (deadlineMs > 0) {
      connection.deadline = setTimeout(() => this.#missedDeadline(hosted, connection), deadlineMs);
      connection.deadline.unref();
    }
    socket.on('message', (data, isBinary) => {
      connection.unanswered = 0;
      // The protocol is text; a binary frame is not a message and is dropped,
      // as a malformed report from a rider is (and as the Durable Object does).
      if (isBinary) return;
      const text = (data as Buffer).toString('utf8');
      if (!connection.seated && helloTicket(text) !== undefined) connection.greeting = true;
      connection.chain = connection.chain
        .then(() => this.#receive(hosted, connection, text))
        .catch((error: unknown) => this.#failed(hosted, connection, error));
    });
    socket.on('pong', () => {
      connection.unanswered = 0;
    });
    socket.on('error', () => {
      // A socket error is followed by its close; the close is what is handled.
    });
    socket.on('close', () => {
      connection.chain = connection.chain
        .then(() => this.#closed(hosted, connection))
        .catch((error: unknown) => this.#options.onFailure?.(error));
    });
  }

  /**
   * Something `connection` sent could not be handled (#5130). Nothing else
   * catches it, and an error nobody catches ends the worker and every room in
   * it, so the one socket is closed instead. Its seat goes as any dropped
   * rider's does, when its close arrives.
   */
  #failed(hosted: HostedRoom, connection: Connection, error: unknown): void {
    this.#options.onFailure?.(error);
    connection.failed = true;
    if (connection.gone) return;
    connection.sent += 1;
    this.#closeSocket(connection.socket, FAILED.code, FAILED.reason);
    this.#count(FAILED.reason);
    this.#protocolClose(hosted, FAILED.reason);
  }

  /**
   * Starts a race's countdown. With `athleteId`, only if that athlete may
   * start it and has a connected seat in it.
   *
   * **Who may start a race — the owner's ruling of 2026-09-30: the room's
   * creator.** A rider's room (#784) is started by the athlete who made it,
   * seated and connected in it, and by nobody else; a room an operator opened,
   * which has no creator, by any rider seated and connected in it
   * (`room-plan.ts` §`RaceStarter`). ⚠️ **It reverses #785's first rule** —
   * "any rider seated and connected, because a room has no leader (ADR 0028
   * D-7.2)" — and a reviewer who remembers that is reading the old file.
   * Starting directs nobody's ride once it has begun: every rider still rides
   * their own power on the same road, and the creator has no other power in
   * it.
   */
  start(roomId: string, athleteId?: string): boolean {
    const hosted = this.#rooms.get(roomId);
    if (hosted === undefined) return false;
    if (athleteId !== undefined && !mayStart(hosted, athleteId)) return false;
    this.#call(hosted, (room) => room.start(this.#options.now()));
    return true;
  }

  /**
   * Takes `athleteId` out of `roomId` for its life (#789): `room.ts`
   * §`remove`. `false` when this host does not hold the room.
   */
  remove(roomId: string, athleteId: string): boolean {
    const hosted = this.#rooms.get(roomId);
    if (hosted === undefined) return false;
    this.#call(hosted, (room) => room.remove(athleteId, this.#options.now()));
    return true;
  }

  /**
   * `athleteId` has a seat in another room now (#5131): `room.ts` §`giveUp`.
   * Only the seat `socketId` was seated in: one taken since, by a rider who
   * came straight back, is newer than what is being said.
   */
  giveUp(roomId: string, athleteId: string, socketId: string): void {
    const hosted = this.#rooms.get(roomId);
    if (hosted?.seatedBy.get(athleteId) !== socketId) return;
    this.#call(hosted, (room) => room.giveUp(athleteId, this.#options.now()));
  }

  /** Closes the seated socket `socketId`, whose session has ended: `room.ts` §`end`. */
  disconnect(socketId: string): void {
    for (const hosted of this.#rooms.values()) {
      for (const connection of hosted.connections.values()) {
        if (connection.socketId !== socketId || connection.gone) continue;
        this.#call(hosted, (room) => room.end(connection.id, this.#options.now()));
        return;
      }
    }
  }

  /**
   * `roomId`'s voice link is now `invite` (#876): every rider connected to it
   * is told, but `withheldFrom`. `false` when this host does not hold the room.
   */
  setVoiceInvite(roomId: string, invite: string | undefined, withheldFrom?: string): boolean {
    const hosted = this.#rooms.get(roomId);
    if (hosted === undefined) return false;
    this.#apply(hosted, hosted.room.setVoiceInvite(invite, withheldFrom));
    return true;
  }

  /** The athlete in seat `riderId` of `roomId`, and the room's tick now (#789). */
  seatOf(roomId: string, riderId: number): RoomSeat | undefined {
    const view = this.#rooms.get(roomId)?.room.view();
    const seat = view?.seats.find((each) => each.riderId === riderId);
    return view === undefined || seat === undefined
      ? undefined
      : { athleteId: seat.athleteId, tick: view.tick };
  }

  /**
   * Every room this host holds, for the owner's Operate area (#2612): its id,
   * its phase, and who is in it ({@link HostedRoomSummary}). Reads nothing a
   * rider sent but the seat they hold.
   */
  summaries(): HostedRoomSummary[] {
    return [...this.#rooms.values()].map((hosted) => {
      const view = hosted.room.view();
      return {
        roomId: hosted.roomId,
        phase: view.phase,
        athleteIds: view.seats.filter((seat) => seat.state !== 'dnf').map((seat) => seat.athleteId),
      };
    });
  }

  /**
   * The owner ended `roomId` (#2612): every socket in it is sent `refuse
   * room-closed` and closed `4005 room-closed` (`close-codes.ts`), the room
   * stops ticking, and it is let go at once — {@link HostOptions.onRoomClosed}
   * with the phase it was in. Every result already final was handed on when it
   * became final, as {@link stop} keeps them; a race rider still on the road
   * has none, as after a shutdown. A later socket for it is the router's to
   * refuse: the instance's record says the room is over. `false` when this
   * host does not hold it.
   *
   * ⚠️ It sends nothing to any rider's trainer, and cannot: a room has no way
   * to (`core/room.ts`). A rider in a workout rides on, on their own.
   */
  end(roomId: string): boolean {
    const hosted = this.#rooms.get(roomId);
    if (hosted === undefined) return false;
    hosted.ended = true;
    this.#stopTimer(hosted);
    const frame = REFUSAL_CLOSE['room-closed'];
    for (const connection of hosted.connections.values()) {
      if (connection.gone) continue;
      connection.closedByRoom = true;
      connection.gone = true;
      connection.sent += 2;
      connection.socket.send(encodeMessage({ type: 'refuse', reason: 'room-closed' }));
      this.#closeSocket(connection.socket, frame.code, frame.reason);
      this.#count(frame.reason);
      this.#protocolClose(hosted, frame.reason);
    }
    const phase = hosted.room.view().phase;
    this.#rooms.delete(roomId);
    this.#options.onRoomClosed?.(roomId, phase);
    this.#reportSeats(hosted);
    return true;
  }

  /** Whether this host holds `roomId`: a socket opened it and it has not been let go. */
  holds(roomId: string): boolean {
    return this.#rooms.has(roomId);
  }

  /**
   * The router needs `socketId`'s place under the socket ceiling for a rider
   * who may be rejoining a held seat (#3749's review): it is sent `refuse
   * instance-full` and closed `4007`, unless it is seated or its hello is
   * being answered — a rejoin in progress is never evicted. `false` when it
   * was left alone, or this host does not hold it.
   */
  evict(socketId: string): boolean {
    for (const hosted of this.#rooms.values()) {
      for (const connection of hosted.connections.values()) {
        if (connection.socketId !== socketId) continue;
        if (connection.seated || connection.greeting || connection.gone) return false;
        const frame = REFUSAL_CLOSE['instance-full'];
        connection.closedByRoom = true;
        connection.gone = true;
        connection.sent += 2;
        connection.socket.send(encodeMessage({ type: 'refuse', reason: 'instance-full' }));
        this.#closeSocket(connection.socket, frame.code, frame.reason);
        this.#count(frame.reason);
        this.#protocolClose(hosted, frame.reason);
        return true;
      }
    }
    return false;
  }

  /** One tick of `roomId` now — what the timer does, and what a driven test does itself. */
  tick(roomId: string): void {
    const hosted = this.#rooms.get(roomId);
    if (hosted !== undefined) this.#tick(hosted, undefined);
  }

  /** Where a room is, for a test or a status line. */
  view(roomId: string) {
    return this.#rooms.get(roomId)?.room.view();
  }

  /** How many messages (closes included) each connection of a room has been sent. */
  sentCounts(roomId: string): ReadonlyMap<ConnectionId, number> {
    const hosted = this.#rooms.get(roomId);
    return new Map([...(hosted?.connections ?? [])].map(([id, c]) => [id, c.sent]));
  }

  /** Forgets every tick lateness so far: the next percentiles are of a window that starts now. */
  resetTickLateness(): void {
    this.#lateness.length = 0;
  }

  metrics(): HostMetrics {
    const sorted = [...this.#lateness].sort((a, b) => a - b);
    let riders = 0;
    for (const hosted of this.#rooms.values()) {
      for (const seat of hosted.room.view().seats) if (seat.state === 'connected') riders += 1;
    }
    return {
      rooms: this.#rooms.size,
      connectedRiders: riders,
      tickLatenessP50Ms: percentile(sorted, 0.5),
      tickLatenessP99Ms: percentile(sorted, 0.99),
      refusals: Object.fromEntries(this.#refusals),
    };
  }

  /**
   * The instance is stopping: every socket is closed `1001 server-stopping`,
   * no room ticks again, and a race in progress is not resumed — its results
   * already final were handed on when they became final. Resolves once every
   * socket has closed, or after `graceMs`.
   */
  async stop(frame: CloseFrame, graceMs = 2_000): Promise<void> {
    this.#stopping = true;
    if (this.#pinger !== undefined) clearInterval(this.#pinger);
    const closing: Promise<void>[] = [];
    for (const hosted of this.#rooms.values()) {
      this.#stopTimer(hosted);
      for (const connection of hosted.connections.values()) {
        if (connection.gone) continue;
        connection.closedByRoom = true;
        closing.push(
          new Promise((done) => {
            connection.socket.once('close', () => done());
          }),
        );
        connection.socket.close(frame.code, frame.reason);
      }
    }
    let timer: TimerHandle | undefined;
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((done) => {
        timer = setTimeout(done, graceMs);
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
    for (const hosted of this.#rooms.values()) {
      for (const connection of hosted.connections.values()) connection.socket.terminate();
    }
  }

  #open(roomId: string, settings: RoomSettings, startedBy: RaceStarter): HostedRoom {
    const admitted = new Map<string, Admission | undefined>();
    const hosted: HostedRoom = {
      roomId,
      settings,
      startedBy,
      // The core's admission is synchronous; the answer was fetched before the
      // hello reached it (`#receive`), and is spent here.
      room: createRoom(
        settings,
        (ticket) => {
          const admission = admitted.get(ticket);
          admitted.delete(ticket);
          hosted.lastAdmitted = admission?.athleteId;
          return admission;
        },
        // #3749: the answer fetched beside the ticket, for this hello only.
        () => hosted.mayTakeSeat,
      ),
      connections: new Map(),
      nextConnection: 1,
      admitted,
      lastAdmitted: undefined,
      seatedBy: new Map(),
      timer: undefined,
      nextTickAtMs: undefined,
      reported: new Set(),
      flagged: new Set(),
      raceStarted: false,
      raceFinished: false,
      closes: new Map(),
      ended: false,
      mayTakeSeat: true,
    };
    this.#rooms.set(roomId, hosted);
    return hosted;
  }

  async #receive(hosted: HostedRoom, connection: Connection, text: string): Promise<void> {
    if (connection.gone || connection.failed) return;
    const ticket = helloTicket(text);
    const ceiling = this.#options.seatCeiling;
    // #3749: with no ceiling a new seat is the room's to give; with one, only
    // if the instance said so for this very hello; on probation, never.
    let granted = false;
    let unread = false;
    if (ticket !== undefined && !hosted.admitted.has(ticket)) {
      const [admission, grant] = await Promise.all([
        this.#options.admit(hosted.roomId, ticket, connection.socketId).catch(() => {
          unread = true;
          return undefined;
        }),
        ceiling === undefined || connection.probation
          ? Promise.resolve(false)
          : ceiling.take(hosted.roomId).catch(() => false),
      ]);
      hosted.admitted.set(ticket, admission);
      granted = grant;
    }
    try {
      if (unread && !connection.seated) {
        this.#closeUnseated(hosted, connection, TRY_AGAIN);
      } else if (!connection.gone) {
        hosted.mayTakeSeat = !connection.probation && (ceiling === undefined || granted);
        this.#call(hosted, (room) => room.receive(connection.id, text, this.#options.now()));
      }
    } finally {
      hosted.mayTakeSeat = true;
      connection.greeting = false;
      // The seat it took is in the count told above; only now is the grant
      // given back — and given back whatever happened, the socket gone during
      // the lookup or the call thrown, or the ceiling would shrink for good.
      if (granted) ceiling?.release();
      // An admission the room did not spend (the socket was already seated) is dropped.
      if (ticket !== undefined) hosted.admitted.delete(ticket);
    }
    this.#options.onHandled?.(hosted.roomId, connection.id);
  }

  /** #3749: a socket not seated by its deadline is not a rider, and is closed. */
  #missedDeadline(hosted: HostedRoom, connection: Connection): void {
    connection.deadline = undefined;
    if (!connection.seated) this.#closeUnseated(hosted, connection, HELLO_EXPECTED);
  }

  /** Closes a socket the room has not seated, by its code alone: no `refuse` is sent. */
  #closeUnseated(hosted: HostedRoom, connection: Connection, frame: CloseFrame): void {
    if (connection.gone || this.#stopping) return;
    connection.closedByRoom = true;
    connection.gone = true;
    connection.sent += 1;
    this.#closeSocket(connection.socket, frame.code, frame.reason);
    this.#count(frame.reason);
    this.#protocolClose(hosted, frame.reason);
  }

  /**
   * Counts `hosted`'s seats on the road again — only its own, so a tick costs
   * one room's seats and not the host's — and tells {@link HostOptions.onSeats}
   * the host's when they changed. A room let go counts none. Then, and only
   * then, each socket that was welcomed since is told to
   * {@link HostOptions.onSocketSeated}: the seats first, so the router
   * never has the place free while it still counts the seat as held.
   */
  #reportSeats(hosted: HostedRoom): void {
    this.#tellSeats(hosted);
    for (const seated of this.#seatedSockets.splice(0)) this.#options.onSocketSeated?.(...seated);
  }

  #tellSeats(hosted: HostedRoom): void {
    if (this.#options.onSeats === undefined) return;
    if (this.#rooms.get(hosted.roomId) === hosted) {
      let seated = 0;
      const holders: [string, string][] = [];
      for (const seat of hosted.room.view().seats) {
        if (seat.state === 'connected' || seat.state === 'held') seated += 1;
        if (seat.state === 'held') holders.push([hosted.roomId, seat.athleteId]);
      }
      this.#roomSeats.set(hosted.roomId, { seated, held: holders.length, holders });
    } else {
      this.#roomSeats.delete(hosted.roomId);
    }
    let seated = 0;
    const holders: (readonly [string, string])[] = [];
    const rooms: (readonly [string, number])[] = [];
    for (const [roomId, each] of this.#roomSeats) {
      seated += each.seated;
      if (each.seated > 0) rooms.push([roomId, each.seated]);
      holders.push(...each.holders);
    }
    // #3793: the holders are part of what is told, so one rider coming back
    // as another drops in the same tick — the same counts — is still told.
    const told = JSON.stringify([seated, rooms, holders]);
    if (told === this.#toldSeats) return;
    this.#toldSeats = told;
    this.#options.onSeats({ seated, held: holders.length, holders, rooms });
  }

  #closed(hosted: HostedRoom, connection: Connection): void {
    const wasGone = connection.gone;
    connection.gone = true;
    // A socket the room closed, or one terminated for backpressure (the room
    // was told then), is not a rider dropping now.
    if (!connection.closedByRoom && !wasGone) {
      this.#call(hosted, (room) => room.disconnect(connection.id, this.#options.now()));
    }
    if (connection.deadline !== undefined) clearTimeout(connection.deadline);
    connection.deadline = undefined;
    hosted.connections.delete(connection.id);
    this.#options.onSocketClosed?.(connection.socketId);
    this.#options.onHandled?.(hosted.roomId, connection.id);
    this.#closeIfDone(hosted);
    this.#reportSeats(hosted);
  }

  /** One call to the core, what it says applied, and the next tick asked for. */
  #call(hosted: HostedRoom, run: (room: Room) => Outbound[]): void {
    const out = run(hosted.room);
    try {
      this.#apply(hosted, out);
    } finally {
      // The room has taken the call whether or not all it said could be sent.
      this.#afterCall(hosted);
    }
  }

  #afterCall(hosted: HostedRoom): void {
    this.#reportResults(hosted);
    this.#reportFlags(hosted);
    const phase = hosted.room.view().phase;
    if (hosted.settings.kind === 'race' && phase !== 'lobby' && !hosted.raceStarted) {
      hosted.raceStarted = true;
      this.#options.onRaceStarted?.(hosted.roomId);
    }
    if (hosted.settings.kind === 'race' && phase === 'finished' && !hosted.raceFinished) {
      hosted.raceFinished = true;
      this.#options.onRaceFinished?.(hosted.roomId);
    }
    if (isTicking(phase)) this.#scheduleTick(hosted);
    else this.#stopTimer(hosted);
    this.#closeIfDone(hosted);
    this.#reportSeats(hosted);
  }

  #apply(hosted: HostedRoom, out: readonly Outbound[]): void {
    const frames = closeFrames(out);
    const maximum = this.#options.maxBufferedBytes ?? DEFAULT_MAXIMUM_BUFFERED_BYTES;
    const dropped: Connection[] = [];
    for (const o of out) {
      const connection = hosted.connections.get(o.connection);
      if (connection === undefined || connection.gone) continue;
      if (o.kind === 'send') {
        if (o.message.type === 'refuse') this.#count(o.message.reason);
        if (o.message.type === 'welcome' && !connection.seated) {
          connection.seated = true;
          if (connection.deadline !== undefined) clearTimeout(connection.deadline);
          connection.deadline = undefined;
          // A welcome answers a hello, whose admission the core has just spent.
          const athleteId = hosted.lastAdmitted as string;
          hosted.seatedBy.set(athleteId, connection.socketId);
          this.#seatedSockets.push([connection.socketId, hosted.roomId, athleteId]);
        }
        connection.sent += 1;
        connection.socket.send(encodeMessage(o.message));
        if (connection.socket.bufferedAmount > maximum && !dropped.includes(connection)) {
          dropped.push(connection);
        }
      } else {
        const frame = frames.get(o.connection);
        connection.closedByRoom = true;
        connection.sent += 1;
        this.#closeSocket(connection.socket, frame?.code, frame?.reason);
        if (frame !== undefined) {
          // A refusal was counted at its `refuse`; the rest — and a refusal
          // told by its close alone (#3749) — are counted here.
          if (o.refusal !== undefined || !Object.values(REFUSAL_CLOSE).includes(frame)) {
            this.#count(frame.reason);
          }
          this.#protocolClose(hosted, frame.reason);
        }
      }
    }
    for (const connection of dropped) {
      if (connection.gone) continue;
      // Its bytes cannot drain, so a close frame would not reach it: terminate.
      connection.gone = true;
      this.#count(TOO_SLOW.reason);
      this.#protocolClose(hosted, TOO_SLOW.reason);
      connection.socket.terminate();
      this.#apply(hosted, hosted.room.disconnect(connection.id, this.#options.now()));
    }
  }

  /**
   * Starts the close handshake, and terminates the socket if its peer has not
   * answered within {@link HostOptions.closeGraceMs} (#3749's review): only
   * its `close` lets the router stop counting it.
   */
  #closeSocket(socket: WebSocket, code?: number, reason?: string): void {
    socket.close(code, reason);
    const timer = setTimeout(
      () => socket.terminate(),
      this.#options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS,
    );
    timer.unref();
    socket.once('close', () => clearTimeout(timer));
  }

  #protocolClose(hosted: HostedRoom, reason: string): void {
    const count = (hosted.closes.get(reason) ?? 0) + 1;
    hosted.closes.set(reason, count);
    this.#options.onProtocolClose?.(hosted.roomId, reason, count);
  }

  #count(reason: string): void {
    this.#refusals.set(reason, (this.#refusals.get(reason) ?? 0) + 1);
  }

  #reportResults(hosted: HostedRoom): void {
    if (hosted.settings.kind !== 'race' || this.#options.onResult === undefined) return;
    for (const result of finalResults(hosted.room.view(), hosted.settings.frameIntervalMs)) {
      if (hosted.reported.has(result.athleteId)) continue;
      hosted.reported.add(result.athleteId);
      this.#options.onResult(hosted.roomId, result);
    }
  }

  #reportFlags(hosted: HostedRoom): void {
    if (this.#options.onFlag === undefined) return;
    const view = hosted.room.view();
    for (const seat of view.seats) {
      for (const durationSeconds of seat.flaggedDurationsSeconds) {
        const key = `${seat.athleteId}:${String(durationSeconds)}`;
        if (hosted.flagged.has(key)) continue;
        hosted.flagged.add(key);
        const ceiling = hosted.settings.limits.ceilings.find(
          (each) => each.durationSeconds === durationSeconds,
        );
        if (ceiling === undefined) continue;
        this.#options.onFlag(hosted.roomId, {
          athleteId: seat.athleteId,
          durationSeconds,
          ceilingWattsPerKilogram: ceiling.wattsPerKilogram,
          tick: view.tick,
        });
      }
    }
  }

  #scheduleTick(hosted: HostedRoom): void {
    if (
      this.#options.driven === true ||
      hosted.timer !== undefined ||
      this.#stopping ||
      hosted.ended
    ) {
      return;
    }
    const now = this.#options.now();
    const { frameIntervalMs } = hosted.settings;
    let at = (hosted.nextTickAtMs ?? now) + frameIntervalMs;
    // A tick that ran more than a frame late does not try to catch up.
    if (at <= now) at = now + frameIntervalMs;
    hosted.nextTickAtMs = at;
    const set = this.#options.setTimer ?? setTimeout;
    hosted.timer = set(() => {
      hosted.timer = undefined;
      this.#tick(hosted, at);
    }, at - now);
  }

  #stopTimer(hosted: HostedRoom): void {
    if (hosted.timer !== undefined) (this.#options.clearTimer ?? clearTimeout)(hosted.timer);
    hosted.timer = undefined;
    hosted.nextTickAtMs = undefined;
  }

  #tick(hosted: HostedRoom, dueAtMs: number | undefined): void {
    const now = this.#options.now();
    if (dueAtMs !== undefined) {
      this.#lateness.push(Math.max(0, now - dueAtMs));
      if (this.#lateness.length > LATENESS_SAMPLES) this.#lateness.shift();
    }
    this.#call(hosted, (room) => {
      const out = room.tick(now);
      // Every frame of a tick carries the same events: read them from the first.
      const frame = out.find((o) => o.kind === 'send' && o.message.type === 'frame');
      if (frame?.kind === 'send' && frame.message.type === 'frame') {
        for (const event of frame.message.itemEvents ?? []) {
          this.#options.onItemEvent?.(hosted.roomId, event);
        }
      }
      return out;
    });
  }

  #closeIfDone(hosted: HostedRoom): void {
    // An ended room was let go when it ended (#2612): it is not let go twice.
    if (hosted.ended || hosted.connections.size > 0) return;
    const phase = hosted.room.view().phase;
    // A room nobody is in and nothing is ticking for is let go: a closed ride,
    // a finished race, or a lobby everybody left. A race still running keeps
    // ticking with nobody connected until its rejoin windows close (#781's
    // rule, the same on this adapter).
    if (isTicking(phase)) {
      // #5130: an event's room is counting down before any hello, so a socket
      // that never said one must not leave it held with nothing to tick it.
      this.#scheduleTick(hosted);
      return;
    }
    this.#stopTimer(hosted);
    this.#rooms.delete(hosted.roomId);
    this.#options.onRoomClosed?.(hosted.roomId, phase);
  }

  #ping(): void {
    for (const hosted of this.#rooms.values()) {
      for (const connection of hosted.connections.values()) {
        if (connection.gone) continue;
        if (connection.unanswered >= 2) {
          connection.socket.terminate();
          continue;
        }
        connection.unanswered += 1;
        connection.socket.ping();
      }
    }
  }
}
