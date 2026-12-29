// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The map host's Worker, asked over its own `fetch` handler, over a bucket
 * that counts every time it is touched — #5060, ADR 0124 D-2.
 *
 * The bucket is a stand-in that keeps R2's rules as its Workers API reference
 * states them (read 2026-12-29): a condition not met hands the object back with
 * no body, a range past the end throws a message ending `(10039)`, and a range
 * that runs over the end is cut to it. The same requests were put to the bundled
 * Worker over the local R2 of `wrangler dev` that day, with the same answers.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
  MAX_RANGE_BYTES,
  type MapBucket,
  type MapObject,
  type MapObjectGetOptions,
} from './serve.ts';
import worker from './worker.ts';

const HOST = 'https://tiles.openzigs.com';
const BASEMAP = 'basemap-us-oyl-20261031.pmtiles';
const MANIFEST = 'routing/oyl-bicycle-8ccb914d362b/manifest.json';
const ETAG = '"d31ad8c706ecfaaec69ab8fdee191ada-164"';
const UPLOADED = new Date('2026-11-02T06:22:20Z');
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** A file whose every byte says where it is, so a range one byte out is seen. */
const bytesOf = (length: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length }, (_, at) => (at * 7 + (at >> 8)) & 0xff);

interface Stored {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly type: string;
  readonly cacheControl?: string;
}

function bucketOf(objects: Readonly<Record<string, Stored>>): MapBucket & { touched: string[] } {
  const touched: string[] = [];
  const metadata = (stored: Stored): MapObject => ({
    size: stored.bytes.length,
    httpEtag: ETAG,
    uploaded: UPLOADED,
    writeHttpMetadata: (headers) => {
      headers.set('content-type', stored.type);
      if (stored.cacheControl !== undefined) headers.set('cache-control', stored.cacheControl);
    },
  });
  return {
    touched,
    head: (key) => {
      touched.push(`head ${key}`);
      const stored = objects[key];
      return Promise.resolve(stored === undefined ? null : metadata(stored));
    },
    get: (key, options: MapObjectGetOptions) => {
      touched.push(`get ${key}`);
      const stored = objects[key];
      if (stored === undefined) return Promise.resolve(null);
      const match = options.onlyIf.get('if-match');
      if (options.onlyIf.get('if-none-match') === ETAG || (match !== null && match !== ETAG)) {
        return Promise.resolve(metadata(stored));
      }
      const { offset, length } = options.range ?? { offset: 0, length: stored.bytes.length };
      if (offset >= stored.bytes.length) {
        return Promise.reject(new Error('get: The requested range is not satisfiable (10039)'));
      }
      const body = new Blob([stored.bytes.slice(offset, offset + length)]).stream();
      // Assigned, not spread, so the object keeps the binding's own shape.
      return Promise.resolve(Object.assign(metadata(stored), { body }));
    },
  };
}

const ARCHIVE = bytesOf(100_000);
const bucket = (): ReturnType<typeof bucketOf> =>
  bucketOf({
    [BASEMAP]: { bytes: ARCHIVE, type: 'application/octet-stream' },
    [MANIFEST]: { bytes: bytesOf(7951), type: 'application/json', cacheControl: IMMUTABLE },
  });

