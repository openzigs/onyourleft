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

import { readFile } from 'node:fs/promises';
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

/** The topic in `text`'s first line, as the box's scripts read the same file: an https URL naming a topic. */
export function topicFrom(text: string): PhoneTopic {
  const line = (text.split('\n', 1)[0] ?? '').replace(/\r$/, '');
  if (!/^https:\/\/[\x21-\x7e]{1,500}$/.test(line)) return { kind: 'malformed' };
  try {
    const url = new URL(line);
    return url.pathname === '/' ? { kind: 'malformed' } : { kind: 'set', url };
  } catch {
    return { kind: 'malformed' };
  }
}

/**
 * The topic in the secrets folder `directory`. Read again for every check
 * (`phone-alerts.ts`), so a new topic is used, and a removed file turns the
 * pushes off, with no restart. What a failed read said is dropped.
 */
export async function readPhoneTopic(directory: string): Promise<PhoneTopic> {
  let text: string;
  try {
    text = await readFile(join(directory, NTFY_URL_FILE), 'utf8');
  } catch (error) {
    return (error as { code?: unknown }).code === 'ENOENT'
      ? { kind: 'unset' }
      : { kind: 'unreadable' };
  }
  return topicFrom(text);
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

function attempt(
  url: URL,
  push: PhonePush,
  family: 4 | 6,
  stop: AbortSignal | undefined,
  options: PushOptions,
): Promise<PushResult> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? PUSH_TIMEOUT_MS);
  const body = new TextEncoder().encode(push.message);
  return new Promise((resolve) => {
    const failed = (code: PushFailure): void => {
      resolve({ taken: false, code });
    };
    const outgoing = (options.request ?? httpsRequest)(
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
        signal: stop === undefined ? timeout : AbortSignal.any([timeout, stop]),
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
        if (status >= 200 && status < 300) resolve({ taken: true });
        else failed(status === 429 ? 'quota' : 'refused-by-server');
      },
    );
    outgoing.on('error', (error: Error & { code?: unknown }) => {
      if (stop?.aborted === true) failed('stopping');
      else if (timeout.aborted) failed('timeout');
      else {
        const { code } = error;
        failed(typeof code === 'string' && CERTIFICATE_CODE.test(code) ? 'tls' : 'connection');
      }
    });
    outgoing.end(body);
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
