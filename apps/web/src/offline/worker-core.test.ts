// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { FakeWorkerScope, navigationRequest } from './testing';
import { SKIP_WAITING_MESSAGE } from './protocol';
import { attachWorker, CACHE_PREFIX, cacheNameFor, decideFetch, staleCaches } from './worker-core';

const SCOPE = 'https://rider.example/';
const PRECACHE = ['index.html', 'assets/index-abc.js', 'assets/tree_oak-mno.glb'];
const VERSION = 'v1digest';

function network(extra: readonly string[] = []): Map<string, Response> {
  const map = new Map<string, Response>();
  for (const entry of [...PRECACHE, ...extra]) {
    map.set(new URL(entry, SCOPE).toString(), new Response(`body of ${entry}`));
  }
  return map;
}

function scopeWith(options?: { existingCaches?: readonly string[] }): FakeWorkerScope {
  const scope = new FakeWorkerScope({
    scope: SCOPE,
    network: network(),
    ...(options?.existingCaches === undefined ? {} : { existingCaches: options.existingCaches }),
  });
  attachWorker(scope, { precache: PRECACHE, version: VERSION });
  return scope;
}

describe('install', () => {
  it('fills a versioned cache with everything the build emitted', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    expect(scope.cached(cacheNameFor(VERSION))).toEqual(
      PRECACHE.map((entry) => new URL(entry, SCOPE).toString()),
    );
  });

  it('does NOT call skipWaiting — ADR 0024 D-3 rule 1, #407 criterion 1', async () => {
    // ⚠️ The create-react-app#3613 failure mode, and it is the likely case here
    // rather than the exotic one: this client is twenty-six models and four lazy
    // chunks deep, so a v1 page served v2's precache asks for a chunk name its
    // own bundle has never heard of. Moving `skipWaiting()` into the install
    // handler turns this red.
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    expect(scope.skipWaitingCalls).toBe(0);
  });

  it('rejects rather than installing half a precache', async () => {
    // "A write that reports success while the read cannot see it", wrong
    // storage: a worker that reached `installed` holding everything but the
    // renderer would look installed and fail on the one screen this epic is
    // for.
    const scope = new FakeWorkerScope({ scope: SCOPE, network: network() });
    attachWorker(scope, { precache: [...PRECACHE, 'assets/missing.js'], version: VERSION });
    await expect(scope.dispatchLifecycle('install')).rejects.toThrow(/could not be fetched/);
    expect(scope.cached(cacheNameFor(VERSION))).toEqual([]);
  });

  /** An install whose document asks for `script`, over a network that has everything. */
  function installing(script: string): FakeWorkerScope {
    const scope = new FakeWorkerScope({
      scope: SCOPE,
      network: new Map([
        ...network(),
        [
          `${SCOPE}index.html`,
          new Response(
            `<link href="/manifest.webmanifest" /><script type="module" src="${script}"></script>`,
          ),
        ],
      ]),
    });
    attachWorker(scope, { precache: PRECACHE, version: VERSION });
    return scope;
  }

  it('refuses the next release’s document, whose scripts it never fetched — #5059', async () => {
    const scope = installing('/assets/index-NEXT.js');
    await expect(scope.dispatchLifecycle('install')).rejects.toThrow(
      /site changed while this version was installing: \S+assets\/index-NEXT\.js/,
    );
    expect(scope.cacheNames()).toEqual([]);
  });

  it('installs its own document, whose scripts are in the precache — #5059', async () => {
    const scope = installing('/assets/index-abc.js');
    await scope.dispatchLifecycle('install');
    expect(scope.cached(cacheNameFor(VERSION))).toHaveLength(PRECACHE.length);
  });

  it('resolves every entry against the scope, not against the origin root', async () => {
    // A deployment under a subdirectory registers a worker scoped to it, and a
    // precache resolved against `/` would cache URLs nothing ever requests.
    const nested = 'https://rider.example/cycling/';
    const scope = new FakeWorkerScope({
      scope: nested,
      network: new Map(
        PRECACHE.map((entry) => [
          new URL(entry, nested).toString(),
          new Response(`body of ${entry}`),
        ]),
      ),
    });
    attachWorker(scope, { precache: PRECACHE, version: VERSION });
    await scope.dispatchLifecycle('install');
    expect(scope.cached(cacheNameFor(VERSION))).toContain(
      'https://rider.example/cycling/index.html',
    );
  });
});

