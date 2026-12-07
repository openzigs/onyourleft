// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The restore drill's `room` (#3862), against the RUNNING instance: the
 * production `startInstance`, keyed so every call is sealed, with its router
 * and a real room-worker process. Both drill athletes are enrolled first, as
 * the owner enrolls them on the box; then `room` opens a group ride, seats a
 * client of each on a real socket and waits until the room is over.
 *
 * A group ride is over a minute after its last rider leaves, longer than a
 * case may take, so the cases that reach that wait hand the client a `pause`
 * that ends the room through the owner's own End room (#2612): the same close
 * — route deleted first — the worker's let-go runs. What `room` is held to is
 * that it saw the room over, read back through the route a member fetches.
 *
 * A real instance always answers `room` correctly, so its FAIL branches for a
 * wrong answer are reached by changing what the client is handed: the
 * opened body of one sealed reply (`sealRequest` wrapped), or one welcome
 * (`decodeRoomMessage` wrapped). Both are pass-through until a case sets
 * `tamper`, and only the drill's client decodes room messages in this
 * process. `vi.mock` holds for the whole file.
 *
 * Every instance here states the drill's own origin, as the restored one
 * does, except the one that plays a live instance (#3885): `room` refuses to
 * open a room on any other.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as Domain from '@onyourleft/domain';
import type * as Protocol from '@onyourleft/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TEST_ORIGIN, testDevice, type TestDevice } from '../auth/identity-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { roomShortCode } from '../operate/operate.ts';
import { sealedAt } from '../sealed/sealed-testing.ts';
import { readServerConfig, type ServerConfig } from '../server-config.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { DRILL_ORIGIN, ROOM_END_POLL_MS, ROOM_END_WAIT_MS, runDrill } from './drill-client.ts';

type Welcome = Protocol.Welcome;

const tamper = vi.hoisted(() => ({
  /** Changes the opened JSON body of a 200 answer to `method path`; `undefined` leaves it. */
  reply: undefined as
    ((method: string, path: string, body: Record<string, unknown>) => unknown) | undefined,
  /** Called with each sealed request the client makes, before it is sent. */
  sent: undefined as ((method: string, path: string) => void) | undefined,
  /** Changes the `index`th welcome the client decodes, counting from 0. */
  welcome: undefined as ((welcome: Welcome, index: number) => Welcome) | undefined,
  welcomes: 0,
}));

vi.mock('@onyourleft/domain', async (original) => {
  const real = await original<typeof Domain>();
  return {
    ...real,
    sealRequest: async (input: Parameters<typeof real.sealRequest>[0]) => {
      tamper.sent?.(input.method, input.path);
      const prepared = await real.sealRequest(input);
      return {
        ...prepared,
        openReply: async (raw: unknown) => {
          const reply = await prepared.openReply(raw);
          if (tamper.reply === undefined || reply.status !== 200) return reply;
          const changed = tamper.reply(
            input.method,
            input.path,
            JSON.parse(real.utf8Decode(reply.body) ?? 'null') as Record<string, unknown>,
          );
          return changed === undefined
            ? reply
            : { ...reply, body: real.utf8Encode(JSON.stringify(changed)) };
        },
      };
    },
  };
});

vi.mock('@onyourleft/protocol', async (original) => {
  const real = await original<typeof Protocol>();
  return {
    ...real,
    decodeRoomMessage: (text: string) => {
      const decoded = real.decodeRoomMessage(text);
      if (tamper.welcome === undefined || !decoded.ok || decoded.message.type !== 'welcome') {
        return decoded;
      }
      const index = tamper.welcomes;
      tamper.welcomes += 1;
      return { ok: true, message: tamper.welcome(decoded.message, index) };
    },
  };
});

let directory: string | undefined;
let running: StartedInstance | undefined;
afterEach(async () => {
  tamper.reply = undefined;
  tamper.sent = undefined;
  tamper.welcome = undefined;
  tamper.welcomes = 0;
  await running?.stop();
  running = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

interface World {
  readonly url: string;
  readonly first: string;
  readonly second: string;
  readonly stranger: string;
  readonly origin: string;
  /** Ends every open rider's room, as the owner's End room does. */
  endEveryRoom(): Promise<number>;
  /** How many rooms are open, as the owner's list shows them. */
  openRooms(): Promise<number>;
}

/** An instance whose origin is `origin`: the drill's own unless a case plays a live one. */
async function world(
  overrides: Partial<ServerConfig> = {},
  origin: string = DRILL_ORIGIN,
): Promise<World> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-drill-room-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const server = readServerConfig({ database: path, origin, roomWorkers: '1' }, 1);
  if (!server.ok) throw new Error(server.problems.join(' '));
  const owner: TestDevice = await testDevice();
  running = await startInstance({
    config: testConfig({
      bodyLimitBytes: 256 * 1024,
      registration: 'open',
      moderators: { owner: owner.publicKey },
    }),
    server: {
      ...server.config,
      blobsPath: join(directory, 'blobs'),
      secretKey: new Uint8Array(32).fill(7),
      ...overrides,
    },
    version: '0',
    notices: '',
    log: () => undefined,
  });
  await running.opened;
  await running.keysMaintained;
  const url = running.url;

  const keys = { first: '', second: '', stranger: '' };
  for (const name of ['first', 'second', 'stranger'] as const) {
    keys[name] = join(directory, `${name}.pem`);
    expect((await drill(['keygen', keys[name]])).code).toBe(0);
  }
  for (const key of [keys.first, keys.second]) {
    expect((await drill(['enroll', '--url', url, '--origin', origin, '--key', key])).code).toBe(0);
  }

  // The owner signs in only when a case ends a room: a registration limit
  // of 3 an hour from one address holds the drill athletes and a stranger.
  let token: string | undefined;
  const asOwner = async (method: string, route: string, body?: unknown) => {
    if (token === undefined) {
      const challenge = (await (
        await fetch(`${url}/v1/auth/challenge`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ publicKey: owner.publicKey }),
        })
      ).json()) as { nonce: string };
      const signedIn = await sealedAt(url, origin, {
        method: 'POST',
        path: '/v1/auth/session',
        body: {
          ...(await owner.statement(challenge.nonce, { instanceOrigin: origin })),
          displayName: 'Owner',
        },
        signer: owner.signingKey,
      });
      token = (JSON.parse(signedIn.text) as { sessionToken: string }).sessionToken;
    }
    return sealedAt(url, origin, {
      method,
      path: route,
      token,
      signer: owner.signingKey,
      ...(body === undefined ? {} : { body }),
    });
  };

  const listRooms = async () => {
    const listed = await asOwner('GET', '/v1/operate/rooms');
    expect(listed.status, listed.text).toBe(200);
    return (JSON.parse(listed.text) as { rooms: { roomId: string }[] }).rooms;
  };
  return {
    url,
    ...keys,
    origin,
    openRooms: async () => (await listRooms()).length,
    endEveryRoom: async () => {
      const rooms = await listRooms();
      for (const { roomId } of rooms) {
        const ended = await asOwner('POST', `/v1/operate/rooms/${roomId}/end`, {
          reason: 'other',
          confirm: roomShortCode(roomId),
        });
        expect(ended.status, ended.text).toBe(200);
      }
      return rooms.length;
    },
  };
}

