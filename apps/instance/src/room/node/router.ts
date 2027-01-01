// SPDX-License-Identifier: AGPL-3.0-or-later

import { fork, type ChildProcess } from 'node:child_process';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { encodeMessage, type RefuseReason } from '@onyourleft/protocol';
import { WebSocketServer } from 'ws';

import { requestUrl } from '../../node-listener.ts';
import { REFUSAL_CLOSE, ROOM_LOST, type CloseFrame } from '../close-codes.ts';
import type { Admission, RoomPhase } from '../core/room.ts';
import { halfOf } from '../../events/reserve.ts';
import type { RoomPlan } from '../room-plan.ts';
import { withAutoPongBound } from './auto-pongs.ts';
import type { FromWorker, ToWorker, UpgradeRequest, WorkerSettings } from './ipc.ts';
import type {
  HostedRoomSummary,
  HostMetrics,
  RoomFlagRaised,
  RoomResult,
  RoomSeat,
} from './room-host.ts';

/**
 * The self-hosted room server's front half (#780): one room-worker process
 * per core, and the router that puts every socket for one room on one of them
 * — spike 0013 §4.1's "a four-vCPU box needs four processes and a way to put
 * rooms on them", which nobody had written.
 *
 * ```text
 *           GET /v1/rooms/{roomId}/socket  (Upgrade: websocket)
 * client ─────────────────────────────────▶ HTTP process: ready? a room? which worker?
 *                                                │ the socket, as a handle, over IPC
 *                                                ▼
 *                                         room worker n: the handshake, the room, its tick
 * ```
 *
 * ## Placement: one room, one worker
 *
 * A room's first socket places it on a live worker, chosen by a hash of its
 * id over the workers alive at that moment; every later socket for the same
 * id goes wherever it was placed, until its worker says the room has closed.
 * The table, not the hash, is the rule — so a worker dying and a new one
 * starting never splits a room that is still open.
 *
 * ## A worker that dies
 *
 * The router keeps its own copy of every socket it hands over (`keepOpen`),
 * unread. When a worker exits, the router writes a WebSocket close frame —
 * `1011 room-lost` (`close-codes.ts`) — to each socket it had handed that
 * worker, forgets the worker's rooms, and starts a new worker in its place;
 * no room is placed on the dead one again. ⚠️ A worker killed in the middle of
 * writing a frame leaves that frame half-sent, and the close frame after it
 * is then read as garbage and the client closes anyway: a client that sees
 * no reason is to treat the room as lost too.
 *
 * ## What is refused before any room state changes
 *
 * - **Not ready** (the database is still being migrated, `serve.ts`):
 *   `503` before the upgrade.
 * - **No such room**, or one this build cannot open (`room-plan.ts`): `404`.
 * - **A race that has left its lobby and that no live worker holds** —
 *   finished and emptied, or interrupted by a restart (#807: an interrupted
 *   race does not resume): the handshake is completed HERE and the socket is
 *   sent `refuse room-closed` and closed `4005`, so a rejoining client is told
 *   in words rather than by a failed upgrade. A started race a worker DOES
 *   hold is routed to it, so a rider who dropped mid-race rejoins
 *   (#895's review, B1). ⚠️ "Holds" is the router's placement, which a
 *   worker's `room-closed` clears only when it ARRIVES: a rejoin routed while
 *   it is in flight reaches a worker that has let the room go, and that
 *   worker refuses it `room-closed` rather than opening a lobby (#897,
 *   `room-host.ts` §`accept`).
 * - **A room the rooms' sweep is ending** (#948, `rooms/rooms.ts` §`sweep`):
 *   refused `room-closed` the same way, even when its lookup read it as open
 *   just before the sweep closed it — so a rider is never placed in a room
 *   whose route is being deleted.
 * - **The instance is full** (#3749, {@link InstanceCeilings}): a socket past
 *   the socket ceiling — checked first, before the room is looked up — or the
 *   first socket of a room not running while the rooms ceiling is reached, is
 *   refused `instance-full` the same way, in words. ⚠️ A socket past the
 *   socket ceiling is still taken while the instance has seats held by riders
 *   who dropped — one each — but only on *probation*: its worker seats it
 *   only if its hello rejoins such a seat (`room-host.ts` §`accept`). Before
 *   its hello nobody can tell a rejoin from a stranger, so when every
 *   probation place is taken the OLDEST probation socket that has not said
 *   hello is evicted (`refuse instance-full`) for the newcomer (#3749's
 *   review): a stranger keeping quiet cannot keep a rider from their held
 *   seat. Two limits on that (#3770): a probation socket younger than
 *   {@link RouterOptions.probationMinAgeMs} is never evicted, so a flood of
 *   new sockets inside one round trip of a rider's own hello cannot push the
 *   rider out — the newcomer is refused instead, and a rider who holds a seat
 *   tries again (`apps/web` §`room-session.ts`); and the eviction is decided
 *   only after the room is looked up and its own refusals are given, so a
 *   socket for a room that does not exist, is over or could not start evicts
 *   nobody. The riders-seated ceiling is the worker's to apply at hello, from
 *   the router's count ({@link RoomRouter.counts}).
 * - **Places are kept back for upcoming events** (#5131, `events/reserve.ts`):
 *   every other room meets each ceiling that much sooner. Nothing a rider
 *   already has is taken back for it.
 * - **Past the socket ceiling, a rider coming back is told from a stranger
 *   before the hello** (#3793), which the minimum age alone could not do: a
 *   stranger opening a socket each time the last one came of age held the
 *   probation place for good. The upgrade may carry the **rejoin token** its
 *   ticket was minted with (`auth/tickets.ts`, {@link REJOIN_TOKEN_PARAMETER});
 *   a socket whose token stands for an unspent ticket of an athlete who holds
 *   a seat in THIS room — each worker says whose its held seats are — is a
 *   *known rejoiner*. Its place is never evicted for a stranger, at any age;
 *   it evicts the oldest place that is not a known rejoiner's, at any age; and
 *   it replaces its own earlier place, so one held seat is one such place
 *   however many sockets its rider opens. ⚠️ A place is known only while its
 *   seat is STILL held, asked again at each decision (#3810's review): a rider
 *   who parks a silent token socket and takes her seat back on another has
 *   left a stranger's place, which the next rejoiner takes. A socket with no
 *   token, or one that proves nothing, is a stranger's, under the minimum age
 *   as before — with one cost an app from before the token does bear: a known
 *   rejoiner may take its place while it is younger than that age, in the
 *   round trip before its hello. That is bounded to once per held seat per
 *   minimum age, so a rider who holds a seat cannot keep such a socket out by
 *   opening token sockets one after another: her next is refused instead,
 *   and tries again. ⚠️ The token admits nobody and is not the ticket: a
 *   copy of it — it is in a URL, which a proxy may log — buys, for the
 *   ticket's thirty seconds, one socket's precedence for a place whose hello
 *   still needs the ticket, and that socket takes the place of its rider's
 *   own. No address is read for any of this, and nothing is logged.
 * - **Past the socket ceiling, only a room a live worker holds is joined**
 *   (#3793): a seat is held only there, so a socket for any other room has
 *   nothing to rejoin, and is refused `instance-full` before it is placed. A
 *   place freed for it is freed only once its worker is ready, so a socket
 *   answered `503` has cost nobody theirs; and a probation socket that is
 *   seated gives its place up at once ({@link FromWorker} `socket-seated`),
 *   so a rider who is back does not stand in the next one's way.
 * - A ticket that is missing, wrong or spent is the ROOM's refusal, at hello
 *   (`room-host.ts`, `close-codes.ts`).
 *
 * ## What a worker is handed of the upgrade request
 *
 * Only the headers the WebSocket handshake reads ({@link HANDSHAKE_HEADERS}).
 * Behind a proxy the request also carries the client's address, which no room
 * reads and no worker is given (#3749).
 */