describe('activate', () => {
  it('deletes every older cache of this worker’s — ADR 0024 D-3 rule 4', async () => {
    const scope = scopeWith({ existingCaches: [`${CACHE_PREFIX}older`, `${CACHE_PREFIX}oldest`] });
    await scope.dispatchLifecycle('install');
    await scope.dispatchLifecycle('activate');
    expect(scope.cacheNames()).toEqual([cacheNameFor(VERSION)]);
  });

  it('leaves a cache that is not this worker’s alone', async () => {
    // The origin is shared with the rider's rides. Deleting everything would be
    // the easy way to satisfy the assertion above and the wrong one.
    const scope = scopeWith({ existingCaches: ['someone-elses-cache'] });
    await scope.dispatchLifecycle('activate');
    expect(scope.cacheNames()).toContain('someone-elses-cache');
  });

  it('claims the clients, so the first-ever load is controlled without a reload', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('activate');
    expect(scope.claimCalls).toBe(1);
  });
});

describe('staleCaches', () => {
  it('is prefix-scoped in both directions', () => {
    expect(
      staleCaches([`${CACHE_PREFIX}a`, `${CACHE_PREFIX}b`, 'other'], `${CACHE_PREFIX}b`),
    ).toEqual([`${CACHE_PREFIX}a`]);
  });
});

describe('what the worker does with a request', () => {
  const precached = new Set(PRECACHE.map((entry) => new URL(entry, SCOPE).toString()));
  const base = { scope: SCOPE, precached };

  it('serves the shell for a navigation to any path that is not a precached file', () => {
    expect(
      decideFetch({ ...base, method: 'GET', mode: 'navigate', url: `${SCOPE}#/game` }),
    ).toEqual({ kind: 'shell' });
    expect(
      decideFetch({ ...base, method: 'GET', mode: 'navigate', url: `${SCOPE}not-precached.txt` }),
    ).toEqual({ kind: 'shell' });
  });

  it('serves a precached file for a navigation to it, not the shell — #597', () => {
    // The credits screen links the licence text the app ships. Opening that
    // link is a navigation, and answering it with the shell showed the home
    // screen where the licence should have been.
    const licence = `${SCOPE}licences/Apache-2.0.txt`;
    expect(
      decideFetch({
        ...base,
        precached: new Set([...precached, licence]),
        method: 'GET',
        mode: 'navigate',
        url: licence,
      }),
    ).toEqual({ kind: 'cached', url: `${SCOPE}licences/Apache-2.0.txt` });
  });

  it('serves a precached asset from the cache', () => {
    expect(
      decideFetch({ ...base, method: 'GET', mode: 'cors', url: `${SCOPE}assets/index-abc.js` }),
    ).toEqual({ kind: 'cached', url: `${SCOPE}assets/index-abc.js` });
  });

  it('ignores a query string, which a caller may append and the build never does', () => {
    expect(
      decideFetch({ ...base, method: 'GET', mode: 'cors', url: `${SCOPE}assets/index-abc.js?v=2` }),
    ).toEqual({ kind: 'cached', url: `${SCOPE}assets/index-abc.js` });
  });

  it('does not touch a request to any other origin — #406 criterion 4', () => {
    // ⚠️ `untouched` is not "fetched and passed through". The worker never
    // calls `respondWith`, so the request is the page's and this worker
    // contacts no origin but its own. `basemap.ts` §`styleOrigins` asserts
    // which origins the MAP may reach; nothing before this asserted anything
    // about the worker, because there was no worker.
    expect(
      decideFetch({
        ...base,
        method: 'GET',
        mode: 'cors',
        url: 'https://tiles.example/basemap.pmtiles',
      }),
    ).toEqual({ kind: 'untouched' });
  });

  it('does not touch a same-origin request that is not precached — #408’s control', () => {
    expect(
      decideFetch({ ...base, method: 'GET', mode: 'cors', url: `${SCOPE}not-precached.txt` }),
    ).toEqual({ kind: 'untouched' });
  });

  it('does not touch anything but a GET', () => {
    // There is no such request in this client today, which is exactly why the
    // branch has to exist: the first one added must not be answered from a
    // cache by a worker nobody re-read.
    expect(
      decideFetch({ ...base, method: 'POST', mode: 'cors', url: `${SCOPE}index.html` }),
    ).toEqual({ kind: 'untouched' });
  });

  it('does not touch a URL it cannot parse', () => {
    expect(decideFetch({ ...base, method: 'GET', mode: 'cors', url: 'not a url' })).toEqual({
      kind: 'untouched',
    });
  });
});