async function drill(
  args: readonly string[],
  pause?: (ms: number) => Promise<void>,
  clock?: () => number,
) {
  const lines: string[] = [];
  const code = await runDrill(args, {
    out: { line: (text) => lines.push(text) },
    stdin: () => Promise.resolve(''),
    ...(pause === undefined ? {} : { pause }),
    ...(clock === undefined ? {} : { clock }),
  });
  return { code, lines };
}

const room = (w: World, first: string, second: string) => [
  'room',
  '--url',
  w.url,
  '--origin',
  w.origin,
  '--key',
  first,
  '--second-key',
  second,
];

describe('the restore drill’s room — #3862', () => {
  it('opens a room, seats both drill athletes on sockets with their welcomes, and sees it over once they left', async () => {
    const w = await world();
    const pauses: number[] = [];
    let ended = 0;
    const answer = await drill(room(w, w.first, w.second), async (ms) => {
      pauses.push(ms);
      // Both clients have left: the room is still open, held by its worker
      // through the grace; the owner ends it.
      ended += await w.endEveryRoom();
    });
    expect(answer).toEqual({
      code: 0,
      lines: [
        'PASS room -- signed in as both drill athletes, on the restored instance',
        'PASS room -- a sealed group ride opened, its synthetic route served back as it was sent',
        'PASS room -- two clients seated, each with a ticket the instance issued and the room’s welcome',
        'PASS room -- the room is over once both clients left, and its route no longer served',
      ],
    });
    // It looked once, found the room open, waited, and looked again.
    expect(pauses).toEqual([ROOM_END_POLL_MS]);
    expect(ended).toBe(1);
    for (const line of answer.lines) {
      expect(line).not.toContain(w.url);
      expect(line).not.toContain(DRILL_ORIGIN);
    }
  });

  it('fails when the second client is refused its seat, and leaves no socket open', async () => {
    const w = await world({ roomCeilings: { sockets: undefined, rooms: undefined, seated: 1 } });
    const answer = await drill(room(w, w.first, w.second), () => {
      throw new Error('a failed join never waits for the room to end');
    });
    expect(answer.code).toBe(1);
    expect(answer.lines.at(-1)).toBe(
      'FAIL room -- the second client was not seated: its socket was closed 4007',
    );
    // The first client left: nobody is connected to the room, as its worker counts.
    await expect
      .poll(async () =>
        ((await running?.router.metrics()) ?? []).reduce(
          (sum, worker) => sum + worker.connectedRiders,
          1_000,
        ),
      )
      .toBe(1_000);
  });

  it('fails a room that is not over within its bound once both clients left', async () => {
    const w = await world();
    let pauses = 0;
    let now = 0;
    const answer = await drill(
      room(w, w.first, w.second),
      (ms) => {
        pauses += 1;
        now += ms;
        return Promise.resolve();
      },
      () => now,
    );
    expect(answer.code).toBe(1);
    expect(answer.lines.at(-1)).toBe(
      `FAIL room -- the room was not over ${String(ROOM_END_WAIT_MS / 1000)} s after both clients left`,
    );
    expect(pauses).toBe(ROOM_END_WAIT_MS / ROOM_END_POLL_MS);
  });

  it('bounds the wait for the room to be over by the time that passed, slow looks included — #3885', async () => {
    const w = await world();
    let pauses = 0;
    let now = 0;
    // Each look at the route takes a quarter of the bound to be answered,
    // and each pause none: the bound is spent by the fourth look.
    tamper.sent = (method, path) => {
      if (method === 'GET' && /^\/v1\/rooms\/[^/]+\/route$/.test(path)) now += ROOM_END_WAIT_MS / 4;
    };
    const answer = await drill(
      room(w, w.first, w.second),
      () => {
        pauses += 1;
        return Promise.resolve();
      },
      () => now,
    );
    expect(answer.code).toBe(1);
    expect(answer.lines.at(-1)).toBe(
      `FAIL room -- the room was not over ${String(ROOM_END_WAIT_MS / 1000)} s after both clients left`,
    );
    expect(pauses).toBe(3);
  });

  it('refuses to open a room on any origin but the drill’s, and opens none there — #3885', async () => {
    // An instance that is not the restored one: its own origin, its athletes enrolled.
    const w = await world({}, TEST_ORIGIN);
    const answer = await drill(room(w, w.first, w.second), () => {
      throw new Error('a refused room never waits for one to end');
    });
    expect(answer).toEqual({
      code: 1,
      lines: [
        'FAIL room -- --origin must be the restored instance’s, as restore-drill.sh gives it: room never runs against a live instance',
      ],
    });
    expect(await w.openRooms()).toBe(0);
  });

  it('holds the origin it confines a room to to the one restore-drill.sh gives the restored instance', async () => {
    const script = await readFile(
      join(dirname(fileURLToPath(import.meta.url)), '../../deploy/vps/restore-drill.sh'),
      'utf8',
    );
    expect(script).toMatch(/^DRILL_HOST=\S+$/m);
    expect(script).toContain(`\nDRILL_HOST=${new URL(DRILL_ORIGIN).hostname}\n`);
    expect(script).toContain('--origin "https://${DRILL_HOST}"');
  });

  it('fails a second key the restored instance does not know, before it opens a room', async () => {
    const w = await world();
    const answer = await drill(room(w, w.first, w.stranger));
    expect(answer).toEqual({
      code: 1,
      lines: [
        'FAIL room -- a drill athlete is not in the restored instance (its key signed up afresh)',
      ],
    });
  });

  it('refuses a room without its second key, and plain http to anything but this computer or a Compose service', async () => {
    // Each refused before a key is read: no key file is there.
    const w = { url: 'https://box.example.org', first: 'absent-1.pem', second: 'absent-2.pem' };
    const flags = ['--url', w.url, '--origin', DRILL_ORIGIN, '--key', w.first];
    expect((await drill(['room', ...flags])).code).toBe(2);
    expect((await drill(['room', ...flags, '--second-key', w.second, '--x', 'y'])).code).toBe(2);
    expect((await drill(['enroll', ...flags, '--second-key', w.second])).code).toBe(2);
    expect((await drill(['toString', ...flags])).code).toBe(2);
    const plain = await drill([
      'room',
      '--url',
      'http://box.example.org',
      '--origin',
      DRILL_ORIGIN,
      '--key',
      w.first,
      '--second-key',
      w.second,
    ]);
    expect(plain).toEqual({
      code: 1,
      lines: [
        'FAIL room -- --url must be https, or http only to this computer or a Compose service name',
      ],
    });
  });
});

