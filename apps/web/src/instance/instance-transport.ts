// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The one module in this client permitted to talk to an instance**
 * ([#777](https://github.com/openzigs/onyourleft/issues/777),
 * [ADR 0036](../../../../docs/adr/0036-a-self-hostable-instance-server-now.md)
 * D-3 (a)). `privacy/no-network.test.ts` pins exactly one `fetch` here, and a
 * `fetch` — or a socket — anywhere else in the client is a red build. A room's
 * socket (#782) is opened through this module rather than beside it, and that
 * is a change to this file and to that list, never a second module.
 *
 * ## What leaves, exactly
 *
 * Only what `sign-in.ts` and `instance-port.ts` hand {@link InstanceHttp.call}:
 * today, a device's public key, a signed statement, the display name a rider
 * typed when registering, and the session token in `Authorization`. The bodies
 * are built in those two modules and nowhere else, and
 * `privacy/boundaries.test.ts` walks each for a coordinate — this module is a
 * `departing` boundary (ADR 0036 D-3 (d)). No module here can name a camera
 * type (`instance-transport.test.ts` reads the imports). ⚠️ **Since #1106 one
 * picture path DOES end here**: `camera/instance-pose.ts` hands
 * {@link sealedInstance} a side-camera picture as one field of a sealed body,
 * when the rider switched that on. It is the only module that may
 * (`camera/no-picture-reachable.test.ts` §"a picture reaches an instance by
 * one path"), it can only be handed a SEALED channel, and this module still
 * imports nothing of the camera's.
 *
 * ## The request, and what it refuses
 *
 * - **The origin is checked again here** with `address.ts`'s rule, and a
 *   refused origin throws before `fetch` is reached — so a caller that skipped
 *   the check still sends nothing over `http:` to another machine.
 * - **Only a path**, starting with `/` and not `//`, is appended to that
 *   origin: a caller cannot point a request at another host. ⚠️ **And only a
 *   plain one, since #782's review**: a path holding a `.` or `..` segment, a
 *   `?`, a `#`, a `%` or a `\` is refused before anything is sent. `fetch`
 *   normalises dot segments (and a `\` is a `/` to the URL parser), so
 *   `/v1/rooms/x/../../auth/devices/K/revoke?/ticket` used to leave as a
 *   bearer-authenticated `POST /v1/auth/devices/K/revoke` — the caller that
 *   built it from a room id had checked nothing. No caller here sends a query;
 *   one that needs to is given a structured parameter, never a string.
 * - `redirect: 'error'` — a redirect would carry a session token somewhere the
 *   rider did not type. `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`,
 *   `cache: 'no-store'`: nothing ambient rides along, and nothing is kept.
 *   ⚠️ **Except a sealed call's `cache`, since #2796**: see
 *   {@link SEALED_CALL_CACHE}, which says why `no-store` cost every sealed
 *   call a second round trip and kept nothing.
 * - **A time limit** ({@link INSTANCE_TIMEOUT_MILLISECONDS}), because an
 *   instance that never answers must not leave the screen waiting for ever.
 * - **A size limit on the answer** ({@link MAXIMUM_INSTANCE_ANSWER_BYTES}),
 *   read in chunks and abandoned past it, so an instance cannot make the app
 *   hold an unbounded body.
 *
 * ## A room's socket — #782
 *
 * {@link instanceRoomSocket} is the ONE place the client opens a WebSocket,
 * and it is here rather than in a module of its own because ADR 0036 D-3 (a)
 * admits exactly one module for instance traffic: `no-network.test.ts`
 * §`PERMITTED_NETWORK_CALLS` pins one `fetch` AND one `WebSocket` to this
 * file, and either primitive anywhere else in the client is a red build.
 *
 * - **Only a room's socket path** is opened — `/v1/rooms/{roomId}/socket` on
 *   the address's own `socketOrigin` (`wss:` for `https:`, `ws:` for a
 *   loopback `http:`, `address.ts`), with a room id the instance's own router
 *   would accept. ⚠️ Both of a room's paths — the ticket's and the socket's —
 *   come from ONE builder, {@link roomPath}, which refuses any other id; until
 *   #782's review only the socket's was checked, and the ticket's POST
 *   carried the rider's session token wherever a hostile id steered it.
 * - **Text only.** A binary message is not the wire format
 *   (`@onyourleft/protocol`), and the socket is closed on one.
 * - **No credential rides on the socket**: the hello carries a single-use,
 *   30-second ticket minted over {@link InstanceHttp.call} (#772), never the
 *   session token, and a browser WebSocket sends no `Authorization` header.
 * - **What leaves** is `net/room-session.ts`'s hello and reports — a ticket, a
 *   power in watts, a cadence and the client's own clock; never a position
 *   (`@onyourleft/protocol` has no field for one, and
 *   `net/room-session.test.ts` walks every sent message for a coordinate).
 * - **The one thing in the socket's query** is the rejoin token the instance
 *   itself sent beside the ticket (#3793): it goes back to that instance and
 *   nowhere else, says nothing about the rider or the device, and is not the
 *   ticket — which is never in a URL.
 *
 * ## A sealed call — #1191
 *
 * {@link sealedInstance} seals a request to the instance's encryption key
 * (ADR 0047 D-8, D-9) and sends it as `POST /v1/sealed` through the SAME
 * `fetch` as every other call here — `no-network.test.ts` is unchanged, and
 * the bytes leave through this module and nowhere else. What it holds:
 *
 * - **The ephemeral key and the HPKE context live in memory for one request or
 *   one stream** (D-2), inside `@onyourleft/domain`'s `sealRequest`, and are
 *   dropped with the call. Nothing here writes to IndexedDB or `localStorage`,
 *   logs, or calls `exportKey` on a private key.
 * - **The clock offset**, per instance ({@link InstanceClock}). On a sealed
 *   `stale_request` the call re-signs ONCE with the instance's time, keeps the
 *   offset for the next request, and says so above five minutes; a second
 *   `stale_request` says the instance's clock looks wrong. The offset is taken
 *   ONLY from a sealed answer — a plaintext one, which the edge could write, is
 *   never read for it.
 * - **A stream ends `finished` only on its sealed `end` event.** One that
 *   stops without it, or whose next event does not open in order, is `cut`;
 *   resuming is a NEW sealed request naming the last event id opened.
 * - **A key the instance no longer holds** (#2776). A caller that keeps the
 *   instance's verified key for a session, rather than reading the keys before
 *   every request, hands in {@link SealedCallDependencies.refreshKey}: on a
 *   plaintext `instance_key_unknown` the call asks it for the key to seal to
 *   now and is sent again ONCE, and only to a DIFFERENT key. The refusal is
 *   plaintext, so the edge could write it; given the same verified key back,
 *   nothing is sent again. That is the whole guarantee: an edge that forwards
 *   a request and then forges the refusal, after the instance has rotated,
 *   makes the device seal the request again to the new key (a new nonce, so
 *   replay protection does not catch it), and a non-idempotent route may run
 *   twice. An active edge can already do as much by dropping the answer.
 *
 * The instance key is the caller's: from a statement verified under the
 * identity key the device pinned (#1190). Which routes are called sealed is
 * #1192's.
 *
 * ## Which suite, and the probe (#3913, ADR 0109 D-5)
 *
 * With {@link SealedCallDependencies.hybrid}, before anything is sealed:
 *
 * 1. **A trusted hybrid key** (`oyl-instance-key-v2`): the device sets its
 *    mark and seals `v: 2` to it.
 * 2. **The mark and no trusted hybrid key**: the keys are read once more, and
 *    with still none **nothing is sent** (`no-hybrid-key`): a marked device
 *    never seals `v: 1` to that instance.
 * 3. **No mark**: a `v: 1` request goes only once a probe's answer for the
 *    classical key's serial has been READ, and the device is not in "probes
 *    only". Otherwise a probe goes first — `POST /v1/sealed/probe`, no body,
 *    no session, no signature, a fresh `enc` every time — and only a SEALED
 *    reply answers it: with the mark (or `hybrid: true`) the device sets the
 *    mark and reads the keys again; **any sealed reply with no mark is a
 *    negative answer for that serial, whatever it says** — an instance older
 *    than the build answers the probe's unknown path with a sealed
 *    `unauthenticated`; a plaintext reply, or none, is no answer, and the
 *    probe is retried only under the back-off (`hybrid-sealing.ts`).
 *
 * After it: every sealed reply's mark is kept (whole answers and stream
 * events); a `v: 1` request with no readable sealed reply puts the device in
 * "probes only"; a plaintext `sealed_version_refused` to a `v: 1` request
 * sends the device back to the probe (once), and is never "update the app" —
 * it is plaintext, so it may be the edge's (D-7). Every request carries the
 * app's version in its frame header (`appVersion`, D-7).
 */

import {
  PASTED_KEY_PAD_BYTES,
  SEALED_CLOCK_NOTICE_SECONDS,
  SEALED_END_KIND,
  SEALED_PATH,
  sealedEnvelopeLimit,
  sealRequest,
  utf8Decode,
  utf8Encode,
  SEALED_PROBE_PATH,
  type HpkePrimitives,
  type SealedEvent,
  type SealedInstanceKey,
  type SealedRequest,
  type Sha256,
  type SigningKey,
  type XWingEncapsulator,
} from '@onyourleft/domain';

import { readHybridState, writeHybridState, type ProbeBackoff } from './hybrid-sealing';

import { inBrowserCopy } from '../support/release-channel';

import { instanceAddress } from './address';

/** How long one request may take before the app stops waiting. */
export const INSTANCE_TIMEOUT_MILLISECONDS = 15_000;

/** The largest answer the app reads from an instance. */
export const MAXIMUM_INSTANCE_ANSWER_BYTES = 256 * 1024;

/**
 * The largest answer ONE call may ask to read instead — a room's route (#784),
 * which is up to the instance's 900 KiB of GPX in a JSON string. Asked for by
 * {@link InstanceCallOptions.maximumAnswerBytes}, and never more than this.
 */
export const MAXIMUM_ROOM_ROUTE_ANSWER_BYTES = 2 * 1024 * 1024;

/** How a request is sent. The platform's own `fetch` in production. */
export type InstanceSend = (url: string, init: RequestInit) => Promise<Response>;

/** The status and the parsed JSON body — `null` for an empty or unreadable one. */
export interface InstanceAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface InstanceCallOptions {
  readonly body?: Readonly<Record<string, unknown>>;
  readonly token?: string;
  /**
   * A larger answer than {@link MAXIMUM_INSTANCE_ANSWER_BYTES}, for the one
   * call that needs it (a room's route, #784) — clamped to
   * {@link MAXIMUM_ROOM_ROUTE_ANSWER_BYTES}.
   */
  readonly maximumAnswerBytes?: number;
  /**
   * A query string, as names and values (#961: a moderators' list's `limit`
   * and `cursor`). Encoded here with `URLSearchParams` and appended AFTER the
   * path has passed {@link isPlainPath}, so no value — a cursor the instance
   * wrote, say — can reach the path: `?`, `#`, `/` and `%` in it are encoded.
   * A path that carries a `?` of its own is still refused.
   */
  readonly query?: Readonly<Record<string, string>>;
}

/** One instance, reached over HTTP. */
export interface InstanceHttp {
  readonly origin: string;
  call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    options?: InstanceCallOptions,
  ): Promise<InstanceAnswer>;
}

/** Why a request was never made, or never answered. */
export class InstanceUnreachableError extends Error {
  override readonly name = 'InstanceUnreachableError';
  /**
   * #3913 (ADR 0109 D-5): `waiting-for-instance` — a probe must be answered
   * first and is waiting under its back-off; `no-hybrid-key` — the device
   * holds the mark and trusts no post-quantum key. Nothing was sent for either.
   */
  constructor(
    readonly why:
      | 'refused-address'
      | 'refused-path'
      | 'no-answer'
      | 'too-large'
      | 'waiting-for-instance'
      | 'no-hybrid-key',
  ) {
    super(`The instance could not be reached: ${why}.`);
  }
}

async function boundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value.byteLength;
      if (read > limit) throw new InstanceUnreachableError('too-large');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(read);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

async function boundedText(response: Response, limit: number): Promise<string> {
  return new TextDecoder().decode(await boundedBytes(response, limit));
}

function parsed(text: string): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Whether `path` is one this module appends to an origin: absolute, not
 * protocol-relative, and PLAIN — no `.` or `..` segment for `fetch` to
 * normalise away, no `?` or `#` to push the rest into a query or a fragment,
 * no `%` to smuggle either past this check, and no `\`, which the URL parser
 * reads as `/`. See the module header, and #782's review (B1).
 *
 * ⚠️ **And no C0 control character** (#922): the URL parser strips a tab, a
 * line feed and a carriage return from anywhere in a URL, so
 * `/v1/rooms/.\t./auth/x` passed the segment check here and was sent as
 * `/v1/auth/x`. The rest of C0 is refused with them: none has any business
 * in a path this module is handed.
 */
function isPlainPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (/[?#%\\]/.test(path)) return false;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f]/u.test(path)) return false;
  return path
    .slice(1)
    .split('/')
    .every((segment) => segment !== '.' && segment !== '..');
}

/**
 * ⚠️ **The copy that opens in a browser makes no instance request at all**
 * (#5059, ADR 0123 D-7). `shell/offered.ts` hides every screen that would ask
 * for one; this is what makes it true whatever a screen does, because the two
 * primitives below are the only ones this client reaches an instance with.
 */
function refuseInBrowserCopy(): void {
  if (inBrowserCopy()) throw new InstanceUnreachableError('refused-address');
}

/** The platform's own `fetch`: the ONE this client calls an instance with. */
const platformSend: InstanceSend = async (url, init) => {
  refuseInBrowserCopy();
  return fetch(url, init);
};

/**
 * The transport to one instance. Throws {@link InstanceUnreachableError} at
 * once, having sent nothing, for an origin `address.ts` refuses.
 */
export function instanceHttp(origin: string, send?: InstanceSend): InstanceHttp {
  const decision = instanceAddress(origin);
  if (decision.kind !== 'accepted' || decision.origin !== origin) {
    throw new InstanceUnreachableError('refused-address');
  }
  const sender: InstanceSend = send ?? platformSend;
  return {
    origin,
    call: async (method, path, options = {}) => {
      if (!isPlainPath(path)) {
        throw new InstanceUnreachableError('refused-path');
      }
      const headers: Record<string, string> = { accept: 'application/json' };
      if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
      if (options.body !== undefined) headers['content-type'] = 'application/json';
      const query =
        options.query === undefined ? '' : new URLSearchParams(options.query).toString();
      let response: Response;
      try {
        response = await sender(`${origin}${path}${query === '' ? '' : `?${query}`}`, {
          method,
          headers,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
          // ⚠️ `redirect: 'error'` holds in the Android shell only while
          // `capacitor.config.ts` leaves `CapacitorHttp` off: enabled, it
          // patches `fetch` onto the native stack, which ignores this option
          // (#892's review). Keep it off, or route this module around it.
          redirect: 'error',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          signal: AbortSignal.timeout(INSTANCE_TIMEOUT_MILLISECONDS),
        });
      } catch {
        throw new InstanceUnreachableError('no-answer');
      }
      const limit = Math.min(
        options.maximumAnswerBytes ?? MAXIMUM_INSTANCE_ANSWER_BYTES,
        MAXIMUM_ROOM_ROUTE_ANSWER_BYTES,
      );
      return { status: response.status, body: parsed(await boundedText(response, limit)) };
    },
  };
}

/**
 * What a room's socket is to the rest of the client — deliberately not the
 * platform's own type, so no other module can name it (#782).
 */
export interface InstanceSocket {
  /** Send one text message. Dropped when the socket is not open. */
  send(text: string): void;
  /** Close it. Idempotent. */
  close(code?: number, reason?: string): void;
}

/** What a room's socket tells its owner. */
export interface InstanceSocketEvents {
  onOpen(): void;
  onText(text: string): void;
  /** Always called once, whether the socket closed cleanly, failed to open or errored. */
  onClose(code: number, reason: string): void;
}

/** How a socket is opened. The platform's own in production. */
export type OpenInstanceSocket = (url: string, events: InstanceSocketEvents) => InstanceSocket;

/** A room id the instance's router accepts (`room/node/router.ts` §`ROOM_SOCKET_PATH`). */
const ROOM_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Whether the instance's router could route `roomId` — and so whether a room path may be built from it. */
export function isRoomId(roomId: string): boolean {
  return ROOM_ID.test(roomId);
}

/**
 * The ONE builder of a room's paths on an instance — the ticket's
 * (`POST /v1/rooms/{roomId}/ticket`), the socket's, and since #784 and #785 the
 * route's, the result's and the start's, since #789 the in-ride report's, and
 * since #788 a public room's join —
 * so that every one applies {@link isRoomId}. Throws
 * {@link InstanceUnreachableError} `refused-path`, having built nothing, for
 * any other id (#782's review, B1).
 */
export function roomPath(
  roomId: string,
  kind: 'ticket' | 'socket' | 'route' | 'results' | 'start' | 'reports' | 'blocks' | 'join',
): string {
  if (!isRoomId(roomId)) throw new InstanceUnreachableError('refused-path');
  return `/v1/rooms/${roomId}/${kind}`;
}

/**
 * A rejoin token as an instance mints one beside a ticket (#3793,
 * `apps/instance` §`auth/tickets.ts`): unpadded base64url. It is the only
 * thing this client ever puts in a socket's query, so nothing else may pass.
 */
const REJOIN_TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** RFC 6455 §7.4.1: the endpoint received a type of data it cannot accept. */
const UNSUPPORTED_DATA = 1003;

/** `readyState` of an open socket (WHATWG WebSockets §"The WebSocket interface"). */
const OPEN = 1;

const platformSocket: OpenInstanceSocket = (url, events) => {
  refuseInBrowserCopy();
  const socket = new WebSocket(url);
  let closed = false;
  socket.addEventListener('open', () => {
    events.onOpen();
  });
  socket.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string') {
      events.onText(event.data);
    } else {
      socket.close(UNSUPPORTED_DATA, 'text-only');
    }
  });
  socket.addEventListener('close', (event: CloseEvent) => {
    if (closed) return;
    closed = true;
    events.onClose(event.code, event.reason);
  });
  return {
    send: (text) => {
      if (socket.readyState === OPEN) socket.send(text);
    },
    close: (code, reason) => {
      try {
        socket.close(code ?? 1000, reason);
      } catch {
        // An invalid code or an already-closing socket: nothing else to do.
      }
    },
  };
};

/**
 * Open one room's socket on the instance at `origin`. Throws
 * {@link InstanceUnreachableError} at once, having opened nothing, for an
 * origin `address.ts` refuses or a room id the instance could not route.
 *
 * `rejoinToken` is what the instance sent beside the ticket (#3793): it goes
 * on the upgrade as `?rejoin=…`, where the instance's router reads whose
 * socket this is before any hello, so a rider coming back to a held seat is
 * not kept out by strangers' sockets on a full instance. It is not the ticket
 * and admits nobody. Anything that is not such a token is left off, and the
 * socket opens without one.
 */
export function instanceRoomSocket(
  origin: string,
  roomId: string,
  events: InstanceSocketEvents,
  open?: OpenInstanceSocket,
  rejoinToken?: string,
): InstanceSocket {
  const decision = instanceAddress(origin);
  if (decision.kind !== 'accepted' || decision.origin !== origin) {
    throw new InstanceUnreachableError('refused-address');
  }
  const query =
    rejoinToken !== undefined && REJOIN_TOKEN.test(rejoinToken) ? `?rejoin=${rejoinToken}` : '';
  return (open ?? platformSocket)(
    `${decision.socketOrigin}${roomPath(roomId, 'socket')}${query}`,
    events,
  );
}

// --- Sealed calls — #1191, ADR 0047 D-8, D-9 --------------------------------

/** The longest {@link SealedCallOptions.timeoutMilliseconds} a call may ask for. */
export const MAXIMUM_SEALED_CALL_MILLISECONDS = 60_000;

/** How long a sealed stream may run before the app stops reading it. */
export const SEALED_STREAM_TIMEOUT_MILLISECONDS = 10 * 60_000;

/**
 * How long a sealed stream may be silent before it is read as dropped
 * (#1102): past the longest heartbeat interval an instance may be set to
 * (60 s), so a healthy stream is never cut for being quiet, and a tunnel that
 * stopped forwarding without closing is noticed in well under a minute and a
 * half rather than at {@link SEALED_STREAM_TIMEOUT_MILLISECONDS}.
 */
export const SEALED_STREAM_IDLE_MILLISECONDS = 75_000;

/**
 * The offset between this device's clock and each instance's, in seconds,
 * kept in memory and replaced only by a later SEALED `stale_request` (D-9).
 */
export interface InstanceClock {
  offsetSeconds(origin: string): number;
  setOffset(origin: string, seconds: number): void;
}

export function createInstanceClock(): InstanceClock {
  const offsets = new Map<string, number>();
  return {
    offsetSeconds: (origin) => offsets.get(origin) ?? 0,
    setOffset: (origin, seconds) => {
      offsets.set(origin, seconds);
    },
  };
}

/**
 * The two things a rider is told about clocks (D-9). ⚠️ **Draft wording**,
 * for the owner's approval in #1191's pull request (D-14 Q6).
 */
export function clockOffsetNotice(minutes: number): string {
  return `This phone’s clock is off by about ${String(minutes)} minutes from your instance’s. Sealed requests may fail until the date and time are set automatically.`;
}

/** Said on a second `stale_request`: the box's clock is the one moving. Draft, as above. */
export const INSTANCE_CLOCK_WRONG_NOTICE =
  'Your instance’s clock looks wrong; ask its operator to check it.';

export type SealedNotice =
  | { readonly kind: 'clock-offset'; readonly minutes: number; readonly text: string }
  | { readonly kind: 'instance-clock-wrong'; readonly text: string };

/** What a sealed call needs beyond the address. */
export interface SealedCallDependencies {
  /** The instance's encryption key, from its statement verified under the pinned identity key. */
  readonly instanceKey: SealedInstanceKey;
  /**
   * The key that signs: the session's device key, or for a sessionless call
   * the key its inner statement adds. `null` only for `recover/email` (D-8).
   */
  readonly signingKey: SigningKey | null;
  /** HPKE's six primitives — `@onyourleft/store`'s `webCryptoHpkePrimitives`. */
  readonly primitives: HpkePrimitives<unknown>;
  readonly sha256: Sha256;
  readonly clock: InstanceClock;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /**
   * The key to seal to now, after the instance answered a plaintext
   * `instance_key_unknown` to a request sealed to `used` (#2776): read again and
   * verified under the pin by the caller, or `undefined` for none. The request
   * is sent again once, and only when the key is not `used`. Without it, the
   * refusal is the answer.
   */
  readonly refreshKey?: (used: SealedInstanceKey) => Promise<SealedInstanceKey | undefined>;
  /**
   * The X-Wing suite and the probe (#3913, ADR 0109 D-5). Required (#3935):
   * a call without it would seal classically and ignore the mark, and nothing
   * but the type stops a new path from leaving it out.
   */
  readonly hybrid: HybridSealing;
}

/** What a sealed call needs for ADR 0109 D-5: the suite, the mark and the probe. */
export interface HybridSealing {
  /** X-Wing's `Encaps`: `@onyourleft/store`'s `webXWingEncapsulator`. */
  readonly xwing: XWingEncapsulator;
  /** The app's version, which every request's frame header carries (D-7). */
  readonly appVersion?: string;
  /** Where the mark, the negative answer and "probes only" are kept, by origin. */
  readonly storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  };
  /** The X-Wing key from a TRUSTED `oyl-instance-key-v2` statement, now, or `undefined`. */
  readonly hybridKey?: SealedInstanceKey;
  /** The keys read again and judged under the pin: the classical and the hybrid key trusted now. */
  readonly refresh: () => Promise<{
    readonly classical?: SealedInstanceKey;
    readonly hybrid?: SealedInstanceKey;
  }>;
  /** This instance's probe back-off: one per port, so every call shares it. */
  readonly backoff: ProbeBackoff;
}

export interface SealedCallOptions {
  readonly body?: Readonly<Record<string, unknown>>;
  readonly token?: string;
  /** A pasted key travels in this request: pad it to at least 1 KiB (D-9). */
  readonly pastedKey?: boolean;
  readonly maximumAnswerBytes?: number;
  /**
   * How long this ONE call may take, in place of
   * {@link INSTANCE_TIMEOUT_MILLISECONDS} (#1106): a side-camera picture waits
   * for a model to look at it, which a box at home takes longer over than an
   * instance takes to answer anything else. Never more than
   * {@link MAXIMUM_SEALED_CALL_MILLISECONDS}.
   */
  readonly timeoutMilliseconds?: number;
  /**
   * A query string, as names and values (#1192: a moderators' list's `limit`
   * and `cursor`), encoded with `URLSearchParams` and appended to the INNER
   * path after it has passed {@link isPlainPath}, as {@link instanceHttp} does.
   * A name with several values is sent once for each (#5119).
   */
  readonly query?: Readonly<Record<string, string | readonly string[]>>;
}

/** A sealed call's answer: the INNER status and body, and anything the rider must be told. */
export interface SealedInstanceAnswer extends InstanceAnswer {
  readonly notice?: SealedNotice;
  /**
   * #4473: whether the answer came sealed from the instance. `false` for a
   * plaintext answer, whose status anything between could have written.
   */
  readonly sealed?: boolean;
}

export interface SealedStreamOptions {
  readonly token?: string;
  readonly method?: 'GET' | 'POST';
  readonly body?: Readonly<Record<string, unknown>>;
  /** Resume after this event id: a NEW sealed request (D-9). */
  readonly lastEventId?: string;
  /**
   * Stop reading (#1102): the page went away, or the rider cancelled. The
   * stream ends `cut`, so a later request can resume it after its last id.
   */
  readonly signal?: AbortSignal;
  /**
   * How long the stream may be silent — no event and no heartbeat — before it
   * is read as dropped and ends `cut` (#1102). An instance sends a heartbeat
   * at most every 60 s (`apps/instance` §`MAXIMUM_HEARTBEAT_MS`), so the
   * default, {@link SEALED_STREAM_IDLE_MILLISECONDS}, is past that.
   */
  readonly idleMilliseconds?: number;
  /** Each event as it opens, in order. Never the `end` event. */
  onEvent(event: { readonly id: string; readonly kind: string; readonly data: string }): void;
}

/** How a stream ended. */
export interface SealedStreamResult {
  /** `finished` only on the sealed `end` event; anything else is `cut`. */
  readonly outcome: 'finished' | 'cut';
  /** The last event id opened — what a resume names. */
  readonly lastEventId?: string;
  /** When the instance refused instead of streaming: its status and body. */
  readonly refused?: InstanceAnswer;
  readonly notice?: SealedNotice;
}

export interface SealedInstance {
  readonly origin: string;
  call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    options?: SealedCallOptions,
  ): Promise<SealedInstanceAnswer>;
  /**
   * A call answered with BYTES (#1192: an original activity file, #776): the
   * inner status and the opened body exactly as the route wrote it.
   */
  bytes(
    path: string,
    options?: SealedCallOptions,
  ): Promise<{ readonly status: number; readonly bytes: Uint8Array }>;
  stream(path: string, options: SealedStreamOptions): Promise<SealedStreamResult>;
  /**
   * The rider's tap (ADR 0109 D-5): one probe at once, the back-off started
   * again — `false` when the last tap was too recent and nothing was sent.
   * Resolves once the probe's answer was read; throws as a call does.
   */
  probeNow(): Promise<boolean>;
}

function isSealedReply(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'nonce' in body && 'ct' in body;
}

function staleTime(body: unknown): number | undefined {
  const record = body as { error?: { code?: unknown }; instanceTime?: unknown } | null;
  return record?.error?.code === 'stale_request' && typeof record.instanceTime === 'number'
    ? record.instanceTime
    : undefined;
}

/** Whether a plaintext refusal says the instance does not hold the key a request was sealed to. */
function keyUnknown(body: unknown): boolean {
  return (body as { error?: { code?: unknown } } | null)?.error?.code === 'instance_key_unknown';
}

/** Whether a plaintext refusal is the early-refuse setting's (ADR 0109 D-7). */
function versionRefused(body: unknown): boolean {
  return (body as { error?: { code?: unknown } } | null)?.error?.code === 'sealed_version_refused';
}

/**
 * A sealed call's fetch cache mode (#2796): `default`, where every other call
 * here says `no-store`.
 *
 * ⚠️ **`no-store` made the browser ask a CORS preflight before EVERY sealed
 * call.** The `POST /v1/sealed` carries `content-type: application/json` (and
 * `Authorization` when signed in), so it is preflighted, and the instance
 * allows the preflight to be cached for ten minutes
 * (`apps/instance/src/handler.ts` §`PREFLIGHT_MAX_AGE_SECONDS`). Chromium,
 * which is the Android WebView, never stores a preflight's result for a
 * request whose cache mode is `no-store` (`LOAD_DISABLE_CACHE`, in
 * `services/network/cors/preflight_controller.cc`), and skips the lookup for
 * `no-cache` too — measured on 2026-11-17 against the owner's tunnel, one
 * `OPTIONS` per call with either and one per ten minutes with `default`. So
 * every AI decision of a race paid a second round trip through the tunnel to
 * the instance before its own (about 0.5 s on that tunnel), on top of the
 * model's time and inside the pacer's five-second limit.
 *
 * And `no-store` kept nothing here that `default` keeps: a sealed call is
 * always a `POST`, and a browser's HTTP cache answers no `fetch` `POST` from
 * the cache; the instance says `cache-control: no-store` on every answer; and
 * a sealed reply opens only under the HPKE context this call drops with the
 * call (D-2), so a copy of it is ciphertext to everybody. What IS kept is the
 * preflight's answer — the methods and the two header names the instance
 * allows on `/v1/sealed`, which is what the cache is for. Nothing else
 * changes: no credentials, no referrer, no redirect, and the same one `fetch`
 * (`privacy/no-network.test.ts`).
 */
export const SEALED_CALL_CACHE: RequestCache = 'default';

/**
 * Sealed calls to the instance at `origin` (#1191). Throws
 * {@link InstanceUnreachableError} at once, having sent nothing, for an
 * origin `address.ts` refuses or a path {@link isPlainPath} refuses.
 */
export function sealedInstance(
  origin: string,
  sealing: SealedCallDependencies,
  send?: InstanceSend,
): SealedInstance {
  const decision = instanceAddress(origin);
  if (decision.kind !== 'accepted' || decision.origin !== origin) {
    throw new InstanceUnreachableError('refused-address');
  }
  const sender: InstanceSend = send ?? platformSend;
  const now = sealing.now ?? (() => Date.now());
  /** The key requests are sealed to: the caller's, until {@link rekeyed} replaces it (#2776). */
  let instanceKey = sealing.instanceKey;

  async function seal(
    key: SealedInstanceKey,
    method: string,
    path: string,
    body: Readonly<Record<string, unknown>> | undefined,
    token: string | undefined,
    extra: { pastedKey?: boolean; lastEventId?: string },
  ): Promise<SealedRequest> {
    return sealRequest({
      primitives: sealing.primitives,
      sha256: sealing.sha256,
      instanceOrigin: origin,
      instanceKey: key,
      sessionToken: token ?? null,
      method,
      path,
      body: body === undefined ? null : utf8Encode(JSON.stringify(body)),
      issuedAt: Math.floor(now() / 1000) + sealing.clock.offsetSeconds(origin),
      ...(sealing.signingKey === null ? {} : { signer: sealing.signingKey }),
      ...(extra.lastEventId === undefined ? {} : { lastEventId: extra.lastEventId }),
      ...(extra.pastedKey === true ? { minimumPadding: PASTED_KEY_PAD_BYTES } : {}),
      xwing: hybrid.xwing,
      ...(hybrid.appVersion === undefined ? {} : { appVersion: hybrid.appVersion }),
    });
  }

  // --- ADR 0109 D-5: the suite, the mark and the probe (#3913) ----------------

  const hybrid = sealing.hybrid;
  let hybridKey = hybrid.hybridKey;
  const state = () => readHybridState(hybrid.storage, origin);
  const keep = (change: Parameters<typeof writeHybridState>[2]) => {
    writeHybridState(hybrid.storage, origin, change);
  };

  /** The keys read again: both kept for every later request. */
  async function refreshed(): Promise<void> {
    const keys = await hybrid.refresh();
    if (keys.classical !== undefined) instanceKey = keys.classical;
    hybridKey = keys.hybrid;
    if (hybridKey !== undefined) keep({ hybridRequired: true });
  }

  /**
   * One probe, sealed `v: 1` to the classical key: `true` when its answer was
   * READ (the state is then the answer's), and an `InstanceUnreachableError`
   * `waiting-for-instance` when there was none — or the back-off says wait.
   */
  async function probe(): Promise<void> {
    if (!hybrid.backoff.mayProbe(now())) throw new InstanceUnreachableError('waiting-for-instance');
    const key = instanceKey;
    const unanswered = (): never => {
      hybrid.backoff.failed(now());
      throw new InstanceUnreachableError('waiting-for-instance');
    };
    let answer: Awaited<ReturnType<typeof whole>>;
    for (let attempt = 0; ; attempt += 1) {
      // A fresh encapsulation every attempt: never the same bytes twice.
      const sealed = await sealRequest({
        primitives: sealing.primitives,
        sha256: sealing.sha256,
        instanceOrigin: origin,
        instanceKey: key,
        sessionToken: null,
        method: 'POST',
        path: SEALED_PROBE_PATH,
        body: null,
        issuedAt: Math.floor(now() / 1000) + sealing.clock.offsetSeconds(origin),
        ...(hybrid.appVersion === undefined ? {} : { appVersion: hybrid.appVersion }),
      });
      try {
        answer = await whole(
          sealed,
          await post(sealed, undefined, INSTANCE_TIMEOUT_MILLISECONDS),
          MAXIMUM_INSTANCE_ANSWER_BYTES,
        );
      } catch {
        return unanswered();
      }
      // A plaintext answer is no answer: an edge could have written it.
      if (!answer.sealed) return unanswered();
      const instanceTime = staleTime(answer.body);
      if (instanceTime === undefined || attempt > 0) break;
      learnOffset(instanceTime);
    }
    hybrid.backoff.succeeded();
    const said = answer.body as { hybrid?: unknown } | null;
    if (answer.hybridRequired || said?.hybrid === true) {
      keep({ hybridRequired: true, probesOnly: false });
      await refreshed();
      return;
    }
    // ANY sealed reply opened under the probe's own keys with no mark — an
    // older instance's sealed `unauthenticated` included — is a negative
    // answer, for the serial the probe was sealed to and no other.
    keep({ negativeSerial: key.serial, probesOnly: false });
  }

  /** The key the next request is sealed to, after the probe when one is owed (D-5). */
  async function suiteKey(): Promise<SealedInstanceKey> {
    for (let step = 0; step < 3; step += 1) {
      if (hybridKey !== undefined) {
        keep({ hybridRequired: true });
        return hybridKey;
      }
      const held = state();
      if (held.hybridRequired) {
        await refreshed();
        if (hybridKey !== undefined) return hybridKey;
        throw new InstanceUnreachableError('no-hybrid-key');
      }
      if (
        !held.probesOnly &&
        instanceKey.serial !== undefined &&
        held.negativeSerial === instanceKey.serial
      ) {
        return instanceKey;
      }
      await probe();
    }
    throw new InstanceUnreachableError('waiting-for-instance');
  }

  /** What a request's answer says for D-5: the mark kept, or "probes only" after none. */
  function observed(key: SealedInstanceKey, answer: { sealed: boolean; hybridRequired?: boolean }) {
    if (answer.sealed && answer.hybridRequired === true) keep({ hybridRequired: true });
    else if (!answer.sealed && key.hybrid !== true) keep({ probesOnly: true });
  }

  /**
   * A `v: 1` request that got no readable reply: probes only, then the error as
   * it was. EVERY unreachable error raised after the send counts — a reply
   * padded past the limit (`too-large`) is as unreadable as none, and an edge
   * must not hide D-5 limit 2 behind it.
   */
  function unanswered(key: SealedInstanceKey, error: unknown): never {
    if (error instanceof InstanceUnreachableError && key.hybrid !== true) {
      keep({ probesOnly: true });
    }
    throw error;
  }

  async function post(
    sealed: SealedRequest,
    token: string | undefined,
    timeout: number,
    stop?: AbortSignal,
  ) {
    const headers: Record<string, string> = {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    };
    if (token !== undefined) headers.authorization = `Bearer ${token}`;
    try {
      return await sender(`${origin}${SEALED_PATH}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(sealed.envelope),
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: SEALED_CALL_CACHE,
        signal:
          stop === undefined
            ? AbortSignal.timeout(timeout)
            : AbortSignal.any([AbortSignal.timeout(timeout), stop]),
      });
    } catch {
      throw new InstanceUnreachableError('no-answer');
    }
  }

  /**
   * A whole answer: a plaintext refusal as it is (only a non-200 can be one —
   * the instance answers a sealed 200 or a plaintext refusal before Open), or
   * the sealed reply opened. A 200 that is not a sealed reply, or a reply that
   * does not open, can only be the edge's, so it is no answer. ⚠️ The OPENED
   * body is held to `innerLimit` too (#1192): the envelope's own bound allows
   * for padding, so an answer a plaintext call would refuse as too large must
   * not pass because it came sealed.
   */
  async function whole(sealed: SealedRequest, response: Response, innerLimit: number) {
    const raw = await boundedBytes(response, sealedEnvelopeLimit(innerLimit));
    const body = parsed(new TextDecoder().decode(raw));
    if (response.status !== 200)
      return { status: response.status, body, bytes: raw, sealed: false, hybridRequired: false };
    if (!isSealedReply(body)) throw new InstanceUnreachableError('no-answer');
    try {
      const reply = await sealed.openReply(body);
      if (reply.body.byteLength > innerLimit) throw new InstanceUnreachableError('too-large');
      return {
        status: reply.status,
        body: parsed(utf8Decode(reply.body) ?? ''),
        bytes: reply.body,
        sealed: true,
        hybridRequired: reply.hybridRequired,
      };
    } catch (error) {
      if (error instanceof InstanceUnreachableError) throw error;
      throw new InstanceUnreachableError('no-answer');
    }
  }

  /**
   * The offset from a SEALED `stale_request`, kept; and whether to tell the
   * rider. Never from a plaintext answer, which the edge could write.
   */
  function learnOffset(instanceTime: number): SealedNotice | undefined {
    const offset = instanceTime - Math.floor(now() / 1000);
    sealing.clock.setOffset(origin, offset);
    if (Math.abs(offset) <= SEALED_CLOCK_NOTICE_SECONDS) return undefined;
    const minutes = Math.round(Math.abs(offset) / 60);
    return { kind: 'clock-offset', minutes, text: clockOffsetNotice(minutes) };
  }

  const WRONG: SealedNotice = { kind: 'instance-clock-wrong', text: INSTANCE_CLOCK_WRONG_NOTICE };

  /**
   * Whether to send a request sealed to `used` again (#2776): only on a
   * PLAINTEXT `instance_key_unknown`, and only when the caller hands back a
   * key that is not `used`, which every later request is then sealed to.
   */
  async function rekeyed(used: SealedInstanceKey, answer: { sealed: boolean; body: unknown }) {
    if (answer.sealed || !keyUnknown(answer.body)) return false;
    if (used.hybrid === true) {
      // #3913: the hybrid key was refused: read both keys again.
      await refreshed();
      return hybridKey !== undefined && hybridKey.keyId !== used.keyId;
    }
    if (sealing.refreshKey === undefined) return false;
    const fresh = await sealing.refreshKey(used);
    if (fresh === undefined || fresh.keyId === used.keyId) return false;
    instanceKey = fresh;
    return true;
  }

  /**
   * One whole sealed call, re-signed once on a sealed `stale_request` (D-9),
   * and sealed again once to a fresh key on a plaintext `instance_key_unknown`
   * (#2776).
   */
  async function wholeCall(
    method: string,
    path: string,
    options: SealedCallOptions,
  ): Promise<{
    status: number;
    body: unknown;
    bytes: Uint8Array;
    sealed: boolean;
    notice?: SealedNotice;
  }> {
    if (!isPlainPath(path)) throw new InstanceUnreachableError('refused-path');
    const query = new URLSearchParams(
      Object.entries(options.query ?? {}).flatMap(([name, value]) =>
        (typeof value === 'string' ? [value] : value).map((each) => [name, each]),
      ),
    ).toString();
    const inner = query === '' ? path : `${path}?${query}`;
    const limit = Math.min(
      options.maximumAnswerBytes ?? MAXIMUM_INSTANCE_ANSWER_BYTES,
      MAXIMUM_ROOM_ROUTE_ANSWER_BYTES,
    );
    const timeout = Math.min(
      options.timeoutMilliseconds ?? INSTANCE_TIMEOUT_MILLISECONDS,
      MAXIMUM_SEALED_CALL_MILLISECONDS,
    );
    const sendTo = async (key: SealedInstanceKey) => {
      const sealed = await seal(key, method, inner, options.body, options.token, options);
      let answer: Awaited<ReturnType<typeof whole>>;
      try {
        answer = await whole(sealed, await post(sealed, options.token, timeout), limit);
      } catch (error) {
        return unanswered(key, error);
      }
      observed(key, answer);
      return answer;
    };
    const attempt = async () => {
      let key = await suiteKey();
      let answer = await sendTo(key);
      if (await rekeyed(key, answer)) {
        key = await suiteKey();
        answer = await sendTo(key);
      }
      // D-7: plaintext, so maybe the edge's. Never "update the app": read the
      // keys again and probe — once — and send again under what that says.
      if (!answer.sealed && key.hybrid !== true && versionRefused(answer.body)) {
        keep({ negativeSerial: undefined, probesOnly: true });
        await refreshed();
        key = await suiteKey();
        answer = await sendTo(key);
      }
      return answer;
    };
    const first = await attempt();
    const instanceTime = first.sealed ? staleTime(first.body) : undefined;
    if (instanceTime === undefined) return first;
    const notice = learnOffset(instanceTime);
    const second = await attempt();
    if (second.sealed && staleTime(second.body) !== undefined) return { ...second, notice: WRONG };
    return { ...second, ...(notice === undefined ? {} : { notice }) };
  }

  return {
    origin,

    async call(method, path, options = {}) {
      const answer = await wholeCall(method, path, options);
      return {
        status: answer.status,
        body: answer.body,
        sealed: answer.sealed,
        ...(answer.notice === undefined ? {} : { notice: answer.notice }),
      };
    },

    async bytes(path, options = {}) {
      const answer = await wholeCall('GET', path, options);
      return { status: answer.status, bytes: answer.bytes };
    },

    async stream(path, options) {
      if (!isPlainPath(path)) throw new InstanceUnreachableError('refused-path');
      let notice: SealedNotice | undefined;
      /** One stream request sealed to `key`: its answer when the instance refused instead. */
      const open = async (key: SealedInstanceKey) => {
        const sealed = await seal(key, options.method ?? 'GET', path, options.body, options.token, {
          ...(options.lastEventId === undefined ? {} : { lastEventId: options.lastEventId }),
        });
        let response: Response;
        let refused: Awaited<ReturnType<typeof whole>> | undefined;
        try {
          response = await post(
            sealed,
            options.token,
            SEALED_STREAM_TIMEOUT_MILLISECONDS,
            options.signal,
          );
          refused = (response.headers.get('content-type') ?? '').startsWith('text/event-stream')
            ? undefined
            : await whole(sealed, response, MAXIMUM_INSTANCE_ANSWER_BYTES);
        } catch (error) {
          return unanswered(key, error);
        }
        if (refused !== undefined) observed(key, refused);
        return { sealed, response, refused, key };
      };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const key = await suiteKey();
        let sent = await open(key);
        // #2776: sealed again once to a fresh key; that send is not the clock's retry.
        if (sent.refused !== undefined && (await rekeyed(key, sent.refused))) {
          sent = await open(await suiteKey());
        }
        const { sealed, response, refused: answer } = sent;
        if (answer !== undefined) {
          const instanceTime = answer.sealed ? staleTime(answer.body) : undefined;
          if (instanceTime !== undefined && attempt === 0) {
            notice = learnOffset(instanceTime);
            continue;
          }
          if (instanceTime !== undefined) notice = WRONG;
          return {
            outcome: 'cut',
            refused: { status: answer.status, body: answer.body },
            ...(options.lastEventId === undefined ? {} : { lastEventId: options.lastEventId }),
            ...(notice === undefined ? {} : { notice }),
          };
        }
        const read = await readStream(sealed, response, options, (marked) => {
          if (marked) keep({ hybridRequired: true });
        });
        // A stream whose first event never opened is no readable sealed reply.
        if (read.opened === 0 && sent.key.hybrid !== true) keep({ probesOnly: true });
        return {
          outcome: read.outcome,
          ...(read.lastEventId === undefined ? {} : { lastEventId: read.lastEventId }),
          ...(notice === undefined ? {} : { notice }),
        };
      }
      throw new InstanceUnreachableError('no-answer');
    },

    async probeNow() {
      if (!hybrid.backoff.retryNow(now())) return false;
      await probe();
      return true;
    },
  };
}

