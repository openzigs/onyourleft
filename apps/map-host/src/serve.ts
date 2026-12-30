// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **One request to the map host, answered** — #5060, ADR 0124 D-2.
 *
 * What stood here before was the bucket's own public address. An installed app
 * cannot be told that this has changed, so a request one makes gets the answer
 * the bucket gave: the same bytes, the same status and the same headers. What
 * no app asks for is refused before the bucket is touched, so it costs one of
 * the day's requests and never a read.
 *
 * ⚠️ **Nothing is written down.** No log line, no counter, no cache, no cookie
 * and no identifier: `docs/privacy-policy.md` says which record of a map
 * request exists, and it is Cloudflare's own. A byte range says roughly where
 * somebody rode, so nothing here may put one in a message either.
 * `worker.test.ts` reads this package's source for each of them.
 *
 * ⚠️ **An error is an answer, never a throw.** A throw could be set to pass the
 * request through to the bucket (`passThroughOnException`), which is a way
 * round the ceiling, and the platform's own error page has no CORS header.
 */

import { servedObject } from './archives.ts';

/** The part of an object's metadata this reads. The names are the R2 binding's own. */
export interface MapObject {
  readonly size: number;
  readonly httpEtag: string;
  readonly uploaded: Date;
  writeHttpMetadata(headers: Headers): void;
}

/** An object as `get` hands it back: with no `body` when a condition was not met. */
export interface MapObjectWithBody extends MapObject {
  readonly body?: ReadableStream<Uint8Array>;
}

export interface MapObjectGetOptions {
  readonly range?: { readonly offset: number; readonly length: number };
  /** The request's own conditional headers (`If-None-Match` and its like). */
  readonly onlyIf: Headers;
}

/** The bucket, as far as this uses it: Cloudflare's R2 binding has these two methods. */
export interface MapBucket {
  head(key: string): Promise<MapObject | null>;
  get(key: string, options: MapObjectGetOptions): Promise<MapObjectWithBody | null>;
}

/**
 * The longest range answered: **4 MiB**, the most the apps' own readers ever
 * ask for (`packages/map-features` §`MAX_TILE_BYTES`). The longest range that
 * exists in either archive is 352 503 bytes (read from their directories on
 * 2026-12-29).
 */
export const MAX_RANGE_BYTES = 4 * 1024 * 1024;

/** What the bucket's own CORS policy answered with, read on 2026-12-29. */
const CORS: Readonly<Record<string, string>> = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'etag,content-range,content-length,accept-ranges,last-modified',
};

function refusal(status: number, sentence: string, extra: Record<string, string> = {}): Response {
  return new Response(`${sentence}\n`, {
    status,
    headers: {
      ...CORS,
      'content-type': 'text/plain; charset=utf-8',
      // A refusal is about this moment or this request, so nothing keeps it.
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

/** The byte range asked for, `none` for no `Range` header, `bad` for one this does not answer. */
function rangeOf(
  header: string | null,
): 'none' | 'bad' | { readonly offset: number; readonly length: number } {
  if (header === null) return 'none';
  // Only `bytes=first-last`, which is all the apps send. An open end or a
  // suffix has no length to hold to the bound.
  const match = /^bytes=(\d{1,15})-(\d{1,15})$/.exec(header.trim());
  if (match === null) return 'bad';
  const offset = Number(match[1]);
  const length = Number(match[2]) - offset + 1;
  return length >= 1 && length <= MAX_RANGE_BYTES ? { offset, length } : 'bad';
}

function headersOf(object: MapObject): Headers {
  const headers = new Headers();
  // What was stored with the object: its Content-Type, and the routing graph's Cache-Control.
  object.writeHttpMetadata(headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  headers.set('etag', object.httpEtag);
  headers.set('last-modified', object.uploaded.toUTCString());
  headers.set('accept-ranges', 'bytes');
  headers.set('x-content-type-options', 'nosniff');
  return headers;
}

/** Answers one request from `bucket`, or refuses it. Never throws. */
export async function serveMap(request: Request, bucket: MapBucket): Promise<Response> {
  const { method } = request;
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    return refusal(405, 'This host answers GET and HEAD.', { allow: 'GET, HEAD, OPTIONS' });
  }
  const served = servedObject(new URL(request.url).pathname);
  if (served === undefined) return refusal(404, 'There is no such file here.');
  if (method === 'OPTIONS') {
    // The preflight a browser sends where it does not count `Range` as a plain header.
    return new Response(null, {
      status: 204,
      headers: {
        ...CORS,
        'access-control-allow-methods': 'GET, HEAD',
        'access-control-allow-headers': 'range, if-match, if-none-match, if-modified-since',
        'access-control-max-age': '86400',
      },
    });
  }

  try {
    if (method === 'HEAD') {
      const object = await bucket.head(served.key);
      if (object === null) return refusal(404, 'There is no such file here.');
      const headers = headersOf(object);
      headers.set('content-length', String(object.size));
      return new Response(null, { status: 200, headers });
    }

    const range = rangeOf(request.headers.get('range'));
    if (range === 'bad' || (range === 'none' && !served.whole)) {
      return refusal(
        416,
        `Ask for one byte range, bytes=first-last, of at most ${String(MAX_RANGE_BYTES)} bytes.`,
      );
    }
    const object = await bucket.get(served.key, {
      onlyIf: request.headers,
      ...(range === 'none' ? {} : { range }),
    });
    if (object === null) return refusal(404, 'There is no such file here.');
    const headers = headersOf(object);
    if (object.body === undefined) {
      // The browser's own copy is still good, or the caller's condition does not hold.
      const failed = request.headers.has('if-match') || request.headers.has('if-unmodified-since');
      return new Response(null, { status: failed ? 412 : 304, headers });
    }
    if (range === 'none') {
      headers.set('content-length', String(object.size));
      return new Response(object.body, { status: 200, headers });
    }
    // A range that runs past the end is answered as far as the end.
    const last = Math.min(range.offset + range.length, object.size) - 1;
    headers.set('content-length', String(last - range.offset + 1));
    headers.set(
      'content-range',
      `bytes ${String(range.offset)}-${String(last)}/${String(object.size)}`,
    );
    return new Response(object.body, { status: 206, headers });
  } catch (error) {
    // R2's code for a range that starts past the object's end.
    if (error instanceof Error && error.message.endsWith('(10039)')) {
      return refusal(416, 'That byte range is past the end of the file.');
    }
    return refusal(503, 'The map could not be read just now.');
  }
}
