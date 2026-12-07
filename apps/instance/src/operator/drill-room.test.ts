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
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TEST_ORIGIN, testDevice, type TestDevice } from '../auth/identity-testing.ts';
import { startInstance, type StartedInstance } from '../instance.ts';
import { testConfig } from '../instance-testing.ts';
import { roomShortCode } from '../operate/operate.ts';
import { sealedAt } from '../sealed/sealed-testing.ts';
import { readServerConfig, type ServerConfig } from '../server-config.ts';
import { migrateForDeploy } from '../store/serving.ts';
import { ROOM_END_POLL_MS, ROOM_END_WAIT_MS, runDrill } from './drill-client.ts';

let directory: string | undefined;
let running: StartedInstance | undefined;
afterEach(async () => {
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
  /** Ends every open rider's room, as the owner's End room does. */
  endEveryRoom(): Promise<number>;
}

async function world(overrides: Partial<ServerConfig> = {}): Promise<World> {
  directory = await mkdtemp(join(tmpdir(), 'oyl-drill-room-'));
  const path = join(directory, 'instance.sqlite');
  await migrateForDeploy(path);
  const server = readServerConfig({ database: path, origin: TEST_ORIGIN, roomWorkers: '1' }, 1);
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
    expect(
      (await drill(['enroll', '--url', url, '--origin', TEST_ORIGIN, '--key', key])).code,
    ).toBe(0);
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
      const signedIn = await sealedAt(url, TEST_ORIGIN, {
        method: 'POST',
        path: '/v1/auth/session',
        body: { ...(await owner.statement(challenge.nonce)), displayName: 'Owner' },
        signer: owner.signingKey,
      });
      token = (JSON.parse(signedIn.text) as { sessionToken: string }).sessionToken;
    }
    return sealedAt(url, TEST_ORIGIN, {
      method,
      path: route,
      token,
      signer: owner.signingKey,
      ...(body === undefined ? {} : { body }),
    });
  };

  return {
    url,
    ...keys,
    endEveryRoom: async () => {
      const listed = await asOwner('GET', '/v1/operate/rooms');
      const rooms = (JSON.parse(listed.text) as { rooms: { roomId: string }[] }).rooms;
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

async function drill(args: readonly string[], pause?: (ms: number) => Promise<void>) {
  const lines: string[] = [];
  const code = await runDrill(args, {
    out: { line: (text) => lines.push(text) },
    stdin: () => Promise.resolve(''),
    ...(pause === undefined ? {} : { pause }),
  });
  return { code, lines };
}

const room = (w: World, first: string, second: string) => [
  'room',
  '--url',
  w.url,
  '--origin',
  TEST_ORIGIN,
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
      expect(line).not.toContain(TEST_ORIGIN);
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
    const answer = await drill(room(w, w.first, w.second), () => {
      pauses += 1;
      return Promise.resolve();
    });
    expect(answer.code).toBe(1);
    expect(answer.lines.at(-1)).toBe(
      `FAIL room -- the room was not over ${String(ROOM_END_WAIT_MS / 1000)} s after both clients left`,
    );
    expect(pauses).toBe(ROOM_END_WAIT_MS / ROOM_END_POLL_MS);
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
    const flags = ['--url', w.url, '--origin', TEST_ORIGIN, '--key', w.first];
    expect((await drill(['room', ...flags])).code).toBe(2);
    expect((await drill(['room', ...flags, '--second-key', w.second, '--x', 'y'])).code).toBe(2);
    expect((await drill(['enroll', ...flags, '--second-key', w.second])).code).toBe(2);
    expect((await drill(['toString', ...flags])).code).toBe(2);
    const plain = await drill([
      'room',
      '--url',
      'http://box.example.org',
      '--origin',
      TEST_ORIGIN,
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