describe('the fetch handler, end to end', () => {
  it('answers a navigation from the cache with the network off', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    // Nothing is reachable from here on: the only source of a body is the cache.
    const offline = new FakeWorkerScope({ scope: SCOPE, network: new Map() });
    offline.adopt(scope);
    attachWorker(offline, { precache: PRECACHE, version: VERSION });
    const response = await offline.dispatchFetch(navigationRequest(SCOPE));
    expect(await response?.text()).toBe('body of index.html');
    expect(offline.fetched).toEqual([]);
  });

  it('answers a navigation to a precached file with that file, not the shell — #597', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    const offline = new FakeWorkerScope({ scope: SCOPE, network: new Map() });
    offline.adopt(scope);
    attachWorker(offline, { precache: PRECACHE, version: VERSION });
    const response = await offline.dispatchFetch(navigationRequest(`${SCOPE}assets/index-abc.js`));
    expect(await response?.text()).toBe('body of assets/index-abc.js');
    expect(offline.fetched).toEqual([]);
  });

  it('answers a precached asset from the cache with the network off', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    const offline = new FakeWorkerScope({ scope: SCOPE, network: new Map() });
    offline.adopt(scope);
    attachWorker(offline, { precache: PRECACHE, version: VERSION });
    const response = await offline.dispatchFetch(new Request(`${SCOPE}assets/tree_oak-mno.glb`));
    expect(await response?.text()).toBe('body of assets/tree_oak-mno.glb');
  });

  it('leaves a non-precached request entirely alone', async () => {
    const scope = scopeWith();
    await scope.dispatchLifecycle('install');
    expect(await scope.dispatchFetch(new Request(`${SCOPE}control.txt`))).toBeUndefined();
    expect(scope.fetched).toEqual([]);
  });

  it('falls back to the network when the cache was cleared under it', async () => {
    const scope = scopeWith();
    // No install: the cache is empty, which is what an evicted origin looks
    // like. A rider should get the network's answer, not a blank page served
    // from nothing.
    const response = await scope.dispatchFetch(new Request(`${SCOPE}assets/index-abc.js`));
    expect(await response?.text()).toBe('body of assets/index-abc.js');
    expect(scope.fetched).toEqual([`${SCOPE}assets/index-abc.js`]);
  });
});

