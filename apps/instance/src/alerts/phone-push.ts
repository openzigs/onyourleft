// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One push to the owner's phone (#5124): the ntfy topic the deployment already
 * sends its other alerts to (`deploy/vps/login-push.sh`, `daily-check.sh`),
 * read from the file {@link NTFY_URL_FILE} in `OYL_INSTANCE_SECRETS_DIR`.
 *
 * No file, no push: an instance that has not been given a topic sends nothing
 * and asks nobody. The topic is a secret (whoever holds it reads every push
 * and can send their own), so it is read from the secrets folder, never the
 * environment, and nothing here or above writes it, the server's address or
 * what the server answered to a log line, a metric or an error: a failure is
 * one of {@link PushFailure}'s fixed words.
 *
 * **Over IPv4 first, and IPv6 only when that failed** (#5070), as the box's
 * own scripts send: ntfy.sh counts its free daily quota per IPv4 address but
 * per prefix over IPv6, which a provider's other customers can share.
 */

import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { ClientRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';

/** The topic URL's file inside `OYL_INSTANCE_SECRETS_DIR`; `deploy/vps/alerting.sh` writes it there. */
export const NTFY_URL_FILE = 'ntfy-url';

/** How long one try may take. Two are made at most, one an address family. */
export const PUSH_TIMEOUT_MS = 10_000;

/** The topic as its file gives it: no file, a URL, or a file that gives none. */
export type PhoneTopic =
  | { readonly kind: 'unset' }
  | { readonly kind: 'set'; readonly url: URL }
  | { readonly kind: 'malformed' }
  | { readonly kind: 'unreadable' };

/**
 * The topic in `text`'s first line, as the box's scripts read the same file:
 * an https URL naming a topic, with no quote or backslash. ⚠️ One that no
 * request can be made of is refused here, not by the request: `new URL` takes
 * a `%` with no two hexadecimal digits after it, and `node:https` throws.
 */
export function topicFrom(text: string): PhoneTopic {
  const line = (text.split('\n', 1)[0] ?? '').replace(/\r$/, '');
  if (!/^https:\/\/[\x21-\x7e]{1,500}$/.test(line) || /["\\]/.test(line)) {
    return { kind: 'malformed' };
  }
  try {
    const url = new URL(line);
    decodeURIComponent(url.href);
    return url.pathname === '/' ? { kind: 'malformed' } : { kind: 'set', url };
  } catch {
    return { kind: 'malformed' };
  }
}

/** The most of the topic's file that is read. */
const TOPIC_FILE_BYTES = 4_096;

/**
 * The topic in the secrets folder `directory`. Read again for every check
 * (`phone-alerts.ts`), so a new topic is used, and a removed file turns the
 * pushes off, with no restart. What a failed read said is dropped. Opened so
 * that nothing found there can block, and read only when it is a file: a pipe
 * of that name would otherwise hold up every check after it.
 */
export async function readPhoneTopic(directory: string): Promise<PhoneTopic> {
  try {
    const file = await open(
      join(directory, NTFY_URL_FILE),
      // Windows has no O_NONBLOCK, and no pipe in a folder.
      constants.O_RDONLY | ((constants.O_NONBLOCK as number | undefined) ?? 0),
    );
    try {
      if (!(await file.stat()).isFile()) return { kind: 'unreadable' };
      const read = await file.read(new Uint8Array(TOPIC_FILE_BYTES), 0, TOPIC_FILE_BYTES, 0);
      return topicFrom(new TextDecoder().decode(read.buffer.subarray(0, read.bytesRead)));
    } finally {
      await file.close();
    }
  } catch (error) {
    return (error as { code?: unknown }).code === 'ENOENT'
      ? { kind: 'unset' }
      : { kind: 'unreadable' };
  }
}

/** What a push says. Both are fixed text, written in the source: ASCII, since the title is a header. */
export interface PhonePush {
  readonly title: string;
  readonly message: string;
}

/** Why a push was not taken, as a log line, a metric's reader and the operator's test see it. */
export type PushFailure =
  'timeout' | 'connection' | 'tls' | 'quota' | 'refused-by-server' | 'topic-file' | 'stopping';

export type PushResult =
  { readonly taken: true } | { readonly taken: false; readonly code: PushFailure };

/** Sends one push to a topic. {@link pushToNtfy}, or a test's. */
export type SendPush = (url: URL, push: PhonePush, stop?: AbortSignal) => Promise<PushResult>;

const CERTIFICATE_CODE =
  /^(?:CERT_|ERR_TLS_|ERR_SSL_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|EPROTO$)/;

export interface PushOptions {
  /** `node:https`' `request`, unless a test's. */
  readonly request?: typeof httpsRequest;
  /** {@link PUSH_TIMEOUT_MS}, unless a test's. */
  readonly timeoutMs?: number;
  /** A test's own certificate; the system's authorities otherwise. */
  readonly ca?: string;
}

/**
 * One try. ⚠️ It always answers, within `timeoutMs`: the limit is a timer of
 * its own that rests on nothing the request does, since a request can end
 * with neither an answer nor an `error`. A server that answers 101 is one
 * such: Node destroys that socket in silence when nobody listens for
 * `upgrade`.
 */
function attempt(
  url: URL,
  push: PhonePush,
  family: 4 | 6,
  stop: AbortSignal | undefined,
  options: PushOptions,
): Promise<PushResult> {
  const body = new TextEncoder().encode(push.message);
  return new Promise((resolve) => {
    let outgoing: ClientRequest | undefined;
    let settled = false;
    const settle = (result: PushResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      stop?.removeEventListener('abort', stopped);
      resolve(result);
      outgoing?.destroy();
    };
    const failed = (code: PushFailure): void => {
      settle({ taken: false, code });
    };
    const stopped = (): void => {
      failed('stopping');
    };
    const limit = setTimeout(() => {
      failed('timeout');
    }, options.timeoutMs ?? PUSH_TIMEOUT_MS);
    if (stop?.aborted === true) {
      failed('stopping');
      return;
    }
    stop?.addEventListener('abort', stopped);
    try {
      outgoing = (options.request ?? httpsRequest)(
        url,
        {
          method: 'POST',
          family,
          // A connection of its own, closed after it: a push is minutes from the next.
          agent: false,
          minVersion: 'TLSv1.2',
          // Said, so that no environment variable turns it off.
          rejectUnauthorized: true,
          ...(options.ca === undefined ? {} : { ca: options.ca }),
          headers: {
            title: push.title,
            priority: 'high',
            tags: 'warning',
            'content-type': 'text/plain; charset=utf-8',
            'content-length': String(body.byteLength),
          },
        },
        (incoming) => {
          // The status is the whole answer: a redirect is not followed, and the
          // body, which can quote the topic, is never read.
          const status = incoming.statusCode ?? 0;
          incoming.on('error', () => undefined);
          incoming.destroy();
          if (status >= 200 && status < 300) settle({ taken: true });
          else failed(status === 429 ? 'quota' : 'refused-by-server');
        },
      );
      outgoing.on('error', ({ code }: Error & { code?: unknown }) => {
        failed(typeof code === 'string' && CERTIFICATE_CODE.test(code) ? 'tls' : 'connection');
      });
      outgoing.on('upgrade', (_incoming, socket) => {
        socket.on('error', () => undefined);
        socket.destroy();
        failed('refused-by-server');
      });
      // The last thing a request says, whatever came before it.
      outgoing.on('close', () => {
        failed('connection');
      });
      outgoing.end(body);
    } catch {
      // A URL no request can be made of: `topicFrom` refuses those it knows.
      failed('topic-file');
    }
  });
}

/** {@link SendPush} over HTTPS: IPv4, then IPv6. Never throws; the first try's failure is the one answered. */
export function pushToNtfy(options: PushOptions = {}): SendPush {
  return async (url, push, stop) => {
    const first = await attempt(url, push, 4, stop, options);
    if (first.taken || first.code === 'stopping') return first;
    const second = await attempt(url, push, 6, stop, options);
    return second.taken ? second : first;
  };
}