export const ROOM_SOCKET_PATH = /^\/v1\/rooms\/([A-Za-z0-9_-]{1,128})\/socket$/;

/** The query parameter of a socket's upgrade that carries its rejoin token (#3793). */
export const REJOIN_TOKEN_PARAMETER = 'rejoin';

/** What a rejoin token looks like — `randomToken(32)` is 43 of these — so nothing else is looked up. */
const REJOIN_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * The request headers `ws` reads to complete a handshake (its
 * `handleUpgrade`), and the only ones a worker is handed (#3749). `origin` is
 * not among them: no room server checks it.
 */
export const HANDSHAKE_HEADERS: readonly string[] = [
  'connection',
  'upgrade',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-protocol',
  'sec-websocket-extensions',
];

/** `headers`, cut to {@link HANDSHAKE_HEADERS}. */
export function handshakeHeaders(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
): Record<string, string | readonly string[]> {
  const kept: Record<string, string | readonly string[]> = {};
  for (const name of HANDSHAKE_HEADERS) {
    const value = headers[name];
    if (value !== undefined) kept[name] = value;
  }
  return kept;
}

/**
 * An operator's ceilings for the whole instance (#3749,
 * `server-config.ts`): each `undefined` is none, today's behaviour.
 *
 * - `sockets` — room sockets held, seated or not, in a handshake or riding.
 * - `rooms` — rooms running: placed on a live worker.
 * - `seated` — riders seated across every room: connected, or dropped and
 *   holding their seat inside the rejoin window.
 */
export interface InstanceCeilings {
  readonly sockets?: number | undefined;
  readonly rooms?: number | undefined;
  readonly seated?: number | undefined;
}

/** What {@link InstanceCeilings} are measured against, now. */
export interface InstanceCounts {
  readonly sockets: number;
  readonly rooms: number;
  readonly seated: number;
}

/** An event whose places are kept back now (#5131, `events/reserve.ts`). */
export interface ReservedEvent {
  /** Its open room, or `undefined` until its first *Join* makes one. */
  readonly roomId: string | undefined;
  readonly seats: number;
}

/**
 * What the router is told about a room id.
 *
 * `started` is a race that has left its lobby. It is still LIVE while a
 * worker holds it — a rider who dropped rejoins it there, into the same
 * seat — and it is closed only when no worker does: after it finished and
 * emptied, or after the instance restarted in the middle of it (#807: an
 * interrupted race does not resume). The router decides which, because only
 * the router knows where rooms are placed.
 */
export type RoomLookup =
  | { readonly kind: 'open'; readonly plan: RoomPlan }
  | { readonly kind: 'started'; readonly plan: RoomPlan }
  | { readonly kind: 'ended' }
  | { readonly kind: 'unknown' };

export interface RouterOptions {
  /** How many room workers: one per core unless the operator says otherwise. */
  readonly workers: number;
  readonly worker: Omit<WorkerSettings, 'index'>;
  readonly lookup: (roomId: string) => Promise<RoomLookup>;
  /**
   * The HTTP process's ticket book (`auth/tickets.ts`), asked once per hello
   * of a socket it still holds. `undefined` refuses it; a
   * rejection says it could not be looked up, and the socket is closed `1013`.
   */
  readonly admit: (
    roomId: string,
    ticket: string,
    socketId: string,
  ) => Admission | undefined | Promise<Admission | undefined>;
  /** A room has seated a socket, by the ticket {@link admit} last answered for it. */
  readonly onSocketSeated?: (socketId: string) => void;
  /** A socket handed to a worker is gone, or its worker is. */
  readonly onSocketGone?: (socketId: string) => void;
  /**
   * The same book's reading of a rejoin token (#3793, `auth/tickets.ts`
   * §`holderOf`): the athlete whose unspent ticket for `roomId` it was minted
   * with. It spends nothing. Absent, no socket is a known rejoiner.
   */
  readonly rejoiner?: (roomId: string, rejoinToken: string) => string | undefined;
  readonly onResult?: (roomId: string, result: RoomResult) => Promise<void>;
  /** A room raised a plausibility flag (#789): filed as a report. */
  readonly onFlag?: (roomId: string, flag: RoomFlagRaised) => Promise<void>;
  readonly onRaceStarted?: (roomId: string) => Promise<void>;
  /** A race is over (#785): its results may be read from now. */
  readonly onRaceFinished?: (roomId: string) => Promise<void>;
  /**
   * A worker let a room go (#784): `phase` is where the room was — `finished`
   * or `closed` when it is over, `lobby` when its lobby only emptied and a later
   * socket may open it again.
   */
  readonly onRoomClosed?: (roomId: string, phase: RoomPhase) => Promise<void>;
  /** Whether rooms may be admitted at all yet (`/ready`). */
  readonly ready?: () => boolean;
  /** Something happened an operator should see. No coordinate, no id, no secret. */
  readonly event?: (event: string, detail?: Record<string, unknown>) => void;
  /** The worker module to fork. `worker-main.ts` unless a test hands its own. */
  readonly workerModule?: string;
  /** Start a new worker when one dies. On by default. */
  readonly respawn?: boolean;
  /** The instance's ceilings (#3749). None unless the operator set them. */
  readonly ceilings?: InstanceCeilings;
  /** The events whose places are kept back now (#5131). None where the instance has no events. */
  readonly reserved?: () => readonly ReservedEvent[];
  /**
   * Whether one account has one seat on the instance (#5131, ADR 0128 D-1.8):
   * being seated in one room gives up the seat it has in another, on whatever
   * worker that is.
   */
  readonly oneSeatEach?: boolean;
  /**
   * How long a probation socket is safe from eviction once it is taken
   * (#3770): {@link DEFAULT_PROBATION_MIN_AGE_MS} unless a test says otherwise.
   */
  readonly probationMinAgeMs?: number;
  /** The router's clock for {@link probationMinAgeMs}, in milliseconds. `performance.now` unless a test hands its own. */
  readonly now?: () => number;
}

/**
 * How long a socket taken on probation past the socket ceiling cannot be
 * evicted (#3770): long enough for a rider on a slow mobile link to be handed
 * on, see the handshake answered and say hello — about one round trip and the
 * router's own work, with margin. Once it has said hello its worker keeps it.
 */
export const DEFAULT_PROBATION_MIN_AGE_MS = 2_000;

export interface WorkerStatus {
  readonly index: number;
  readonly pid: number | undefined;
  readonly alive: boolean;
  /** Whether its IPC channel is still open: a socket can be handed to it only then. */
  readonly connected: boolean;
}

/** A room a live worker holds (#2612), and which worker. */
export interface WorkerRoomSummary extends HostedRoomSummary {
  readonly worker: number;
}

export interface WorkerMetrics extends HostMetrics {
  readonly index: number;
  readonly rssBytes: number;
}

interface Slot {
  readonly index: number;
  child: ChildProcess;
  alive: boolean;
  /** Settles once it is ready, or once it has died (then `alive` is `false`). */
  ready: Promise<void>;
  /** Settles {@link ready}. */
  readonly settle: () => void;
  /** Sockets handed to this child that it has not yet reported closed. */
  readonly sockets: Map<string, Duplex>;
  /** The room each of {@link sockets} was handed for. */
  readonly socketRooms: Map<string, string>;
  /** Its seats on the road, as it last reported them (#3749). */
  seated: number;
  /** How many of those are held by a rider who dropped. */
  held: number;
  /** How many each of its rooms has (#5131). */
  roomSeats: ReadonlyMap<string, number>;
  /** Whose ticket each of its sockets not yet seated was let in by (#5131). */
  readonly admitted: Map<string, { readonly roomId: string; readonly athleteId: string }>;
  /** Whose those are (#3793), each as {@link holderKey}. */
  holders: ReadonlySet<string>;
  /** New seats granted to its hellos and not yet given back. */
  reserved: number;
}

/**
 * A place taken on probation past the socket ceiling (#3749): before its
 * socket is handed on it has no worker; `evicted` is set if it was evicted
 * then, and its socket is refused rather than handed on.
 */
interface ProbationPlace {
  slot?: Slot;
  socketId?: string;
  evicted: boolean;
  /** When it was taken, by {@link RouterOptions.now}: younger than the minimum age, it is not evicted (#3770). */
  readonly since: number;
  /**
   * The held seat its socket was known to be coming back to when it was taken,
   * as {@link holderKey} (#3793): never evicted for a stranger WHILE that seat
   * is still held ({@link RoomRouter} §`#stillHeld`), and a stranger's place
   * once it is not.
   */
  readonly rejoins: string | undefined;
}

/** One held seat: a room and the athlete holding a seat in it. Neither can contain a line break. */
function holderKey(roomId: string, athleteId: string): string {
  return `${roomId}\n${athleteId}`;
}

const WORKER_MODULE = fileURLToPath(new URL('./worker-main.ts', import.meta.url));

/** FNV-1a, 32-bit: a stable, cheap spread of room ids over the workers. */
export function roomHash(roomId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < roomId.length; i += 1) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** A WebSocket close frame as a server sends it: unmasked, code and reason. */
export function closeFrameBytes(frame: CloseFrame): Buffer {
  const reason = Buffer.from(frame.reason, 'utf8');
  const code = Buffer.alloc(2);
  code.writeUInt16BE(frame.code);
  return Buffer.concat([Buffer.from([0x88, 2 + reason.length]), code, reason]);
}

/**
 * Stops THIS process reading a socket it is about to hand a worker.
 *
 * ⚠️ `socket.pause()` is not enough, and was measured not to be: it stops the
 * stream flowing, but libuv goes on reading from the kernel into the paused
 * stream's buffer until that is full — so the client's hello was read here,
 * and the worker, which reads the same file descriptor, never saw it. Node
 * documents no public way to stop the read on a socket it has already
 * accepted (`pauseOnConnect` is only for a raw `net.Server`, which could not
 * read the path), so the handle's own `readStop` is called, and the router
 * test that exchanges a hello through a worker is what goes red if a Node
 * release changes it.
 */
function stopReading(socket: Duplex): void {
  socket.pause();
  const handle = (socket as { _handle?: { readStop?: () => number; reading?: boolean } })._handle;
  if (handle?.readStop !== undefined) {
    handle.reading = false;
    handle.readStop();
  }
}

function resumeReading(socket: Duplex): void {
  const handle = (socket as { _handle?: { readStart?: () => number; reading?: boolean } })._handle;
  if (handle?.readStart !== undefined) {
    handle.reading = true;
    handle.readStart();
  }
  socket.resume();
}

/** How long a refused socket's peer has to close before it is cut off. */
const REFUSAL_GRACE_MS = 1_000;

function refuseHttp(socket: Duplex, status: number, text: string): void {
  const body = `${text}\n`;
  // Read again, so the client's own close is seen and the socket let go.
  resumeReading(socket);
  setTimeout(() => socket.destroy(), REFUSAL_GRACE_MS).unref();
  socket.end(
    `HTTP/1.1 ${String(status)} ${text}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${String(Buffer.byteLength(body))}\r\nCache-Control: no-store\r\n\r\n${body}`,
  );
}

export class RoomRouter {
  readonly #options: RouterOptions;
  readonly #slots: Slot[] = [];
  readonly #placement = new Map<string, Slot>();
  readonly #pendingWrites = new Set<Promise<void>>();
  /**
   * Requests a worker has not answered yet, with the worker they went to, so
   * a worker that dies settles them rather than leaving them waiting for
   * ever (#895's review, N4): a start is `false`, metrics are left out.
   */
  readonly #metricsWaiting = new Map<
    number,
    { readonly slot: Slot; readonly resolve: (m: WorkerMetrics | undefined) => void }
  >();
  readonly #startsWaiting = new Map<
    number,
    { readonly slot: Slot; readonly resolve: (ok: boolean) => void }
  >();
  readonly #seatsWaiting = new Map<
    number,
    { readonly slot: Slot; readonly resolve: (seat: RoomSeat | undefined) => void }
  >();
  readonly #roomsWaiting = new Map<
    number,
    {
      readonly slot: Slot;
      readonly resolve: (rooms: readonly HostedRoomSummary[] | undefined) => void;
    }
  >();
  /**
   * Rooms the rooms' sweep is ending (#948), each `true` once the sweep is
   * done with it and kept only until no lookup that began before that is
   * still in flight: such a lookup may have read the room as open.
   */
  readonly #ending = new Map<string, boolean>();
  /** How many sockets' lookups of each room are in flight. */
  readonly #lookingUp = new Map<string, number>();
  /**
   * Completes the handshake for a refusal the router gives itself. Never
   * compresses. Its sockets close at once, and `ws` answers no ping once a
   * close has begun, so the pending auto-pong bound (#3785) is stated here
   * rather than needed.
   */
  readonly #refuser = new WebSocketServer(
    withAutoPongBound({ noServer: true, perMessageDeflate: false }),
  );
  /** Refusals the router gives itself, by reason (#3749): `/metrics`' `worker="router"`. */
  readonly #refusals = new Map<string, number>();
  #nextSocket = 0;
  /** Sockets past the socket ceiling's check and not yet handed to their worker (#3749). */
  #arriving = 0;
  /** Places taken on probation, oldest first (#3749). */
  readonly #probation = new Set<ProbationPlace>();
  /**
   * When each held seat's rider last had a stranger's place that was younger
   * than the minimum age, by {@link holderKey} and {@link RouterOptions.now}
   * (#3810's review): one such eviction per seat per minimum age. An entry
   * older than that is dropped at the next one written.
   */
  readonly #youngEvictions = new Map<string, number>();
  /** The room each athlete was last seated in, while it runs (#5131): {@link RouterOptions.oneSeatEach}. */
  readonly #seatedIn = new Map<string, string>();
  #nextRequest = 0;
  #stopping = false;

  constructor(options: RouterOptions) {
    if (!Number.isInteger(options.workers) || options.workers < 1) {
      throw new RangeError('a room router needs at least one worker');
    }
    this.#options = options;
  }

  /** Forks every worker and resolves once each has said it is ready. */
  async start(): Promise<void> {
    for (let index = 0; index < this.#options.workers; index += 1) {
      this.#slots.push(this.#spawn(index));
    }
    await Promise.all(this.#slots.map((slot) => slot.ready));
  }

  /** The workers, for a test and for `/ready`. */
  workers(): readonly WorkerStatus[] {
    return this.#slots.map((slot) => ({
      index: slot.index,
      pid: slot.child.pid,
      alive: slot.alive,
      connected: slot.child.connected,
    }));
  }

  /** Whether every worker is alive. */
  healthy(): boolean {
    return this.#slots.length > 0 && this.#slots.every((slot) => slot.alive);
  }

  /**
   * Whether a live worker holds `roomId` — somebody is in it, or a race is
   * still running in it (#784: the rooms' sweep ends only a room nobody is
   * riding).
   */
  holds(roomId: string): boolean {
    return this.#placement.get(roomId)?.alive === true;
  }

  /**
   * For the rooms' sweep (#948): `false` when a live worker holds `roomId`;
   * else `true`, and from now until {@link releaseEnding} no socket places it
   * — one whose lookup read the room as open before the sweep closed it is
   * refused `room-closed`, as a room that is over is.
   */
  claimForEnding(roomId: string): boolean {
    if (this.holds(roomId)) return false;
    this.#ending.set(roomId, false);
    return true;
  }

  /** The sweep is done with `roomId`: forgotten once no lookup that might have read it open is in flight. */
  releaseEnding(roomId: string): void {
    if ((this.#lookingUp.get(roomId) ?? 0) === 0) this.#ending.delete(roomId);
    else if (this.#ending.has(roomId)) this.#ending.set(roomId, true);
  }

  /** `lookup`, counted in flight, and whether the sweep was ending the room as it answered. */
  async #lookUp(roomId: string): Promise<{ found: RoomLookup; ending: boolean }> {
    this.#lookingUp.set(roomId, (this.#lookingUp.get(roomId) ?? 0) + 1);
    try {
      const found = await this.#options.lookup(roomId);
      return { found, ending: this.#ending.has(roomId) };
    } finally {
      const left = (this.#lookingUp.get(roomId) ?? 1) - 1;
      if (left > 0) this.#lookingUp.set(roomId, left);
      else {
        this.#lookingUp.delete(roomId);
        if (this.#ending.get(roomId) === true) this.#ending.delete(roomId);
      }
    }
  }

  /** The instance's counts against its ceilings, now (#3749). */
  counts(): InstanceCounts {
    let sockets = this.#arriving;
    let seated = 0;
    for (const slot of this.#slots) {
      if (!slot.alive) continue;
      sockets += slot.sockets.size;
      seated += slot.seated;
    }
    let rooms = 0;
    for (const slot of this.#placement.values()) if (slot.alive) rooms += 1;
    return { sockets, rooms, seated };
  }

  /** The ceilings it was given. */
  ceilings(): InstanceCeilings {
    return this.#options.ceilings ?? {};
  }

  /** Whether `roomId` is an event's whose places are kept back now (#5131). */
  #isReserved(roomId: string): boolean {
    return (this.#options.reserved?.() ?? []).some((event) => event.roomId === roomId);
  }

  /**
   * What is kept back for events now (#5131, `events/reserve.ts`), from every
   * room that is not one of theirs: a running room for each that has none, and
   * each one's seats nobody has taken yet. Never more than half of a ceiling,
   * whatever the events add up to. An event's own room gives way to no other
   * event: short of places, each takes what is free.
   */
  #keptBack(): { readonly rooms: number; readonly seats: number; readonly sockets: number } {
    let rooms = 0;
    let seats = 0;
    for (const event of this.#options.reserved?.() ?? []) {
      const slot = event.roomId === undefined ? undefined : this.#placement.get(event.roomId);
      if (slot?.alive !== true) rooms += 1;
      const taken = slot?.alive === true ? (slot.roomSeats.get(event.roomId as string) ?? 0) : 0;
      seats += Math.max(0, event.seats - taken);
    }
    const most = this.#options.ceilings;
    const within = (kept: number, ceiling: number | undefined): number =>
      ceiling === undefined ? 0 : Math.min(kept, halfOf(ceiling));
    return {
      rooms: within(rooms, most?.rooms),
      seats: within(seats, most?.seated),
      // A seat is ridden over a socket, so one is kept for each.
      sockets: within(seats, most?.sockets),
    };
  }

  /**
   * Whether the rooms ceiling is reached (#3749): no room that is not running
   * may start. Room creation asks it too, so it stores no route for a room
   * nobody could ride now (`rooms/rooms.ts`). What is kept back for events
   * (#5131) counts as running, but not for `roomId`, one of theirs.
   */
  roomsFull(roomId?: string): boolean {
    const most = this.#options.ceilings?.rooms;
    if (most === undefined) return false;
    const kept = roomId !== undefined && this.#isReserved(roomId) ? 0 : this.#keptBack().rooms;
    return this.counts().rooms + kept >= most;
  }

  /**
   * Whether an event's room that is not running could not be ridden now
   * (#5131): no room may start, or nobody more may be seated, whatever is kept
   * back for it — the reserve falls short where its places were taken before.
   */
  noPlaceForEvent(): boolean {
    const { rooms, seated } = this.#options.ceilings ?? {};
    const now = this.counts();
    return (
      (rooms !== undefined && now.rooms >= rooms) || (seated !== undefined && now.seated >= seated)
    );
  }

  /** Refusals the router gave itself, by reason. */
  refusals(): Readonly<Record<string, number>> {
    return Object.fromEntries(this.#refusals);
  }

  /** Which worker holds a room, by process id, or `undefined` if it is not placed. */
  placementOf(roomId: string): number | undefined {
    return this.#placement.get(roomId)?.child.pid;
  }

  /**
   * Starts a race's countdown on the worker holding it, for the athlete who
   * may start it — its creator, seated and connected (the owner's ruling of
   * 2026-09-30), `room-host.ts` §`start`.
   */
  startRoom(roomId: string, athleteId: string): Promise<boolean> {
    const slot = this.#placement.get(roomId);
    if (slot === undefined || !slot.alive) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.#nextRequest += 1;
      const id = this.#nextRequest;
      this.#startsWaiting.set(id, { slot, resolve });
      this.#post(slot, { type: 'start', id, roomId, athleteId });
    });
  }

  /**
   * Takes a rider out of a room on the worker holding it, for the room's life
   * (#789). `false` when no live worker holds it: there is nobody to take out,
   * and the instance's own record refuses them a ticket from now on.
   */
  removeFromRoom(roomId: string, athleteId: string): Promise<boolean> {
    const slot = this.#placement.get(roomId);
    if (slot === undefined || !slot.alive) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.#nextRequest += 1;
      const id = this.#nextRequest;
      this.#startsWaiting.set(id, { slot, resolve });
      this.#post(slot, { type: 'remove', id, roomId, athleteId });
    });
  }

  /** Closes a seated socket whose session has ended (`core/room.ts` §`end`). `false` when no worker could be told. */
  disconnect(socketId: string): boolean {
    const slot = this.#slots.find((each) => each.sockets.has(socketId));
    return slot !== undefined && this.#post(slot, { type: 'disconnect', socketId });
  }

  /**
   * Tells the riders of a room a live worker holds that its voice link is now
   * `invite` (#876), all but `withheldFrom`. Nothing when no live worker holds
   * it: a later socket's lookup carries the link in its plan.
   */
  setVoiceInvite(roomId: string, invite: string | undefined, withheldFrom?: string): void {
    const slot = this.#placement.get(roomId);
    if (slot === undefined || !slot.alive) return;
    this.#post(slot, {
      type: 'voice',
      roomId,
      ...(invite === undefined ? {} : { invite }),
      ...(withheldFrom === undefined ? {} : { withheldFrom }),
    });
  }

  /** Who sits in `riderId`'s seat of a room a live worker holds, and its tick (#789). */
  seatOf(roomId: string, riderId: number): Promise<RoomSeat | undefined> {
    const slot = this.#placement.get(roomId);
    if (slot === undefined || !slot.alive) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      this.#nextRequest += 1;
      const id = this.#nextRequest;
      this.#seatsWaiting.set(id, { slot, resolve });
      this.#post(slot, { type: 'seat', id, roomId, riderId });
    });
  }

  /**
   * Every room each live worker holds (#2612), for the owner's Operate area:
   * its id, its phase and the athletes in it, and which worker. A worker that
   * dies before it answers is left out.
   */
  async roomSummaries(): Promise<readonly WorkerRoomSummary[]> {
    const live = this.#slots.filter((slot) => slot.alive);
    const answers = await Promise.all(
      live.map(
        (slot) =>
          new Promise<readonly WorkerRoomSummary[]>((resolve) => {
            this.#nextRequest += 1;
            const id = this.#nextRequest;
            this.#roomsWaiting.set(id, {
              slot,
              resolve: (rooms) => {
                resolve((rooms ?? []).map((room) => ({ ...room, worker: slot.index })));
              },
            });
            this.#post(slot, { type: 'rooms', id });
          }),
      ),
    );
    return answers.flat();
  }

  /**
   * The owner ends `roomId` (#2612). From now until it is done no socket is
   * placed in it — one whose lookup read the room as open is refused
   * `room-closed`, as the sweep's rooms are (#948) — while `commit` writes
   * that the room is over; then the worker holding it, if one does, closes
   * every socket in it `4005 room-closed` and lets it go (`room-host.ts`
   * §`end`). `commit`'s answer: `false` when it ended nothing, and then no
   * worker is asked. A `commit` that throws asks no worker either.
   */
  async endRoom(roomId: string, commit: () => Promise<boolean>): Promise<boolean> {
    this.#ending.set(roomId, false);
    try {
      if (!(await commit())) return false;
      const slot = this.#placement.get(roomId);
      if (slot !== undefined && slot.alive) {
        await new Promise<boolean>((resolve) => {
          this.#nextRequest += 1;
          const id = this.#nextRequest;
          this.#startsWaiting.set(id, { slot, resolve });
          this.#post(slot, { type: 'end', id, roomId });
        });
      }
      return true;
    } finally {
      this.releaseEnding(roomId);
    }
  }

  /** Each live worker's metrics. */
  async metrics(): Promise<readonly WorkerMetrics[]> {
    const live = this.#slots.filter((slot) => slot.alive);
    const answers = await Promise.all(
      live.map(
        (slot) =>
          new Promise<WorkerMetrics | undefined>((resolve) => {
            this.#nextRequest += 1;
            const id = this.#nextRequest;
            this.#metricsWaiting.set(id, { slot, resolve });
            this.#post(slot, { type: 'metrics', id });
          }),
      ),
    );
    return answers.filter((answer): answer is WorkerMetrics => answer !== undefined);
  }

  /**
   * A `node:http` server's `upgrade` event. Answers `true` when the path was a
   * room socket (handled, one way or another), `false` when it was not the
   * router's, so the caller can refuse it.
   *
   * ⚠️ **Nothing here may end the process**, which holds every room: an error
   * nothing handles does.
   *
   * - **The socket's errors are listened for, first.** Node takes its own
   *   `error` listener off a socket before it emits `upgrade`, so from here
   *   the socket has none. A peer that resets the connection once it has
   *   asked makes any later write to it — a refusal, the close frame `#died`
   *   writes to its kept copy — or the read beside it fail, and that `error`
   *   with nobody listening is thrown. The listener does nothing: the socket
   *   is destroyed by the failure itself, and whoever counted it hears `close`.
   * - **It does not throw.** The request-target is whatever a client typed,
   *   and Node's HTTP parser passes on targets the listener's `requestUrl`
   *   refuses (`*`, `http://[`), so one that is no URL is answered 400 here — handled — and
   *   nothing of it is logged.
   */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    socket.on('error', () => undefined);
    let pathname: string;
    try {
      // The listener's own parser (#3841), so a target means the same path
      // here as in every other request: `//host/v1/rooms/…` is a path.
      pathname = requestUrl(request.url).pathname;
    } catch {
      refuseHttp(socket, 400, 'Bad Request');
      return true;
    }
    const roomId = ROOM_SOCKET_PATH.exec(pathname)?.[1];
    if (roomId === undefined) return false;
    stopReading(socket);
    void this.#route(roomId, request, socket, head).catch(() => {
      refuseHttp(socket, 500, 'Internal Server Error');
    });
    return true;
  }

  async #route(roomId: string, request: IncomingMessage, socket: Duplex, head: Buffer) {
    if (
      request.method !== 'GET' ||
      request.headers.upgrade?.toLowerCase() !== 'websocket' ||
      this.#stopping
    ) {
      refuseHttp(
        socket,
        this.#stopping ? 503 : 400,
        this.#stopping ? 'Service Unavailable' : 'Bad Request',
      );
      return;
    }
    if (this.#options.ready !== undefined && !this.#options.ready()) {
      refuseHttp(socket, 503, 'Service Unavailable');
      return;
    }
    // #3749: the socket ceiling first — it does not depend on the room, so a
    // socket past it costs no lookup — and counted from here (`#arriving`)
    // until it is handed on or refused, so two sockets in their lookups at
    // once cannot both pass its last place. #3770: a socket that could have a
    // place only by evicting one is looked up first, with none (`later`).
    const rejoins = this.#rejoins(roomId, request);
    const taken = this.#takeSocketPlace(roomId, false, rejoins);
    if (taken === undefined) {
      this.#refuseInWords(request, socket, head, 'instance-full');
      return;
    }
    this.#arriving += 1;
    let handed: { slot: Slot; message: ToWorker; socketId: string } | undefined;
    try {
      handed = await this.#prepare(roomId, request, socket, head, taken, rejoins);
    } finally {
      this.#arriving -= 1;
      // A place taken before the lookup is given back if its socket was not
      // handed on. One taken late (`later`) is always handed on: `#prepare`
      // takes it last, and a hand-over that then fails gives it back (`#forget`).
      if (handed === undefined && typeof taken === 'object') this.#probation.delete(taken);
    }
    if (handed === undefined) return;
    const { slot, message, socketId } = handed;
    // Node registers a child it sends a server's socket to as one of that
    // server's "workers", and `server.close()` then waits for the child to
    // report its connections — which a child that has exited never does, so
    // closing the HTTP server hung. The router tracks what it handed out
    // itself, so the socket is detached from that bookkeeping first.
    (socket as { server?: unknown }).server = null;
    slot.child.send(message, socket as never, { keepOpen: true }, (error) => {
      if (error !== null) {
        this.#forget(slot, socketId);
        refuseHttp(socket, 503, 'Service Unavailable');
      }
    });
  }

  /**
   * The held seat this socket is known to be coming back to (#3793), as
   * {@link holderKey}: its upgrade carries a rejoin token for an unspent
   * ticket for THIS room, and that ticket's athlete holds a seat in it on a
   * live worker. `undefined` for every other socket — no token, one that is
   * malformed, spent, expired or another room's, or an athlete holding no
   * seat here.
   */
  #rejoins(roomId: string, request: IncomingMessage): string | undefined {
    const rejoiner = this.#options.rejoiner;
    if (rejoiner === undefined) return undefined;
    // `upgrade` parsed this target already, so it does not throw here.
    const token = requestUrl(request.url).searchParams.get(REJOIN_TOKEN_PARAMETER);
    if (token === null || !REJOIN_TOKEN.test(token)) return undefined;
    const athleteId = rejoiner(roomId, token);
    if (athleteId === undefined) return undefined;
    const key = holderKey(roomId, athleteId);
    return this.#stillHeld(key) ? key : undefined;
  }

  /** Whether a live worker holds the seat `key` names ({@link holderKey}) right now. */
  #stillHeld(key: string | undefined): boolean {
    if (key === undefined) return false;
    for (const slot of this.#slots) if (slot.alive && slot.holders.has(key)) return true;
    return false;
  }

  /** `place` leaves the probation set, and its socket is let go: by its worker, or here if it has none yet. */
  #evict(place: ProbationPlace): void {
    this.#probation.delete(place);
    if (place.slot !== undefined && place.socketId !== undefined) {
      this.#post(place.slot, { type: 'evict', socketId: place.socketId });
    } else {
      place.evicted = true;
    }
  }

  /**
   * Whether a socket may be taken under the socket ceiling (#3749): `true` for
   * a place of its own, a {@link ProbationPlace} past the ceiling while seats
   * are held, or `undefined` for none.
   *
   * When every probation place is taken, one may be had only by evicting
   * another. Without `mayEvict` — before the room is looked up — that answers
   * `later`; with it, the oldest place that is not a known rejoiner's is
   * evicted (#3793) — at any age for a socket that is itself a known rejoiner
   * (`rejoins`), and for any other only once it is as old as
   * {@link RouterOptions.probationMinAgeMs} (#3770) — and `undefined` is
   * answered when there is none to evict. A caller that asks with `mayEvict`
   * is already counted in `#arriving`, and is not counted against itself.
   *
   * A known rejoiner's own earlier place is not a second place: it is the one
   * evicted for this socket, whatever its age, since both are one rider's.
   *
   * ⚠️ "Known" is asked of the held seats NOW, for the places and for this
   * socket alike (#3810's review), never read from when a place was taken or
   * a token was looked up: a seat stops being held when its rider is seated
   * again on another socket, and a place that stayed known past that could be
   * evicted by nobody and kept the next rejoiner out. A known rejoiner takes a
   * stranger's place younger than the minimum age once per held seat per
   * minimum age (`#youngEvictions`), and is refused the next time.
   */
  #takeSocketPlace(
    roomId: string,
    mayEvict: boolean,
    rejoins: string | undefined,
  ): true | ProbationPlace | 'later' | undefined {
    const most = this.#options.ceilings?.sockets;
    const counted = mayEvict ? 1 : 0;
    if (most === undefined) return true;
    // #5131: what is kept back for events is taken already, but not for theirs.
    const kept = this.#isReserved(roomId) ? 0 : this.#keptBack().sockets;
    if (this.counts().sockets - counted + kept < most) return true;
    let held = 0;
    for (const each of this.#slots) if (each.alive) held += each.held;
    if (held === 0) return undefined;
    const now = (this.#options.now ?? (() => performance.now()))();
    let own: ProbationPlace | undefined;
    let oldestStranger: ProbationPlace | undefined;
    const known = this.#stillHeld(rejoins) ? rejoins : undefined;
    for (const each of this.#probation) {
      if (known !== undefined && each.rejoins === known) own ??= each;
      else if (!this.#stillHeld(each.rejoins)) oldestStranger ??= each;
    }
    if (own !== undefined || this.#probation.size >= held) {
      if (!mayEvict) return 'later';
      // Every probation place is taken: the oldest that may be is evicted for
      // this one, which may be the rider whose seat it is (#3749's review).
      // Its worker leaves it alone if it is seated or saying hello — and the
      // router leaves it alone while it is younger than the minimum age
      // (#3770), unless this socket is known to be a held seat's rider (#3793).
      let leaving = own;
      if (leaving === undefined) {
        if (oldestStranger === undefined) return undefined;
        const minAge = this.#options.probationMinAgeMs ?? DEFAULT_PROBATION_MIN_AGE_MS;
        if (now - oldestStranger.since < minAge) {
          if (known === undefined) return undefined;
          const last = this.#youngEvictions.get(known);
          if (last !== undefined && now - last < minAge) return undefined;
          for (const [key, at] of this.#youngEvictions) {
            if (now - at >= minAge) this.#youngEvictions.delete(key);
          }
          this.#youngEvictions.set(known, now);
        }
        leaving = oldestStranger;
      }
      this.#evict(leaving);
    }
    const place: ProbationPlace = { evicted: false, since: now, rejoins: known };
    this.#probation.add(place);
    return place;
  }

  /**
   * Everything between the socket ceiling and the hand-over: the lookup, the
   * room's own refusals, the rooms ceiling, and its worker. `undefined` when
   * the socket was answered here.
   */
  async #prepare(
    roomId: string,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    taken: true | ProbationPlace | 'later',
    rejoins: string | undefined,
  ): Promise<{ slot: Slot; message: ToWorker; socketId: string } | undefined> {
    const { found, ending } = await this.#lookUp(roomId);
    if (found.kind === 'unknown') {
      refuseHttp(socket, 404, 'Not Found');
      return undefined;
    }
    // A started race is joined where it is still running, and only there: a
    // started race no live worker holds is never opened again as a lobby.
    const live = this.#placement.get(roomId);
    const running = found.kind === 'started' && live?.alive === true;
    // #948: a room the sweep is ending is over, whatever the lookup read of it.
    if (ending || found.kind === 'ended' || (found.kind === 'started' && !running)) {
      this.#refuseInWords(request, socket, head, 'room-closed');
      return undefined;
    }
    // #3749: the rooms ceiling, before anything is placed or handed on.
    if (live?.alive !== true && this.roomsFull(roomId)) {
      this.#refuseInWords(request, socket, head, 'instance-full');
      return undefined;
    }
    // #3793: past the socket ceiling a socket is taken only to rejoin a held
    // seat, and a seat is held only in a room a live worker holds. So no room
    // is placed for such a socket, and none can be left placed if it is
    // refused further down.
    if (taken !== true && live?.alive !== true) {
      this.#refuseInWords(request, socket, head, 'instance-full');
      return undefined;
    }
    const slot = this.#place(roomId);
    if (slot === undefined) {
      refuseHttp(socket, 503, 'Service Unavailable');
      return undefined;
    }
    await slot.ready;
    // A worker that died before it was ready settles its wait, and is gone.
    if (!slot.alive) {
      refuseHttp(socket, 503, 'Service Unavailable');
      return undefined;
    }
    // #3770: a socket that needs an eviction for its place is given one only
    // now, past the room's own refusals — a room that does not exist, is over
    // or could not start costs nobody their place — and, since #3793, past its
    // worker being ready, so neither does a socket answered 503. Nothing is
    // awaited from here to the hand-over: a place taken here is handed on.
    let place = taken;
    if (place === 'later') {
      const late = this.#takeSocketPlace(roomId, true, rejoins);
      if (late === undefined || late === 'later') {
        this.#refuseInWords(request, socket, head, 'instance-full');
        return undefined;
      }
      place = late;
    }
    if (place !== true && place.evicted) {
      this.#refuseInWords(request, socket, head, 'instance-full');
      return undefined;
    }
    this.#nextSocket += 1;
    const socketId = `${String(slot.index)}-${String(this.#nextSocket)}`;
    const copy: UpgradeRequest = {
      method: request.method ?? 'GET',
      url: request.url ?? '/',
      headers: handshakeHeaders(request.headers),
    };
    slot.sockets.set(socketId, socket);
    slot.socketRooms.set(socketId, roomId);
    if (place !== true) {
      place.slot = slot;
      place.socketId = socketId;
    }
    const message: ToWorker = {
      type: 'socket',
      socketId,
      plan: found.plan,
      // A started race is joined only where it is still held: the worker
      // checks, because a `room-closed` it sent may still be in flight (#897).
      started: found.kind === 'started',
      probation: place !== true,
      request: copy,
      head: head.toString('base64'),
    };
    return { slot, message, socketId };
  }

  /**
   * A socket handed to `slot` is gone: uncounted, its probation place freed,
   * and — when `unheldRoom` says the worker never opened that room — the
   * room's placement given back too, unless another socket for it is still
   * on its way there (#3749's review: a placement is a running room).
   */
  #forget(slot: Slot, socketId: string, unheldRoom?: string): void {
    // Told once: a worker may say it twice.
    if (slot.sockets.delete(socketId)) this.#options.onSocketGone?.(socketId);
    slot.socketRooms.delete(socketId);
    slot.admitted.delete(socketId);
    for (const place of this.#probation) {
      if (place.slot === slot && place.socketId === socketId) this.#probation.delete(place);
    }
    if (unheldRoom === undefined || this.#placement.get(unheldRoom) !== slot) return;
    for (const roomId of slot.socketRooms.values()) if (roomId === unheldRoom) return;
    this.#placement.delete(unheldRoom);
  }

  /**
   * Completes the handshake HERE and refuses the socket in words — `refuse
   * <reason>`, then the close for it — so a client is told why rather than
   * shown a failed upgrade. Counted, if it is `instance-full` (#3749).
   */
  #refuseInWords(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    reason: RefuseReason,
  ): void {
    if (reason === 'instance-full') {
      this.#refusals.set(reason, (this.#refusals.get(reason) ?? 0) + 1);
    }
    resumeReading(socket);
    this.#refuser.handleUpgrade(request, socket, head, (ws) => {
      // `ws` emits `error` for a frame it will not read — one that is not
      // masked, say — and a refused peer may send one in the second it is
      // given. With nobody listening that is thrown, in this process.
      ws.on('error', () => undefined);
      ws.send(encodeMessage({ type: 'refuse', reason }));
      const frame = REFUSAL_CLOSE[reason];
      ws.close(frame.code, frame.reason);
      // #3749's review: `ws` would wait thirty seconds for a peer that never
      // answers the close; one second is what a refused upgrade is given.
      const timer = setTimeout(() => ws.terminate(), REFUSAL_GRACE_MS);
      timer.unref();
      ws.once('close', () => clearTimeout(timer));
    });
  }

  #place(roomId: string): Slot | undefined {
    const placed = this.#placement.get(roomId);
    if (placed?.alive === true) return placed;
    const live = this.#slots.filter((slot) => slot.alive);
    if (live.length === 0) return undefined;
    const slot = live[roomHash(roomId) % live.length] as Slot;
    this.#placement.set(roomId, slot);
    return slot;
  }

  #spawn(index: number): Slot {
    const settings: WorkerSettings = {
      ...this.#options.worker,
      index,
      seatCeiling: this.#options.ceilings?.seated !== undefined,
    };
    const child = fork(this.#options.workerModule ?? WORKER_MODULE, [JSON.stringify(settings)], {
      serialization: 'json',
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    let readied: () => void = () => undefined;
    const slot: Slot = {
      index,
      child,
      alive: true,
      ready: new Promise<void>((done) => {
        readied = done;
      }),
      settle: () => readied(),
      sockets: new Map(),
      socketRooms: new Map(),
      seated: 0,
      held: 0,
      roomSeats: new Map(),
      admitted: new Map(),
      holders: new Set(),
      reserved: 0,
    };
    child.on('message', (message: FromWorker) => {
      this.#fromWorker(slot, message, readied);
    });
    child.on('exit', (code, signal) => {
      this.#died(slot, code, signal);
    });
    child.on('error', () => {
      // An error spawning or signalling is followed by `exit`, or nothing more.
    });
    return slot;
  }

  #fromWorker(slot: Slot, message: FromWorker, readied: () => void): void {
    switch (message.type) {
      case 'ready':
        readied();
        return;
      case 'admit':
        void this.#admit(slot, message);
        return;
      case 'result':
        this.#track(this.#options.onResult?.(message.roomId, message.result));
        return;
      case 'flag':
        this.#track(this.#options.onFlag?.(message.roomId, message.flag));
        return;
      case 'race-started':
        this.#track(this.#options.onRaceStarted?.(message.roomId));
        return;
      case 'race-finished':
        this.#track(this.#options.onRaceFinished?.(message.roomId));
        return;
      case 'room-closed':
        if (this.#placement.get(message.roomId) === slot) this.#placement.delete(message.roomId);
        this.#forgetSeats((roomId) => roomId === message.roomId);
        this.#track(this.#options.onRoomClosed?.(message.roomId, message.phase));
        return;
      case 'seats':
        slot.seated = message.seated;
        slot.held = message.held;
        slot.roomSeats = new Map(message.rooms);
        slot.holders = new Set(
          message.holders.map(([roomId, athleteId]) => holderKey(roomId, athleteId)),
        );
        return;
      case 'socket-seated':
        this.#options.onSocketSeated?.(message.socketId);
        this.#seated(slot, message.socketId);
        // #3793: a rider on probation is back in their seat. Their socket stays
        // counted; the probation place it took is the next rejoiner's.
        for (const place of this.#probation) {
          if (place.slot === slot && place.socketId === message.socketId) {
            this.#probation.delete(place);
          }
        }
        return;
      case 'seat-take': {
        // #3749: every seat on the road and every grant not yet given back,
        // on every worker — so two hellos at once cannot both take the last.
        const most = this.#options.ceilings?.seated;
        let taken = 0;
        for (const each of this.#slots) if (each.alive) taken += each.seated + each.reserved;
        // #5131: and, in any room but an event's own, every seat kept back.
        const kept = this.#isReserved(message.roomId) ? 0 : this.#keptBack().seats;
        const ok = most === undefined || taken + kept < most;
        if (ok) slot.reserved += 1;
        this.#post(slot, { type: 'seat-granted', id: message.id, ok });
        return;
      }
      case 'seat-release':
        slot.reserved = Math.max(0, slot.reserved - 1);
        return;
      case 'socket-closed': {
        const copy = slot.sockets.get(message.socketId);
        this.#forget(slot, message.socketId, message.unheldRoom);
        copy?.destroy();
        return;
      }
      case 'protocol-close':
        // So an operator's log shows why a room let sockets go (#1400): the
        // room, the close reason and how many so far — no athlete, no name.
        this.#options.event?.('room-socket-closed', {
          worker: slot.index,
          room: message.roomId,
          reason: message.reason,
          count: message.count,
        });
        return;
      case 'failed':
        this.#options.event?.('unhandled', { route: null, error: message.error });
        return;
      case 'item-event':
        // A lap race's item event (#1909): the room, a rider id, what happened
        // and an item key — no athlete, no name, no place.
        this.#options.event?.('room-item-event', {
          worker: slot.index,
          room: message.roomId,
          riderId: message.riderId,
          itemEvent: message.event,
          item: message.item,
        });
        return;
      case 'metrics': {
        const waiting = this.#metricsWaiting.get(message.id);
        this.#metricsWaiting.delete(message.id);
        waiting?.resolve({ ...message.metrics, index: slot.index, rssBytes: message.rssBytes });
        return;
      }
      case 'rooms': {
        const waiting = this.#roomsWaiting.get(message.id);
        this.#roomsWaiting.delete(message.id);
        waiting?.resolve(message.rooms);
        return;
      }
      case 'started':
      case 'removed':
      case 'ended': {
        const waiting = this.#startsWaiting.get(message.id);
        this.#startsWaiting.delete(message.id);
        waiting?.resolve(message.ok);
        return;
      }
      case 'seated': {
        const waiting = this.#seatsWaiting.get(message.id);
        this.#seatsWaiting.delete(message.id);
        waiting?.resolve(message.seat ?? undefined);
        return;
      }
      case 'stopped':
        return;
    }
  }

  async #admit(slot: Slot, asked: Extract<FromWorker, { type: 'admit' }>): Promise<void> {
    let admission: Admission | null | 'unread' = null;
    try {
      // A socket already gone is let in to nothing.
      if (slot.sockets.has(asked.socketId)) {
        admission = (await this.#options.admit(asked.roomId, asked.ticket, asked.socketId)) ?? null;
        // Asked again after the wait: a socket gone during it is nobody's.
        if (admission !== null && slot.sockets.has(asked.socketId)) {
          slot.admitted.set(asked.socketId, {
            roomId: asked.roomId,
            athleteId: admission.athleteId,
          });
        }
      }
    } catch {
      // `admit` logs its own.
      admission = 'unread';
    }
    this.#post(slot, { type: 'admitted', id: asked.id, admission });
  }

  /**
   * `socketId` is seated. Its athlete's seat in any other room is given up
   * (#5131): the last room each was seated in is known here for as long as it
   * runs, a seat held for a dropped rider included, so the last one is always
   * the only one.
   */
  #seated(slot: Slot, socketId: string): void {
    const admitted = slot.admitted.get(socketId);
    slot.admitted.delete(socketId);
    if (admitted === undefined || this.#options.oneSeatEach !== true) return;
    const { roomId, athleteId } = admitted;
    const before = this.#seatedIn.get(athleteId);
    this.#seatedIn.set(athleteId, roomId);
    if (before === undefined || before === roomId) return;
    const holding = this.#placement.get(before);
    if (holding?.alive === true) {
      this.#post(holding, { type: 'give-up', roomId: before, athleteId });
    }
  }

  /** How many accounts {@link RouterOptions.oneSeatEach} knows a room of: what a test of the forgetting reads. */
  accountsSeated(): number {
    return this.#seatedIn.size;
  }

  /** The rooms `over` names run no more, and nobody has a seat in them. */
  #forgetSeats(over: (roomId: string) => boolean): void {
    for (const [athleteId, roomId] of this.#seatedIn) {
      if (over(roomId)) this.#seatedIn.delete(athleteId);
    }
  }

  #track(write: Promise<void> | undefined): void {
    if (write === undefined) return;
    const tracked = write
      .catch(() => this.#options.event?.('room-write-failed'))
      .finally(() => this.#pendingWrites.delete(tracked));
    this.#pendingWrites.add(tracked);
  }

  #died(slot: Slot, code: number | null, signal: NodeJS.Signals | null): void {
    slot.alive = false;
    // A socket waiting for it to be ready is answered, not left waiting (#3749's review).
    slot.settle();
    for (const place of this.#probation) if (place.slot === slot) this.#probation.delete(place);
    for (const socketId of slot.sockets.keys()) this.#options.onSocketGone?.(socketId);
    for (const [id, waiting] of this.#startsWaiting) {
      if (waiting.slot !== slot) continue;
      this.#startsWaiting.delete(id);
      waiting.resolve(false);
    }
    for (const [id, waiting] of this.#metricsWaiting) {
      if (waiting.slot !== slot) continue;
      this.#metricsWaiting.delete(id);
      waiting.resolve(undefined);
    }
    for (const [id, waiting] of this.#seatsWaiting) {
      if (waiting.slot !== slot) continue;
      this.#seatsWaiting.delete(id);
      waiting.resolve(undefined);
    }
    for (const [id, waiting] of this.#roomsWaiting) {
      if (waiting.slot !== slot) continue;
      this.#roomsWaiting.delete(id);
      waiting.resolve(undefined);
    }
    if (this.#stopping) {
      // Every socket was closed `1001 server-stopping` by the worker already.
      for (const socket of slot.sockets.values()) socket.destroy();
      slot.sockets.clear();
      slot.socketRooms.clear();
      return;
    }
    const bytes = closeFrameBytes(ROOM_LOST);
    for (const socket of slot.sockets.values()) {
      socket.end(bytes);
      setTimeout(() => socket.destroy(), 1_000).unref();
    }
    slot.sockets.clear();
    slot.socketRooms.clear();
    let rooms = 0;
    for (const [roomId, placed] of this.#placement) {
      if (placed === slot) {
        this.#placement.delete(roomId);
        this.#forgetSeats((each) => each === roomId);
        rooms += 1;
      }
    }
    this.#options.event?.('room-worker-died', {
      worker: slot.index,
      code,
      signal,
      roomsLost: rooms,
    });
    if (this.#options.respawn !== false) {
      const replacement = this.#spawn(slot.index);
      this.#slots[this.#slots.indexOf(slot)] = replacement;
    }
  }

  /** `false` when the worker, or its channel, is gone. */
  #post(slot: Slot, message: ToWorker): boolean {
    if (!slot.alive || !slot.child.connected) return false;
    slot.child.send(message);
    return true;
  }

  /**
   * Graceful shutdown: no socket is taken again, every worker closes its
   * sockets `1001 server-stopping` and exits, and every result a worker handed
   * over has been written before this resolves. A worker still running after
   * `graceMs` is killed.
   */
  async stop(graceMs = 5_000): Promise<void> {
    this.#stopping = true;
    const exits = this.#slots.map(
      (slot) =>
        new Promise<void>((done) => {
          if (slot.child.exitCode !== null || slot.child.signalCode !== null) {
            done();
            return;
          }
          slot.child.once('exit', () => done());
          this.#post(slot, { type: 'shutdown' });
        }),
    );
    const timer = setTimeout(() => {
      for (const slot of this.#slots) slot.child.kill('SIGKILL');
    }, graceMs);
    await Promise.all(exits);
    clearTimeout(timer);
    for (const slot of this.#slots) {
      for (const socket of slot.sockets.values()) socket.destroy();
      slot.sockets.clear();
      slot.socketRooms.clear();
    }
    while (this.#pendingWrites.size > 0) await Promise.all([...this.#pendingWrites]);
    this.#refuser.close();
  }
}