describe('the restore drill’s room fails an instance that answers it wrongly — #3862', () => {
  const OTHER_HASH = 'ab'.repeat(32);
  const PASSED_SIGN_IN = 'PASS room -- signed in as both drill athletes, on the restored instance';
  const PASSED_OPEN =
    'PASS room -- a sealed group ride opened, its synthetic route served back as it was sent';
  const NOT_SEATED = 'FAIL room -- the two welcomes were not of two seats on the room’s route';

  /** `room` against `w`, with a pause that fails the case: none of these reaches the wait. */
  const failing = (w: World) =>
    drill(room(w, w.first, w.second), () => {
      throw new Error('a room failed before its clients left never waits for it to end');
    });

  /** Changes `field` of the answer to `method path` only. */
  const answer =
    (method: string, path: RegExp, field: string, value: unknown) =>
    (asked: string, at: string, body: Record<string, unknown>) =>
      asked === method && path.test(at) ? { ...body, [field]: value } : undefined;

  it('fails a room whose id is not a plain id, before it is put in a path', async () => {
    const w = await world();
    tamper.reply = answer('POST', /^\/v1\/rooms$/, 'roomId', '../operate/rooms');
    expect(await failing(w)).toEqual({
      code: 1,
      lines: [PASSED_SIGN_IN, 'FAIL room -- the room was not opened: 200'],
    });
  });

  it('fails a room opened on a route of another hash', async () => {
    const w = await world();
    tamper.reply = answer('POST', /^\/v1\/rooms$/, 'routeSha256', OTHER_HASH);
    expect(await failing(w)).toEqual({
      code: 1,
      lines: [PASSED_SIGN_IN, 'FAIL room -- the room was not opened: 200'],
    });
  });

  it('fails a room whose route did not come back as it was sent', async () => {
    const w = await world();
    tamper.reply = (method, path, body) =>
      method === 'GET' && /^\/v1\/rooms\/[^/]+\/route$/.test(path)
        ? { ...body, gpx: `${String(body.gpx)} ` }
        : undefined;
    expect(await failing(w)).toEqual({
      code: 1,
      lines: [PASSED_SIGN_IN, "FAIL room -- the room's route was not served as it was sent: 200"],
    });
  });

  it('fails a join that answers another room', async () => {
    const w = await world();
    tamper.reply = answer('POST', /^\/v1\/rooms\/join$/, 'roomId', 'another-room');
    expect(await failing(w)).toEqual({
      code: 1,
      lines: [
        PASSED_SIGN_IN,
        PASSED_OPEN,
        'FAIL room -- the second drill athlete could not join by its code: 200',
      ],
    });
  });

  it('fails two welcomes of the same seat', async () => {
    const w = await world();
    let firstRider: number | undefined;
    tamper.welcome = (welcome, index) => {
      if (index === 0) firstRider = welcome.riderId;
      return index === 1 && firstRider !== undefined
        ? { ...welcome, riderId: firstRider }
        : welcome;
    };
    expect(await failing(w)).toEqual({ code: 1, lines: [PASSED_SIGN_IN, PASSED_OPEN, NOT_SEATED] });
    expect(tamper.welcomes).toBe(2);
  });

  it.each([
    ['first', 0],
    ['second', 1],
  ])('fails a %s welcome on another route', async (_which, changed) => {
    const w = await world();
    tamper.welcome = (welcome, index) =>
      index === changed ? { ...welcome, routeRef: { sha256: OTHER_HASH } } : welcome;
    expect(await failing(w)).toEqual({ code: 1, lines: [PASSED_SIGN_IN, PASSED_OPEN, NOT_SEATED] });
    expect(tamper.welcomes).toBe(2);
  });
});
