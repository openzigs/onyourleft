// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The push itself (#5124): the topic read from its file, and one push over
 * real TLS to a server on the loopback address. A failure is a fixed word and
 * holds nothing of the topic, the server or its answer.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { IncomingHttpHeaders } from 'node:http';
import { createServer, request as httpsRequest, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { selfSignedCertificate, type TestCertificate } from '../mail/testing/smtp-fake.ts';
import { NTFY_URL_FILE, pushToNtfy, readPhoneTopic, topicFrom } from './phone-push.ts';

const PUSH = { title: 'On Your Left: a test', message: 'A fixed sentence.' };

interface Received {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

let server: Server | undefined;
let directory: string | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => (server === undefined ? resolve(0) : server.close(resolve)));
  server = undefined;
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

/** A push server answering `status`, or, `undefined`, never answering. */
async function pushServer(
  status: number | undefined,
  headers: Readonly<Record<string, string>> = {},
): Promise<{ url: URL; received: Received[]; certificate: TestCertificate }> {
  const certificate = selfSignedCertificate();
  const received: Received[] = [];
  const started = createServer({ cert: certificate.cert, key: certificate.key }, (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (status !== undefined) res.writeHead(status, headers).end('what the server said');
    });
  });
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  const { port } = started.address() as AddressInfo;
  return { url: new URL(`https://127.0.0.1:${String(port)}/your-topic`), received, certificate };
}

/** `node:https`' request with the address family each try asked for kept, and `refuse`d families failed. */
function recording(refuse: readonly number[]) {
  const families: unknown[] = [];
  const request = ((url: URL, options: Record<string, unknown>, answered: never) => {
    families.push(options.family);
    const dead = refuse.includes(options.family as number);
    // Port 1 on the loopback address: nothing listens there.
    return httpsRequest(dead ? new URL('https://127.0.0.1:1/x') : url, options, answered);
  }) as unknown as typeof httpsRequest;
  return { families, request };
}

describe('the topic file (#5124)', () => {
  it('takes an https URL naming a topic, from the first line, as the box’s scripts do', () => {
    for (const text of [
      'https://ntfy.example.org/your-topic',
      'https://ntfy.example.org/your-topic\n',
      'https://ntfy.example.org/your-topic\r\nanything\n',
    ]) {
      expect(topicFrom(text)).toEqual({
        kind: 'set',
        url: new URL('https://ntfy.example.org/your-topic'),
      });
    }
  });

  it('refuses anything else, plain http among them', () => {
    for (const text of [
      '',
      '\n',
      'http://ntfy.example.org/your-topic',
      'https://ntfy.example.org/',
      'https://ntfy.example.org',
      'https://',
      ' https://ntfy.example.org/your-topic',
      'https://ntfy.example.org/your topic',
      'your-topic',
    ]) {
      expect(topicFrom(text), JSON.stringify(text)).toEqual({ kind: 'malformed' });
    }
  });

  it('tells no file, which is off, from one that cannot be read, which is not', async () => {
    directory = await mkdtemp(join(tmpdir(), 'oyl-phone-topic-'));
    expect(await readPhoneTopic(directory)).toEqual({ kind: 'unset' });
    await mkdir(join(directory, NTFY_URL_FILE));
    expect(await readPhoneTopic(directory)).toEqual({ kind: 'unreadable' });
    await rm(join(directory, NTFY_URL_FILE), { recursive: true });
    await writeFile(join(directory, NTFY_URL_FILE), 'https://ntfy.example.org/your-topic\n');
    expect(await readPhoneTopic(directory)).toMatchObject({ kind: 'set' });
  });
});

describe('one push (#5124)', () => {
  it('posts the sentence and the title to the topic, and nothing that says who sent it', async () => {
    const { url, received, certificate } = await pushServer(200);
    expect(await pushToNtfy({ ca: certificate.cert })(url, PUSH)).toEqual({ taken: true });
    expect(received).toEqual([
      {
        method: 'POST',
        url: '/your-topic',
        body: PUSH.message,
        headers: {
          host: url.host,
          connection: 'close',
          title: PUSH.title,
          priority: 'high',
          tags: 'warning',
          'content-type': 'text/plain; charset=utf-8',
          'content-length': String(PUSH.message.length),
        },
      },
    ]);
  });

  it('is not sent to a server whose certificate nobody vouches for', async () => {
    const { url, received } = await pushServer(200);
    expect(await pushToNtfy()(url, PUSH)).toEqual({ taken: false, code: 'tls' });
    expect(received).toEqual([]);
  });

  it.each([
    [429, 'quota'],
    [403, 'refused-by-server'],
    [500, 'refused-by-server'],
  ])('answers %i as %s, once over each address family', async (status, code) => {
    const { url, received, certificate } = await pushServer(status);
    expect(await pushToNtfy({ ca: certificate.cert })(url, PUSH)).toEqual({ taken: false, code });
    expect(received).toHaveLength(2);
  });

  it('does not follow a redirect: the sentence goes to the topic or nowhere', async () => {
    const { url, received, certificate } = await pushServer(302, { location: '/another-topic' });
    expect(await pushToNtfy({ ca: certificate.cert })(url, PUSH)).toEqual({
      taken: false,
      code: 'refused-by-server',
    });
    expect(received.map((each) => each.url)).toEqual(['/your-topic', '/your-topic']);
  });

  it('gives up on a server that never answers', async () => {
    const { url, certificate } = await pushServer(undefined);
    expect(await pushToNtfy({ ca: certificate.cert, timeoutMs: 50 })(url, PUSH)).toEqual({
      taken: false,
      code: 'timeout',
    });
  });

  it('stops at once when the instance does, and tries nothing more', async () => {
    const { url, received, certificate } = await pushServer(undefined);
    const stop = new AbortController();
    const pushing = pushToNtfy({ ca: certificate.cert })(url, PUSH, stop.signal);
    stop.abort();
    expect(await pushing).toEqual({ taken: false, code: 'stopping' });
    expect(received.length).toBeLessThanOrEqual(1);
  });

  it('goes over IPv4, and over IPv6 only when that failed (#5070)', async () => {
    const { url, certificate } = await pushServer(200);
    const both = recording([]);
    await pushToNtfy({ ca: certificate.cert, request: both.request })(url, PUSH);
    expect(both.families).toEqual([4]);
    const no4 = recording([4]);
    expect(await pushToNtfy({ ca: certificate.cert, request: no4.request })(url, PUSH)).toEqual({
      taken: true,
    });
    expect(no4.families).toEqual([4, 6]);
    const neither = recording([4, 6]);
    expect(await pushToNtfy({ ca: certificate.cert, request: neither.request })(url, PUSH)).toEqual(
      { taken: false, code: 'connection' },
    );
  });
});
