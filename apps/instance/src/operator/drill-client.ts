// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The restore drill's client (#3731): a device for ONE dedicated drill
 * athlete, which signs in to an instance as a rider's app does and reads its
 * synced rides back. `restore-drill.sh` runs `read-back` against the restored
 * instance; `drill.ts` is how it is called.
 *
 *   keygen <file>                                   the athlete's key, owner-only
 *   enroll --url <url> --origin <origin> --key <file>      sign in (an invite
 *       code on standard input, if the instance asks for one) and sync one
 *       synthetic ride, once, on the instance the drill will restore
 *   read-back --url <url> --origin <origin> --key <file>   sign in, list every
 *       synced ride, and read each record and file back, checking both
 *   room --url <url> --origin <origin> --key <file> --second-key <file>   (#3862)
 *       sign both drill athletes in, open a sealed group ride on a synthetic
 *       route, join it with the second by its code, seat a client of each on
 *       a room socket (a ticket the instance issued, the room's welcome),
 *       leave, and wait until the room is over and its route no longer served
 *
 * Each key is an Ed25519 key in a PKCS #8 PEM file the OWNER holds, off the
 * repository and off the box (the hosted deploy rules, section 2): it signs
 * the athlete in, and signs the ride it syncs. Every request after the
 * challenge is SEALED to the instance's key, as the app's are (ADR 0047 D-7).
 *
 * It prints one PASS or FAIL line per step, and never a value: no URL, no
 * origin, no key, no athlete id, no token, no hash. A failure names the step
 * and the answer's status or error code, which are the instance's own words.
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import {
  AUTH_PURPOSE,
  contentHashOf,
  deviceStatementBytes,
  fromHex,
  PAD_MINIMUM_BYTES,
  SEALED_PATH,
  sealRequest,
  SIGNATURE_ALGORITHM,
  signActivityRecord,
  toHex,
  utf8Decode,
  utf8Encode,
  type DevicePurpose,
  type SigningKey,
} from '@onyourleft/domain';
import { PHYSICS_VERSION } from '@onyourleft/physics';
import { decodeRoomMessage, PROTOCOL_VERSION } from '@onyourleft/protocol';
import { WebSocket } from 'ws';

import { instanceHpkePrimitives } from '../auth/crypto.ts';
import { DEFAULT_EMPTY_GRACE_MS } from '../room/core/settings.ts';
import { sha256 } from '../sealed/sealed.ts';
import { sha256Bytes, toBase64 } from '../sync/sync.ts';

/** What a run writes to: one line at a time. */
export interface DrillOutput {
  line(text: string): void;
}

export interface DrillOptions {
  readonly out: DrillOutput;
  /** Standard input, whole: `enroll` reads an invite code from it. */
  readonly stdin: () => Promise<string>;
  /** Unix seconds. */
  readonly now?: () => number;
  /**
   * How `room` waits between two looks at whether the room is over: a timer
   * unless a test's, which may end the room another way meanwhile.
   */
  readonly pause?: (ms: number) => Promise<void>;
}

class DrillFailure extends Error {
  override readonly name = 'DrillFailure';
}

/** The name the drill athlete registers under. */
export const DRILL_ATHLETE_NAME = 'Restore drill';
/** The device-local id of the one ride `enroll` syncs. */
export const DRILL_ACTIVITY_ID = 'restore-drill-ride';

// --- the key -------------------------------------------------------------------

/** The athlete's key from its PEM file, as the domain's signing seam. */
async function signingKeyFrom(file: string): Promise<SigningKey> {
  let pem: string;
  try {
    pem = await readFile(file, 'utf8');
  } catch {
    throw new DrillFailure('key -- the key file could not be read');
  }
  let privateKey: ReturnType<typeof createPrivateKey>;
  try {
    privateKey = createPrivateKey(pem);
  } catch {
    throw new DrillFailure('key -- the key file holds no private key');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new DrillFailure('key -- the key is not an Ed25519 key');
  }
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' });
  const publicKey = new Uint8Array(Buffer.from(jwk.x ?? '', 'base64url'));
  return {
    algorithm: SIGNATURE_ALGORITHM,
    publicKey,
    sign: (message) => Promise.resolve(new Uint8Array(sign(null, message, privateKey))),
  };
}

async function keygen(file: string, out: DrillOutput): Promise<void> {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  try {
    // `wx`: never over a key that is there; owner-only from the first byte.
    await writeFile(file, pem, { flag: 'wx', mode: 0o600 });
  } catch {
    throw new DrillFailure(
      'keygen -- the file exists or could not be written; nothing was changed',
    );
  }
  out.line('PASS keygen -- the drill athlete’s key is written, owner-only');
}

// --- talking to the instance -------------------------------------------------

interface Instance {
  readonly url: string;
  readonly origin: string;
  readonly key: SigningKey;
  readonly now: () => number;
}

interface Answer {
  readonly status: number;
  readonly body: Uint8Array;
}

/**
 * The error code of an answer's JSON body, or its status. A restored
 * instance's answer can carry text an attacker wrote into the data, and this
 * line is the kind that gets pasted into a pull request, so a code is printed
 * only when it is a plain code.
 */
export function why(answer: Answer): string {
  try {
    const code = (JSON.parse(utf8Decode(answer.body) ?? '') as { error?: { code?: unknown } }).error
      ?.code;
    if (typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code)) {
      return `${String(answer.status)} ${code}`;
    }
  } catch {
    // Not JSON: the status says enough.
  }
  return String(answer.status);
}

function json<T>(answer: Answer): T {
  return JSON.parse(utf8Decode(answer.body) ?? 'null') as T;
}

/** One sealed request, opened; any failure to reach or open it is a DrillFailure naming `step`. */
async function sealed(
  instance: Instance,
  step: string,
  request: { method: string; path: string; body?: unknown; token?: string },
): Promise<Answer> {
  try {
    const served = (await (await fetch(`${instance.url}/v1/instance/keys`)).json()) as {
      statements?: { statement: { keyId: string; encryptionKey: string } }[];
    };
    const newest = served.statements?.at(-1)?.statement;
    if (newest === undefined)
      throw new DrillFailure(`${step} -- the instance serves no encryption key`);
    const prepared = await sealRequest({
      primitives: instanceHpkePrimitives,
      sha256,
      instanceOrigin: instance.origin,
      instanceKey: {
        keyId: newest.keyId,
        publicKey: fromHex(newest.encryptionKey, 'the encryption key', 32),
      },
      sessionToken: request.token ?? null,
      method: request.method,
      path: request.path,
      body: request.body === undefined ? null : utf8Encode(JSON.stringify(request.body)),
      issuedAt: instance.now(),
      signer: instance.key,
      minimumPadding: PAD_MINIMUM_BYTES,
    });
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (request.token !== undefined) headers.authorization = `Bearer ${request.token}`;
    const response = await fetch(`${instance.url}${SEALED_PATH}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(prepared.envelope),
    });
    const raw = new Uint8Array(await response.arrayBuffer());
    if (response.status !== 200) return { status: response.status, body: raw };
    const reply = await prepared.openReply(JSON.parse(utf8Decode(raw) ?? 'null') as unknown);
    return { status: reply.status, body: reply.body };
  } catch (error) {
    if (error instanceof DrillFailure) throw error;
    throw new DrillFailure(
      `${step} -- the instance could not be reached, or its answer not opened`,
    );
  }
}

interface Session {
  readonly token: string;
  readonly registered: boolean;
  readonly pending: boolean;
}

async function signIn(
  instance: Instance,
  step: string,
  extra: Readonly<Record<string, unknown>> = {},
): Promise<Session> {
  let nonce: unknown;
  try {
    const response = await fetch(`${instance.url}/v1/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicKey: toHex(instance.key.publicKey) }),
    });
    nonce = ((await response.json()) as { nonce?: unknown }).nonce;
  } catch {
    throw new DrillFailure(`${step} -- the instance could not be reached for a challenge`);
  }
  if (typeof nonce !== 'string')
    throw new DrillFailure(`${step} -- the instance gave no challenge`);
  const statement = {
    purpose: AUTH_PURPOSE as DevicePurpose,
    instanceOrigin: instance.origin,
    nonce,
    publicKey: toHex(instance.key.publicKey),
    issuedAt: instance.now(),
  };
  const signature = toHex(await instance.key.sign(deviceStatementBytes(statement)));
  const answer = await sealed(instance, step, {
    method: 'POST',
    path: '/v1/auth/session',
    body: { ...statement, signature, ...extra },
  });
  if (answer.status !== 200) throw new DrillFailure(`${step} -- sign-in answered ${why(answer)}`);
  const body = json<{ sessionToken?: unknown; registered?: unknown; registrationState?: unknown }>(
    answer,
  );
  if (typeof body.sessionToken !== 'string') {
    throw new DrillFailure(`${step} -- sign-in gave no session`);
  }
  return {
    token: body.sessionToken,
    registered: body.registered === true,
    pending: body.registrationState === 'pending',
  };
}

