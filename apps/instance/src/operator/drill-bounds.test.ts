// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The restore drill client's bounds against a hung or hostile instance
 * (#3885). The instance here is a stand-in that answers the way a hostile one
 * could: a request it never answers, an answer whose body never ends, an
 * answer bigger than the client reads, and a room message bigger than the
 * protocol allows. Each is a FAIL within its bound, not a client held for
 * ever or made to hold whatever it is sent.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MAXIMUM_MESSAGE_BYTES } from '@onyourleft/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

import { ANSWER_MAX_BYTES, runDrill, seat } from './drill-client.ts';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server | undefined;
let sockets: WebSocketServer | undefined;
let directory: string | undefined;
afterEach(async () => {
  sockets?.clients.forEach((client) => {
    client.terminate();
  });
  await new Promise<void>((done) => {
    if (sockets === undefined) done();
    else sockets.close(() => done());
  });
  sockets = undefined;
  server?.closeAllConnections();
  await new Promise<void>((done) => {
    if (server === undefined) done();
    else server.close(() => done());
  });
  server = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** A stand-in instance on loopback: `routes` by path; anything else a 404. */
async function standIn(routes: Readonly<Record<string, Handler>>): Promise<string> {
  // Compared with each path in turn: a request's path never names what is called.
  const known = Object.entries(routes);
  server = createServer((request, response) => {
    response.on('error', () => undefined);
    const asked = (request.url ?? '').split('?')[0];
    const route = known.find(([path]) => path === asked)?.[1];
    if (route === undefined) {
      response.writeHead(404).end();
      return;
    }
    route(request, response);
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return `http://127.0.0.1:${String(address.port)}`;
}

const NEVER: Handler = () => undefined;

/** Answers 200 with `body` written in 64 KiB chunks, no content-length: only counting can bound it. */
const chunked =
  (body: string): Handler =>
  (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    for (let at = 0; at < body.length; at += 65_536) response.write(body.slice(at, at + 65_536));
    response.end();
  };

/** A JSON answer with a nonce, padded with spaces to exactly `bytes`. */
function challengeOf(bytes: number): string {
  const json = '{"nonce":"a-nonce"}';
  return json + ' '.repeat(bytes - json.length);
}

async function readBack(url: string) {
  directory = await mkdtemp(join(tmpdir(), 'oyl-drill-bounds-'));
  const key = join(directory, 'drill-athlete.pem');
  const lines: string[] = [];
  const options = {
    out: { line: (text: string) => lines.push(text) },
    stdin: () => Promise.resolve(''),
    requestWaitMs: 300,
  };
  expect(await runDrill(['keygen', key], options)).toBe(0);
  lines.length = 0;
  const code = await runDrill(
    ['read-back', '--url', url, '--origin', 'https://ride.example', '--key', key],
    options,
  );
  return { code, lines };
}

const NOT_REACHED_FOR_A_CHALLENGE =
  'FAIL read-back -- the instance could not be reached for a challenge';
const NOT_REACHED = 'FAIL read-back -- the instance could not be reached, or its answer not opened';

describe('the restore drill client’s bounds against a hung instance — #3885', () => {
  it('fails a challenge that is never answered, within its request bound', async () => {
    const url = await standIn({ '/v1/auth/challenge': NEVER });
    expect(await readBack(url)).toEqual({ code: 1, lines: [NOT_REACHED_FOR_A_CHALLENGE] });
  });

  it('fails a challenge whose answer starts and never ends: the bound holds the body too', async () => {
    const url = await standIn({
      '/v1/auth/challenge': (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.write('{"nonce":');
      },
    });
    expect(await readBack(url)).toEqual({ code: 1, lines: [NOT_REACHED_FOR_A_CHALLENGE] });
  });

  it('fails an instance that never serves its keys, the first sealed step', async () => {
    const url = await standIn({
      '/v1/auth/challenge': chunked('{"nonce":"a-nonce"}'),
      '/v1/instance/keys': NEVER,
    });
    expect(await readBack(url)).toEqual({ code: 1, lines: [NOT_REACHED] });
  });

  it('fails a sealed request that is never answered', async () => {
    let sealedAsked = 0;
    const url = await standIn({
      '/v1/auth/challenge': chunked('{"nonce":"a-nonce"}'),
      // Any 32 bytes are an X25519 public key: the client seals to it.
      '/v1/instance/keys': chunked(
        JSON.stringify({
          statements: [{ statement: { keyId: 'k1', encryptionKey: '11'.repeat(32) } }],
        }),
      ),
      '/v1/sealed': () => {
        sealedAsked += 1;
      },
    });
    expect(await readBack(url)).toEqual({ code: 1, lines: [NOT_REACHED] });
    expect(sealedAsked).toBe(1);
  });
});

describe('the restore drill client’s bound on an answer’s size — #3885', () => {
  it('fails an answer over the bound, counted as it streams with no length given', async () => {
    const url = await standIn({
      '/v1/auth/challenge': chunked(challengeOf(ANSWER_MAX_BYTES + 1)),
    });
    expect(await readBack(url)).toEqual({
      code: 1,
      lines: [
        `FAIL read-back -- an answer was over ${String(ANSWER_MAX_BYTES / (1024 * 1024))} MiB, more than the drill reads`,
      ],
    });
  });

  it('reads an answer of exactly the bound', async () => {
    // Read whole and used: the client goes on to ask for the keys, which 404.
    const url = await standIn({ '/v1/auth/challenge': chunked(challengeOf(ANSWER_MAX_BYTES)) });
    expect(await readBack(url)).toEqual({ code: 1, lines: [NOT_REACHED] });
  });
});

describe('the restore drill client’s room socket — #3885', () => {
  /** A room socket that sends one message of `bytes` and nothing else. */
  async function socketSending(bytes: number): Promise<string> {
    const url = await standIn({});
    if (server === undefined) throw new Error('no server');
    sockets = new WebSocketServer({ server });
    sockets.on('connection', (socket) => {
      socket.send('x'.repeat(bytes));
    });
    return url;
  }

  it('refuses a message over the protocol’s bound as it arrives', async () => {
    const url = await socketSending(MAXIMUM_MESSAGE_BYTES + 1);
    await expect(seat(url, 'a-room', 'a-ticket', 'first', 2_000)).rejects.toThrow(
      'room -- the first client was not seated: its socket could not be opened, or failed',
    );
  });

  it('takes a message of exactly the bound, and waits on for its welcome', async () => {
    const url = await socketSending(MAXIMUM_MESSAGE_BYTES);
    await expect(seat(url, 'a-room', 'a-ticket', 'first', 300)).rejects.toThrow(
      'room -- the first client was not seated: no welcome came',
    );
  });
});