const ask = (
  from: MapBucket,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<Response> =>
  worker.fetch(new Request(`${HOST}/${path}`, { method, headers }), { MAPS: from });

describe('a byte range of an archive', () => {
  it('is answered as the bucket answered it: status, bytes and headers', async () => {
    const maps = bucket();
    const answer = await ask(maps, BASEMAP, {
      range: 'bytes=1000-1126',
      origin: 'https://localhost',
    });
    expect(answer.status).toBe(206);
    expect(new Uint8Array(await answer.arrayBuffer())).toStrictEqual(ARCHIVE.slice(1000, 1127));
    // The live host's own answer, read with curl on 2026-12-29, less what Cloudflare's edge adds.
    expect(Object.fromEntries(answer.headers)).toStrictEqual({
      'accept-ranges': 'bytes',
      'access-control-allow-origin': '*',
      'access-control-expose-headers':
        'etag,content-range,content-length,accept-ranges,last-modified',
      'content-length': '127',
      'content-range': 'bytes 1000-1126/100000',
      'content-type': 'application/octet-stream',
      etag: ETAG,
      'last-modified': 'Mon, 02 Nov 2026 06:22:20 GMT',
      'x-content-type-options': 'nosniff',
    });
    // One read of the bucket for one request: what the arithmetic in ADR 0124 counts on.
    expect(maps.touched).toStrictEqual([`get ${BASEMAP}`]);
  });

  // The Android app, the iOS app, and the browser version at whatever address it has.
  it.each(['https://localhost', 'capacitor://localhost', 'https://app.example.org'])(
    'may be read by a page at %s',
    async (origin) => {
      const answer = await ask(bucket(), BASEMAP, { range: 'bytes=0-9', origin });
      expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    },
  );

  it('is cut to the end of the file, and says so', async () => {
    const answer = await ask(bucket(), BASEMAP, { range: 'bytes=99990-116373' });
    expect(answer.status).toBe(206);
    expect(answer.headers.get('content-range')).toBe('bytes 99990-99999/100000');
    expect(answer.headers.get('content-length')).toBe('10');
    expect((await answer.arrayBuffer()).byteLength).toBe(10);
  });

  it('past the end is 416, and says nothing of the range', async () => {
    const answer = await ask(bucket(), BASEMAP, { range: 'bytes=100001-100002' });
    expect(answer.status).toBe(416);
    expect(await answer.text()).not.toMatch(/\d/);
    expect(JSON.stringify([...answer.headers])).not.toMatch(/10000/);
  });

  it('it does not answer is refused in the same words whatever was asked', async () => {
    const words = async (range: string): Promise<string> =>
      (await ask(bucket(), BASEMAP, { range })).text();
    expect(await words('bytes=71717-')).toBe(await words('bytes=9-0'));
  });

  it('already held by the browser is 304 with no body, and a condition that fails is 412', async () => {
    const held = await ask(bucket(), BASEMAP, { range: 'bytes=0-9', 'if-none-match': ETAG });
    expect(held.status).toBe(304);
    expect(await held.text()).toBe('');
    expect(held.headers.get('etag')).toBe(ETAG);
    const failed = await ask(bucket(), BASEMAP, { range: 'bytes=0-9', 'if-match': '"other"' });
    expect(failed.status).toBe(412);
  });

  it('may be 4 MiB long and no longer, and a longer one never reaches the bucket', async () => {
    const maps = bucket();
    const longest = await ask(maps, BASEMAP, { range: `bytes=0-${String(MAX_RANGE_BYTES - 1)}` });
    expect(longest.status).toBe(206);
    maps.touched.length = 0;
    const longer = await ask(maps, BASEMAP, { range: `bytes=0-${String(MAX_RANGE_BYTES)}` });
    expect(longer.status).toBe(416);
    expect(maps.touched).toStrictEqual([]);
  });
});

describe('what no app asks for never reaches the bucket', () => {
  it.each([
    ['an archive with no range, which would be 17 GB', BASEMAP, {}, 'GET', 416],
    ['a range with no end', BASEMAP, { range: 'bytes=0-' }, 'GET', 416],
    ['the last bytes', BASEMAP, { range: 'bytes=-500' }, 'GET', 416],
    ['two ranges at once', BASEMAP, { range: 'bytes=0-1,5-6' }, 'GET', 416],
    ['a backwards range', BASEMAP, { range: 'bytes=9-0' }, 'GET', 416],
    ['another unit', BASEMAP, { range: 'tiles=0-9' }, 'GET', 416],
    ['a routing file by a range it cannot read', MANIFEST, { range: 'bytes=5-' }, 'GET', 416],
    ['a file it does not know', 'other.pmtiles', { range: 'bytes=0-9' }, 'GET', 404],
    ['a file it does not know, by HEAD', 'other.pmtiles', {}, 'HEAD', 404],
    ['the bare address', '', {}, 'GET', 404],
    ['a write', BASEMAP, {}, 'PUT', 405],
    ['a deletion', BASEMAP, {}, 'DELETE', 405],
    ['a form', BASEMAP, {}, 'POST', 405],
  ] as const)('%s', async (_, path, headers, method, status) => {
    const maps = bucket();
    const answer = await ask(maps, path, headers, method);
    expect(answer.status).toBe(status);
    expect(maps.touched).toStrictEqual([]);
    // Readable by the page that asked, and kept by nothing.
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('a preflight, which it answers itself as the bucket’s policy did', async () => {
    const maps = bucket();
    const answer = await ask(
      maps,
      BASEMAP,
      {
        origin: 'https://app.example.org',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'range',
      },
      'OPTIONS',
    );
    expect(answer.status).toBe(204);
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    expect(answer.headers.get('access-control-allow-methods')).toBe('GET, HEAD');
    expect(answer.headers.get('access-control-allow-headers')).toContain('range');
    expect(answer.headers.get('access-control-max-age')).toBe('86400');
    expect(maps.touched).toStrictEqual([]);
  });
});

describe('the rest of what it answers', () => {
  it('HEAD: the size and the etag, and no body', async () => {
    const answer = await ask(bucket(), BASEMAP, {}, 'HEAD');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-length')).toBe('100000');
    expect(answer.headers.get('etag')).toBe(ETAG);
    expect(answer.headers.get('last-modified')).toBe('Mon, 02 Nov 2026 06:22:20 GMT');
    expect(await answer.text()).toBe('');
  });

  it('a routing file whole, with the headers it was stored with', async () => {
    const answer = await ask(bucket(), MANIFEST);
    expect(answer.status).toBe(200);
    expect((await answer.arrayBuffer()).byteLength).toBe(7951);
    expect(answer.headers.get('content-length')).toBe('7951');
    expect(answer.headers.get('content-type')).toBe('application/json');
    expect(answer.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(answer.headers.get('etag')).toBe(ETAG);
  });

  it('a name on the list that the bucket has lost is 404, not an error', async () => {
    expect((await ask(bucketOf({}), BASEMAP, { range: 'bytes=0-9' })).status).toBe(404);
    expect((await ask(bucketOf({}), BASEMAP, {}, 'HEAD')).status).toBe(404);
  });

  it('a bucket that fails is 503 the page can read, and says nothing of the request', async () => {
    const broken: MapBucket = {
      head: () => Promise.reject(new Error('internal: key and range 12345')),
      get: () => Promise.reject(new Error('internal: key and range 12345')),
    };
    const answer = await ask(broken, BASEMAP, { range: 'bytes=12345-12350' });
    expect(answer.status).toBe(503);
    expect(answer.headers.get('access-control-allow-origin')).toBe('*');
    expect(await answer.text()).not.toMatch(/\d/);
  });
});

describe('it keeps nothing', () => {
  const SOURCE = join(import.meta.dirname);

  /** The package's shipped source with its comments taken out. */
  const shipped = readdirSync(SOURCE)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) =>
      ts.transpile(readFileSync(join(SOURCE, name), 'utf8'), {
        removeComments: true,
        target: ts.ScriptTarget.ESNext,
      }),
    )
    .join('\n');

  it('names no log, no cache, no clock, no visitor and no way to reach anywhere else', () => {
    expect(shipped).toContain('serveMap');
    expect(shipped).not.toMatch(
      /console|caches|waitUntil|passThroughOnException|set-cookie|cf-connecting-ip|user-agent|request\.cf|Date\.now|randomUUID|\bfetch\(|WebSocket/i,
    );
  });

  it('is deployed with every log off, no second address, and no route of its own', () => {
    const { config, error } = ts.parseConfigFileTextToJson(
      'wrangler.example.jsonc',
      readFileSync(join(SOURCE, '..', 'wrangler.example.jsonc'), 'utf8'),
    ) as { config: Record<string, unknown>; error?: unknown };
    expect(error).toBeUndefined();
    expect(config).toMatchObject({
      workers_dev: false,
      preview_urls: false,
      logpush: false,
      observability: {
        enabled: false,
        logs: { enabled: false, invocation_logs: false },
        traces: { enabled: false },
      },
    });
    expect(Object.keys(config)).not.toContain('routes');
    expect(Object.keys(config)).not.toContain('route');
    expect(Object.keys(config)).not.toContain('tail_consumers');
    // The bucket's own name is not in this repository.
    expect(JSON.stringify(config)).toContain('PUT-THE-BUCKET-NAME-HERE');
  });
});