describe('what a precache hit is answered with — #4150', () => {
  // Chromium writes V8's code cache back into the Cache Storage entry of a
  // script the worker answered with the very `Response` that `cache.match`
  // returned, and drops the whole entry when that write is cut short (#2254).
  // A copy is not marked as read from Cache Storage, so nothing is written.
  const NAME = cacheNameFor(VERSION);

  async function installedOffline(): Promise<FakeWorkerScope> {
    const scope = new FakeWorkerScope({
      scope: SCOPE,
      network: new Map([
        ...network(),
        [
          `${SCOPE}assets/index-abc.js`,
          new Response('body of assets/index-abc.js', {
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'text/javascript', 'x-content-type-options': 'nosniff' },
          }),
        ],
      ]),
    });
    attachWorker(scope, { precache: PRECACHE, version: VERSION });
    await scope.dispatchLifecycle('install');
    const offline = new FakeWorkerScope({ scope: SCOPE, network: new Map() });
    offline.adopt(scope);
    attachWorker(offline, { precache: PRECACHE, version: VERSION });
    return offline;
  }

  it('answers a script with a copy, never the response the cache handed out', async () => {
    const offline = await installedOffline();
    const response = await offline.dispatchFetch(new Request(`${SCOPE}assets/index-abc.js`));
    if (response === undefined) throw new Error('the worker did not answer');
    expect(offline.matchedFrom(NAME, response)).toBe(false);
    expect(await response.text()).toBe('body of assets/index-abc.js');
  });

  it('answers a navigation with a copy too', async () => {
    const offline = await installedOffline();
    const response = await offline.dispatchFetch(navigationRequest(SCOPE));
    if (response === undefined) throw new Error('the worker did not answer');
    expect(offline.matchedFrom(NAME, response)).toBe(false);
    expect(await response.text()).toBe('body of index.html');
  });

  it('keeps the status and the headers, which decide how the browser runs a script', async () => {
    const offline = await installedOffline();
    const response = await offline.dispatchFetch(new Request(`${SCOPE}assets/index-abc.js`));
    expect(response?.status).toBe(200);
    expect(response?.statusText).toBe('OK');
    expect(response?.headers.get('content-type')).toBe('text/javascript');
    // Not only the type, which a copy made from a blob would carry anyway.
    expect(response?.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('a precache entry the browser dropped — #2254', () => {
  // Chromium writes V8's code cache for a script it served from Cache Storage
  // back into that script's entry, and deletes the whole entry when that write
  // does not finish (`cache_storage_cache.cc` §`ScopedWritableEntry`). So a
  // precache filled once can lose an entry with nothing here deleting one.
  const NAME = cacheNameFor(VERSION);
  const ASSET = `${SCOPE}assets/index-abc.js`;
  const SHELL = `${SCOPE}index.html`;

  /** A filled precache that has since lost `lost`, as Chromium leaves it. */
  async function filledThenLost(lost: string): Promise<FakeWorkerScope> {
    const first = scopeWith();
    await first.dispatchLifecycle('install');
    await first.caches_.get(NAME)?.delete(lost);
    expect(first.cached(NAME)).not.toContain(lost);
    return first;
  }

  /** The worker started again over the same caches, online or not. */
  function restarted(from: FakeWorkerScope, online: boolean): FakeWorkerScope {
    const next = new FakeWorkerScope({ scope: SCOPE, network: online ? network() : new Map() });
    next.adopt(from);
    attachWorker(next, { precache: PRECACHE, version: VERSION });
    return next;
  }

  it('puts a lost hashed entry back on its next start online, and serves it offline after', async () => {
    const online = restarted(await filledThenLost(ASSET), true);
    // Any request the worker answers starts it; a navigation is the usual one.
    await online.dispatchFetch(navigationRequest(SCOPE));
    expect(online.cached(NAME)).toContain(ASSET);

    // Read back the way a rider's offline load reads it: through the handler.
    const offline = restarted(online, false);
    const response = await offline.dispatchFetch(new Request(ASSET));
    expect(await response?.text()).toBe('body of assets/index-abc.js');
    expect(offline.fetched).toEqual([]);
  });

  it('never refetches an unhashed entry: the server’s copy may be a newer build’s', async () => {
    // A newer `index.html` in this version's cache would load chunks this
    // version never precached. A lost shell stays lost until the next version.
    const online = restarted(await filledThenLost(SHELL), true);
    const before = online.requested(NAME).length;
    await online.dispatchFetch(new Request(ASSET));
    expect(online.cached(NAME)).not.toContain(SHELL);
    expect(online.requested(NAME).slice(before)).toEqual([]);
  });

  it('tries once per start; offline, the try changes nothing and the next start tries again', async () => {
    const offline = restarted(await filledThenLost(ASSET), false);
    const before = offline.requested(NAME).length;
    await offline.dispatchFetch(navigationRequest(SCOPE));
    await offline.dispatchFetch(navigationRequest(SCOPE));
    expect(offline.requested(NAME).slice(before)).toEqual([ASSET]);
    expect(offline.cached(NAME)).not.toContain(ASSET);

    const online = restarted(offline, true);
    await online.dispatchFetch(navigationRequest(SCOPE));
    expect(online.cached(NAME)).toContain(ASSET);
  });

  it('asks for nothing when nothing was lost', async () => {
    const installed = scopeWith();
    await installed.dispatchLifecycle('install');
    const online = restarted(installed, true);
    const before = online.requested(NAME).length;
    await online.dispatchFetch(navigationRequest(SCOPE));
    expect(online.requested(NAME).length).toBe(before);
  });
});

describe('the message handler', () => {
  it('steps aside when the page asks it to, and only then', () => {
    const scope = scopeWith();
    scope.dispatchMessage({ type: SKIP_WAITING_MESSAGE });
    expect(scope.skipWaitingCalls).toBe(1);
  });

  it('ignores anything else a page or an extension posts at it', () => {
    const scope = scopeWith();
    for (const junk of [undefined, null, 'OYL_SKIP_WAITING', { type: 'something-else' }, 42]) {
      scope.dispatchMessage(junk);
    }
    expect(scope.skipWaitingCalls).toBe(0);
  });
});