// --- enroll ------------------------------------------------------------------

/**
 * The drill's ride: a short GPX track, synthetic and placed off the coast of
 * nowhere (0 °N 0 °E, as the #29 corpus is), so the backup holds no real
 * place for it. Its start is the moment it is made.
 */
function drillRide(startedAt: number): Uint8Array {
  const points: string[] = [];
  for (let second = 0; second < 60; second += 1) {
    const at = new Date((startedAt + second) * 1000).toISOString().replace('.000Z', 'Z');
    const lat = (-0.018 + second * 0.00005).toFixed(6);
    points.push(`<trkpt lat="${lat}" lon="-0.018000"><ele>12.0</ele><time>${at}</time></trkpt>`);
  }
  return utf8Encode(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="On Your Left restore drill" xmlns="http://www.topografix.com/GPX/1/1">' +
      `<trk><name>${DRILL_ATHLETE_NAME}</name><type>cycling</type><trkseg>${points.join('')}</trkseg></trk></gpx>`,
  );
}

async function enroll(instance: Instance, stdin: () => Promise<string>, out: DrillOutput) {
  const inviteCode = (await stdin()).trim();
  const session = await signIn(instance, 'enroll', {
    displayName: DRILL_ATHLETE_NAME,
    ...(inviteCode === '' ? {} : { inviteCode }),
  });
  if (session.pending) {
    throw new DrillFailure(
      'enroll -- the drill athlete awaits approval: approve it in the admin pages, then enroll again',
    );
  }
  out.line(
    `PASS enroll -- signed in as the drill athlete (${session.registered ? 'registered now' : 'already registered'})`,
  );
  const startedAt = instance.now();
  const file = drillRide(startedAt);
  const record = await signActivityRecord(
    {
      claims: {
        activityId: DRILL_ACTIVITY_ID,
        name: DRILL_ATHLETE_NAME,
        startedAt,
        startedAtTimeZone: 'UTC',
        elapsedTime: 59,
        movingTime: 59,
        distance: 330,
        hasPosition: true,
      },
      contentHash: await contentHashOf(file, sha256Bytes),
    },
    instance.key,
  );
  const answer = await sealed(instance, 'enroll', {
    method: 'POST',
    path: '/v1/sync/records',
    body: { record, file: toBase64(file) },
    token: session.token,
  });
  if (answer.status !== 200) {
    throw new DrillFailure(`enroll -- the ride did not sync: ${why(answer)}`);
  }
  out.line('PASS enroll -- one synthetic ride synced');
}