/** A stream's frames, each opened in order; `finished` only on its sealed `end`. */
async function readStream(
  sealed: SealedRequest,
  response: Response,
  options: SealedStreamOptions,
  onMark: (hybridRequired: boolean) => void = () => undefined,
): Promise<Pick<SealedStreamResult, 'outcome' | 'lastEventId'> & { readonly opened: number }> {
  const opener = sealed.streamOpener();
  let lastEventId = options.lastEventId;
  /** How many events opened: none means no readable sealed reply (ADR 0109 D-5). */
  let opened = 0;
  const result = (outcome: 'finished' | 'cut') => ({
    outcome,
    opened,
    ...(lastEventId === undefined ? {} : { lastEventId }),
  });
  if (response.body === null) return result('cut');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array> | undefined;
      try {
        chunk = await readWithin(
          reader,
          options.idleMilliseconds ?? SEALED_STREAM_IDLE_MILLISECONDS,
          options.signal,
        );
      } catch {
        return result('cut');
      }
      // Silent past the idle bound, or told to stop: dropped, and resumable.
      if (chunk === undefined) return result('cut');
      buffered += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      if (buffered.length > sealedEnvelopeLimit(MAXIMUM_INSTANCE_ANSWER_BYTES)) {
        return result('cut');
      }
      const blocks = buffered.split('\n\n');
      buffered = chunk.done ? '' : (blocks.pop() ?? '');
      for (const block of blocks) {
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice('data: '.length));
        if (data.length !== 1) continue;
        let event: SealedEvent;
        try {
          event = await opener.open(data[0] as string);
        } catch {
          return result('cut');
        }
        opened += 1;
        onMark(event.hybridRequired);
        if (event.kind === SEALED_END_KIND) return result('finished');
        lastEventId = event.id;
        options.onEvent({ id: event.id, kind: event.kind, data: utf8Decode(event.data) ?? '' });
      }
      if (chunk.done) return result('cut');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * The next chunk, or `undefined` when nothing — not even a heartbeat — came
 * within `idle` milliseconds, or `stop` was aborted first (#1102).
 */
async function readWithin(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idle: number,
  stop: AbortSignal | undefined,
): Promise<ReadableStreamReadResult<Uint8Array> | undefined> {
  if (stop?.aborted === true) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onStop: (() => void) | undefined;
  const quiet = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
    }, idle);
    onStop = () => {
      resolve(undefined);
    };
    stop?.addEventListener('abort', onStop, { once: true });
  });
  try {
    return await Promise.race([reader.read(), quiet]);
  } finally {
    clearTimeout(timer);
    if (onStop !== undefined) stop?.removeEventListener('abort', onStop);
  }
}
