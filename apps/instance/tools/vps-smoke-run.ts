// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The client half of `apps/instance/deploy/vps/smoke.sh` (#3729): what one
 * rider's device does against the VPS deploy, through Caddy, from a container
 * on the deploy's own network. `smoke.sh` runs each step in a fresh container
 * with a fixed IPv4 or IPv6 address, so the address the instance sees is one
 * the script knows and can grep the logs for.
 *
 * Every step prints ONE JSON object of counts and booleans: no token, no key,
 * no address. The script turns each into PASS or FAIL lines.
 */

import type { webcrypto } from 'node:crypto';

import { encodeMessage, decodeRoomMessage } from '@onyourleft/protocol';
import { WebSocket } from 'ws';

import { pairOf, type RiderKey } from './race-load-run.ts';
import type { Device } from './replan-round-trip-run.ts';
import { hello, signIn, socketUrl, ticketFor } from './tunnel-soak-run.ts';

/** How many answers had each status: `{ "200": 3, "429": 1 }`. */
export function tally(statuses: readonly number[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const status of statuses) counts[String(status)] = (counts[String(status)] ?? 0) + 1;
  return counts;
}

/** A well-formed room code that no room holds: the same answer as a wrong one (`not_found`). */
export const WRONG_ROOM_CODE = '00000-00000-00000';

/**
 * `count` plain requests to `path`, one after another, each with the extra
 * headers: how many answered each status (`0` for no answer), and the named
 * response headers of the last answer (`null` where it had none).
 */
export async function requests(options: {
  readonly url: string;
  readonly path: string;
  readonly method: 'GET' | 'POST';
  readonly count: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: () => unknown;
  readonly read?: readonly string[];
}): Promise<{ statuses: Record<string, number>; headers: Record<string, string | null> }> {
  const statuses: number[] = [];
  const headers: Record<string, string | null> = {};
  for (let i = 0; i < options.count; i += 1) {
    try {
      const response = await fetch(`${options.url}${options.path}`, {
        method: options.method,
        redirect: 'manual',
        headers: {
          ...options.headers,
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body()) }),
      });
      await response.arrayBuffer();
      statuses.push(response.status);
      for (const name of options.read ?? []) headers[name] = response.headers.get(name);
    } catch {
      statuses.push(0);
    }
  }
  return { statuses: tally(statuses), headers };
}

/** A challenge request's body: a fresh key each time, so the per-key limit never answers. */
export function challengeBody(): { publicKey: string } {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return { publicKey: Buffer.from(bytes).toString('hex') };
}

/** Sign each key in, one after another, through the instance's own sign-in. */
async function devicesFor(url: string, keys: readonly RiderKey[]): Promise<Device[]> {
  const devices: Device[] = [];
  for (const [i, key] of keys.entries()) {
    const pair: webcrypto.CryptoKeyPair = await pairOf(key);
    devices.push(await signIn(url, `Smoke ${String(i + 1)}`, pair));
  }
  return devices;
}

/**
 * Each key signs in and tries a wrong room code `tries` times with
 * `POST /v1/rooms/join`: what the per-address join bucket counts.
 */
export async function joins(options: {
  readonly url: string;
  readonly keys: readonly RiderKey[];
  readonly tries: number;
}): Promise<Record<string, number>> {
  const statuses: number[] = [];
  for (const device of await devicesFor(options.url, options.keys)) {
    for (let i = 0; i < options.tries; i += 1) {
      statuses.push(
        (await device.call('POST', '/v1/rooms/join', { code: WRONG_ROOM_CODE })).status,
      );
    }
  }
  return tally(statuses);
}

/** What one rider's socket saw. */
export interface SocketReport {
  readonly welcomed: boolean;
  readonly closed: boolean;
  readonly closeCode: number | null;
  readonly frames: number;
  /** Frames that arrived after `markAfterMs` from the start. */
  readonly framesAfterMark: number;
  readonly pings: number;
}

/**
 * Riders join `roomId` and stay for `seconds`. With `report`, each sends a
 * power report twice a second once welcomed, as a riding client does; without
 * it, each sends nothing at all (a lobby) and only answers the instance's
 * pings, as `ws` does by itself. `onWelcomed` runs once every rider is in.
 */
export async function ride(options: {
  readonly url: string;
  readonly roomId: string;
  readonly keys: readonly RiderKey[];
  readonly seconds: number;
  readonly report: boolean;
  readonly markAfterSeconds: number;
  readonly onWelcomed?: () => void;
}): Promise<SocketReport[]> {
  const devices = await devicesFor(options.url, options.keys);
  const started = Date.now();
  let welcomedCount = 0;
  const sockets: WebSocket[] = [];
  const reports = await Promise.all(
    devices.map(async (device): Promise<SocketReport> => {
      const ticket = await ticketFor(device, options.roomId);
      const socket = new WebSocket(socketUrl(options.url, options.roomId), {
        perMessageDeflate: false,
      });
      sockets.push(socket);
      let welcomed = false;
      let closeCode: number | null = null;
      let frames = 0;
      let framesAfterMark = 0;
      let pings = 0;
      let sequence = 0;
      socket.on('error', () => undefined);
      socket.on('ping', () => {
        pings += 1;
      });
      socket.on('open', () => socket.send(hello(ticket)));
      socket.on('message', (data) => {
        const decoded = decodeRoomMessage((data as Buffer).toString('utf8'));
        if (!decoded.ok) return;
        if (decoded.message.type === 'welcome' && !welcomed) {
          welcomed = true;
          welcomedCount += 1;
          if (welcomedCount === devices.length) options.onWelcomed?.();
        }
        if (decoded.message.type === 'frame') {
          frames += 1;
          if (Date.now() - started >= options.markAfterSeconds * 1000) framesAfterMark += 1;
        }
      });
      const reporting = setInterval(() => {
        if (!options.report || !welcomed || socket.readyState !== WebSocket.OPEN) return;
        sequence += 1;
        socket.send(encodeMessage({ type: 'report', sequence, atMs: Date.now(), powerWatts: 150 }));
      }, 500);
      const closed = new Promise<void>((resolve) => {
        socket.on('close', (code) => {
          closeCode = code;
          resolve();
        });
      });
      await Promise.race([
        closed,
        new Promise((resolve) => setTimeout(resolve, options.seconds * 1000)),
      ]);
      clearInterval(reporting);
      return {
        welcomed,
        closed: closeCode !== null,
        closeCode,
        frames,
        framesAfterMark,
        pings,
      };
    }),
  );
  for (const socket of sockets) socket.close(1000, 'the smoke run is over');
  return reports;
}

/** A socket whose hello carries a ticket the instance never minted: how it is refused. */
export async function refusedSocket(options: {
  readonly url: string;
  readonly roomId: string;
}): Promise<{ readonly refused: boolean; readonly closeCode: number | null }> {
  const socket = new WebSocket(socketUrl(options.url, options.roomId), {
    perMessageDeflate: false,
  });
  socket.on('error', () => undefined);
  socket.on('open', () => socket.send(hello('not-a-ticket')));
  const code = await Promise.race([
    new Promise<number>((resolve) => socket.on('close', (closed) => resolve(closed))),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000)),
  ]);
  socket.terminate();
  return { refused: code !== null && code !== 1000, closeCode: code };
}