// --- read back -----------------------------------------------------------------

interface ManifestItem {
  readonly kind?: unknown;
  readonly key?: unknown;
  readonly digest?: unknown;
  readonly deleted?: unknown;
}

async function readBack(instance: Instance, out: DrillOutput): Promise<void> {
  const session = await signIn(instance, 'read-back');
  if (session.registered) {
    // The key made a NEW athlete: the restored instance did not know it.
    throw new DrillFailure(
      'read-back -- the drill athlete is not in the restored instance (its key signed up afresh)',
    );
  }
  out.line('PASS read-back -- signed in as the drill athlete, on the restored instance');

  const rides: { key: string; digest: string }[] = [];
  let cursor: string | null = null;
  do {
    const query = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    const answer = await sealed(instance, 'read-back', {
      method: 'GET',
      path: `/v1/sync/manifest?limit=200${query}`,
      token: session.token,
    });
    if (answer.status !== 200) {
      throw new DrillFailure(`read-back -- the synced list answered ${why(answer)}`);
    }
    const page = json<{ items?: ManifestItem[]; next?: unknown }>(answer);
    for (const item of page.items ?? []) {
      if (item.kind !== 'activity' || item.deleted === true) continue;
      if (typeof item.key !== 'string' || typeof item.digest !== 'string') continue;
      rides.push({ key: item.key, digest: item.digest });
    }
    cursor = typeof page.next === 'string' ? page.next : null;
  } while (cursor !== null);
  if (rides.length === 0) {
    throw new DrillFailure(
      'read-back -- the drill athlete has no synced ride on the restored instance',
    );
  }

  for (const ride of rides) {
    const record = await sealed(instance, 'read-back', {
      method: 'GET',
      path: `/v1/sync/records/${ride.key}`,
      token: session.token,
    });
    if (
      record.status !== 200 ||
      json<{ recordSha256?: unknown }>(record).recordSha256 !== ride.digest
    ) {
      throw new DrillFailure(
        `read-back -- a ride's record did not come back as it was synced (${why(record)})`,
      );
    }
    const file = await sealed(instance, 'read-back', {
      method: 'GET',
      path: `/v1/sync/files/${ride.key}`,
      token: session.token,
    });
    if (file.status !== 200 || toHex(await sha256Bytes(file.body)) !== ride.key) {
      throw new DrillFailure(
        `read-back -- a ride's file did not come back as it was synced (${why(file)})`,
      );
    }
  }
  out.line(
    `PASS read-back -- ${String(rides.length)} synced ride(s) read back, each record and file as it was synced`,
  );
}

// --- a room ------------------------------------------------------------------------

/** How long `room` waits for each client's welcome. */
export const WELCOME_WAIT_MS = 15_000;
/** How often `room` looks at whether the room is over, once both clients left. */
export const ROOM_END_POLL_MS = 5_000;
/**
 * How long `room` waits for the room to be over once both clients left. A
 * group ride closes {@link DEFAULT_EMPTY_GRACE_MS} after its last rider
 * leaves, and its worker then lets it go, which deletes its route: three
 * times the grace is room for both, and still a bound.
 */
export const ROOM_END_WAIT_MS = 3 * DEFAULT_EMPTY_GRACE_MS;

/** The mass each drill client declares for its ticket, in kilograms. */
const DRILL_MASS_KILOGRAMS = 75;

/**
 * The drill room's route: three points due north from 0 °N 0 °E, 222 m, as
 * synthetic as the drill's ride (the backup never holds a room's route; the
 * restored instance holds this one only until the room is over).
 */
function drillRoute(): string {
  const points = ['0.000000', '0.001000', '0.002000']
    .map((lat) => `<trkpt lat="${lat}" lon="0.000000"><ele>10.0</ele></trkpt>`)
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<gpx version="1.1" creator="On Your Left restore drill" xmlns="http://www.topografix.com/GPX/1/1">' +
    `<trk><trkseg>${points}</trkseg></trk></gpx>`
  );
}

/** A room id as it may go in a path: what the instance makes, and nothing a restored row could smuggle in. */
const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;

interface Seated {
  readonly socket: WebSocket;
  readonly riderId: number;
  readonly routeSha256: string;
}

/** One client on `roomId`'s socket, said hello with `ticket`, seated once the room's welcome comes. */
function seat(instance: Instance, roomId: string, ticket: string, which: string): Promise<Seated> {
  const base = instance.url.replace(/^http/, 'ws');
  const socket = new WebSocket(`${base}/v1/rooms/${roomId}/socket`, { perMessageDeflate: false });
  return new Promise<Seated>((resolve, reject) => {
    let settled = false;
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.terminate();
      reject(new DrillFailure(`room -- the ${which} client was not seated: ${reason}`));
    };
    const timer = setTimeout(() => {
      fail('no welcome came');
    }, WELCOME_WAIT_MS);
    socket.on('error', () => {
      fail('its socket could not be opened');
    });
    // The close code only: a reason is the instance's text.
    socket.on('close', (code) => {
      fail(`its socket was closed ${String(code)}`);
    });
    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          type: 'hello',
          protocol: PROTOCOL_VERSION,
          physicsVersion: PHYSICS_VERSION,
          ticket,
        }),
      );
    });
    socket.on('message', (data: Buffer) => {
      const decoded = decodeRoomMessage(data.toString('utf8'));
      if (settled || !decoded.ok || decoded.message.type !== 'welcome') return;
      settled = true;
      clearTimeout(timer);
      resolve({
        socket,
        riderId: decoded.message.riderId,
        routeSha256: decoded.message.routeRef.sha256,
      });
    });
  });
}

/** Closes `socket` and waits until it is closed. */
function leave(socket: WebSocket): Promise<void> {
  if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
  return new Promise<void>((done) => {
    socket.once('close', () => {
      done();
    });
    socket.close(1000);
  });
}

async function ticketFor(
  instance: Instance,
  session: Session,
  roomId: string,
  which: string,
): Promise<string> {
  const answer = await sealed(instance, 'room', {
    method: 'POST',
    path: `/v1/rooms/${roomId}/ticket`,
    body: { declaredMassKilograms: DRILL_MASS_KILOGRAMS },
    token: session.token,
  });
  const ticket = answer.status === 200 ? json<{ ticket?: unknown }>(answer).ticket : undefined;
  if (typeof ticket !== 'string') {
    throw new DrillFailure(`room -- the ${which} client was given no ticket: ${why(answer)}`);
  }
  return ticket;
}

async function room(
  first: Instance,
  second: Instance,
  pause: (ms: number) => Promise<void>,
  out: DrillOutput,
): Promise<void> {
  const firstSession = await signIn(first, 'room');
  const secondSession = await signIn(second, 'room');
  if (firstSession.registered || secondSession.registered) {
    throw new DrillFailure(
      'room -- a drill athlete is not in the restored instance (its key signed up afresh)',
    );
  }
  out.line('PASS room -- signed in as both drill athletes, on the restored instance');

  const gpx = drillRoute();
  const routeSha256 = toHex(await sha256Bytes(utf8Encode(gpx)));
  const made = await sealed(first, 'room', {
    method: 'POST',
    path: '/v1/rooms',
    body: {
      kind: 'group',
      ridingPosition: 'hoods',
      loop: false,
      lengthMetres: 222.4,
      grades: [[0, 0]],
      gpx,
    },
    token: firstSession.token,
  });
  const opened =
    made.status === 200
      ? json<{ roomId?: unknown; code?: unknown; routeSha256?: unknown }>(made)
      : {};
  const { roomId, code } = opened;
  if (
    typeof roomId !== 'string' ||
    !ROOM_ID.test(roomId) ||
    typeof code !== 'string' ||
    opened.routeSha256 !== routeSha256
  ) {
    throw new DrillFailure(`room -- the room was not opened: ${why(made)}`);
  }
  const routeOf = () =>
    sealed(first, 'room', {
      method: 'GET',
      path: `/v1/rooms/${roomId}/route`,
      token: firstSession.token,
    });
  const served = await routeOf();
  if (served.status !== 200 || json<{ gpx?: unknown }>(served).gpx !== gpx) {
    throw new DrillFailure(
      `room -- the room's route was not served as it was sent: ${why(served)}`,
    );
  }
  out.line(
    'PASS room -- a sealed group ride opened, its synthetic route served back as it was sent',
  );

  const joined = await sealed(second, 'room', {
    method: 'POST',
    path: '/v1/rooms/join',
    body: { code },
    token: secondSession.token,
  });
  if (joined.status !== 200 || json<{ roomId?: unknown }>(joined).roomId !== roomId) {
    throw new DrillFailure(
      `room -- the second drill athlete could not join by its code: ${why(joined)}`,
    );
  }

  const seats: Seated[] = [];
  try {
    seats.push(
      await seat(first, roomId, await ticketFor(first, firstSession, roomId, 'first'), 'first'),
    );
    seats.push(
      await seat(
        second,
        roomId,
        await ticketFor(second, secondSession, roomId, 'second'),
        'second',
      ),
    );
    const [one, two] = seats;
    if (
      one === undefined ||
      two === undefined ||
      one.riderId === two.riderId ||
      one.routeSha256 !== routeSha256 ||
      two.routeSha256 !== routeSha256
    ) {
      throw new DrillFailure('room -- the two welcomes were not of two seats on the room’s route');
    }
    out.line(
      'PASS room -- two clients seated, each with a ticket the instance issued and the room’s welcome',
    );
  } finally {
    await Promise.all(seats.map((each) => leave(each.socket)));
  }

  // Over once its last rider left and the grace passed: the route goes first.
  for (let waited = 0; ; waited += ROOM_END_POLL_MS) {
    const route = await routeOf();
    if (route.status === 404) break;
    if (route.status !== 200) {
      throw new DrillFailure(`room -- the room's route answered ${why(route)}`);
    }
    if (waited >= ROOM_END_WAIT_MS) {
      throw new DrillFailure(
        `room -- the room was not over ${String(ROOM_END_WAIT_MS / 1000)} s after both clients left`,
      );
    }
    await pause(ROOM_END_POLL_MS);
  }
  out.line('PASS room -- the room is over once both clients left, and its route no longer served');
}

// --- the command line -------------------------------------------------------------

const USAGE =
  'usage: drill.ts keygen <file>\n' +
  '       drill.ts enroll --url <url> --origin <origin> --key <file>   (an invite code on stdin, if needed)\n' +
  '       drill.ts read-back --url <url> --origin <origin> --key <file>\n' +
  '       drill.ts room --url <url> --origin <origin> --key <file> --second-key <file>';

/** `--name value` pairs, each of `names` once and nothing else; `undefined` for anything else. */
function flags(args: readonly string[], names: readonly string[]): Map<string, string> | undefined {
  const found = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index] ?? '';
    const value = args[index + 1];
    if (!names.includes(name) || value === undefined || found.has(name)) {
      return undefined;
    }
    found.set(name, value);
  }
  return found.size === names.length ? found : undefined;
}

/** Each command that talks to an instance, and its flags. */
const COMMANDS: Readonly<Record<string, readonly string[]>> = {
  enroll: ['--url', '--origin', '--key'],
  'read-back': ['--url', '--origin', '--key'],
  room: ['--url', '--origin', '--key', '--second-key'],
};

/** Runs one drill command; answers its exit code: 0 done, 1 a step failed, 2 a usage error. */
/**
 * Whether the client may send the session token to `raw`. The token travels
 * in a header outside the sealed envelope, so plain http is refused unless
 * the request stays on this computer (loopback) or, for `read-back` and `room` only, on
 * the drill's Compose network, whose service names are one label (the drill's
 * own `http://instance:8787`). `enroll` runs by hand against the real
 * instance, so a mistyped `http://` there is refused, not sent in clear.
 */
export function urlAllowed(raw: string, serviceName = false): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  const host = url.hostname;
  return (
    host === 'localhost' ||
    host === '[::1]' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
    (serviceName && host !== 'localhost' && /^[a-z][a-z0-9-]*$/i.test(host))
  );
}

export async function runDrill(args: readonly string[], options: DrillOptions): Promise<number> {
  const { out } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const [command, ...rest] = args;
  try {
    if (command === 'keygen' && rest.length === 1 && rest[0] !== undefined) {
      await keygen(rest[0], out);
      return 0;
    }
    const names =
      command !== undefined && Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
    const given = names === undefined ? undefined : flags(rest, names);
    if (given === undefined) {
      out.line(USAGE);
      return 2;
    }
    const url = (given.get('--url') ?? '').replace(/\/+$/, '');
    // `read-back` and `room` run against the restored instance only.
    const restored = command !== 'enroll';
    if (!urlAllowed(url, restored)) {
      throw new DrillFailure(
        restored
          ? `${String(command)} -- --url must be https, or http only to this computer or a Compose service name`
          : `${String(command)} -- --url must be https, or http only to this computer`,
      );
    }
    const instance: Instance = {
      url,
      origin: given.get('--origin') ?? '',
      key: await signingKeyFrom(given.get('--key') ?? ''),
      now,
    };
    if (command === 'enroll') await enroll(instance, options.stdin, out);
    else if (command === 'read-back') await readBack(instance, out);
    else {
      const second = { ...instance, key: await signingKeyFrom(given.get('--second-key') ?? '') };
      await room(
        instance,
        second,
        options.pause ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
        out,
      );
    }
    return 0;
  } catch (error) {
    if (!(error instanceof DrillFailure)) throw error;
    out.line(`FAIL ${error.message}`);
    return 1;
  }
}
